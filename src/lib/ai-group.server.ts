import { scheduleBackground } from "@/lib/ai-bindings.server";
import { completeThaiChat } from "@/lib/ai-engine.server";
import { publicHealthSnapshot } from "@/lib/ai-healer.server";
import { readGroupAiState, writeGroupAiState } from "@/lib/ai-store.server";
import { AI_CALLSIGN, mentionsAi } from "@/lib/chat-mentions";
import { chatPreview, clipChatText, newChatId, type ChatMessage } from "@/lib/radio-chat";
import { publishChatMessage, readChatHistory } from "@/lib/radio-chat.server";

const ROOM_COOLDOWN_MS = 8_000;
const USER_COOLDOWN_MS = 12_000;
const CONTEXT_LIMIT = 18;

export async function groupAiPublicState() {
  const state = await readGroupAiState();
  return { muted: state.muted, thinking: state.thinking, requestId: state.requestId };
}

export async function setGroupAiMuted(muted: boolean) {
  const state = await readGroupAiState();
  return writeGroupAiState({ ...state, muted, thinking: muted ? false : state.thinking });
}

export async function stopGroupAi(requestId?: string | null) {
  const state = await readGroupAiState();
  if (!state.thinking) return state;
  if (requestId && state.requestId && requestId !== state.requestId) return state;
  return writeGroupAiState({
    ...state,
    thinking: false,
    cancelId: state.requestId,
    requestId: null,
  });
}

export function maybeReplyToGroupAi(message: ChatMessage, room: string): void {
  if (message.kind !== "text" || !message.text || message.from === AI_CALLSIGN) return;
  if (!mentionsAi(message.text)) return;
  scheduleBackground(replyToGroupAi(message, room));
}

async function replyToGroupAi(message: ChatMessage, room: string): Promise<void> {
  const now = Date.now();
  let state = await readGroupAiState();
  if (state.muted) return;
  if (state.thinking) return;
  if (now - state.lastReplyAt < ROOM_COOLDOWN_MS) return;
  if (now - (state.lastUserAt[message.from] ?? 0) < USER_COOLDOWN_MS) return;

  const requestId = newChatId(now);
  state = await writeGroupAiState({
    ...state,
    thinking: true,
    requestId,
    cancelId: null,
    lastUserAt: { ...state.lastUserAt, [message.from]: now },
  });

  try {
    const history = await readChatHistory();
    const recent = history.messages.slice(-CONTEXT_LIMIT);
    const health = await publicHealthSnapshot();
    const summarize = /สรุปเหตุการณ์/u.test(message.text ?? "");
    const result = await completeThaiChat({
      system: [
        "คุณคือ TAKBAIRESCUE AI ผู้ช่วยอ่านอย่างเดียวในแชทกลุ่มกู้ภัยตากใบ",
        "ตอบภาษาไทย สุภาพ กระชับ",
        "ห้ามเปิดเผยรหัส โทเคน ประวัติแชทผู้ดูแล หรือสั่งงานระบบ",
        "ใช้ได้เฉพาะข้อความกลุ่มล่าสุดและสถานะสุขภาพระบบแบบสาธารณะ",
        summarize
          ? "ผู้ใช้ขอสรุปเหตุการณ์: สรุปพิกัด เวลา และรายละเอียดสำคัญจากแชทล่าสุด"
          : "ตอบคำถามจากบริบทแชทกลุ่มเท่านั้น",
      ].join("\n"),
      messages: [
        {
          role: "user",
          content: [
            `สถานะระบบสาธารณะ: ${JSON.stringify(health)}`,
            "ข้อความล่าสุด:",
            ...recent.map((item) => `${new Date(item.at).toISOString()} ${item.from}: ${chatPreview(item)}`),
            `คำถามจาก ${message.from}: ${message.text}`,
          ].join("\n"),
        },
      ],
    });

    const latest = await readGroupAiState();
    if (latest.cancelId === requestId || latest.requestId !== requestId) return;

    const text = clipChatText(
      result.text ||
        "ตอนนี้ผู้ช่วย AI ตอบไม่ได้ชั่วคราว กรุณาลองใหม่ภายหลัง หรือแจ้งผู้ดูแลหากเป็นเรื่องด่วน",
    );
    await publishChatMessage(
      {
        id: newChatId(),
        kind: "text",
        from: AI_CALLSIGN,
        at: Date.now(),
        text,
        ai: true,
      },
      room,
    );
    await writeGroupAiState({
      ...(await readGroupAiState()),
      thinking: false,
      requestId: null,
      lastReplyAt: Date.now(),
    });
  } catch (error) {
    console.error("group ai reply failed", error);
    const latest = await readGroupAiState();
    if (latest.requestId === requestId) {
      await writeGroupAiState({ ...latest, thinking: false, requestId: null });
    }
  }
}
