import { createHmac, timingSafeEqual } from "node:crypto";

import { TokenVerifier } from "livekit-server-sdk";

import type { EffectiveRadioConfig } from "@/lib/radio-auth.server";

const TICKET_TTL_SECONDS = 5 * 60;

export type BackupTicketClaims = {
  sub: string;
  room: string;
  exp: number;
  aud: "backup";
};

export function signBackupTicket(secret: string, claims: BackupTicketClaims): string {
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function verifyBackupTicket(
  secret: string,
  ticket: string,
  now = Date.now(),
): BackupTicketClaims | null {
  const [body, signature] = ticket.split(".");
  if (!body || !signature) return null;
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const claims = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as BackupTicketClaims;
    if (
      claims.aud !== "backup" ||
      typeof claims.sub !== "string" ||
      typeof claims.room !== "string"
    )
      return null;
    if (typeof claims.exp !== "number" || claims.exp * 1000 <= now) return null;
    return claims;
  } catch {
    return null;
  }
}

export async function issueBackupTicket(
  config: EffectiveRadioConfig,
  liveKitToken: string,
): Promise<{ ok: true; ticket: string } | { ok: false; error: "unauthorized" | "not_configured" }> {
  const secret = process.env["BACKUP_WS_SECRET"] ?? "";
  if (!secret || !config.apiKey || !config.apiSecret) return { ok: false, error: "not_configured" };
  try {
    const claims = await new TokenVerifier(config.apiKey, config.apiSecret).verify(liveKitToken);
    const identity = claims.sub ?? "";
    if (!identity) return { ok: false, error: "unauthorized" };
    const ticket = signBackupTicket(secret, {
      sub: identity,
      room: `${config.room}-backup`,
      exp: Math.floor(Date.now() / 1000) + TICKET_TTL_SECONDS,
      aud: "backup",
    });
    return { ok: true, ticket };
  } catch {
    return { ok: false, error: "unauthorized" };
  }
}
