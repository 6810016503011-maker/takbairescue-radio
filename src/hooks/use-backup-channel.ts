import { useEffect, useRef, useState } from "react";

import { BackupChannel, type BackupStatus } from "@/lib/backup-channel";

export function useBackupChannel(input: {
  active: boolean;
  url: string | null;
  room: string | null;
  token: string;
  onEnded: (identity: string) => void;
}) {
  const [status, setStatus] = useState<BackupStatus>("idle");
  const [busy, setBusy] = useState<string | null>(null);
  const [transmitting, setTransmitting] = useState(false);
  const [levels, setLevels] = useState({ tx: 0, rx: 0 });
  const channelRef = useRef<BackupChannel | null>(null);
  const endedRef = useRef(input.onEnded);
  endedRef.current = input.onEnded;

  useEffect(() => {
    if (!input.active || !input.url || !input.room || !input.token) {
      channelRef.current?.disconnect();
      channelRef.current = null;
      setTransmitting(false);
      setBusy(null);
      setLevels({ tx: 0, rx: 0 });
      setStatus("idle");
      return;
    }
    const channel = new BackupChannel({
      url: input.url,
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
      onBusy: setBusy,
      onEnded: (identity) => endedRef.current(identity),
      onLevels: setLevels,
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
  }, [input.active, input.room, input.token, input.url]);

  return {
    status,
    busy,
    transmitting,
    levels,
    setHeld(held: boolean) {
      channelRef.current?.setHeld(held);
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
