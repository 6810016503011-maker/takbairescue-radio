export type GeoFix = { lat: number; lng: number; at: number };

let lastFix: GeoFix | null = null;
let watchId: number | null = null;

export function peekLastFix(): GeoFix | null {
  return lastFix;
}

export function rememberFix(lat: number, lng: number): GeoFix {
  lastFix = { lat, lng, at: Date.now() };
  return lastFix;
}

export type LocationPermission = "granted" | "denied" | "prompt" | "unsupported";

export async function readLocationPermission(): Promise<LocationPermission> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return "unsupported";
  const permissions = navigator.permissions;
  if (!permissions?.query) return "prompt";
  try {
    const status = await permissions.query({ name: "geolocation" as PermissionName });
    if (status.state === "granted" || status.state === "denied" || status.state === "prompt") {
      return status.state;
    }
    return "prompt";
  } catch {
    return "prompt";
  }
}

/** Prompts the user. Never throws. */
export async function requestLocationPermission(): Promise<LocationPermission> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return "unsupported";
  const existing = await readLocationPermission();
  if (existing === "granted") {
    void refreshFix(2500);
    return "granted";
  }
  const fix = await refreshFix(4000);
  if (fix) return "granted";
  const after = await readLocationPermission();
  return after === "granted" ? "granted" : after === "unsupported" ? "unsupported" : "denied";
}

/** Fresh fix with a short timeout. Updates last-known. Never throws. */
export function refreshFix(timeoutMs = 2500): Promise<GeoFix | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(lastFix);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (fix: GeoFix | null) => {
      if (settled) return;
      settled = true;
      resolve(fix);
    };
    const timer = window.setTimeout(() => finish(lastFix), timeoutMs);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        window.clearTimeout(timer);
        finish(rememberFix(position.coords.latitude, position.coords.longitude));
      },
      () => {
        window.clearTimeout(timer);
        finish(lastFix);
      },
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: timeoutMs },
    );
  });
}

export function startHeldWatch(onFix: (fix: GeoFix) => void): void {
  stopHeldWatch();
  if (typeof navigator === "undefined" || !navigator.geolocation) return;
  watchId = navigator.geolocation.watchPosition(
    (position) => {
      const fix = rememberFix(position.coords.latitude, position.coords.longitude);
      onFix(fix);
    },
    () => undefined,
    { enableHighAccuracy: true, maximumAge: 5_000, timeout: 8_000 },
  );
}

export function stopHeldWatch(): void {
  if (typeof navigator === "undefined" || !navigator.geolocation) return;
  if (watchId != null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
}

/**
 * Fire-and-forget location around a PTT edge.
 * Sends last-known immediately (does not await GPS), then a fresh fix, then
 * watch updates while held. Stops all sending on release.
 */
export function onPttLocation(input: {
  held: boolean;
  stillHeld: () => boolean;
  send: (fix: GeoFix, down: boolean) => void;
}): void {
  if (!input.held) {
    stopHeldWatch();
    return;
  }
  const quick = peekLastFix();
  if (quick) input.send(quick, true);
  void refreshFix(2000).then((fix) => {
    if (!input.stillHeld() || !fix) return;
    input.send(fix, true);
    startHeldWatch((next) => {
      if (!input.stillHeld()) {
        stopHeldWatch();
        return;
      }
      input.send(next, true);
    });
  });
}
