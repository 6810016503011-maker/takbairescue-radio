import { createHmac, timingSafeEqual } from "node:crypto";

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
  if (!secret || !ticket) return null;
  const cut = ticket.lastIndexOf(".");
  if (cut <= 0) return null;
  const body = ticket.slice(0, cut);
  const signature = ticket.slice(cut + 1);
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as BackupTicketClaims;
    if (claims.aud !== "backup" || typeof claims.sub !== "string" || typeof claims.room !== "string") return null;
    if (typeof claims.exp !== "number" || claims.exp * 1000 <= now) return null;
    return claims;
  } catch {
    return null;
  }
}
