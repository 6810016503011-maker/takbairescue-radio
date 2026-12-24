// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";

import { resetAiEngineForTests, setAiFetchForTests, setGeminiKeyForTests } from "@/lib/ai-engine.server";
import { resetAiRuntimeForTests, setAiRuntime } from "@/lib/ai-bindings.server";
import { resetAiStoreForTests } from "@/lib/ai-store.server";
import { extractMentions, mentionsAi, resolveMemberMentions } from "@/lib/chat-mentions";
import { handleRadioAi } from "@/lib/radio-ai.server";
import { handleRadioChat, resetChatForTests } from "@/lib/radio-chat.server";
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
  resetAiStoreForTests();
  resetAiEngineForTests();
  resetAiRuntimeForTests();
}

afterEach(() => {
  setRequestPlatformContext(null);
  setRadioRepositoryForTests(null);
  resetRateLimitsForTests();
  resetChatForTests();
  resetAiStoreForTests();
  resetAiEngineForTests();
  resetAiRuntimeForTests();
  for (const key of envKeys) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
});

async function login(callsign: string, asAdmin = false) {
  const response = await handleRadioToken(
    new Request("http://radio.test/api/radio-token", {
      method: "POST",
      body: JSON.stringify({
        callsign,
        accessCode: asAdmin ? "admin-pin-10" : "team-code",
        asAdmin,
      }),
    }),
  );
  const body = (await response.json()) as { token?: string };
  expect(body.token).toBeTruthy();
  return body.token!;
}

describe("chat mentions", () => {
  it("extracts @AI and member names", () => {
    expect(extractMentions("ช่วย @AI สรุป และบอก @สมชาย")).toEqual(["AI", "สมชาย"]);
    expect(mentionsAi("@AI สรุปเหตุการณ์")).toBe(true);
    expect(resolveMemberMentions(["AI", "สมชาย"], ["สมชาย", "มะลิ"])).toEqual(["สมชาย"]);
  });
});

describe("TAKBAIRESCUE AI admin API", () => {
  it("rejects members and keeps admin history private", async () => {
    useEnv();
    const member = await login("อาสา 1");
    const denied = await handleRadioAi(
      new Request("http://radio.test/api/radio-ai", {
        method: "POST",
        headers: { authorization: `Bearer ${member}` },
        body: JSON.stringify({ action: "status", token: member }),
      }),
    );
    expect(denied.status).toBe(401);

    const admin = await login("ผู้ดูแล", true);
    const chat = await handleRadioAi(
      new Request("http://radio.test/api/radio-ai", {
        method: "POST",
        headers: { authorization: `Bearer ${admin}` },
        body: JSON.stringify({ action: "chat", token: admin, text: "สรุปปัญหาวันนี้" }),
      }),
    );
    expect(chat.status).toBe(200);
    const body = (await chat.json()) as { ok?: boolean; history?: { text: string }[] };
    expect(body.ok).toBe(true);
    expect(body.history?.some((item) => item.text.includes("สรุปปัญหาวันนี้") || item.text.includes("ยังไม่มีบันทึก"))).toBe(
      true,
    );

    const group = await handleRadioChat(
      new Request("http://radio.test/api/radio-chat", {
        headers: { authorization: `Bearer ${member}` },
      }),
    );
    const groupBody = (await group.json()) as { messages?: { text?: string }[] };
    expect(groupBody.messages?.some((item) => (item.text ?? "").includes("สรุปปัญหาวันนี้"))).toBeFalsy();
  });

  it("lets an admin mute group @AI and a member stop an in-flight reply", async () => {
    useEnv();
    const admin = await login("ผู้ดูแล", true);
    const muted = await handleRadioChat(
      new Request("http://radio.test/api/radio-chat", {
        method: "POST",
        headers: { authorization: `Bearer ${admin}`, "content-type": "application/json" },
        body: JSON.stringify({ action: "mute-ai", token: admin }),
      }),
    );
    expect(muted.status).toBe(200);
    const member = await login("อาสา 2");
    const stop = await handleRadioChat(
      new Request("http://radio.test/api/radio-chat", {
        method: "POST",
        headers: { authorization: `Bearer ${member}`, "content-type": "application/json" },
        body: JSON.stringify({ action: "stop-ai", token: member }),
      }),
    );
    expect(stop.status).toBe(200);
  });

  it("falls back to Workers AI when Gemini is unset", async () => {
    useEnv();
    setGeminiKeyForTests("");
    setAiRuntime({
      ai: {
        run: async () => ({ response: "ระบบสำรองตอบแล้ว" }),
      },
    });
    const { completeThaiChat } = await import("@/lib/ai-engine.server");
    const result = await completeThaiChat({
      system: "ตอบไทย",
      messages: [{ role: "user", content: "สวัสดี" }],
    });
    expect(result.provider).toBe("workers-ai");
    expect(result.text).toContain("ระบบสำรอง");
  });

  it("uses Gemini first when a key is present", async () => {
    useEnv();
    setGeminiKeyForTests("test-key");
    setAiFetchForTests(async () =>
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "จาก Gemini" }] } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const { completeThaiChat } = await import("@/lib/ai-engine.server");
    const result = await completeThaiChat({
      system: "ตอบไทย",
      messages: [{ role: "user", content: "สวัสดี" }],
    });
    expect(result.provider).toBe("gemini");
    expect(result.text).toBe("จาก Gemini");
  });
});
