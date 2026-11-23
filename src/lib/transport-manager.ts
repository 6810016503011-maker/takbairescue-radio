export const TRANSPORT_PRIMARY_LABEL = "ระบบหลัก";
export const TRANSPORT_BACKUP_LABEL = "ระบบสำรอง";
/** LiveKit must stay connected this long before we may tear down the working WebSocket. */
export const TRANSPORT_STABLE_MS = 8_000;
/** Minimum time to stay on the backup path after a failover before switching back to LiveKit. */
export const TRANSPORT_MIN_DWELL_MS = 10 * 60 * 1000;

export type RadioTransport = "livekit" | "websocket";
export type TransportChannel = "main" | "backup" | "zello";

export function chooseTransport(input: {
  channel: TransportChannel;
  powered: boolean;
  livekitConnected: boolean;
  backupAvailable: boolean;
  preferBackup?: boolean;
  livekitStable?: boolean;
  lastFailoverAt?: number;
  now?: number;
}): { transport: RadioTransport | null; label: string | null; useBackup: boolean } {
  if (!input.powered) return { transport: null, label: null, useBackup: false };
  if (input.channel === "backup") {
    return {
      transport: input.backupAvailable ? "websocket" : null,
      label: TRANSPORT_BACKUP_LABEL,
      useBackup: input.backupAvailable,
    };
  }
  const preferBackup = input.preferBackup === true;
  const stable = input.livekitStable !== false;
  const now = input.now ?? Date.now();
  const lastFailoverAt = input.lastFailoverAt ?? 0;
  const inDwell = lastFailoverAt > 0 && now - lastFailoverAt < TRANSPORT_MIN_DWELL_MS;
  // Make-before-break: a LiveKit socket that just came up must not steal audio from a
  // working backup until it is stable and the backup dwell has elapsed. While the
  // shared quota flag is set, stay on the backup even if a client accidentally connects.
  const mayUseLiveKit = input.livekitConnected && stable && !preferBackup && !inDwell;
  if (mayUseLiveKit) {
    return { transport: "livekit", label: TRANSPORT_PRIMARY_LABEL, useBackup: false };
  }
  if (input.backupAvailable) {
    return { transport: "websocket", label: TRANSPORT_BACKUP_LABEL, useBackup: true };
  }
  if (input.livekitConnected) {
    return { transport: "livekit", label: TRANSPORT_PRIMARY_LABEL, useBackup: false };
  }
  return { transport: null, label: null, useBackup: false };
}
