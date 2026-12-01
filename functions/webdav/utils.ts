import {
  FlareDriveEnv,
  resolveBucket,
  SYSTEM_PREFIX,
  UserRecord,
} from "../utils/userStore";

export interface ShareVerificationContext {
  sigBytes: Uint8Array;
  shareSecret: string;
  username: string;
  expiresAtSec: number;
}

export interface RequestHandlerParams {
  bucket: R2Bucket;
  /** Physical R2 object key (with user's rootPath prefix applied) */
  path: string;
  /** Virtual path seen by the client (without rootPath prefix) */
  virtualPath: string;
  request: Request;
  env: FlareDriveEnv;
  user: UserRecord | null;
  isShareRequest?: boolean;
  shareContext?: ShareVerificationContext;
  endpointPrefix?: string;
}

export const WEBDAV_ENDPOINT = "/webdav/";

export const ROOT_OBJECT = {
  key: "",
  uploaded: new Date(),
  httpMetadata: {
    contentType: "application/x-directory",
    contentDisposition: undefined,
    contentLanguage: undefined,
  },
  customMetadata: undefined,
  size: 0,
  etag: undefined,
};

export function notFound() {
  return new Response("Not found", { status: 404 });
}

export function forbidden(message: string = "Forbidden") {
  return new Response(message, { status: 403 });
}

export function insufficientStorage(
  message: string = "Insufficient Storage: Quota Exceeded"
) {
  return new Response(message, { status: 507 });
}

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function isValidThumbnailDigest(val: string | null): string | undefined {
  if (!val) return undefined;
  const trimmed = val.trim();
  return /^[a-fA-F0-9]{16,64}$/.test(trimmed)
    ? trimmed.toLowerCase()
    : undefined;
}

const ACTIVE_SCRIPT_CONTENT_TYPES = [
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "text/xml",
  "application/xml",
  "text/javascript",
  "application/javascript",
];

export function applyR2ObjectHttpHeaders(
  headers: Headers,
  obj: R2Object | typeof ROOT_OBJECT,
  options?: { includeContentLength?: boolean }
): void {
  if ("writeHttpMetadata" in obj && typeof obj.writeHttpMetadata === "function") {
    obj.writeHttpMetadata(headers);
  } else if (obj.httpMetadata?.contentType) {
    headers.set("Content-Type", obj.httpMetadata.contentType);
  }

  headers.set("Last-Modified", obj.uploaded.toUTCString());

  if ("httpEtag" in obj && typeof obj.httpEtag === "string" && obj.httpEtag) {
    headers.set("ETag", obj.httpEtag);
  } else if (obj.etag) {
    headers.set("ETag", obj.etag.startsWith('"') ? obj.etag : `"${obj.etag}"`);
  }

  if (options?.includeContentLength !== false) {
    headers.set("Content-Length", String(obj.size));
  }
}

export async function hasDirectoryOrPrefix(
  bucket: R2Bucket,
  physicalPath: string
): Promise<boolean> {
  if (physicalPath === "") {
    return true;
  }
  const marker = await bucket.head(physicalPath);
  if (marker !== null) {
    return true;
  }
  const probe = await bucket.list({ prefix: `${physicalPath}/`, limit: 1 });
  return (
    probe.objects.length > 0 ||
    Boolean(probe.delimitedPrefixes && probe.delimitedPrefixes.length > 0)
  );
}

export function applySafeFileDownloadHeaders(
  headers: Headers,
  isThumbnail: boolean
): void {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set(
    "Content-Security-Policy",
    "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'"
  );

  if (isThumbnail) {
    headers.set("Cache-Control", "max-age=31536000, immutable");
    return;
  }

  const ct = (headers.get("Content-Type") || "").toLowerCase();
  const isPotentiallyExecutable = ACTIVE_SCRIPT_CONTENT_TYPES.some((t) =>
    ct.includes(t)
  );
  if (isPotentiallyExecutable) {
    const existingDisp = headers.get("Content-Disposition") || "";
    if (!existingDisp.toLowerCase().startsWith("attachment")) {
      headers.set("Content-Disposition", "attachment");
    }
  }
}

export const STREAM_BUFFER_THRESHOLD_BYTES = 8 * 1024 * 1024;
export const MAX_UNBOUNDED_STREAM_BYTES = 100 * 1024 * 1024;

export async function readStreamWithLimit(
  body: ReadableStream<Uint8Array>,
  maxBytes: number
): Promise<Uint8Array> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error("QUOTA_STREAM_LIMIT_EXCEEDED");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (received === 0) {
    return new Uint8Array(0);
  }

  const combined = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export async function prepareR2UploadBody(
  request: Request,
  maxAllowedBytes: number | null
): Promise<ReadableStream<Uint8Array> | Uint8Array> {
  const rawContentLength = request.headers.get("Content-Length");
  const parsedLength =
    rawContentLength !== null && /^\d+$/.test(rawContentLength.trim())
      ? Number(rawContentLength.trim())
      : null;

  if (!request.body || parsedLength === 0) {
    return new Uint8Array(0);
  }

  if (
    parsedLength !== null &&
    maxAllowedBytes !== null &&
    parsedLength > maxAllowedBytes
  ) {
    throw new Error("QUOTA_STREAM_LIMIT_EXCEEDED");
  }

  if (parsedLength === null || parsedLength <= STREAM_BUFFER_THRESHOLD_BYTES) {
    const limit =
      maxAllowedBytes !== null
        ? parsedLength !== null
          ? maxAllowedBytes
          : Math.min(maxAllowedBytes, MAX_UNBOUNDED_STREAM_BYTES)
        : parsedLength !== null
        ? parsedLength
        : MAX_UNBOUNDED_STREAM_BYTES;
    return await readStreamWithLimit(request.body, limit);
  }

  if (typeof FixedLengthStream === "function") {
    return request.body.pipeThrough(new FixedLengthStream(parsedLength));
  }

  return await readStreamWithLimit(
    request.body,
    maxAllowedBytes ?? parsedLength
  );
}

export function parseBucketPath(context: any): [R2Bucket | null, string] {
  const { request, env, params } = context;
  const pathSegments = (params.path || []) as string[];
  const rawPath = pathSegments.map((seg) => decodeURIComponent(seg)).join("/");
  const bucket = resolveBucket(request, env);
  return [bucket, rawPath];
}

export async function* listAll(
  bucket: R2Bucket,
  prefix?: string,
  isRecursive: boolean = false
) {
  let cursor: string | undefined = undefined;
  do {
    const r2Objects = await bucket.list({
      prefix: prefix || undefined,
      delimiter: isRecursive ? undefined : "/",
      cursor: cursor,
      // @ts-ignore
      include: ["httpMetadata", "customMetadata"],
    });

    for (const obj of r2Objects.objects) {
      if (!obj.key.startsWith(SYSTEM_PREFIX)) {
        yield obj;
      }
    }

    if (r2Objects.truncated) {
      cursor = r2Objects.cursor;
    } else {
      cursor = undefined;
    }
  } while (cursor);
}
