// functions/utils/crypto.ts
// Zero-dependency Web Crypto utilities for Cloudflare Workers / Pages Functions:
// - AES-256-GCM authenticated encryption for R2 user store
// - PBKDF2-HMAC-SHA256 password hashing (60,000 iterations, Workers-safe)
// - HMAC-SHA256 stateless admin session token signing & verification

const PBKDF2_ITERATIONS = 60000;
const AES_SALT = "flaredrive-pro:aes-256-gcm:v1";
const HMAC_SALT = "flaredrive-pro:center-session-hmac:v1";
const DRIVE_HMAC_SALT = "flaredrive-pro:drive-session-hmac:v1";
const SHARE_UID_SALT = "flaredrive-pro:share-uid-hmac:v2";
const SHARE_SIG_SALT = "flaredrive-pro:share-sig-hmac:v2";
const SHARE_MASK_SALT = "flaredrive-pro:share-mask-hmac:v2";
export const DUMMY_PASSWORD_SALT_HEX = "0123456789abcdef0123456789abcdef";

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    throw new Error("Invalid hex string");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function base64UrlToBytes(b64url: string): Uint8Array {
  let b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4 !== 0) {
    b64 += "=";
  }
  return base64ToBytes(b64);
}

export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input)
  );
  return bytesToHex(new Uint8Array(digest));
}

export async function hashPassword(
  password: string,
  existingSaltHex?: string
): Promise<{ hash: string; salt: string }> {
  const saltBytes = existingSaltHex
    ? hexToBytes(existingSaltHex)
    : crypto.getRandomValues(new Uint8Array(16));

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );

  return {
    hash: bytesToHex(new Uint8Array(derivedBits)),
    salt: bytesToHex(saltBytes),
  };
}

export async function verifyPassword(
  password: string,
  expectedHash: string,
  saltHex: string
): Promise<boolean> {
  try {
    const { hash } = await hashPassword(password, saltHex);
    return timingSafeEqual(hash, expectedHash);
  } catch {
    return false;
  }
}

async function deriveAesGcmKey(masterSecret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(masterSecret),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );

  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: enc.encode(AES_SALT),
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export interface EncryptedEnvelope {
  v: 1;
  alg: "AES-256-GCM";
  iv: string;
  ct: string;
}

export async function encryptJson(
  data: unknown,
  masterSecret: string
): Promise<string> {
  const key = await deriveAesGcmKey(masterSecret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(data));

  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    key,
    plaintext
  );

  const envelope: EncryptedEnvelope = {
    v: 1,
    alg: "AES-256-GCM",
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ciphertext)),
  };
  return JSON.stringify(envelope);
}

export async function decryptJson<T>(
  rawEnvelope: string,
  masterSecret: string
): Promise<T> {
  const parsed = JSON.parse(rawEnvelope) as EncryptedEnvelope;
  if (!parsed || parsed.v !== 1 || parsed.alg !== "AES-256-GCM") {
    throw new Error("Unsupported encrypted store format");
  }

  const key = await deriveAesGcmKey(masterSecret);
  const iv = base64ToBytes(parsed.iv);
  const ct = base64ToBytes(parsed.ct);

  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    key,
    ct
  );

  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}

export interface AdminSessionPayload {
  sub: string;
  role: "admin";
  pwdFp: string;
  iat: number;
  exp: number;
}

export interface DriveSessionPayload {
  sub: string;
  role: "admin" | "user";
  pwdFp: string;
  iat: number;
  exp: number;
}

async function deriveHmacKey(
  masterSecret: string,
  salt: string = HMAC_SALT
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest(
    "SHA-256",
    enc.encode(`${salt}:${masterSecret}`)
  );
  return crypto.subtle.importKey(
    "raw",
    digest,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signSessionToken(
  username: string,
  passwordHash: string,
  masterSecret: string,
  ttlSeconds: number = 86400
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: AdminSessionPayload = {
    sub: username,
    role: "admin",
    pwdFp: passwordHash.slice(0, 16),
    iat: now,
    exp: now + ttlSeconds,
  };
  const payloadPart = bytesToBase64Url(
    new TextEncoder().encode(JSON.stringify(payload))
  );
  const key = await deriveHmacKey(masterSecret);
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payloadPart)
  );
  const sigPart = bytesToBase64Url(new Uint8Array(sig));
  return `${payloadPart}.${sigPart}`;
}

export async function verifySessionToken(
  token: string,
  masterSecret: string
): Promise<AdminSessionPayload | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [payloadPart, sigPart] = parts;
    const key = await deriveHmacKey(masterSecret);
    const sigBytes = base64UrlToBytes(sigPart);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      new TextEncoder().encode(payloadPart)
    );
    if (!valid) return null;

    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlToBytes(payloadPart))
    ) as AdminSessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (
      !payload.sub ||
      payload.role !== "admin" ||
      !payload.pwdFp ||
      payload.exp <= now
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export async function signDriveSessionToken(
  username: string,
  role: "admin" | "user",
  passwordHash: string,
  masterSecret: string,
  ttlSeconds: number = 604800
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: DriveSessionPayload = {
    sub: username,
    role,
    pwdFp: passwordHash.slice(0, 16),
    iat: now,
    exp: now + ttlSeconds,
  };
  const payloadPart = bytesToBase64Url(
    new TextEncoder().encode(JSON.stringify(payload))
  );
  const key = await deriveHmacKey(masterSecret, DRIVE_HMAC_SALT);
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payloadPart)
  );
  const sigPart = bytesToBase64Url(new Uint8Array(sig));
  return `${payloadPart}.${sigPart}`;
}

export async function verifyDriveSessionToken(
  token: string,
  masterSecret: string
): Promise<DriveSessionPayload | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [payloadPart, sigPart] = parts;
    const key = await deriveHmacKey(masterSecret, DRIVE_HMAC_SALT);
    const sigBytes = base64UrlToBytes(sigPart);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      new TextEncoder().encode(payloadPart)
    );
    if (!valid) return null;

    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlToBytes(payloadPart))
    ) as DriveSessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (
      !payload.sub ||
      (payload.role !== "admin" && payload.role !== "user") ||
      !payload.pwdFp ||
      payload.exp <= now
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

let cachedShareKeys: {
  secret: string;
  uidKey: CryptoKey;
  sigKey: CryptoKey;
  maskKey: CryptoKey;
} | null = null;

async function getShareCryptoKeys(shareSecret: string): Promise<{
  uidKey: CryptoKey;
  sigKey: CryptoKey;
  maskKey: CryptoKey;
}> {
  if (cachedShareKeys && cachedShareKeys.secret === shareSecret) {
    return {
      uidKey: cachedShareKeys.uidKey,
      sigKey: cachedShareKeys.sigKey,
      maskKey: cachedShareKeys.maskKey,
    };
  }
  const [uidKey, sigKey, maskKey] = await Promise.all([
    deriveHmacKey(shareSecret, SHARE_UID_SALT),
    deriveHmacKey(shareSecret, SHARE_SIG_SALT),
    deriveHmacKey(shareSecret, SHARE_MASK_SALT),
  ]);
  cachedShareKeys = { secret: shareSecret, uidKey, sigKey, maskKey };
  return { uidKey, sigKey, maskKey };
}

export async function computeShareUid(
  username: string,
  shareSecret: string
): Promise<Uint8Array> {
  const { uidKey } = await getShareCryptoKeys(shareSecret);
  const mac = await crypto.subtle.sign(
    "HMAC",
    uidKey,
    new TextEncoder().encode(username)
  );
  return new Uint8Array(mac, 0, 4);
}

function buildShareSigInput(
  virtualPath: string,
  size: number,
  uploadedMs: number,
  username: string,
  expiresAtSec: number
): Uint8Array {
  const mtimeSec = Math.floor(uploadedMs / 1000);
  const expSec = Math.max(0, Math.floor(expiresAtSec));
  return new TextEncoder().encode(
    `${virtualPath}\0${size}\0${mtimeSec}\0${username}\0${expSec}`
  );
}

export async function createShareToken(params: {
  shareSecret: string;
  username: string;
  virtualPath: string;
  size: number;
  uploadedMs: number;
  expiresAtSec: number;
  precomputedUid?: Uint8Array;
}): Promise<string> {
  const expSec = Math.max(0, Math.floor(params.expiresAtSec));
  if (expSec > 0xffffffff) {
    throw new Error("Share expiration timestamp exceeds uint32 range");
  }
  const { sigKey, maskKey } = await getShareCryptoKeys(params.shareSecret);
  const uidBytes =
    params.precomputedUid ??
    (await computeShareUid(params.username, params.shareSecret));
  const sigInput = buildShareSigInput(
    params.virtualPath,
    params.size,
    params.uploadedMs,
    params.username,
    expSec
  );
  const sigFull = await crypto.subtle.sign("HMAC", sigKey, sigInput);
  const sigBytes = new Uint8Array(sigFull, 0, 12);
  const maskFull = await crypto.subtle.sign("HMAC", maskKey, sigBytes);
  const maskBytes = new Uint8Array(maskFull, 0, 8);

  const header = new Uint8Array(8);
  header.set(uidBytes, 0);
  new DataView(header.buffer).setUint32(4, expSec, false);

  const out = new Uint8Array(20);
  for (let i = 0; i < 8; i++) {
    out[i] = header[i] ^ maskBytes[i];
  }
  out.set(sigBytes, 8);
  return bytesToBase64Url(out);
}

export async function parseAndUnmaskShareToken(
  token: string,
  shareSecret: string
): Promise<{
  uidBytes: Uint8Array;
  expiresAtSec: number;
  sigBytes: Uint8Array;
} | null> {
  if (!/^[A-Za-z0-9_-]{27}$/.test(token)) {
    return null;
  }
  try {
    const tokenBytes = base64UrlToBytes(token);
    if (tokenBytes.length !== 20 || bytesToBase64Url(tokenBytes) !== token) {
      return null;
    }
    const maskedHeader = tokenBytes.slice(0, 8);
    const sigBytes = tokenBytes.slice(8, 20);
    const { maskKey } = await getShareCryptoKeys(shareSecret);
    const maskFull = await crypto.subtle.sign("HMAC", maskKey, sigBytes);
    const maskBytes = new Uint8Array(maskFull, 0, 8);

    const header = new Uint8Array(8);
    for (let i = 0; i < 8; i++) {
      header[i] = maskedHeader[i] ^ maskBytes[i];
    }
    const uidBytes = header.slice(0, 4);
    const expiresAtSec = new DataView(header.buffer).getUint32(4, false);
    return { uidBytes, expiresAtSec, sigBytes };
  } catch {
    return null;
  }
}

export async function verifyShareTokenSig(params: {
  sigBytes: Uint8Array;
  shareSecret: string;
  virtualPath: string;
  size: number;
  uploadedMs: number;
  username: string;
  expiresAtSec: number;
}): Promise<boolean> {
  if (params.sigBytes.length !== 12) {
    return false;
  }
  const { sigKey } = await getShareCryptoKeys(params.shareSecret);
  const sigInput = buildShareSigInput(
    params.virtualPath,
    params.size,
    params.uploadedMs,
    params.username,
    params.expiresAtSec
  );
  const expectedFull = await crypto.subtle.sign("HMAC", sigKey, sigInput);
  const expectedSig = new Uint8Array(expectedFull, 0, 12);
  return timingSafeEqualBytes(params.sigBytes, expectedSig);
}

export function parseBasicAuthHeader(
  authHeader: string | null
): { username: string; password: string } | null {
  if (!authHeader || !authHeader.startsWith("Basic ")) {
    return null;
  }
  try {
    const b64 = authHeader.slice(6).trim();
    const bytes = base64ToBytes(b64);
    let decoded: string;
    try {
      decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      decoded = Array.from(bytes)
        .map((b) => String.fromCharCode(b))
        .join("");
    }
    const colonIdx = decoded.indexOf(":");
    if (colonIdx < 0) return null;
    return {
      username: decoded.slice(0, colonIdx),
      password: decoded.slice(colonIdx + 1),
    };
  } catch {
    return null;
  }
}
