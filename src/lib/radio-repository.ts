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
  const netlifyState = await readNetlifyState();
  if (netlifyState) return netlifyState;
  return readFileState();
}

async function writePersistentState(state: RadioState): Promise<void> {
  if (await writeNetlifyState(state)) return;
  await writeFileState(state);
}

function onNetlify(): boolean {
  return process.env["NETLIFY"] === "true" || process.env["NETLIFY_LOCAL"] === "true";
}

async function readNetlifyState(): Promise<RadioState | null> {
  if (!onNetlify()) return null;
  try {
    const { getStore } = await import("@netlify/blobs");
    const store = getStore(STORE_NAME);
    const value = await store.get(STATE_KEY, { type: "json" });
    return normalizeState(value);
  } catch (error) {
    console.error(error);
    return null;
  }
}

async function writeNetlifyState(state: RadioState): Promise<boolean> {
  if (!onNetlify()) return false;
  try {
    const { getStore } = await import("@netlify/blobs");
    const store = getStore(STORE_NAME);
    await store.setJSON(STATE_KEY, state);
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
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
  return process.env["RADIO_STATE_FILE"] ?? ".data/radio-state.json";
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
  };
}
