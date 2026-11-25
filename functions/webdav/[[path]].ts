import {
  forbidden,
  notFound,
  parseBucketPath,
  RequestHandlerParams,
} from "./utils";
import { handleRequestCopy } from "./copy";
import { handleRequestDelete } from "./delete";
import { handleRequestGet } from "./get";
import { handleRequestHead } from "./head";
import { handleRequestMkcol } from "./mkcol";
import { handleRequestMove } from "./move";
import { handleRequestPropfind } from "./propfind";
import { handleRequestPut } from "./put";
import { handleRequestPost } from "./post";
import { handleRequestLock } from "./lock";
import { handleRequestUnlock } from "./unlock";
import { handleRequestProppatch } from "./proppatch";
import {
  authenticateBasicRequest,
  clearAuthFailures,
  FlareDriveEnv,
  getClientIpKey,
  isRateLimited,
  isValidThumbnailPath,
  loadUserStore,
  recordAuthFailure,
  sanitizeVirtualPath,
  SYSTEM_PREFIX,
  toPhysicalPath,
  UserRecord,
} from "../utils/userStore";

async function handleRequestOptions() {
  return new Response(null, {
    headers: {
      Allow: Object.keys(HANDLERS).join(", "),
      DAV: "1, 2",
    },
  });
}

async function handleMethodNotAllowed() {
  return new Response(null, { status: 405 });
}

const READ_ONLY_SAFE_METHODS = new Set(["OPTIONS", "GET", "HEAD", "PROPFIND"]);

const HANDLERS: Record<
  string,
  (context: RequestHandlerParams) => Promise<Response>
> = {
  PROPFIND: handleRequestPropfind,
  MKCOL: handleRequestMkcol,
  HEAD: handleRequestHead,
  GET: handleRequestGet,
  POST: handleRequestPost,
  PUT: handleRequestPut,
  COPY: handleRequestCopy,
  MOVE: handleRequestMove,
  DELETE: handleRequestDelete,
  LOCK: handleRequestLock,
  UNLOCK: handleRequestUnlock,
  PROPPATCH: handleRequestProppatch,
};

function unauthorizedResponse(): Response {
  return new Response("Unauthorized", {
    status: 401,
    headers: { "WWW-Authenticate": `Basic realm="WebDAV"` },
  });
}

export const onRequest: PagesFunction<FlareDriveEnv> = async function (
  context
) {
  const env = context.env;
  const request: Request = context.request;
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    return handleRequestOptions();
  }

  let bucket: R2Bucket | null;
  let rawPath: string;
  try {
    [bucket, rawPath] = parseBucketPath(context);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }
  if (!bucket) {
    return new Response(
      "未检测到 R2 存储桶绑定 (BUCKET)，请在 Cloudflare Pages「设置 -> 绑定」中添加 R2 存储桶并重新部署",
      {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      }
    );
  }

  const normalizedRaw = rawPath.replace(/^\/+/, "");
  const isSystemPath = normalizedRaw.startsWith(SYSTEM_PREFIX);
  const isThumbnail = isSystemPath && isValidThumbnailPath(normalizedRaw);

  // Strictly forbid accessing internal _$flaredrive$/ objects except valid thumbnail PNGs
  if (isSystemPath && !isThumbnail) {
    return forbidden("Access to system metadata is forbidden");
  }
  if (isThumbnail && !["GET", "HEAD", "PUT"].includes(method)) {
    return handleMethodNotAllowed();
  }

  const virtualPath = isThumbnail ? normalizedRaw : sanitizeVirtualPath(rawPath);
  if (virtualPath === null) {
    return new Response("Bad Request: Invalid path", { status: 400 });
  }

  const url = new URL(request.url);
  const rawShareToken = url.searchParams.get("t");
  // Share token must be a non-empty string and never applies to system/thumbnail paths or root empty path
  const hasShareToken =
    ["GET", "HEAD"].includes(method) &&
    !isSystemPath &&
    virtualPath !== "" &&
    typeof rawShareToken === "string" &&
    rawShareToken.trim().length > 0;

  const isPublicReadCandidate =
    env.WEBDAV_PUBLIC_READ === "1" &&
    ["GET", "HEAD", "PROPFIND"].includes(method);
  const hasAuthHeader = Boolean(request.headers.get("Authorization"));

  let currentUser: UserRecord | null = null;
  let effectiveRootPath = "";

  const ipRateKey = getClientIpKey(request, "webdav");

  if (hasShareToken) {
    const shareUsername = url.searchParams.get("u");
    if (shareUsername) {
      const store = await loadUserStore(bucket, env);
      const targetUser = store.users.find((u) => u.username === shareUsername);
      if (!targetUser || !targetUser.enabled) {
        return notFound();
      }
      effectiveRootPath = targetUser.rootPath;
    } else if (hasAuthHeader && !isRateLimited(ipRateKey)) {
      const auth = await authenticateBasicRequest(request, bucket, env);
      if (auth.user) {
        currentUser = auth.user;
        effectiveRootPath = auth.user.rootPath;
      }
    }
  } else if (isPublicReadCandidate && !hasAuthHeader) {
    effectiveRootPath = "";
  } else {
    if ((!env.WEBDAV_USERNAME || !env.WEBDAV_PASSWORD) && !env.AUTH_SECRET) {
      return forbidden("WebDAV protocol is not enabled");
    }

    if (isRateLimited(ipRateKey)) {
      return new Response("Too Many Failed Attempts, Please Try Again Later", {
        status: 429,
      });
    }

    const auth = await authenticateBasicRequest(request, bucket, env);
    if (!auth.user) {
      if (!auth.missingHeader) {
        recordAuthFailure(ipRateKey);
      }
      return unauthorizedResponse();
    }
    clearAuthFailures(ipRateKey);
    currentUser = auth.user;
    effectiveRootPath = auth.user.rootPath;
  }

  // Enforce RO vs RW permissions
  if (!READ_ONLY_SAFE_METHODS.has(method)) {
    if (!currentUser) {
      return unauthorizedResponse();
    }
    if (currentUser.permission === "RO") {
      return forbidden("当前账号为只读权限 (RO)，禁止修改或上传文件");
    }
  }

  const physicalPath = isThumbnail
    ? normalizedRaw
    : toPhysicalPath(effectiveRootPath, virtualPath);

  const handler = HANDLERS[method] ?? handleMethodNotAllowed;
  const response = await handler({
    bucket,
    path: physicalPath,
    virtualPath,
    request,
    env,
    user: currentUser,
    isShareRequest: hasShareToken,
  });

  if (currentUser) {
    const headers = new Headers(response.headers);
    headers.set("X-FlareDrive-User", encodeURIComponent(currentUser.username));
    headers.set("X-FlareDrive-Role", currentUser.role);
    headers.set("X-FlareDrive-Permission", currentUser.permission);
    headers.set("X-FlareDrive-Used", String(currentUser.usedBytes || 0));
    headers.set(
      "X-FlareDrive-Quota",
      currentUser.quotaBytes === null ? "-1" : String(currentUser.quotaBytes)
    );
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  return response;
};
