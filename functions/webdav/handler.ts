import {
  forbidden,
  notFound,
  parseBucketPath,
  RequestHandlerParams,
  ShareVerificationContext,
  WEBDAV_ENDPOINT,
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
  computeShareUid,
  parseAndUnmaskShareToken,
  timingSafeEqualBytes,
  verifyShareTokenSig,
} from "../utils/crypto";
import {
  authenticateBasicRequest,
  authenticateDriveSessionRequest,
  clearAuthFailures,
  FlareDriveEnv,
  getClientIpKey,
  getShareSecret,
  isAuthConfigured,
  isRateLimited,
  isValidThumbnailPath,
  loadUserStore,
  recordAuthFailure,
  resolveBucket,
  sanitizeVirtualPath,
  SYSTEM_PREFIX,
  toPhysicalPath,
  UserRecord,
  WEB_CLIENT_HEADER_VALUE,
} from "../utils/userStore";

export const ALLOW_METHODS =
  "OPTIONS, PROPFIND, PROPPATCH, MKCOL, GET, HEAD, POST, PUT, DELETE, COPY, MOVE, LOCK, UNLOCK";

export const ALLOW_HEADERS =
  "Authorization, Content-Type, Depth, Destination, Overwrite, If, Lock-Token, Timeout, Range, If-Match, If-None-Match, If-Modified-Since, If-Unmodified-Since, Accept, Cache-Control, Content-Disposition, X-Requested-With, fd-thumbnail";

export const EXPOSE_HEADERS =
  "DAV, Allow, ETag, Last-Modified, Content-Length, Content-Type, Content-Range, Lock-Token, WWW-Authenticate, X-FlareDrive-User, X-FlareDrive-Role, X-FlareDrive-Permission, X-FlareDrive-Used, X-FlareDrive-Quota";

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

function handleRequestOptions(): Response {
  return new Response(null, {
    status: 200,
    headers: {
      Allow: Object.keys(HANDLERS).join(", "),
      DAV: "1, 2",
    },
  });
}

function handleMethodNotAllowed(): Response {
  return new Response(null, { status: 405 });
}

function unauthorizedResponse(suppressBasicChallenge: boolean = false): Response {
  const headers: Record<string, string> = {};
  if (!suppressBasicChallenge) {
    headers["WWW-Authenticate"] = `Basic realm="WebDAV"`;
  }
  return new Response("Unauthorized", {
    status: 401,
    headers,
  });
}

function attachUserHeaders(response: Response, user: UserRecord): Response {
  const headers = new Headers(response.headers);
  headers.set("X-FlareDrive-User", encodeURIComponent(user.username));
  headers.set("X-FlareDrive-Role", user.role);
  headers.set("X-FlareDrive-Permission", user.permission);
  headers.set("X-FlareDrive-Used", String(user.usedBytes || 0));
  headers.set(
    "X-FlareDrive-Quota",
    user.quotaBytes === null ? "-1" : String(user.quotaBytes)
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function withWebdavCors(
  response: Response,
  env?: FlareDriveEnv
): Response {
  const headers = new Headers(response.headers);
  const configuredOrigin =
    typeof env?.WEBDAV_CORS_ORIGIN === "string"
      ? env.WEBDAV_CORS_ORIGIN.trim()
      : "";
  const allowOrigin = configuredOrigin || "*";

  headers.set("Access-Control-Allow-Origin", allowOrigin);
  headers.set("Access-Control-Allow-Methods", ALLOW_METHODS);
  headers.set("Access-Control-Allow-Headers", ALLOW_HEADERS);
  headers.set("Access-Control-Expose-Headers", EXPOSE_HEADERS);
  headers.set("Access-Control-Max-Age", "86400");

  if (allowOrigin !== "*") {
    const existingVary = headers.get("Vary");
    if (!existingVary) {
      headers.set("Vary", "Origin");
    } else if (
      !existingVary
        .split(",")
        .map((v) => v.trim().toLowerCase())
        .includes("origin")
    ) {
      headers.set("Vary", `${existingVary}, Origin`);
    }
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function dispatchWebdavInner(
  context: EventContext<FlareDriveEnv, any, any>,
  options?: { rawPath?: string; endpointPrefix?: string }
): Promise<Response> {
  const env = context.env;
  const request: Request = context.request;
  const method = request.method.toUpperCase();
  const hasAuthHeader = Boolean(request.headers.get("Authorization"));
  const isWebUiClient =
    request.headers.get("X-Requested-With") === WEB_CLIENT_HEADER_VALUE;
  const secFetchDest = request.headers.get("Sec-Fetch-Dest");
  const suppressBasicChallenge =
    isWebUiClient ||
    secFetchDest === "image" ||
    secFetchDest === "video" ||
    secFetchDest === "audio";
  const ipRateKey = getClientIpKey(request, "webdav");

  if (method === "OPTIONS") {
    const isPreflight = request.headers.has("Access-Control-Request-Method");
    if (isPreflight || !hasAuthHeader || isWebUiClient) {
      if (isWebUiClient && !isPreflight) {
        const bucket = resolveBucket(request, env);
        if (bucket && isAuthConfigured(env)) {
          const sessionUser = await authenticateDriveSessionRequest(
            request,
            bucket,
            env
          );
          if (sessionUser) {
            return attachUserHeaders(handleRequestOptions(), sessionUser);
          }
        }
      }
      return handleRequestOptions();
    }

    const bucket = resolveBucket(request, env);
    if (bucket && isAuthConfigured(env)) {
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
      return attachUserHeaders(handleRequestOptions(), auth.user);
    }

    return handleRequestOptions();
  }

  let bucket: R2Bucket | null;
  let rawPath: string;
  if (options?.rawPath !== undefined) {
    bucket = resolveBucket(request, env);
    rawPath = options.rawPath;
  } else {
    try {
      [bucket, rawPath] = parseBucketPath(context);
    } catch {
      return new Response("Bad Request", { status: 400 });
    }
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
  // Share token must never apply to system/thumbnail paths or root empty path
  const hasShareParam =
    ["GET", "HEAD"].includes(method) &&
    !isSystemPath &&
    virtualPath !== "" &&
    url.searchParams.has("s");

  const isPublicReadCandidate =
    env.WEBDAV_PUBLIC_READ === "1" &&
    ["GET", "HEAD", "PROPFIND"].includes(method);

  let currentUser: UserRecord | null = null;
  let effectiveRootPath = "";
  let shareContext: ShareVerificationContext | undefined = undefined;

  if (hasShareParam) {
    const rawShareToken = (url.searchParams.get("s") || "").trim();
    const shareSecret = getShareSecret(env);
    if (!rawShareToken || !shareSecret) {
      return notFound();
    }

    const unmasked = await parseAndUnmaskShareToken(rawShareToken, shareSecret);
    if (!unmasked) {
      return notFound();
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (unmasked.expiresAtSec > 0 && nowSec > unmasked.expiresAtSec) {
      return notFound();
    }

    const candidates: Array<{ username: string; rootPath: string }> = [];
    if (env.WEBDAV_PUBLIC_READ === "1") {
      const anonUid = await computeShareUid("", shareSecret);
      if (timingSafeEqualBytes(unmasked.uidBytes, anonUid)) {
        candidates.push({ username: "", rootPath: "" });
      }
    }

    if (isAuthConfigured(env)) {
      const store = await loadUserStore(bucket, env);
      for (const u of store.users) {
        if (!u.enabled) continue;
        const userUid = await computeShareUid(u.username, shareSecret);
        if (timingSafeEqualBytes(unmasked.uidBytes, userUid)) {
          candidates.push({ username: u.username, rootPath: u.rootPath });
        }
      }
    }

    if (candidates.length === 0) {
      return notFound();
    }

    if (candidates.length === 1) {
      effectiveRootPath = candidates[0].rootPath;
      shareContext = {
        sigBytes: unmasked.sigBytes,
        shareSecret,
        username: candidates[0].username,
        expiresAtSec: unmasked.expiresAtSec,
      };
    } else {
      let matched: { username: string; rootPath: string } | null = null;
      for (const candidate of candidates) {
        const candidatePath = toPhysicalPath(candidate.rootPath, virtualPath);
        const headObj = await bucket.head(candidatePath);
        if (
          !headObj ||
          headObj.httpMetadata?.contentType === "application/x-directory"
        ) {
          continue;
        }
        const sigOk = await verifyShareTokenSig({
          sigBytes: unmasked.sigBytes,
          shareSecret,
          virtualPath,
          size: headObj.size,
          uploadedMs: headObj.uploaded.getTime(),
          username: candidate.username,
          expiresAtSec: unmasked.expiresAtSec,
        });
        if (sigOk) {
          matched = candidate;
          break;
        }
      }
      if (!matched) {
        return notFound();
      }
      effectiveRootPath = matched.rootPath;
      shareContext = {
        sigBytes: unmasked.sigBytes,
        shareSecret,
        username: matched.username,
        expiresAtSec: unmasked.expiresAtSec,
      };
    }
  } else if (isWebUiClient) {
    const sessionUser = isAuthConfigured(env)
      ? await authenticateDriveSessionRequest(request, bucket, env)
      : null;
    if (sessionUser) {
      currentUser = sessionUser;
      effectiveRootPath = sessionUser.rootPath;
    } else if (isPublicReadCandidate) {
      effectiveRootPath = "";
    } else if (!isAuthConfigured(env)) {
      return forbidden("WebDAV protocol is not enabled");
    } else {
      return unauthorizedResponse(true);
    }
  } else {
    if ((method === "GET" || method === "HEAD") && isAuthConfigured(env)) {
      const cookieUser = await authenticateDriveSessionRequest(
        request,
        bucket,
        env,
        { allowCookie: true }
      );
      if (cookieUser) {
        currentUser = cookieUser;
        effectiveRootPath = cookieUser.rootPath;
      }
    }

    if (!currentUser) {
      const hasBasicAuth = Boolean(
        request.headers.get("Authorization")?.startsWith("Basic ")
      );
      if (isPublicReadCandidate && !hasBasicAuth) {
        effectiveRootPath = "";
      } else {
        if (!isAuthConfigured(env)) {
          return forbidden("WebDAV protocol is not enabled");
        }

        if (isRateLimited(ipRateKey)) {
          return new Response(
            "Too Many Failed Attempts, Please Try Again Later",
            {
              status: 429,
            }
          );
        }

        const auth = await authenticateBasicRequest(request, bucket, env);
        if (!auth.user) {
          if (!auth.missingHeader) {
            recordAuthFailure(ipRateKey);
          }
          return unauthorizedResponse(suppressBasicChallenge);
        }
        clearAuthFailures(ipRateKey);
        currentUser = auth.user;
        effectiveRootPath = auth.user.rootPath;
      }
    }
  }

  // Enforce RO vs RW permissions
  if (!READ_ONLY_SAFE_METHODS.has(method)) {
    if (!currentUser) {
      return unauthorizedResponse(suppressBasicChallenge);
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
    isShareRequest: hasShareParam,
    shareContext,
    endpointPrefix: options?.endpointPrefix ?? WEBDAV_ENDPOINT,
  });

  if (currentUser) {
    return attachUserHeaders(response, currentUser);
  }

  return response;
}

export async function dispatchWebdavRequest(
  context: EventContext<FlareDriveEnv, any, any>,
  options?: { rawPath?: string; endpointPrefix?: string }
): Promise<Response> {
  const response = await dispatchWebdavInner(context, options);
  return withWebdavCors(response, context.env);
}
