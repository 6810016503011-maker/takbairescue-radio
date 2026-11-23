export const TRANSPORT_PRIMARY_LABEL = "ระบบหลัก";
export const TRANSPORT_BACKUP_LABEL = "ระบบสำรอง";
export const QUOTA_PROBE_MS = 10 * 60 * 1000;

export type RadioTransport = "livekit" | "websocket";
export type TransportChannel = "main" | "backup" | "zello";

export function chooseTransport(input: {
  channel: TransportChannel;
  powered: boolean;
  livekitConnected: boolean;
  backupAvailable: boolean;
}): { transport: RadioTransport | null; label: string | null; useBackup: boolean } {
  if (!input.powered) return { transport: null, label: null, useBackup: false };
  if (input.channel === "backup") {
    return {
      transport: input.backupAvailable ? "websocket" : null,
      label: TRANSPORT_BACKUP_LABEL,
      useBackup: input.backupAvailable,
    };
  }
  if (input.livekitConnected) {
    return { transport: "livekit", label: TRANSPORT_PRIMARY_LABEL, useBackup: false };
  }
  if (input.backupAvailable) {
    return { transport: "websocket", label: TRANSPORT_BACKUP_LABEL, useBackup: true };
  }
  return { transport: null, label: null, useBackup: false };
}
