import {
  attachBlobsContext,
  isMissingBlobsEnvironment,
  persistentStatePath,
  readAmbientBlobsSignal,
} from "@/lib/netlify-blobs";
import { kvNamespaceFromContext } from "@/lib/radio-kv";
import { emptyRadioState, type RadioState } from "@/lib/radio-types";

export type RadioRepository = {
  read(): Promise<RadioState>;
  update<T>(mutator: (state: RadioState) => T | Promise<T>): Promise<T>;
};

let testOverride: RadioRepository | null = null;
let memorySingleton: RadioRepository | null = null;

export function setRadioRepositoryForTests(repository: RadioRepository | null): void {
  testOverride = repository;
}

export function createMemoryRepository(initial?: RadioState): RadioRepository {
  let state: RadioState = structuredClone(initial ?? emptyRadioState());
  let chain: Promise<void> = Promise.resolve();
  return {
    async read() {
      await chain;
      return structuredClone(state);
    },
    update(mutator) {
      let result!: Awaited<ReturnType<typeof mutator>>;
      chain = chain.then(async () => {
        const next = structuredClone(state);
        result = await mutator(next);
        state = next;
      });
      return chain.then(() => result);
    },
  };
}

export function getRadioRepository(): RadioRepository {
  if (testOverride) return testOverride;
  if (process.env["VITEST"]) {
    memorySingleton ??= createMemoryRepository();
    return memorySingleton;
  }
  return getProcessRepository();
}

let processRepository: RadioRepository | null = null;
let requestBlobsContext: unknown = null;
let warnedEphemeral = false;
let memoryState: RadioState | null = null;
let lastKvWriteError: string | null = null;
let lastKvReadError: string | null = null;

export function radioKvHealth(): { writeError: string | null; readError: string | null } {
  return { writeError: lastKvWriteError, readError: lastKvReadError };
}

function classifyKvError(error: unknown): string {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  if (/429|limit|quota|exceed/i.test(text)) return "quota";
  return "unavailable";
}

export function setRequestPlatformContext(context: unknown): void {
  requestBlobsContext = context;
}

export function getRequestPlatformContext(): unknown {
  return requestBlobsContext;
}

/** @deprecated Use setRequestPlatformContext. Kept for the Netlify-era name. */
export const setRequestBlobsContext = setRequestPlatformContext;

function getProcessRepository(): RadioRepository {
  processRepository ??= createPersistentRepository();
  return processRepository;
}

function createPersistentRepository(): RadioRepository {
  let chain: Promise<void> = Promise.resolve();
  return {
    async read() {
      await chain;
      return readPersistentState();
    },
    update(mutator) {
      let result!: Awaited<ReturnType<typeof mutator>>;
      chain = chain.then(async () => {
        const next = await readPersistentState();
        result = await mutator(next);
        await writePersistentState(next);
      });
      return chain.then(() => result);
    },
  };
}

const STATE_KEY = "state";
const STORE_NAME = "rescue-radio";

async function readPersistentState(): Promise<RadioState> {
  const kv = kvNamespaceFromContext(requestBlobsContext);
  if (kv) {
    try {
      const value = await kv.get(STATE_KEY, "json");
      const state = normalizeState(value);
      memoryState = structuredClone(state);
      lastKvReadError = null;
      return state;
    } catch (error) {
      lastKvReadError = classifyKvError(error);
      console.error("RADIO_STATE read failed", lastKvReadError);
      if (memoryState) return structuredClone(memoryState);
      return emptyRadioState();
    }
  }
  const store = await openBlobStore();
  if (!store) return readFileState();
  const value = await store.get(STATE_KEY, { type: "json" });
  return normalizeState(value);
}

async function writePersistentState(state: RadioState): Promise<void> {
  const kv = kvNamespaceFromContext(requestBlobsContext);
  if (kv) {
    memoryState = structuredClone(state);
    try {
      await kv.put(STATE_KEY, JSON.stringify(state));
      lastKvWriteError = null;
    } catch (error) {
      lastKvWriteError = classifyKvError(error);
      console.error("RADIO_STATE write failed", lastKvWriteError);
    }
    return;
  }
  const store = await openBlobStore();
  if (store) {
    await store.setJSON(STATE_KEY, state);
    return;
  }
  await writeFileState(state);
}

async function openBlobStore(): Promise<{
  get(key: string, options: { type: "json" }): Promise<unknown>;
  setJSON(key: string, value: unknown): Promise<unknown>;
} | null> {
  await attachBlobsContext(requestBlobsContext);
  if (!readAmbientBlobsSignal() && !credentialsPresent(requestBlobsContext)) {
    return null;
  }
  try {
    const { getStore } = await import("@netlify/blobs");
    return getStore(STORE_NAME);
  } catch (error) {
    if (isMissingBlobsEnvironment(error)) return null;
    throw error;
  }
}

function credentialsPresent(input: unknown): boolean {
  if (!input || typeof input !== "object") return false;
  const record = input as Record<string, unknown>;
  if (typeof record["blobs"] === "string") return true;
  if (typeof record["token"] === "string" && (record["siteID"] || record["siteId"])) return true;
  const site = record["site"];
  const blobs = record["blobs"];
  return Boolean(
    site &&
    typeof site === "object" &&
    blobs &&
    typeof blobs === "object" &&
    "token" in blobs &&
    typeof blobs.token === "string",
  );
}

async function readFileState(): Promise<RadioState> {
  try {
    const { readFile } = await import("node:fs/promises");
    const raw = await readFile(stateFilePath(), "utf8");
    return normalizeState(JSON.parse(raw) as unknown);
  } catch {
    return emptyRadioState();
  }
}

async function writeFileState(state: RadioState): Promise<void> {
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { dirname } = await import("node:path");
  const path = stateFilePath();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(state), "utf8");
}

function stateFilePath(): string {
  const path = persistentStatePath();
  if (path.startsWith("/tmp/") && !warnedEphemeral) {
    warnedEphemeral = true;
    console.warn(
      "Radio state is on local disk because Netlify Blobs is not configured. On Netlify this copy disappears when the function restarts.",
    );
  }
  return path;
}

function normalizeState(value: unknown): RadioState {
  const empty = emptyRadioState();
  if (value === null || typeof value !== "object") return empty;
  const record = value as Partial<RadioState>;
  return {
    config: record.config ?? null,
    personal: record.personal ?? {},
    banned: Array.isArray(record.banned)
      ? record.banned.filter((item) => typeof item === "string")
      : [],
    history: Array.isArray(record.history) ? record.history : [],
    sessions: record.sessions ?? {},
    floor: record.floor ?? null,
    sharedCodeEnabled: record.sharedCodeEnabled !== false,
    ...(record.control && typeof record.control === "object" ? { control: record.control } : {}),
  };
}


export async function readKvJson(key: string): Promise<unknown | null> {
  const kv = kvNamespaceFromContext(requestBlobsContext);
  if (!kv) return null;
  try {
    const value = await kv.get(key, "json");
    return value ?? null;
  } catch (error) {
    lastKvReadError = classifyKvError(error);
    return null;
  }
}

export async function writeKvJson(
  key: string,
  value: unknown,
  options?: { expirationTtl?: number },
): Promise<boolean> {
  const kv = kvNamespaceFromContext(requestBlobsContext);
  if (!kv) return false;
  try {
    await kv.put(key, JSON.stringify(value), options);
    lastKvWriteError = null;
    return true;
  } catch (error) {
    lastKvWriteError = classifyKvError(error);
    return false;
  }
}

export async function deleteKvKey(key: string): Promise<boolean> {
  const kv = kvNamespaceFromContext(requestBlobsContext);
  if (!kv) return false;
  try {
    if (typeof kv.delete === "function") {
      await kv.delete(key);
    } else {
      await kv.put(key, "");
    }
    lastKvWriteError = null;
    return true;
  } catch (error) {
    lastKvWriteError = classifyKvError(error);
    return false;
  }
}

export async function listKvKeys(prefix: string): Promise<string[]> {
  const kv = kvNamespaceFromContext(requestBlobsContext);
  if (!kv?.list) return [];
  const names: string[] = [];
  let cursor: string | undefined;
  try {
    for (let i = 0; i < 20; i += 1) {
      const page = await kv.list({ prefix, limit: 1000, ...(cursor ? { cursor } : {}) });
      for (const key of page.keys) {
        if (key.name.startsWith(prefix)) names.push(key.name);
      }
      if (page.list_complete || !page.cursor) break;
      cursor = page.cursor;
    }
    lastKvReadError = null;
  } catch (error) {
    lastKvReadError = classifyKvError(error);
  }
  return names;
}

