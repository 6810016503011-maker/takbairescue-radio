import { useEffect, useState } from "react";

import type { PublicProfile } from "@/lib/dispatch-protocol";

type Listener = () => void;
const listeners = new Set<Listener>();
let mine: PublicProfile | null = null;
let profiles: Record<string, PublicProfile> = {};

export function profilePhotoUrl(identity: string, version: number, token: string): string {
  return `/api/radio-profile?photo=${encodeURIComponent(identity)}&token=${encodeURIComponent(token)}&v=${version}`;
}

export function getProfile(identity: string | null | undefined): PublicProfile | null {
  if (!identity) return null;
  return profiles[identity] ?? (mine?.identity === identity ? mine : null);
}

export function getMyProfile(): PublicProfile | null {
  return mine;
}

export function listProfiles(): PublicProfile[] {
  return Object.values(profiles);
}

export function upsertProfile(profile: PublicProfile): void {
  profiles = { ...profiles, [profile.identity]: profile };
  if (mine && mine.identity === profile.identity) mine = profile;
  emit();
}

export function isZelloIdentity(identity: string | null | undefined, role?: string | null): boolean {
  if (!identity) return false;
  if (role === "zello") return true;
  const lower = identity.toLowerCase();
  return lower === "zello" || lower.startsWith("zello:");
}

export async function fetchProfiles(token: string): Promise<void> {
  if (!token) return;
  try {
    const response = await fetch(`/api/radio-profile?all=1&token=${encodeURIComponent(token)}`, {
      credentials: "include",
      headers: { accept: "application/json" },
    });
    if (!response.ok) return;
    const body = (await response.json()) as { ok?: boolean; profile?: PublicProfile; profiles?: PublicProfile[] };
    if (body.profile) mine = body.profile;
    const next: Record<string, PublicProfile> = {};
    for (const row of body.profiles ?? []) next[row.identity] = row;
    if (body.profile) next[body.profile.identity] = body.profile;
    profiles = next;
    emit();
  } catch {
    /* ignore */
  }
}

export async function saveProfile(token: string, patch: Record<string, unknown>): Promise<PublicProfile | null> {
  const response = await fetch("/api/radio-profile", {
    method: "POST",
    credentials: "include",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ token, event: "update", ...patch }),
  });
  const body = (await response.json()) as { ok?: boolean; error?: string; profile?: PublicProfile };
  if (!response.ok || !body.ok || !body.profile) throw new Error(body.error || "save");
  upsertProfile(body.profile);
  mine = body.profile;
  return body.profile;
}

export function useProfiles(token: string): { mine: PublicProfile | null; profiles: Record<string, PublicProfile> } {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((value) => value + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  useEffect(() => {
    if (!token) return;
    void fetchProfiles(token);
    const id = window.setInterval(() => void fetchProfiles(token), 8000);
    return () => window.clearInterval(id);
  }, [token]);
  return { mine, profiles };
}

function emit(): void {
  for (const listener of listeners) listener();
}
