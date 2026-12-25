import { pruneFcmToken, type FcmTokenRecord } from "@/lib/fcm-tokens.server";

export type FcmServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
};

export type FcmSendResult = {
  configured: boolean;
  sent: number;
};

type CachedAccessToken = { token: string; expiresAt: number };

let cachedAccess: CachedAccessToken | null = null;
let fetchOverride: typeof fetch | null = null;

const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export function resetFcmPushForTests(): void {
  cachedAccess = null;
  fetchOverride = null;
}

export function setFcmFetchForTests(fn: typeof fetch | null): void {
  fetchOverride = fn;
}

export function readFcmServiceAccount(
  env: NodeJS.ProcessEnv = process.env,
): FcmServiceAccount | null {
  const raw = env["FCM_SERVICE_ACCOUNT_JSON"]?.trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const project_id = typeof parsed["project_id"] === "string" ? parsed["project_id"].trim() : "";
    const client_email =
      typeof parsed["client_email"] === "string" ? parsed["client_email"].trim() : "";
    const private_key =
      typeof parsed["private_key"] === "string" ? parsed["private_key"].replace(/\\n/g, "\n") : "";
    if (!project_id || !client_email || !private_key.includes("PRIVATE KEY")) return null;
    return { project_id, client_email, private_key };
  } catch {
    return null;
  }
}

export function base64UrlEncode(data: ArrayBuffer | Uint8Array | string): string {
  const bytes =
    typeof data === "string"
      ? new TextEncoder().encode(data)
      : data instanceof Uint8Array
        ? data
        : new Uint8Array(data);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function pemToPkcs8(pem: string): ArrayBuffer {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export async function importFcmPrivateKey(pem: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8(pem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

export async function signFcmJwt(
  account: FcmServiceAccount,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<string> {
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: account.client_email,
      scope: FCM_SCOPE,
      aud: TOKEN_URL,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    }),
  );
  const unsigned = `${header}.${payload}`;
  const key = await importFcmPrivateKey(account.private_key);
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsigned),
  );
  return `${unsigned}.${base64UrlEncode(signature)}`;
}

export function radioPowerFcmPayload(input: {
  token: string;
  id: string;
  callsign: string;
  ts: number;
}): Record<string, unknown> {
  return {
    message: {
      token: input.token,
      android: { priority: "HIGH" },
      data: {
        type: "radio-power",
        enabled: "true",
        id: input.id,
        callsign: input.callsign,
        ts: String(input.ts),
      },
    },
  };
}

/** Data-only chat payload. Distinct from radio-power so it never wakes radio audio. */
export function chatMessageFcmPayload(input: {
  token: string;
  id: string;
  from: string;
  kind: string;
  preview: string;
  ts: number;
}): Record<string, unknown> {
  return {
    message: {
      token: input.token,
      android: { priority: "HIGH" },
      data: {
        type: "chat-message",
        id: input.id,
        from: input.from,
        kind: input.kind,
        preview: input.preview.slice(0, 180),
        ts: String(input.ts),
      },
    },
  };
}

function http(): typeof fetch {
  return fetchOverride ?? fetch;
}

async function googleAccessToken(account: FcmServiceAccount): Promise<string | null> {
  const now = Date.now();
  if (cachedAccess && cachedAccess.expiresAt - 60_000 > now) return cachedAccess.token;
  const assertion = await signFcmJwt(account);
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });
  const response = await http()(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!response.ok) return null;
  const json = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
  if (typeof json.access_token !== "string" || !json.access_token) return null;
  const expiresIn = typeof json.expires_in === "number" ? json.expires_in : 3600;
  cachedAccess = { token: json.access_token, expiresAt: now + expiresIn * 1000 };
  return json.access_token;
}

function tokenGone(status: number, body: string): boolean {
  if (status === 404) return true;
  return /UNREGISTERED|NOT_FOUND|INVALID_ARGUMENT/i.test(body) && /token|registration/i.test(body);
}

export async function sendRadioWakePushes(input: {
  tokens: FcmTokenRecord[];
  id: string;
  callsign: string;
  ts: number;
  env?: NodeJS.ProcessEnv;
}): Promise<FcmSendResult> {
  const account = readFcmServiceAccount(input.env ?? process.env);
  if (!account) return { configured: false, sent: 0 };
  if (input.tokens.length === 0) return { configured: true, sent: 0 };
  const access = await googleAccessToken(account);
  if (!access) return { configured: true, sent: 0 };
  const url = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;
  let sent = 0;
  for (const record of input.tokens) {
    try {
      const response = await http()(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${access}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(
          radioPowerFcmPayload({
            token: record.token,
            id: input.id,
            callsign: record.callsign,
            ts: input.ts,
          }),
        ),
      });
      const text = await response.text();
      if (response.ok) {
        sent += 1;
        continue;
      }
      if (tokenGone(response.status, text)) {
        await pruneFcmToken(record.callsign, record.token);
      }
    } catch (error) {
      console.error("fcm send failed", error);
    }
  }
  return { configured: true, sent };
}

export async function sendChatPushes(input: {
  tokens: FcmTokenRecord[];
  id: string;
  from: string;
  kind: string;
  preview: string;
  ts: number;
  env?: NodeJS.ProcessEnv;
}): Promise<FcmSendResult> {
  const account = readFcmServiceAccount(input.env ?? process.env);
  if (!account) return { configured: false, sent: 0 };
  if (input.tokens.length === 0) return { configured: true, sent: 0 };
  const access = await googleAccessToken(account);
  if (!access) return { configured: true, sent: 0 };
  const url = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;
  let sent = 0;
  for (const record of input.tokens) {
    try {
      const response = await http()(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${access}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(
          chatMessageFcmPayload({
            token: record.token,
            id: input.id,
            from: input.from,
            kind: input.kind,
            preview: input.preview,
            ts: input.ts,
          }),
        ),
      });
      const text = await response.text();
      if (response.ok) {
        sent += 1;
        continue;
      }
      if (tokenGone(response.status, text)) {
        await pruneFcmToken(record.callsign, record.token);
      }
    } catch (error) {
      console.error("fcm chat send failed", error);
    }
  }
  return { configured: true, sent };
}

export function memberNoticeFcmPayload(input: {
  token: string;
  type: string;
  title: string;
  body: string;
  username: string;
}): Record<string, unknown> {
  return {
    message: {
      token: input.token,
      android: { priority: "HIGH" },
      notification: { title: input.title, body: input.body },
      data: {
        type: input.type,
        title: input.title,
        body: input.body,
        username: input.username,
        ts: String(Date.now()),
      },
    },
  };
}

export async function sendMemberNoticePushes(input: {
  tokens: string[];
  type: string;
  title: string;
  body: string;
  username: string;
  env?: NodeJS.ProcessEnv;
}): Promise<FcmSendResult> {
  const account = readFcmServiceAccount(input.env ?? process.env);
  if (!account) return { configured: false, sent: 0 };
  const unique = [...new Set(input.tokens.filter((token) => token.trim().length > 0))];
  if (unique.length === 0) return { configured: true, sent: 0 };
  const access = await googleAccessToken(account);
  if (!access) return { configured: true, sent: 0 };
  const url = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;
  let sent = 0;
  for (const token of unique) {
    try {
      const response = await http()(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${access}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(
          memberNoticeFcmPayload({
            token,
            type: input.type,
            title: input.title,
            body: input.body,
            username: input.username,
          }),
        ),
      });
      if (response.ok) sent += 1;
    } catch (error) {
      console.error("fcm member notice failed", error);
    }
  }
  return { configured: true, sent };
}
