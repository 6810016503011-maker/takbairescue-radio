import { getWorkersAi } from "@/lib/ai-bindings.server";

export type AiChatTurn = { role: "system" | "user" | "assistant"; content: string };

export type AiEngineResult = {
  text: string;
  provider: "gemini" | "workers-ai" | "fallback";
  error?: string;
};

const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash"] as const;
const WORKERS_MODELS = [
  "@cf/meta/llama-3.1-8b-instruct",
  "@cf/qwen/qwen2.5-coder-32b-instruct",
] as const;

let fetchOverride: typeof fetch | null = null;
let geminiOverride: string | null | undefined;

export function setAiFetchForTests(fn: typeof fetch | null): void {
  fetchOverride = fn;
}

export function setGeminiKeyForTests(key: string | null | undefined): void {
  geminiOverride = key;
}

export function resetAiEngineForTests(): void {
  fetchOverride = null;
  geminiOverride = undefined;
}

function http(): typeof fetch {
  return fetchOverride ?? fetch;
}

function geminiKey(): string {
  if (geminiOverride !== undefined) return geminiOverride ?? "";
  return process.env["GEMINI_API_KEY"]?.trim() ?? "";
}

export async function completeThaiChat(input: {
  system: string;
  messages: AiChatTurn[];
  maxTokens?: number;
}): Promise<AiEngineResult> {
  const turns: AiChatTurn[] = [{ role: "system", content: input.system }, ...input.messages];
  const key = geminiKey();
  if (key) {
    const gemini = await callGemini(key, turns, input.maxTokens ?? 700);
    if (gemini.text) return gemini;
  }
  const workers = await callWorkersAi(turns, input.maxTokens ?? 700);
  if (workers.text) return workers;
  return {
    text: "",
    provider: "fallback",
    error: workers.error || "unavailable",
  };
}

async function callGemini(key: string, turns: AiChatTurn[], maxTokens: number): Promise<AiEngineResult> {
  const contents = turns
    .filter((turn) => turn.role !== "system")
    .map((turn) => ({
      role: turn.role === "assistant" ? "model" : "user",
      parts: [{ text: turn.content }],
    }));
  const system = turns.find((turn) => turn.role === "system")?.content ?? "";
  for (const model of GEMINI_MODELS) {
    try {
      const response = await http()(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents,
            generationConfig: { temperature: 0.3, maxOutputTokens: maxTokens },
          }),
          signal: AbortSignal.timeout(12_000),
        },
      );
      if (response.status === 429 || response.status === 503) {
        return { text: "", provider: "gemini", error: "quota" };
      }
      if (!response.ok) continue;
      const body = (await response.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = body.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("").trim() ?? "";
      if (text) return { text, provider: "gemini" };
    } catch (error) {
      console.error("gemini request failed", error);
    }
  }
  return { text: "", provider: "gemini", error: "unavailable" };
}

async function callWorkersAi(turns: AiChatTurn[], maxTokens: number): Promise<AiEngineResult> {
  const ai = getWorkersAi();
  if (!ai) return { text: "", provider: "workers-ai", error: "missing_binding" };
  const messages = turns.map((turn) => ({ role: turn.role, content: turn.content }));
  for (const model of WORKERS_MODELS) {
    try {
      const raw = await ai.run(model, { messages, max_tokens: maxTokens, temperature: 0.3 });
      const text = readWorkersText(raw);
      if (text) return { text, provider: "workers-ai" };
    } catch (error) {
      console.error("workers ai request failed", error);
    }
  }
  return { text: "", provider: "workers-ai", error: "unavailable" };
}

function readWorkersText(raw: unknown): string {
  if (typeof raw === "string") return raw.trim();
  if (!raw || typeof raw !== "object") return "";
  const record = raw as Record<string, unknown>;
  if (typeof record["response"] === "string") return record["response"].trim();
  if (typeof record["result"] === "string") return record["result"].trim();
  const nested = record["result"];
  if (nested && typeof nested === "object" && typeof (nested as { response?: unknown }).response === "string") {
    return String((nested as { response: string }).response).trim();
  }
  return "";
}

export function extractJsonObject(text: string): Record<string, unknown> | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = (fenced?.[1] ?? text).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}
