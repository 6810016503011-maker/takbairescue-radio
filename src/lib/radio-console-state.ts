export type RadioConnectionState = "connected" | "connecting" | "reconnecting" | "offline";

export function canTransmitOverRadio(state: RadioConnectionState, powered: boolean): boolean {
  return state === "connected" && powered;
}

export function radioConnectionLabel(state: RadioConnectionState): string {
  switch (state) {
    case "connected":
      return "เชื่อมต่อแล้ว";
    case "connecting":
      return "กำลังเชื่อมต่อ";
    case "reconnecting":
      return "กำลังลองเชื่อมต่อใหม่";
    case "offline":
      return "ยังไม่ได้เชื่อมต่อระบบวิทยุ";
  }
}
