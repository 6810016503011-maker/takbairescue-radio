import { getRequestPlatformContext } from "@/lib/radio-repository";

type RoomNamespace = {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> };
};

export type PowerRelayInput = {
  room: string;
  target: string;
  on: boolean;
  id: string;
  at: number;
};

/** Push a power command to phones that are on the Worker Durable Object backup room. */
export async function relayPowerToBackupRoom(input: PowerRelayInput): Promise<boolean> {
  const binding = radioRoomBinding(getRequestPlatformContext());
  if (!binding || !input.room) return false;
  try {
    const stub = binding.get(binding.idFromName(input.room));
    const response = await stub.fetch("https://radio-room/internal/power", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { delivered?: unknown };
    return typeof body.delivered === "number" && body.delivered > 0;
  } catch {
    return false;
  }
}

function radioRoomBinding(context: unknown): RoomNamespace | null {
  if (!context || typeof context !== "object") return null;
  const record = context as Record<string, unknown>;
  const nested = record["env"];
  const candidates = [record["RADIO_ROOM"], nested && typeof nested === "object" ? (nested as Record<string, unknown>)["RADIO_ROOM"] : null];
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
