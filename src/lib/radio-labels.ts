export type RadioChannel = "main" | "backup" | "zello";

export type ZelloBridgeStatus = {
  connected: boolean;
  busy: boolean;
  speaker: string | null;
  channel: string | null;
  livekit: string | null;
  zello: string | null;
  floor: string | null;
  livekitSpeaker: string | null;
};

export function emptyZelloStatus(): ZelloBridgeStatus {
  return {
    connected: false,
    busy: false,
    speaker: null,
    channel: null,
    livekit: null,
    zello: null,
    floor: null,
    livekitSpeaker: null,
  };
}

export function channelCopy(channel: RadioChannel): { title: string; detail: string } {
  if (channel === "backup") {
    return { title: "ห้องสื่อสารภายใน", detail: "มูลนิธิเซิ่งหมู่ธารน้ำใจ · เขตตากใบ(สำรอง)" };
  }
  if (channel === "zello") return { title: "Zello", detail: "สะพาน Zello · ช่องหลัก" };
  return { title: "ห้องสื่อสารภายใน", detail: "มูลนิธิเซิ่งหมู่ธารน้ำใจ · เขตตากใบ" };
}

export function parseZelloStatus(body: unknown): ZelloBridgeStatus {
  const empty = emptyZelloStatus();
  if (!body || typeof body !== "object") return empty;
  const record = body as Record<string, unknown>;
  return {
    connected: record["connected"] === true,
    busy: record["busy"] === true,
    speaker: text(record["speaker"]),
    channel: text(record["channel"]),
    livekit: text(record["livekit"]),
    zello: text(record["zello"]),
    floor: text(record["floor"]),
    livekitSpeaker: text(record["livekitSpeaker"]),
  };
}

export function zelloStatusText(status: ZelloBridgeStatus, enabled: boolean): string {
  if (!enabled) return "ยังไม่ได้ตั้งค่า";
  if (status.livekit === "disconnected") return "สะพานยังไม่ต่อห้อง LiveKit";
  if (status.zello === "disconnected" || status.zello === "offline") return "สะพานยังไม่ต่อ Zello";
  if (!status.connected) return "กำลังเชื่อมต่อสะพาน Zello";
  if (status.floor === "livekit" && status.livekitSpeaker) {
    return `กำลังส่งเข้า Zello · ${status.livekitSpeaker}`;
  }
  if (status.busy) {
    return status.speaker ? `ช่องไม่ว่าง · ${status.speaker} กำลังพูด` : "ช่องไม่ว่าง";
  }
  return status.channel ? `พร้อมเชื่อม Zello · ${status.channel}` : "พร้อมเชื่อม Zello";
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}
