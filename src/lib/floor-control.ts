import type { RadioConnectionState } from "@/lib/radio-console-state";
import { canTransmitOverRadio } from "@/lib/radio-console-state";
import type { RadioRole } from "@/lib/radio-types";
import { FLOOR_HOLD_MS } from "@/lib/radio-types";

export type FloorTalker = {
  identity: string;
  role: RadioRole;
};

export type FloorDecision =
  { ok: true; holder: string } | { ok: false; error: "busy"; holder: string };

export function chooseFloorHolder(talkers: FloorTalker[]): string | null {
  const priority = talkers.filter((talker) => talker.role === "priority");
  const pool = (priority.length > 0 ? priority : talkers).slice();
  pool.sort((left, right) => left.identity.localeCompare(right.identity));
  return pool[0]?.identity ?? null;
}

export function localMayTransmit(input: {
  pttHeld: boolean;
  connection: RadioConnectionState;
  powered: boolean;
  localIdentity: string;
  localRole: RadioRole;
  localMicLive: boolean;
  remoteTransmitters: FloorTalker[];
}): boolean {
  if (!input.pttHeld || !canTransmitOverRadio(input.connection, input.powered)) return false;
  if (!input.localIdentity) return false;
  const remotes = uniqueTalkers(input.remoteTransmitters, input.localIdentity);
  if (remotes.length === 0) return true;
  const holder = chooseFloorHolder([
    { identity: input.localIdentity, role: input.localRole },
    ...remotes,
  ]);
  return (input.localMicLive || input.localRole === "priority") && holder === input.localIdentity;
}

export function busyIdentity(input: {
  localIdentity: string;
  localRole: RadioRole;
  localMicLive: boolean;
  remoteTransmitters: FloorTalker[];
}): string | null {
  const remotes = uniqueTalkers(input.remoteTransmitters, input.localIdentity);
  if (remotes.length === 0) return null;
  const holder = chooseFloorHolder([
    ...(input.localMicLive ? [{ identity: input.localIdentity, role: input.localRole }] : []),
    ...remotes,
  ]);
  if (!holder || holder === input.localIdentity) return null;
  return holder;
}

export function pttAllowed(input: {
  connected: boolean;
  powered: boolean;
  role: RadioRole;
  busyIdentity: string | null;
  alreadyTransmitting: boolean;
}): boolean {
  if (!input.connected || !input.powered) return false;
  return input.role === "priority" || input.busyIdentity === null || input.alreadyTransmitting;
}

const MIC_MISSING_RELEASE_MS = 2500;

export function shouldReleaseHeldFloor(input: {
  holder: string | null;
  micLive: boolean;
  explicitRelease: boolean;
  disconnected: boolean;
  micMissingSince: number | null;
  now: number;
}): boolean {
  if (!input.holder) return false;
  if (input.explicitRelease || input.disconnected) return true;
  if (input.micLive || input.micMissingSince === null) return false;
  return input.now - input.micMissingSince >= MIC_MISSING_RELEASE_MS;
}

export function decideServerFloor(input: {
  identity: string;
  role: RadioRole;
  current: { identity: string; at: number } | null;
  now: number;
}): FloorDecision {
  const held =
    input.current !== null &&
    input.current.identity !== input.identity &&
    input.now - input.current.at < FLOOR_HOLD_MS;
  if (held && input.role !== "priority" && input.current) {
    return { ok: false, error: "busy", holder: input.current.identity };
  }
  return { ok: true, holder: input.identity };
}

function uniqueTalkers(talkers: FloorTalker[], localIdentity: string): FloorTalker[] {
  const seen = new Set<string>();
  const unique: FloorTalker[] = [];
  for (const talker of talkers) {
    if (!talker.identity || talker.identity === localIdentity || seen.has(talker.identity))
      continue;
    seen.add(talker.identity);
    unique.push(talker);
  }
  return unique;
}
