// src/center/api.ts
export type UserRole = "admin" | "user";
export type UserPermission = "RW" | "RO";
export type QuotaUnit = "MB" | "GB" | "unlimited";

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

export interface CenterConfigResponse {
  turnstileEnabled: boolean;
  turnstileSiteKey: string | null;
  authenticated: boolean;
  currentUser: PublicUserInfo | null;
}

export interface UsersSummaryResponse {
  totalPhysicalBytes: number;
  updatedAt: string;
  users: PublicUserInfo[];
  refreshedToken?: string;
}

export interface UpsertUserPayload {
  username: string;
  password?: string;
  role: UserRole;
  permission: UserPermission;
  rootPath: string;
  quotaUnit: QuotaUnit;
  quotaValue?: number;
  enabled?: boolean;
}

const SESSION_STORAGE_KEY = "fd_center_token";

export function getStoredCenterToken(): string | null {
  try {
    return sessionStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredCenterToken(token: string | null): void {
  try {
    if (token) {
      sessionStorage.setItem(SESSION_STORAGE_KEY, token);
    } else {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

async function centerFetch<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const headers = new Headers(init?.headers || {});
  headers.set("X-Requested-With", "FlareDrive-Center");
  if (!headers.has("Content-Type") && init?.body) {
    headers.set("Content-Type", "application/json");
  }
  const token = getStoredCenterToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const res = await fetch(`/api/center/${path}`, {
    ...init,
    headers,
    credentials: "same-origin",
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== "login") {
      setStoredCenterToken(null);
    }
    throw new Error((data as any)?.error || `请求失败 (${res.status})`);
  }
  if ((data as any)?.refreshedToken) {
    setStoredCenterToken((data as any).refreshedToken);
  }
  return data as T;
}

export async function fetchCenterConfig(): Promise<CenterConfigResponse> {
  return centerFetch<CenterConfigResponse>("config", { method: "GET" });
}

export async function loginCenter(params: {
  username: string;
  password: string;
  turnstileToken?: string;
}): Promise<{ token: string; user: PublicUserInfo }> {
  const result = await centerFetch<{ token: string; user: PublicUserInfo }>(
    "login",
    {
      method: "POST",
      body: JSON.stringify(params),
    }
  );
  setStoredCenterToken(result.token);
  return result;
}

export async function logoutCenter(): Promise<void> {
  try {
    await centerFetch("logout", { method: "POST" });
  } finally {
    setStoredCenterToken(null);
  }
}

export async function fetchCenterUsers(): Promise<UsersSummaryResponse> {
  return centerFetch<UsersSummaryResponse>("users", { method: "GET" });
}

export async function createCenterUser(
  payload: UpsertUserPayload
): Promise<UsersSummaryResponse> {
  return centerFetch<UsersSummaryResponse>("users", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateCenterUser(
  payload: Partial<UpsertUserPayload> & { username: string }
): Promise<UsersSummaryResponse> {
  return centerFetch<UsersSummaryResponse>("users", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function deleteCenterUser(
  username: string
): Promise<UsersSummaryResponse> {
  return centerFetch<UsersSummaryResponse>(
    `users?username=${encodeURIComponent(username)}`,
    { method: "DELETE" }
  );
}

export async function recalibrateUserStorage(
  username: string
): Promise<UsersSummaryResponse> {
  return centerFetch<UsersSummaryResponse>("recalibrate", {
    method: "POST",
    body: JSON.stringify({ username }),
  });
}

export async function recalibrateAllStorage(): Promise<UsersSummaryResponse> {
  return centerFetch<UsersSummaryResponse>("recalibrate-all", {
    method: "POST",
  });
}
