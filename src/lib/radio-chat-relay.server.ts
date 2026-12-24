import { getRequestPlatformContext } from "@/lib/radio-repository";
import { CHAT_ROOM } from "@/lib/radio-chat";

type RoomNamespace = {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> };
};

export type ChatRelayEvent = {
  event: "message" | "delete" | "pin" | "unpin" | "clear";
  room?: string;
  message?: unknown;
  id?: string;
  pinnedId?: string | null;
};

/** Fan a chat event out to Durable Object chat sockets. Never touches radio audio. */
export async function relayChatEvent(input: ChatRelayEvent): Promise<boolean> {
  const binding = radioRoomBinding(getRequestPlatformContext());
  if (!binding) return false;
  const room = input.room || CHAT_ROOM;
  try {
    const stub = binding.get(binding.idFromName(room));
    const response = await stub.fetch("https://radio-room/internal/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...input, room }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function radioRoomBinding(context: unknown): RoomNamespace | null {
  if (!context || typeof context !== "object") return null;
  const record = context as Record<string, unknown>;
  const nested = record["env"];
  const candidates = [
    record["RADIO_ROOM"],
    nested && typeof nested === "object" ? (nested as Record<string, unknown>)["RADIO_ROOM"] : null,
  ];
  for (const candidate of candidates) {
    if (
      candidate &&
      typeof candidate === "object" &&
      typeof (candidate as RoomNamespace).idFromName === "function" &&
      typeof (candidate as RoomNamespace).get === "function"
    ) {
      return candidate as RoomNamespace;
    }
  }
  return null;
}
