import { asRecord, isResponse, jsonResponse, methodNotAllowed, readJsonBody } from "@/lib/api-response";
import {
  adminAiSnapshot,
  approveAdminAi,
  cancelAdminAi,
  runAdminAiChat,
} from "@/lib/ai-admin.server";
import { setGroupAiMuted, stopGroupAi } from "@/lib/ai-group.server";
import { authorizeAdmin, verifyParticipantToken } from "@/lib/radio-admin.server";
import { resolveEffectiveConfig } from "@/lib/radio-auth.server";
import { getRadioRepository } from "@/lib/radio-repository";

export async function handleRadioAi(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") return methodNotAllowed("GET, POST");
  const url = new URL(request.url);
  let record: Record<string, unknown> = {};
  if (request.method === "POST") {
    const payload = await readJsonBody(request, 16_384);
    if (isResponse(payload)) return payload;
    const parsed = asRecord(payload);
    if (!parsed) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
    record = parsed;
  }
  const token = stringField(record, "token") || bearer(request) || url.searchParams.get("token") || "";
  const pin = stringField(record, "pin") || url.searchParams.get("pin") || "";
  const state = await getRadioRepository().read();
  const config = resolveEffectiveConfig(state);
  const participant = token ? await verifyParticipantToken(config, token) : null;
  const admin = (participant?.admin ?? false) || (await authorizeAdmin({ pin, token, config }));
  if (!admin) return jsonResponse({ ok: false, error: "unauthorized" }, 401);

  const action =
    stringField(record, "action") || url.searchParams.get("action") || (request.method === "GET" ? "status" : "chat");

  if (action === "status" || action === "history") {
    return jsonResponse({ ok: true, ...(await adminAiSnapshot()) }, 200);
  }
  if (action === "chat") {
    const text = stringField(record, "text");
    if (!text) return jsonResponse({ ok: false, error: "invalid_request" }, 400);
    const result = await runAdminAiChat({ text, token, pin });
    return jsonResponse({ ok: true, ...result, ...(await adminAiSnapshot()) }, 200);
  }
  if (action === "approve") {
    const result = await approveAdminAi(stringField(record, "id"));
    return jsonResponse({ ...result, ...(await adminAiSnapshot()) }, result.ok ? 200 : 404);
  }
  if (action === "cancel") {
    const result = await cancelAdminAi(stringField(record, "id"));
    return jsonResponse({ ...result, ...(await adminAiSnapshot()) }, result.ok ? 200 : 404);
  }
  if (action === "mute-group" || action === "unmute-group") {
    await setGroupAiMuted(action === "mute-group");
    return jsonResponse({ ok: true, ...(await adminAiSnapshot()) }, 200);
  }
  if (action === "stop") {
    await stopGroupAi(stringField(record, "requestId") || null);
    return jsonResponse({ ok: true, ...(await adminAiSnapshot()) }, 200);
  }
  return jsonResponse({ ok: false, error: "invalid_request" }, 400);
}

function bearer(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  return header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value.trim() : "";
}
