
// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";

import {
  channelLabel,
  decodeDispatchBytes,
  encodeDispatchBytes,
  formatTxClock,
  isFiniteCoord,
  parseDispatchPayload,
} from "@/lib/dispatch-protocol";
import { locPayload } from "@/lib/dispatch-client";
import { handleRadioDispatch, resetDispatchStateForTests, shouldPersistPosition } from "@/lib/radio-dispatch.server";
import {
  handleRadioProfile,
  overwritePhotoMemoryForTests,
  overwriteProfileMemoryForTests,
  resetProfilesForTests,
} from "@/lib/radio-profile.server";
import { handleRadioToken } from "@/lib/radio-handlers.server";
import { resetRateLimitsForTests } from "@/lib/rate-limit";
import { createMemoryRepository, setRadioRepositoryForTests, setRequestPlatformContext } from "@/lib/radio-repository";
import {
  clearReplay,
  endReplayClip,
  listReplayClips,
  notifyLiveReceive,
  pushReplayPcm,
  REPLAY_MAX_CLIPS,
  startReplayClip,
  getPlayingReplayId,
} from "@/lib/replay-buffer";
import { CONTENT_SECURITY_POLICY, SECURITY_HEADERS } from "@/lib/security-headers";

const envKeys = [
  "LIVEKIT_URL",
  "LIVEKIT_API_KEY",
  "LIVEKIT_API_SECRET",
  "RADIO_ACCESS_CODE",
  "RADIO_PRIORITY_CODE",
  "RADIO_ADMIN_PIN",
  "LIVEKIT_ROOM",
] as const;

const previous: Record<string, string | undefined> = {};

function createMemoryKv() {
  const store = new Map<string, string>();
  return {
    async get(key: string, typeOrOptions?: "text" | "json" | "arrayBuffer" | "stream" | { type?: string }) {
      const raw = store.get(key);
      if (raw == undefined) return null;
      const type = typeof typeOrOptions === "string" ? typeOrOptions : typeOrOptions?.type;
      if (type === "json") return JSON.parse(raw) as unknown;
      return raw;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async list(options?: { prefix?: string }) {
      const prefix = options?.prefix ?? "";
      return {
        keys: [...store.keys()].filter((name) => name.startsWith(prefix)).map((name) => ({ name })),
        list_complete: true as const,
      };
    },
  };
}


function useEnv() {
  for (const key of envKeys) previous[key] = process.env[key];
  process.env["LIVEKIT_URL"] = "ws://127.0.0.1:7880";
  process.env["LIVEKIT_API_KEY"] = "devkey";
  process.env["LIVEKIT_API_SECRET"] = "unit-test-secret-value";
  process.env["RADIO_ACCESS_CODE"] = "team-code";
  process.env["RADIO_PRIORITY_CODE"] = "priority-code";
  process.env["RADIO_ADMIN_PIN"] = "admin-pin-10";
  process.env["LIVEKIT_ROOM"] = "rescue-takbai";
  setRadioRepositoryForTests(createMemoryRepository());
  resetDispatchStateForTests();
  resetProfilesForTests();
  resetRateLimitsForTests();
}

afterEach(() => {
  setRequestPlatformContext(null);
  setRadioRepositoryForTests(null);
  resetDispatchStateForTests();
  resetProfilesForTests();
  resetRateLimitsForTests();
  clearReplay();
  for (const key of envKeys) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
});

async function token(callsign: string, accessCode: string, asAdmin = false): Promise<string> {
  const response = await handleRadioToken(
    new Request("http://radio.test/api/radio-token", {
      method: "POST",
      body: JSON.stringify({ callsign, accessCode, asAdmin }),
    }),
  );
  const body = (await response.json()) as { ok?: boolean; token?: string };
  expect(body.token).toBeTruthy();
  return body.token!;
}

describe("dispatch protocol", () => {
  it("round-trips loc and typed announcements, and rejects canned-only empty text", () => {
    const loc = parseDispatchPayload(
      JSON.parse(new TextDecoder().decode(encodeDispatchBytes({ t: "loc", i: "A-01", lat: 6.25, lng: 102.17, down: true, ch: "backup" }))),
    );
    expect(loc).toMatchObject({ t: "loc", i: "A-01", lat: 6.25, lng: 102.17, down: true, ch: "backup" });
    const bytes = encodeDispatchBytes({
      t: "announce",
      id: "ann-1",
      from: "boss",
      text: "  หน่วยรวมที่ป้อม  ",
      priority: true,
      at: "2026-11-23T09:00:00.000Z",
      lat: 6.26,
      lng: 102.17,
    });
    const announce = decodeDispatchBytes(bytes);
    expect(announce).toMatchObject({ t: "announce", from: "boss", text: "หน่วยรวมที่ป้อม", priority: true });
    expect(parseDispatchPayload({ t: "announce", id: "x", from: "boss", text: "   " })).toBeNull();
    expect(isFiniteCoord(99, 0)).toBe(false);
    expect(channelLabel("zello")).toBe("ช่องสำรอง");
    expect(channelLabel("main")).toBe("ช่องหลัก");
    expect(formatTxClock(8_000)).toBe("00:08");
    const built = locPayload({
      identity: "A-01",
      fix: { lat: 6.25, lng: 102.17, at: 1 },
      channel: "main",
      transmissionId: "tx-1",
      down: true,
    });
    expect(built.id).toBe("tx-1");
  });
});

describe("dispatch API and last-known positions", () => {
  it("stores a PTT position, keeps it after release, and lets only admins read or announce free text", async () => {
    useEnv();
    const user = await token("A-01", "team-code");
    const admin = await token("boss", "admin-pin-10", true);

    const start = await handleRadioDispatch(
      new Request("http://radio.test/api/radio-dispatch", {
        method: "POST",
        body: JSON.stringify({
          token: user,
          event: "talk",
          phase: "start",
          channel: "main",
          transmissionId: "tx-live",
        }),
      }),
    );
    expect(start.status).toBe(200);

    const loc = await handleRadioDispatch(
      new Request("http://radio.test/api/radio-dispatch", {
        method: "POST",
        body: JSON.stringify({
          token: user,
          event: "position",
          channel: "main",
          transmissionId: "tx-live",
          lat: 6.2593,
          lng: 102.1714,
        }),
      }),
    );
    expect(loc.status).toBe(200);

    const inbox = await handleRadioDispatch(
      new Request("http://radio.test/api/radio-dispatch?token=" + encodeURIComponent(user)),
    );
    expect(inbox.status).toBe(200);
    const inboxBody = (await inbox.json()) as { inbox?: boolean; positions?: unknown };
    expect(inboxBody.inbox).toBe(true);
    expect(inboxBody.positions).toBeUndefined();

    const view = await handleRadioDispatch(
      new Request("http://radio.test/api/radio-dispatch?token=" + encodeURIComponent(admin)),
    );
    expect(view.status).toBe(200);
    const body = (await view.json()) as {
      positions: Record<string, { lat: number; lng: number }>;
      history: { callsign: string; channel: string; lat?: number }[];
    };
    expect(body.positions["A-01"]).toMatchObject({ lat: 6.2593, lng: 102.1714 });
    expect(body.history[0]).toMatchObject({ callsign: "A-01", channel: "ช่องหลัก", lat: 6.2593 });

    const ended = await handleRadioDispatch(
      new Request("http://radio.test/api/radio-dispatch", {
        method: "POST",
        body: JSON.stringify({ token: user, event: "talk", phase: "end", transmissionId: "tx-live" }),
      }),
    );
    expect(ended.status).toBe(200);

    const after = await handleRadioDispatch(
      new Request("http://radio.test/api/radio-dispatch?token=" + encodeURIComponent(admin)),
    );
    const kept = (await after.json()) as { positions: Record<string, { lat: number }> };
    expect(kept.positions["A-01"]?.lat).toBe(6.2593);

    const canned = await handleRadioDispatch(
      new Request("http://radio.test/api/radio-dispatch", {
        method: "POST",
        body: JSON.stringify({ token: admin, event: "announce", text: "   " }),
      }),
    );
    expect(canned.status).toBe(400);

    const spoof = await handleRadioDispatch(
      new Request("http://radio.test/api/radio-dispatch", {
        method: "POST",
        body: JSON.stringify({ token: user, event: "announce", text: "ห้ามใช้ข้อความสำเร็จรูป" }),
      }),
    );
    expect(spoof.status).toBe(403);

    const sent = await handleRadioDispatch(
      new Request("http://radio.test/api/radio-dispatch", {
        method: "POST",
        body: JSON.stringify({
          token: admin,
          event: "announce",
          text: "  รวมที่ป้อมตะโละมะเนาะ  ",
          priority: true,
          lat: 6.26,
          lng: 102.18,
        }),
      }),
    );
    expect(sent.status).toBe(200);
    const published = (await sent.json()) as { announcement: { text: string; priority: boolean } };
    expect(published.announcement.text).toBe("รวมที่ป้อมตะโละมะเนาะ");
    expect(published.announcement.priority).toBe(true);
  });
});

describe("replay buffer", () => {
  it("keeps a bounded list and drops playback when live RX arrives", () => {
    for (let index = 0; index < REPLAY_MAX_CLIPS + 3; index += 1) {
      startReplayClip(`unit-${index}`, 8000);
      pushReplayPcm(new Float32Array(8000), 8000);
      endReplayClip();
    }
    const clips = listReplayClips();
    expect(clips.length).toBe(REPLAY_MAX_CLIPS);
    expect(clips[0]?.speaker).toBe(`unit-${REPLAY_MAX_CLIPS + 2}`);
    notifyLiveReceive(true);
    expect(getPlayingReplayId()).toBeNull();
  });

  it("starts a clip from PCM even if startReplayClip was not called first", () => {
    clearReplay();
    pushReplayPcm(new Float32Array(8000), 8000, "WS-01");
    const clip = endReplayClip();
    expect(clip?.speaker).toBe("WS-01");
    expect(clip?.durationMs).toBeGreaterThanOrEqual(900);
  });

  it("does not discard a short first take when startReplayClip is repeated for the same speaker", () => {
    clearReplay();
    startReplayClip("P09-A", 8000);
    pushReplayPcm(new Float32Array(4000), 8000);
    startReplayClip("P09-A", 8000);
    pushReplayPcm(new Float32Array(4000), 8000);
    const clip = endReplayClip();
    expect(clip?.speaker).toBe("P09-A");
    expect(clip && clip.samples.length).toBe(8000);
  });
});

describe("profile live updates", () => {
  it("parses a profile_updated payload from LiveKit or the WS relay", () => {
    const payload = parseDispatchPayload({
      t: "profile_updated",
      type: "profile_updated",
      identity: "A-01",
      callsign: "TAKBAI-1",
      displayName: "อาสา",
      unit: "ชุดกู้ภัย",
      photoVersion: 3,
      updatedAt: "2026-11-23T10:00:00.000Z",
    });
    expect(payload).toEqual({
      t: "profile_updated",
      identity: "A-01",
      callsign: "TAKBAI-1",
      displayName: "อาสา",
      unit: "ชุดกู้ภัย",
      photoVersion: 3,
      updatedAt: "2026-11-23T10:00:00.000Z",
    });
  });
});

describe("security headers for maps and GPS", () => {
  it("allows geolocation and free OpenStreetMap tiles", () => {
    expect(SECURITY_HEADERS["Permissions-Policy"]).toContain("geolocation=(self)");
    expect(CONTENT_SECURITY_POLICY).toContain("https://tile.openstreetmap.org");
    expect(CONTENT_SECURITY_POLICY).toContain("https://*.tile.openstreetmap.org");
    expect(CONTENT_SECURITY_POLICY).not.toContain("basemaps.cartocdn.com");
    expect(SECURITY_HEADERS["Permissions-Policy"]).toContain("microphone=(self)");
  });
});

describe("announcement acks and inbox", () => {
  it("lets any member read announcements and ack them", async () => {
    useEnv();
    const admin = await token("boss", "admin-pin-10", true);
    const field = await token("B-02", "team-code", false);
    const created = await handleRadioDispatch(
      new Request("http://radio.test/api/radio-dispatch", {
        method: "POST",
        body: JSON.stringify({ token: admin, event: "announce", text: "รวมที่ป้อม", priority: true }),
      }),
    );
    expect(created.status).toBe(200);
    const announced = (await created.json()) as { announcement: { id: string } };
    const inbox = await handleRadioDispatch(
      new Request(`http://radio.test/api/radio-dispatch?token=${encodeURIComponent(field)}`, { method: "GET" }),
    );
    const inboxBody = (await inbox.json()) as { inbox?: boolean; announcements: { id: string }[] };
    expect(inboxBody.inbox).toBe(true);
    expect(inboxBody.announcements.some((row) => row.id === announced.announcement.id)).toBe(true);
    const acked = await handleRadioDispatch(
      new Request("http://radio.test/api/radio-dispatch", {
        method: "POST",
        body: JSON.stringify({ token: field, event: "ack", announcementId: announced.announcement.id }),
      }),
    );
    expect(acked.status).toBe(200);
    const adminView = await handleRadioDispatch(
      new Request(`http://radio.test/api/radio-dispatch?token=${encodeURIComponent(admin)}`, { method: "GET" }),
    );
    const state = (await adminView.json()) as { announcements: { id: string; acks?: { identity: string }[] }[] };
    const row = state.announcements.find((item) => item.id === announced.announcement.id);
    expect(row?.acks?.some((ack) => ack.identity === "B-02")).toBe(true);
  });
});

describe("member profiles", () => {
  it("lets a user edit only their profile and hides phone from other members", async () => {
    useEnv();
    const a = await token("A-01", "team-code", false);
    const b = await token("B-02", "team-code", false);
    const admin = await token("boss", "admin-pin-10", true);
    const saved = await handleRadioProfile(
      new Request("http://radio.test/api/radio-profile", {
        method: "POST",
        body: JSON.stringify({
          token: a,
          event: "update",
          displayName: "สมชาย",
          callsign: "A-01",
          phone: "0800000001",
          unit: "ชุดกู้ชีพ",
        }),
      }),
    );
    expect(saved.status).toBe(200);
    const taken = await handleRadioProfile(
      new Request("http://radio.test/api/radio-profile", {
        method: "POST",
        body: JSON.stringify({ token: b, event: "update", callsign: "A-01" }),
      }),
    );
    expect(taken.status).toBe(409);
    const stolen = await handleRadioProfile(
      new Request("http://radio.test/api/radio-profile", {
        method: "POST",
        body: JSON.stringify({ token: b, event: "update", identity: "A-01", callsign: "HACK" }),
      }),
    );
    expect(stolen.status).toBe(403);
    const peer = await handleRadioProfile(
      new Request(`http://radio.test/api/radio-profile?all=1&token=${encodeURIComponent(b)}`, { method: "GET" }),
    );
    const peerBody = (await peer.json()) as { profiles: { identity: string; phone?: string; displayName: string }[] };
    const aRow = peerBody.profiles.find((row) => row.identity === "A-01");
    expect(aRow?.displayName).toBe("สมชาย");
    expect(aRow?.phone ?? "").toBe("");
    const adminView = await handleRadioProfile(
      new Request(`http://radio.test/api/radio-profile?all=1&token=${encodeURIComponent(admin)}`, { method: "GET" }),
    );
    const adminBody = (await adminView.json()) as { profiles: { identity: string; phone?: string }[] };
    expect(adminBody.profiles.find((row) => row.identity === "A-01")?.phone).toBe("0800000001");
    const renamed = await handleRadioProfile(
      new Request("http://radio.test/api/radio-profile", {
        method: "POST",
        body: JSON.stringify({ token: admin, event: "update", identity: "A-01", callsign: "A-99" }),
      }),
    );
    expect(renamed.status).toBe(200);
    const after = (await renamed.json()) as { profile: { callsign: string } };
    expect(after.profile.callsign).toBe("A-99");
  });

  it("rejects oversized or non-image photos", async () => {
    useEnv();
    const a = await token("A-01", "team-code", false);
    const huge = "data:image/jpeg;base64," + "A".repeat(200_000);
    const tooBig = await handleRadioProfile(
      new Request("http://radio.test/api/radio-profile", {
        method: "POST",
        body: JSON.stringify({ token: a, event: "update", photo: huge }),
      }),
    );
    expect(tooBig.status).toBeGreaterThanOrEqual(400);
    const bad = await handleRadioProfile(
      new Request("http://radio.test/api/radio-profile", {
        method: "POST",
        body: JSON.stringify({ token: a, event: "update", photo: "data:image/png;base64,AAAA" }),
      }),
    );
    expect(bad.status).toBeGreaterThanOrEqual(400);
  });


  it("serves the latest KV photo even when isolate memory still holds an older image", async () => {
    useEnv();
    setRequestPlatformContext({ env: { RADIO_STATE: createMemoryKv() } });
    const a = await token("A-01", "team-code", false);
    const b = await token("B-02", "team-code", false);
    const jpeg = (color: "red" | "blue" | "green") =>
      "data:image/jpeg;base64," +
      {
        red: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDySiiivy8/vA//2Q==",
        blue: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDh6KKK/qg/n8//2Q==",
        green: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwBlFFFfnR/LR//Z",
      }[color];

    async function upload(photo: string) {
      const res = await handleRadioProfile(
        new Request("http://radio.test/api/radio-profile", {
          method: "POST",
          body: JSON.stringify({ token: a, event: "update", photo }),
        }),
      );
      expect(res.status).toBe(200);
      return (await res.json()) as { profile: { photoVersion: number; identity: string } };
    }
    async function fetchPhoto(version: number) {
      const res = await handleRadioProfile(
        new Request(
          `http://radio.test/api/radio-profile?photo=A-01&token=${encodeURIComponent(b)}&v=${version}`,
          { method: "GET" },
        ),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control") || "").toMatch(/no-cache|must-revalidate/);
      return Buffer.from(await res.arrayBuffer());
    }

    const first = await upload(jpeg("red"));
    expect(first.profile.photoVersion).toBeGreaterThan(0);
    const bytes1 = await fetchPhoto(first.profile.photoVersion);
    const second = await upload(jpeg("blue"));
    expect(second.profile.photoVersion).toBeGreaterThan(first.profile.photoVersion);
    overwritePhotoMemoryForTests("A-01", "image/jpeg", Uint8Array.from(bytes1));
    overwriteProfileMemoryForTests({
      identity: "A-01",
      callsign: "A-01",
      displayName: "",
      phone: "",
      unit: "",
      emergencyNote: "",
      photoVersion: first.profile.photoVersion,
      updatedAt: new Date().toISOString(),
    });
    const list = await handleRadioProfile(
      new Request(`http://radio.test/api/radio-profile?all=1&token=${encodeURIComponent(b)}`, { method: "GET" }),
    );
    const listed = (await list.json()) as { profiles: { identity: string; photoVersion: number }[] };
    expect(listed.profiles.find((row) => row.identity === "A-01")?.photoVersion).toBe(second.profile.photoVersion);
    const bytes2 = await fetchPhoto(second.profile.photoVersion);
    expect(bytes2.equals(bytes1)).toBe(false);
    expect(bytes2.subarray(0, 2).toString("hex")).toBe("ffd8");

    const third = await upload(jpeg("green"));
    expect(third.profile.photoVersion).toBeGreaterThan(second.profile.photoVersion);
    overwritePhotoMemoryForTests("A-01", "image/jpeg", Uint8Array.from(bytes2));
    const bytes3 = await fetchPhoto(third.profile.photoVersion);
    expect(bytes3.equals(bytes2)).toBe(false);
    expect(bytes3.equals(bytes1)).toBe(false);
  });
});

describe("dispatch position KV throttle", () => {
  it("skips a KV write when the same unit barely moved within 15 seconds", () => {
    const prev = { identity: "A-01", lat: 6.25, lng: 102.17, at: "2026-11-23T12:00:00.000Z" };
    const next = { identity: "A-01", lat: 6.25001, lng: 102.17, at: "2026-11-23T12:00:05.000Z" };
    expect(shouldPersistPosition(prev, next)).toBe(false);
    expect(shouldPersistPosition(undefined, next)).toBe(true);
    expect(shouldPersistPosition(prev, { ...next, at: "2026-11-23T12:00:20.000Z" })).toBe(true);
    expect(shouldPersistPosition(prev, { ...next, lat: 6.26, at: "2026-11-23T12:00:05.000Z" })).toBe(true);
  });
});
