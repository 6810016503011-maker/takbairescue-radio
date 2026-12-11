export type Floor =
  | { holder: "idle" }
  | { holder: "livekit"; speaker: string; priority: boolean }
  | { holder: "zello"; speaker: string };

export type FloorEvent =
  | { type: "livekit-start"; speaker: string; priority: boolean }
  | { type: "livekit-stop"; speaker: string }
  | { type: "zello-start"; speaker: string }
  | { type: "zello-stop"; speaker: string }
  | { type: "reset" };

export type FloorEffect = "take-livekit" | "take-zello" | "release" | "ignore";

export function idleFloor(): Floor {
  return { holder: "idle" };
}

export function stepFloor(floor: Floor, event: FloorEvent): { floor: Floor; effect: FloorEffect } {
  if (event.type === "reset") {
    if (floor.holder === "idle") return { floor, effect: "ignore" };
    return { floor: idleFloor(), effect: "release" };
  }
  if (event.type === "livekit-start") {
    if (floor.holder === "idle") {
      return { floor: { holder: "livekit", speaker: event.speaker, priority: event.priority }, effect: "take-livekit" };
    }
    if (floor.holder === "livekit" && floor.speaker === event.speaker) {
      return { floor, effect: "ignore" };
    }
    const blockedByZello = floor.holder === "zello";
    const blockedByOther = floor.holder === "livekit" && floor.speaker !== event.speaker;
    const currentPriority = floor.holder === "livekit" && floor.priority;
    if (event.priority && (blockedByZello || (blockedByOther && !currentPriority))) {
      return { floor: { holder: "livekit", speaker: event.speaker, priority: true }, effect: "take-livekit" };
    }
    return { floor, effect: "ignore" };
  }
  if (event.type === "livekit-stop") {
    if (floor.holder === "livekit" && floor.speaker === event.speaker) {
      return { floor: idleFloor(), effect: "release" };
    }
    return { floor, effect: "ignore" };
  }
  if (event.type === "zello-start") {
    if (floor.holder === "idle") {
      return { floor: { holder: "zello", speaker: event.speaker }, effect: "take-zello" };
    }
    if (floor.holder === "zello") {
      return { floor: { holder: "zello", speaker: event.speaker }, effect: "ignore" };
    }
    return { floor, effect: "ignore" };
  }
  if (event.type === "zello-stop") {
    if (floor.holder === "zello" && (floor.speaker === event.speaker || event.speaker === "")) {
      return { floor: idleFloor(), effect: "release" };
    }
    return { floor, effect: "ignore" };
  }
  return { floor, effect: "ignore" };
}
