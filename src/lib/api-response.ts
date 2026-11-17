export function jsonResponse(body: unknown, status: number, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(body), { status, headers });
}

export function methodNotAllowed(allow: string): Response {
  return jsonResponse({ ok: false, error: "method_not_allowed" }, 405, { allow });
}

export async function readJsonBody(
  request: Request,
  maxBytes: number,
): Promise<unknown | Response> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  }
  if (text.length === 0 || text.length > maxBytes) {
    return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return jsonResponse({ ok: false, error: "invalid_request" }, 400);
  }
}

export function isResponse(value: unknown): value is Response {
  return value instanceof Response;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
