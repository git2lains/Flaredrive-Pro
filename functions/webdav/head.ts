import {
  applySafeFileDownloadHeaders,
  notFound,
  RequestHandlerParams,
} from "./utils";
import { timingSafeEqual } from "../utils/crypto";
import { THUMBNAIL_PREFIX } from "../utils/userStore";

export async function handleRequestHead({
  bucket,
  path,
  request,
  isShareRequest,
}: RequestHandlerParams) {
  const obj = await bucket.head(path);
  if (obj === null) return notFound();

  const isThumbnail = path.startsWith(THUMBNAIL_PREFIX);
  const url = new URL(request.url);

  if (isShareRequest || (!isThumbnail && url.searchParams.has("t"))) {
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
  obj.writeHttpMetadata(headers);
  applySafeFileDownloadHeaders(headers, isThumbnail);

  return new Response(null, { headers });
}
