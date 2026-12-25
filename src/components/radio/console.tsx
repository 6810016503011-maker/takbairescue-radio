import { useEffect, useRef, useState } from "react";
import {
  Activity,
  Bell,
  LockKeyhole,
  Menu,
  Moon,
  Radio,
  RadioTower,
  Settings2,
  ShieldCheck,
  Sun,
  UserRound,
  Users,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { backupStatusLabel, useBackupChannel } from "@/hooks/use-backup-channel";
import { chooseTransport, TRANSPORT_STABLE_MS } from "@/lib/transport-manager";
import { userFacingStatusMessage } from "@/lib/radio-link-errors";
import { useLiveKitRadio } from "@/hooks/use-livekit-radio";
import { useAudioLevels } from "@/hooks/use-audio-levels";
import { useHardwarePtt } from "@/hooks/use-hardware-ptt";
import { createPttGate } from "@/lib/ptt-gate";
import { locPayload, postDispatchEvent } from "@/lib/dispatch-client";
import { onPttLocation } from "@/lib/ptt-location";
import type { DispatchChannel, DispatchPayload } from "@/lib/dispatch-protocol";
import {
  START_TONE_MAX_WAIT_MS,
  defaultToneSettings,
  playEndTone,
  playStartTone,
  primeTones,
  readToneSettings,
  writeToneSettings,
  type ToneKind,
  type ToneSettings,
} from "@/lib/ptt-tones";
import {
  emptyZelloStatus,
  parseZelloStatus,
  zelloStatusText,
  type RadioChannel,
  type ZelloBridgeStatus,
} from "@/lib/radio-labels";
import { radioConnectionLabel } from "@/lib/radio-console-state";
import { notifyTalk } from "@/lib/talk-push";
import { DEFAULT_VOX, parseVoxSettings, type VoxSettings } from "@/lib/vox";
import { startVoxDetector, type VoxDetector } from "@/lib/vox-detector";
import {
  ActivityPanel,
  AdminPanel,
  ChannelsPanel,
  LoginDialog,
  NoticeDialog,
  PersonnelPanel,
  RadioPanel,
  SettingsPanel,
  SetupBanner,
  TransmitBanner,
} from "@/components/radio/panels";
import { ProfilePanel } from "@/components/radio/profile-panel";
import { AnnounceInbox } from "@/components/radio/announce-inbox";
import { ChatPanel } from "@/components/radio/chat-panel";
import { useRadioChat } from "@/hooks/use-radio-chat";
import { fetchProfiles, setProfileBroadcaster } from "@/lib/profile-store";
import { MemberAuthGate } from "@/components/radio/member-auth";
import { AdminMembersPanel, usePendingMemberCount } from "@/components/radio/admin-members-panel";
import {
  fetchMemberMe,
  logoutMember,
  readMemberSession,
  rememberAdminPin,
} from "@/lib/member-auth-client";
import { rememberSession } from "@/lib/request-radio-token";
import { finishPttVoiceClip, startPttVoiceClip } from "@/lib/ptt-voice-clip";

type View = "radio" | "channels" | "activity" | "personnel" | "profile" | "settings" | "admin";

const navigation: { id: Exclude<View, "admin">; label: string; icon: typeof Radio }[] = [
  { id: "radio", label: "วิทยุ", icon: Radio },
  { id: "channels", label: "ช่องสื่อสาร", icon: RadioTower },
  { id: "activity", label: "บันทึกการสื่อสาร", shortLabel: "บันทึก", icon: Activity },
  { id: "personnel", label: "กำลังพล", icon: Users },
  { id: "profile", label: "โปรไฟล์ของฉัน", shortLabel: "โปรไฟล์", icon: UserRound },
  { id: "settings", label: "ตั้งค่าวิทยุ", icon: Settings2 },
];

const NIGHT_KEY = "rescue-radio-night";
const VOX_KEY = "rescue-radio-vox";
const IOS_NOTE =
  "บน iPhone ฟังได้เมื่อเปิดหน้านี้ค้างไว้ ถ้าล็อกหน้าจอหรือสลับแอป เสียงอาจหยุด ทั้งใน Safari และเมื่อเปิดจากไอคอนหน้าจอหลัก";
const IOS_RESUME = "เสียงหยุดชั่วคราว เพราะ iPhone พักหน้าเว็บ เปิดหน้านี้ไว้เพื่อฟังต่อ";

type RadioShellBridge = {
  setPowered(on: boolean): void;
  setChannel(name: string): void;
  setStatus(status: string): void;
};

declare global {
  interface Window {
    RadioShell?: RadioShellBridge;
    __radioShellPtt?: (held: boolean) => void;
  }
}

export function RadioConsole() {
  const [view, setView] = useState<View>("radio");
  const [nightMode, setNightMode] = useState(true);
  const [showAlert, setShowAlert] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [volume, setVolume] = useState(72);
  const [noiseSuppression, setNoiseSuppression] = useState(true);
  const [endTone, setEndTone] = useState<ToneSettings>(defaultToneSettings);
  const [startTone, setStartTone] = useState<ToneSettings>(defaultToneSettings);
  const [vox, setVox] = useState<VoxSettings>(DEFAULT_VOX);
  const [kickedNotice, setKickedNotice] = useState<string | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [backupUrl, setBackupUrl] = useState<string | null>(null);
  const [minutesQuota, setMinutesQuota] = useState(() => {
    if (typeof localStorage === "undefined") return false;
    const until = Number(localStorage.getItem("rescue-radio-quota-until") ?? 0);
    return Number.isFinite(until) && until > Date.now();
  });
  const [zelloUrl, setZelloUrl] = useState<string | null>(null);
  const [room, setRoom] = useState<string | null>(null);
  const [channel, setChannel] = useState<RadioChannel>("main");
  const [iosNote, setIosNote] = useState<string | null>(null);
  const [zello, setZello] = useState<ZelloBridgeStatus>(emptyZelloStatus());
  const endToneRef = useRef(endTone);
  endToneRef.current = endTone;
  const startToneRef = useRef(startTone);
  startToneRef.current = startTone;
  const heardRef = useRef(new Set<string>());
  const radioCallsign = useRef<string | null>(null);

  const radio = useLiveKitRadio({
    noiseSuppression,
    volume,
    preferBackup: minutesQuota,
    onKicked: () => {
      setKickedNotice("คุณถูกนำออกจากช่องโดยผู้ดูแล");
      setShowLogin(true);
      setView("radio");
    },
    onRemoteTransmissionEnded: (event) => {
      if (!event.identity || event.identity === radioCallsign.current) return;
      const key = event.transmissionId ?? `${event.identity}:${Math.floor(Date.now() / 1200)}`;
      if (heardRef.current.has(key)) return;
      heardRef.current.add(key);
      void playEndTone(endToneRef.current);
    },
  });
  radioCallsign.current = radio.callsign;

  const livekitConnected = radio.connection === "connected";
  const [livekitStable, setLivekitStable] = useState(false);
  const lastFailoverAt = useRef(0);
  const wasBackup = useRef(false);
  useEffect(() => {
    if (!livekitConnected) {
      setLivekitStable(false);
      return;
    }
    const id = window.setTimeout(() => setLivekitStable(true), TRANSPORT_STABLE_MS);
    return () => window.clearTimeout(id);
  }, [livekitConnected]);
  const transport = chooseTransport({
    channel,
    powered: radio.powered || Boolean(radio.sessionToken),
    livekitConnected,
    backupAvailable: Boolean(backupUrl && radio.sessionToken),
    preferBackup: minutesQuota,
    livekitStable,
    lastFailoverAt: lastFailoverAt.current,
  });
  const onWsTransportForVox = transport.useBackup;
  if (transport.useBackup && !wasBackup.current) lastFailoverAt.current = Date.now();
  wasBackup.current = transport.useBackup;
  const backup = useBackupChannel({
    active: transport.useBackup,
    url: backupUrl,
    room,
    token: radio.sessionToken,
    onEnded: (identity) => {
      if (identity !== radio.callsign) void playEndTone(endToneRef.current);
    },
  });

  useEffect(() => {
    const night = readNight();
    setNightMode(night);
    applyNightClass(night);
    setVox(parseVoxSettings(localStorage.getItem(VOX_KEY)));
    setEndTone(readToneSettings("end"));
    setStartTone(readToneSettings("start"));
    if ("serviceWorker" in navigator)
      void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    const ios = /iPad|iPhone|iPod/u.test(navigator.userAgent);
    if (ios) setIosNote(IOS_NOTE);
  }, []);

  const { isAdmin, setVox: applyVox, powered, connection, restoreSession } = radio;
  const chat = useRadioChat({
    token: radio.sessionToken,
    identity: radio.callsign,
    watching: chatOpen,
  });

  useEffect(() => {
    if (!isAdmin && view === "admin") setView("radio");
  }, [isAdmin, view]);

  useEffect(() => {
    if (!radio.sessionToken) return;
    void fetchProfiles(radio.sessionToken);
  }, [radio.sessionToken]);

  useEffect(() => {
    // LiveKit VOX only drives the LiveKit mic; on the WebSocket backup the detector below does it.
    applyVox(channel === "backup" || onWsTransportForVox ? { ...vox, enabled: false } : vox);
  }, [applyVox, channel, connection, powered, vox, onWsTransportForVox]);

  useEffect(() => {
    let cancelled = false;
    const applySetup = (body: {
      configured?: boolean;
      backupUrl?: unknown;
      zelloUrl?: unknown;
      room?: unknown;
      minutesQuota?: unknown;
      preferBackup?: unknown;
      quotaUntil?: unknown;
    }, warmupHealth: boolean) => {
      if (cancelled) return;
      if (body.configured === false) setNeedsSetup(true);
      const nextBackup = typeof body.backupUrl === "string" ? body.backupUrl : null;
      const nextZello = typeof body.zelloUrl === "string" ? body.zelloUrl : null;
      setBackupUrl(nextBackup);
      setZelloUrl(nextZello);
      setRoom(typeof body.room === "string" ? body.room : null);
      const prefer = body.minutesQuota === true || body.preferBackup === true;
      setMinutesQuota(prefer);
      if (typeof localStorage !== "undefined") {
        if (prefer) {
          const until = typeof body.quotaUntil === "number" && body.quotaUntil > Date.now() ? body.quotaUntil : Date.now() + 30 * 24 * 60 * 60 * 1000;
          localStorage.setItem("rescue-radio-quota-until", String(until));
        } else {
          localStorage.removeItem("rescue-radio-quota-until");
        }
      }
      if (warmupHealth) {
        const warmup = nextZello || (nextBackup ? nextBackup.replace(/^wss:/, "https:").replace(/^ws:/, "http:") : null);
        if (warmup) {
          void fetch(warmup.replace(/\/$/, "") + "/health", { headers: { accept: "application/json" } }).catch(
            () => undefined,
          );
        }
      }
    };
    const load = (warmupHealth: boolean) =>
      fetch("/api/radio-setup", { headers: { accept: "application/json" } })
        .then((response) => response.json())
        .then((body) => applySetup(body, warmupHealth))
        .catch(() => undefined);
    void load(true);
    const id = window.setInterval(() => void load(false), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("channel") === "backup" && backupUrl) setChannel("backup");
  }, [backupUrl]);

  const restoredRef = useRef(false);
  const [authReady, setAuthReady] = useState(false);
  const pendingMembers = usePendingMemberCount(radio.adminToken);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    void (async () => {
      const memberSession = readMemberSession();
      if (memberSession) {
        const me = await fetchMemberMe(memberSession);
        if (me?.status === "approved" && me.profileComplete) {
          rememberSession(memberSession);
          await radio.powerOnMember(memberSession);
        }
      } else {
        await restoreSession();
      }
      setAuthReady(true);
    })();
  }, [radio, restoreSession]);

  useEffect(() => {
    if (!zelloUrl) {
      setZello(emptyZelloStatus());
      return;
    }
    let cancelled = false;
    const load = () => {
      void fetch(`${zelloUrl.replace(/\/$/, "")}/status`, {
        headers: { accept: "application/json" },
      })
        .then((response) => (response.ok ? response.json() : null))
        .then((body: unknown) => {
          if (cancelled || !body) return;
          setZello(parseZelloStatus(body));
        })
        .catch(() => {
          if (!cancelled) {
            setZello({ ...emptyZelloStatus(), livekit: "disconnected", zello: "disconnected" });
          }
        });
    };
    load();
    const timer = window.setInterval(load, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [zelloUrl]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !iosDevice()) return;
      const standby = document.getElementById("radio-standby-unlock");
      if (standby instanceof HTMLAudioElement && standby.paused) setIosNote(IOS_RESUME);
      else if (/iPad|iPhone|iPod/u.test(navigator.userAgent)) setIosNote(IOS_NOTE);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  const { transmitting, activeSpeaker } = radio;
  const { status: backupLinkStatus, transmitting: backupSending } = backup;
  useEffect(() => {
    const shell = window.RadioShell;
    window.__radioShellPtt = (held) => pttGateRef.current?.setHeld(held);
    if (!shell) return;
    if (!powered) {
      shell.setPowered(false);
      return;
    }
    shell.setPowered(true);
    shell.setChannel(
      channel === "backup"
        ? "มูลนิธิเซิ่งหมู่ธารน้ำใจ · เขตตากใบ(สำรอง)"
        : "มูลนิธิเซิ่งหมู่ธารน้ำใจ · เขตตากใบ",
    );
    const sending = channel === "backup" ? backupSending : transmitting;
    const hearing =
      channel === "backup" ? backupLinkStatus === "receiving" : Boolean(activeSpeaker);
    shell.setStatus(sending ? "กำลังส่งเสียง" : hearing ? "กำลังรับเสียง" : "สแตนด์บาย");
  }, [activeSpeaker, backupLinkStatus, backupSending, backupUrl, channel, powered, transmitting]);

  function toggleNight(next: boolean) {
    setNightMode(next);
    applyNightClass(next);
    localStorage.setItem(NIGHT_KEY, next ? "true" : "false");
  }
  function updateVox(next: VoxSettings) {
    setVox(next);
    localStorage.setItem(VOX_KEY, JSON.stringify(next));
  }
  function selectChannel(next: RadioChannel) {
    if (next === "backup" && !backupUrl) return;
    if (next === "zello" && !zelloUrl) return;
    pttGateRef.current?.reset();
    if (next !== "backup") backup.setHeld(false);
    if (next === "backup") {
      radio.setPttHeld(false);
      primeTones();
      backup.prime();
    }
    if (next === "zello") radio.setPttHeld(false);
    setChannel(next);
  }
  function togglePower() {
    if (radio.powered) {
      void radio.powerOff();
      return;
    }
    const memberSession = readMemberSession();
    if (memberSession) {
      void radio.powerOnMember(memberSession);
      return;
    }
    setShowLogin(true);
  }

  const activeView =
    view === "admin"
      ? { label: "ศูนย์ผู้ดูแล", icon: ShieldCheck }
      : navigation.find((item) => item.id === view);
  const backupBusy = backup.busy ? `ช่องไม่ว่าง · ${backup.busy} กำลังพูด` : null;
  const zelloBusy = zello.busy
    ? zello.speaker
      ? `ช่องไม่ว่าง · ${zello.speaker} กำลังพูด`
      : "ช่องไม่ว่าง"
    : null;
  const onWsTransport = transport.useBackup;
  const panelBusy = onWsTransport
    ? backupBusy
    : channel === "zello"
      ? (zelloBusy ?? radio.busyMessage)
      : radio.busyMessage;
  const backupReady =
    backup.status === "connected" ||
    backup.status === "receiving" ||
    backup.status === "transmitting";
  const panelPtt = onWsTransport
    ? (radio.powered && backupReady && backup.busy === null)
    : channel === "zello"
      ? radio.pttEnabled && !zello.busy
      : radio.pttEnabled;
  const sending = onWsTransport ? backup.transmitting : radio.transmitting;
  const dispatchChannel: DispatchChannel = onWsTransport ? "backup" : "main";
  const dispatchRef = useRef({
    token: "",
    identity: "",
    channel: "main" as DispatchChannel,
    sendPayload: (_payload: DispatchPayload) => undefined as void,
  });
  dispatchRef.current = {
    token: radio.sessionToken,
    identity: radio.callsign ?? "",
    channel: dispatchChannel,
    sendPayload: (payload) => {
      if (onWsTransport) {
        backup.sendControl({ type: payload.t, ...payload });
        return;
      }
      radio.sendDispatch(payload);
    },
  };

  useEffect(() => {
    setProfileBroadcaster((payload) => {
      radio.sendDispatch(payload);
      backup.sendControl({ type: "profile_updated", ...payload });
    });
    return () => setProfileBroadcaster(null);
  }, [backup, radio]);
  const pttLocRef = useRef({ held: false, id: "" });

  // Every PTT source (screen button, hardware key, Android shell) goes through one gate:
  // press -> start tone (max 1 s, only this device hears it, mic still closed) -> open TX;
  // release -> close TX at once. Listeners play the end tone when our EOT arrives.
  const routePttRef = useRef<(held: boolean) => void>(() => undefined);
  const manualHeldRef = useRef(false);
  routePttRef.current = (held: boolean) => {
    manualHeldRef.current = held;
    if (transport.useBackup) backup.setHeld(held);
    else radio.setPttHeld(held);
  };
  const notifyPressRef = useRef<() => void>(() => undefined);
  notifyPressRef.current = () => {
    notifyTalk({
      workerUrl: backupUrl ?? "",
      liveKitToken: radio.sessionToken,
      channel:
        channel === "backup" ? "ช่องสื่อสารสำรอง" : channel === "zello" ? "Zello" : "ช่องหลัก",
    });
  };
  const pttGateRef = useRef<ReturnType<typeof createPttGate> | null>(null);
  pttGateRef.current ??= createPttGate({
    maxWaitMs: START_TONE_MAX_WAIT_MS,
    playStart: () => {
      primeTones();
      return playStartTone(startToneRef.current);
    },
    route: (held) => {
      try {
        routePttRef.current(held);
      } catch (error) {
        console.error(error);
      }
      try {
        const dispatch = dispatchRef.current;
        pttLocRef.current.held = held;
        if (held) {
          const transmissionId = `tx-${Date.now()}`;
          pttLocRef.current.id = transmissionId;
          postDispatchEvent(dispatch.token, {
            event: "talk",
            phase: "start",
            channel: dispatch.channel,
            transmissionId,
          });
          onPttLocation({
            held: true,
            stillHeld: () => pttLocRef.current.held,
            send: (fix) => {
              const id = pttLocRef.current.id;
              const payload = locPayload({
                identity: dispatch.identity,
                fix,
                channel: dispatch.channel,
                transmissionId: id,
                down: true,
              });
              dispatch.sendPayload(payload);
              postDispatchEvent(dispatch.token, {
                event: "position",
                channel: dispatch.channel,
                transmissionId: id,
                lat: fix.lat,
                lng: fix.lng,
              });
            },
          });
        } else {
          onPttLocation({ held: false, stillHeld: () => false, send: () => undefined });
          postDispatchEvent(dispatch.token, {
            event: "talk",
            phase: "end",
            channel: dispatch.channel,
            transmissionId: pttLocRef.current.id,
          });
        }
      } catch (error) {
        console.error(error);
      }
    },
    onPress: () => {
      try {
        notifyPressRef.current();
      } catch (error) {
        console.error(error);
      }
    },
  });
  const handlePttHeld = (held: boolean) => {
    pttGateRef.current?.setHeld(held);
    if (held) {
      const tracks = radio.getMeterTracks();
      void startPttVoiceClip(tracks.tx[0] ?? null);
    } else if (radio.sessionToken) {
      void finishPttVoiceClip(radio.sessionToken);
    }
  };

  // VOX on the Render WebSocket backup (LiveKit down or its minutes quota used up).
  const [pageVisible, setPageVisible] = useState(
    () => typeof document === "undefined" || document.visibilityState === "visible",
  );
  useEffect(() => {
    const onVisibility = () => setPageVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);
  const wsVoxRef = useRef({ canTransmit: false, settings: vox, setHeld: (_held: boolean) => undefined as void });
  wsVoxRef.current = { canTransmit: panelPtt, settings: vox, setHeld: (held) => backup.setHeld(held) };
  const wsVoxActive =
    vox.enabled && onWsTransport && backupReady && Boolean(radio.powered || radio.sessionToken) && pageVisible;
  useEffect(() => {
    if (!wsVoxActive) return;
    let detector: VoxDetector | null = null;
    let cancelled = false;
    startVoxDetector({
      settings: () => wsVoxRef.current.settings,
      noiseSuppression,
      canTransmit: () => wsVoxRef.current.canTransmit,
      suspended: () => manualHeldRef.current,
      onChange: (live) => wsVoxRef.current.setHeld(live),
    })
      .then((d) => {
        if (cancelled) d.stop();
        else detector = d;
      })
      .catch((error) => console.error(error));
    return () => {
      cancelled = true;
      detector?.stop();
    };
  }, [wsVoxActive, noiseSuppression]);
  const hardwarePtt = useHardwarePtt({
    onHeld: handlePttHeld,
    canPress: panelPtt && (onWsTransport || radio.canTransmit),
  });
  const onBackup = onWsTransport;
  const meterLevels = useAudioLevels({
    enabled: radio.powered,
    txActive: sending,
    getTracks: radio.getMeterTracks,
    external: onBackup
      ? {
          rx: backup.status === "receiving" ? backup.levels.rx : 0,
          tx: backup.transmitting ? backup.levels.tx : 0,
        }
      : null,
  });

  if (!authReady) {
    return <div className="grid min-h-dvh place-items-center text-sm text-muted-foreground">กำลังตรวจสอบบัญชี…</div>;
  }
  if (!radio.powered && !radio.sessionToken) {
    return (
      <MemberAuthGate
        notice={kickedNotice}
        onApproved={async (session) => {
          rememberSession(session);
          await radio.powerOnMember(session);
        }}
        onAdminPin={async (callsign, pin) => {
          rememberAdminPin(pin);
          return radio.powerOn(callsign, pin, "", true);
        }}
      />
    );
  }

  return (
    <div
      className={
        nightMode
          ? "radio-night min-h-dvh bg-background text-foreground"
          : "min-h-dvh bg-background text-foreground"
      }
    >
      {sending ? <TransmitBanner callsign={radio.callsign ?? "เครื่องนี้"} /> : null}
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
              {radio.powered ? "ปิดวิทยุ" : "เข้าสู่ระบบวิทยุ"}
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
                <img
                  src="/logo-128.webp?v=3"
                  srcSet="/logo-128.webp?v=3 1x, /logo-256.webp?v=3 2x, /logo-512.webp?v=3 3x"
                  alt=""
                  className="h-10 w-auto shrink-0 object-contain lg:hidden"
                />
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
                    className={`size-2 rounded-full ${radio.connection === "connected" ? "bg-status-good" : "bg-status-warning"}`}
                    aria-hidden="true"
                  />
                  {radioConnectionLabel(radio.connection)}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={nightMode ? "ใช้ธีมกลางวัน" : "ใช้ธีมกลางคืน"}
                  onClick={() => toggleNight(!nightMode)}
                >
                  {nightMode ? <Sun /> : <Moon />}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="การแจ้งเตือน"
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
          <main
            className={`mx-auto max-w-[1120px] pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))] sm:pl-[max(1.5rem,env(safe-area-inset-left,0px))] sm:pr-[max(1.5rem,env(safe-area-inset-right,0px))] xl:pl-[max(2.5rem,env(safe-area-inset-left,0px))] xl:pr-[max(2.5rem,env(safe-area-inset-right,0px))] ${view === "radio" ? "pb-36 pt-3 lg:pb-10 lg:pt-8" : "pb-28 pt-6 sm:pt-8 lg:pb-10"}`}
          >
            {needsSetup ? <SetupBanner /> : null}
            <AnnounceInbox token={radio.sessionToken} identity={radio.callsign} />
            {view === "radio" ? (
              <RadioPanel
                canTransmit={onWsTransport ? panelPtt : radio.canTransmit}
                pttEnabled={panelPtt}
                busyMessage={panelBusy}
                connection={radio.connection}
                powered={radio.powered}
                transmitting={sending}
                participantCount={onWsTransport ? backup.members.length : radio.participantCount}
                activeSpeaker={radio.activeSpeaker}
                callsign={radio.callsign}
                token={radio.sessionToken}
                statusMessage={userFacingStatusMessage({ isAdmin: radio.isAdmin, linkUp: onWsTransport ? backupReady : radio.connection === "connected", statusMessage: radio.statusMessage })}
                transportLabel={radio.isAdmin && radio.powered ? transport.label : null}
                linkUp={onWsTransport ? backupReady : radio.connection === "connected"}
                onPttHeld={handlePttHeld}
                channel={channel}
                backupEnabled={Boolean(backupUrl)}
                zelloEnabled={Boolean(zelloUrl)}
                backupStatus={
                  onWsTransport
                    ? backupStatusLabel(backup.status)
                    : channel === "zello"
                      ? zelloStatusText(zello, Boolean(zelloUrl))
                      : null
                }
                meterLevels={meterLevels}
                onChannel={selectChannel}
                onPower={togglePower}
                onSignOut={() => {
                  void logoutMember();
                  void radio.signOut();
                }}
                iosNote={iosNote}
                onChannels={() => setView("channels")}
                voxEnabled={vox.enabled}
                onToggleVox={() => updateVox({ ...vox, enabled: !vox.enabled })}
                chatUnread={chat.unread}
                onOpenChat={() => setChatOpen(true)}
              />
            ) : null}
            {view === "channels" ? (
              <ChannelsPanel
                connection={radio.connection}
                channel={channel}
                backupEnabled={Boolean(backupUrl)}
                backupStatus={
                  backupUrl
                    ? backup.status === "idle"
                      ? "ยังไม่ได้เชื่อมต่อ"
                      : backupStatusLabel(backup.status)
                    : "ยังไม่ได้ตั้งค่า"
                }
                zelloEnabled={Boolean(zelloUrl)}
                zelloStatus={zelloStatusText(zello, Boolean(zelloUrl))}
                onSelect={(next) => {
                  selectChannel(next);
                  setView("radio");
                }}
              />
            ) : null}
            {view === "activity" ? (
              <ActivityPanel
                {...(radio.isAdmin
                  ? { dispatch: {
                        token: radio.sessionToken,
                        online: onWsTransport ? backupReady : radio.connection === "connected",
                        participantCount: onWsTransport ? backup.members.length : radio.participantCount,
                        activeSpeaker: onWsTransport ? backup.busy : radio.activeSpeaker,
                        transmitting: sending,
                        callsign: radio.callsign,
                        channel: dispatchChannel,
                        meterLevels,
                        onBroadcastAnnounce: (input) => {
                          dispatchRef.current.sendPayload({
                            t: "announce",
                            id: input.id,
                            from: input.from,
                            text: input.text,
                            priority: input.priority,
                            at: input.at,
                            ...(input.lat != null && input.lng != null ? { lat: input.lat, lng: input.lng } : {}),
                          });
                        },
                      } }
                    : {})}
              />
            ) : null}
            {view === "personnel" ? (
              <PersonnelPanel
                members={onWsTransport ? backup.members : radio.members}
                canKick={radio.isAdmin}
                token={radio.sessionToken}
                onKick={async (identity) => {
                  const response = await fetch("/api/radio-admin", {
                    method: "POST",
                    credentials: "include",
                    headers: { accept: "application/json", "content-type": "application/json" },
                    body: JSON.stringify({
                      action: "kick",
                      callsign: identity,
                      token: radio.adminToken,
                    }),
                  });
                  const body = (await response.json()) as { ok?: boolean };
                  if (!body.ok) throw new Error("kick");
                }}
              />
            ) : null}
            {view === "profile" ? (
              <ProfilePanel token={radio.sessionToken} identity={radio.callsign} isAdmin={radio.isAdmin} />
            ) : null}
            {radio.isAdmin && pendingMembers > 0 && view !== "admin" ? (
              <button
                type="button"
                className="fixed right-4 top-20 z-40 rounded-full bg-radio-red px-3 py-1 text-xs font-bold text-white"
                onClick={() => setView("admin")}
              >
                รออนุมัติ {pendingMembers}
              </button>
            ) : null}
            {view === "settings" ? (
              <SettingsPanel
                volume={volume}
                onVolumeChange={setVolume}
                noiseSuppression={noiseSuppression}
                onNoiseChange={setNoiseSuppression}
                nightMode={nightMode}
                onNightChange={toggleNight}
                connection={radio.connection}
                powered={radio.powered}
                onLogin={togglePower}
                isAdmin={radio.isAdmin}
                onAdmin={() => setView("admin")}
                startTone={startTone}
                endTone={endTone}
                onToneChange={(kind: ToneKind, next: ToneSettings) => {
                  if (kind === "start") setStartTone(next);
                  else setEndTone(next);
                  writeToneSettings(kind, next);
                }}
                vox={vox}
                onVoxChange={updateVox}
                workerUrl={backupUrl}
                liveKitToken={radio.sessionToken}
                hardwarePtt={hardwarePtt}
              />
            ) : null}
            {view === "admin" ? (
              <div className="space-y-6">
                <AdminMembersPanel adminToken={radio.adminToken} />
                <AdminPanel adminToken={radio.adminToken} />
              </div>
            ) : null}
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
              compact
              onClick={() => {
                setView(item.id);
                setMenuOpen(false);
              }}
            />
          ))}
        </div>
      </nav>
      {chatOpen && radio.sessionToken ? (
        <ChatPanel
          token={radio.sessionToken}
          identity={radio.callsign}
          admin={radio.isAdmin}
          messages={chat.messages}
          pinnedId={chat.pinnedId}
          live={chat.live}
          error={chat.error}
          members={chat.members}
          aiMuted={chat.aiMuted}
          aiThinking={chat.aiThinking}
          aiRequestId={chat.aiRequestId}
          onClose={() => setChatOpen(false)}
          onRefresh={chat.refresh}
        />
      ) : null}
      {showAlert ? (
        <NoticeDialog
          title="ช่องทางฉุกเฉินยังไม่พร้อม"
          description="ระบบรับแจ้งเหตุและส่งสัญญาณฉุกเฉินยังไม่ได้เชื่อมต่อ กรุณาใช้ช่องทางฉุกเฉินของหน่วยงานที่ใช้งานได้จริงในขณะนี้"
          onClose={() => setShowAlert(false)}
        />
      ) : null}
    </div>
  );
}

function BrandBlock() {
  return (
    <div className="flex items-center gap-3 px-2">
      <img
        src="/logo-128.webp?v=3"
        srcSet="/logo-128.webp?v=3 1x, /logo-256.webp?v=3 2x, /logo-512.webp?v=3 3x"
        alt="ตรามูลนิธิเซิ่งหมู่ธารน้ำใจ"
        className="h-12 w-auto shrink-0 object-contain"
      />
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
      <span className={compact ? "max-w-full truncate" : ""}>{compact && "shortLabel" in item && item.shortLabel ? item.shortLabel : item.label}</span>
    </Button>
  );
}


function applyNightClass(night: boolean): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("radio-night", night);
  document.documentElement.classList.toggle("dark", night);
}

function readNight(): boolean {
  if (typeof localStorage === "undefined") return true;
  const value = localStorage.getItem(NIGHT_KEY);
  return value === null || value === "true";
}

function iosDevice(): boolean {
  return (
    /iPad|iPhone|iPod/u.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/u.test(navigator.userAgent))
  );
}
