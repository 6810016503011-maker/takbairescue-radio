import { RoomServiceClient } from "livekit-server-sdk";

import type { BridgeConfig } from "./config.js";
import { httpUrlFromLiveKitUrl, otherIdentities } from "./reconnect.js";

export async function listOtherParticipants(config: BridgeConfig): Promise<string[]> {
  const client = new RoomServiceClient(
    httpUrlFromLiveKitUrl(config.livekitUrl),
    config.livekitKey,
    config.livekitSecret,
  );
  try {
    const participants = await client.listParticipants(config.livekitRoom);
    return otherIdentities(
      participants.map((participant) => participant.identity),
      config.botIdentity,
    );
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    // An empty/missing room means nobody is using the radio right now.
    if (/not found|does not exist|404|room does not exist/i.test(text)) return [];
    throw error;
  }
}
