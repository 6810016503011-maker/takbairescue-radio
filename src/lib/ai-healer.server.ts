import { completeThaiChat } from "@/lib/ai-engine.server";
import { appendIncident, listIncidents, shouldAlert } from "@/lib/ai-store.server";
import { sendChatPushes } from "@/lib/fcm-push.server";
import { listFcmTokens } from "@/lib/fcm-tokens.server";
import { resolveEffectiveConfig } from "@/lib/radio-auth.server";
import { radioRoomBinding } from "@/lib/radio-chat-relay.server";
import {
  probeLiveKitFromServer,
  publicLinkView,
  readLinkStatus,
  reportLiveKitOk,
  reportMinutesQuota,
} from "@/lib/radio-link-status.server";
import { getRadioRepository, getRequestPlatformContext, radioKvHealth } from "@/lib/radio-repository";
import { FLOOR_HOLD_MS, SESSION_TTL_MS } from "@/lib/radio-types";

const STUCK_FLOOR_MS = Math.max(FLOOR_HOLD_MS * 3, 45_000);

export type HealerReport = {
  ok: boolean;
  livekit: string;
  bridge: string;
  backup: string;
  kv: string;
  room: string;
  heals: string[];
  alerts: string[];
};

export async function runAutoHealer(now = Date.now()): Promise<HealerReport> {
  const heals: string[] = [];
  const alerts: string[] = [];
  const repository = getRadioRepository();
  const state = await repository.read();
  const config = resolveEffectiveConfig(state);

  const livekit = await healLiveKit(config, now, heals, alerts);
  const bridge = await healBridge(heals, alerts);
  const backup = await healBackup(heals, alerts);
  const kv = healKv(heals, alerts);
  const room = await healRoom(state, repository, now, heals, alerts);

  if (alerts.length > 0) {
    await maybeAlertAdmins(alerts);
  }

  return {
    ok: alerts.length === 0,
    livekit,
    bridge,
    backup,
    kv,
    room,
    heals,
    alerts,
  };
}

async function healLiveKit(
  config: ReturnType<typeof resolveEffectiveConfig>,
  now: number,
  heals: string[],
  alerts: string[],
): Promise<string> {
  const before = await readLinkStatus();
  const probe = await probeLiveKitFromServer(config, now);
  const view = publicLinkView(await readLinkStatus(), now);
  if (view.preferBackup) {
    if (!before.preferBackup) {
      heals.push("preferBackup");
      await appendIncident({
        component: "livekit",
        symptom: probe.reason === "quota" ? "โควตานาที LiveKit หมด" : "LiveKit ใช้งานไม่ได้",
        action: "สลับไปใช้ช่องสำรอง preferBackup",
        result: "เปิดช่องสำรองแล้ว",
        level: "heal",
      });
    } else if (probe.reason === "error" || probe.reason === "quota") {
      alerts.push("livekit");
      await appendIncident({
        component: "livekit",
        symptom: `LiveKit ยังไม่ฟื้น (${probe.reason})`,
        action: "คงช่องสำรองไว้",
        result: "ยังใช้ preferBackup",
        level: "alert",
      });
    }
    return `backup:${probe.reason}`;
  }
  if (before.preferBackup && !view.preferBackup) {
    heals.push("restore-livekit");
    await appendIncident({
      component: "livekit",
      symptom: "LiveKit กลับมาใช้ได้",
      action: "ปิด preferBackup",
      result: "กลับระบบหลักแล้ว",
      level: "heal",
    });
  }
  return probe.reason;
}

async function healBridge(heals: string[], alerts: string[]): Promise<string> {
  const base = (process.env["ZELLO_BRIDGE_URL"] ?? "").trim().replace(/\/$/, "");
  if (!base) return "not_configured";
  const health = await ping(`${base}/health`);
  if (health.ok) return "ok";
  heals.push("wake-bridge");
  const retry = await ping(`${base}/health`);
  await appendIncident({
    component: "zello-bridge",
    symptom: health.error || "สะพาน Zello ไม่ตอบ /health",
    action: "ปลุกสะพานด้วย GET /health ซ้ำ",
    result: retry.ok ? "สะพานตอบแล้ว" : "ยังไม่ตอบ",
    level: retry.ok ? "heal" : "alert",
  });
  if (!retry.ok) alerts.push("zello-bridge");
  return retry.ok ? "woke" : "down";
}

async function healBackup(heals: string[], alerts: string[]): Promise<string> {
  const raw = (process.env["BACKUP_WS_URL"] ?? process.env["ZELLO_BRIDGE_URL"] ?? "").trim();
  if (!raw) return "not_configured";
  const http = raw.replace(/^wss:/i, "https:").replace(/^ws:/i, "http:").replace(/\/$/, "");
  const health = await ping(`${http}/health`);
  if (health.ok) return "ok";
  heals.push("ping-backup");
  await appendIncident({
    component: "backup-ws",
    symptom: health.error || "ช่องสำรองไม่ตอบ",
    action: "ตรวจ /health ของช่องสำรอง",
    result: "ยังไม่พร้อม",
    level: "alert",
  });
  alerts.push("backup-ws");
  return "down";
}

function healKv(heals: string[], alerts: string[]): string {
  const health = radioKvHealth();
  if (!health.readError && !health.writeError) return "ok";
  alerts.push("kv");
  void appendIncident({
    component: "kv",
    symptom: health.readError || health.writeError || "KV ผิดปกติ",
    action: "บันทึกสถานะ KV",
    result: "ต้องตรวจที่เก็บ RADIO_STATE",
    level: "alert",
  });
  heals.push("log-kv");
  return health.readError || health.writeError || "error";
}

async function healRoom(
  state: Awaited<ReturnType<ReturnType<typeof getRadioRepository>["read"]>>,
  repository: ReturnType<typeof getRadioRepository>,
  now: number,
  heals: string[],
  alerts: string[],
): Promise<string> {
  let clearedFloor = false;
  let clearedSessions = 0;
  if (state.floor && now - state.floor.at > STUCK_FLOOR_MS) {
    await repository.update((draft) => {
      if (draft.floor && now - draft.floor.at > STUCK_FLOOR_MS) draft.floor = null;
    });
    clearedFloor = true;
    heals.push("clear-floor");
    await appendIncident({
      component: "radio-room",
      symptom: `คิวพูดค้างที่ ${state.floor.identity}`,
      action: "ล้าง floor ที่ค้าง",
      result: "ห้องพูดว่างแล้ว",
      level: "heal",
    });
  }
  const expired = Object.entries(state.sessions ?? {}).filter(([, session]) => session.expiresAt <= now);
  if (expired.length > 0) {
    await repository.update((draft) => {
      for (const [id, session] of Object.entries(draft.sessions ?? {})) {
        if (session.expiresAt <= now || now - (session.expiresAt - SESSION_TTL_MS) > SESSION_TTL_MS) {
          delete draft.sessions[id];
          clearedSessions += 1;
        }
      }
    });
    heals.push("clear-sessions");
    await appendIncident({
      component: "radio-room",
      symptom: `พบเซสชันหมดอายุ ${expired.length} รายการ`,
      action: "ล้าง ghost sessions",
      result: `ลบ ${clearedSessions} รายการ`,
      level: "heal",
    });
  }

  const binding = radioRoomBinding(getRequestPlatformContext());
  if (!binding) return clearedFloor || clearedSessions ? "healed" : "no_binding";
  try {
    const stub = binding.get(binding.idFromName("rescuetakbai"));
    const response = await stub.fetch("https://radio-room/internal/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: "ping" }),
    });
    if (!response.ok && response.status !== 400) {
      alerts.push("radio-room");
      return `status_${response.status}`;
    }
  } catch {
    alerts.push("radio-room");
    await appendIncident({
      component: "radio-room",
      symptom: "Durable Object RADIO_ROOM ไม่ตอบ",
      action: "ตรวจ binding",
      result: "ยังติดต่อไม่ได้",
      level: "alert",
    });
    return "down";
  }
  return clearedFloor || clearedSessions ? "healed" : "ok";
}

async function ping(url: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const response = await fetch(url, { method: "GET", signal: AbortSignal.timeout(6_000) });
    return response.ok ? { ok: true } : { ok: false, error: `http_${response.status}` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "unreachable" };
  }
}

async function maybeAlertAdmins(components: string[]): Promise<void> {
  const unique = [...new Set(components)];
  const due: string[] = [];
  for (const component of unique) {
    if (await shouldAlert(component)) due.push(component);
  }
  if (due.length === 0) return;
  const incidents = (await listIncidents()).slice(-8);
  const analysis = await completeThaiChat({
    system:
      "คุณคือ TAKBAIRESCUE AI ผู้ช่วยผู้ดูแลวิทยุกู้ภัยตากใบ ตอบภาษาไทยสั้น กระชับ วิเคราะห์สาเหตุโดยไม่เปิดเผยรหัสหรือโทเคน",
    messages: [
      {
        role: "user",
        content: `ระบบยังผิดปกติหลังซ่อมอัตโนมัติ: ${due.join(", ")}\nบันทึกล่าสุด:\n${incidents
          .map((item) => `${item.component}: ${item.symptom} → ${item.action} (${item.result})`)
          .join("\n")}`,
      },
    ],
    maxTokens: 280,
  });
  const text =
    analysis.text ||
    `ระบบวิทยุยังมีปัญหาที่ ${due.join(", ")} หลังลองซ่อมอัตโนมัติแล้ว กรุณาเปิดศูนย์ผู้ดูแล`;
  await appendIncident({
    component: due.join(","),
    symptom: "ความผิดปกติยังอยู่หลังซ่อมอัตโนมัติ",
    action: "แจ้งผู้ดูแลทาง FCM",
    result: analysis.provider,
    level: "alert",
  });
  const state = await getRadioRepository().read();
  const adminNames = new Set(
    Object.values(state.sessions ?? {})
      .filter((session) => session.admin && session.expiresAt > Date.now())
      .map((session) => session.identity),
  );
  const tokens = (await listFcmTokens()).filter((record) => adminNames.has(record.callsign));
  if (tokens.length === 0) return;
  await sendChatPushes({
    tokens,
    id: `ai-alert-${Date.now().toString(36)}`,
    from: "TAKBAIRESCUE AI",
    kind: "text",
    preview: text.slice(0, 180),
    ts: Date.now(),
  });
}

export async function publicHealthSnapshot(): Promise<Record<string, unknown>> {
  const link = publicLinkView(await readLinkStatus());
  const kv = radioKvHealth();
  return {
    preferBackup: link.preferBackup,
    minutesQuota: link.minutesQuota,
    kvOk: !kv.readError && !kv.writeError,
  };
}

export { reportLiveKitOk, reportMinutesQuota };
