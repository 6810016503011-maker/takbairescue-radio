import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";

import { WebSocket } from "ws";

import { signBackupTicket } from "../src/backup-ticket.js";
import { BackupRelay } from "../src/backup-relay.js";
import {
  BACKUP_FRAME_SAMPLES,
  decodeBackupFrame,
  encodeBackupFrame,
  linearToMulaw,
  mulawToLinear,
  pcm16ToMulaw,
} from "../src/mulaw.js";

const SECRET = "test-backup-secret";
const ROOM = "rescuetakbai-backup";

function ticket(sub: string, room = ROOM): string {
  return signBackupTicket(SECRET, {
    sub,
    room,
    exp: Math.floor(Date.now() / 1000) + 60,
    aud: "backup",
  });
}

async function listen(): Promise<{ url: string; close: () => Promise<void>; relay: BackupRelay }> {
  const server = createServer((_req, res) => {
    res.writeHead(200);
    res.end("ok");
  });
  const relay = new BackupRelay(SECRET, ROOM);
  relay.attach(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("port");
  return {
    url: `ws://127.0.0.1:${address.port}/room/${ROOM}`,
    relay,
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
      setTimeout(resolve, 500);
    }),
  };
}

function connect(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function nextMessage(ws: WebSocket, timeoutMs = 2000): Promise<{ text?: string; bin?: Buffer }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
    ws.once("message", (data, isBinary) => {
      clearTimeout(timer);
      if (isBinary) resolve({ bin: data as Buffer });
      else resolve({ text: data.toString() });
    });
  });
}

async function nextTyped(ws: WebSocket, type: string, timeoutMs = 2000): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const message = await nextMessage(ws, Math.max(200, deadline - Date.now()));
    if (message.bin) continue;
    const body = JSON.parse(message.text ?? "{}") as Record<string, unknown>;
    if (body.type === type) return body;
  }
  throw new Error(`timeout waiting for ${type}`);
}


describe("backup ticket and mu-law", () => {
  it("round-trips a sample through mu-law with limited error", () => {
    const original = 12345;
    const back = mulawToLinear(linearToMulaw(original));
    assert.ok(Math.abs(back - original) < 250);
  });
});

describe("backup websocket relay", () => {
  it("denies a bad ticket and admits a valid one", async () => {
    const { url, close } = await listen();
    try {
      const bad = await connect(url);
      const denied = nextTyped(bad, "deny");
      bad.send(JSON.stringify({ type: "auth", ticket: "not-a-ticket" }));
      assert.equal((await denied).type, "deny");
      const good = await connect(url);
      const ok = nextTyped(good, "ok");
      good.send(JSON.stringify({ type: "auth", ticket: ticket("สมชาย") }));
      assert.equal((await ok).type, "ok");
      good.close();
    } finally {
      await close();
    }
  });

  it("grants PTT to the first talker, marks the second busy, and fans out audio", async () => {
    const { url, close } = await listen();
    try {
      const a = await connect(url);
      const b = await connect(url);
      a.send(JSON.stringify({ type: "auth", ticket: ticket("อาสา") }));
      b.send(JSON.stringify({ type: "auth", ticket: ticket("สมชาย") }));
      assert.equal((await nextTyped(a, "ok")).type, "ok");
      assert.equal((await nextTyped(b, "ok")).type, "ok");

      const grant = nextTyped(a, "grant");
      a.send(JSON.stringify({ type: "ptt", down: true }));
      assert.equal((await grant).type, "grant");

      const busy = nextTyped(b, "busy");
      b.send(JSON.stringify({ type: "ptt", down: true }));
      const busyBody = (await busy) as { type?: string; holder?: string };
      assert.equal(busyBody.type, "busy");
      assert.equal(busyBody.holder, "อาสา");

      const mulaw = pcm16ToMulaw(new Int16Array(BACKUP_FRAME_SAMPLES).fill(8000));
      const frame = encodeBackupFrame(1, 1, mulaw);
      const received = nextMessage(b);
      a.send(frame);
      const got = await received;
      assert.ok(got.bin);
      const decoded = decodeBackupFrame(got.bin);
      assert.equal(decoded?.length, BACKUP_FRAME_SAMPLES);
      assert.equal(decoded?.[0], mulaw[0]);

      const ended = nextTyped(b, "end");
      a.send(JSON.stringify({ type: "ptt", down: false }));
      const endBody = (await ended) as { type?: string; identity?: string };
      assert.equal(endBody.type, "end");
      assert.equal(endBody.identity, "อาสา");
      a.close();
      b.close();
    } finally {
      await close();
    }
  });

  it("sends a roster so each client sees the other, and answers ping", async () => {
    const { url, close, relay } = await listen();
    try {
      relay.setLinkPresence(true, "Zello");
      const a = await connect(url);
      const b = await connect(url);
      const needed = ["Zello", "สมชาย", "อาสา"];
      const collectRoster = (ws: WebSocket) =>
        new Promise<string[]>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("roster timeout")), 2000);
          const onMsg = (data: WebSocket.RawData, isBinary: boolean) => {
            if (isBinary) return;
            const body = JSON.parse(data.toString()) as { type?: string; members?: { identity: string }[] };
            if (body.type !== "roster") return;
            const names = (body.members ?? []).map((m) => m.identity);
            if (needed.every((n) => names.includes(n))) {
              clearTimeout(timer);
              ws.off("message", onMsg);
              resolve(names.sort());
            }
          };
          ws.on("message", onMsg);
        });
      const gotA = collectRoster(a);
      const gotB = collectRoster(b);
      a.send(JSON.stringify({ type: "auth", ticket: ticket("อาสา") }));
      b.send(JSON.stringify({ type: "auth", ticket: ticket("สมชาย") }));
      const namesA = await gotA;
      const namesB = await gotB;
      assert.deepEqual(namesA, [...needed].sort());
      assert.deepEqual(namesB, namesA);
      a.send(JSON.stringify({ type: "ping" }));
      assert.equal((await nextTyped(a, "pong")).type, "pong");
      a.close();
      b.close();
    } finally {
      await close();
    }
  });

  it("fans out profile_updated so every client sees a call sign and photo change", async () => {
    const { url, close } = await listen();
    try {
      const a = await connect(url);
      const b = await connect(url);
      a.send(JSON.stringify({ type: "auth", ticket: ticket("อาสา") }));
      b.send(JSON.stringify({ type: "auth", ticket: ticket("สมชาย") }));
      assert.equal((await nextTyped(a, "ok")).type, "ok");
      assert.equal((await nextTyped(b, "ok")).type, "ok");

      const seen = nextTyped(b, "profile_updated");
      a.send(
        JSON.stringify({
          type: "profile_updated",
          t: "profile_updated",
          identity: "someone-else",
          callsign: "นามใหม่",
          displayName: "นามใหม่",
          unit: "field",
          photoVersion: 3,
          updatedAt: "2026-11-23T10:00:00.000Z",
        }),
      );
      const body = (await seen) as {
        type?: string;
        t?: string;
        identity?: string;
        callsign?: string;
        photoVersion?: number;
      };
      assert.equal(body.type, "profile_updated");
      assert.equal(body.t, "profile_updated");
      assert.equal(body.identity, "อาสา");
      assert.equal(body.callsign, "นามใหม่");
      assert.equal(body.photoVersion, 3);
      a.close();
      b.close();
    } finally {
      await close();
    }
  });

});
