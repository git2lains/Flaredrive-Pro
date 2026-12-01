import pLimit from "p-limit";

import { encodeKey, FileItem } from "../FileGrid";
import {
  buildDriveAuthHeaders,
  emitDriveUnauthorized,
  setStoredDriveToken,
} from "./auth";
import { TransferTask } from "./transferQueue";

const WEBDAV_ENDPOINT = "/webdav/";

export interface DriveSessionUser {
  username: string;
  role: "admin" | "user";
  permission: "RW" | "RO";
  usedBytes: number;
  quotaBytes: number | null;
}

let latestSessionUser: DriveSessionUser | null = null;

export function getLatestDriveUser(): DriveSessionUser | null {
  return latestSessionUser;
}

export function clearLatestDriveUser(): void {
  latestSessionUser = null;
}

function driveFetch(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, {
    ...init,
    headers: buildDriveAuthHeaders(init?.headers),
    credentials: "same-origin",
  });
}

function formatHttpError(status: number, fallback: string): Error {
  if (status === 503) {
    return new Error(
      "未检测到 R2 存储桶绑定 (BUCKET)，请在 Cloudflare Pages「设置 -> 绑定」中添加 R2 绑定并重新部署"
    );
  }
  if (status === 507) {
    return new Error("存储空间不足：已超出当前账号的配额限制");
  }
  if (status === 403) {
    return new Error("权限不足：当前账号为只读模式 (RO) 或无权操作");
  }
  if (status === 401) {
    latestSessionUser = null;
    setStoredDriveToken(null);
    emitDriveUnauthorized();
    return new Error("登录状态已过期或未登录，请重新登录");
  }
  return new Error(fallback);
}

export async function fetchPath(path: string): Promise<{
  items: FileItem[];
  sessionUser: DriveSessionUser | null;
}> {
  const res = await driveFetch(`${WEBDAV_ENDPOINT}${encodeKey(path)}`, {
    method: "PROPFIND",
    headers: { Depth: "1" },
  });

  if (!res.ok) {
    throw formatHttpError(res.status, "加载目录失败");
  }
  if (!res.headers.get("Content-Type")?.includes("application/xml"))
    throw new Error("Invalid response");

  const userHeader = res.headers.get("X-FlareDrive-User");
  if (userHeader) {
    const quotaRaw = res.headers.get("X-FlareDrive-Quota");
    const quotaNum = quotaRaw ? Number(quotaRaw) : -1;
    latestSessionUser = {
      username: decodeURIComponent(userHeader),
      role:
        res.headers.get("X-FlareDrive-Role") === "admin" ? "admin" : "user",
      permission:
        res.headers.get("X-FlareDrive-Permission") === "RO" ? "RO" : "RW",
      usedBytes: Number(res.headers.get("X-FlareDrive-Used") || 0),
      quotaBytes: quotaNum > 0 ? quotaNum : null,
    };
  }

  const decodeHrefKey = (rawHref: string) =>
    rawHref
      .replace(/^\/webdav\//, "")
      .replace(/\/$/, "")
      .split("/")
      .map((seg) => decodeURIComponent(seg))
      .join("/");

  const parser = new DOMParser();
  const text = await res.text();
  const document = parser.parseFromString(text, "application/xml");
  const items: FileItem[] = Array.from(document.querySelectorAll("response"))
    .filter(
      (response) =>
        decodeHrefKey(response.querySelector("href")?.textContent ?? "") !==
        path.replace(/\/$/, "")
    )
    .map((response) => {
      const href = response.querySelector("href")?.textContent;
      if (!href) throw new Error("Invalid response");
      const contentType = response.querySelector("getcontenttype")?.textContent;
      const size = response.querySelector("getcontentlength")?.textContent;
      const lastModified =
        response.querySelector("getlastmodified")?.textContent;
      const thumbnail = response.getElementsByTagNameNS(
        "flaredrive",
        "thumbnail"
      )[0]?.textContent;
      const shareToken =
        response.getElementsByTagNameNS("flaredrive", "share")[0]?.textContent ||
        undefined;
      return {
        key: decodeHrefKey(href),
        size: size ? Number(size) : 0,
        uploaded: lastModified!,
        httpMetadata: { contentType: contentType! },
        customMetadata: { thumbnail },
        shareToken,
      } as FileItem;
    });
  return { items, sessionUser: latestSessionUser };
}

export function buildShareUrlFromKeyAndToken(
  key: string,
  token?: string | null
): string {
  const baseUrl = `/webdav/${encodeKey(key)}`;
  if (token) {
    const params = new URLSearchParams({ s: token });
    return `${baseUrl}?${params.toString()}`;
  }
  return baseUrl;
}

export function buildShareFileUrl(file: FileItem): string {
  return buildShareUrlFromKeyAndToken(file.key, file.shareToken);
}

const THUMBNAIL_SIZE = 144;

export async function generateThumbnail(file: File) {
  const canvas = document.createElement("canvas");
  canvas.width = THUMBNAIL_SIZE;
  canvas.height = THUMBNAIL_SIZE;
  var ctx = canvas.getContext("2d")!;

  if (file.type.startsWith("image/")) {
    const image = await new Promise<HTMLImageElement>((resolve) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.src = URL.createObjectURL(file);
    });
    ctx.drawImage(image, 0, 0, THUMBNAIL_SIZE, THUMBNAIL_SIZE);
  } else if (file.type === "video/mp4") {
    const video = await new Promise<HTMLVideoElement>(
      async (resolve, reject) => {
        const video = document.createElement("video");
        video.muted = true;
        video.src = URL.createObjectURL(file);
        setTimeout(() => reject(new Error("Video load timeout")), 2000);
        await video.play();
        video.pause();
        video.currentTime = 0;
        resolve(video);
      }
    );
    ctx.drawImage(video, 0, 0, THUMBNAIL_SIZE, THUMBNAIL_SIZE);
  } else if (file.type === "application/pdf") {
    const pdfjsLib = await import(
      // @ts-ignore
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.min.mjs"
    );
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs";
    const pdf = await pdfjsLib.getDocument(URL.createObjectURL(file)).promise;
    const page = await pdf.getPage(1);
    const { width, height } = page.getViewport({ scale: 1 });
    var scale = THUMBNAIL_SIZE / Math.max(width, height);
    const viewport = page.getViewport({ scale });
    const renderContext = { canvasContext: ctx, viewport };
    await page.render(renderContext).promise;
  }

  const thumbnailBlob = await new Promise<Blob>((resolve) =>
    canvas.toBlob((blob) => resolve(blob!))
  );

  return thumbnailBlob;
}

export async function blobDigest(blob: Blob) {
  const digest = await crypto.subtle.digest("SHA-1", await blob.arrayBuffer());
  const digestArray = Array.from(new Uint8Array(digest));
  const digestHex = digestArray
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return digestHex;
}

export const SIZE_LIMIT = 100 * 1000 * 1000; // 100MB

function xhrFetch(
  url: RequestInfo | URL,
  requestInit: RequestInit & {
    onUploadProgress?: (progressEvent: ProgressEvent) => void;
  }
) {
  return new Promise<Response>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.withCredentials = true;
    xhr.upload.onprogress = requestInit.onUploadProgress ?? null;
    xhr.open(
      requestInit.method ?? "GET",
      url instanceof Request ? url.url : url
    );
    const headers = buildDriveAuthHeaders(requestInit.headers);
    headers.forEach((value, key) => xhr.setRequestHeader(key, value));
    xhr.onload = () => {
      const headers = xhr
        .getAllResponseHeaders()
        .trim()
        .split("\r\n")
        .filter(Boolean)
        .reduce((acc, header) => {
          const idx = header.indexOf(":");
          if (idx > 0) {
            const key = header.slice(0, idx).trim();
            const value = header.slice(idx + 1).trim();
            acc[key] = value;
          }
          return acc;
        }, {} as Record<string, string>);
      resolve(new Response(xhr.responseText, { status: xhr.status, headers }));
    };
    xhr.onerror = reject;
    if (
      requestInit.body instanceof Blob ||
      typeof requestInit.body === "string"
    ) {
      xhr.send(requestInit.body);
    } else {
      xhr.send();
    }
  });
}

export async function multipartUpload(
  key: string,
  file: File,
  options?: {
    headers?: Record<string, string>;
    onUploadProgress?: (progressEvent: {
      loaded: number;
      total: number;
    }) => void;
  }
) {
  const headers = options?.headers || {};
  headers["content-type"] = file.type;

  const uploadResponse = await driveFetch(`/webdav/${encodeKey(key)}?uploads`, {
    headers,
    method: "POST",
  });
  if (!uploadResponse.ok) {
    throw formatHttpError(uploadResponse.status, "初始化分片上传失败");
  }
  const { uploadId } = await uploadResponse.json<{ uploadId: string }>();
  const totalChunks = Math.ceil(file.size / SIZE_LIMIT);

  const limit = pLimit(2);
  const parts = Array.from({ length: totalChunks }, (_, i) => i + 1);
  const partsLoaded = Array.from({ length: totalChunks + 1 }, () => 0);
  const promises = parts.map((i) =>
    limit(async () => {
      const chunk = file.slice((i - 1) * SIZE_LIMIT, i * SIZE_LIMIT);
      const searchParams = new URLSearchParams({
        partNumber: i.toString(),
        uploadId,
      });
      const uploadUrl = `/webdav/${encodeKey(key)}?${searchParams}`;
      if (i === limit.concurrency)
        await new Promise((resolve) => setTimeout(resolve, 1000));

      const uploadPart = () =>
        xhrFetch(uploadUrl, {
          method: "PUT",
          headers,
          body: chunk,
          onUploadProgress: (progressEvent) => {
            partsLoaded[i] = progressEvent.loaded;
            options?.onUploadProgress?.({
              loaded: partsLoaded.reduce((a, b) => a + b),
              total: file.size,
            });
          },
        });

      const retryReducer = (acc: Promise<Response>) =>
        acc
          .then((res) => {
            if (res.status === 507 || res.status === 403) return res;
            const retryAfter = res.headers.get("retry-after");
            if (!retryAfter) return res;
            return uploadPart();
          })
          .catch(uploadPart);
      const response = await [1, 2].reduce(retryReducer, uploadPart());
      if (!response.ok) {
        throw formatHttpError(response.status, "分片上传失败");
      }
      return { partNumber: i, etag: response.headers.get("etag")! };
    })
  );
  const uploadedParts = await Promise.all(promises);
  const completeParams = new URLSearchParams({ uploadId });
  const response = await driveFetch(
    `/webdav/${encodeKey(key)}?${completeParams}`,
    {
      method: "POST",
      body: JSON.stringify({ parts: uploadedParts }),
    }
  );
  if (!response.ok) {
    throw formatHttpError(response.status, await response.text());
  }
  return response;
}

export async function copyPaste(source: string, target: string, move = false) {
  const uploadUrl = `${WEBDAV_ENDPOINT}${encodeKey(source)}`;
  const destinationUrl = new URL(
    `${WEBDAV_ENDPOINT}${encodeKey(target)}`,
    window.location.href
  );
  const res = await driveFetch(uploadUrl, {
    method: move ? "MOVE" : "COPY",
    headers: { Destination: destinationUrl.href },
  });
  if (!res.ok) {
    throw formatHttpError(res.status, move ? "重命名或移动失败" : "复制失败");
  }
}

export async function createFolder(cwd: string, folderName: string) {
  if (!folderName) return;
  if (folderName.includes("/")) {
    throw new Error("无效的文件夹名称，不能包含 /");
  }
  const folderKey = `${cwd}${folderName}`;
  const uploadUrl = `${WEBDAV_ENDPOINT}${encodeKey(folderKey)}`;
  const res = await driveFetch(uploadUrl, { method: "MKCOL" });
  if (!res.ok) {
    throw formatHttpError(res.status, "创建文件夹失败");
  }
}

export async function deleteDriveItem(key: string): Promise<void> {
  const res = await driveFetch(`${WEBDAV_ENDPOINT}${encodeKey(key)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw formatHttpError(res.status, "删除失败或无权限");
  }
}

export async function processTransferTask({
  task,
  onTaskProgress,
}: {
  task: TransferTask;
  onTaskProgress?: (event: { loaded: number; total: number }) => void;
}) {
  const { remoteKey, file } = task;
  if (task.type !== "upload" || !file) throw new Error("Invalid task");
  let thumbnailDigest = null;

  if (
    file.type.startsWith("image/") ||
    file.type === "video/mp4" ||
    file.type === "application/pdf"
  ) {
    try {
      const thumbnailBlob = await generateThumbnail(file);
      const digestHex = await blobDigest(thumbnailBlob);

      const thumbnailUploadUrl = `/webdav/_$flaredrive$/thumbnails/${digestHex}.png`;
      try {
        const thumbRes = await driveFetch(thumbnailUploadUrl, {
          method: "PUT",
          body: thumbnailBlob,
        });
        if (thumbRes.ok) {
          thumbnailDigest = digestHex;
        }
      } catch {
        console.log(`Upload ${digestHex}.png failed`);
      }
    } catch {
      console.log(`Generate thumbnail failed`);
    }
  }

  const headers: { "fd-thumbnail"?: string } = {};
  if (thumbnailDigest) headers["fd-thumbnail"] = thumbnailDigest;
  if (file.size >= SIZE_LIMIT) {
    return await multipartUpload(remoteKey, file, {
      headers,
      onUploadProgress: onTaskProgress,
    });
  } else {
    const uploadUrl = `${WEBDAV_ENDPOINT}${encodeKey(remoteKey)}`;
    const res = await xhrFetch(uploadUrl, {
      method: "PUT",
      headers,
      body: file,
      onUploadProgress: onTaskProgress,
    });
    if (!res.ok) {
      throw formatHttpError(res.status, "上传文件失败");
    }
    return res;
  }
}
