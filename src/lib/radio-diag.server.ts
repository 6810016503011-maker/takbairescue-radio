import { readKvJson, writeKvJson } from "@/lib/radio-repository";

const KEY = "diag:reports";
const MAX_REPORTS = 20;
const MAX_REPORT_CHARS = 24_000;
const SECRET_KEY = /token|session|password|secret|pin|ticket|authorization|accesscode|jwt|keystore|cookie/i;

export type StoredProblemReport = {
  id: string;
  at: string;
  report: unknown;
};

type Store = { reports: StoredProblemReport[] };

export function sanitizeReport(input: unknown, depth = 0): unknown {
  if (input == null) return null;
  if (depth > 6) return "[truncated]";
  if (typeof input === "string") return input.length > 4_000 ? `${input.slice(0, 4_000)}…` : input;
  if (typeof input === "number" || typeof input === "boolean") return input;
  if (Array.isArray(input)) return input.slice(0, 50).map((item) => sanitizeReport(item, depth + 1));
  if (typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>).slice(0, 80)) {
      if (SECRET_KEY.test(key)) continue;
      out[key] = sanitizeReport(value, depth + 1);
    }
    return out;
  }
  return String(input);
}

export async function storeProblemReport(raw: unknown): Promise<{ id: string; kept: number }> {
  const clean = sanitizeReport(raw);
  const encoded = JSON.stringify(clean);
  const report = encoded.length > MAX_REPORT_CHARS ? { truncated: true, text: encoded.slice(0, MAX_REPORT_CHARS) } : clean;
  const stored = (await readKvJson(KEY)) as Store | null;
  const reports = Array.isArray(stored?.reports) ? stored!.reports : [];
  const id = `r-${Date.now().toString(36)}-${Math.floor(Math.random() * 1_000_000).toString(36)}`;
  reports.push({ id, at: new Date().toISOString(), report });
  const kept = reports.slice(-MAX_REPORTS);
  await writeKvJson(KEY, { reports: kept });
  return { id, kept: kept.length };
}

export async function listProblemReports(): Promise<StoredProblemReport[]> {
  const stored = (await readKvJson(KEY)) as Store | null;
  return Array.isArray(stored?.reports) ? stored.reports : [];
}
