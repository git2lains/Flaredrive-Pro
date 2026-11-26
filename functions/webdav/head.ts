import {
  applyR2ObjectHttpHeaders,
  applySafeFileDownloadHeaders,
  notFound,
  RequestHandlerParams,
  ROOT_OBJECT,
} from "./utils";
import { timingSafeEqual } from "../utils/crypto";
import { THUMBNAIL_PREFIX } from "../utils/userStore";

export async function handleRequestHead({
  bucket,
  path,
  virtualPath,
  request,
  isShareRequest,
}: RequestHandlerParams) {
  const isThumbnail = path.startsWith(THUMBNAIL_PREFIX);
  const url = new URL(request.url);
  const isShareLookup =
    isShareRequest || (!isThumbnail && url.searchParams.has("t"));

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
      isThumbnail ||
      obj.httpMetadata?.contentType === "application/x-directory"
    ) {
      return notFound();
    }
    const t = url.searchParams.get("t") || "";
    const expectedToken = `${obj.size.toString(36)}-${Math.floor(
      obj.uploaded.getTime() / 1000
    ).toString(36)}`;

    if (!t || !timingSafeEqual(t, expectedToken)) {
      return notFound();
    }
  }

  const headers = new Headers();
  applyR2ObjectHttpHeaders(headers, obj, { includeContentLength: true });
  applySafeFileDownloadHeaders(headers, isThumbnail);

  return new Response(null, { headers });
}
