// @vitest-environment node
import { describe, expect, it } from "vitest";

import { signBackupTicket } from "@/lib/backup-ticket.server";
import { BackupRoomCore, type RoomSink } from "@/lib/backup-room-core";
import { verifyBackupTicketWeb } from "@/lib/radio-room.do";

class MockSink implements RoomSink {
  readonly sent: Array<string | Uint8Array> = [];
  closed: { code?: number | undefined; reason?: string | undefined } | null = null;
  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  texts(): Record<string, unknown>[] {
    return this.sent
      .filter((row): row is string => typeof row === "string")
      .map((row) => JSON.parse(row) as Record<string, unknown>);
  }
  last(type: string): Record<string, unknown> | undefined {
    return this.texts().reverse().find((row) => row["type"] === type);
  }
}

const ROOM = "rescuetakbai-backup";

describe("BackupRoomCore", () => {
  it("grants the floor, relays a frame, and ends on PTT up", () => {
    const room = new BackupRoomCore(ROOM);
    const talker = new MockSink();
    const listener = new MockSink();
    room.add(talker, "อาสาลี", "user");
    room.add(listener, "หน่วยสอง", "user");
    room.onControl(talker, { type: "ptt", down: true });
    expect(talker.last("grant")).toEqual({ type: "grant" });
    expect(listener.last("roster")?.["members"]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ identity: "อาสาลี", status: "talking" }),
      ]),
    );
    const frame = new Uint8Array(168);
    frame[0] = 7;
    room.onAudio(talker, frame);
    const audio = listener.sent.find((row) => row instanceof Uint8Array) as Uint8Array | undefined;
    expect(audio).toBeTruthy();
    expect(audio?.byteLength).toBe(168);
    expect(audio?.[0]).toBe(7);
    expect(talker.sent.some((row) => row instanceof Uint8Array)).toBe(false);
    room.onControl(talker, { type: "ptt", down: false });
    expect(listener.last("end")).toEqual({ type: "end", identity: "อาสาลี" });
  });

  it("returns busy unless Zello pre-empts the holder", () => {
    const room = new BackupRoomCore(ROOM);
    const first = new MockSink();
    const second = new MockSink();
    const zello = new MockSink();
    room.add(first, "อาสาลี", "user");
    room.add(second, "หน่วยสอง", "user");
    room.add(zello, "Zello", "zello");
    room.onControl(first, { type: "ptt", down: true });
    room.onControl(second, { type: "ptt", down: true });
    expect(second.last("busy")).toEqual({ type: "busy", holder: "อาสาลี" });
    expect(room.floor).toBe("อาสาลี");
    room.onControl(zello, { type: "ptt", down: true });
    expect(first.last("end")).toEqual({ type: "end", identity: "อาสาลี" });
    expect(second.last("busy")).toEqual({ type: "busy", holder: "Zello" });
    expect(room.floor).toBe("Zello");
  });

  it("broadcasts profile_updated, announce, and loc", () => {
    const room = new BackupRoomCore(ROOM);
    const from = new MockSink();
    const to = new MockSink();
    room.add(from, "อาสาลี", "user");
    room.add(to, "หน่วยสอง", "user");
    room.onControl(from, {
      type: "profile_updated",
      callsign: "ลี",
      displayName: "อาสาลี",
      unit: "Tak Bai",
      photoVersion: 3,
    });
    expect(to.last("profile_updated")).toEqual(
      expect.objectContaining({
        type: "profile_updated",
        identity: "อาสาลี",
        callsign: "ลี",
        displayName: "อาสาลี",
        unit: "Tak Bai",
        photoVersion: 3,
      }),
    );
    room.onControl(from, { type: "announce", text: "ออกจากฐาน", id: "a1" });
    expect(to.last("announce")).toEqual(expect.objectContaining({ type: "announce", text: "ออกจากฐาน", from: "อาสาลี", id: "a1" }));
    room.onControl(from, { type: "loc", lat: 6.4, lng: 101.8 });
    expect(to.last("loc")).toEqual(expect.objectContaining({ type: "loc", identity: "อาสาลี", lat: 6.4, lng: 101.8 }));
  });

  it("broadcasts a server power command to one callsign or every phone", () => {
    const room = new BackupRoomCore(ROOM);
    const one = new MockSink();
    const two = new MockSink();
    room.add(one, "unit-1", "user");
    room.add(two, "unit-2", "user");
    expect(room.broadcastPower({ target: "unit-1", on: false, id: "p1", at: 10 })).toBe(1);
    expect(one.last("power")).toEqual({ type: "power", t: "power", on: false, id: "p1", at: 10 });
    expect(two.last("power")).toBeUndefined();
    expect(room.broadcastPower({ target: "*", on: true, id: "p2", at: 11 })).toBe(2);
    expect(one.last("power")).toMatchObject({ id: "p2", on: true });
    expect(two.last("power")).toMatchObject({ id: "p2", on: true });
  });
});

describe("backup ticket (Web Crypto)", () => {
  it("accepts a ticket signed with the existing HMAC format", async () => {
    const secret = "unit-backup-secret";
    const ticket = signBackupTicket(secret, {
      sub: "อาสาลี",
      room: ROOM,
      exp: Math.floor(Date.now() / 1000) + 60,
      aud: "backup",
    });
    const claims = await verifyBackupTicketWeb(secret, ticket);
    expect(claims).toEqual(expect.objectContaining({ sub: "อาสาลี", room: ROOM, aud: "backup" }));
    expect(await verifyBackupTicketWeb("other", ticket)).toBeNull();
  });
});
