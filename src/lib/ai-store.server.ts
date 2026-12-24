import { readKvJson, writeKvJson } from "@/lib/radio-repository";

export const AI_INCIDENT_KEY = "ai:incidents";
export const AI_ADMIN_HISTORY_KEY = "ai:admin-history";
export const AI_PENDING_KEY = "ai:pending";
export const AI_GROUP_STATE_KEY = "ai:group-state";
export const AI_ALERT_KEY = "ai:alert-debounce";
export const AI_INCIDENT_LIMIT = 100;
export const AI_ADMIN_HISTORY_LIMIT = 80;

export type IncidentEntry = {
  id: string;
  at: number;
  component: string;
  symptom: string;
  action: string;
  result: string;
  level: "info" | "heal" | "alert";
};

export type AdminAiMessage = {
  id: string;
  at: number;
  role: "user" | "assistant";
  text: string;
  pendingId?: string;
};

export type PendingApproval = {
  id: string;
  at: number;
  action: "clear-chat" | "reset-room" | "critical-settings";
  summary: string;
  payload: Record<string, unknown>;
  status: "pending" | "approved" | "cancelled";
};

export type GroupAiState = {
  muted: boolean;
  thinking: boolean;
  requestId: string | null;
  cancelId: string | null;
  lastReplyAt: number;
  lastUserAt: Record<string, number>;
};

const emptyGroup = (): GroupAiState => ({
  muted: false,
  thinking: false,
  requestId: null,
  cancelId: null,
  lastReplyAt: 0,
  lastUserAt: {},
});

let memoryIncidents: IncidentEntry[] = [];
let memoryAdmin: AdminAiMessage[] = [];
let memoryPending: PendingApproval[] = [];
let memoryGroup: GroupAiState = emptyGroup();
let memoryAlerts: Record<string, number> = {};

export function resetAiStoreForTests(): void {
  memoryIncidents = [];
  memoryAdmin = [];
  memoryPending = [];
  memoryGroup = emptyGroup();
  memoryAlerts = {};
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function listIncidents(): Promise<IncidentEntry[]> {
  const stored = await readKvJson(AI_INCIDENT_KEY);
  if (stored && typeof stored === "object" && Array.isArray((stored as { entries?: unknown }).entries)) {
    memoryIncidents = ((stored as { entries: IncidentEntry[] }).entries ?? []).slice(-AI_INCIDENT_LIMIT);
  }
  return [...memoryIncidents];
}

export async function appendIncident(
  entry: Omit<IncidentEntry, "id" | "at"> & { at?: number },
): Promise<IncidentEntry> {
  const next: IncidentEntry = {
    id: newId("inc"),
    at: entry.at ?? Date.now(),
    component: entry.component,
    symptom: entry.symptom,
    action: entry.action,
    result: entry.result,
    level: entry.level,
  };
  const entries = [...(await listIncidents()), next].slice(-AI_INCIDENT_LIMIT);
  memoryIncidents = entries;
  await writeKvJson(AI_INCIDENT_KEY, { entries });
  return next;
}

export async function listAdminHistory(): Promise<AdminAiMessage[]> {
  const stored = await readKvJson(AI_ADMIN_HISTORY_KEY);
  if (stored && typeof stored === "object" && Array.isArray((stored as { messages?: unknown }).messages)) {
    memoryAdmin = ((stored as { messages: AdminAiMessage[] }).messages ?? []).slice(-AI_ADMIN_HISTORY_LIMIT);
  }
  return [...memoryAdmin];
}

export async function appendAdminHistory(message: Omit<AdminAiMessage, "id" | "at">): Promise<AdminAiMessage> {
  const next: AdminAiMessage = { id: newId("adm"), at: Date.now(), ...message };
  const messages = [...(await listAdminHistory()), next].slice(-AI_ADMIN_HISTORY_LIMIT);
  memoryAdmin = messages;
  await writeKvJson(AI_ADMIN_HISTORY_KEY, { messages });
  return next;
}

export async function listPendingApprovals(): Promise<PendingApproval[]> {
  const stored = await readKvJson(AI_PENDING_KEY);
  if (stored && typeof stored === "object" && Array.isArray((stored as { items?: unknown }).items)) {
    memoryPending = ((stored as { items: PendingApproval[] }).items ?? []).slice(-40);
  }
  return memoryPending.filter((item) => item.status === "pending");
}

export async function savePendingApproval(
  input: Omit<PendingApproval, "id" | "at" | "status">,
): Promise<PendingApproval> {
  const item: PendingApproval = { id: newId("appr"), at: Date.now(), status: "pending", ...input };
  const stored = await readKvJson(AI_PENDING_KEY);
  const items = stored && typeof stored === "object" && Array.isArray((stored as { items?: unknown }).items)
    ? ([...(stored as { items: PendingApproval[] }).items, item] as PendingApproval[])
    : [...memoryPending, item];
  memoryPending = items.slice(-40);
  await writeKvJson(AI_PENDING_KEY, { items: memoryPending });
  return item;
}

export async function resolvePendingApproval(
  id: string,
  status: "approved" | "cancelled",
): Promise<PendingApproval | null> {
  await listPendingApprovals();
  const stored = await readKvJson(AI_PENDING_KEY);
  const items = stored && typeof stored === "object" && Array.isArray((stored as { items?: unknown }).items)
    ? ([...(stored as { items: PendingApproval[] }).items] as PendingApproval[])
    : [...memoryPending];
  const found = items.find((item) => item.id === id && item.status === "pending") ?? null;
  if (!found) return null;
  found.status = status;
  memoryPending = items.slice(-40);
  await writeKvJson(AI_PENDING_KEY, { items: memoryPending });
  return found;
}

export async function readGroupAiState(): Promise<GroupAiState> {
  const stored = await readKvJson(AI_GROUP_STATE_KEY);
  if (stored && typeof stored === "object") {
    const record = stored as Partial<GroupAiState>;
    memoryGroup = {
      muted: record.muted === true,
      thinking: record.thinking === true,
      requestId: typeof record.requestId === "string" ? record.requestId : null,
      cancelId: typeof record.cancelId === "string" ? record.cancelId : null,
      lastReplyAt: typeof record.lastReplyAt === "number" ? record.lastReplyAt : 0,
      lastUserAt: record.lastUserAt && typeof record.lastUserAt === "object" ? record.lastUserAt : {},
    };
  }
  return { ...memoryGroup, lastUserAt: { ...memoryGroup.lastUserAt } };
}

export async function writeGroupAiState(state: GroupAiState): Promise<GroupAiState> {
  memoryGroup = { ...state, lastUserAt: { ...state.lastUserAt } };
  await writeKvJson(AI_GROUP_STATE_KEY, memoryGroup);
  return readGroupAiState();
}

export async function shouldAlert(component: string, cooldownMs = 30 * 60 * 1000, now = Date.now()): Promise<boolean> {
  const stored = await readKvJson(AI_ALERT_KEY);
  if (stored && typeof stored === "object") memoryAlerts = stored as Record<string, number>;
  const last = memoryAlerts[component] ?? 0;
  if (now - last < cooldownMs) return false;
  memoryAlerts = { ...memoryAlerts, [component]: now };
  await writeKvJson(AI_ALERT_KEY, memoryAlerts);
  return true;
}
