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
    close: () => new Promise((resolve) => server.close(() => resolve())),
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
      const denied = nextMessage(bad);
      bad.send(JSON.stringify({ type: "auth", ticket: "not-a-ticket" }));
      assert.equal(JSON.parse((await denied).text ?? "{}").type, "deny");
      const good = await connect(url);
      const ok = nextMessage(good);
      good.send(JSON.stringify({ type: "auth", ticket: ticket("สมชาย") }));
      assert.equal(JSON.parse((await ok).text ?? "{}").type, "ok");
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
      assert.equal(JSON.parse((await nextMessage(a)).text ?? "{}").type, "ok");
      assert.equal(JSON.parse((await nextMessage(b)).text ?? "{}").type, "ok");

      const grant = nextMessage(a);
      a.send(JSON.stringify({ type: "ptt", down: true }));
      assert.equal(JSON.parse((await grant).text ?? "{}").type, "grant");

      const busy = nextMessage(b);
      b.send(JSON.stringify({ type: "ptt", down: true }));
      const busyBody = JSON.parse((await busy).text ?? "{}") as { type?: string; holder?: string };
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

      const ended = nextMessage(b);
      a.send(JSON.stringify({ type: "ptt", down: false }));
      const endBody = JSON.parse((await ended).text ?? "{}") as { type?: string; identity?: string };
      assert.equal(endBody.type, "end");
      assert.equal(endBody.identity, "อาสา");
      a.close();
      b.close();
    } finally {
      await close();
    }
  });
});
