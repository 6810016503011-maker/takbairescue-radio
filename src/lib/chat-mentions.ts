/** Shared @mention parsing for group chat on the Worker, web, and tests. */

export const AI_CALLSIGN = "TAKBAIRESCUE AI";
export const AI_MENTION = "AI";

const MENTION_RE = /@([^\s@]{1,40})/gu;

export function extractMentions(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(MENTION_RE)) {
    const raw = (match[1] ?? "").trim();
    if (!raw) continue;
    const key = raw.toLocaleLowerCase("th");
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(raw);
  }
  return found;
}

export function mentionsAi(text: string): boolean {
  return extractMentions(text).some((name) => name.toLocaleLowerCase("en") === "ai");
}

export function mentionQueryAtCursor(text: string, cursor = text.length): string | null {
  const before = text.slice(0, Math.max(0, cursor));
  const match = /(?:^|\s)@([^\s@]*)$/u.exec(before);
  return match ? (match[1] ?? "") : null;
}

export function insertMention(text: string, name: string, cursor = text.length): { text: string; cursor: number } {
  const before = text.slice(0, cursor);
  const after = text.slice(cursor);
  const replaced = before.replace(/(?:^|\s)@([^\s@]*)$/u, (full) => {
    const prefix = full.startsWith("@") ? "" : full.slice(0, 1);
    return `${prefix}@${name} `;
  });
  const next = `${replaced}${after}`;
  return { text: next, cursor: replaced.length };
}

export function splitMentionParts(text: string): { text: string; mention: boolean }[] {
  const parts: { text: string; mention: boolean }[] = [];
  let last = 0;
  for (const match of text.matchAll(MENTION_RE)) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ text: text.slice(last, index), mention: false });
    parts.push({ text: match[0], mention: true });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), mention: false });
  return parts.length > 0 ? parts : [{ text, mention: false }];
}

export function resolveMemberMentions(mentions: string[], known: string[]): string[] {
  const lookup = new Map(known.map((name) => [name.toLocaleLowerCase("th"), name]));
  const resolved: string[] = [];
  for (const mention of mentions) {
    if (mention.toLocaleLowerCase("en") === "ai") continue;
    const hit = lookup.get(mention.toLocaleLowerCase("th"));
    if (hit && !resolved.includes(hit)) resolved.push(hit);
  }
  return resolved;
}
