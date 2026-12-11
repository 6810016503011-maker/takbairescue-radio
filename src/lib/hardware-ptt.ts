/**
 * Hardware PTT key mapping (Bluetooth / USB OTG HID keys and gamepad buttons).
 * This only maps a physical button to the existing PTT press/release; it never
 * touches audio itself.
 */

export const HARDWARE_PTT_KEY = "rescue-radio-hardware-ptt";

export type HardwarePttMapping =
  | { type: "key"; code: string; key: string; keyCode: number; label: string }
  | { type: "gamepad"; button: number; gamepadId: string; label: string };

type KeyLike = { code?: string; key?: string; keyCode?: number };

export function mappingFromKey(event: KeyLike): HardwarePttMapping | null {
  const code = event.code ?? "";
  const key = event.key ?? "";
  const keyCode = Number(event.keyCode ?? 0) || 0;
  if (!code && !key && !keyCode) return null;
  return { type: "key", code, key, keyCode, label: keyLabel(code, key, keyCode) };
}

export function mappingFromGamepad(button: number, gamepadId: string): HardwarePttMapping {
  const name = gamepadId.replace(/\s*\(.*\)\s*$/u, "").trim() || "อุปกรณ์ HID";
  return { type: "gamepad", button, gamepadId, label: `ปุ่ม ${button} · ${name}` };
}

/** Same physical key? Prefer `code`, then `key`, then legacy `keyCode` (some HID PTT buttons only send keyCode). */
export function keyMatches(mapping: HardwarePttMapping | null, event: KeyLike): boolean {
  if (!mapping || mapping.type !== "key") return false;
  if (mapping.code && event.code) return mapping.code === event.code;
  if (mapping.key && event.key && mapping.key !== "Unidentified") return mapping.key === event.key;
  return mapping.keyCode !== 0 && mapping.keyCode === (Number(event.keyCode ?? 0) || 0);
}

export function parseHardwarePtt(raw: string | null): HardwarePttMapping | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (value["type"] === "key") {
      const code = typeof value["code"] === "string" ? value["code"] : "";
      const key = typeof value["key"] === "string" ? value["key"] : "";
      const keyCode = typeof value["keyCode"] === "number" ? value["keyCode"] : 0;
      if (!code && !key && !keyCode) return null;
      return { type: "key", code, key, keyCode, label: keyLabel(code, key, keyCode) };
    }
    if (value["type"] === "gamepad" && typeof value["button"] === "number") {
      return mappingFromGamepad(
        value["button"],
        typeof value["gamepadId"] === "string" ? value["gamepadId"] : "",
      );
    }
  } catch {
    return null;
  }
  return null;
}

export function readHardwarePtt(): HardwarePttMapping | null {
  if (typeof localStorage === "undefined") return null;
  return parseHardwarePtt(localStorage.getItem(HARDWARE_PTT_KEY));
}

export function writeHardwarePtt(mapping: HardwarePttMapping | null): void {
  if (typeof localStorage === "undefined") return;
  if (mapping) localStorage.setItem(HARDWARE_PTT_KEY, JSON.stringify(mapping));
  else localStorage.removeItem(HARDWARE_PTT_KEY);
}

function keyLabel(code: string, key: string, keyCode: number): string {
  const readable = key && key !== "Unidentified" ? (key === " " ? "Space" : key) : "";
  const parts = [readable, code && code !== readable ? code : ""].filter(Boolean);
  if (parts.length === 0) return `keyCode ${keyCode}`;
  return keyCode ? `${parts.join(" · ")} (keyCode ${keyCode})` : parts.join(" · ");
}

/** Keys that must stay usable for typing/navigation and are never captured while learning. */
export function reservedLearningKey(event: KeyLike): boolean {
  return event.key === "Escape" || event.key === "Tab";
}
