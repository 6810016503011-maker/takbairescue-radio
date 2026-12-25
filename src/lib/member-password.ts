/** PBKDF2-SHA256 password hashing via Web Crypto (Cloudflare Workers compatible). */

export const MEMBER_PBKDF2_ITERATIONS = 100_000;
export const MEMBER_PBKDF2_BITS = 256;
export const MEMBER_SALT_BYTES = 16;

export type PasswordDigest = {
  hash: string;
  salt: string;
  iterations: number;
};

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function randomSalt(): Uint8Array {
  const salt = new Uint8Array(MEMBER_SALT_BYTES);
  crypto.getRandomValues(salt);
  return salt;
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    key,
    MEMBER_PBKDF2_BITS,
  );
  return new Uint8Array(bits);
}

function timingSafeEqual(left: Uint8Array, right: Uint8Array): boolean {
  const length = Math.max(left.length, right.length);
  let mismatch = left.length === right.length ? 0 : 1;
  for (let i = 0; i < length; i += 1) mismatch |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return mismatch === 0;
}

export async function hashMemberPassword(
  password: string,
  iterations = MEMBER_PBKDF2_ITERATIONS,
): Promise<PasswordDigest> {
  const salt = randomSalt();
  const hash = await derive(password, salt, iterations);
  return { hash: bytesToBase64Url(hash), salt: bytesToBase64Url(salt), iterations };
}

export async function verifyMemberPassword(
  password: string,
  hash: string,
  salt: string,
  iterations = MEMBER_PBKDF2_ITERATIONS,
): Promise<boolean> {
  if (!password || !hash || !salt) return false;
  try {
    const actual = await derive(password, base64UrlToBytes(salt), iterations);
    return timingSafeEqual(actual, base64UrlToBytes(hash));
  } catch {
    return false;
  }
}

export function randomMemberToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `ms1.${bytesToBase64Url(bytes)}`;
}

export async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return bytesToBase64Url(new Uint8Array(digest));
}

export function isMemberSessionToken(value: string): boolean {
  return value.startsWith("ms1.") && value.length > 8;
}
