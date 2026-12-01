import {
  applyR2ObjectHttpHeaders,
  applySafeFileDownloadHeaders,
  notFound,
  RequestHandlerParams,
} from "./utils";
import { verifyShareTokenSig } from "../utils/crypto";
import { THUMBNAIL_PREFIX } from "../utils/userStore";

export async function handleRequestGet({
  bucket,
  path,
  virtualPath,
  request,
  isShareRequest,
  shareContext,
}: RequestHandlerParams) {
  const obj = await bucket.get(path, {
    onlyIf: request.headers,
    range: request.headers,
  });
  if (obj === null) return notFound();

  const isThumbnail = path.startsWith(THUMBNAIL_PREFIX);

  if (isShareRequest) {
    if (
      !shareContext ||
      isThumbnail ||
      obj.httpMetadata?.contentType === "application/x-directory"
    ) {
      return notFound();
    }
    const sigOk = await verifyShareTokenSig({
      sigBytes: shareContext.sigBytes,
      shareSecret: shareContext.shareSecret,
      virtualPath,
      size: obj.size,
      uploadedMs: obj.uploaded.getTime(),
      username: shareContext.username,
      expiresAtSec: shareContext.expiresAtSec,
    });
    if (!sigOk) {
      return notFound();
    }
  }

  if (!("body" in obj)) {
    return new Response("Preconditions failed", { status: 412 });
  }

  const headers = new Headers();
  const isRangeResponse =
    request.headers.has("Range") && obj.range !== undefined;
  applyR2ObjectHttpHeaders(headers, obj, {
    includeContentLength: !isRangeResponse,
  });
  applySafeFileDownloadHeaders(headers, isThumbnail);

  return new Response(obj.body, { headers });
}
