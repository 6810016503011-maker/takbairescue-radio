import { useEffect, useRef, useState } from "react";
import { Camera, MapPin, Mic, Pin, Send, Trash2, X } from "lucide-react";
import { recordStandaloneVoiceNote } from "@/lib/ptt-voice-clip";

import { Button } from "@/components/ui/button";
import { compressChatPhoto } from "@/lib/chat-photo";
import { mapsUrl, type ChatMessage } from "@/lib/radio-chat";
import { insertMention, mentionQueryAtCursor, splitMentionParts } from "@/lib/chat-mentions";

type ChatPanelProps = {
  token: string;
  identity: string | null;
  admin: boolean;
  messages: ChatMessage[];
  pinnedId: string | null;
  live: boolean;
  error: string | null;
  members?: string[];
  aiMuted?: boolean;
  aiThinking?: boolean;
  aiRequestId?: string | null;
  onClose: () => void;
  onRefresh: () => Promise<void>;
};

export function ChatPanel({
  token,
  identity,
  admin,
  messages,
  pinnedId,
  live,
  error,
  members = [],
  aiMuted = false,
  aiThinking = false,
  aiRequestId = null,
  onClose,
  onRefresh,
}: ChatPanelProps) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const pinned = messages.find((item) => item.id === pinnedId) ?? null;
  const mentionQuery = mentionQueryAtCursor(text, inputRef.current?.selectionStart ?? text.length);
  const mentionChoices =
    mentionQuery == null
      ? []
      : ["AI", ...members.filter((name) => name !== identity)].filter((name) =>
          name.toLocaleLowerCase("th").includes(mentionQuery.toLocaleLowerCase("th")),
        );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setStatus(null);
    try {
      const response = await fetch("/api/radio-chat", {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ token, ...body }),
      });
      const payload = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || !payload.ok) {
        setStatus(chatError(payload.error));
        return false;
      }
      await onRefresh();
      return true;
    } catch {
      setStatus("ส่งไม่สำเร็จ กรุณาลองใหม่");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function sendText() {
    const value = text.trim();
    if (!value) return;
    const ok = await post({ action: "send", kind: "text", text: value });
    if (ok) setText("");
  }

  async function sendLocation() {
    if (!navigator.geolocation) {
      setStatus("อุปกรณ์นี้ไม่รองรับการระบุพิกัด");
      return;
    }
    setBusy(true);
    setStatus("กำลังอ่านพิกัด GPS…");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        void post({
          action: "send",
          kind: "location",
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
        }).then((ok) => {
          if (ok) setStatus(null);
        });
      },
      (geoError) => {
        setBusy(false);
        if (geoError.code === geoError.PERMISSION_DENIED) {
          setStatus("ไม่ได้รับอนุญาตให้ใช้ตำแหน่ง กรุณาเปิดสิทธิ์ตำแหน่งในการตั้งค่าเบราว์เซอร์");
        } else if (geoError.code === geoError.TIMEOUT) {
          setStatus("อ่านพิกัดไม่ทันเวลา กรุณาลองใหม่ในที่โล่ง");
        } else {
          setStatus("อ่านพิกัดไม่สำเร็จ กรุณาเปิด GPS แล้วลองใหม่");
        }
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 8_000 },
    );
  }

  async function sendPhoto(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setStatus("กำลังย่อรูปหน้างาน…");
    try {
      const dataUrl = await compressChatPhoto(file);
      const response = await fetch("/api/radio-chat-photo", {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ token, dataUrl }),
      });
      const payload = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || !payload.ok) {
        setStatus(payload.error === "invalid_photo" ? "รูปใหญ่เกินไป กรุณาถ่ายใหม่" : "ส่งรูปไม่สำเร็จ");
        return;
      }
      setStatus(null);
      await onRefresh();
    } catch {
      setStatus("ย่อหรือส่งรูปไม่สำเร็จ");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="chat-sheet" role="dialog" aria-modal="true" aria-label="แชทกลุ่มกู้ภัย">
      <div className="chat-sheet-card">
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div>
            <p className="text-xs font-semibold text-muted-foreground">มูลนิธิเซิ่งหมู่ธารน้ำใจ · เขตตากใบ</p>
            <h2 className="text-lg font-bold">แชทกลุ่ม</h2>
            <p className="text-xs text-muted-foreground">
              {live ? "เชื่อมต่อสด · วิทยุยังเปิดฟังอยู่" : "กำลังซิงค์ข้อความ · วิทยุยังเปิดฟังอยู่"}
            </p>
          </div>
          <div className="flex items-center gap-1">
            {admin ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={() => void post({ action: aiMuted ? "unmute-ai" : "mute-ai" })}
              >
                {aiMuted ? "เปิด @AI" : "ปิด @AI"}
              </Button>
            ) : null}
            <Button type="button" variant="ghost" size="icon" aria-label="ปิดแชท" onClick={onClose}>
              <X />
            </Button>
          </div>
        </header>
        {pinned ? (
          <div className="border-b border-border bg-primary/10 px-4 py-2 text-sm">
            <p className="text-xs font-semibold text-primary">ข้อความปักหมุด · {pinned.from}</p>
            <p className="mt-0.5 line-clamp-2">{messageSummary(pinned)}</p>
          </div>
        ) : null}
        <div className="chat-sheet-list">
          {messages.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              ยังไม่มีข้อความ ส่งพิกัดหรือรูปหน้างานให้ทีมได้ทันที
            </p>
          ) : (
            messages.map((item) => (
              <article
                key={item.id}
                className={`chat-bubble ${item.from === identity ? "chat-bubble-mine" : ""} ${item.ai || item.from === "TAKBAIRESCUE AI" ? "chat-bubble-ai" : ""}`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-xs font-semibold">{item.from}</p>
                  <time className="text-[11px] text-muted-foreground">{formatLocalTime(item.at)}</time>
                </div>
                {item.kind === "text" ? (
                  <p className="mt-1 whitespace-pre-wrap break-words">
                    {splitMentionParts(item.text ?? "").map((part, index) =>
                      part.mention ? (
                        <mark key={`${item.id}-${index}`} className="chat-mention">
                          {part.text}
                        </mark>
                      ) : (
                        <span key={`${item.id}-${index}`}>{part.text}</span>
                      ),
                    )}
                  </p>
                ) : null}
                {item.kind === "location" && item.lat != null && item.lng != null ? (
                  <a
                    className="chat-maps"
                    href={mapsUrl(item.lat, item.lng)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <MapPin className="size-4" aria-hidden="true" />
                    <span>
                      เปิดแผนที่ {item.lat.toFixed(5)}, {item.lng.toFixed(5)}
                      {item.note ? ` · ${item.note}` : ""}
                    </span>
                  </a>
                ) : null}
                {item.kind === "voice" ? <VoiceBubble message={item} token={token} /> : null}
                {item.kind === "photo" && item.photoId ? (
                  <button
                    type="button"
                    className="mt-2 block overflow-hidden rounded-xl"
                    onClick={() =>
                      setPreview(
                        `/api/radio-chat-photo?id=${encodeURIComponent(item.photoId!)}&token=${encodeURIComponent(token)}`,
                      )
                    }
                  >
                    <img
                      src={`/api/radio-chat-photo?id=${encodeURIComponent(item.photoId)}&token=${encodeURIComponent(token)}`}
                      alt={item.note || "รูปหน้างาน"}
                      className="max-h-48 w-full object-cover"
                    />
                  </button>
                ) : null}
                {admin ? (
                  <div className="mt-2 flex flex-wrap gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2 text-xs"
                      onClick={() => void post({ action: pinnedId === item.id ? "unpin" : "pin", id: item.id })}
                    >
                      <Pin className="size-3.5" />
                      {pinnedId === item.id ? "เลิกปักหมุด" : "ปักหมุด"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2 text-xs text-radio-red"
                      onClick={() => void post({ action: "delete", id: item.id })}
                    >
                      <Trash2 className="size-3.5" />
                      ลบ
                    </Button>
                  </div>
                ) : null}
              </article>
            ))
          )}
          <div ref={bottomRef} />
        </div>
        {admin ? (
          <div className="border-t border-border px-4 py-2">
            <Button
              type="button"
              variant="ghost"
              className="h-9 w-full text-radio-red"
              onClick={() => {
                if (window.confirm("ล้างประวัติแชททั้งหมด?")) void post({ action: "clear" });
              }}
            >
              ล้างแชท
            </Button>
          </div>
        ) : null}
        {status || error ? (
          <p className="px-4 pb-1 text-sm text-radio-red" role="status">
            {status ?? "โหลดแชทไม่สำเร็จ"}
          </p>
        ) : null}
        {aiThinking ? (
          <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-2 text-sm">
            <span>TAKBAIRESCUE AI กำลังตอบ…</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void post({ action: "stop-ai", requestId: aiRequestId })}
            >
              หยุด AI
            </Button>
          </div>
        ) : null}
        {mentionChoices.length > 0 ? (
          <div className="chat-mention-picker">
            {mentionChoices.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => {
                  const next = insertMention(text, name, inputRef.current?.selectionStart ?? text.length);
                  setText(next.text);
                }}
              >
                @{name}
              </button>
            ))}
          </div>
        ) : null}
        <form
          className="chat-sheet-input"
          onSubmit={(event) => {
            event.preventDefault();
            void sendText();
          }}
        >
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(event) => void sendPhoto(event.target.files?.[0])}
          />
          <Button
            type="button"
            variant="secondary"
            className="h-11 shrink-0 px-3"
            disabled={busy || !token}
            onClick={() => void sendLocation()}
          >
            <MapPin className="size-4" />
            ส่งพิกัด
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="h-11 shrink-0 px-3"
            disabled={busy || !token}
            onClick={() => fileRef.current?.click()}
          >
            <Camera className="size-4" />
            ส่งรูป
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="h-11 shrink-0 px-3"
            disabled={busy || !token}
            onClick={() => {
              setBusy(true);
              setStatus("กำลังอัดเสียง 4 วินาที…");
              void recordStandaloneVoiceNote(token, 4_000)
                .then(() => onRefresh())
                .finally(() => {
                  setBusy(false);
                  setStatus(null);
                });
            }}
          >
            <Mic className="size-4" />
            เสียง
          </Button>
          <input
            ref={inputRef}
            value={text}
            onChange={(event) => setText(event.target.value.slice(0, 1000))}
            placeholder="พิมพ์ข้อความ… ใช้ @ เพื่อเรียก AI หรือสมาชิก"
            className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-sm"
            maxLength={1000}
          />
          <Button type="submit" className="h-11 shrink-0 px-3" disabled={busy || !text.trim()}>
            <Send className="size-4" />
            ส่ง
          </Button>
        </form>
      </div>
      {preview ? (
        <button type="button" className="chat-preview" onClick={() => setPreview(null)} aria-label="ปิดรูป">
          <img src={preview} alt="รูปหน้างานขนาดเต็ม" />
        </button>
      ) : null}
    </div>
  );
}

function VoiceBubble({ message, token }: { message: ChatMessage; token: string }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const expired = Boolean(message.voiceExpired || (message.expiresAt != null && message.expiresAt <= Date.now()));
  const duration = message.durationSec ?? 0;
  const label = `${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, "0")}`;
  if (expired) {
    return <p className="mt-1 text-sm text-muted-foreground">ไฟล์เสียงหมดอายุ (เกิน 24 ชม.)</p>;
  }
  return (
    <div className="mt-2 flex items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => {
          const audio = audioRef.current;
          if (!audio) return;
          if (playing) {
            audio.pause();
            setPlaying(false);
            return;
          }
          void audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
        }}
      >
        {playing ? "หยุด" : "เล่น"}
      </Button>
      <div className="h-2 min-w-24 flex-1 overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-primary" style={{ width: `${Math.round(progress * 100)}%` }} />
      </div>
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold">24 ชม.</span>
      <audio
        ref={audioRef}
        src={`/api/chat/voice/${encodeURIComponent(message.voiceId ?? "")}?token=${encodeURIComponent(token)}`}
        preload="none"
        onTimeUpdate={(event) => {
          const audio = event.currentTarget;
          if (audio.duration) setProgress(audio.currentTime / audio.duration);
        }}
        onEnded={() => {
          setPlaying(false);
          setProgress(0);
        }}
      />
      {message.fromName ? <span className="sr-only">{message.fromName}</span> : null}
    </div>
  );
}

function formatLocalTime(at: number): string {
  try {
    return new Date(at).toLocaleString("th-TH", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" });
  } catch {
    return "";
  }
}

function messageSummary(message: ChatMessage): string {
  if (message.kind === "location") return message.note || "พิกัด GPS";
  if (message.kind === "photo") return message.note || "รูปหน้างาน";
  if (message.kind === "voice") return message.voiceExpired ? "ไฟล์เสียงหมดอายุ (เกิน 24 ชม.)" : "ข้อความเสียง";
  return message.text || "";
}

function chatError(error?: string): string {
  if (error === "too_long") return "ข้อความยาวเกิน 1,000 ตัวอักษร";
  if (error === "rate_limited") return "ส่งถี่เกินไป กรุณารอสักครู่";
  if (error === "unauthorized") return "กรุณาเข้าสู่ระบบวิทยุก่อนใช้แชท";
  return "ส่งไม่สำเร็จ กรุณาลองใหม่";
}
