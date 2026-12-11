import {
  decodeDispatchBytes,
  type DispatchAnnouncement,
  type DispatchChannel,
  type DispatchPayload,
  type DispatchState,
  emptyDispatchState,
  encodeDispatchBytes,
  type LocPayload,
  parseDispatchPayload,
} from "@/lib/dispatch-protocol";
import type { GeoFix } from "@/lib/ptt-location";

export type DispatchLiveHandler = (payload: DispatchPayload) => void;

const liveListeners = new Set<DispatchLiveHandler>();

export function subscribeDispatchLive(handler: DispatchLiveHandler): () => void {
  liveListeners.add(handler);
  return () => {
    liveListeners.delete(handler);
  };
}

export function emitDispatchLive(payload: DispatchPayload): void {
  for (const handler of liveListeners) handler(payload);
}

export function handleIncomingDispatch(data: unknown): DispatchPayload | null {
  const payload =
    data instanceof ArrayBuffer || data instanceof Uint8Array
      ? decodeDispatchBytes(data)
      : parseDispatchPayload(data);
  if (payload) emitDispatchLive(payload);
  return payload;
}

export function postDispatchEvent(token: string, body: Record<string, unknown>): void {
  if (!token) return;
  void fetch("/api/radio-dispatch", {
    method: "POST",
    credentials: "include",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ token, ...body }),
  }).catch(() => undefined);
}

export async function fetchDispatchState(token: string): Promise<DispatchState | null> {
  if (!token) return null;
  try {
    const response = await fetch(`/api/radio-dispatch?token=${encodeURIComponent(token)}`, {
      credentials: "include",
      headers: { accept: "application/json" },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as DispatchState & { ok?: boolean };
    if (!body || body.ok === false) return null;
    return {
      positions: body.positions ?? {},
      history: Array.isArray(body.history) ? body.history : [],
      announcements: Array.isArray(body.announcements) ? body.announcements : [],
    };
  } catch {
    return emptyDispatchState();
  }
}

export async function postAnnouncement(
  token: string,
  input: { text: string; priority: boolean; lat?: number; lng?: number },
): Promise<DispatchAnnouncement | null> {
  const text = input.text.trim();
  if (!token || !text) return null;
  try {
    const response = await fetch("/api/radio-dispatch", {
      method: "POST",
      credentials: "include",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({
        token,
        event: "announce",
        text,
        priority: input.priority,
        lat: input.lat,
        lng: input.lng,
      }),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { ok?: boolean; announcement?: DispatchAnnouncement };
    return body.announcement ?? null;
  } catch {
    return null;
  }
}

export async function ackAnnouncement(token: string, announcementId: string): Promise<boolean> {
  if (!token || !announcementId) return false;
  try {
    const response = await fetch("/api/radio-dispatch", {
      method: "POST",
      credentials: "include",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ token, event: "ack", announcementId }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function locPayload(input: {
  identity: string;
  fix: GeoFix;
  channel?: DispatchChannel;
  transmissionId?: string;
  down?: boolean;
}): LocPayload {
  return {
    t: "loc",
    i: input.identity,
    lat: input.fix.lat,
    lng: input.fix.lng,
    down: input.down !== false,
    ...(input.channel ? { ch: input.channel } : {}),
    ...(input.transmissionId ? { id: input.transmissionId } : {}),
  };
}

export function encodeLoc(input: Parameters<typeof locPayload>[0]): Uint8Array {
  return encodeDispatchBytes(locPayload(input));
}
