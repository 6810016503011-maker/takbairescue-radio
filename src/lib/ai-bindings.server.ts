/** Holds Cloudflare Workers AI + Gemini key for the current request / cron. */

export type WorkersAiBinding = {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
};

let aiBinding: WorkersAiBinding | null = null;
let waitUntilFn: ((promise: Promise<unknown>) => void) | null = null;

export function setAiRuntime(input: {
  ai?: unknown;
  waitUntil?: ((promise: Promise<unknown>) => void) | null;
}): void {
  aiBinding = isAiBinding(input.ai) ? input.ai : aiBindingFromUnknown(input.ai);
  if (input.waitUntil) waitUntilFn = input.waitUntil;
}

export function getWorkersAi(): WorkersAiBinding | null {
  return aiBinding;
}

export function scheduleBackground(promise: Promise<unknown>): void {
  if (waitUntilFn) {
    waitUntilFn(promise);
    return;
  }
  void promise.catch((error) => console.error("background task failed", error));
}

export function resetAiRuntimeForTests(): void {
  aiBinding = null;
  waitUntilFn = null;
}

function aiBindingFromUnknown(value: unknown): WorkersAiBinding | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (isAiBinding(record["AI"])) return record["AI"];
  const nested = record["env"];
  if (nested && typeof nested === "object" && isAiBinding((nested as Record<string, unknown>)["AI"])) {
    return (nested as Record<string, unknown>)["AI"] as WorkersAiBinding;
  }
  return null;
}

function isAiBinding(value: unknown): value is WorkersAiBinding {
  return Boolean(value && typeof value === "object" && typeof (value as WorkersAiBinding).run === "function");
}
