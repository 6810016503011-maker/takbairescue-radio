import { describe, expect, it } from "vitest";

import {
  TRANSPORT_BACKUP_LABEL,
  TRANSPORT_PRIMARY_LABEL,
  chooseTransport,
} from "@/lib/transport-manager";

describe("transport manager", () => {
  it("uses LiveKit on the main channel when it is connected", () => {
    const choice = chooseTransport({
      channel: "main",
      powered: true,
      livekitConnected: true,
      backupAvailable: true,
    });
    expect(choice).toEqual({ transport: "livekit", label: TRANSPORT_PRIMARY_LABEL, useBackup: false });
  });

  it("fails over to the WebSocket backup when LiveKit is down", () => {
    const choice = chooseTransport({
      channel: "main",
      powered: true,
      livekitConnected: false,
      backupAvailable: true,
    });
    expect(choice).toEqual({ transport: "websocket", label: TRANSPORT_BACKUP_LABEL, useBackup: true });
  });

  it("keeps the manual backup channel on WebSocket even if LiveKit is up", () => {
    const choice = chooseTransport({
      channel: "backup",
      powered: true,
      livekitConnected: true,
      backupAvailable: true,
    });
    expect(choice).toEqual({ transport: "websocket", label: TRANSPORT_BACKUP_LABEL, useBackup: true });
  });

  it("does not use both transports, and stays off when the radio is off", () => {
    expect(
      chooseTransport({
        channel: "main",
        powered: false,
        livekitConnected: true,
        backupAvailable: true,
      }).useBackup,
    ).toBe(false);
    expect(
      chooseTransport({
        channel: "main",
        powered: false,
        livekitConnected: true,
        backupAvailable: true,
      }).transport,
    ).toBeNull();
  });

  it("holds the backup while the quota flag is set even if LiveKit appears connected", () => {
    const choice = chooseTransport({
      channel: "main",
      powered: true,
      livekitConnected: true,
      backupAvailable: true,
      preferBackup: true,
      livekitStable: true,
    });
    expect(choice).toEqual({ transport: "websocket", label: TRANSPORT_BACKUP_LABEL, useBackup: true });
  });

  it("does not drop the backup until LiveKit has been stable and the dwell has elapsed", () => {
    const now = 2_000_000;
    expect(
      chooseTransport({
        channel: "main",
        powered: true,
        livekitConnected: true,
        backupAvailable: true,
        preferBackup: false,
        livekitStable: false,
        lastFailoverAt: now - 60_000,
        now,
      }).useBackup,
    ).toBe(true);
    expect(
      chooseTransport({
        channel: "main",
        powered: true,
        livekitConnected: true,
        backupAvailable: true,
        preferBackup: false,
        livekitStable: true,
        lastFailoverAt: now - 60_000,
        now,
      }).useBackup,
    ).toBe(true);
    expect(
      chooseTransport({
        channel: "main",
        powered: true,
        livekitConnected: true,
        backupAvailable: true,
        preferBackup: false,
        livekitStable: true,
        lastFailoverAt: now - 10 * 60 * 1000,
        now,
      }).useBackup,
    ).toBe(false);
  });
});
