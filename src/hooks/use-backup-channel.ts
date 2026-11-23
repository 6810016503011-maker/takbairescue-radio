import { useEffect, useRef, useState } from "react";

import { BackupChannel, type BackupRosterMember, type BackupStatus } from "@/lib/backup-channel";
import { handleIncomingDispatch } from "@/lib/dispatch-client";
import {
  endReplayClip,
  notifyLiveReceive,
  pushReplayPcm,
  startReplayClip,
} from "@/lib/replay-buffer";
import type { RadioMember, RadioMemberRole } from "@/hooks/use-livekit-radio";

export function useBackupChannel(input: {
  active: boolean;
  url: string | null;
  fallbackUrl?: string | null;
  room: string | null;
  token: string;
  onEnded: (identity: string) => void;
}) {
  const [status, setStatus] = useState<BackupStatus>("idle");
  const [busy, setBusy] = useState<string | null>(null);
  const [transmitting, setTransmitting] = useState(false);
  const [levels, setLevels] = useState({ tx: 0, rx: 0 });
  const [members, setMembers] = useState<RadioMember[]>([]);
  const channelRef = useRef<BackupChannel | null>(null);
  const endedRef = useRef(input.onEnded);
  endedRef.current = input.onEnded;
  const busyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!input.active || !input.url || !input.room || !input.token) {
      channelRef.current?.disconnect();
      channelRef.current = null;
      setTransmitting(false);
      setBusy(null);
      setLevels({ tx: 0, rx: 0 });
      setStatus("idle");
      setMembers([]);
      return;
    }
    const channel = new BackupChannel({
      url: input.url,
      ...(input.fallbackUrl ? { fallbackUrl: input.fallbackUrl } : {}),
      room: `${input.room}-backup`,
      getTicket: async () => {
        const response = await fetch("/api/backup-ticket", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: input.token }),
        });
        const body = (await response.json()) as { ok?: boolean; ticket?: string };
        if (!body.ok || !body.ticket) throw new Error("ticket");
        return body.ticket;
      },
      onStatus: (next) => {
        setStatus(next);
        setTransmitting(next === "transmitting");
      },
      onBusy: (holder) => {
        setBusy(holder);
        busyRef.current = holder;
        if (holder) {
          notifyLiveReceive(true);
          startReplayClip(holder, 8000);
        }
      },
      onEnded: (identity) => {
        endReplayClip();
        notifyLiveReceive(false);
        busyRef.current = null;
        endedRef.current(identity);
      },
      onLevels: setLevels,
      onDispatch: handleIncomingDispatch,
      onRxPcm: (samples, sampleRate) => pushReplayPcm(samples, sampleRate, busyRef.current || undefined),
      onRoster: (list: BackupRosterMember[]) => {
        setMembers(
          list
            .filter((row) => row && typeof row.identity === "string" && row.identity)
            .map((row) => ({
              identity: row.identity,
              status: row.status === "talking" ? "talking" as const : "online" as const,
              memberRole: (row.role === "admin" || row.role === "zello" ? row.role : "user") as RadioMemberRole,
            }))
            .sort((left, right) => left.identity.localeCompare(right.identity)),
        );
      },
    });
    channelRef.current = channel;
    channel.connect();
    const prime = () => channel.prime();
    document.addEventListener("pointerdown", prime, true);
    return () => {
      document.removeEventListener("pointerdown", prime, true);
      channel.disconnect();
      if (channelRef.current === channel) channelRef.current = null;
    };
  }, [input.active, input.fallbackUrl, input.room, input.token, input.url]);

  return {
    status,
    busy,
    transmitting,
    levels,
    members,
    setHeld(held: boolean) {
      channelRef.current?.setHeld(held);
    },
    sendControl(message: Record<string, unknown>) {
      channelRef.current?.sendControl(message);
    },
    prime() {
      channelRef.current?.prime();
    },
  };
}

export function backupStatusLabel(status: BackupStatus): string {
  switch (status) {
    case "connecting":
      return "กำลังเชื่อมต่อ";
    case "disconnected":
      return "หลุดการเชื่อมต่อ";
    case "receiving":
      return "กำลังรับเสียง";
    case "transmitting":
      return "กำลังส่งเสียง";
    case "connected":
      return "เชื่อมต่อแล้ว";
    default:
      return "ยังไม่ได้เชื่อมต่อ";
  }
}
