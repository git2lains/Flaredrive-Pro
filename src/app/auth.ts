// src/app/auth.ts
import { setStoredCenterToken } from "../center/api";

export const WEB_CLIENT_HEADER = "FlareDrive-Web";
const DRIVE_TOKEN_STORAGE_KEY = "fd_drive_token";

export interface DriveUserSummary {
  username: string;
  role: "admin" | "user";
  permission: "RW" | "RO";
  usedBytes: number;
  quotaBytes: number | null;
}

export interface DriveAuthSessionResponse {
  authRequired: boolean;
  publicRead: boolean;
  loginAvailable: boolean;
  turnstileEnabled: boolean;
  turnstileSiteKey: string | null;
  authenticated: boolean;
  user: DriveUserSummary | null;
}

const unauthorizedListeners = new Set<() => void>();

export function onDriveUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export function emitDriveUnauthorized(): void {
  unauthorizedListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  });
}

export function getStoredDriveToken(): string | null {
  try {
    return localStorage.getItem(DRIVE_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredDriveToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(DRIVE_TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(DRIVE_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function buildDriveAuthHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra || {});
  headers.set("X-Requested-With", WEB_CLIENT_HEADER);
  const token = getStoredDriveToken();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  return headers;
}

async function driveAuthFetch<T>(
  action: string,
  init?: RequestInit
): Promise<T> {
  const headers = buildDriveAuthHeaders(init?.headers);
  if (!headers.has("Content-Type") && init?.body) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`/api/auth/${action}`, {
    ...init,
    headers,
    credentials: "same-origin",
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && action !== "login") {
      setStoredDriveToken(null);
      emitDriveUnauthorized();
    }
    throw new Error((data as any)?.error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export async function fetchDriveSession(): Promise<DriveAuthSessionResponse> {
  const res = await driveAuthFetch<DriveAuthSessionResponse>("session", {
    method: "GET",
  });
  if (!res.authenticated && getStoredDriveToken()) {
    setStoredDriveToken(null);
  }
  return res;
}

export async function loginDrive(params: {
  username: string;
  password: string;
  turnstileToken?: string;
}): Promise<{ token: string; user: DriveUserSummary }> {
  const result = await driveAuthFetch<{
    token: string;
    user: DriveUserSummary;
  }>("login", {
    method: "POST",
    body: JSON.stringify(params),
  });
  setStoredDriveToken(result.token);
  return result;
}

export async function logoutDrive(): Promise<void> {
  try {
    await driveAuthFetch<{ ok: boolean }>("logout", { method: "POST" });
  } catch {
    // Clear client session state even if network/server logout fails
  } finally {
    setStoredDriveToken(null);
    setStoredCenterToken(null);
  }
}

export async function createShareLink(
  params: { path: string; expiresInSeconds: number },
  signal?: AbortSignal
): Promise<{ token: string | null; expiresAt: number | null }> {
  return driveAuthFetch<{ token: string | null; expiresAt: number | null }>(
    "share",
    {
      method: "POST",
      body: JSON.stringify(params),
      signal,
    }
  );
}
