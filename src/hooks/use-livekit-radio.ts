import { useCallback, useEffect, useRef, useState } from "react";

import {
  decodeEndOfTransmission,
  encodeEndOfTransmission,
  newTransmission,
  type EndOfTransmission,
} from "@/lib/eot";
import { DISPATCH_DATA_TOPIC, encodeDispatchBytes, type DispatchPayload } from "@/lib/dispatch-protocol";
import { handleIncomingDispatch } from "@/lib/dispatch-client";
import {
  endReplayClip,
  getReplayContext,
  notifyLiveReceive,
  pushReplayPcm,
  startReplayClip,
} from "@/lib/replay-buffer";

import { busyIdentity, localMayTransmit, pttAllowed, type FloorTalker } from "@/lib/floor-control";
import { canTransmitOverRadio, type RadioConnectionState } from "@/lib/radio-console-state";
import { mapLiveKitConnection, micEnabledForPtt, radioLoginErrorMessage } from "@/lib/radio-access";
import {
  RECONNECTING_MESSAGE,
  connectErrorMessage,
  disconnectErrorMessage,
  isFatalAuthError,
  isMinutesQuotaError,
  jwtSecondsLeft,
  reconnectDelayMs,
} from "@/lib/radio-link-errors";
import {
  forgetSession,
  logoutRadioSession,
  readRememberedSession,
  rememberSession,
  requestRadioToken,
  requestRadioTokenWithSession,
  restoreRadioSession,
  type RadioTokenSuccess,
} from "@/lib/request-radio-token";
import type { RadioRole } from "@/lib/radio-types";
import { stepVox, VOX_THRESHOLDS, type VoxMoment, type VoxSettings } from "@/lib/vox";
import { keepAudioContextRunning } from "@/lib/vox-detector";
import { clearActiveIfIdentity, micLive, pickActiveSpeaker } from "@/lib/livekit-talk-state";

type LiveKitRoom = import("livekit-client").Room;
type RemoteAudioTrack = {
  kind: string;
  attach: () => HTMLMediaElement;
  detach: () => HTMLMediaElement[];
  mediaStreamTrack?: MediaStreamTrack;
};
type ParticipantLike = {
  identity: string;
  isLocal: boolean;
  attributes?: Record<string, string>;
  audioLevel?: number;
  trackPublications: Map<string, PublicationLike>;
};
type PublicationLike = {
  source?: unknown;
  isMuted?: boolean;
  track?: { kind?: string; mediaStreamTrack?: MediaStreamTrack; stop?: () => void };
};

export type RadioMemberRole = "admin" | "user" | "zello";

export type RadioMember = {
  identity: string;
  status: "online" | "talking" | "reconnecting";
  /** From server-minted LiveKit token attributes, never from client input. */
  memberRole?: RadioMemberRole;
};

const MIC_DENIED = "ไม่ได้รับอนุญาตให้ใช้ไมโครโฟน จึงรับฟังได้อย่างเดียว";

const LIVEKIT_CONNECT_MS = 5_000;
const QUOTA_KEY = "rescue-radio-quota-until";

function readLocalQuotaUntil(): number {
  if (typeof localStorage === "undefined") return 0;
  const raw = Number(localStorage.getItem(QUOTA_KEY) ?? 0);
  return Number.isFinite(raw) ? raw : 0;
}

function persistQuotaUntil(until: number | null): void {
  if (typeof localStorage === "undefined") return;
  if (until && until > Date.now()) localStorage.setItem(QUOTA_KEY, String(until));
  else localStorage.removeItem(QUOTA_KEY);
}

function reportLinkEvent(event: "minutes_quota" | "livekit_ok", token?: string): void {
  void fetch("/api/health", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ event, ...(token ? { token } : {}) }),
  }).catch(() => undefined);
}

export function useLiveKitRadio({
  noiseSuppression,
  volume,
  preferBackup = false,
  onRemoteTransmissionEnded,
  onKicked,
}: {
  noiseSuppression: boolean;
  volume: number;
  preferBackup?: boolean;
  onRemoteTransmissionEnded?: (event: { identity: string; transmissionId?: string }) => void;
  onKicked?: () => void;
}) {
  const [connection, setConnection] = useState<RadioConnectionState>("offline");
  const [powered, setPowered] = useState(false);
  const [transmitting, setTransmitting] = useState(false);
  const [callsign, setCallsign] = useState<string | null>(null);
  const [participantCount, setParticipantCount] = useState(0);
  const [activeSpeaker, setActiveSpeaker] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [role, setRole] = useState<RadioRole>("regular");
  const [isAdmin, setIsAdmin] = useState(false);
  const [members, setMembers] = useState<RadioMember[]>([]);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [sessionToken, setSessionToken] = useState("");

  const roomRef = useRef<LiveKitRoom | null>(null);
  const poweredRef = useRef(false);
  const connectionRef = useRef<RadioConnectionState>("offline");
  const liveKitStateRef = useRef("disconnected");
  const pttHeldRef = useRef(false);
  const voxLiveRef = useRef(false);
  const noiseRef = useRef(noiseSuppression);
  const volumeRef = useRef(clampVolume(volume));
  const closingRef = useRef(false);
  const micChainRef = useRef<Promise<void>>(Promise.resolve());
  const sessionRef = useRef("");
  const identityRef = useRef({ identity: "", role: "regular" as RadioRole, token: "" });
  const endedRef = useRef(onRemoteTransmissionEnded);
  const kickedRef = useRef(onKicked);
  const transmissionRef = useRef<EndOfTransmission | null>(null);
  const voxSettingsRef = useRef<VoxSettings | null>(null);
  const voxMomentRef = useRef<VoxMoment>({
    transmitting: false,
    loudSince: null,
    quietSince: null,
  });
  const voxHardwareRef = useRef<VoxHardware | null>(null);
  const resultRef = useRef<RadioTokenSuccess | null>(null);
  const reconnectsRef = useRef(0);
  const wantOnRef = useRef(false);
  const preferBackupRef = useRef(preferBackup);
  preferBackupRef.current = preferBackup || readLocalQuotaUntil() > Date.now();
  const lastConnectErrorRef = useRef<unknown>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const requestReconnectRef = useRef<(error?: unknown) => void>(() => undefined);
  endedRef.current = onRemoteTransmissionEnded;
  kickedRef.current = onKicked;

  useEffect(() => {
    noiseRef.current = noiseSuppression;
  }, [noiseSuppression]);

  useEffect(() => {
    volumeRef.current = clampVolume(volume);
    applyRemoteVolume(transmitting, volumeRef.current);
  }, [volume, transmitting]);

  const refreshFloor = useCallback((room: LiveKitRoom | null) => {
    const local = identityRef.current;
    const snapshot = readTransmitters(room);
    const busy = busyIdentity({
      localIdentity: local.identity,
      localRole: local.role,
      localMicLive: snapshot.localMicLive,
      remoteTransmitters: snapshot.remote,
    });
    setBusyMessage(busy ? `ช่องไม่ว่าง · ${busy} กำลังพูด` : null);
  }, []);

  const applySession = useCallback(
    (nextPowered: boolean, liveKitState: string) => {
      poweredRef.current = nextPowered;
      liveKitStateRef.current = liveKitState;
      const nextConnection = mapLiveKitConnection(liveKitState, nextPowered);
      connectionRef.current = nextConnection;
      if (!canTransmitOverRadio(nextConnection, nextPowered)) pttHeldRef.current = false;
      setPowered(nextPowered);
      setConnection(nextConnection);
      enqueueMic({
        micChainRef,
        roomRef,
        pttHeldRef,
        voxLiveRef,
        connectionRef,
        poweredRef,
        noiseRef,
        identityRef,
        transmissionRef,
        setTransmitting,
        setStatusMessage,
        refreshFloor,
      });
    },
    [refreshFloor],
  );

  const refreshParticipants = useCallback((room: LiveKitRoom) => {
    if (room.state !== "connected" && room.state !== "reconnecting") {
      setParticipantCount(0);
      setMembers([]);
      return;
    }
    setParticipantCount(room.remoteParticipants.size + 1);
    const reconnecting = room.state === "reconnecting";
    const people = [room.localParticipant, ...room.remoteParticipants.values()];
    setMembers(
      people
        .map((person) => ({
          identity: person.identity,
          memberRole: memberRoleOf(person),
          status: micLive(person)
            ? "talking"
            : person.isLocal && reconnecting
              ? "reconnecting"
              : "online",
        }))
        .sort((left, right) => left.identity.localeCompare(right.identity)) as RadioMember[],
    );
  }, []);

  const powerOff = useCallback(async () => {
    wantOnRef.current = false;
    if (reconnectTimerRef.current != null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    closingRef.current = true;
    pttHeldRef.current = false;
    voxLiveRef.current = false;
    stopVox(voxHardwareRef);
    const room = roomRef.current;
    roomRef.current = null;
    clearRemoteAudio();
    setCallsign(null);
    setParticipantCount(0);
    setMembers([]);
    setActiveSpeaker(null);
    setRole("regular");
    setIsAdmin(false);
    setSessionToken("");
    setBusyMessage(null);
    identityRef.current = { identity: "", role: "regular", token: "" };
    resultRef.current = null;
    applySession(false, "disconnected");
    try {
      await room?.disconnect();
    } catch (error) {
      console.error(error);
    } finally {
      closingRef.current = false;
    }
  }, [applySession]);

  const connectResult = useCallback(
    async (result: RadioTokenSuccess) => {
      identityRef.current = { identity: result.identity, role: result.role, token: result.token };
      resultRef.current = result;
      setRole(result.role);
      setIsAdmin(result.admin);
      setSessionToken(result.token);
      if (result.session) {
        sessionRef.current = result.session;
        rememberSession(result.session);
      }
      const connectInput = {
        result,
        roomRef,
        closingRef,
        pttHeldRef,
        noiseRef,
        volumeRef,
        applySession,
        refreshParticipants,
        refreshFloor,
        setCallsign,
        setActiveSpeaker,
        setStatusMessage,
        powerOff,
        onEnded: (event: { identity: string; transmissionId?: string }) => endedRef.current?.(event),
        onKicked: () => {
          wantOnRef.current = false;
          forgetSession();
          kickedRef.current?.();
        },
        onConnectFailed: (error: unknown) => {
          lastConnectErrorRef.current = error;
        },
        onUnexpectedDisconnect: (reason: unknown) => {
          lastConnectErrorRef.current = reason;
          requestReconnectRef.current(reason);
        },
      };
      const skipLiveKit = preferBackupRef.current;
      if (skipLiveKit) {
        applySession(true, "disconnected");
        setCallsign(result.identity);
        void primeMicrophone(noiseRef.current).then((micReady) => {
          if (!micReady) setStatusMessage(MIC_DENIED);
        });
        // Do not probe LiveKit while the shared quota flag is set. The Worker
        // probe is the only thing that may clear it.
        return false;
      }
      const connected = await connectRoom(connectInput);
      if (!connected) {
        if (isMinutesQuotaError(lastConnectErrorRef.current)) {
          preferBackupRef.current = true;
          reportLinkEvent("minutes_quota", result.token);
        }
        return false;
      }
      preferBackupRef.current = false;
      const micReady = await primeMicrophone(noiseRef.current);
      if (!micReady) setStatusMessage(MIC_DENIED);
      reconnectsRef.current = 0;
      return true;
    },
    [applySession, powerOff, refreshFloor, refreshParticipants],
  );

  const powerOn = useCallback(
    async (nextCallsign: string, accessCode: string, priorityCode = "", asAdmin = false) => {
      setLoginError(null);
      setStatusMessage(null);
      setPending(true);
      try {
        const result = await requestRadioToken({
          callsign: nextCallsign,
          accessCode,
          priorityCode,
          asAdmin,
        });
        if (!result.ok) {
          setLoginError(radioLoginErrorMessage(result.error));
          return false;
        }
        wantOnRef.current = true;
        const connected = await connectResult(result);
        if (!connected) {
          setStatusMessage(connectErrorMessage(lastConnectErrorRef.current));
          requestReconnectRef.current(lastConnectErrorRef.current);
        }
        return true;
      } catch (error) {
        console.error(error);
        lastConnectErrorRef.current = error;
        wantOnRef.current = true;
        setStatusMessage(connectErrorMessage(error));
        requestReconnectRef.current(error);
        return true;
      } finally {
        setPending(false);
      }
    },
    [connectResult, powerOff],
  );

  const powerOnMember = useCallback(
    async (session: string) => {
      setLoginError(null);
      setStatusMessage(null);
      setPending(true);
      try {
        const result = await requestRadioTokenWithSession(session);
        if (!result.ok) {
          setLoginError(radioLoginErrorMessage(result.error));
          return false;
        }
        rememberSession(result.session ?? session);
        sessionRef.current = result.session ?? session;
        wantOnRef.current = true;
        const connected = await connectResult(result);
        if (!connected) {
          setStatusMessage(connectErrorMessage(lastConnectErrorRef.current));
          requestReconnectRef.current(lastConnectErrorRef.current);
        }
        return true;
      } catch (error) {
        console.error(error);
        lastConnectErrorRef.current = error;
        wantOnRef.current = true;
        setStatusMessage(connectErrorMessage(error));
        requestReconnectRef.current(error);
        return true;
      } finally {
        setPending(false);
      }
    },
    [connectResult],
  );

  const restoreSession = useCallback(async () => {
    const saved = readRememberedSession();
    setPending(true);
    setLoginError(null);
    try {
      if (!saved) return false;
      const result = await restoreRadioSession(saved);
      if (!result.ok) {
        if (isFatalAuthError(result.error)) {
          forgetSession();
          return false;
        }
        wantOnRef.current = true;
        applySession(true, "reconnecting");
        setStatusMessage(connectErrorMessage(result.error));
        requestReconnectRef.current(result.error);
        return true;
      }
      wantOnRef.current = true;
      const connected = await connectResult(result);
      if (!connected) {
        setStatusMessage(connectErrorMessage(lastConnectErrorRef.current));
        requestReconnectRef.current(lastConnectErrorRef.current);
        return true;
      }
      return true;
    } catch (error) {
      console.error(error);
      wantOnRef.current = Boolean(saved);
      if (saved) {
        applySession(true, "reconnecting");
        requestReconnectRef.current(error);
        return true;
      }
      return false;
    } finally {
      setPending(false);
    }
  }, [connectResult]);

  const signOut = useCallback(async () => {
    const saved = sessionRef.current || readRememberedSession();
    forgetSession();
    sessionRef.current = "";
    await logoutRadioSession(saved);
    await powerOff();
  }, [powerOff]);

  const setPttHeld = useCallback(
    (held: boolean) => {
      pttHeldRef.current = held;
      if (!held) voxLiveRef.current = false;
      if (held) void roomRef.current?.startAudio().catch(() => undefined);
      enqueueMic({
        micChainRef,
        roomRef,
        pttHeldRef,
        voxLiveRef,
        connectionRef,
        poweredRef,
        noiseRef,
        identityRef,
        transmissionRef,
        setTransmitting,
        setStatusMessage,
        refreshFloor,
      });
    },
    [refreshFloor],
  );

  const setVox = useCallback(
    (settings: VoxSettings) => {
      voxSettingsRef.current = settings;
      syncVox({
        settings,
        poweredRef,
        connectionRef,
        pttHeldRef,
        voxLiveRef,
        voxMomentRef,
        voxHardwareRef,
        roomRef,
        identityRef,
        noiseRef,
        setStatusMessage,
        enqueue: () =>
          enqueueMic({
            micChainRef,
            roomRef,
            pttHeldRef,
            voxLiveRef,
            connectionRef,
            poweredRef,
            noiseRef,
            identityRef,
            transmissionRef,
            setTransmitting,
            setStatusMessage,
            refreshFloor,
          }),
      });
    },
    [refreshFloor],
  );

  useEffect(() => {
    const release = () => {
      if (!pttHeldRef.current && !voxLiveRef.current) return;
      pttHeldRef.current = false;
      voxLiveRef.current = false;
      stopVox(voxHardwareRef);
      enqueueMic({
        micChainRef,
        roomRef,
        pttHeldRef,
        voxLiveRef,
        connectionRef,
        poweredRef,
        noiseRef,
        identityRef,
        transmissionRef,
        setTransmitting,
        setStatusMessage,
        refreshFloor,
      });
    };
    const onVisibility = () => {
      if (document.visibilityState !== "visible") release();
      else void roomRef.current?.startAudio().catch(() => undefined);
    };
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", onVisibility);
      closingRef.current = true;
      stopVox(voxHardwareRef);
      const room = roomRef.current;
      roomRef.current = null;
      void room?.disconnect();
    };
  }, [refreshFloor]);


  const scheduleReconnect = useCallback(
    (error?: unknown) => {
      if (!wantOnRef.current || closingRef.current) return;
      if (preferBackupRef.current) return;
      if (roomRef.current && liveKitStateRef.current === "connected") return;
      if (reconnectTimerRef.current != null) return;
      const attempt = reconnectsRef.current;
      const reason = error ?? lastConnectErrorRef.current;
      const delay = reconnectDelayMs(attempt, reason);
      reconnectsRef.current = attempt + 1;
      applySession(true, "reconnecting");
      setStatusMessage(delay >= 15 * 60 * 1000 ? disconnectErrorMessage(reason) : RECONNECTING_MESSAGE);
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        void (async () => {
          if (!wantOnRef.current || closingRef.current) return;
          const saved = sessionRef.current || readRememberedSession();
          const cached = resultRef.current;
          let ok = false;
          if (cached && jwtSecondsLeft(cached.token) > 600) {
            ok = await connectResult(cached);
          } else if (saved) {
            const result = await restoreRadioSession(saved);
            if (result.ok) ok = await connectResult(result);
          }
          if (ok) {
            setLoginError(null);
            setStatusMessage(null);
            return;
          }
          setStatusMessage(disconnectErrorMessage(lastConnectErrorRef.current));
          scheduleReconnect(lastConnectErrorRef.current);
        })();
      }, delay);
    },
    [applySession, connectResult],
  );
  requestReconnectRef.current = scheduleReconnect;

  useEffect(() => {
    preferBackupRef.current = preferBackup || readLocalQuotaUntil() > Date.now();
    if (preferBackupRef.current || !wantOnRef.current || roomRef.current || !resultRef.current) return;
    // Server cleared the quota flag: start LiveKit beside the working backup (make-before-break).
    void connectResult(resultRef.current);
  }, [preferBackup, connectResult]);

  useEffect(() => {
    const onOnline = () => {
      if (!wantOnRef.current || roomRef.current) return;
      if (reconnectTimerRef.current != null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      requestReconnectRef.current(lastConnectErrorRef.current);
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (!wantOnRef.current) return;
      const saved = sessionRef.current || readRememberedSession();
      if (!saved) return;
      const left = jwtSecondsLeft(identityRef.current.token);
      if (left > 20 * 60) return;
      void restoreRadioSession(saved).then((result) => {
        if (!result.ok) {
          if (isFatalAuthError(result.error)) forgetSession();
          return;
        }
        identityRef.current = { identity: result.identity, role: result.role, token: result.token };
        resultRef.current = result;
        setSessionToken(result.token);
        if (result.session) {
          sessionRef.current = result.session;
          rememberSession(result.session);
        }
      });
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const getMeterTracks = useCallback(() => readMeterTracks(roomRef.current), []);

  const snapshot = readTransmitters(roomRef.current);
  const pttEnabled = pttAllowed({
    connected: connection === "connected",
    powered,
    role,
    busyIdentity: busyMessage ? "busy" : null,
    alreadyTransmitting: transmitting,
  });

  const sendDispatch = useCallback((payload: DispatchPayload) => {
    const room = roomRef.current;
    if (!room) return;
    const encoded = encodeDispatchBytes(payload);
    const bytes = new Uint8Array(encoded.byteLength);
    bytes.set(encoded);
    void room.localParticipant.publishData(bytes, {
      reliable: true,
      topic: DISPATCH_DATA_TOPIC,
    }).catch((error: unknown) => console.error(error));
  }, []);

  return {
    connection,
    powered,
    canTransmit: canTransmitOverRadio(connection, powered),
    pttEnabled,
    transmitting,
    callsign,
    participantCount,
    activeSpeaker,
    loginError,
    statusMessage,
    pending,
    role,
    isAdmin,
    members,
    busyMessage,
    adminToken: isAdmin ? sessionToken : "",
    sessionToken,
    powerOn,
    powerOnMember,
    powerOff,
    restoreSession,
    signOut,
    setPttHeld,
    sendDispatch,
    setVox,
    getMeterTracks,
    localMicLive: snapshot.localMicLive,
  };
}

/** Role shown under a member's name. Admin comes from the token attribute the server sets on PIN login. */
export function memberRoleOf(person: {
  identity: string;
  name?: string;
  attributes?: Record<string, string>;
}): RadioMemberRole {
  const attributes = person.attributes ?? {};
  if (attributes["radioAdmin"] === "1") return "admin";
  if (!("radioRole" in attributes) && (person.name === "Zello" || person.identity === "Zello")) {
    return "zello";
  }
  return "user";
}

/** Live audio tracks for the RX/TX meters: what is being played and what is being sent. */
function readMeterTracks(room: LiveKitRoom | null): {
  rx: MediaStreamTrack[];
  tx: MediaStreamTrack[];
} {
  if (!room) return { rx: [], tx: [] };
  const rx: MediaStreamTrack[] = [];
  for (const participant of room.remoteParticipants.values()) {
    for (const publication of participant.trackPublications.values()) {
      const track = publication.track?.mediaStreamTrack;
      if (publication.kind !== "audio" || publication.isMuted || !track) continue;
      rx.push(track);
    }
  }
  const tx: MediaStreamTrack[] = [];
  for (const publication of room.localParticipant.trackPublications.values()) {
    const track = publication.track?.mediaStreamTrack;
    if (publication.kind !== "audio" || publication.isMuted || !track) continue;
    tx.push(track);
  }
  return { rx, tx };
}

function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 1;
  return Math.min(1, Math.max(0, volume / 100));
}

function audioRoot(): HTMLElement {
  const existing = document.getElementById("radio-remote-audio");
  if (existing) return existing;
  const root = document.createElement("div");
  root.id = "radio-remote-audio";
  root.hidden = true;
  document.body.append(root);
  return root;
}

function clearRemoteAudio() {
  if (typeof document === "undefined") return;
  document.getElementById("radio-remote-audio")?.replaceChildren();
}

function applyRemoteVolume(transmitting: boolean, volume: number) {
  if (typeof document === "undefined") return;
  document.querySelectorAll<HTMLMediaElement>("[data-radio-remote-audio]").forEach((element) => {
    element.volume = transmitting ? 0 : volume;
  });
}

function attachRemoteAudio(track: RemoteAudioTrack, volume: number, transmitting: boolean, speaker?: string) {
  if (track.kind !== "audio") return;
  const element = track.attach();
  element.dataset["radioRemoteAudio"] = "true";
  element.autoplay = true;
  element.volume = transmitting ? 0 : volume;
  audioRoot().append(element);
  tapRemoteReplay(track, speaker);
}

const replayTaps: AudioNode[] = [];

function tapRemoteReplay(track: RemoteAudioTrack, speaker?: string): void {
  try {
    const mediaTrack = track.mediaStreamTrack;
    if (!mediaTrack) return;
    const ctx = getReplayContext();
    const source = ctx.createMediaStreamSource(new MediaStream([mediaTrack]));
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    processor.onaudioprocess = (event) => {
      pushReplayPcm(event.inputBuffer.getChannelData(0), ctx.sampleRate, speaker);
    };
    source.connect(processor);
    processor.connect(gain);
    gain.connect(ctx.destination);
    replayTaps.push(source, processor, gain);
  } catch (error) {
    console.error(error);
  }
}

async function primeMicrophone(noiseSuppression: boolean): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression, autoGainControl: true },
    });
    for (const track of stream.getTracks()) track.stop();
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

function enqueueMic(input: {
  micChainRef: { current: Promise<void> };
  roomRef: { current: LiveKitRoom | null };
  pttHeldRef: { current: boolean };
  voxLiveRef: { current: boolean };
  connectionRef: { current: RadioConnectionState };
  poweredRef: { current: boolean };
  noiseRef: { current: boolean };
  identityRef: { current: { identity: string; role: RadioRole; token: string } };
  transmissionRef: { current: EndOfTransmission | null };
  setTransmitting: (value: boolean) => void;
  setStatusMessage: (value: string | null) => void;
  refreshFloor: (room: LiveKitRoom | null) => void;
}) {
  input.micChainRef.current = input.micChainRef.current
    .catch(() => undefined)
    .then(async () => {
      const room = input.roomRef.current;
      const local = input.identityRef.current;
      const snapshot = readTransmitters(room);
      const wantsMic = input.pttHeldRef.current || input.voxLiveRef.current;
      const allowed = localMayTransmit({
        pttHeld: wantsMic,
        connection: input.connectionRef.current,
        powered: input.poweredRef.current,
        localIdentity: local.identity,
        localRole: local.role,
        localMicLive: snapshot.localMicLive,
        remoteTransmitters: snapshot.remote,
      });
      if (!allowed) {
        input.pttHeldRef.current = false;
        input.voxLiveRef.current = false;
      }
      const enable = micEnabledForPtt({
        pttHeld: allowed && wantsMic,
        connection: input.connectionRef.current,
        powered: input.poweredRef.current,
      });
      input.refreshFloor(room);
      input.setTransmitting(enable);
      if (!room) return;
      try {
        const wasLive = snapshot.localMicLive;
        await room.localParticipant.setMicrophoneEnabled(enable, {
          echoCancellation: true,
          noiseSuppression: input.noiseRef.current,
          autoGainControl: true,
        });
        if (enable && !wasLive) input.transmissionRef.current = newTransmission(local.identity);
        if (!enable && wasLive) await publishEnd(room, input.transmissionRef);
        if (enable && local.role === "priority") {
          void fetch("/api/radio-floor", {
            method: "POST",
            credentials: "include",
            headers: { accept: "application/json", "content-type": "application/json" },
            body: JSON.stringify({ token: local.token, identity: local.identity }),
          }).catch(() => undefined);
        }
      } catch (error) {
        console.error(error);
        input.pttHeldRef.current = false;
        input.voxLiveRef.current = false;
        input.setTransmitting(false);
        input.setStatusMessage(MIC_DENIED);
        if (room.localParticipant.isMicrophoneEnabled) {
          await room.localParticipant.setMicrophoneEnabled(false).catch(() => undefined);
        }
      }
    });
}

async function publishEnd(
  room: LiveKitRoom,
  transmissionRef: { current: EndOfTransmission | null },
): Promise<void> {
  const event = transmissionRef.current;
  transmissionRef.current = null;
  if (!event) return;
  try {
    const encoded = encodeEndOfTransmission(event);
    const payload = new Uint8Array(encoded.byteLength);
    payload.set(encoded);
    await room.localParticipant.publishData(payload, {
      reliable: true,
      topic: "eot",
    });
  } catch (error) {
    console.error(error);
  }
}

async function connectRoom(input: {
  result: RadioTokenSuccess;
  roomRef: { current: LiveKitRoom | null };
  closingRef: { current: boolean };
  pttHeldRef: { current: boolean };
  noiseRef: { current: boolean };
  volumeRef: { current: number };
  applySession: (powered: boolean, liveKitState: string) => void;
  refreshParticipants: (room: LiveKitRoom) => void;
  refreshFloor: (room: LiveKitRoom | null) => void;
  setCallsign: (value: string | null) => void;
  setActiveSpeaker: (value: string | null | ((current: string | null) => string | null)) => void;
  setStatusMessage: (value: string | null) => void;
  powerOff: () => Promise<void>;
  onEnded: (event: { identity: string; transmissionId?: string }) => void;
  onKicked: () => void;
  onConnectFailed: (error: unknown) => void;
  onUnexpectedDisconnect: (reason: unknown) => void;
}): Promise<boolean> {
  if (input.roomRef.current) {
    const previous = input.roomRef.current;
    input.roomRef.current = null;
    try {
      await previous.disconnect();
    } catch {
      /* replace the room without logging the user out */
    }
  }
  const { DisconnectReason, Room, RoomEvent, Track } = await import("livekit-client");
  const room = new Room({
    audioCaptureDefaults: {
      echoCancellation: true,
      noiseSuppression: input.noiseRef.current,
      autoGainControl: true,
    },
    stopLocalTrackOnUnpublish: true,
    publishDefaults: { stopMicTrackOnMute: true },
  });
  const same = () => input.roomRef.current === room;
  room.on(RoomEvent.ConnectionStateChanged, (state) => {
    if (!same()) return;
    input.applySession(true, state);
    input.refreshParticipants(room);
  });
  room.on(RoomEvent.Disconnected, (reason) => {
    if (!same()) return;
    if (reason === DisconnectReason.PARTICIPANT_REMOVED) {
      input.onKicked();
      void input.powerOff();
      return;
    }
    input.roomRef.current = null;
    clearRemoteAudio();
    input.pttHeldRef.current = false;
    if (input.closingRef.current) {
      input.setCallsign(null);
      input.setActiveSpeaker(null);
      input.applySession(false, "disconnected");
      return;
    }
    input.setStatusMessage(disconnectErrorMessage(reason));
    input.applySession(true, "reconnecting");
    input.onUnexpectedDisconnect(reason);
  });
  room.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
    attachRemoteAudio(track, input.volumeRef.current, false, participant.identity);
    if (!participant.isLocal && track.kind === "audio") {
      notifyLiveReceive(true);
      startReplayClip(participant.identity);
    }
    input.refreshFloor(room);
    input.refreshParticipants(room);
  });
  room.on(RoomEvent.TrackUnsubscribed, (track, publication, participant) => {
    for (const element of track.detach()) element.remove();
    if (publication.source === Track.Source.Microphone && !participant.isLocal) {
      endReplayClip();
      notifyLiveReceive(false);
      input.onEnded({ identity: participant.identity });
      input.setActiveSpeaker((current) => clearActiveIfIdentity(current, participant.identity));
    }
    input.refreshFloor(room);
    input.refreshParticipants(room);
  });
  room.on(RoomEvent.TrackMuted, (publication, participant) => {
    if (publication.source === Track.Source.Microphone && !participant.isLocal) {
      endReplayClip();
      notifyLiveReceive(false);
      input.onEnded({ identity: participant.identity });
      input.setActiveSpeaker((current) => clearActiveIfIdentity(current, participant.identity));
    }
    input.refreshFloor(room);
    input.refreshParticipants(room);
  });
  room.on(RoomEvent.TrackUnmuted, (publication, participant) => {
    if (publication.source === Track.Source.Microphone && !participant.isLocal) {
      notifyLiveReceive(true);
      startReplayClip(participant.identity);
    }
    input.refreshFloor(room);
    input.refreshParticipants(room);
  });
  room.on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
    if (topic === DISPATCH_DATA_TOPIC) {
      handleIncomingDispatch(payload);
      return;
    }
    if (topic && topic !== "eot") return;
    const event = decodeEndOfTransmission(payload);
    if (!event) return;
    if (participant && participant.identity !== event.identity) return;
    if (event.identity === input.result.identity) return;
    input.onEnded(event);
    input.refreshFloor(room);
  });
  room.on(RoomEvent.ParticipantConnected, () => input.refreshParticipants(room));
  room.on(RoomEvent.ParticipantDisconnected, (participant) => {
    endReplayClip();
    notifyLiveReceive(false);
    input.onEnded({ identity: participant.identity });
    input.setActiveSpeaker((current) => clearActiveIfIdentity(current, participant.identity));
    input.refreshParticipants(room);
    input.refreshFloor(room);
  });
  room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
    input.setActiveSpeaker(pickActiveSpeaker(speakers));
    input.refreshParticipants(room);
  });

  input.roomRef.current = room;
  input.pttHeldRef.current = false;
  input.setCallsign(input.result.identity);
  input.applySession(true, "connecting");
  try {
    const connectAttempt = room.connect(input.result.url, input.result.token);
    const timeout = new Promise<never>((_, reject) => {
      window.setTimeout(() => reject(new Error("livekit_connect_timeout")), LIVEKIT_CONNECT_MS);
    });
    await Promise.race([connectAttempt, timeout]);
    await room.startAudio().catch((error: unknown) => {
      console.error(error);
    });
    input.applySession(true, room.state);
    input.refreshParticipants(room);
    input.refreshFloor(room);
    return true;
  } catch (error) {
    console.error(error);
    input.onConnectFailed(error);
    input.closingRef.current = true;
    input.roomRef.current = null;
    await room.disconnect().catch(() => undefined);
    input.closingRef.current = false;
    input.applySession(true, "disconnected");
    return false;
  }
}

function readTransmitters(room: LiveKitRoom | null): {
  localMicLive: boolean;
  remote: FloorTalker[];
} {
  if (!room) return { localMicLive: false, remote: [] };
  const remote: FloorTalker[] = [];
  for (const participant of room.remoteParticipants.values()) {
    if (!micLive(participant)) continue;
    remote.push({
      identity: participant.identity,
      role: participant.attributes?.["radioRole"] === "priority" ? "priority" : "regular",
    });
  }
  return { localMicLive: micLive(room.localParticipant), remote };
}

type VoxHardware = {
  stream: MediaStream;
  context: AudioContext;
  timer: number;
  unlock: () => void;
};

function syncVox(input: {
  settings: VoxSettings;
  poweredRef: { current: boolean };
  connectionRef: { current: RadioConnectionState };
  pttHeldRef: { current: boolean };
  voxLiveRef: { current: boolean };
  voxMomentRef: { current: VoxMoment };
  voxHardwareRef: { current: VoxHardware | null };
  roomRef: { current: LiveKitRoom | null };
  identityRef: { current: { identity: string; role: RadioRole; token: string } };
  noiseRef: { current: boolean };
  setStatusMessage: (value: string | null) => void;
  enqueue: () => void;
}) {
  const active =
    input.settings.enabled &&
    input.poweredRef.current &&
    input.connectionRef.current === "connected" &&
    (typeof document === "undefined" || document.visibilityState === "visible");
  if (!active) {
    const wasLive = input.voxLiveRef.current;
    input.voxLiveRef.current = false;
    input.voxMomentRef.current = { transmitting: false, loudSince: null, quietSince: null };
    stopVox(input.voxHardwareRef);
    if (wasLive && !input.pttHeldRef.current) input.enqueue();
    return;
  }
  if (input.voxHardwareRef.current) return;
  void startVox(input);
}

async function startVox(input: Parameters<typeof syncVox>[0]): Promise<void> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: input.noiseRef.current,
        autoGainControl: true,
      },
    });
  } catch (error) {
    console.error(error);
    input.setStatusMessage(MIC_DENIED);
    return;
  }
  const context = new AudioContext();
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  if (input.settings.voiceFilter) {
    const filter = context.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1000;
    filter.Q.value = 0.33;
    source.connect(filter);
    filter.connect(analyser);
  } else {
    source.connect(analyser);
  }
  const timer = window.setInterval(() => {
    if (input.pttHeldRef.current) {
      input.voxMomentRef.current = { transmitting: false, loudSince: null, quietSince: null };
      return;
    }
    const snapshot = readTransmitters(input.roomRef.current);
    // A suspended AudioContext (reload without a tap) freezes the analyser at silence.
    if (context.state === "suspended") void context.resume().catch(() => undefined);
    const level =
      snapshot.remote.length > 0 || context.state !== "running" ? 0 : analyserLevel(analyser);
    const local = input.identityRef.current;
    const canTransmit = localMayTransmit({
      pttHeld: true,
      connection: input.connectionRef.current,
      powered: input.poweredRef.current,
      localIdentity: local.identity,
      localRole: local.role,
      localMicLive: snapshot.localMicLive,
      remoteTransmitters: snapshot.remote,
    });
    const next = stepVox(input.voxMomentRef.current, {
      now: Date.now(),
      level,
      threshold: VOX_THRESHOLDS[input.settings.sensitivity],
      activationMs: input.settings.activationMs,
      deactivationMs: input.settings.deactivationMs,
      canTransmit,
    });
    const changed = next.transmitting !== input.voxLiveRef.current;
    input.voxMomentRef.current = next;
    if (changed) {
      input.voxLiveRef.current = next.transmitting;
      input.enqueue();
    }
  }, 50);
  const unlock = keepAudioContextRunning(context);
  input.voxHardwareRef.current = { stream, context, timer, unlock };
  void context.resume().catch(() => undefined);
}

function stopVox(ref: { current: VoxHardware | null }): void {
  const hardware = ref.current;
  if (!hardware) return;
  ref.current = null;
  window.clearInterval(hardware.timer);
  hardware.unlock();
  for (const track of hardware.stream.getTracks()) track.stop();
  void hardware.context.close();
}

function analyserLevel(analyser: AnalyserNode): number {
  const samples = new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(samples);
  let total = 0;
  for (const sample of samples) {
    const centered = (sample - 128) / 128;
    total += centered * centered;
  }
  return Math.sqrt(total / samples.length);
}
