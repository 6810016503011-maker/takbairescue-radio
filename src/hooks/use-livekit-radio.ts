import { useCallback, useEffect, useRef, useState } from "react";

import { canTransmitOverRadio, type RadioConnectionState } from "@/lib/radio-console-state";
import { mapLiveKitConnection, micEnabledForPtt, radioLoginErrorMessage } from "@/lib/radio-access";
import { requestRadioToken, type RadioTokenSuccess } from "@/lib/request-radio-token";

type LiveKitRoom = import("livekit-client").Room;
type RemoteAudioTrack = {
  kind: string;
  attach: () => HTMLMediaElement;
  detach: () => HTMLMediaElement[];
};

const MIC_DENIED = "ไม่ได้รับอนุญาตให้ใช้ไมโครโฟน จึงรับฟังได้อย่างเดียว";
const CONNECT_FAILED = "เชื่อมต่อระบบวิทยุไม่สำเร็จ";
const LINK_LOST = "การเชื่อมต่อวิทยุขาด";

export function useLiveKitRadio({
  noiseSuppression,
  volume,
}: {
  noiseSuppression: boolean;
  volume: number;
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

  const roomRef = useRef<LiveKitRoom | null>(null);
  const poweredRef = useRef(false);
  const connectionRef = useRef<RadioConnectionState>("offline");
  const liveKitStateRef = useRef("disconnected");
  const pttHeldRef = useRef(false);
  const noiseRef = useRef(noiseSuppression);
  const volumeRef = useRef(clampVolume(volume));
  const closingRef = useRef(false);
  const micChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    noiseRef.current = noiseSuppression;
  }, [noiseSuppression]);

  useEffect(() => {
    volumeRef.current = clampVolume(volume);
    if (typeof document === "undefined") return;
    document.querySelectorAll<HTMLMediaElement>("[data-radio-remote-audio]").forEach((element) => {
      element.volume = volumeRef.current;
    });
  }, [volume]);

  const applySession = useCallback((nextPowered: boolean, liveKitState: string) => {
    poweredRef.current = nextPowered;
    liveKitStateRef.current = liveKitState;
    const nextConnection = mapLiveKitConnection(liveKitState, nextPowered);
    connectionRef.current = nextConnection;
    if (!canTransmitOverRadio(nextConnection, nextPowered)) {
      pttHeldRef.current = false;
    }
    setPowered(nextPowered);
    setConnection(nextConnection);
    enqueueMic(
      micChainRef,
      roomRef,
      pttHeldRef,
      connectionRef,
      poweredRef,
      noiseRef,
      setTransmitting,
      setStatusMessage,
    );
  }, []);

  const refreshParticipants = useCallback((room: LiveKitRoom) => {
    if (room.state !== "connected") {
      setParticipantCount(0);
      return;
    }
    setParticipantCount(room.remoteParticipants.size + 1);
  }, []);

  const powerOff = useCallback(async () => {
    closingRef.current = true;
    pttHeldRef.current = false;
    const room = roomRef.current;
    roomRef.current = null;
    clearRemoteAudio();
    setCallsign(null);
    setParticipantCount(0);
    setActiveSpeaker(null);
    applySession(false, "disconnected");
    try {
      await room?.disconnect();
    } catch (error) {
      console.error(error);
    } finally {
      closingRef.current = false;
    }
  }, [applySession]);

  const powerOn = useCallback(
    async (nextCallsign: string, accessCode: string) => {
      setLoginError(null);
      setStatusMessage(null);
      setPending(true);
      try {
        const result = await requestRadioToken({ callsign: nextCallsign, accessCode });
        if (!result.ok) {
          setLoginError(radioLoginErrorMessage(result.error));
          return false;
        }
        const connected = await connectRoom({
          result,
          roomRef,
          closingRef,
          pttHeldRef,
          noiseRef,
          volumeRef,
          applySession,
          refreshParticipants,
          setCallsign,
          setActiveSpeaker,
          setStatusMessage,
          powerOff,
        });
        if (!connected) {
          setLoginError(CONNECT_FAILED);
          return false;
        }
        const micReady = await primeMicrophone(noiseRef.current);
        if (!micReady) setStatusMessage(MIC_DENIED);
        return true;
      } catch (error) {
        console.error(error);
        setLoginError(CONNECT_FAILED);
        await powerOff();
        return false;
      } finally {
        setPending(false);
      }
    },
    [applySession, powerOff, refreshParticipants],
  );

  const setPttHeld = useCallback((held: boolean) => {
    pttHeldRef.current = held;
    if (held) {
      void roomRef.current?.startAudio().catch(() => undefined);
    }
    enqueueMic(
      micChainRef,
      roomRef,
      pttHeldRef,
      connectionRef,
      poweredRef,
      noiseRef,
      setTransmitting,
      setStatusMessage,
    );
  }, []);

  useEffect(() => {
    const release = () => {
      if (!pttHeldRef.current) return;
      pttHeldRef.current = false;
      enqueueMic(
        micChainRef,
        roomRef,
        pttHeldRef,
        connectionRef,
        poweredRef,
        noiseRef,
        setTransmitting,
        setStatusMessage,
      );
    };
    const onVisibility = () => {
      if (document.visibilityState !== "visible") release();
    };
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", onVisibility);
      closingRef.current = true;
      const room = roomRef.current;
      roomRef.current = null;
      void room?.disconnect();
    };
  }, []);

  return {
    connection,
    powered,
    canTransmit: canTransmitOverRadio(connection, powered),
    transmitting,
    callsign,
    participantCount,
    activeSpeaker,
    loginError,
    statusMessage,
    pending,
    powerOn,
    powerOff,
    setPttHeld,
  };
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

function attachRemoteAudio(track: RemoteAudioTrack, volume: number) {
  if (track.kind !== "audio") return;
  const element = track.attach();
  element.dataset["radioRemoteAudio"] = "true";
  element.autoplay = true;
  element.volume = volume;
  audioRoot().append(element);
}

async function primeMicrophone(noiseSuppression: boolean): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression,
        autoGainControl: true,
      },
    });
    for (const track of stream.getTracks()) track.stop();
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

function enqueueMic(
  micChainRef: { current: Promise<void> },
  roomRef: { current: LiveKitRoom | null },
  pttHeldRef: { current: boolean },
  connectionRef: { current: RadioConnectionState },
  poweredRef: { current: boolean },
  noiseRef: { current: boolean },
  setTransmitting: (value: boolean) => void,
  setStatusMessage: (value: string | null) => void,
) {
  micChainRef.current = micChainRef.current
    .catch(() => undefined)
    .then(async () => {
      const enable = micEnabledForPtt({
        pttHeld: pttHeldRef.current,
        connection: connectionRef.current,
        powered: poweredRef.current,
      });
      setTransmitting(enable);
      const room = roomRef.current;
      if (!room) return;
      try {
        await room.localParticipant.setMicrophoneEnabled(enable, {
          echoCancellation: true,
          noiseSuppression: noiseRef.current,
          autoGainControl: true,
        });
      } catch (error) {
        console.error(error);
        pttHeldRef.current = false;
        setTransmitting(false);
        setStatusMessage(MIC_DENIED);
        if (room.localParticipant.isMicrophoneEnabled) {
          await room.localParticipant.setMicrophoneEnabled(false).catch(() => undefined);
        }
      }
    });
}

async function connectRoom({
  result,
  roomRef,
  closingRef,
  pttHeldRef,
  noiseRef,
  volumeRef,
  applySession,
  refreshParticipants,
  setCallsign,
  setActiveSpeaker,
  setStatusMessage,
  powerOff,
}: {
  result: RadioTokenSuccess;
  roomRef: { current: LiveKitRoom | null };
  closingRef: { current: boolean };
  pttHeldRef: { current: boolean };
  noiseRef: { current: boolean };
  volumeRef: { current: number };
  applySession: (powered: boolean, liveKitState: string) => void;
  refreshParticipants: (room: LiveKitRoom) => void;
  setCallsign: (value: string | null) => void;
  setActiveSpeaker: (value: string | null) => void;
  setStatusMessage: (value: string | null) => void;
  powerOff: () => Promise<void>;
}): Promise<boolean> {
  if (roomRef.current) {
    await powerOff();
  }
  const { Room, RoomEvent } = await import("livekit-client");
  const room = new Room({
    audioCaptureDefaults: {
      echoCancellation: true,
      noiseSuppression: noiseRef.current,
      autoGainControl: true,
    },
    publishDefaults: { stopMicTrackOnMute: false },
  });

  room.on(RoomEvent.ConnectionStateChanged, (state) => {
    if (roomRef.current !== room) return;
    applySession(true, state);
    refreshParticipants(room);
  });
  room.on(RoomEvent.Disconnected, () => {
    if (roomRef.current !== room) return;
    roomRef.current = null;
    clearRemoteAudio();
    const unexpected = !closingRef.current;
    pttHeldRef.current = false;
    setCallsign(null);
    setActiveSpeaker(null);
    applySession(false, "disconnected");
    if (unexpected) setStatusMessage(LINK_LOST);
  });
  room.on(RoomEvent.TrackSubscribed, (track) => {
    attachRemoteAudio(track, volumeRef.current);
  });
  room.on(RoomEvent.TrackUnsubscribed, (track) => {
    for (const element of track.detach()) element.remove();
  });
  room.on(RoomEvent.ParticipantConnected, () => refreshParticipants(room));
  room.on(RoomEvent.ParticipantDisconnected, () => refreshParticipants(room));
  room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
    setActiveSpeaker(speakers[0]?.identity ?? null);
  });

  roomRef.current = room;
  pttHeldRef.current = false;
  setCallsign(result.identity);
  applySession(true, "connecting");
  try {
    await room.connect(result.url, result.token);
    await room.startAudio().catch((error: unknown) => {
      console.error(error);
    });
    applySession(true, room.state);
    refreshParticipants(room);
    return true;
  } catch (error) {
    console.error(error);
    closingRef.current = true;
    roomRef.current = null;
    await room.disconnect().catch(() => undefined);
    closingRef.current = false;
    applySession(false, "disconnected");
    setCallsign(null);
    return false;
  }
}
