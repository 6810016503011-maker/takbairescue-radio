import { useState, type ReactNode } from "react";
import {
  Activity,
  AlertTriangle,
  AudioLines,
  Battery,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Headphones,
  LockKeyhole,
  MapPin,
  Menu,
  Mic,
  Moon,
  Radio,
  RadioTower,
  Settings2,
  ShieldCheck,
  Signal,
  SlidersHorizontal,
  Sun,
  Users,
  Volume2,
  Wifi,
  X,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLiveKitRadio } from "@/hooks/use-livekit-radio";
import { radioConnectionLabel, type RadioConnectionState } from "@/lib/radio-console-state";
import { createFileRoute } from "@tanstack/react-router";

type View = "radio" | "channels" | "activity" | "personnel" | "settings" | "admin";

const navigation: { id: View; label: string; icon: typeof Radio }[] = [
  { id: "radio", label: "วิทยุ", icon: Radio },
  { id: "channels", label: "ช่องสื่อสาร", icon: RadioTower },
  { id: "activity", label: "บันทึกการสื่อสาร", icon: Activity },
  { id: "personnel", label: "กำลังพล", icon: Users },
  { id: "settings", label: "ตั้งค่าวิทยุ", icon: Settings2 },
];

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "วิทยุสื่อสาร | มูลนิธิเซิ่งหมู่ธารน้ำใจ" },
      {
        name: "description",
        content: "หน้าควบคุมวิทยุสื่อสารและระบบประสานงานทีมอาสากู้ภัย",
      },
      { property: "og:title", content: "วิทยุสื่อสาร | มูลนิธิเซิ่งหมู่ธารน้ำใจ" },
      {
        property: "og:description",
        content: "หน้าควบคุมวิทยุสื่อสารและระบบประสานงานทีมอาสากู้ภัย",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: RadioConsole,
});

function RadioConsole() {
  const [view, setView] = useState<View>("radio");
  const [nightMode, setNightMode] = useState(false);
  const [showAlert, setShowAlert] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [volume, setVolume] = useState(72);
  const [noiseSuppression, setNoiseSuppression] = useState(true);
  const radio = useLiveKitRadio({ noiseSuppression, volume });
  const { connection, powered, canTransmit } = radio;
  function openLogin() {
    setShowLogin(true);
  }
  function togglePower() {
    if (powered) {
      void radio.powerOff();
      return;
    }
    setShowLogin(true);
  }
  const activeView =
    view === "admin"
      ? { label: "ศูนย์ผู้ดูแล", icon: ShieldCheck }
      : navigation.find((item) => item.id === view);
  const ActiveIcon = activeView?.icon ?? Radio;

  return (
    <div
      className={
        nightMode
          ? "radio-night min-h-dvh bg-background text-foreground"
          : "min-h-dvh bg-background text-foreground"
      }
    >
      <div className="mx-auto flex min-h-dvh w-full max-w-[1600px]">
        <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-border/80 bg-primary px-4 py-6 text-primary-foreground lg:flex">
          <BrandBlock />
          <nav aria-label="เมนูหลัก" className="mt-10 grid gap-2">
            {navigation.map((item) => (
              <NavButton
                key={item.id}
                item={item}
                active={view === item.id}
                onClick={() => setView(item.id)}
                desktop
              />
            ))}
          </nav>
          <div className="mt-auto border-t border-primary-foreground/15 pt-5">
            <div className="flex items-center gap-3">
              <div className="grid size-10 place-items-center rounded-full bg-primary-foreground/10">
                <ShieldCheck className="size-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">ระบบผู้ปฏิบัติงาน</p>
                <p className="mt-0.5 text-xs text-primary-foreground/70">
                  {radio.callsign ?? "ยังไม่ได้เข้าสู่ระบบ"}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              className="mt-4 w-full justify-start text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
              onClick={togglePower}
            >
              <LockKeyhole aria-hidden="true" />
              {powered ? "ปิดวิทยุ" : "เข้าสู่ระบบวิทยุ"}
            </Button>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <header className="sticky top-0 z-30 border-b border-border/80 bg-background/85 backdrop-blur-xl">
            <div className="mx-auto flex h-[4.5rem] max-w-[1120px] items-center justify-between gap-3 px-4 sm:px-6 xl:px-10">
              <div className="flex min-w-0 items-center gap-3">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="lg:hidden"
                  onClick={() => setMenuOpen(!menuOpen)}
                  aria-label={menuOpen ? "ปิดเมนู" : "เปิดเมนู"}
                >
                  {menuOpen ? <X /> : <Menu />}
                </Button>
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground lg:hidden">
                  <Radio className="size-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-muted-foreground sm:text-sm">
                    มูลนิธิเซิ่งหมู่ธารน้ำใจ · เขตตากใบ
                  </p>
                  <h1 className="truncate text-base font-bold sm:text-lg">
                    {activeView?.label ?? "วิทยุ"}
                  </h1>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1 sm:gap-2">
                <div className="hidden items-center gap-2 rounded-full border border-border bg-glass px-3 py-2 text-xs font-semibold text-muted-foreground sm:flex">
                  <span
                    className={`size-2 rounded-full ${connection === "connected" ? "bg-status-good" : "bg-status-warning"}`}
                    aria-hidden="true"
                  />
                  {radioConnectionLabel(connection)}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={nightMode ? "ใช้ธีมกลางวัน" : "ใช้ธีมกลางคืน"}
                  title={nightMode ? "ใช้ธีมกลางวัน" : "ใช้ธีมกลางคืน"}
                  onClick={() => setNightMode(!nightMode)}
                >
                  {nightMode ? <Sun /> : <Moon />}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="การแจ้งเตือน"
                  title="การแจ้งเตือน"
                  onClick={() => setShowAlert(true)}
                >
                  <Bell />
                </Button>
              </div>
            </div>
            {menuOpen ? (
              <nav
                aria-label="เมนูหลัก"
                className="grid gap-1 border-t border-border px-4 py-3 lg:hidden"
              >
                {navigation.map((item) => (
                  <NavButton
                    key={item.id}
                    item={item}
                    active={view === item.id}
                    onClick={() => {
                      setView(item.id);
                      setMenuOpen(false);
                    }}
                  />
                ))}
              </nav>
            ) : null}
          </header>

          <main className="mx-auto max-w-[1120px] px-4 pb-28 pt-6 sm:px-6 sm:pt-8 lg:pb-10 xl:px-10">
            {view === "radio" ? (
              <RadioHome
                canTransmit={canTransmit}
                connection={connection}
                powered={powered}
                transmitting={radio.transmitting}
                participantCount={radio.participantCount}
                activeSpeaker={radio.activeSpeaker}
                callsign={radio.callsign}
                statusMessage={radio.statusMessage}
                onPttHeld={radio.setPttHeld}
                onEmergency={() => setShowAlert(true)}
                onPower={togglePower}
                onLogin={openLogin}
                onChannels={() => setView("channels")}
              />
            ) : null}
            {view === "channels" ? <Channels connection={connection} onLogin={openLogin} /> : null}
            {view === "activity" ? <ActivityLog /> : null}
            {view === "personnel" ? <Personnel /> : null}
            {view === "settings" ? (
              <Settings
                volume={volume}
                onVolumeChange={setVolume}
                noiseSuppression={noiseSuppression}
                onNoiseChange={setNoiseSuppression}
                nightMode={nightMode}
                onNightChange={setNightMode}
                connection={connection}
                powered={powered}
                onLogin={togglePower}
                onAdmin={() => setView("admin")}
              />
            ) : null}
            {view === "admin" ? <Supervisor /> : null}
          </main>
        </div>
      </div>

      <nav
        aria-label="เมนูหลัก"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-glass-border bg-glass pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-18px_var(--color-foreground)] backdrop-blur-2xl lg:hidden"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5 px-2 py-2">
          {navigation.map((item) => (
            <NavButton
              key={item.id}
              item={item}
              active={view === item.id}
              onClick={() => {
                setView(item.id);
                setMenuOpen(false);
              }}
              compact
            />
          ))}
        </div>
      </nav>

      {showAlert ? (
        <NoticeDialog
          title="ช่องทางฉุกเฉินยังไม่พร้อม"
          description="ระบบรับแจ้งเหตุและส่งสัญญาณฉุกเฉินยังไม่ได้เชื่อมต่อ กรุณาใช้ช่องทางฉุกเฉินของหน่วยงานที่ใช้งานได้จริงในขณะนี้"
          icon={<AlertTriangle className="size-6 text-radio-red" aria-hidden="true" />}
          onClose={() => setShowAlert(false)}
        />
      ) : null}
      {showLogin ? (
        <LoginDialog
          pending={radio.pending}
          error={radio.loginError}
          onClose={() => setShowLogin(false)}
          onSubmit={async (callsign, accessCode) => {
            const opened = await radio.powerOn(callsign, accessCode);
            if (opened) setShowLogin(false);
          }}
        />
      ) : null}
    </div>
  );
}

function BrandBlock() {
  return (
    <div className="flex items-center gap-3 px-2">
      <div className="grid size-12 shrink-0 place-items-center rounded-2xl border border-primary-foreground/20 bg-primary-foreground/10">
        <RadioTower className="size-6 text-radio-gold" aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <p className="text-xs font-semibold text-primary-foreground/70">ช่องสื่อสารภายใน</p>
        <p className="mt-1 text-sm font-bold leading-snug">มูลนิธิเซิ่งหมู่ธารน้ำใจ</p>
      </div>
    </div>
  );
}

function NavButton({
  item,
  active,
  onClick,
  desktop = false,
  compact = false,
}: {
  item: (typeof navigation)[number];
  active: boolean;
  onClick: () => void;
  desktop?: boolean;
  compact?: boolean;
}) {
  const Icon = item.icon;
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={
        compact
          ? `h-14 min-w-0 flex-col gap-1 rounded-xl px-1 text-[10px] leading-tight ${active ? "bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground" : "text-muted-foreground"}`
          : desktop
            ? `h-12 justify-start rounded-xl px-3 ${active ? "bg-primary-foreground/12 text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground" : "text-primary-foreground/75 hover:bg-primary-foreground/10 hover:text-primary-foreground"}`
            : `h-12 justify-start rounded-xl px-3 ${active ? "bg-secondary text-primary" : "text-foreground"}`
      }
    >
      <Icon className={compact ? "size-5" : "size-[18px]"} aria-hidden="true" />
      <span className={compact ? "max-w-full truncate" : ""}>{item.label}</span>
    </Button>
  );
}

function GlassPanel({
  children,
  className = "",
  label,
}: {
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <section
      aria-label={label}
      className={`rounded-2xl border border-glass-border bg-glass shadow-[0_10px_30px_-24px_var(--color-foreground)] backdrop-blur-xl ${className}`}
    >
      {children}
    </section>
  );
}

function SectionHeading({ title, detail }: { title: string; detail?: string }) {
  return (
    <div>
      <h2 className="text-lg font-bold">{title}</h2>
      {detail ? (
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{detail}</p>
      ) : null}
    </div>
  );
}

function StatusLine({
  icon: Icon,
  title,
  detail,
  ok = false,
}: {
  icon: typeof Wifi;
  title: string;
  detail: string;
  ok?: boolean;
}) {
  return (
    <div className="flex min-h-[66px] items-center gap-3 border-b border-border/70 py-3 last:border-0">
      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
        <Icon className="size-[18px]" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{title}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">{detail}</p>
      </div>
      <span
        className={`size-2.5 shrink-0 rounded-full ${ok ? "bg-status-good" : "bg-status-warning"}`}
        aria-hidden="true"
      />
    </div>
  );
}

function RadioHome({
  canTransmit,
  connection,
  powered,
  transmitting,
  participantCount,
  activeSpeaker,
  callsign,
  statusMessage,
  onPttHeld,
  onEmergency,
  onPower,
  onLogin,
  onChannels,
}: {
  canTransmit: boolean;
  connection: RadioConnectionState;
  powered: boolean;
  transmitting: boolean;
  participantCount: number;
  activeSpeaker: string | null;
  callsign: string | null;
  statusMessage: string | null;
  onPttHeld: (held: boolean) => void;
  onEmergency: () => void;
  onPower: () => void;
  onLogin: () => void;
  onChannels: () => void;
}) {
  const linked = connection === "connected";
  const speaker = transmitting
    ? `กำลังส่ง · ${callsign ?? "เครื่องนี้"}`
    : activeSpeaker
      ? `กำลังพูด · ${activeSpeaker}`
      : linked
        ? "ไม่มีผู้พูด"
        : "ยังไม่มีข้อมูลผู้พูด";
  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm font-semibold text-primary">ศูนย์ควบคุมวิทยุ</p>
          <h2 className="mt-1 text-2xl font-extrabold sm:text-3xl">สแตนด์บายรับสัญญาณ</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            ตรวจสอบสถานะช่องสื่อสารและการเชื่อมต่อก่อนปฏิบัติงาน
          </p>
        </div>
        <div className="flex items-center gap-2 self-start rounded-full border border-status-warning/30 bg-status-warning/10 px-3 py-2 text-sm font-semibold text-foreground sm:self-auto">
          <span
            className={`size-2.5 rounded-full ${linked ? "bg-status-good" : "bg-status-warning"}`}
            aria-hidden="true"
          />
          {radioConnectionLabel(connection)}
        </div>
      </div>

      <GlassPanel
        className="overflow-hidden border-primary/15 bg-primary text-primary-foreground shadow-[0_20px_50px_-34px_var(--color-primary)]"
        label="แผงควบคุมวิทยุ"
      >
        <div className="grid lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="p-5 sm:p-7 lg:p-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-primary-foreground/70">
                  <RadioTower className="size-4" aria-hidden="true" />
                  ช่องสื่อสารหลัก
                </div>
                <h3 className="mt-2 text-2xl font-extrabold sm:text-3xl">
                  มูลนิธิเซิ่งหมู่ธารน้ำใจ
                </h3>
                <p className="mt-1 text-sm text-primary-foreground/70">
                  เขตตากใบ · ห้องสื่อสารภายใน
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
                onClick={onChannels}
                aria-label="ดูช่องสื่อสาร"
                title="ดูช่องสื่อสาร"
              >
                <ChevronDown />
              </Button>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-primary-foreground/15 py-4 text-sm">
              <div className="flex items-center gap-2">
                <span
                  className={`size-2.5 rounded-full ${linked ? "bg-status-good" : "bg-status-warning"}`}
                  aria-hidden="true"
                />
                <span className="font-semibold">
                  {linked ? "เชื่อมต่อเสียงแล้ว" : "ยังไม่มีการเชื่อมต่อเสียง"}
                </span>
              </div>
              <span className="text-primary-foreground/60">{speaker}</span>
            </div>

            <div className="mt-7 flex flex-col items-center">
              <Button
                type="button"
                variant={canTransmit ? "destructive" : "secondary"}
                disabled={!canTransmit}
                aria-pressed={canTransmit ? transmitting : undefined}
                aria-label={
                  canTransmit
                    ? transmitting
                      ? "กำลังส่งเสียง ปล่อยเพื่อหยุด"
                      : "กดค้างเพื่อพูด"
                    : "ปุ่มกดค้างเพื่อพูด ยังไม่พร้อมใช้งาน"
                }
                className={`size-44 touch-none select-none flex-col gap-2 rounded-full border-[6px] border-primary-foreground/20 text-lg font-extrabold disabled:opacity-100 sm:size-52 ${canTransmit ? "bg-radio-red text-radio-red-foreground shadow-[0_12px_30px_-12px_var(--color-radio-red)]" : "bg-primary-foreground/10 text-primary-foreground/65 shadow-none"} ${transmitting ? "ring-4 ring-radio-red-foreground/70" : ""}`}
                onPointerDown={(event) => {
                  if (!canTransmit) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  onPttHeld(true);
                }}
                onPointerUp={() => onPttHeld(false)}
                onPointerCancel={() => onPttHeld(false)}
                onKeyDown={(event) => {
                  if (!canTransmit || event.repeat) return;
                  if (event.key !== " " && event.key !== "Enter") return;
                  event.preventDefault();
                  onPttHeld(true);
                }}
                onKeyUp={(event) => {
                  if (event.key !== " " && event.key !== "Enter") return;
                  event.preventDefault();
                  onPttHeld(false);
                }}
                onBlur={() => onPttHeld(false)}
                onContextMenu={(event) => event.preventDefault()}
              >
                {canTransmit ? (
                  <Mic className="size-9" aria-hidden="true" />
                ) : (
                  <LockKeyhole className="size-8" aria-hidden="true" />
                )}
                <span>
                  {canTransmit
                    ? transmitting
                      ? "กำลังพูด"
                      : "กดค้างเพื่อพูด"
                    : "ยังไม่พร้อมใช้งาน"}
                </span>
              </Button>
              <p className="mt-4 flex items-center gap-2 text-center text-sm font-semibold text-primary-foreground/80">
                <LockKeyhole className="size-4" aria-hidden="true" />
                {canTransmit
                  ? "กดค้างไว้ขณะพูด แล้วปล่อยเมื่อพูดจบ"
                  : "ปุ่มส่งเสียงจะพร้อมเมื่อเชื่อมต่อระบบวิทยุ"}
              </p>
            </div>
          </div>

          <div className="border-t border-primary-foreground/15 bg-primary-foreground/[0.06] p-5 sm:p-7 lg:border-l lg:border-t-0">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-primary-foreground/70">สถานะเครื่อง</p>
                <p className="mt-1 text-lg font-bold">
                  {powered ? "เปิดใช้งานอยู่" : "ไม่ได้เปิดใช้งาน"}
                </p>
              </div>
              <div className="grid size-11 place-items-center rounded-xl bg-primary-foreground/10">
                <Radio className="size-5" aria-hidden="true" />
              </div>
            </div>
            <div className="mt-5 grid gap-3">
              <MiniStatus
                icon={Signal}
                title="สัญญาณวิทยุ"
                detail={linked ? "เชื่อมต่อแล้ว" : radioConnectionLabel(connection)}
              />
              <MiniStatus
                icon={Mic}
                title="ไมโครโฟน"
                detail={transmitting ? "กำลังส่ง" : "ปิดอยู่"}
              />
              <MiniStatus
                icon={Users}
                title="สมาชิกในช่อง"
                detail={linked ? `${participantCount} คน` : "ยังไม่มีข้อมูล"}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              className="mt-6 h-11 w-full rounded-xl"
              onClick={onPower}
            >
              <LockKeyhole aria-hidden="true" />
              {powered ? "ปิดวิทยุ" : "เข้าสู่ระบบวิทยุ"}
            </Button>
          </div>
        </div>
      </GlassPanel>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(300px,0.8fr)]">
        <GlassPanel className="p-5 sm:p-6" label="สถานะการเชื่อมต่อ">
          <div className="flex items-start justify-between gap-4">
            <SectionHeading
              title="สถานะการเชื่อมต่อ"
              detail="ตรวจสอบส่วนประกอบที่จำเป็นสำหรับการรับส่งเสียง"
            />
            <Wifi className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </div>
          <div className="mt-4">
            <StatusLine
              icon={Activity}
              title="ระบบวิทยุ"
              detail={radioConnectionLabel(connection)}
              ok={linked}
            />
            <StatusLine
              icon={Wifi}
              title="เครือข่ายอินเทอร์เน็ต"
              detail={
                linked ? "เชื่อมต่อกับเซิร์ฟเวอร์เสียงแล้ว" : "ไม่สามารถยืนยันสถานะจากชุดข้อมูลนี้"
              }
              ok={linked}
            />
            <StatusLine
              icon={Headphones}
              title="ระบบเสียง"
              detail={linked ? "พร้อมรับเสียงในช่อง" : "ยังไม่พร้อมเชื่อมต่อห้องสนทนา"}
              ok={linked}
            />
            {statusMessage ? (
              <p className="mt-3 text-sm leading-relaxed text-radio-red" role="status">
                {statusMessage}
              </p>
            ) : null}
          </div>
          <Button type="button" variant="outline" className="mt-4 rounded-xl" onClick={onLogin}>
            ตรวจสอบการตั้งค่าระบบ <ChevronRight aria-hidden="true" />
          </Button>
        </GlassPanel>

        <GlassPanel className="p-5 sm:p-6" label="ความช่วยเหลือฉุกเฉิน">
          <div className="flex items-start gap-3">
            <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-radio-red/10 text-radio-red">
              <AlertTriangle className="size-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-bold">สัญญาณฉุกเฉิน</h2>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                ปุ่มแจ้งเหตุยังไม่พร้อม ระบบยังไม่สามารถส่งการแจ้งเตือนไปยังศูนย์ได้
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="destructive"
            className="mt-5 h-12 w-full rounded-xl"
            onClick={onEmergency}
          >
            <Zap aria-hidden="true" />
            ตรวจสอบช่องทางฉุกเฉิน
          </Button>
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            หากมีเหตุเร่งด่วน ให้ใช้ช่องทางแจ้งเหตุที่หน่วยงานกำหนดไว้
          </p>
        </GlassPanel>
      </div>

      <GlassPanel className="p-5 sm:p-6" label="การสื่อสารล่าสุด">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SectionHeading
            title="การสื่อสารล่าสุด"
            detail="บันทึกกิจกรรมจะปรากฏเมื่อเชื่อมต่อระบบ"
          />
          <Activity className="size-5 text-muted-foreground" aria-hidden="true" />
        </div>
        <EmptyState
          icon={AudioLines}
          title="ยังไม่มีรายการสื่อสาร"
          description="ข้อมูลการรับส่งเสียงยังไม่พร้อมใช้งาน"
        />
      </GlassPanel>
    </div>
  );
}

function MiniStatus({
  icon: Icon,
  title,
  detail,
}: {
  icon: typeof Radio;
  title: string;
  detail: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-primary-foreground/10 bg-primary-foreground/[0.06] px-3 py-3">
      <Icon className="size-4 shrink-0 text-radio-gold" aria-hidden="true" />
      <span className="min-w-0 flex-1 text-sm text-primary-foreground/75">{title}</span>
      <span className="text-sm font-semibold">{detail}</span>
    </div>
  );
}

function Channels({
  connection,
  onLogin,
}: {
  connection: RadioConnectionState;
  onLogin: () => void;
}) {
  const linked = connection === "connected";
  return (
    <div className="space-y-6">
      <PageIntro title="ช่องสื่อสาร" subtitle="ดูความพร้อมของห้องและเลือกช่องที่ต้องการรับฟัง" />
      <GlassPanel className="p-5 sm:p-6" label="ช่องสื่อสารภายใน">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-4">
            <div className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
              <RadioTower className="size-6" aria-hidden="true" />
            </div>
            <div>
              <p className="text-xs font-semibold text-muted-foreground">ห้องสื่อสารภายใน</p>
              <h2 className="mt-1 text-lg font-bold">มูลนิธิเซิ่งหมู่ธารน้ำใจ · เขตตากใบ</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {linked
                  ? `เชื่อมต่อแล้ว · ${radioConnectionLabel(connection)}`
                  : "ไม่ทราบสถานะ · ยังไม่ได้เชื่อมต่อ"}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            className="rounded-xl"
            onClick={onLogin}
            disabled={linked}
          >
            <LockKeyhole aria-hidden="true" />{" "}
            {linked ? "อยู่ในช่องนี้แล้ว" : "เข้าสู่ระบบเพื่อเลือกช่อง"}
          </Button>
        </div>
      </GlassPanel>
      <GlassPanel className="p-5 sm:p-6" label="ช่องฉุกเฉิน">
        <div className="flex items-center gap-3">
          <AlertTriangle className="size-5 text-radio-red" aria-hidden="true" />
          <h2 className="font-bold">ช่องฉุกเฉิน</h2>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          ยังไม่มีการตั้งค่าช่องฉุกเฉินในข้อมูลที่ได้รับ
          จึงไม่แสดงช่องที่อาจทำให้เข้าใจผิดว่าใช้งานได้
        </p>
      </GlassPanel>
    </div>
  );
}

function ActivityLog() {
  return (
    <div className="space-y-6">
      <PageIntro
        title="บันทึกการสื่อสาร"
        subtitle="ติดตามเวลา ผู้ส่ง ช่องสื่อสาร และสถานะเหตุการณ์"
      />
      <GlassPanel className="p-5 sm:p-6" label="รายการบันทึกการสื่อสาร">
        <div className="flex items-center justify-between gap-3">
          <SectionHeading
            title="รายการล่าสุด"
            detail="ข้อมูลกิจกรรมจะปรากฏเมื่อบริการวิทยุพร้อมใช้งาน"
          />
          <SlidersHorizontal className="size-5 text-muted-foreground" aria-hidden="true" />
        </div>
        <EmptyState
          icon={Activity}
          title="ยังไม่มีบันทึก"
          description="ชุดระบบที่ได้รับไม่มีบริการบันทึกประวัติการสื่อสาร"
        />
      </GlassPanel>
    </div>
  );
}

function Personnel() {
  return (
    <div className="space-y-6">
      <PageIntro title="กำลังพล" subtitle="ตรวจสอบผู้ปฏิบัติงาน สถานะ และช่องที่กำลังใช้งาน" />
      <GlassPanel className="p-5 sm:p-6" label="รายชื่อกำลังพล">
        <div className="flex items-center justify-between gap-3">
          <SectionHeading
            title="สมาชิกในระบบ"
            detail="รายชื่อจะแสดงหลังระบบยืนยันตัวตนและเชื่อมต่อวิทยุ"
          />
          <Users className="size-5 text-muted-foreground" aria-hidden="true" />
        </div>
        <EmptyState
          icon={Users}
          title="ยังไม่มีข้อมูลกำลังพล"
          description="ไม่พบแหล่งข้อมูลรายชื่อหรือสถานะสมาชิกในชุดที่ได้รับ"
        />
      </GlassPanel>
      <GlassPanel className="p-5 sm:p-6" label="ตำแหน่งกำลังพล">
        <div className="flex items-start gap-3">
          <MapPin className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <h2 className="font-bold">ตำแหน่งสมาชิก</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              การแชร์พิกัดยังไม่พร้อมใช้งาน และไม่มีข้อมูลตำแหน่งสมาชิกให้แสดง
            </p>
          </div>
        </div>
      </GlassPanel>
    </div>
  );
}

function Settings({
  volume,
  onVolumeChange,
  noiseSuppression,
  onNoiseChange,
  nightMode,
  onNightChange,
  connection,
  powered,
  onLogin,
  onAdmin,
}: {
  volume: number;
  onVolumeChange: (value: number) => void;
  noiseSuppression: boolean;
  onNoiseChange: (value: boolean) => void;
  nightMode: boolean;
  onNightChange: (value: boolean) => void;
  connection: RadioConnectionState;
  powered: boolean;
  onLogin: () => void;
  onAdmin: () => void;
}) {
  const linked = connection === "connected";
  return (
    <div className="space-y-6">
      <PageIntro title="ตั้งค่าวิทยุ" subtitle="เสียง การเชื่อมต่อ และข้อมูลอุปกรณ์" />
      <GlassPanel className="p-5 sm:p-6" label="ตั้งค่าเสียง">
        <SectionHeading title="เสียง" detail="ตั้งค่าบนอุปกรณ์นี้" />
        <div className="mt-5 flex items-center gap-4">
          <Volume2 className="size-5 shrink-0 text-primary" aria-hidden="true" />
          <label htmlFor="radio-volume" className="sr-only">
            ระดับเสียง
          </label>
          <input
            id="radio-volume"
            aria-label="ระดับเสียง"
            type="range"
            min={0}
            max={100}
            value={volume}
            onChange={(event) => onVolumeChange(Number(event.target.value))}
            className="h-2 w-full cursor-pointer accent-primary"
          />
          <span className="w-12 text-right font-mono text-sm tabular-nums">{volume}%</span>
        </div>
        <p className="mt-4 rounded-xl bg-status-warning/10 px-3 py-2 text-sm leading-relaxed text-muted-foreground">
          ระดับเสียงมีผลกับเสียงที่รับจากช่อง การลดเสียงรบกวนใช้กับการกดพูดครั้งถัดไป
        </p>
        <SettingRow
          icon={AudioLines}
          title="ลดเสียงรบกวนไมโครโฟน"
          description="ใช้กับการส่งเสียงครั้งถัดไป เมื่อไมโครโฟนพร้อม"
          checked={noiseSuppression}
          onChange={onNoiseChange}
        />
      </GlassPanel>
      <GlassPanel className="p-5 sm:p-6" label="การเชื่อมต่อและอุปกรณ์">
        <SectionHeading title="การเชื่อมต่อและอุปกรณ์" />
        <div className="mt-3">
          <StatusLine
            icon={Wifi}
            title="เครือข่าย"
            detail={linked ? "เชื่อมต่อกับเซิร์ฟเวอร์เสียงแล้ว" : "ยังตรวจสอบสถานะไม่ได้"}
            ok={linked}
          />
          <StatusLine
            icon={Headphones}
            title="อุปกรณ์เสียง"
            detail={linked ? "พร้อมรับเสียงในช่อง" : "ยังไม่มีข้อมูลอุปกรณ์ที่เชื่อมต่อ"}
            ok={linked}
          />
          <StatusLine
            icon={Battery}
            title="สถานะระบบ"
            detail={radioConnectionLabel(connection)}
            ok={linked}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          className="mt-4 rounded-xl"
          onClick={onLogin}
          disabled={powered}
        >
          <CircleHelp aria-hidden="true" />{" "}
          {powered ? radioConnectionLabel(connection) : "ตรวจสอบการเชื่อมต่อ"}
        </Button>
      </GlassPanel>
      <GlassPanel className="p-5 sm:p-6" label="การแสดงผล">
        <SectionHeading title="การแสดงผล" detail="ปรับหน้าจอให้เหมาะกับสภาพแวดล้อม" />
        <SettingRow
          icon={nightMode ? Moon : Sun}
          title="โหมดปฏิบัติงานกลางคืน"
          description="ลดความสว่างและแสงรบกวนบนหน้าจอ"
          checked={nightMode}
          onChange={onNightChange}
        />
      </GlassPanel>
      <GlassPanel className="p-5 sm:p-6" label="บัญชีและสิทธิ์วิทยุ">
        <SectionHeading
          title="บัญชีและสิทธิ์วิทยุ"
          detail="ยืนยันผู้ปฏิบัติงานก่อนเปิดใช้งานวิทยุ"
        />
        <div className="mt-5 flex flex-wrap gap-3">
          <Button type="button" variant="default" className="h-11 rounded-xl" onClick={onLogin}>
            <LockKeyhole aria-hidden="true" /> {powered ? "ปิดวิทยุ" : "เข้าสู่ระบบวิทยุ"}
          </Button>
          <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={onAdmin}>
            <ShieldCheck aria-hidden="true" /> หน้าผู้ดูแล
          </Button>
        </div>
      </GlassPanel>
    </div>
  );
}

function Supervisor() {
  return (
    <div className="space-y-6">
      <PageIntro
        title="ศูนย์ผู้ดูแล"
        subtitle="ตรวจสอบผู้ปฏิบัติงาน ช่องสื่อสาร สิทธิ์ และสถานะระบบ"
      />
      <GlassPanel className="p-5 sm:p-6" label="สถานะสิทธิ์ผู้ดูแล">
        <div className="flex items-start gap-3">
          <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-status-warning/10 text-status-warning">
            <ShieldCheck className="size-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="font-bold">ยังไม่สามารถยืนยันสิทธิ์ผู้ดูแล</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              ระบบต้นทางมีบทบาทผู้ดูแลสำหรับจัดลำดับการพูดและดูตำแหน่งที่สมาชิกเลือกแชร์ไว้
              แต่บริการยืนยันตัวตนและข้อมูลผู้ดูแลยังไม่ได้รวมอยู่ในไฟล์ที่ได้รับ
            </p>
          </div>
        </div>
      </GlassPanel>
      <div className="grid gap-4 sm:grid-cols-2">
        {[
          { icon: Users, title: "สมาชิกและสิทธิ์", note: "ยังไม่มีข้อมูลรายชื่อหรือสิทธิ์สมาชิก" },
          {
            icon: RadioTower,
            title: "ช่องสื่อสารและคิวพูด",
            note: "ยังไม่ได้เชื่อมต่อบริการจัดการช่อง",
          },
          { icon: AlertTriangle, title: "เหตุฉุกเฉิน", note: "ไม่พบระบบรับแจ้งหรือส่งต่อเหตุ" },
          { icon: Activity, title: "บันทึกกิจกรรม", note: "ไม่พบประวัติจากระบบต้นทาง" },
        ].map(({ icon: Icon, title, note }) => (
          <GlassPanel key={title} className="p-5">
            <div className="flex items-center gap-3">
              <div className="grid size-10 place-items-center rounded-xl bg-secondary text-primary">
                <Icon className="size-[18px]" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-bold">{title}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{note}</p>
              </div>
            </div>
          </GlassPanel>
        ))}
      </div>
    </div>
  );
}

function SettingRow({
  icon: Icon,
  title,
  description,
  checked,
  onChange,
}: {
  icon: typeof AudioLines;
  title: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="mt-4 flex min-h-16 items-center gap-3 border-t border-border/70 pt-4">
      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
        <Icon className="size-[18px]" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{title}</p>
        <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">{description}</p>
      </div>
      <Button
        type="button"
        variant={checked ? "default" : "outline"}
        size="icon"
        className="size-11 shrink-0 rounded-xl"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        onClick={() => onChange(!checked)}
      >
        {checked ? <Check /> : <X />}
      </Button>
    </div>
  );
}

function PageIntro({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div>
      <p className="text-sm font-semibold text-primary">มูลนิธิเซิ่งหมู่ธารน้ำใจ · เขตตากใบ</p>
      <h2 className="mt-1 text-2xl font-extrabold sm:text-3xl">{title}</h2>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">{subtitle}</p>
    </div>
  );
}

function EmptyState({
  icon: Icon,
  title,
  description,
}: {
  icon: typeof Activity;
  title: string;
  description: string;
}) {
  return (
    <div className="mt-5 grid justify-items-center rounded-xl border border-dashed border-border bg-background/40 px-5 py-8 text-center">
      <div className="grid size-12 place-items-center rounded-full bg-secondary text-primary">
        <Icon className="size-5" aria-hidden="true" />
      </div>
      <h3 className="mt-3 font-bold">{title}</h3>
      <p className="mt-1 max-w-md text-sm leading-relaxed text-muted-foreground">{description}</p>
    </div>
  );
}

function LoginDialog({
  pending,
  error,
  onClose,
  onSubmit,
}: {
  pending: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (callsign: string, accessCode: string) => Promise<void>;
}) {
  const [callsign, setCallsign] = useState("");
  const [accessCode, setAccessCode] = useState("");

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="top-auto bottom-0 translate-y-0 rounded-t-2xl p-5 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2 sm:rounded-lg sm:p-6">
        <DialogHeader className="text-left">
          <DialogTitle className="text-lg font-bold">เข้าสู่ระบบวิทยุ</DialogTitle>
          <DialogDescription className="text-sm leading-relaxed">
            ใส่ชื่อเรียกและรหัสเข้าเครื่องที่ผู้ดูแลแจกไว้ ชื่อเรียกจะแสดงบนช่องเสียง
            และต้องไม่ซ้ำกับคนอื่น
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void onSubmit(callsign, accessCode);
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="radio-callsign">ชื่อเรียก</Label>
            <Input
              id="radio-callsign"
              name="callsign"
              autoComplete="nickname"
              value={callsign}
              disabled={pending}
              className="h-11"
              onChange={(event) => setCallsign(event.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="radio-access-code">รหัสเข้าเครื่อง</Label>
            <Input
              id="radio-access-code"
              name="accessCode"
              type="password"
              autoComplete="current-password"
              value={accessCode}
              disabled={pending}
              className="h-11"
              onChange={(event) => setAccessCode(event.target.value)}
            />
          </div>
          {error ? (
            <p className="text-sm leading-relaxed text-radio-red" role="alert">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="submit" className="h-11 w-full rounded-xl" disabled={pending}>
              {pending ? "กำลังเชื่อมต่อ" : "เปิดวิทยุ"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NoticeDialog({
  title,
  description,
  icon,
  onClose,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="top-auto bottom-0 translate-y-0 rounded-t-2xl p-5 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2 sm:rounded-lg sm:p-6">
        <DialogHeader className="flex-row items-start gap-3 space-y-0 text-left">
          <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-secondary">
            {icon}
          </div>
          <div className="min-w-0">
            <DialogTitle className="text-lg font-bold leading-snug">{title}</DialogTitle>
            <DialogDescription className="mt-2 text-sm leading-relaxed">
              {description}
            </DialogDescription>
          </div>
        </DialogHeader>
        <DialogFooter className="mt-5">
          <Button
            type="button"
            variant="default"
            className="h-11 w-full rounded-xl"
            onClick={onClose}
          >
            รับทราบ
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
