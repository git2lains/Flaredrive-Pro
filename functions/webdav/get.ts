import {
  applyR2ObjectHttpHeaders,
  applySafeFileDownloadHeaders,
  notFound,
  RequestHandlerParams,
} from "./utils";
import { timingSafeEqual } from "../utils/crypto";
import { THUMBNAIL_PREFIX } from "../utils/userStore";

export async function handleRequestGet({
  bucket,
  path,
  request,
  isShareRequest,
}: RequestHandlerParams) {
  const obj = await bucket.get(path, {
    onlyIf: request.headers,
    range: request.headers,
  });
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
