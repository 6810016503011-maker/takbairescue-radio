import { createHmac, timingSafeEqual } from "node:crypto";

export const SIGNED_SESSION_PREFIX = "rs1.";

export type SignedOperatorSession = {
  identity: string;
  role: "regular" | "priority";
  admin: boolean;
  expiresAt: number;
};

export function signOperatorSession(input: SignedOperatorSession, secret: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      i: input.identity,
      r: input.role,
      a: input.admin,
      e: input.expiresAt,
    }),
    "utf8",
  ).toString("base64url");
  return `${SIGNED_SESSION_PREFIX}${payload}.${sign(secret, payload)}`;
}

export function verifyOperatorSession(
  session: string,
  secret: string,
  now = Date.now(),
): SignedOperatorSession | null {
  if (!session.startsWith(SIGNED_SESSION_PREFIX) || !secret) return null;
  const body = session.slice(SIGNED_SESSION_PREFIX.length);
  const cut = body.lastIndexOf(".");
  if (cut <= 0) return null;
  const payload = body.slice(0, cut);
  const mac = body.slice(cut + 1);
  const expected = sign(secret, payload);
  if (!safeEqual(mac, expected)) return null;
  try {
    const raw = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      i?: unknown;
      r?: unknown;
      a?: unknown;
      e?: unknown;
    };
    if (typeof raw.i !== "string" || !raw.i) return null;
    if (raw.r !== "regular" && raw.r !== "priority") return null;
    if (typeof raw.e !== "number" || raw.e <= now) return null;
    return { identity: raw.i, role: raw.r, admin: raw.a === true, expiresAt: raw.e };
  } catch {
    return null;
  }
}

function sign(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
