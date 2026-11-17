export type RadioChannel = "main" | "backup" | "zello";

export function channelCopy(channel: RadioChannel): { title: string; detail: string } {
  if (channel === "backup") {
    return { title: "ห้องสื่อสารภายใน", detail: "มูลนิธิเซิ่งหมู่ธารน้ำใจ · เขตตากใบ(สำรอง)" };
  }
  if (channel === "zello") return { title: "Zello", detail: "สะพาน Zello · ช่องหลัก" };
  return { title: "ห้องสื่อสารภายใน", detail: "มูลนิธิเซิ่งหมู่ธารน้ำใจ · เขตตากใบ" };
}

export function zelloStatusText(
  status: { connected: boolean; busy: boolean; speaker: string | null },
  enabled: boolean,
): string {
  if (!enabled) return "ยังไม่ได้ตั้งค่า";
  if (!status.connected) return "กำลังเชื่อมต่อสะพาน Zello";
  if (status.busy) {
    return status.speaker ? `ช่องไม่ว่าง · ${status.speaker} กำลังพูด` : "ช่องไม่ว่าง";
  }
  return "พร้อมเชื่อม Zello";
}
