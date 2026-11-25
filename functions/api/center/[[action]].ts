// functions/api/center/[[action]].ts
import {
  hashPassword,
  signSessionToken,
  timingSafeEqual,
  verifySessionToken,
} from "../../utils/crypto";
import {
  clearAuthFailures,
  ensureRootDirectoryMarkers,
  FlareDriveEnv,
  getClientIpKey,
  getMasterSecret,
  isRateLimited,
  loadUserStore,
  normalizeRootPath,
  QuotaUnit,
  recalibrateAllUsers,
  recalibrateSingleUser,
  recordAuthFailure,
  resolveBucket,
  saveUserStore,
  toPublicUser,
  UserPermission,
  UserRecord,
  UserRole,
  UserStoreData,
  validateUsername,
  verifyUserCredentials,
} from "../../utils/userStore";

const SESSION_COOKIE_NAME = "fd_center_session";
const CSRF_HEADER_VALUE = "FlareDrive-Center";

function jsonResponse(
  data: unknown,
  status: number = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(extraHeaders || {}),
    },
  });
}

function parseCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return null;
}

function extractSessionToken(request: Request): string | null {
  const auth = request.headers.get("Authorization");
  if (auth && auth.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  return parseCookie(request.headers.get("Cookie"), SESSION_COOKIE_NAME);
}

function buildSessionCookie(token: string, requestUrl: string): string {
  const isHttps = new URL(requestUrl).protocol === "https:";
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(
    token
  )}; Path=/api/center; HttpOnly; SameSite=Strict; Max-Age=86400${
    isHttps ? "; Secure" : ""
  }`;
}

function formatStoreSummary(store: UserStoreData, refreshedToken?: string) {
  return {
    totalPhysicalBytes: store.totalPhysicalBytes,
    updatedAt: store.updatedAt,
    users: store.users.map(toPublicUser),
    ...(refreshedToken ? { refreshedToken } : {}),
  };
}

function parseQuotaInput(
  quotaUnit: QuotaUnit,
  quotaValue: unknown
): { quotaUnit: QuotaUnit; quotaBytes: number | null } {
  if (quotaUnit === "unlimited") {
    return { quotaUnit: "unlimited", quotaBytes: null };
  }
  if (quotaUnit !== "MB" && quotaUnit !== "GB") {
    throw new Error("无效的配额单位");
  }
  const num = Number(quotaValue);
  if (!Number.isFinite(num) || num <= 0 || num > 1024 * 1024) {
    throw new Error("存储配额数值超出有效范围");
  }
  const multiplier =
    quotaUnit === "GB" ? 1024 * 1024 * 1024 : 1024 * 1024;
  return {
    quotaUnit,
    quotaBytes: Math.round(num * multiplier),
  };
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

async function getAuthenticatedAdmin(
  request: Request,
  bucket: R2Bucket,
  env: FlareDriveEnv
): Promise<UserRecord | null> {
  const token = extractSessionToken(request);
  if (!token) return null;

  let secret: string;
  try {
    secret = getMasterSecret(env);
  } catch {
    return null;
  }

  const payload = await verifySessionToken(token, secret);
  if (!payload) return null;

  const store = await loadUserStore(bucket, env);
  const admin = store.users.find((u) => u.username === payload.sub);
  if (!admin || !admin.enabled || admin.role !== "admin") {
    return null;
  }
  // Invalidate token immediately if admin password has been changed since token issuance
  if (!timingSafeEqual(payload.pwdFp, admin.passwordHash.slice(0, 16))) {
    return null;
  }
  return admin;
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

  // CSRF defense on all state-mutating Center endpoints
  if (
    method !== "GET" &&
    method !== "HEAD" &&
    method !== "OPTIONS" &&
    request.headers.get("X-Requested-With") !== CSRF_HEADER_VALUE
  ) {
    return jsonResponse({ error: "非法跨站请求已被拦截 (CSRF)" }, 403);
  }

  const bucket = resolveBucket(request, env);
  if (!bucket) {
    return jsonResponse(
      {
        error:
          "未检测到 R2 存储桶绑定 (BUCKET)，请检查 Cloudflare Pages 绑定配置",
      },
      500
    );
  }

  const turnstileEnabled = Boolean(
    env.TURNSTILE_SITE_KEY &&
      env.TURNSTILE_SECRET_KEY &&
      env.TURNSTILE_SITE_KEY.trim() &&
      env.TURNSTILE_SECRET_KEY.trim()
  );

  try {
    // 1. GET /api/center/config
    if (action === "config" && method === "GET") {
      const currentAdmin = await getAuthenticatedAdmin(request, bucket, env);
      return jsonResponse({
        turnstileEnabled,
        turnstileSiteKey: turnstileEnabled
          ? env.TURNSTILE_SITE_KEY!.trim()
          : null,
        authenticated: Boolean(currentAdmin),
        currentUser: currentAdmin ? toPublicUser(currentAdmin) : null,
      });
    }

    // 2. POST /api/center/login
    if (action === "login" && method === "POST") {
      const rateKey = getClientIpKey(request, "center-login");
      if (isRateLimited(rateKey)) {
        return jsonResponse(
          { error: "登录失败次数过多，请 5 分钟后再试" },
          429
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
      if (authResult.user.role !== "admin") {
        recordAuthFailure(rateKey);
        return jsonResponse(
          { error: "权限不足：仅超级管理员可登录控制中心" },
          403
        );
      }

      clearAuthFailures(rateKey);
      const secret = getMasterSecret(env);
      const token = await signSessionToken(
        authResult.user.username,
        authResult.user.passwordHash,
        secret,
        86400
      );

      return jsonResponse(
        {
          token,
          user: toPublicUser(authResult.user),
        },
        200,
        { "Set-Cookie": buildSessionCookie(token, request.url) }
      );
    }

    // 3. POST /api/center/logout
    if (action === "logout" && method === "POST") {
      const isHttps = new URL(request.url).protocol === "https:";
      const clearCookie = `${SESSION_COOKIE_NAME}=; Path=/api/center; HttpOnly; SameSite=Strict; Max-Age=0${
        isHttps ? "; Secure" : ""
      }`;
      return jsonResponse({ ok: true }, 200, { "Set-Cookie": clearCookie });
    }

    // All endpoints below require authenticated Super Admin
    const currentAdmin = await getAuthenticatedAdmin(request, bucket, env);
    if (!currentAdmin) {
      return jsonResponse(
        { error: "登录状态已过期或无管理权限，请重新登录" },
        401
      );
    }

    // 4. GET /api/center/users
    if (action === "users" && method === "GET") {
      const store = await loadUserStore(bucket, env, true);
      return jsonResponse(formatStoreSummary(store));
    }

    // 5. POST /api/center/users (Create user)
    if (action === "users" && method === "POST") {
      const body = (await request.json()) as {
        username?: string;
        password?: string;
        role?: UserRole;
        permission?: UserPermission;
        rootPath?: string;
        quotaUnit?: QuotaUnit;
        quotaValue?: number | string;
      };

      const username = validateUsername(body.username || "");
      const password = body.password || "";
      if (!password || password.length < 4 || password.length > 256) {
        return jsonResponse({ error: "初始密码长度需在 4 到 256 位之间" }, 400);
      }

      const role: UserRole = body.role === "admin" ? "admin" : "user";
      const permission: UserPermission =
        body.permission === "RO" ? "RO" : "RW";
      const rootPath = normalizeRootPath(body.rootPath || "");
      const { quotaUnit, quotaBytes } = parseQuotaInput(
        body.quotaUnit || "MB",
        body.quotaValue
      );

      const store = await loadUserStore(bucket, env, true);
      if (
        store.users.some(
          (u) => u.username.toLowerCase() === username.toLowerCase()
        )
      ) {
        return jsonResponse({ error: `用户名 "${username}" 已存在` }, 409);
      }

      if (rootPath) {
        await ensureRootDirectoryMarkers(bucket, rootPath);
      }

      const { hash, salt } = await hashPassword(password);
      const now = new Date().toISOString();
      const newUser: UserRecord = {
        username,
        passwordHash: hash,
        passwordSalt: salt,
        role,
        permission,
        rootPath,
        quotaBytes,
        quotaUnit,
        usedBytes: 0,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      };

      store.users.push(newUser);
      await saveUserStore(bucket, env, store);

      const calibrated = await recalibrateSingleUser(bucket, env, username);
      return jsonResponse(formatStoreSummary(calibrated), 201);
    }

    // 6. PUT /api/center/users (Update user / toggle status / reset password)
    if (action === "users" && method === "PUT") {
      const body = (await request.json()) as {
        username?: string;
        password?: string;
        role?: UserRole;
        permission?: UserPermission;
        rootPath?: string;
        quotaUnit?: QuotaUnit;
        quotaValue?: number | string;
        enabled?: boolean;
      };

      const username = (body.username || "").trim();
      if (!username) {
        return jsonResponse({ error: "缺少用户名参数" }, 400);
      }

      const store = await loadUserStore(bucket, env, true);
      const target = store.users.find((u) => u.username === username);
      if (!target) {
        return jsonResponse({ error: "目标用户不存在" }, 404);
      }

      const nextRole: UserRole =
        body.role !== undefined
          ? body.role === "admin"
            ? "admin"
            : "user"
          : target.role;
      const nextEnabled: boolean =
        body.enabled !== undefined ? Boolean(body.enabled) : target.enabled;

      if (target.username === currentAdmin.username) {
        if (!nextEnabled) {
          return jsonResponse(
            { error: "不能停用当前正在登录的管理员账号" },
            400
          );
        }
        if (nextRole !== "admin") {
          return jsonResponse(
            { error: "不能降级当前正在登录的超级管理员角色" },
            400
          );
        }
      }

      const remainingActiveAdmins = store.users.filter((u) => {
        const effRole = u.username === target.username ? nextRole : u.role;
        const effEnabled =
          u.username === target.username ? nextEnabled : u.enabled;
        return effRole === "admin" && effEnabled;
      });
      if (remainingActiveAdmins.length === 0) {
        return jsonResponse(
          { error: "系统至少需要保留一个启用状态的超级管理员" },
          400
        );
      }

      let selfPasswordRotated = false;
      if (body.password !== undefined && body.password !== "") {
        if (body.password.length < 4 || body.password.length > 256) {
          return jsonResponse({ error: "新密码长度需在 4 到 256 位之间" }, 400);
        }
        const { hash, salt } = await hashPassword(body.password);
        target.passwordHash = hash;
        target.passwordSalt = salt;
        if (target.username === currentAdmin.username) {
          selfPasswordRotated = true;
        }
      }

      target.role = nextRole;
      target.enabled = nextEnabled;

      if (body.permission !== undefined) {
        target.permission = body.permission === "RO" ? "RO" : "RW";
      }

      if (body.quotaUnit !== undefined) {
        const parsedQuota = parseQuotaInput(body.quotaUnit, body.quotaValue);
        target.quotaUnit = parsedQuota.quotaUnit;
        target.quotaBytes = parsedQuota.quotaBytes;
      }

      let rootPathChanged = false;
      if (body.rootPath !== undefined) {
        const normalizedRoot = normalizeRootPath(body.rootPath);
        if (normalizedRoot !== target.rootPath) {
          target.rootPath = normalizedRoot;
          rootPathChanged = true;
          if (normalizedRoot) {
            await ensureRootDirectoryMarkers(bucket, normalizedRoot);
          }
        }
      }

      target.updatedAt = new Date().toISOString();
      await saveUserStore(bucket, env, store);

      const finalStore = rootPathChanged
        ? await recalibrateSingleUser(bucket, env, target.username)
        : store;

      if (selfPasswordRotated) {
        const secret = getMasterSecret(env);
        const refreshedToken = await signSessionToken(
          target.username,
          target.passwordHash,
          secret,
          86400
        );
        return jsonResponse(
          formatStoreSummary(finalStore, refreshedToken),
          200,
          { "Set-Cookie": buildSessionCookie(refreshedToken, request.url) }
        );
      }

      return jsonResponse(formatStoreSummary(finalStore));
    }

    // 7. DELETE /api/center/users
    if (action === "users" && method === "DELETE") {
      const url = new URL(request.url);
      let username = (url.searchParams.get("username") || "").trim();
      if (!username) {
        try {
          const body = (await request.json()) as { username?: string };
          username = (body.username || "").trim();
        } catch {
          // ignore empty body
        }
      }
      if (!username) {
        return jsonResponse({ error: "缺少要删除的用户名" }, 400);
      }
      if (username === currentAdmin.username) {
        return jsonResponse(
          { error: "不能删除当前正在登录的管理员账号" },
          400
        );
      }

      const store = await loadUserStore(bucket, env, true);
      const idx = store.users.findIndex((u) => u.username === username);
      if (idx < 0) {
        return jsonResponse({ error: "用户不存在" }, 404);
      }

      const remainingAdmins = store.users.filter(
        (u) => u.username !== username && u.role === "admin" && u.enabled
      );
      if (remainingAdmins.length === 0) {
        return jsonResponse(
          { error: "系统至少需要保留一个启用状态的超级管理员" },
          400
        );
      }

      store.users.splice(idx, 1);
      await saveUserStore(bucket, env, store);
      return jsonResponse(formatStoreSummary(store));
    }

    // 8. POST /api/center/recalibrate (Single user)
    if (action === "recalibrate" && method === "POST") {
      const body = (await request.json()) as { username?: string };
      const username = (body.username || "").trim();
      if (!username) {
        return jsonResponse({ error: "缺少用户名参数" }, 400);
      }
      const updated = await recalibrateSingleUser(bucket, env, username);
      return jsonResponse(formatStoreSummary(updated));
    }

    // 9. POST /api/center/recalibrate-all (All users + physical bucket)
    if (action === "recalibrate-all" && method === "POST") {
      const updated = await recalibrateAllUsers(bucket, env);
      return jsonResponse(formatStoreSummary(updated));
    }

    return jsonResponse({ error: "Not Found" }, 404);
  } catch (err: any) {
    console.error("[Center API Error]", err);
    return jsonResponse({ error: err?.message || "请求处理失败" }, 400);
  }
};
