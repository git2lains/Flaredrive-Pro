import {
  insufficientStorage,
  isValidThumbnailDigest,
  notFound,
  RequestHandlerParams,
} from "./utils";
import {
  applyStorageDelta,
  checkQuotaAvailable,
  ensureRootDirectoryMarkers,
} from "../utils/userStore";

export async function handleRequestPostCreateMultipart({
  bucket,
  path,
  virtualPath,
  request,
  user,
}: RequestHandlerParams) {
  if (virtualPath === "") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  if (
    user &&
    user.quotaBytes !== null &&
    user.quotaBytes > 0 &&
    user.usedBytes >= user.quotaBytes
  ) {
    return insufficientStorage();
  }

  const virtualParentPath = virtualPath.replace(/(\/|^)[^/]*$/, "");
  if (virtualParentPath === "" && user?.rootPath) {
    await ensureRootDirectoryMarkers(bucket, user.rootPath);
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

  const multipartUpload = await bucket.createMultipartUpload(path, {
    httpMetadata,
    customMetadata,
  });

  const { key, uploadId } = multipartUpload;
  return new Response(JSON.stringify({ key, uploadId }), {
    headers: { "Content-Type": "application/json" },
  });
}

export async function handleRequestPostCompleteMultipart({
  bucket,
  path,
  request,
  env,
  user,
}: RequestHandlerParams) {
  const url = new URL(request.url);
  const uploadId = new URLSearchParams(url.search).get("uploadId");
  if (!uploadId) return notFound();
  const multipartUpload = bucket.resumeMultipartUpload(path, uploadId);

  const completeBody: { parts: Array<R2UploadedPart> } = await request.json();
  if (!Array.isArray(completeBody?.parts) || completeBody.parts.length === 0) {
    return new Response("Bad Request", { status: 400 });
  }

  const existingObj = await bucket.head(path);
  const oldSize = existingObj?.size || 0;

  try {
    const object = await multipartUpload.complete(completeBody.parts);
    const delta = object.size - oldSize;
    if (user && delta > 0 && !checkQuotaAvailable(user, delta)) {
      if (!existingObj) {
        await bucket.delete(path);
      } else {
        // Object overwrote an existing key; accurately record storage delta so quota accounting cannot drift
        await applyStorageDelta(bucket, env, path, delta);
      }
      return insufficientStorage();
    }

    await applyStorageDelta(bucket, env, path, delta);

    return new Response(null, {
      headers: { etag: object.httpEtag },
    });
  } catch (error: any) {
    return new Response(error.message || "Bad Request", { status: 400 });
  }
}

export const handleRequestPost = async function (params: RequestHandlerParams) {
  const url = new URL(params.request.url);
  const searchParams = new URLSearchParams(url.search);

  if (searchParams.has("uploads")) {
    return handleRequestPostCreateMultipart(params);
  }

  if (searchParams.has("uploadId")) {
    return handleRequestPostCompleteMultipart(params);
  }

  return new Response("Method not allowed", { status: 405 });
};
