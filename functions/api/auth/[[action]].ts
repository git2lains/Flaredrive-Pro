// functions/api/auth/[[action]].ts
import { signDriveSessionToken } from "../../utils/crypto";
import {
  authenticateDriveSessionRequest,
  CENTER_SESSION_COOKIE_NAME,
  clearAuthFailures,
  DRIVE_SESSION_COOKIE_NAME,
  FlareDriveEnv,
  getClientIpKey,
  getMasterSecret,
  isAuthConfigured,
  isRateLimited,
  recordAuthFailure,
  resolveBucket,
  UserRecord,
  verifyUserCredentials,
  WEB_CLIENT_HEADER_VALUE,
} from "../../utils/userStore";

const DRIVE_SESSION_TTL_SECONDS = 604800; // 7 days

function jsonResponse(
  data: unknown,
  status: number = 200,
  extraHeaders?: Record<string, string> | Headers
): Response {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(JSON.stringify(data), {
    status,
    headers,
  });
}

function toDriveSessionUser(user: UserRecord) {
  return {
    username: user.username,
    role: user.role,
    permission: user.permission,
    usedBytes: user.usedBytes || 0,
    quotaBytes: user.quotaBytes,
  };
}

function buildDriveSessionCookie(token: string, requestUrl: string): string {
  const isHttps = new URL(requestUrl).protocol === "https:";
  return `${DRIVE_SESSION_COOKIE_NAME}=${encodeURIComponent(
    token
  )}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DRIVE_SESSION_TTL_SECONDS}${
    isHttps ? "; Secure" : ""
  }`;
}

async function verifyTurnstileToken(
  secretKey: string,
  token: string,
  remoteIp: string | null
): Promise<boolean> {
  const formData = new URLSearchParams();
  formData.set("secret", secretKey);
  formData.set("response", token);
  if (remoteIp) {
    formData.set("remoteip", remoteIp);
  }

  const resp = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: formData.toString(),
    }
  );
  if (!resp.ok) return false;
  const result = (await resp.json()) as { success?: boolean };
  return Boolean(result.success);
}

export const onRequest: PagesFunction<FlareDriveEnv> = async function (
  context
) {
  const { request, env, params } = context;
  const method = request.method.toUpperCase();
  const actionParts = ((params.action as string[] | undefined) || []).map((s) =>
    decodeURIComponent(s)
  );
  const action = actionParts.join("/");

  // CSRF defense on all state-mutating Drive auth endpoints
  if (
    method !== "GET" &&
    method !== "HEAD" &&
    method !== "OPTIONS" &&
    request.headers.get("X-Requested-With") !== WEB_CLIENT_HEADER_VALUE
  ) {
    return jsonResponse({ error: "非法跨站请求已被拦截 (CSRF)" }, 403);
  }

  const bucket = resolveBucket(request, env);
  if (!bucket) {
    return jsonResponse(
      {
        error:
          "未检测到 R2 存储桶绑定 (BUCKET)，请在 Cloudflare Pages「设置 -> 绑定」中添加 R2 存储桶并重新部署",
      },
      503
    );
  }

  const turnstileEnabled = Boolean(
    env.TURNSTILE_SITE_KEY &&
      env.TURNSTILE_SECRET_KEY &&
      env.TURNSTILE_SITE_KEY.trim() &&
      env.TURNSTILE_SECRET_KEY.trim()
  );

  try {
    // 1. GET /api/auth/session
    if (action === "session" && method === "GET") {
      const loginAvailable = isAuthConfigured(env);
      const publicRead = env.WEBDAV_PUBLIC_READ === "1";
      const currentUser = loginAvailable
        ? await authenticateDriveSessionRequest(request, bucket, env)
        : null;

      return jsonResponse({
        authRequired: loginAvailable && !publicRead,
        publicRead,
        loginAvailable,
        turnstileEnabled,
        turnstileSiteKey: turnstileEnabled
          ? env.TURNSTILE_SITE_KEY!.trim()
          : null,
        authenticated: Boolean(currentUser),
        user: currentUser ? toDriveSessionUser(currentUser) : null,
      });
    }

    // 2. POST /api/auth/login
    if (action === "login" && method === "POST") {
      const rateKey = getClientIpKey(request, "drive-login");
      if (isRateLimited(rateKey)) {
        return jsonResponse(
          { error: "登录失败次数过多，请 5 分钟后再试" },
          429
        );
      }

      if (!isAuthConfigured(env)) {
        return jsonResponse(
          { error: "服务端尚未配置认证环境变量 (WEBDAV_USERNAME / WEBDAV_PASSWORD)" },
          400
        );
      }

      const body = (await request.json()) as {
        username?: string;
        password?: string;
        turnstileToken?: string;
      };
      const username = (body.username || "").trim();
      const password = body.password || "";

      if (!username || !password) {
        return jsonResponse({ error: "请输入用户名和密码" }, 400);
      }

      if (turnstileEnabled) {
        const tsToken = (body.turnstileToken || "").trim();
        if (!tsToken) {
          return jsonResponse({ error: "请先完成 Cloudflare 人机验证" }, 400);
        }
        const ip = request.headers.get("CF-Connecting-IP");
        const ok = await verifyTurnstileToken(
          env.TURNSTILE_SECRET_KEY!.trim(),
          tsToken,
          ip
        );
        if (!ok) {
          recordAuthFailure(rateKey);
          return jsonResponse({ error: "人机验证未通过，请重试" }, 400);
        }
      }

      const authResult = await verifyUserCredentials(
        bucket,
        env,
        username,
        password
      );
      if (authResult.disabled) {
        recordAuthFailure(rateKey);
        return jsonResponse({ error: "该账号已被停用，无法登录" }, 403);
      }
      if (!authResult.user) {
        recordAuthFailure(rateKey);
        return jsonResponse({ error: "用户名或密码错误" }, 401);
      }

      clearAuthFailures(rateKey);
      const secret = getMasterSecret(env);
      const token = await signDriveSessionToken(
        authResult.user.username,
        authResult.user.role,
        authResult.user.passwordHash,
        secret,
        DRIVE_SESSION_TTL_SECONDS
      );

      return jsonResponse(
        {
          token,
          user: toDriveSessionUser(authResult.user),
        },
        200,
        { "Set-Cookie": buildDriveSessionCookie(token, request.url) }
      );
    }

    // 3. POST /api/auth/logout
    if (action === "logout" && method === "POST") {
      const isHttps = new URL(request.url).protocol === "https:";
      const secureAttr = isHttps ? "; Secure" : "";
      const headers = new Headers();
      headers.append(
        "Set-Cookie",
        `${DRIVE_SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr}`
      );
      headers.append(
        "Set-Cookie",
        `${CENTER_SESSION_COOKIE_NAME}=; Path=/api/center; HttpOnly; SameSite=Strict; Max-Age=0${secureAttr}`
      );
      return jsonResponse({ ok: true }, 200, headers);
    }

    return jsonResponse({ error: "Not Found" }, 404);
  } catch (err: any) {
    console.error("[Drive Auth API Error]", err);
    return jsonResponse({ error: err?.message || "请求处理失败" }, 400);
  }
};
