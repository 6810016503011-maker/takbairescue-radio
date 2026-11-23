import { readFileSync } from "node:fs";

import { normalizePrivateKeyPem, signZelloDevToken, zelloWebSocketUrl } from "./auth.js";

export type BridgeConfig = {
  livekitUrl: string;
  livekitKey: string;
  livekitSecret: string;
  livekitRoom: string;
  botIdentity: string;
  zelloUsername: string;
  zelloPassword: string;
  zelloChannel: string;
  zelloChannelPassword: string;
  zelloNetwork: string;
  zelloWsUrl: string;
  authToken: string;
  port: number;
  sampleRate: 16000;
  frameMs: 20;
  recycleAfterZello: boolean;
  backupWsSecret: string;
  radioDoUrl: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): BridgeConfig {
  const livekitUrl = required(env, "LIVEKIT_URL");
  const livekitKey = required(env, "LIVEKIT_API_KEY");
  const livekitSecret = required(env, "LIVEKIT_API_SECRET");
  const livekitRoom = required(env, "LIVEKIT_ROOM");
  const zelloUsername = required(env, "ZELLO_USERNAME");
  const zelloPassword = required(env, "ZELLO_PASSWORD");
  const zelloChannel = required(env, "ZELLO_CHANNEL");
  const zelloNetwork = env["ZELLO_NETWORK"]?.trim() ?? "";
  const override = env["ZELLO_WS_URL"]?.trim() ?? "";
  const authToken = resolveAuthToken(env, zelloNetwork);
  const port = Number(env["PORT"] ?? env["HEALTH_PORT"] ?? "8080");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be a TCP port");
  }
  return {
    livekitUrl,
    livekitKey,
    livekitSecret,
    livekitRoom,
    botIdentity: env["ZELLO_BOT_IDENTITY"]?.trim() || "Zello",
    zelloUsername,
    zelloPassword,
    zelloChannel,
    zelloChannelPassword: env["ZELLO_CHANNEL_PASSWORD"]?.trim() ?? "",
    zelloNetwork,
    zelloWsUrl: zelloWebSocketUrl({ network: zelloNetwork, override }),
    authToken,
    port,
    sampleRate: 16000,
    frameMs: 20,
    recycleAfterZello: env["RECYCLE_AFTER_ZELLO"]?.trim() === "1",
    backupWsSecret: env["BACKUP_WS_SECRET"]?.trim() ?? "",
    radioDoUrl: (env["RADIO_DO_URL"] ?? env["RADIO_RELAY_URL"] ?? "").trim().replace(/\/$/, ""),
  };
}

function resolveAuthToken(env: NodeJS.ProcessEnv, network: string): string {
  const supplied = env["ZELLO_AUTH_TOKEN"]?.trim() ?? "";
  if (network) return supplied;
  if (supplied) return supplied;
  const issuer = env["ZELLO_ISSUER"]?.trim() ?? "";
  const privateKey = readPrivateKey(env["ZELLO_PRIVATE_KEY"] ?? "");
  if (!issuer || !privateKey) {
    throw new Error(
      "Zello Friends and Family needs ZELLO_AUTH_TOKEN or ZELLO_ISSUER plus ZELLO_PRIVATE_KEY. Zello Work needs ZELLO_NETWORK instead.",
    );
  }
  return signZelloDevToken(issuer, privateKey);
}

function readPrivateKey(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.includes("BEGIN")) return normalizePrivateKeyPem(trimmed);
  try {
    return normalizePrivateKeyPem(readFileSync(trimmed, "utf8"));
  } catch {
    return trimmed;
  }
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim() ?? "";
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}
