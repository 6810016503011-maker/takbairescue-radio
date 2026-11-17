import type { EnvironmentContext } from "@netlify/blobs";

export type BlobsCredentials = {
  siteID: string;
  token: string;
  apiURL?: string;
  edgeURL?: string;
  deployID?: string;
};

type HeaderBag = Record<string, string | undefined>;

export function readAmbientBlobsSignal(
  env: NodeJS.ProcessEnv = process.env,
  globals: typeof globalThis = globalThis,
): boolean {
  if (env["NETLIFY_BLOBS_CONTEXT"]?.trim()) return true;
  const injected = (globals as { netlifyBlobsContext?: unknown }).netlifyBlobsContext;
  if (typeof injected === "string" && injected.trim()) return true;
  const netlify = (globals as { Netlify?: { env?: { get?: (key: string) => string | undefined } } })
    .Netlify;
  const fromRuntime = netlify?.env?.get?.("NETLIFY_BLOBS_CONTEXT");
  return typeof fromRuntime === "string" && fromRuntime.trim().length > 0;
}

export function credentialsFromNetlifyContext(input: unknown): BlobsCredentials | null {
  const record = asRecord(input);
  if (!record) return null;
  const direct = credentialsFromRecord(record);
  if (direct) return direct;
  const blobs = asRecord(record["blobs"]);
  if (blobs) {
    const nested = credentialsFromRecord({ ...record, ...blobs });
    if (nested) return nested;
  }
  const site = asRecord(record["site"]);
  const siteID =
    stringField(site, "id") ?? stringField(record, "siteID") ?? stringField(record, "siteId");
  const token =
    stringField(blobs, "token") ??
    stringField(record, "token") ??
    stringField(asRecord(record["blobs"]), "token");
  if (!siteID || !token) return null;
  return compactCredentials({
    siteID,
    token,
    apiURL: stringField(blobs, "apiURL") ?? stringField(record, "apiURL"),
    edgeURL:
      stringField(blobs, "url") ?? stringField(blobs, "edgeURL") ?? stringField(record, "edgeURL"),
    deployID: stringField(asRecord(record["deploy"]), "id") ?? stringField(record, "deployID"),
  });
}

export function lambdaBlobsEvent(input: unknown): { blobs: string; headers: HeaderBag } | null {
  const record = asRecord(input);
  if (!record || typeof record["blobs"] !== "string" || !record["blobs"]) return null;
  const headers = asRecord(record["headers"]);
  if (!headers) return null;
  const normalized: HeaderBag = {};
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string") normalized[key.toLowerCase()] = value;
  }
  if (!normalized["x-nf-site-id"]) return null;
  return { blobs: record["blobs"], headers: normalized };
}

export function persistentStatePath(env: NodeJS.ProcessEnv = process.env): string {
  if (env["RADIO_STATE_FILE"]?.trim()) return env["RADIO_STATE_FILE"];
  if (env["AWS_LAMBDA_FUNCTION_NAME"] || env["LAMBDA_TASK_ROOT"] || env["NETLIFY"] === "true") {
    return "/tmp/rescue-radio-state.json";
  }
  return ".data/radio-state.json";
}

export async function attachBlobsContext(input: unknown): Promise<void> {
  const lambda = lambdaBlobsEvent(input);
  if (lambda) {
    const { connectLambda } = await import("@netlify/blobs");
    connectLambda({
      blobs: lambda.blobs,
      headers: {
        "x-nf-site-id": lambda.headers["x-nf-site-id"] ?? "",
        "x-nf-deploy-id": lambda.headers["x-nf-deploy-id"] ?? "",
      },
    });
    return;
  }
  const credentials = credentialsFromNetlifyContext(input);
  if (!credentials) return;
  const { setEnvironmentContext } = await import("@netlify/blobs");
  const context: EnvironmentContext = {
    siteID: credentials.siteID,
    token: credentials.token,
  };
  if (credentials.apiURL) context.apiURL = credentials.apiURL;
  if (credentials.edgeURL) context.edgeURL = credentials.edgeURL;
  if (credentials.deployID) context.deployID = credentials.deployID;
  setEnvironmentContext(context);
}

export function isMissingBlobsEnvironment(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error && typeof error.name === "string" ? error.name : "";
  if (name === "MissingBlobsEnvironmentError") return true;
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  return message.includes("has not been configured to use Netlify Blobs");
}

function credentialsFromRecord(record: Record<string, unknown>): BlobsCredentials | null {
  const siteID = stringField(record, "siteID") ?? stringField(record, "siteId");
  const token = stringField(record, "token");
  if (!siteID || !token) return null;
  return compactCredentials({
    siteID,
    token,
    apiURL: stringField(record, "apiURL"),
    edgeURL: stringField(record, "edgeURL") ?? stringField(record, "url"),
    deployID: stringField(record, "deployID"),
  });
}

function compactCredentials(credentials: {
  siteID: string;
  token: string;
  apiURL?: string | undefined;
  edgeURL?: string | undefined;
  deployID?: string | undefined;
}): BlobsCredentials {
  const compact: BlobsCredentials = { siteID: credentials.siteID, token: credentials.token };
  if (credentials.apiURL) compact.apiURL = credentials.apiURL;
  if (credentials.edgeURL) compact.edgeURL = credentials.edgeURL;
  if (credentials.deployID) compact.deployID = credentials.deployID;
  return compact;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function stringField(record: Record<string, unknown> | null, key: string): string | undefined {
  if (!record) return undefined;
  const value = record[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}
