import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/setup")({
  head: () => ({
    meta: [
      { title: "ตั้งค่าระบบวิทยุ" },
      { name: "description", content: "ใส่คีย์ LiveKit และรหัสเข้าเครื่องสำหรับวิทยุทีมกู้ภัย" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: SetupPage,
});

type SetupStatus = {
  configured: boolean;
  room: string;
  livekitHost: string;
  needsPin: boolean;
  fromEnv: boolean;
};

function setupError(error: unknown): string {
  switch (error) {
    case "invalid_request":
      return "ข้อมูลที่ส่งมาไม่ถูกต้อง";
    case "invalid_url":
      return "ที่อยู่ LiveKit ต้องขึ้นต้นด้วย wss:// หรือ ws://";
    case "invalid_key":
      return "API Key ใช้ตัวอักษรภาษาอังกฤษ ตัวเลข _ หรือ - เท่านั้น";
    case "invalid_secret":
      return "ใส่ API Secret ที่คัดลอกจาก LiveKit";
    case "invalid_code":
      return "รหัสเข้าเครื่องต้องมีอย่างน้อย 4 ตัว";
    case "invalid_priority":
      return "รหัสสิทธิ์พิเศษต้องมีอย่างน้อย 4 ตัว หรือเว้นว่าง";
    case "invalid_room":
      return "ชื่อห้องใช้ตัวอักษรภาษาอังกฤษ ตัวเลข _ หรือ - ได้";
    case "invalid_pin":
      return "รหัสผู้ดูแลต้องมีอย่างน้อย 10 ตัว";
    case "wrong_pin":
      return "รหัสผู้ดูแลไม่ถูกต้อง";
    case "env_locked":
      return "เครื่องเซิร์ฟเวอร์กำหนดค่าไว้แล้ว จึงแก้จากหน้านี้ไม่ได้";
    case "rate_limited":
      return "ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่";
    case "unavailable":
      return "บันทึกการตั้งค่าไม่ได้ เพราะที่เก็บข้อมูลบนเซิร์ฟเวอร์ใช้ไม่ได้ กรุณาติดต่อผู้ดูแล";
    default:
      return "บันทึกไม่สำเร็จ ลองอีกครั้ง";
  }
}

function SetupPage() {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [livekitUrl, setLivekitUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [room, setRoom] = useState("");
  const [priorityCode, setPriorityCode] = useState("");
  const [adminPin, setAdminPin] = useState("");
  const [currentPin, setCurrentPin] = useState("");

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/radio-setup", { headers: { accept: "application/json" } })
      .then(async (response) => {
        const body = (await response.json()) as SetupStatus;
        if (cancelled) return;
        if (!response.ok || typeof body.configured !== "boolean") {
          setFailed(true);
          return;
        }
        setStatus(body);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const response = await fetch("/api/radio-setup", {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({
          livekitUrl,
          apiKey,
          apiSecret,
          accessCode,
          room,
          priorityCode,
          adminPin,
          currentPin,
        }),
      });
      const body = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || body.ok !== true) {
        setError(setupError(body.error));
        return;
      }
      setSaved(true);
    } catch {
      setError("บันทึกไม่สำเร็จ ลองอีกครั้ง");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="mx-auto min-h-dvh w-full max-w-lg px-4 py-8">
      <img
        src="/logo-256.webp?v=2"
        srcSet="/logo-256.webp?v=2 1x, /logo-512.webp?v=2 2x"
        alt="ตรามูลนิธิเซิ่งหมู่ธารน้ำใจ"
        className="mb-4 size-20 rounded-2xl bg-white object-contain"
      />
      <p className="text-sm font-semibold text-primary">มูลนิธิเซิ่งหมู่ธารน้ำใจ</p>
      <h1 className="mt-1 text-2xl font-extrabold">ตั้งค่าระบบวิทยุ</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        ใส่ค่าจาก LiveKit Cloud รหัสเหล่านี้เก็บไว้บนเซิร์ฟเวอร์ และจะไม่ถูกส่งกลับมาแสดงบนหน้าจอ
      </p>
      {failed ? (
        <p className="mt-6 text-sm text-radio-red" role="alert">
          ตรวจการตั้งค่าไม่สำเร็จ ลองเปิดหน้านี้ใหม่
        </p>
      ) : null}
      {status === null && !failed ? (
        <p className="mt-6 text-sm text-muted-foreground">กำลังตรวจการตั้งค่า</p>
      ) : null}
      {status?.fromEnv ? (
        <section className="mt-6 rounded-2xl border border-border bg-card p-5">
          <p className="font-bold">เซิร์ฟเวอร์กำหนดค่าไว้แล้ว</p>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            หน้านี้แก้ทับค่าที่ตั้งไว้ในเครื่องเซิร์ฟเวอร์ไม่ได้
          </p>
          <Button asChild className="mt-4 h-12 w-full rounded-xl">
            <Link to="/">กลับไปหน้าวิทยุ</Link>
          </Button>
        </section>
      ) : null}
      {saved ? (
        <section className="mt-6 rounded-2xl border border-border bg-card p-5" role="status">
          <p className="font-bold">บันทึกแล้ว</p>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            รหัสลับอยู่บนเซิร์ฟเวอร์แล้ว แจกรหัสเข้าเครื่องให้ทีม
            แล้วให้แต่ละคนใช้ชื่อเรียกของตัวเอง
          </p>
          <Button asChild className="mt-4 h-12 w-full rounded-xl">
            <Link to="/">กลับไปหน้าวิทยุ</Link>
          </Button>
        </section>
      ) : null}
      {status && !status.fromEnv && !saved ? (
        <form className="mt-6 grid gap-4" onSubmit={(event) => void onSubmit(event)}>
          {status.configured ? (
            <p className="rounded-xl bg-secondary px-3 py-3 text-sm leading-relaxed">
              ตั้งค่าไว้แล้ว{status.livekitHost ? ` ที่ ${status.livekitHost}` : ""}
              {status.room ? ` ห้อง ${status.room}` : ""}. ต้องใส่รหัสผู้ดูแลเดิมก่อนจึงจะเปลี่ยนได้
            </p>
          ) : (
            <p className="rounded-xl bg-status-warning/10 px-3 py-3 text-sm leading-relaxed">
              ยังไม่ได้ตั้งค่า ทีมยังพูดคุยกันไม่ได้จนกว่าจะบันทึกหน้านี้
            </p>
          )}
          <Field
            id="setup-url"
            label="ที่อยู่ LiveKit"
            hint="ขึ้นต้นด้วย wss:// จากหน้า Keys ของ LiveKit"
            value={livekitUrl}
            onChange={setLivekitUrl}
            required
          />
          <Field
            id="setup-key"
            label="API Key"
            value={apiKey}
            onChange={setApiKey}
            required
            spellCheck={false}
          />
          <Field
            id="setup-secret"
            label="API Secret"
            hint="คัดลอกแล้ววาง ทั้งค่าจะไม่แสดงอีกหลังบันทึก"
            value={apiSecret}
            onChange={setApiSecret}
            type="password"
            autoComplete="new-password"
            required
          />
          <Field
            id="setup-code"
            label="รหัสเข้าเครื่องของทีม"
            hint="อย่างน้อย 4 ตัว แจกให้ทุกคนในทีม"
            value={accessCode}
            onChange={setAccessCode}
            type="password"
            autoComplete="new-password"
            required
          />
          <Field
            id="setup-room"
            label="ชื่อห้อง"
            hint="เว้นว่างได้ ระบบจะใช้ rescue-takbai"
            value={room}
            onChange={setRoom}
            spellCheck={false}
            placeholder="rescue-takbai"
          />
          <Field
            id="setup-priority"
            label="รหัสสิทธิ์พิเศษ"
            hint="เว้นว่างได้ แจกให้เฉพาะคนที่แทรกช่องขณะคนอื่นกำลังพูดได้"
            value={priorityCode}
            onChange={setPriorityCode}
            type="password"
            autoComplete="new-password"
          />
          {status.needsPin ? (
            <Field
              id="setup-current-pin"
              label="รหัสผู้ดูแลเดิม"
              value={currentPin}
              onChange={setCurrentPin}
              type="password"
              autoComplete="current-password"
              required
            />
          ) : null}
          <Field
            id="setup-pin"
            label={status.needsPin ? "รหัสผู้ดูแลใหม่" : "รหัสผู้ดูแล"}
            hint={
              status.needsPin
                ? "เว้นว่างได้ถ้ายังใช้รหัสเดิม อย่างน้อย 10 ตัวถ้าจะเปลี่ยน"
                : "อย่างน้อย 10 ตัว เก็บไว้คนเดียว ใช้ตอนจะแก้ค่าเหล่านี้"
            }
            value={adminPin}
            onChange={setAdminPin}
            type="password"
            autoComplete="new-password"
            required={!status.needsPin}
          />
          {error ? (
            <p className="text-sm leading-relaxed text-radio-red" role="alert">
              {error}
            </p>
          ) : null}
          <Button type="submit" className="h-12 rounded-xl text-base" disabled={pending}>
            {pending ? "กำลังบันทึก" : "บันทึกการตั้งค่า"}
          </Button>
        </form>
      ) : null}
      {saved ? null : (
        <p className="mt-6 text-center text-sm">
          <Link to="/" className="font-semibold text-primary">
            กลับไปหน้าวิทยุ
          </Link>
        </p>
      )}
    </main>
  );
}

function Field({
  id,
  label,
  hint,
  value,
  onChange,
  type = "text",
  autoComplete = "off",
  spellCheck,
  placeholder,
  required = false,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  autoComplete?: string;
  spellCheck?: boolean;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
        required={required}
        className="h-12"
        spellCheck={spellCheck}
        placeholder={placeholder}
      />
      {hint ? <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
