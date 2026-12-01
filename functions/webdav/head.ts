import {
  applyR2ObjectHttpHeaders,
  applySafeFileDownloadHeaders,
  notFound,
  RequestHandlerParams,
  ROOT_OBJECT,
} from "./utils";
import { verifyShareTokenSig } from "../utils/crypto";
import { THUMBNAIL_PREFIX } from "../utils/userStore";

export async function handleRequestHead({
  bucket,
  path,
  virtualPath,
  isShareRequest,
  shareContext,
}: RequestHandlerParams) {
  const isThumbnail = path.startsWith(THUMBNAIL_PREFIX);
  const isShareLookup = Boolean(isShareRequest);

  let obj: R2Object | typeof ROOT_OBJECT | null = null;
  if (virtualPath === "" && !isShareLookup) {
    obj = ROOT_OBJECT;
  } else {
    obj = await bucket.head(path);
    if (obj === null && !isThumbnail && !isShareLookup && path !== "") {
      const probe = await bucket.list({ prefix: `${path}/`, limit: 1 });
      if (
        probe.objects.length > 0 ||
        (probe.delimitedPrefixes && probe.delimitedPrefixes.length > 0)
      ) {
        obj = {
          ...ROOT_OBJECT,
          key: path,
        };
      }
    }
  }

  if (obj === null) return notFound();

  if (isShareLookup) {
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

  const headers = new Headers();
  applyR2ObjectHttpHeaders(headers, obj, { includeContentLength: true });
  applySafeFileDownloadHeaders(headers, isThumbnail);

  return new Response(null, { headers });
}
