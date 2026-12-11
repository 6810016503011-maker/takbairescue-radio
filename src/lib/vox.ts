export type VoxSensitivity = "high" | "medium" | "low" | "extreme";

export type VoxSettings = {
  enabled: boolean;
  sensitivity: VoxSensitivity;
  voiceFilter: boolean;
  activationMs: number;
  deactivationMs: number;
};

export type VoxMoment = {
  transmitting: boolean;
  loudSince: number | null;
  quietSince: number | null;
};

export const VOX_THRESHOLDS: Record<VoxSensitivity, number> = {
  high: 0.03,
  medium: 0.06,
  low: 0.1,
  extreme: 0.18,
};

export const DEFAULT_VOX: VoxSettings = {
  enabled: false,
  sensitivity: "medium",
  voiceFilter: true,
  activationMs: 200,
  deactivationMs: 800,
};

export function idleVox(): VoxMoment {
  return { transmitting: false, loudSince: null, quietSince: null };
}

export function isVoxSensitivity(value: unknown): value is VoxSensitivity {
  return value === "high" || value === "medium" || value === "low" || value === "extreme";
}

export function clampVoxMs(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.round(numeric)));
}

export function parseVoxSettings(raw: string | null): VoxSettings {
  if (!raw) return { ...DEFAULT_VOX };
  try {
    const parsed = JSON.parse(raw) as Partial<VoxSettings>;
    return {
      enabled: parsed.enabled === true,
      sensitivity: isVoxSensitivity(parsed.sensitivity)
        ? parsed.sensitivity
        : DEFAULT_VOX.sensitivity,
      voiceFilter: parsed.voiceFilter !== false,
      activationMs: clampVoxMs(parsed.activationMs, 50, 1500, DEFAULT_VOX.activationMs),
      deactivationMs: clampVoxMs(parsed.deactivationMs, 200, 3000, DEFAULT_VOX.deactivationMs),
    };
  } catch {
    return { ...DEFAULT_VOX };
  }
}

export function stepVox(
  previous: VoxMoment,
  input: {
    now: number;
    level: number;
    threshold: number;
    activationMs: number;
    deactivationMs: number;
    canTransmit: boolean;
  },
): VoxMoment {
  if (!input.canTransmit) return idleVox();
  if (input.level >= input.threshold) {
    const loudSince = previous.loudSince ?? input.now;
    const open = previous.transmitting || input.now - loudSince >= input.activationMs;
    return { transmitting: open, loudSince, quietSince: null };
  }
  if (!previous.transmitting) return idleVox();
  const quietSince = previous.quietSince ?? input.now;
  if (input.now - quietSince >= input.deactivationMs) return idleVox();
  return { transmitting: true, loudSince: null, quietSince };
}
