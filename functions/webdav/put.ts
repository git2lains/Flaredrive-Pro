import {
  createByteLimitedStream,
  hasDirectoryOrPrefix,
  insufficientStorage,
  isValidThumbnailDigest,
  RequestHandlerParams,
} from "./utils";
import {
  applyStorageDelta,
  checkQuotaAvailable,
  ensureRootDirectoryMarkers,
  SYSTEM_PREFIX,
  toPhysicalPath,
} from "../utils/userStore";

async function handleRequestPutMultipart({
  bucket,
  path,
  request,
  user,
}: RequestHandlerParams) {
  const url = new URL(request.url);

  const uploadId = new URLSearchParams(url.search).get("uploadId");
  const partNumberStr = new URLSearchParams(url.search).get("partNumber");
  if (!uploadId || !partNumberStr || !request.body)
    return new Response("Bad Request", { status: 400 });

  const partNumber = parseInt(partNumberStr, 10);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
    return new Response("Bad Request: Invalid partNumber", { status: 400 });
  }

  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (user && contentLength > 0 && !checkQuotaAvailable(user, contentLength)) {
    return insufficientStorage();
  }

  let uploadStream: ReadableStream<Uint8Array> = request.body;
  let limiterRef: { isExceeded: () => boolean } | null = null;
  if (user && user.quotaBytes !== null && user.quotaBytes > 0) {
    const existingObj = await bucket.head(path);
    const maxPartBytes = Math.max(
      0,
      user.quotaBytes - user.usedBytes + (existingObj?.size || 0)
    );
    if (maxPartBytes <= 0) {
      return insufficientStorage();
    }
    const limited = createByteLimitedStream(request.body, maxPartBytes);
    uploadStream = limited.stream;
    limiterRef = limited;
  }

  try {
    const multipartUpload = bucket.resumeMultipartUpload(path, uploadId);
    const uploadedPart = await multipartUpload.uploadPart(
      partNumber,
      uploadStream
    );

    return new Response(null, {
      headers: { "Content-Type": "application/json", etag: uploadedPart.etag },
    });
  } catch (err: any) {
    if (
      limiterRef?.isExceeded() ||
      String(err?.message || "").includes("QUOTA_STREAM_LIMIT_EXCEEDED")
    ) {
      return insufficientStorage();
    }
    throw err;
  }
}

export async function handleRequestPut(params: RequestHandlerParams) {
  const { bucket, path, virtualPath, request, env, user } = params;
  const searchParams = new URLSearchParams(new URL(request.url).search);
  if (searchParams.has("uploadId")) {
    return handleRequestPutMultipart(params);
  }

  if (new URL(request.url).pathname.endsWith("/") || virtualPath === "") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const isSystemObject = path.startsWith(SYSTEM_PREFIX);

  if (!isSystemObject) {
    const virtualParentPath = virtualPath.replace(/(\/|^)[^/]*$/, "");
    if (virtualParentPath === "") {
      if (user?.rootPath) {
        await ensureRootDirectoryMarkers(bucket, user.rootPath);
      }
    } else {
      const physicalParent = toPhysicalPath(
        user?.rootPath || "",
        virtualParentPath
      );
      const parentExists = await hasDirectoryOrPrefix(bucket, physicalParent);
      if (!parentExists) {
        return new Response("Conflict", { status: 409 });
      }
    }
  }

  const contentLengthHeader = request.headers.get("Content-Length");
  const declaredBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;
  const maxThumbnailBytes = 2 * 1024 * 1024;
  if (isSystemObject && declaredBytes > maxThumbnailBytes) {
    return new Response("Payload Too Large", { status: 413 });
  }

  let existingObj: R2Object | null = null;
  if (!isSystemObject) {
    existingObj = await bucket.head(path);
    const oldSize = existingObj?.size || 0;
    const estimatedDelta = Math.max(0, declaredBytes - oldSize);
    if (user && estimatedDelta > 0 && !checkQuotaAvailable(user, estimatedDelta)) {
      return insufficientStorage();
    }
  }

  const thumbnail = isValidThumbnailDigest(request.headers.get("fd-thumbnail"));
  const customMetadata = thumbnail ? { thumbnail } : undefined;

  const httpMetadata: R2HTTPMetadata = {
    contentType:
      request.headers.get("Content-Type") || "application/octet-stream",
  };
  const disposition = request.headers.get("Content-Disposition");
  if (disposition) {
    httpMetadata.contentDisposition = disposition;
  }

  let bodyData: ReadableStream<Uint8Array> | null =
    contentLengthHeader === "0" ? null : request.body;
  let limiterRef: { isExceeded: () => boolean } | null = null;

  if (bodyData) {
    if (isSystemObject) {
      const limited = createByteLimitedStream(bodyData, maxThumbnailBytes);
      bodyData = limited.stream;
      limiterRef = limited;
    } else if (user && user.quotaBytes !== null && user.quotaBytes > 0) {
      const oldSize = existingObj?.size || 0;
      const maxAllowedSize = Math.max(
        0,
        user.quotaBytes - user.usedBytes + oldSize
      );
      const limited = createByteLimitedStream(bodyData, maxAllowedSize);
      bodyData = limited.stream;
      limiterRef = limited;
    }
  }

  try {
    const result = await bucket.put(path, bodyData, {
      httpMetadata,
      customMetadata,
    });

    if (!result) return new Response("Upload failed", { status: 500 });

    if (!isSystemObject) {
      const oldSize = existingObj?.size || 0;
      const actualDelta = result.size - oldSize;
      await applyStorageDelta(bucket, env, path, actualDelta);
    }

    const responseHeaders = new Headers({
      "Last-Modified": result.uploaded.toUTCString(),
    });
    const etagValue =
      result.httpEtag || (result.etag ? `"${result.etag}"` : "");
    if (etagValue) {
      responseHeaders.set("ETag", etagValue);
    }

    return new Response(null, { status: 201, headers: responseHeaders });
  } catch (error: any) {
    if (
      limiterRef?.isExceeded() ||
      String(error?.message || "").includes("QUOTA_STREAM_LIMIT_EXCEEDED")
    ) {
      if (isSystemObject) {
        return new Response("Payload Too Large", { status: 413 });
      }
      return insufficientStorage();
    }
    console.error("PUT Error:", error);
    return new Response("Internal Server Error", { status: 500 });
  }
}
