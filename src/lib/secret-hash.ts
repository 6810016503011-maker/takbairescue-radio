import { randomBytes, scryptSync, timingSafeEqual, createHash } from "node:crypto";

const SCRYPT_KEYLEN = 32;

export function hashSecret(secret: string): { hash: string; salt: string } {
  const salt = randomBytes(16).toString("base64url");
  const hash = scryptSync(secret, salt, SCRYPT_KEYLEN).toString("base64url");
  return { hash, salt };
}

export function verifySecret(secret: string, hash: string, salt: string): boolean {
  if (!secret || !hash || !salt) return false;
  try {
    const actual = scryptSync(secret, salt, SCRYPT_KEYLEN);
    const expected = Buffer.from(hash, "base64url");
    if (actual.length !== expected.length) return false;
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

export function randomToken(): string {
  return randomBytes(32).toString("base64url");
}
