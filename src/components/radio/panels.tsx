import { useEffect, useState, type ReactNode } from "react";
import {
  Activity,
  AlertTriangle,
  AudioLines,
  Battery,
  Bell,
  Check,
  ChevronRight,
  CircleHelp,
  Headphones,
  LockKeyhole,
  Mic,
  Moon,
  Radio,
  RadioTower,
  ShieldCheck,
  Signal,
  SlidersHorizontal,
  Sun,
  Users,
  Volume2,
  Wifi,
  X,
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
import { DispatchCenter, type DispatchCenterProps } from "@/components/radio/dispatch-center";
import { ReadinessPanel } from "@/components/radio/readiness-panel";
import { ReplayDock } from "@/components/radio/replay-dock";
import { TalkerHero } from "@/components/radio/talker-hero";
import { displayCallsign, displayLabel } from "@/lib/dispatch-protocol";
import { getProfile, isZelloIdentity, profilePhotoUrl, useProfiles } from "@/lib/profile-store";
import type { RadioMember } from "@/hooks/use-livekit-radio";
import { litSegments, METER_SEGMENTS, segmentColor, type MeterColor } from "@/lib/audio-meter";
import type { HardwarePttMapping } from "@/lib/hardware-ptt";
import {
  TONE_FILE_ACCEPT,
  clearCustomTone,
  decodeToneFile,
  previewTone,
  storeCustomTone,
  toneFileError,
  type ToneKind,
  type ToneSettings,
} from "@/lib/ptt-tones";
import { radioConnectionLabel, type RadioConnectionState } from "@/lib/radio-console-state";
import {
  iosNeedsHomeScreen,
  isStandaloneDisplay,
  pushEnabled,
  setTalkPush,
  workerHttpUrl,
} from "@/lib/talk-push";
import { channelCopy, type RadioChannel } from "@/lib/radio-labels";
import type { VoxSensitivity, VoxSettings } from "@/lib/vox";

export type { RadioChannel };

export function GlassPanel({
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

export function PageIntro({ title, subtitle }: { title: string; subtitle: string }) {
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

export function LevelMeters({ levels }: { levels: { tx: number; rx: number } }) {
  return (
    <div className="mt-3 grid w-full max-w-72 gap-1.5" data-testid="level-meters">
      <Meter name="RX" label="ระดับเสียงรับ" level={levels.rx} />
      <Meter name="TX" label="ระดับเสียงส่ง" level={levels.tx} />
    </div>
  );
}

const SEGMENT_CLASS: Record<MeterColor, string> = {
  green: "bg-[#22c55e]",
  yellow: "bg-[#facc15]",
  orange: "bg-[#f97316]",
  red: "bg-[#ef4444]",
};

function Meter({ name, label, level }: { name: string; label: string; level: number }) {
  const value = Math.round(Math.min(1, Math.max(0, level)) * 100);
  const lit = litSegments(level);
  return (
    <div className="flex items-center gap-2">
      <span className="w-6 text-[11px] font-bold tracking-wide text-primary-foreground/80">
        {name}
      </span>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        data-meter={name.toLowerCase()}
        data-lit={lit}
        className="grid flex-1 grid-cols-10 gap-0.5"
      >
        {Array.from({ length: METER_SEGMENTS }, (_, index) => (
          <span
            key={index}
            className={`h-2.5 rounded-[2px] transition-opacity duration-75 ${SEGMENT_CLASS[segmentColor(index)]} ${index < lit ? "opacity-100" : "opacity-25"}`}
          />
        ))}
      </div>
    </div>
  );
}

export function RadioPanel({
  canTransmit,
  pttEnabled,
  busyMessage,
  connection,
  powered,
  transmitting,
  participantCount,
  activeSpeaker,
  callsign,
  token,
  members = [],
  statusMessage,
  onPttHeld,
  channel,
  backupEnabled,
  zelloEnabled,
  backupStatus,
  meterLevels,
  onChannel,
  onPower,
  onSignOut,
  iosNote,
  onChannels,
  voxEnabled,
  onToggleVox,
  transportLabel,
  linkUp,
}: {
  canTransmit: boolean;
  pttEnabled: boolean;
  busyMessage: string | null;
  connection: RadioConnectionState;
  powered: boolean;
  transmitting: boolean;
  participantCount: number;
  activeSpeaker: string | null;
  callsign: string | null;
  token: string;
  members?: { identity: string; memberRole?: string | null }[];
  statusMessage: string | null;
  onPttHeld: (held: boolean) => void;
  channel: RadioChannel;
  backupEnabled: boolean;
  zelloEnabled: boolean;
  backupStatus: string | null;
  meterLevels: { tx: number; rx: number };
  onChannel: (channel: RadioChannel) => void;
  onPower: () => void;
  onSignOut: () => void;
  iosNote: string | null;
  onChannels: () => void;
  voxEnabled: boolean;
  onToggleVox: () => void;
  transportLabel?: string | null;
  linkUp?: boolean;
}) {
  const linked = linkUp ?? connection === "connected";
  const ready = pttEnabled && canTransmit;
  const copy = channelCopy(channel);
  return (
    <div className="radio-hold radio-hold-surface space-y-4">
      <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-2 text-sm font-semibold">
        <span
          className={`size-2.5 rounded-full ${linked ? "bg-status-good" : "bg-status-warning"}`}
          aria-hidden="true"
        />
        {backupStatus ?? radioConnectionLabel(connection)}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ChannelPill active={channel === "main"} onClick={() => onChannel("main")}>
          ช่องหลัก
        </ChannelPill>
        <ChannelPill
          active={channel === "backup"}
          disabled={!backupEnabled}
          onClick={() => onChannel("backup")}
        >
          ช่องสื่อสารสำรอง
        </ChannelPill>
        <ChannelPill
          active={channel === "zello"}
          disabled={!zelloEnabled}
          onClick={() => onChannel("zello")}
        >
          Zello
        </ChannelPill>
        {backupEnabled ? null : (
          <p className="text-xs text-muted-foreground">ยังไม่ได้ตั้งค่าที่อยู่ช่องสื่อสารสำรอง</p>
        )}
      </div>
      {iosNote ? (
        <p
          className="rounded-xl border border-status-warning/40 bg-status-warning/15 px-3 py-2 text-sm"
          role="status"
        >
          {iosNote}
        </p>
      ) : null}
      <GlassPanel
        className="overflow-hidden border-primary/15 bg-primary text-primary-foreground shadow-[0_20px_50px_-34px_var(--color-primary)]"
        label="แผงควบคุมวิทยุ"
      >
        <div className="grid lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="p-5 sm:p-7">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-primary-foreground/70">
                  <RadioTower className="size-4" aria-hidden="true" />
                  {copy.title}
                </div>
                <h2 className="mt-2 text-xl font-extrabold leading-tight sm:text-2xl">
                  {copy.detail}
                </h2>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
                onClick={onChannels}
                aria-label="ดูช่องสื่อสาร"
              >
                <ChevronRight />
              </Button>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-primary-foreground/15 py-3 text-sm">
              {busyMessage ? (
                <span className="font-semibold">{busyMessage}</span>
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    <span
                      className={`size-2.5 rounded-full ${linked ? "bg-status-good" : "bg-status-warning"}`}
                      aria-hidden="true"
                    />
                    <span className="font-semibold">
                      {linked ? "เชื่อมต่อเสียงแล้ว" : "ยังไม่มีการเชื่อมต่อเสียง"}
                    </span>
                  </div>
                </>
              )}
            </div>
            <TalkerHero
              token={token}
              myIdentity={callsign}
              activeSpeaker={activeSpeaker}
              transmitting={transmitting}
              members={members}
            />
            <div className="mt-4 flex flex-col items-center">
              <Button
                type="button"
                variant="ghost"
                aria-pressed={voxEnabled}
                aria-label={voxEnabled ? "ปิดพูดอัตโนมัติ" : "เปิดพูดอัตโนมัติ"}
                className="mb-3 h-10 rounded-full px-3 text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
                onClick={onToggleVox}
              >
                <Mic aria-hidden="true" />
                {voxEnabled ? "ปิดพูดอัตโนมัติ" : "เปิดพูดอัตโนมัติ"}
              </Button>
              <Button
                type="button"
                variant={ready ? "destructive" : "secondary"}
                disabled={!ready}
                aria-pressed={ready ? transmitting : undefined}
                aria-label={
                  ready
                    ? transmitting
                      ? "กำลังส่งเสียง ปล่อยเพื่อหยุด"
                      : "กดค้างเพื่อพูด"
                    : "ปุ่มกดค้างเพื่อพูด ยังไม่พร้อมใช้งาน"
                }
                className={`radio-hold-press size-44 touch-none select-none flex-col gap-2 rounded-full border-[6px] border-primary-foreground/20 text-lg font-extrabold disabled:opacity-100 sm:size-52 ${ready ? "bg-radio-red text-radio-red-foreground shadow-[0_12px_30px_-12px_var(--color-radio-red)]" : "bg-primary-foreground/10 text-primary-foreground/65 shadow-none"} ${transmitting ? "ring-4 ring-radio-red-foreground/70" : ""}`}
                onPointerDown={(event) => {
                  if (!ready) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  onPttHeld(true);
                }}
                onPointerUp={() => onPttHeld(false)}
                onPointerCancel={() => onPttHeld(false)}
                onKeyDown={(event) => {
                  if (!ready || event.repeat) return;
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
                {ready ? (
                  <Mic className="size-9" aria-hidden="true" />
                ) : (
                  <LockKeyhole className="size-8" aria-hidden="true" />
                )}
                <span>
                  {ready ? (transmitting ? "กำลังพูด" : "กดค้างเพื่อพูด") : "ยังไม่พร้อม"}
                </span>
              </Button>
              <LevelMeters levels={meterLevels} />
              <ReplayDock />
              <Button
                type="button"
                variant="secondary"
                className="mt-4 h-12 w-full max-w-sm rounded-xl lg:hidden"
                onClick={onPower}
              >
                <LockKeyhole aria-hidden="true" />
                {powered ? "ปิดวิทยุ" : "เข้าสู่ระบบวิทยุ"}
              </Button>
              <p className="mt-3 flex items-center gap-2 text-center text-sm font-semibold text-primary-foreground/80 lg:mt-4">
                <LockKeyhole className="size-4" aria-hidden="true" />
                {ready
                  ? "กดค้างไว้ขณะพูด แล้วปล่อยเมื่อพูดจบ"
                  : "ปุ่มส่งเสียงจะพร้อมเมื่อเชื่อมต่อระบบวิทยุ"}
              </p>
              {statusMessage ? (
                <p className="mt-2 text-center text-sm text-radio-red">{statusMessage}</p>
              ) : null}
            </div>
          </div>
          <div className="hidden border-t border-primary-foreground/15 bg-primary-foreground/[0.06] p-5 sm:p-7 lg:block lg:border-l lg:border-t-0">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-primary-foreground/70">สถานะเครื่อง</p>
                <p className="mt-1 text-lg font-bold">
                  {powered ? (transportLabel ? `เปิดใช้งานอยู่ · ${transportLabel}` : "เปิดใช้งานอยู่") : "ไม่ได้เปิดใช้งาน"}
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
                detail={linked ? (transportLabel ? `เชื่อมต่อแล้ว · ${transportLabel}` : "เชื่อมต่อแล้ว") : radioConnectionLabel(connection)}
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
            {powered ? (
              <Button
                type="button"
                variant="ghost"
                className="mt-2 h-11 w-full rounded-xl text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
                onClick={onSignOut}
              >
                ออกจากระบบ
              </Button>
            ) : null}
          </div>
        </div>
      </GlassPanel>
    </div>
  );
}

function ChannelPill({
  active,
  disabled,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      className={`rounded-full px-3 py-1 text-sm font-semibold disabled:opacity-50 ${active ? "bg-primary text-primary-foreground" : "bg-card text-foreground"}`}
      onClick={onClick}
    >
      {children}
    </button>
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

export function ChannelsPanel({
  connection,
  channel,
  backupEnabled,
  backupStatus,
  zelloEnabled,
  zelloStatus,
  onSelect,
}: {
  connection: RadioConnectionState;
  channel: RadioChannel;
  backupEnabled: boolean;
  backupStatus: string;
  zelloEnabled: boolean;
  zelloStatus: string;
  onSelect: (channel: RadioChannel) => void;
}) {
  const options: { id: RadioChannel; status: string; enabled: boolean }[] = [
    {
      id: "main",
      status: connection === "connected" ? radioConnectionLabel(connection) : "ยังไม่ได้เชื่อมต่อ",
      enabled: true,
    },
    {
      id: "backup",
      status: backupEnabled ? backupStatus : "ยังไม่ได้ตั้งค่า",
      enabled: backupEnabled,
    },
    { id: "zello", status: zelloStatus, enabled: zelloEnabled },
  ];
  return (
    <div className="space-y-6">
      <PageIntro title="ช่องสื่อสาร" subtitle="เลือกห้อง แล้วกลับไปพูดที่หน้าวิทยุ" />
      <div className="grid gap-3">
        {options.map((option) => {
          const copy = channelCopy(option.id);
          const active = channel === option.id;
          return (
            <button
              key={option.id}
              type="button"
              disabled={!option.enabled}
              aria-pressed={active}
              onClick={() => onSelect(option.id)}
              className={`rounded-2xl border p-4 text-left disabled:opacity-60 ${active ? "border-primary bg-primary/10" : "border-border bg-card"}`}
            >
              <div className="flex items-start gap-3">
                <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
                  <RadioTower className="size-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-muted-foreground">{copy.title}</p>
                    {active ? (
                      <span className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
                        กำลังใช้
                      </span>
                    ) : null}
                  </div>
                  <h2 className="mt-1 text-base font-bold leading-snug">{copy.detail}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{option.status}</p>
                </div>
              </div>
            </button>
          );
        })}
      </div>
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

export function ActivityPanel(props: { dispatch?: DispatchCenterProps }) {
  if (props.dispatch) {
    return (
      <div className="space-y-6">
        <PageIntro
          title="ศูนย์สั่งการ"
          subtitle="แผนที่และประวัติการสื่อสารแบบเรียลไทม์สำหรับผู้ดูแล"
        />
        <DispatchCenter {...props.dispatch} />
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <PageIntro
        title="บันทึกการสื่อสาร"
        subtitle="ติดตามเวลา ผู้ส่ง ช่องสื่อสาร และสถานะเหตุการณ์"
      />
      <GlassPanel className="p-5 sm:p-6" label="รายการบันทึกการสื่อสาร">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">รายการล่าสุด</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              ข้อมูลกิจกรรมจะปรากฏเมื่อบริการวิทยุพร้อมใช้งาน
            </p>
          </div>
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

export function PersonnelPanel({
  members,
  canKick,
  onKick,
  token = "",
}: {
  members: RadioMember[];
  canKick: boolean;
  onKick: (identity: string) => Promise<void>;
  token?: string;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <PageIntro title="สมาชิกในช่อง" subtitle="คนที่อยู่ในช่องตอนนี้" />
      <GlassPanel className="p-4 sm:p-5" label="สมาชิกในช่อง">
        {members.length === 0 ? (
          <p className="text-sm text-muted-foreground">ยังไม่มีคนในห้อง</p>
        ) : (
          <ul className="grid gap-2" data-member-list="">
            {members.map((member) => (
              <li key={member.identity}>
                {canKick ? (
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 rounded-xl border border-border px-3 py-3 text-left"
                    onClick={() => {
                      setError(null);
                      setSelected(member.identity);
                    }}
                  >
                    <MemberRow member={member} token={token} />
                  </button>
                ) : (
                  <div className="flex w-full items-center gap-3 rounded-xl border border-border px-3 py-3">
                    <MemberRow member={member} token={token} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </GlassPanel>
      {selected ? (
        <Dialog open onOpenChange={(open) => !open && !pending && setSelected(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>นำ {selected} ออกจากช่อง?</DialogTitle>
              <DialogDescription>
                คนนี้จะหลุดจากห้องทันที และต้องใส่รหัสใหม่เพื่อเข้าอีกครั้ง
                การระงับชื่อเรียกเป็นคำสั่งแยกต่างหาก
              </DialogDescription>
            </DialogHeader>
            {error ? (
              <p className="text-sm text-radio-red" role="alert">
                {error}
              </p>
            ) : null}
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setSelected(null)}
              >
                ยกเลิก
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={pending}
                onClick={() => {
                  setPending(true);
                  void onKick(selected)
                    .then(() => setSelected(null))
                    .catch(() => setError("นำออกไม่สำเร็จ"))
                    .finally(() => setPending(false));
                }}
              >
                นำออกจากช่อง
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

function MemberRow({ member, token = "" }: { member: RadioMember; token?: string }) {
  const { profiles } = useProfiles(token);
  const profile = getProfile(member.identity) ?? profiles[member.identity];
  const zello = isZelloIdentity(member.identity, member.memberRole);
  const title = zello ? member.identity.replace(/^zello:/i, "") : displayLabel(profile, member.identity);
  const label =
    member.status === "talking"
      ? "กำลังพูด"
      : member.status === "reconnecting"
        ? "กำลังเชื่อมต่อใหม่"
        : "ออนไลน์";
  const role =
    member.memberRole === "admin"
      ? "แอดมิน"
      : member.memberRole === "zello" || zello
        ? "Zello (ระบบเชื่อมต่อ)"
        : "ผู้ใช้ทั่วไป";
  const photo = profile && profile.photoVersion > 0 && token ? profilePhotoUrl(member.identity, profile.photoVersion, token) : "";
  return (
    <>
      {photo ? <img className="member-avatar" src={photo} alt="" /> : <div className="member-avatar">{zello ? "Z" : displayCallsign(profile, member.identity).slice(0, 2)}</div>}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{title}</span>
        <span
          className={`mt-0.5 block text-xs ${member.memberRole === "admin" ? "font-semibold text-primary" : "text-muted-foreground"}`}
          data-member-role={member.memberRole ?? "user"}
        >
          {role}
        </span>
      </span>
      <span className="text-sm text-muted-foreground">{label}</span>
    </>
  );
}

export function SettingsPanel(props: {
  volume: number;
  onVolumeChange: (value: number) => void;
  noiseSuppression: boolean;
  onNoiseChange: (value: boolean) => void;
  nightMode: boolean;
  onNightChange: (value: boolean) => void;
  connection: RadioConnectionState;
  powered: boolean;
  onLogin: () => void;
  isAdmin: boolean;
  onAdmin: () => void;
  startTone: ToneSettings;
  endTone: ToneSettings;
  onToneChange: (kind: ToneKind, settings: ToneSettings) => void;
  vox: VoxSettings;
  onVoxChange: (settings: VoxSettings) => void;
  workerUrl: string | null;
  liveKitToken: string;
  hardwarePtt: HardwarePttControls;
}) {
  const linked = props.connection === "connected";
  return (
    <div className="space-y-6">
      <PageIntro title="ตั้งค่าวิทยุ" subtitle="เสียง การเชื่อมต่อ และข้อมูลอุปกรณ์" />
      <GlassPanel className="p-5 sm:p-6" label="ตรวจความพร้อม">
        <ReadinessPanel />
      </GlassPanel>
      <GlassPanel className="p-5 sm:p-6" label="ตั้งค่าเสียง">
        <h2 className="text-lg font-bold">เสียง</h2>
        <p className="mt-1 text-sm text-muted-foreground">ตั้งค่าบนอุปกรณ์นี้</p>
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
            value={props.volume}
            onChange={(event) => props.onVolumeChange(Number(event.target.value))}
            className="h-2 w-full cursor-pointer accent-primary"
          />
          <span className="w-12 text-right font-mono text-sm tabular-nums">{props.volume}%</span>
        </div>
        <p className="mt-4 rounded-xl bg-status-warning/10 px-3 py-2 text-sm leading-relaxed text-muted-foreground">
          ระดับเสียงมีผลกับเสียงที่รับจากช่อง การลดเสียงรบกวนใช้กับการกดพูดครั้งถัดไป
        </p>
        <SettingRow
          icon={AudioLines}
          title="ลดเสียงรบกวนไมโครโฟน"
          description="ใช้กับการส่งเสียงครั้งถัดไป เมื่อไมโครโฟนพร้อม"
          checked={props.noiseSuppression}
          onChange={props.onNoiseChange}
        />
      </GlassPanel>
      <HardwarePttPanel controls={props.hardwarePtt} />
      <VoxSettingsPanel settings={props.vox} onChange={props.onVoxChange} />
      <TonePanel
        kind="start"
        settings={props.startTone}
        onChange={(next) => props.onToneChange("start", next)}
      />
      <TonePanel
        kind="end"
        settings={props.endTone}
        onChange={(next) => props.onToneChange("end", next)}
      />
      <PushPanel workerUrl={props.workerUrl} liveKitToken={props.liveKitToken} />
      <GlassPanel className="p-5 sm:p-6" label="การเชื่อมต่อและอุปกรณ์">
        <h2 className="text-lg font-bold">การเชื่อมต่อและอุปกรณ์</h2>
        <div className="mt-3 text-sm text-muted-foreground">
          <p className="flex items-center gap-2 py-2">
            <Wifi className="size-4 text-primary" aria-hidden="true" />
            เครือข่าย · {linked ? "เชื่อมต่อกับเซิร์ฟเวอร์เสียงแล้ว" : "ยังตรวจสอบสถานะไม่ได้"}
          </p>
          <p className="flex items-center gap-2 py-2">
            <Headphones className="size-4 text-primary" aria-hidden="true" />
            อุปกรณ์เสียง · {linked ? "พร้อมรับเสียงในช่อง" : "ยังไม่มีข้อมูลอุปกรณ์ที่เชื่อมต่อ"}
          </p>
          <p className="flex items-center gap-2 py-2">
            <Battery className="size-4 text-primary" aria-hidden="true" />
            สถานะระบบ · {radioConnectionLabel(props.connection)}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          className="mt-4 rounded-xl"
          onClick={props.onLogin}
          disabled={props.powered}
        >
          <CircleHelp aria-hidden="true" />
          {props.powered ? radioConnectionLabel(props.connection) : "ตรวจสอบการเชื่อมต่อ"}
        </Button>
      </GlassPanel>
      <GlassPanel className="p-5 sm:p-6" label="การแสดงผล">
        <h2 className="text-lg font-bold">การแสดงผล</h2>
        <p className="mt-1 text-sm text-muted-foreground">ปรับหน้าจอให้เหมาะกับสภาพแวดล้อม</p>
        <SettingRow
          icon={props.nightMode ? Moon : Sun}
          title="โหมดปฏิบัติงานกลางคืน"
          description="ลดความสว่างและแสงรบกวนบนหน้าจอ"
          checked={props.nightMode}
          onChange={props.onNightChange}
        />
      </GlassPanel>
      <GlassPanel className="p-5 sm:p-6" label="บัญชีและสิทธิ์วิทยุ">
        <h2 className="text-lg font-bold">บัญชีและสิทธิ์วิทยุ</h2>
        <p className="mt-1 text-sm text-muted-foreground">ยืนยันผู้ปฏิบัติงานก่อนเปิดใช้งานวิทยุ</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button type="button" className="h-11 rounded-xl" onClick={props.onLogin}>
            <LockKeyhole aria-hidden="true" /> {props.powered ? "ปิดวิทยุ" : "เข้าสู่ระบบวิทยุ"}
          </Button>
          {props.isAdmin ? (
            <Button
              type="button"
              variant="outline"
              className="h-11 rounded-xl"
              onClick={props.onAdmin}
            >
              <ShieldCheck aria-hidden="true" /> หน้าผู้ดูแล
            </Button>
          ) : null}
          <Button asChild variant="outline" className="h-11 rounded-xl">
            <a href="/setup">ตั้งค่าระบบวิทยุ</a>
          </Button>
        </div>
      </GlassPanel>
    </div>
  );
}

export type HardwarePttControls = {
  mapping: HardwarePttMapping | null;
  learning: boolean;
  pressed: boolean;
  startLearning: () => void;
  cancelLearning: () => void;
  clear: () => void;
};

function HardwarePttPanel({ controls }: { controls: HardwarePttControls }) {
  return (
    <GlassPanel className="p-5 sm:p-6" label="PTT ขั้นสูง">
      <h2 className="text-lg font-bold">PTT ขั้นสูง</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
        กำหนดปุ่มกดพูดจากอุปกรณ์ภายนอก เช่น ปุ่ม PTT บลูทูธ (Bluetooth HID), คีย์บอร์ดหรือปุ่ม USB
        OTG หรือปุ่มบนเครื่องที่เบราว์เซอร์รับได้ กดปุ่มค้าง = ส่งเสียง ปล่อยปุ่ม = หยุดส่ง
        ใช้ระบบส่งเสียงเดียวกับปุ่มบนหน้าจอ
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 rounded-xl border border-border px-3 py-2">
          <p className="text-xs text-muted-foreground">ปุ่ม PTT ปัจจุบัน</p>
          <p className="mt-0.5 truncate font-semibold" data-testid="hardware-ptt-mapping">
            {controls.mapping ? controls.mapping.label : "ยังไม่ได้กำหนด"}
          </p>
        </div>
        <div
          className="flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm"
          role="status"
          aria-live="polite"
        >
          <span
            className={`size-3 rounded-full ${controls.pressed ? "bg-radio-red shadow-[0_0_10px_var(--color-radio-red)]" : "bg-muted-foreground/30"}`}
            aria-hidden="true"
          />
          <span data-testid="hardware-ptt-state">{controls.pressed ? "กำลังกด" : "ปล่อยอยู่"}</span>
        </div>
      </div>
      {controls.learning ? (
        <p
          className="mt-3 rounded-xl border border-status-warning/40 bg-status-warning/15 px-3 py-2 text-sm"
          role="status"
          data-testid="hardware-ptt-learning"
        >
          กำลังรอรับปุ่ม… กดปุ่มบนอุปกรณ์ที่ต้องการใช้เป็น PTT 1 ครั้ง (กด Esc เพื่อยกเลิก)
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-3">
        {controls.learning ? (
          <Button
            type="button"
            variant="outline"
            className="h-11 rounded-xl"
            onClick={controls.cancelLearning}
          >
            ยกเลิก
          </Button>
        ) : (
          <Button type="button" className="h-11 rounded-xl" onClick={controls.startLearning}>
            <Mic aria-hidden="true" /> กำหนดปุ่ม PTT
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          className="h-11 rounded-xl"
          disabled={!controls.mapping || controls.learning}
          onClick={controls.clear}
        >
          ล้างปุ่มที่กำหนด
        </Button>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        ถ้าอุปกรณ์หลุดหรือสลับออกจากหน้านี้ขณะกด ระบบจะหยุดส่งเสียงทันที บนเว็บ
        ปุ่มทำงานเมื่อเปิดหน้านี้อยู่บนจอเท่านั้น
        ปุ่มปรับเสียงและปุ่มเพลงของหูฟังบางรุ่นเบราว์เซอร์จะไม่ส่งต่อมาให้
      </p>
    </GlassPanel>
  );
}

function VoxSettingsPanel({
  settings,
  onChange,
}: {
  settings: VoxSettings;
  onChange: (settings: VoxSettings) => void;
}) {
  return (
    <GlassPanel className="p-5 sm:p-6" label="พูดอัตโนมัติ">
      <h2 className="text-lg font-bold">พูดอัตโนมัติ (VOX)</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
        ค่าเริ่มต้นปิด เมื่อเปิด ไมโครโฟนจะค้างเพื่อจับเสียง แล้วส่งเฉพาะตอนพูด
      </p>
      <SettingRow
        icon={Mic}
        title="พูดอัตโนมัติ"
        description="ส่งเสียงเมื่อระดับเสียงเกินค่าที่ตั้งไว้"
        checked={settings.enabled}
        onChange={(enabled) => onChange({ ...settings, enabled })}
      />
      <label className="mt-4 grid gap-2 text-sm" htmlFor="vox-sensitivity">
        <span className="font-semibold">ความไว</span>
        <select
          id="vox-sensitivity"
          className="h-11 rounded-xl border border-input bg-background px-3"
          value={settings.sensitivity}
          onChange={(event) =>
            onChange({ ...settings, sensitivity: event.target.value as VoxSensitivity })
          }
        >
          <option value="high">สูง — ไวที่สุด</option>
          <option value="medium">กลาง</option>
          <option value="low">ต่ำ</option>
          <option value="extreme">สุดขีด — ต้องเสียงดังที่สุด</option>
        </select>
      </label>
      <SettingRow
        icon={AudioLines}
        title="กรองให้ใกล้เสียงคน (ประมาณ 300–3400 Hz)"
        description="ใช้กับตัวตรวจจับเสียงของโหมดพูดอัตโนมัติ"
        checked={settings.voiceFilter}
        onChange={(voiceFilter) => onChange({ ...settings, voiceFilter })}
      />
      <NumberField
        label="เวลาก่อนเริ่มส่ง (มิลลิวินาที)"
        value={settings.activationMs}
        min={50}
        max={1500}
        onChange={(activationMs) => onChange({ ...settings, activationMs })}
      />
      <NumberField
        label="เวลาเงียบก่อนหยุดส่ง (มิลลิวินาที)"
        value={settings.deactivationMs}
        min={200}
        max={3000}
        onChange={(deactivationMs) => onChange({ ...settings, deactivationMs })}
      />
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        บน iPhone และแอป Android โหมดนี้จะหยุดเมื่อล็อกหน้าจอหรือสลับแอป
        เสียงที่รับจากคนอื่นจะไม่ถูกใช้เป็นตัวเริ่มส่ง
      </p>
    </GlassPanel>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="mt-4 grid gap-2 text-sm">
      <span className="font-semibold">{label}</span>
      <Input
        type="number"
        min={min}
        max={max}
        value={value}
        className="h-11"
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

const TONE_COPY: Record<
  ToneKind,
  { title: string; toggle: string; description: string; add: string; playNote: string }
> = {
  start: {
    title: "เสียงข้อความพร้อมส่ง (Start Tone)",
    toggle: "เปิดเสียงข้อความพร้อมส่ง",
    description:
      "ดังทุกครั้งที่กดปุ่มพูด ได้ยินเฉพาะคนกด ไม่ส่งออกไปในช่อง พอเสียงจบค่อยเริ่มส่งเสียงพูด (รอไม่เกิน 1 วินาที)",
    add: "เลือก/เพิ่มไฟล์เสียงของฉัน",
    playNote: "ตอนกดพูดจะเล่นไม่เกิน 1 วินาทีแรก",
  },
  end: {
    title: "เสียงสิ้นสุดข้อความ (End Tone)",
    toggle: "เปิดเสียงสิ้นสุดข้อความ",
    description: "ดังในเครื่องนี้เมื่อคนอื่นพูดจบ (คนพูดเองไม่ได้ยิน ผู้ฟังได้ยิน)",
    add: "เลือก/เพิ่มไฟล์เสียงของฉัน",
    playNote: "เล่นไม่เกิน 3 วินาที",
  },
};

function TonePanel({
  kind,
  settings,
  onChange,
}: {
  kind: ToneKind;
  settings: ToneSettings;
  onChange: (settings: ToneSettings) => void;
}) {
  const copy = TONE_COPY[kind];
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <GlassPanel className="p-5 sm:p-6" label={copy.title}>
      <h2 className="text-lg font-bold">{copy.title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        ตั้งค่าเฉพาะเครื่องนี้ เสียงไม่ถูกส่งออกไปทางไมโครโฟน
      </p>
      <SettingRow
        icon={Volume2}
        title={copy.toggle}
        description={copy.description}
        checked={settings.enabled}
        onChange={(enabled) => onChange({ ...settings, enabled })}
      />
      <div className="mt-4 rounded-xl border border-border/70 px-3 py-2 text-sm">
        <span className="text-muted-foreground">เสียงที่ใช้ตอนนี้ · </span>
        <span className="font-semibold break-all">
          {settings.custom && settings.fileName ? settings.fileName : "เสียงเริ่มต้นของระบบ"}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <label
          className={`inline-flex h-11 cursor-pointer items-center rounded-xl border border-input px-4 text-sm font-semibold ${busy ? "pointer-events-none opacity-60" : ""}`}
        >
          + {copy.add}
          <input
            type="file"
            accept={TONE_FILE_ACCEPT}
            className="sr-only"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              setError(null);
              setNote(null);
              setBusy(true);
              void (async () => {
                try {
                  const early = toneFileError(file, 1);
                  if (early) {
                    setError(early);
                    return;
                  }
                  const duration = await decodeToneFile(file);
                  const problem = toneFileError(file, duration);
                  if (problem) {
                    setError(problem);
                    return;
                  }
                  await storeCustomTone(kind, file);
                  onChange({ enabled: true, custom: true, fileName: file.name.slice(0, 120) });
                  setNote(`ใช้ไฟล์ ${file.name} แล้ว · ${copy.playNote}`);
                } catch {
                  setError("บันทึกไฟล์ไม่สำเร็จ ลองอีกครั้ง ระหว่างนี้ใช้เสียงเดิมไปก่อน");
                } finally {
                  setBusy(false);
                }
              })();
            }}
          />
        </label>
        <Button
          type="button"
          variant="outline"
          className="h-11 rounded-xl"
          onClick={() => {
            setError(null);
            void previewTone(kind, settings).then((ok) => {
              if (!ok) setError("เล่นเสียงไม่ได้ ลองเพิ่มเสียงในเครื่องแล้วกดอีกครั้ง");
            });
          }}
        >
          ▶ ฟังตัวอย่าง (Preview)
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11 rounded-xl"
          disabled={!settings.custom || busy}
          onClick={() => {
            setError(null);
            onChange({ ...settings, custom: false, fileName: null });
            void clearCustomTone(kind);
            setNote("กลับไปใช้เสียงเริ่มต้นของระบบแล้ว");
          }}
        >
          คืนค่าเริ่มต้น (Restore Default)
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        ไฟล์เสียง mp3, wav, m4a หรือ ogg ไม่เกิน 2 MB ยาวไม่เกิน 3 วินาที ถ้าไฟล์เสียหาย
        ระบบจะใช้เสียงเดิมให้เอง
      </p>
      {note ? <p className="mt-2 text-sm text-status-good">{note}</p> : null}
      {error ? <p className="mt-2 text-sm text-radio-red">{error}</p> : null}
    </GlassPanel>
  );
}

function PushPanel({
  workerUrl,
  liveKitToken,
}: {
  workerUrl: string | null;
  liveKitToken: string;
}) {
  const [enabled, setEnabled] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setEnabled(pushEnabled());
    setNote(iosNeedsHomeScreen(navigator.userAgent, isStandaloneDisplay()));
  }, []);
  async function toggle() {
    setError(null);
    if (!workerUrl) {
      setError("ยังไม่ได้ตั้งค่าเซิร์ฟเวอร์แจ้งเตือน");
      return;
    }
    if (!liveKitToken) {
      setError("เข้าสู่ระบบก่อนเปิดการแจ้งเตือน");
      return;
    }
    const ticketResponse = await fetch("/api/backup-ticket", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: liveKitToken }),
    });
    const ticketBody = (await ticketResponse.json()) as { ticket?: string };
    if (!ticketBody.ticket) {
      setError("ยังเปิดการแจ้งเตือนไม่ได้");
      return;
    }
    const result = await setTalkPush({
      enabled: !enabled,
      workerUrl: workerHttpUrl(workerUrl),
      ticket: ticketBody.ticket,
    });
    if (result === "denied") setError("ยังไม่ได้รับอนุญาตให้แจ้งเตือน");
    else if (result === "unavailable") setError("อุปกรณ์นี้ยังใช้การแจ้งเตือนไม่ได้");
    else setEnabled(result === "on");
  }
  return (
    <GlassPanel className="p-5 sm:p-6" label="การแจ้งเตือน">
      <div className="flex min-h-16 items-center gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
          <Bell className="size-[18px]" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">แจ้งเตือนเมื่อมีคนพูด</p>
          <p className="mt-0.5 text-sm text-muted-foreground">ส่งการแจ้งเตือนเมื่อมีผู้พูดในช่อง</p>
        </div>
        <Button
          type="button"
          variant={enabled ? "default" : "outline"}
          onClick={() => void toggle()}
        >
          {enabled ? "เปิด" : "ปิด"}
        </Button>
      </div>
      {note ? <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{note}</p> : null}
      {error ? <p className="mt-2 text-sm text-destructive">{error}</p> : null}
    </GlassPanel>
  );
}

export function AdminPanel({ adminToken }: { adminToken: string }) {
  const [pin, setPin] = useState("");
  const [callsign, setCallsign] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [banned, setBanned] = useState<string[] | null>(null);
  const [roster, setRoster] = useState<{ identity: string; speaking: boolean }[] | null>(null);
  const [history, setHistory] = useState<{ at: string; callsign: string; phase: string }[] | null>(
    null,
  );
  const [reports, setReports] = useState<{ id: string; at: string; report: unknown }[] | null>(null);
  const [pending, setPending] = useState(false);

  async function run(action: string) {
    setPending(true);
    setMessage(null);
    try {
      const response = await fetch("/api/radio-admin", {
        method: "POST",
        credentials: "include",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({ action, pin, callsign, token: adminToken }),
      });
      const body = (await response.json()) as {
        ok?: boolean;
        error?: string;
        banned?: string[];
        roster?: { identity: string; speaking: boolean }[];
        history?: { at: string; callsign: string; phase: string }[];
        reports?: { id: string; at: string; report: unknown }[];
      };
      if (Array.isArray(body.banned)) setBanned(body.banned);
      if (Array.isArray(body.roster)) setRoster(body.roster);
      if (Array.isArray(body.history)) setHistory(body.history);
      if (Array.isArray(body.reports)) setReports(body.reports);
      setMessage(adminMessage(action, body.ok === true, body.error));
    } catch {
      setMessage("ติดต่อเซิร์ฟเวอร์ไม่สำเร็จ");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageIntro title="ศูนย์ผู้ดูแล" subtitle="ดูคนในห้อง ประวัติการพูด และระงับชื่อเรียก" />
      <GlassPanel className="p-5 sm:p-6" label="เตะและระงับชื่อเรียก">
        {adminToken ? (
          <p className="mb-3 text-sm font-semibold text-status-good">
            เข้าเป็นผู้ดูแลแล้ว ได้สิทธิ์พูดแทรก และใช้หน้านี้ได้โดยไม่ต้องใส่รหัสซ้ำ
          </p>
        ) : (
          <p className="mb-3 text-sm text-muted-foreground">
            ติ๊ก เข้าเป็นผู้ดูแล ตอนเปิดวิทยุ หรือใส่รหัสผู้ดูแลด้านล่าง
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="admin-pin">รหัสผู้ดูแล</Label>
            <Input
              id="admin-pin"
              type="password"
              autoComplete="current-password"
              value={pin}
              onChange={(event) => setPin(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="admin-callsign">ชื่อเรียก</Label>
            <Input
              id="admin-callsign"
              value={callsign}
              onChange={(event) => setCallsign(event.target.value)}
            />
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" disabled={pending} onClick={() => void run("kick")}>
            เตะออกจากห้อง
          </Button>
          <Button type="button" disabled={pending} onClick={() => void run("ban")}>
            ระงับชื่อเรียก
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => void run("unban")}
          >
            ปลดระงับ
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => void run("list")}
          >
            ดูรายชื่อที่ถูกระงับ
          </Button>
        </div>
        {message ? <p className="mt-3 text-sm">{message}</p> : null}
        {banned ? (
          <p className="mt-2 text-sm text-muted-foreground">
            {banned.length === 0 ? "ยังไม่มีชื่อที่ถูกระงับ" : `ถูกระงับ: ${banned.join(", ")}`}
          </p>
        ) : null}
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          การระงับมีผลตอนขอเข้าห้องครั้งถัดไป คนที่อยู่ในห้องอยู่แล้วต้องกดเตะออกด้วย
          รหัสนี้คือรหัสผู้ดูแลจากหน้าตั้งค่า
        </p>
      </GlassPanel>
      <GlassPanel className="p-5 sm:p-6" label="คนในห้องและประวัติการพูด">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => void run("roster")}
          >
            ดูคนในห้อง
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => void run("history")}
          >
            ดูประวัติการพูด
          </Button>
        </div>
        {roster ? (
          <ul className="mt-4 space-y-1 text-sm">
            {roster.length === 0 ? <li>ไม่มีคนในห้อง</li> : null}
            {roster.map((person) => (
              <li key={person.identity}>
                {person.identity}
                {person.speaking ? " · กำลังพูด" : ""}
              </li>
            ))}
          </ul>
        ) : null}
        {history ? (
          <ul className="mt-4 max-h-64 space-y-1 overflow-y-auto text-sm">
            {history.length === 0 ? <li>ยังไม่มีประวัติการพูด</li> : null}
            {[...history].reverse().map((event, index) => (
              <li key={`${event.at}-${event.callsign}-${index}`}>
                {event.phase === "start" ? "เริ่มพูด" : "เลิกพูด"} · {event.callsign} ·{" "}
                {formatBangkok(event.at)}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          เวลาเป็นเวลากรุงเทพฯ เก็บไว้ 100 รายการล่าสุด
          เครื่องที่ปิดหน้าเว็บกลางคันอาจไม่มีรายการเลิกพูด
        </p>
      </GlassPanel>
      <GlassPanel className="p-5 sm:p-6" label="รายงานปัญหาจากแอป">
        <p className="mb-3 text-sm leading-relaxed text-muted-foreground">
          เมื่อสมาชิกกด «ส่งรายงานปัญหา» ในแอป (ผู้ดูแลเท่านั้น) เหตุผลที่เครื่องปิดเอง บันทึกข้อผิดพลาด และข้อมูลเครื่องจะมาเก็บที่นี่ ไม่มีรหัสหรือโทเคน
        </p>
        <Button type="button" variant="outline" disabled={pending} onClick={() => void run("list-reports")}>
          ดูรายงานปัญหา
        </Button>
        {reports ? (
          <ul className="mt-4 max-h-80 space-y-3 overflow-y-auto text-sm">
            {reports.length === 0 ? <li>ยังไม่มีรายงาน</li> : null}
            {[...reports].reverse().map((item) => (
              <li key={item.id} className="rounded-xl border border-border/60 p-3">
                <div className="font-semibold">
                  {item.id} · {formatBangkok(item.at)}
                </div>
                <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all text-xs text-muted-foreground">
                  {JSON.stringify(item.report, null, 2)}
                </pre>
              </li>
            ))}
          </ul>
        ) : null}
      </GlassPanel>
      <PersonalCodes
        pin={pin}
        token={adminToken}
        callsign={callsign}
        pending={pending}
        setPending={setPending}
        setMessage={setMessage}
      />
    </div>
  );
}

function PersonalCodes({
  pin,
  token,
  callsign,
  pending,
  setPending,
  setMessage,
}: {
  pin: string;
  token: string;
  callsign: string;
  pending: boolean;
  setPending: (value: boolean) => void;
  setMessage: (value: string | null) => void;
}) {
  const [personalCode, setPersonalCode] = useState("");
  const [shared, setShared] = useState(true);
  const [names, setNames] = useState<string[] | null>(null);
  async function run(action: string, enabled?: boolean) {
    setPending(true);
    setMessage(null);
    try {
      const response = await fetch("/api/radio-admin", {
        method: "POST",
        credentials: "include",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({
          action,
          pin,
          token,
          callsign,
          personalCode,
          enabled: enabled ?? shared,
        }),
      });
      const body = (await response.json()) as {
        ok?: boolean;
        error?: string;
        callsigns?: string[];
        sharedCodeEnabled?: boolean;
      };
      if (!body.ok) {
        setMessage(
          body.error === "unauthorized" ? "รหัสผู้ดูแลไม่ถูกต้อง" : "ตั้งรหัสส่วนตัวไม่สำเร็จ",
        );
        return;
      }
      if (Array.isArray(body.callsigns)) setNames(body.callsigns);
      if (typeof body.sharedCodeEnabled === "boolean") setShared(body.sharedCodeEnabled);
      if (action === "set-code") setMessage("ตั้งรหัสส่วนตัวแล้ว");
      if (action === "revoke-code") setMessage("เพิกถอนรหัสส่วนตัวแล้ว");
      if (action === "share-code")
        setMessage(enabled ? "เปิดรหัสทีมร่วมแล้ว" : "ปิดรหัสทีมร่วมแล้ว");
      if (action === "list-codes") setMessage("โหลดรายชื่อรหัสส่วนตัวแล้ว");
    } catch {
      setMessage("ติดต่อเซิร์ฟเวอร์ไม่สำเร็จ");
    } finally {
      setPending(false);
    }
  }
  return (
    <GlassPanel className="p-5 sm:p-6" label="รหัสส่วนตัว">
      <h2 className="text-lg font-bold">รหัสส่วนตัว</h2>
      <div className="mt-3 space-y-2">
        <Label htmlFor="personal-code">รหัสส่วนตัวของชื่อเรียกด้านบน</Label>
        <Input
          id="personal-code"
          type="password"
          autoComplete="new-password"
          value={personalCode}
          onChange={(event) => setPersonalCode(event.target.value)}
        />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="button" disabled={pending} onClick={() => void run("set-code")}>
          ตั้งรหัสส่วนตัว
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => void run("revoke-code")}
        >
          เพิกถอน
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => void run("list-codes")}
        >
          ดูชื่อที่มีรหัส
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => void run("share-code", !shared)}
        >
          {shared ? "ปิดรหัสทีมร่วม" : "เปิดรหัสทีมร่วม"}
        </Button>
      </div>
      {names ? (
        <p className="mt-3 text-sm text-muted-foreground">
          {names.length === 0 ? "ยังไม่มีรหัสส่วนตัว" : `มีรหัสส่วนตัว: ${names.join(", ")}`}
        </p>
      ) : null}
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        คนที่ได้รับรหัสส่วนตัวใส่รหัสนั้นแทนรหัสทีมได้ รหัสทีมร่วมยังใช้ได้จนกว่าจะปิด
        รหัสที่ตั้งแล้วจะไม่แสดงอีก ถ้าลืมให้ตั้งใหม่
      </p>
    </GlassPanel>
  );
}

function adminMessage(action: string, ok: boolean, error?: string): string {
  if (ok) {
    if (action === "kick") return "เตะออกจากห้องแล้ว";
    if (action === "ban") return "ระงับชื่อเรียกแล้ว";
    if (action === "unban") return "ปลดระงับแล้ว";
    if (action === "roster") return "โหลดคนในห้องแล้ว";
    if (action === "history") return "โหลดประวัติการพูดแล้ว";
    if (action === "list-reports") return "โหลดรายงานปัญหาแล้ว";
    if (action === "submit-report") return "บันทึกรายงานแล้ว";
    return "โหลดรายชื่อแล้ว";
  }
  if (error === "unauthorized") return "รหัสผู้ดูแลไม่ถูกต้อง";
  if (error === "invalid_callsign") return "ชื่อเรียกไม่ถูกต้อง";
  if (error === "not_in_room") return "ไม่พบชื่อนี้ในห้อง";
  if (error === "ban_list_full") return "รายชื่อที่ระงับเต็มแล้ว";
  if (error === "not_configured") return "ระบบวิทยุยังไม่ได้ตั้งค่า";
  if (error === "rate_limited") return "ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่";
  return "ทำรายการไม่สำเร็จ";
}

function formatBangkok(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")} ${pick("hour")}:${pick("minute")}:${pick("second")}`;
}

export function LoginDialog({
  pending,
  error,
  notice,
  onClose,
  onSubmit,
}: {
  pending: boolean;
  error: string | null;
  notice: string | null;
  onClose: () => void;
  onSubmit: (
    callsign: string,
    accessCode: string,
    priorityCode: string,
    asAdmin: boolean,
  ) => Promise<void>;
}) {
  const [callsign, setCallsign] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [priorityCode, setPriorityCode] = useState("");
  const [asAdmin, setAsAdmin] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="top-auto bottom-0 translate-y-0 rounded-t-2xl p-5 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2 sm:rounded-lg sm:p-6">
        <DialogHeader className="text-left">
          <img
            src="/logo-256.webp?v=2"
            srcSet="/logo-256.webp?v=2 1x, /logo-512.webp?v=2 2x"
            alt=""
            className="mb-3 size-16 rounded-2xl bg-white object-contain"
          />
          <DialogTitle className="text-lg font-bold">เข้าสู่ระบบวิทยุ</DialogTitle>
          <DialogDescription className="text-sm leading-relaxed">
            ใส่ชื่อเรียกและรหัสเข้าเครื่องที่ผู้ดูแลแจกไว้ ชื่อเรียกจะแสดงบนช่องเสียง
            และต้องไม่ซ้ำกับคนอื่น
          </DialogDescription>
          {notice ? (
            <p className="text-sm font-semibold text-radio-red" role="status">
              {notice}
            </p>
          ) : null}
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void onSubmit(callsign, accessCode, priorityCode, asAdmin);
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
            <Label htmlFor="radio-access-code">{asAdmin ? "รหัสผู้ดูแล" : "รหัสเข้าเครื่อง"}</Label>
            <p className="text-sm text-muted-foreground">
              {asAdmin
                ? "รหัสจากหน้าตั้งค่า เข้าแล้วพูดแทรกได้"
                : "รหัสทีม หรือรหัสส่วนตัวที่ผู้ดูแลตั้งให้"}
            </p>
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
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={asAdmin}
              onChange={(event) => setAsAdmin(event.target.checked)}
            />
            เข้าเป็นผู้ดูแล
          </label>
          {asAdmin ? null : (
            <div className="grid gap-2">
              <Label htmlFor="radio-priority-code">รหัสสิทธิ์พิเศษ</Label>
              <Input
                id="radio-priority-code"
                name="priorityCode"
                type="password"
                autoComplete="off"
                value={priorityCode}
                disabled={pending}
                className="h-11"
                placeholder="เว้นว่างถ้าเป็นสมาชิกทั่วไป"
                onChange={(event) => setPriorityCode(event.target.value)}
              />
            </div>
          )}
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

export function NoticeDialog({
  title,
  description,
  onClose,
}: {
  title: string;
  description: string;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="top-auto bottom-0 translate-y-0 rounded-t-2xl p-5 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2 sm:rounded-lg sm:p-6">
        <DialogHeader className="flex-row items-start gap-3 space-y-0 text-left">
          <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-secondary">
            <AlertTriangle className="size-6 text-radio-red" aria-hidden="true" />
          </div>
          <div>
            <DialogTitle className="text-lg font-bold leading-snug">{title}</DialogTitle>
            <DialogDescription className="mt-2 text-sm leading-relaxed">
              {description}
            </DialogDescription>
          </div>
        </DialogHeader>
        <DialogFooter className="mt-5">
          <Button type="button" className="h-11 w-full rounded-xl" onClick={onClose}>
            รับทราบ
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function TransmitBanner({ callsign }: { callsign: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - started) / 1000)),
      200,
    );
    return () => window.clearInterval(timer);
  }, []);
  const text = `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, "0")}`;
  return (
    <div
      role="status"
      data-transmit-banner=""
      className="fixed inset-x-0 top-0 z-[60] bg-status-good px-4 py-2 text-center text-sm font-bold text-white"
      style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}
    >
      กำลังส่ง · {callsign} · {text}
    </div>
  );
}

export function SetupBanner() {
  return (
    <section className="mb-6 rounded-2xl border border-status-warning/40 bg-status-warning/10 p-4 sm:p-5">
      <h2 className="text-lg font-bold">ยังไม่ได้ตั้งค่าระบบวิทยุ</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
        ผู้ดูแลต้องใส่คีย์ LiveKit และรหัสเข้าเครื่องก่อน ทีมจึงจะพูดคุยกันได้
      </p>
      <Button asChild className="mt-4 h-12 rounded-xl">
        <a href="/setup">เปิดหน้าตั้งค่า</a>
      </Button>
    </section>
  );
}
