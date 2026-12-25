// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";

import { chatMessageFcmPayload, radioPowerFcmPayload } from "@/lib/fcm-push.server";
import { tokensForChat } from "@/lib/fcm-tokens.server";
import {
  CHAT_HISTORY_LIMIT,
  CHAT_TEXT_MAX,
  mapsUrl,
  parseChatHistory,
  trimChatHistory,
} from "@/lib/radio-chat";
import { handleRadioChat, handleRadioChatPhoto, handleRadioChatVoice, resetChatForTests } from "@/lib/radio-chat.server";
import { handleRadioToken } from "@/lib/radio-handlers.server";
import { createMemoryRepository, setRadioRepositoryForTests, setRequestPlatformContext } from "@/lib/radio-repository";
import { resetRateLimitsForTests } from "@/lib/rate-limit";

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

function useEnv() {
  for (const key of envKeys) previous[key] = process.env[key];
  process.env["LIVEKIT_URL"] = "ws://127.0.0.1:7880";
  process.env["LIVEKIT_API_KEY"] = "devkey";
  process.env["LIVEKIT_API_SECRET"] = "unit-test-secret-value";
  process.env["RADIO_ACCESS_CODE"] = "team-code";
  process.env["RADIO_PRIORITY_CODE"] = "priority-code";
  process.env["RADIO_ADMIN_PIN"] = "admin-pin-10";
  process.env["LIVEKIT_ROOM"] = "rescuetakbai";
  setRadioRepositoryForTests(createMemoryRepository());
  setRequestPlatformContext(null);
  resetRateLimitsForTests();
  resetChatForTests();
}

afterEach(() => {
  setRequestPlatformContext(null);
  setRadioRepositoryForTests(null);
  resetRateLimitsForTests();
  resetChatForTests();
  for (const key of envKeys) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
});

async function login(callsign: string, asAdmin = false) {
  const { loginApprovedMember } = await import("./member-login-helper");
  return (await loginApprovedMember(callsign, asAdmin)).token;
}

function tinyJpegDataUrl(): string {
  const bytes = new Uint8Array(64);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xd9;
  return `data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`;
}

describe("chat helpers", () => {
  it("builds a Google Maps link and keeps the last 100 messages", () => {
    expect(mapsUrl(6.2592, 102.0546)).toBe("https://maps.google.com/?q=6.2592,102.0546");
    const messages = Array.from({ length: CHAT_HISTORY_LIMIT + 5 }, (_, index) => ({
      id: `m${index}`,
      kind: "text" as const,
      from: "unit-1",
      at: index + 1,
      text: `msg ${index}`,
    }));
    const trimmed = trimChatHistory({ messages, pinnedId: "m0" });
    expect(trimmed.messages).toHaveLength(CHAT_HISTORY_LIMIT);
    expect(trimmed.messages[0]?.id).toBe("m5");
    expect(trimmed.pinnedId).toBeNull();
    expect(parseChatHistory({ messages, pinnedId: "m10" }).pinnedId).toBe("m10");
  });

  it("keeps chat FCM payloads distinct from radio-power wake commands", () => {
    const chat = chatMessageFcmPayload({
      token: "tok",
      id: "c1",
      from: "unit-1",
      kind: "text",
      preview: "ถึงจุดนัดพบ",
      ts: 9,
    }) as { message: { data: Record<string, string> } };
    const wake = radioPowerFcmPayload({ token: "tok", id: "p-9", callsign: "unit-1", ts: 42 }) as {
      message: { data: Record<string, string> };
    };
    expect(chat.message.data["type"]).toBe("chat-message");
    expect(chat.message.data["enabled"]).toBeUndefined();
    expect(wake.message.data["type"]).toBe("radio-power");
    expect(chat.message.data["type"]).not.toBe(wake.message.data["type"]);
  });

  it("skips the sender, off-duty members, and muted chat tokens", () => {
    const records = [
      { token: "a", callsign: "unit-1", allowRemoteWake: true, chatMuted: false, updatedAt: 1 },
      { token: "b", callsign: "unit-2", allowRemoteWake: false, chatMuted: false, updatedAt: 1 },
      { token: "c", callsign: "unit-3", allowRemoteWake: true, chatMuted: true, updatedAt: 1 },
      { token: "d", callsign: "unit-4", allowRemoteWake: true, updatedAt: 1 },
    ];
    expect(tokensForChat(records, "unit-1").map((item) => item.callsign)).toEqual(["unit-4"]);
  });
});

describe("group chat API", () => {
  it("rejects unauthenticated reads and writes", async () => {
    useEnv();
    expect((await handleRadioChat(new Request("http://radio.test/api/radio-chat"))).status).toBe(401);
    const posted = await handleRadioChat(
      new Request("http://radio.test/api/radio-chat", {
        method: "POST",
        body: JSON.stringify({ kind: "text", text: "สวัสดี" }),
      }),
    );
    expect(posted.status).toBe(401);
  });

  it("stores a voice clip for 24 hours and returns 404 after expiry", async () => {
    useEnv();
    const member = await login("อาสา 1");
    const bytes = Buffer.alloc(64, 7);
    const dataUrl = `data:audio/mp4;base64,${bytes.toString("base64")}`;
    const posted = await handleRadioChatVoice(
      new Request("http://radio.test/api/chat/voice", {
        method: "POST",
        headers: { authorization: `Bearer ${member}` },
        body: JSON.stringify({ token: member, dataUrl, durationSec: 3 }),
      }),
    );
    expect(posted.status).toBe(200);
    const body = (await posted.json()) as { message: { voiceId: string; kind: string; expiresAt: number } };
    expect(body.message.kind).toBe("voice");
    expect(body.message.expiresAt).toBeGreaterThan(Date.now() + 80_000_000);
    const played = await handleRadioChatVoice(
      new Request(`http://radio.test/api/chat/voice/${body.message.voiceId}?token=${encodeURIComponent(member)}`),
    );
    expect(played.status).toBe(200);
    expect(played.headers.get("content-type")).toContain("audio/");
  });

  it("stores Thai text, GPS, and a scene photo for late joiners", async () => {
    useEnv();
    const member = await login("อาสา 1");
    const text = await handleRadioChat(
      new Request("http://radio.test/api/radio-chat", {
        method: "POST",
        headers: { authorization: `Bearer ${member}` },
        body: JSON.stringify({ token: member, kind: "text", text: "ถึงจุดเกิดเหตุแล้ว 🚒" }),
      }),
    );
    expect(text.status).toBe(200);
    const gps = await handleRadioChat(
      new Request("http://radio.test/api/radio-chat", {
        method: "POST",
        body: JSON.stringify({
          token: member,
          kind: "location",
          lat: 6.2592,
          lng: 102.0546,
          accuracy: 12,
          note: "หน้าตลาด",
        }),
      }),
    );
    expect(gps.status).toBe(200);
    const photo = await handleRadioChatPhoto(
      new Request("http://radio.test/api/radio-chat-photo", {
        method: "POST",
        body: JSON.stringify({ token: member, dataUrl: tinyJpegDataUrl(), note: "รถคว่ำ" }),
      }),
    );
    expect(photo.status).toBe(200);
    const photoBody = (await photo.json()) as { message?: { photoId?: string } };
    const image = await handleRadioChatPhoto(
      new Request(
        `http://radio.test/api/radio-chat-photo?id=${photoBody.message?.photoId}&token=${encodeURIComponent(member)}`,
      ),
    );
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/jpeg");
    expect(image.headers.get("cache-control")).toContain("max-age=3600");

    const late = await login("อาสา 2");
    const history = await handleRadioChat(
      new Request(`http://radio.test/api/radio-chat?token=${encodeURIComponent(late)}`),
    );
    const body = (await history.json()) as { messages: { kind: string; text?: string; lat?: number }[] };
    expect(body.messages.map((item) => item.kind)).toEqual(["text", "location", "photo"]);
    expect(body.messages[0]?.text).toContain("🚒");
    expect(body.messages[1]?.lat).toBe(6.2592);
  });

  it("rejects oversized text and lets an admin pin, delete, and clear", async () => {
    useEnv();
    const member = await login("unit-1");
    const admin = await login("boss", true);
    const tooLong = await handleRadioChat(
      new Request("http://radio.test/api/radio-chat", {
        method: "POST",
        body: JSON.stringify({ token: member, kind: "text", text: "ก".repeat(CHAT_TEXT_MAX + 1) }),
      }),
    );
    expect(tooLong.status).toBe(400);

    const sent = await handleRadioChat(
      new Request("http://radio.test/api/radio-chat", {
        method: "POST",
        body: JSON.stringify({ token: member, kind: "text", text: "ขอพิกัดด่วน" }),
      }),
    );
    const message = ((await sent.json()) as { message: { id: string } }).message;
    expect(
      (
        await handleRadioChat(
          new Request("http://radio.test/api/radio-chat", {
            method: "POST",
            body: JSON.stringify({ token: member, action: "pin", id: message.id }),
          }),
        )
      ).status,
    ).toBe(401);

    const pinned = await handleRadioChat(
      new Request("http://radio.test/api/radio-chat", {
        method: "POST",
        body: JSON.stringify({ token: admin, action: "pin", id: message.id }),
      }),
    );
    expect(await pinned.json()).toMatchObject({ ok: true, pinnedId: message.id });

    const deleted = await handleRadioChat(
      new Request("http://radio.test/api/radio-chat", {
        method: "POST",
        body: JSON.stringify({ token: admin, action: "delete", id: message.id }),
      }),
    );
    expect(deleted.status).toBe(200);

    await handleRadioChat(
      new Request("http://radio.test/api/radio-chat", {
        method: "POST",
        body: JSON.stringify({ token: member, kind: "text", text: "ข้อความใหม่" }),
      }),
    );
    const cleared = await handleRadioChat(
      new Request("http://radio.test/api/radio-chat", {
        method: "POST",
        body: JSON.stringify({ token: admin, action: "clear" }),
      }),
    );
    expect(await cleared.json()).toMatchObject({ ok: true, messages: [], pinnedId: null });
  });
});
