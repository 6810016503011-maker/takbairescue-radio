import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type AdminAiMessage = { id: string; at: number; role: "user" | "assistant"; text: string; pendingId?: string };
type Incident = { id: string; at: number; component: string; symptom: string; action: string; result: string };
type Pending = { id: string; summary: string; action: string };

const CHIPS = ["เช็กสุขภาพระบบ", "ใครออนไลน์อยู่", "สรุปปัญหาวันนี้", "วิเคราะห์ Zello Bridge"];

export function AdminAiPanel({ token, pin }: { token: string; pin: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<AdminAiMessage[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [muted, setMuted] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function call(action: string, extra: Record<string, unknown> = {}) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/radio-ai", {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ action, token, pin, ...extra }),
      });
      const body = (await response.json()) as {
        ok?: boolean;
        error?: string;
        history?: AdminAiMessage[];
        incidents?: Incident[];
        pending?: Pending[];
        groupMuted?: boolean;
      };
      if (!response.ok || body.ok === false) {
        setError(body.error === "unauthorized" ? "ต้องเข้าเป็นผู้ดูแลก่อนใช้ TAKBAIRESCUE AI" : "ติดต่อผู้ช่วย AI ไม่สำเร็จ");
        return;
      }
      if (Array.isArray(body.history)) setHistory(body.history);
      if (Array.isArray(body.incidents)) setIncidents(body.incidents);
      if (Array.isArray(body.pending)) setPending(body.pending);
      if (typeof body.groupMuted === "boolean") setMuted(body.groupMuted);
    } catch {
      setError("ติดต่อผู้ช่วย AI ไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void call("status");
    // Load once when the admin screen opens; later actions refresh the snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">TAKBAIRESCUE AI</h2>
          <p className="text-sm text-muted-foreground">แชทส่วนตัวผู้ดูแล · ไม่ปนกับแชทกลุ่ม</p>
        </div>
        <Button type="button" variant={muted ? "default" : "outline"} disabled={busy} onClick={() => void call(muted ? "unmute-group" : "mute-group")}>
          {muted ? "เปิด @AI ในกลุ่ม" : "ปิด @AI ในกลุ่ม"}
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        {CHIPS.map((chip) => (
          <Button key={chip} type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void call("chat", { text: chip })}>
            {chip}
          </Button>
        ))}
      </div>
      {pending.map((item) => (
        <div key={item.id} className="rounded-xl border border-status-warning/40 bg-status-warning/10 p-3 text-sm">
          <p className="font-semibold">รออนุมัติ · {item.action}</p>
          <p className="mt-1 whitespace-pre-wrap">{item.summary}</p>
          <div className="mt-2 flex gap-2">
            <Button type="button" size="sm" disabled={busy} onClick={() => void call("approve", { id: item.id })}>
              อนุมัติ
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void call("cancel", { id: item.id })}>
              ยกเลิก
            </Button>
          </div>
        </div>
      ))}
      <div className="max-h-64 space-y-2 overflow-auto rounded-xl border border-border/70 p-3">
        {history.length === 0 ? <p className="text-sm text-muted-foreground">ยังไม่มีประวัติแชทผู้ดูแล</p> : null}
        {history.map((item) => (
          <article key={item.id} className={`rounded-xl px-3 py-2 text-sm ${item.role === "user" ? "bg-primary/10" : "bg-muted"}`}>
            <p className="text-xs font-semibold">{item.role === "user" ? "ผู้ดูแล" : "TAKBAIRESCUE AI"}</p>
            <p className="mt-1 whitespace-pre-wrap">{item.text}</p>
          </article>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const value = text.trim();
          if (!value) return;
          setText("");
          void call("chat", { text: value });
        }}
      >
        <Input value={text} onChange={(event) => setText(event.target.value)} placeholder="ถามผู้ช่วยผู้ดูแล…" />
        <Button type="submit" disabled={busy || !text.trim()}>
          ส่ง
        </Button>
      </form>
      <Button type="button" variant="ghost" className="h-9 px-0" onClick={() => setShowLog((value) => !value)}>
        {showLog ? "ซ่อนบันทึกเหตุการณ์" : "ดูบันทึกเหตุการณ์ 24 ชั่วโมง"}
      </Button>
      {showLog ? (
        <ol className="space-y-2 text-sm">
          {incidents.length === 0 ? <li className="text-muted-foreground">ยังไม่มีเหตุการณ์</li> : null}
          {incidents.map((item) => (
            <li key={item.id} className="rounded-xl border border-border/60 p-3">
              <p className="font-semibold">
                {item.component} · {new Date(item.at).toLocaleString("th-TH")}
              </p>
              <p className="mt-1">{item.symptom}</p>
              <p className="text-muted-foreground">
                {item.action} → {item.result}
              </p>
            </li>
          ))}
        </ol>
      ) : null}
      {error ? <p className="text-sm text-radio-red">{error}</p> : null}
    </section>
  );
}
