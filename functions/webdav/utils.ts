import {
  FlareDriveEnv,
  resolveBucket,
  SYSTEM_PREFIX,
  UserRecord,
} from "../utils/userStore";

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

export function createByteLimitedStream(
  body: ReadableStream<Uint8Array>,
  maxBytes: number
): { stream: ReadableStream<Uint8Array>; isExceeded: () => boolean } {
  let received = 0;
  let exceeded = false;
  const limiter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > maxBytes) {
        exceeded = true;
        controller.error(new Error("QUOTA_STREAM_LIMIT_EXCEEDED"));
        return;
      }
      controller.enqueue(chunk);
    },
  });
  return {
    stream: body.pipeThrough(limiter),
    isExceeded: () => exceeded,
  };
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
