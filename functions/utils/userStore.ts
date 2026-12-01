// functions/utils/userStore.ts
import {
  decryptJson,
  DUMMY_PASSWORD_SALT_HEX,
  encryptJson,
  hashPassword,
  parseBasicAuthHeader,
  sha256Hex,
  timingSafeEqual,
  verifyDriveSessionToken,
  verifyPassword,
} from "./crypto";

export const SYSTEM_PREFIX = "_$flaredrive$/";
export const THUMBNAIL_PREFIX = "_$flaredrive$/thumbnails/";
export const USER_STORE_KEY = "_$flaredrive$/system/users.enc";
export const DEFAULT_ADMIN_QUOTA_BYTES = 9 * 1024 * 1024 * 1024; // 9.0 GB
export const DRIVE_SESSION_COOKIE_NAME = "fd_drive_session";
export const CENTER_SESSION_COOKIE_NAME = "fd_center_session";
export const WEB_CLIENT_HEADER_VALUE = "FlareDrive-Web";

export type UserRole = "admin" | "user";
export type UserPermission = "RW" | "RO";
export type QuotaUnit = "MB" | "GB" | "unlimited";

export interface UserRecord {
  username: string;
  passwordHash: string;
  passwordSalt: string;
  role: UserRole;
  permission: UserPermission;
  /** Empty string "" for full bucket root, or normalized prefix ending with "/" (e.g. "ServerlessLedger/") */
  rootPath: string;
  /** Quota in bytes, or null for unlimited */
  quotaBytes: number | null;
  quotaUnit: QuotaUnit;
  usedBytes: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PublicUserInfo {
  username: string;
  role: UserRole;
  permission: UserPermission;
  rootPath: string;
  quotaBytes: number | null;
  quotaUnit: QuotaUnit;
  usedBytes: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserStoreData {
  version: 1;
  totalPhysicalBytes: number;
  updatedAt: string;
  users: UserRecord[];
}

export interface FlareDriveEnv {
  BUCKET?: R2Bucket;
  WEBDAV_USERNAME?: string;
  WEBDAV_PASSWORD?: string;
  WEBDAV_PUBLIC_READ?: string;
  WEBDAV_CORS_ORIGIN?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  AUTH_SECRET?: string;
  SHARE_SALT?: string;
  [key: string]: unknown;
}

// Short-lived per-isolate cache to avoid redundant R2 reads & PBKDF2 CPU spikes on concurrent thumbnail fetches
let cachedStore: {
  secretFingerprint: string;
  expiresAt: number;
  data: UserStoreData;
} | null = null;

const verifiedAuthCache = new Map<string, number>();
const failedRateLimitMap = new Map<
  string,
  { count: number; resetAt: number }
>();
const CACHE_TTL_MS = 5000;
const AUTH_CACHE_TTL_MS = 60000;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 10;

export function clearUserStoreCache(): void {
  cachedStore = null;
  verifiedAuthCache.clear();
  failedRateLimitMap.clear();
}

export function getClientIpKey(request: Request, scope: string): string {
  const ip =
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "local";
  return `${scope}:${ip}`;
}

export function isRateLimited(key: string): boolean {
  const now = Date.now();
  const record = failedRateLimitMap.get(key);
  if (!record) return false;
  if (record.resetAt <= now) {
    failedRateLimitMap.delete(key);
    return false;
  }
  return record.count >= MAX_FAILED_ATTEMPTS;
}

export function recordAuthFailure(key: string): void {
  const now = Date.now();
  if (failedRateLimitMap.size > 1024) {
    for (const [k, v] of failedRateLimitMap.entries()) {
      if (v.resetAt <= now) failedRateLimitMap.delete(k);
    }
  }
  const existing = failedRateLimitMap.get(key);
  if (!existing || existing.resetAt <= now) {
    failedRateLimitMap.set(key, {
      count: 1,
      resetAt: now + RATE_LIMIT_WINDOW_MS,
    });
  } else {
    existing.count += 1;
  }
}

export function clearAuthFailures(key: string): void {
  failedRateLimitMap.delete(key);
}

function isR2BucketLike(val: unknown): val is R2Bucket {
  if (!val || typeof val !== "object") return false;
  const candidate = val as Record<string, unknown>;
  return (
    typeof candidate.get === "function" &&
    typeof candidate.put === "function" &&
    typeof candidate.list === "function" &&
    typeof candidate.head === "function"
  );
}

export function resolveBucket(
  request: Request,
  env: FlareDriveEnv
): R2Bucket | null {
  const url = new URL(request.url);
  const driveid = url.hostname.replace(/\..*/, "");
  const dynamicBucket = env[driveid];
  if (isR2BucketLike(dynamicBucket)) {
    return dynamicBucket;
  }
  if (isR2BucketLike(env.BUCKET)) {
    return env.BUCKET;
  }
  // Fallback: auto-discover any bound R2Bucket in env even if user named it differently (e.g. R2)
  for (const val of Object.values(env)) {
    if (isR2BucketLike(val)) {
      return val;
    }
  }
  return null;
}

export function getMasterSecret(env: FlareDriveEnv): string {
  if (env.AUTH_SECRET && env.AUTH_SECRET.trim().length > 0) {
    return env.AUTH_SECRET.trim();
  }
  if (env.WEBDAV_PASSWORD && env.WEBDAV_PASSWORD.length > 0) {
    return `${env.WEBDAV_USERNAME || "admin"}:${env.WEBDAV_PASSWORD}`;
  }
  throw new Error("WEBDAV_PASSWORD or AUTH_SECRET is not configured");
}

export function getShareSecret(env: FlareDriveEnv): string | null {
  const salt = typeof env.SHARE_SALT === "string" ? env.SHARE_SALT.trim() : "";
  let baseSecret = "";
  try {
    baseSecret = getMasterSecret(env);
  } catch {
    baseSecret = "";
  }
  if (!baseSecret && !salt) {
    return null;
  }
  return `${baseSecret}:${salt}`;
}

export function toPublicUser(user: UserRecord): PublicUserInfo {
  const { passwordHash: _h, passwordSalt: _s, ...pub } = user;
  return pub;
}

export function normalizeRootPath(raw: string): string {
  const cleaned = (raw || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (cleaned === "") {
    return "";
  }
  const segments = cleaned.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || seg === "_$flaredrive$") {
      throw new Error("非法的根目录路径前缀");
    }
  }
  return `${segments.join("/")}/`;
}

export function validateUsername(username: string): string {
  const trimmed = (username || "").trim();
  if (!trimmed) {
    throw new Error("用户名不能为空");
  }
  if (trimmed.length > 64) {
    throw new Error("用户名长度不能超过 64 个字符");
  }
  if (trimmed.includes(":") || /[\r\n\0]/.test(trimmed)) {
    throw new Error("用户名不能包含冒号或控制字符");
  }
  return trimmed;
}

export function sanitizeVirtualPath(rawPath: string): string | null {
  if (rawPath.includes("\0") || rawPath.includes("\\")) {
    return null;
  }
  const trimmed = rawPath.replace(/^\/+|\/+$/g, "");
  if (trimmed === "") {
    return "";
  }
  const segments = trimmed.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      return null;
    }
  }
  return segments.join("/");
}

export function isValidThumbnailPath(rawPath: string): boolean {
  return /^_\$flaredrive\$\/thumbnails\/[a-fA-F0-9]{16,64}\.png$/.test(
    rawPath.replace(/^\/+/, "")
  );
}

export function toPhysicalPath(rootPath: string, virtualPath: string): string {
  if (!rootPath) {
    return virtualPath;
  }
  if (!virtualPath) {
    return rootPath.slice(0, -1);
  }
  return `${rootPath}${virtualPath}`;
}

export function toVirtualPath(
  rootPath: string,
  physicalKey: string
): string | null {
  if (!rootPath) {
    return physicalKey;
  }
  const rootDirKey = rootPath.slice(0, -1);
  if (physicalKey === rootDirKey) {
    return "";
  }
  if (physicalKey.startsWith(rootPath)) {
    return physicalKey.slice(rootPath.length);
  }
  return null;
}

export async function ensureRootDirectoryMarkers(
  bucket: R2Bucket,
  rootPath: string
): Promise<void> {
  if (!rootPath) return;
  const segments = rootPath.replace(/\/+$/, "").split("/").filter(Boolean);
  let current = "";
  for (const seg of segments) {
    current = current ? `${current}/${seg}` : seg;
    const existing = await bucket.head(current);
    if (!existing) {
      await bucket.put(current, "", {
        httpMetadata: { contentType: "application/x-directory" },
      });
    }
  }
}

async function scanPrefixBytes(
  bucket: R2Bucket,
  prefix?: string
): Promise<number> {
  let total = 0;
  let cursor: string | undefined = undefined;
  do {
    const listed = await bucket.list({
      prefix: prefix || undefined,
      cursor,
    });
    for (const obj of listed.objects) {
      if (!obj.key.startsWith(SYSTEM_PREFIX)) {
        total += obj.size;
      }
    }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
  return total;
}

export async function loadUserStore(
  bucket: R2Bucket,
  env: FlareDriveEnv,
  forceRefresh: boolean = false
): Promise<UserStoreData> {
  const secret = getMasterSecret(env);
  const secretFp = await sha256Hex(secret);

  if (
    !forceRefresh &&
    cachedStore &&
    cachedStore.secretFingerprint === secretFp &&
    cachedStore.expiresAt > Date.now()
  ) {
    return cachedStore.data;
  }

  const existingObj = await bucket.get(USER_STORE_KEY);
  if (!existingObj) {
    // Bootstrap initial Super Admin from WEBDAV_USERNAME / WEBDAV_PASSWORD
    if (!env.WEBDAV_USERNAME || !env.WEBDAV_PASSWORD) {
      throw new Error("尚未配置初始管理员环境变量 WEBDAV_USERNAME / WEBDAV_PASSWORD");
    }
    const { hash, salt } = await hashPassword(env.WEBDAV_PASSWORD);
    const totalPhysicalBytes = await scanPrefixBytes(bucket);
    const now = new Date().toISOString();

    const initialStore: UserStoreData = {
      version: 1,
      totalPhysicalBytes,
      updatedAt: now,
      users: [
        {
          username: env.WEBDAV_USERNAME,
          passwordHash: hash,
          passwordSalt: salt,
          role: "admin",
          permission: "RW",
          rootPath: "",
          quotaBytes: DEFAULT_ADMIN_QUOTA_BYTES,
          quotaUnit: "GB",
          usedBytes: totalPhysicalBytes,
          enabled: true,
          createdAt: now,
          updatedAt: now,
        },
      ],
    };

    await saveUserStore(bucket, env, initialStore);
    return initialStore;
  }

  const rawText = await existingObj.text();
  const data = await decryptJson<UserStoreData>(rawText, secret);
  cachedStore = {
    secretFingerprint: secretFp,
    expiresAt: Date.now() + CACHE_TTL_MS,
    data,
  };
  return data;
}

export async function saveUserStore(
  bucket: R2Bucket,
  env: FlareDriveEnv,
  data: UserStoreData
): Promise<void> {
  const secret = getMasterSecret(env);
  const secretFp = await sha256Hex(secret);
  data.updatedAt = new Date().toISOString();

  const encrypted = await encryptJson(data, secret);
  await bucket.put(USER_STORE_KEY, encrypted, {
    httpMetadata: { contentType: "application/octet-stream" },
  });

  cachedStore = {
    secretFingerprint: secretFp,
    expiresAt: Date.now() + CACHE_TTL_MS,
    data,
  };
}

export async function verifyUserCredentials(
  bucket: R2Bucket,
  env: FlareDriveEnv,
  username: string,
  password: string
): Promise<{ user: UserRecord | null; disabled?: boolean }> {
  const store = await loadUserStore(bucket, env);
  const user = store.users.find((u) => u.username === username);
  if (!user) {
    // Perform dummy PBKDF2 work to prevent timing-based username enumeration
    await hashPassword(password, DUMMY_PASSWORD_SALT_HEX);
    return { user: null };
  }
  if (!user.enabled) {
    await hashPassword(password, user.passwordSalt);
    return { user: null, disabled: true };
  }

  const cacheKey = await sha256Hex(
    `${user.username}:${password}:${user.passwordHash}:${user.updatedAt}`
  );
  const cachedExp = verifiedAuthCache.get(cacheKey);
  if (cachedExp && cachedExp > Date.now()) {
    return { user };
  }

  const ok = await verifyPassword(password, user.passwordHash, user.passwordSalt);
  if (!ok) {
    return { user: null };
  }

  if (verifiedAuthCache.size > 128) {
    verifiedAuthCache.clear();
  }
  verifiedAuthCache.set(cacheKey, Date.now() + AUTH_CACHE_TTL_MS);
  return { user };
}

export function isAuthConfigured(env: FlareDriveEnv): boolean {
  return Boolean(
    (env.WEBDAV_USERNAME && env.WEBDAV_PASSWORD) ||
      (env.AUTH_SECRET && env.AUTH_SECRET.trim().length > 0)
  );
}

export function parseCookieValue(
  cookieHeader: string | null,
  name: string
): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function extractDriveSessionToken(
  request: Request,
  options?: { allowCookie?: boolean }
): string | null {
  const auth = request.headers.get("Authorization");
  if (auth && auth.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  if (options?.allowCookie !== false) {
    return parseCookieValue(
      request.headers.get("Cookie"),
      DRIVE_SESSION_COOKIE_NAME
    );
  }
  return null;
}

export async function authenticateDriveSessionRequest(
  request: Request,
  bucket: R2Bucket,
  env: FlareDriveEnv,
  options?: { allowCookie?: boolean }
): Promise<UserRecord | null> {
  const token = extractDriveSessionToken(request, options);
  if (!token) return null;

  let masterSecret: string;
  try {
    masterSecret = getMasterSecret(env);
  } catch {
    return null;
  }

  const payload = await verifyDriveSessionToken(token, masterSecret);
  if (!payload) return null;

  const store = await loadUserStore(bucket, env);
  const user = store.users.find((u) => u.username === payload.sub);
  if (
    !user ||
    !user.enabled ||
    !timingSafeEqual(payload.pwdFp, user.passwordHash.slice(0, 16))
  ) {
    return null;
  }
  return user;
}

export async function authenticateBasicRequest(
  request: Request,
  bucket: R2Bucket,
  env: FlareDriveEnv
): Promise<{ user: UserRecord | null; disabled?: boolean; missingHeader?: boolean }> {
  const authHeader = request.headers.get("Authorization");
  if (!authHeader) {
    return { user: null, missingHeader: true };
  }
  const parsed = parseBasicAuthHeader(authHeader);
  if (!parsed) {
    return { user: null };
  }
  return verifyUserCredentials(bucket, env, parsed.username, parsed.password);
}

export function checkQuotaAvailable(
  user: UserRecord,
  additionalBytes: number
): boolean {
  if (user.quotaBytes === null || user.quotaBytes <= 0) {
    return true;
  }
  if (additionalBytes <= 0) {
    return true;
  }
  return user.usedBytes + additionalBytes <= user.quotaBytes;
}

export async function applyStorageDelta(
  bucket: R2Bucket,
  env: FlareDriveEnv,
  physicalPath: string,
  deltaBytes: number
): Promise<void> {
  if (deltaBytes === 0 || physicalPath.startsWith(SYSTEM_PREFIX)) {
    return;
  }
  const store = await loadUserStore(bucket, env);
  store.totalPhysicalBytes = Math.max(0, store.totalPhysicalBytes + deltaBytes);

  for (const user of store.users) {
    if (user.rootPath === "" || physicalPath.startsWith(user.rootPath)) {
      user.usedBytes = Math.max(0, user.usedBytes + deltaBytes);
    }
  }
  await saveUserStore(bucket, env, store);
}

export async function recalibrateSingleUser(
  bucket: R2Bucket,
  env: FlareDriveEnv,
  username: string
): Promise<UserStoreData> {
  const store = await loadUserStore(bucket, env, true);
  const user = store.users.find((u) => u.username === username);
  if (!user) {
    throw new Error("用户不存在");
  }

  if (user.rootPath === "") {
    const total = await scanPrefixBytes(bucket);
    user.usedBytes = total;
    store.totalPhysicalBytes = total;
  } else {
    user.usedBytes = await scanPrefixBytes(bucket, user.rootPath);
  }
  user.updatedAt = new Date().toISOString();
  await saveUserStore(bucket, env, store);
  return store;
}

export async function recalibrateAllUsers(
  bucket: R2Bucket,
  env: FlareDriveEnv
): Promise<UserStoreData> {
  const store = await loadUserStore(bucket, env, true);
  const perUserTotals = new Map<string, number>();
  for (const u of store.users) {
    perUserTotals.set(u.username, 0);
  }

  let totalPhysicalBytes = 0;
  let cursor: string | undefined = undefined;
  do {
    const listed = await bucket.list({ cursor });
    for (const obj of listed.objects) {
      if (obj.key.startsWith(SYSTEM_PREFIX)) continue;
      totalPhysicalBytes += obj.size;
      for (const u of store.users) {
        if (u.rootPath === "" || obj.key.startsWith(u.rootPath)) {
          perUserTotals.set(
            u.username,
            (perUserTotals.get(u.username) || 0) + obj.size
          );
        }
      }
    }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);

  const now = new Date().toISOString();
  store.totalPhysicalBytes = totalPhysicalBytes;
  for (const u of store.users) {
    u.usedBytes = perUserTotals.get(u.username) || 0;
    u.updatedAt = now;
  }
  await saveUserStore(bucket, env, store);
  return store;
}
