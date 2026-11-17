export type RadioRole = "regular" | "priority";

export type TalkPhase = "start" | "end";

export type TalkEvent = {
  at: string;
  callsign: string;
  phase: TalkPhase;
};

export type HashedSecret = {
  hash: string;
  salt: string;
};

export type StoredRadioConfig = {
  livekitUrl: string;
  apiKey: string;
  apiSecret: string;
  accessCode: HashedSecret;
  priorityCode: HashedSecret | null;
  adminPin: HashedSecret;
  room: string;
};

export type RadioSessionRecord = {
  identity: string;
  role: RadioRole;
  admin: boolean;
  expiresAt: number;
};

export type FloorRecord = {
  identity: string;
  role: RadioRole;
  at: number;
};

/** Remote radio power command for the native app (keyed by callsign, or "*" for every device). */
export type PowerRecord = {
  power: "on" | "off";
  id: string;
  at: number;
};

export type RadioState = {
  config: StoredRadioConfig | null;
  personal: Record<string, HashedSecret>;
  banned: string[];
  history: TalkEvent[];
  sessions: Record<string, RadioSessionRecord>;
  floor: FloorRecord | null;
  sharedCodeEnabled: boolean;
  /** Optional: only the native Android app reads this (web ignores it). */
  control?: Record<string, PowerRecord>;
};

export const CONTROL_LIMIT = 300;
export const BAN_LIST_LIMIT = 200;
export const HISTORY_LIMIT = 100;
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const FLOOR_HOLD_MS = 15_000;
export const MIN_ADMIN_PIN_LENGTH = 10;
export const MIN_TEAM_CODE_LENGTH = 4;
export const MIN_PRIORITY_CODE_LENGTH = 4;

export function emptyRadioState(): RadioState {
  return {
    config: null,
    personal: {},
    banned: [],
    history: [],
    sessions: {},
    floor: null,
    sharedCodeEnabled: true,
  };
}
