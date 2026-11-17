export type EndOfTransmission = {
  identity: string;
  transmissionId: string;
};

export function encodeEndOfTransmission(event: EndOfTransmission): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({ t: "eot", i: event.identity, id: event.transmissionId }),
  );
}

export function decodeEndOfTransmission(payload: Uint8Array): EndOfTransmission | null {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(payload)) as {
      t?: unknown;
      i?: unknown;
      id?: unknown;
    };
    if (parsed.t !== "eot" || typeof parsed.i !== "string" || parsed.i.length === 0) return null;
    if (typeof parsed.id !== "string" || parsed.id.length === 0) return null;
    return { identity: parsed.i, transmissionId: parsed.id };
  } catch {
    return null;
  }
}

export function newTransmission(identity: string): EndOfTransmission {
  return {
    identity,
    transmissionId: `${identity}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  };
}
