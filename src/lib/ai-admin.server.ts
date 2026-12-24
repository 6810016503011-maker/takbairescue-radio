import { completeThaiChat, extractJsonObject } from "@/lib/ai-engine.server";
import { publicHealthSnapshot, runAutoHealer } from "@/lib/ai-healer.server";
import {
  appendAdminHistory,
  listAdminHistory,
  listIncidents,
  listPendingApprovals,
  readGroupAiState,
  resolvePendingApproval,
  savePendingApproval,
  type PendingApproval,
} from "@/lib/ai-store.server";
import { setGroupAiMuted } from "@/lib/ai-group.server";
import {
  collectKnownMembers,
  roomGatewayFor,
  runAdminAction,
} from "@/lib/radio-admin.server";
import { resolveEffectiveConfig } from "@/lib/radio-auth.server";
import { clearGroupChat, publishChatMessage, readChatHistory } from "@/lib/radio-chat.server";
import { publishRoomAnnouncement } from "@/lib/radio-dispatch.server";
import { getRadioRepository } from "@/lib/radio-repository";
import { newChatId } from "@/lib/radio-chat";
import { AI_CALLSIGN } from "@/lib/chat-mentions";

const LEVEL2 = new Set(["radio-power", "announce", "pin", "unpin", "delete", "ban", "unban"]);
const LEVEL3 = new Set(["clear-chat", "reset-room", "critical-settings"]);

export async function adminAiSnapshot() {
  const [history, incidents, pending, group] = await Promise.all([
    listAdminHistory(),
    listIncidents(),
    listPendingApprovals(),
    readGroupAiState(),
  ]);
  return { history, incidents: incidents.slice(-40).reverse(), pending, groupMuted: group.muted };
}

export async function runAdminAiChat(input: {
  text: string;
  token: string;
  pin: string;
}): Promise<{ reply: string; pending?: PendingApproval; executed?: string }> {
  const text = input.text.trim();
  await appendAdminHistory({ role: "user", text });
  const chip = await runQuickChip(text, input);
  if (chip) {
    await appendAdminHistory({
      role: "assistant",
      text: chip.reply,
      ...(chip.pending?.id ? { pendingId: chip.pending.id } : {}),
    });
    return chip;
  }

  const context = await buildAdminContext();
  const result = await completeThaiChat({
    system: [
      "คุณคือ TAKBAIRESCUE AI ผู้ช่วยผู้ดูแลวิทยุกู้ภัยตากใบ ตอบภาษาไทย",
      "งานอ่านอย่างเดียวทำได้ทันที งานระดับ 2 ให้สรุปแล้วระบบจะทำให้ งานระดับ 3 ห้ามทำเอง ต้องให้ผู้ดูแลกดอนุมัติ",
      "ถ้าจะสั่งงาน ให้ตอบเป็น JSON เท่านั้นในรูปแบบ {\"reply\":\"...\",\"action\":{\"type\":\"...\",\"callsign\":\"\",\"text\":\"\",\"id\":\"\",\"enabled\":true}}",
      "action.type ที่อนุญาต: health, online, incidents, zello, clear-floor, radio-power, announce, pin, unpin, delete, ban, unban, clear-chat, reset-room, critical-settings",
      "ห้ามเปิดเผยรหัส PIN โทเคน หรือคีย์",
    ].join("\n"),
    messages: [
      { role: "user", content: `${context}\n\nคำสั่งผู้ดูแล: ${text}` },
    ],
  });

  const parsed = extractJsonObject(result.text);
  const reply =
    (typeof parsed?.["reply"] === "string" && parsed["reply"]) ||
    result.text ||
    "ยังวิเคราะห์ไม่สำเร็จ กรุณาลองใหม่ หรือใช้ปุ่มลัดด้านบน";
  const action = parsed?.["action"] && typeof parsed["action"] === "object" ? (parsed["action"] as Record<string, unknown>) : null;
  const executed = action ? await applyAdminAction(action, input, reply) : { reply };
  await appendAdminHistory({
    role: "assistant",
    text: executed.reply,
    ...(executed.pending?.id ? { pendingId: executed.pending.id } : {}),
  });
  return executed;
}

async function runQuickChip(
  text: string,
  input: { token: string; pin: string },
): Promise<{ reply: string; pending?: PendingApproval; executed?: string } | null> {
  if (text === "เช็กสุขภาพระบบ") {
    const report = await runAutoHealer();
    return {
      reply: [
        `สุขภาพระบบ: ${report.ok ? "ปกติ" : "ยังมีจุดที่ต้องดู"}`,
        `LiveKit: ${report.livekit}`,
        `Zello Bridge: ${report.bridge}`,
        `ช่องสำรอง: ${report.backup}`,
        `KV: ${report.kv}`,
        `ห้องวิทยุ: ${report.room}`,
        report.heals.length ? `ซ่อมแล้ว: ${report.heals.join(", ")}` : "ไม่ต้องซ่อมเพิ่ม",
      ].join("\n"),
      executed: "health",
    };
  }
  if (text === "ใครออนไลน์อยู่") {
    const repo = getRadioRepository();
    const state = await repo.read();
    const config = resolveEffectiveConfig(state);
    let online: string[] = [];
    try {
      online = (await roomGatewayFor(config).list(config.room)).map((item) => item.identity);
    } catch {
      online = [];
    }
    const known = await collectKnownMembers(state);
    return {
      reply: [
        online.length ? `ออนไลน์ในห้อง: ${online.join(", ")}` : "ตอนนี้ยังไม่มีใครอยู่ในห้อง LiveKit",
        `รายชื่อที่รู้จัก ${known.length} คน: ${known.map((item) => item.callsign).join(", ") || "-"}`,
      ].join("\n"),
      executed: "online",
    };
  }
  if (text === "สรุปปัญหาวันนี้") {
    const incidents = (await listIncidents()).slice(-20);
    if (incidents.length === 0) return { reply: "วันนี้ยังไม่มีบันทึกเหตุการณ์จากระบบซ่อมอัตโนมัติ", executed: "incidents" };
    return {
      reply: incidents
        .map((item) => `• ${item.component}: ${item.symptom} → ${item.action} (${item.result})`)
        .join("\n"),
      executed: "incidents",
    };
  }
  if (text === "วิเคราะห์ Zello Bridge") {
    const health = await publicHealthSnapshot();
    const report = await runAutoHealer();
    return {
      reply: `Zello Bridge: ${report.bridge}\nช่องสำรอง: ${report.backup}\npreferBackup: ${health["preferBackup"] ? "เปิด" : "ปิด"}`,
      executed: "zello",
    };
  }
  void input;
  return null;
}

async function applyAdminAction(
  action: Record<string, unknown>,
  input: { token: string; pin: string },
  reply: string,
): Promise<{ reply: string; pending?: PendingApproval; executed?: string }> {
  const type = typeof action["type"] === "string" ? action["type"] : "";
  if (!type || type === "health" || type === "online" || type === "incidents" || type === "zello") {
    return { reply };
  }
  if (type === "clear-floor") {
    const repo = getRadioRepository();
    await repo.update((draft) => {
      draft.floor = null;
    });
    return { reply: `${reply}\n\nล้างคิวพูดที่ค้างแล้ว`, executed: type };
  }
  if (LEVEL3.has(type)) {
    const pending = await savePendingApproval({
      action: type as PendingApproval["action"],
      summary: reply,
      payload: action,
    });
    return {
      reply: `${reply}\n\nงานนี้ต้องให้ผู้ดูแลกดอนุมัติก่อน จึงจะลงมือทำ`,
      pending,
    };
  }
  if (!LEVEL2.has(type)) return { reply };
  const summary = await executeLevel2(type, action, input);
  return { reply: `${reply}\n\n${summary}`, executed: type };
}

async function executeLevel2(
  type: string,
  action: Record<string, unknown>,
  input: { token: string; pin: string },
): Promise<string> {
  const repo = getRadioRepository();
  const state = await repo.read();
  const config = resolveEffectiveConfig(state);
  const callsign = typeof action["callsign"] === "string" ? action["callsign"] : "";
  if (type === "radio-power") {
    const enabled = action["enabled"] === true;
    const outcome = await runAdminAction({
      action: "radio-power",
      pin: input.pin,
      token: input.token,
      callsign,
      personalCode: "",
      enabled,
      phase: "",
      config,
      state,
      repository: repo,
      gateway: roomGatewayFor(config),
    });
    return outcome.body["ok"] === true
      ? `สั่ง${enabled ? "เปิด" : "ปิด"}วิทยุ ${callsign || "ทุกเครื่อง"} แล้ว`
      : "สั่งเปิด/ปิดวิทยุไม่สำเร็จ";
  }
  if (type === "ban" || type === "unban") {
    const outcome = await runAdminAction({
      action: type,
      pin: input.pin,
      token: input.token,
      callsign,
      personalCode: "",
      enabled: null,
      phase: "",
      config,
      state,
      repository: repo,
      gateway: roomGatewayFor(config),
    });
    return outcome.body["ok"] === true ? `${type === "ban" ? "แบน" : "ปลดแบน"} ${callsign} แล้ว` : "ทำรายการไม่สำเร็จ";
  }
  if (type === "announce") {
    const text = typeof action["text"] === "string" ? action["text"].trim() : "";
    if (!text) return "ไม่มีข้อความประกาศ";
    await publishRoomAnnouncement({
      id: crypto.randomUUID(),
      from: "ผู้ดูแล",
      text,
      priority: action["priority"] === true,
      at: new Date().toISOString(),
    });
    return "ส่งประกาศเข้าห้องแล้ว";
  }
  if (type === "pin" || type === "unpin" || type === "delete") {
    const id = typeof action["id"] === "string" ? action["id"] : "";
    if (!id) return "ไม่พบรหัสข้อความ";
    const history = await readChatHistory();
    if (type === "delete") {
      const { writeKvJson } = await import("@/lib/radio-repository");
      const next = { messages: history.messages.filter((item) => item.id !== id), pinnedId: history.pinnedId === id ? null : history.pinnedId };
      await writeKvJson("chat:history", next);
      return "ลบข้อความแล้ว";
    }
    const pinnedId = type === "pin" ? id : history.pinnedId === id ? null : history.pinnedId;
    const { writeKvJson } = await import("@/lib/radio-repository");
    await writeKvJson("chat:history", { ...history, pinnedId });
    return type === "pin" ? "ปักหมุดข้อความแล้ว" : "เลิกปักหมุดแล้ว";
  }
  return "รับทราบ";
}

export async function approveAdminAi(id: string): Promise<{ ok: boolean; reply: string }> {
  const pending = await resolvePendingApproval(id, "approved");
  if (!pending) return { ok: false, reply: "ไม่พบคำขออนุมัติ หรือถูกดำเนินการแล้ว" };
  if (pending.action === "clear-chat") {
    const state = await getRadioRepository().read();
    const config = resolveEffectiveConfig(state);
    await clearGroupChat(config.room || "rescuetakbai");
    const reply = "อนุมัติแล้ว: ล้างแชทกลุ่มทั้งหมด";
    await appendAdminHistory({ role: "assistant", text: reply });
    return { ok: true, reply };
  }
  if (pending.action === "reset-room") {
    await getRadioRepository().update((draft) => {
      draft.floor = null;
    });
    const reply = "อนุมัติแล้ว: รีเซ็ตคิวพูดของห้อง";
    await appendAdminHistory({ role: "assistant", text: reply });
    return { ok: true, reply };
  }
  if (pending.payload["muteGroup"] === true || pending.payload["muteGroup"] === false) {
    await setGroupAiMuted(pending.payload["muteGroup"] === true);
  }
  const reply = "อนุมัติแล้ว: ปรับการตั้งค่าระบบตามที่เสนอ";
  await appendAdminHistory({ role: "assistant", text: reply });
  return { ok: true, reply };
}

export async function cancelAdminAi(id: string): Promise<{ ok: boolean; reply: string }> {
  const pending = await resolvePendingApproval(id, "cancelled");
  if (!pending) return { ok: false, reply: "ไม่พบคำขออนุมัติ หรือถูกดำเนินการแล้ว" };
  const reply = "ยกเลิกคำขอแล้ว ไม่ได้เปลี่ยนระบบ";
  await appendAdminHistory({ role: "assistant", text: reply });
  return { ok: true, reply };
}

async function buildAdminContext(): Promise<string> {
  const health = await publicHealthSnapshot();
  const incidents = (await listIncidents()).slice(-8);
  const chat = await readChatHistory();
  return [
    `สุขภาพสาธารณะ: ${JSON.stringify(health)}`,
    `เหตุการณ์ล่าสุด: ${incidents.map((item) => `${item.component}/${item.symptom}`).join(" | ") || "-"}`,
    `ข้อความกลุ่มล่าสุด ${Math.min(8, chat.messages.length)} รายการ (ใช้ประกอบเท่านั้น)`,
  ].join("\n");
}

export { publishChatMessage, newChatId, AI_CALLSIGN };
