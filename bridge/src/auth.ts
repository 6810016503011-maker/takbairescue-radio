import { createSign } from "node:crypto";

/** Accept PEM with missing newlines, escaped \n, or spaces instead of line breaks. */
export function normalizePrivateKeyPem(value: string): string {
  const trimmed = value.trim().replaceAll("\\n", "\n").replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const match = trimmed.match(/-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/);
  if (!match) return trimmed;
  const type = match[1];
  const body = match[2].replace(/\s+/g, "");
  if (!body) return trimmed;
  const wrapped = body.match(/.{1,64}/g)?.join("\n") ?? body;
  return `-----BEGIN ${type}-----\n${wrapped}\n-----END ${type}-----\n`;
}

export function signZelloDevToken(issuer: string, privateKeyPem: string, now = Date.now()): string {
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64Url(JSON.stringify({ iss: issuer, exp: Math.floor(now / 1000) + 60 * 60 }));
  const unsigned = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  return `${unsigned}.${signer.sign(normalizePrivateKeyPem(privateKeyPem)).toString("base64url")}`;
}

export function zelloWebSocketUrl(input: { network: string; override: string }): string {
  if (input.override) return input.override;
  if (input.network) return `wss://zellowork.io/ws/${encodeURIComponent(input.network)}`;
  return "wss://zello.io/ws";
}

export function zelloLogon(input: {
  username: string;
  password: string;
  channel: string;
  authToken: string;
  network: string;
  seq: number;
}): Record<string, unknown> {
  const command: Record<string, unknown> = {
    command: "logon",
    seq: input.seq,
    username: input.username,
    password: input.password,
    channels: [input.channel],
  };
  if (!input.network && input.authToken) command["auth_token"] = input.authToken;
  return command;
}

function base64Url(value: string): string {
  return Buffer.from(value).toString("base64url");
}
