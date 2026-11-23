import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { normalizePrivateKeyPem, signZelloDevToken, zelloLogon, zelloWebSocketUrl } from "../src/auth.js";
import { idleFloor, stepFloor } from "../src/floor.js";
import {
  codecHeaderBase64,
  decodeAudioPacket,
  decodeCodecHeader,
  encodeAudioPacket,
  takePcmFrames,
} from "../src/packets.js";
import { createSnapshot } from "../src/status.js";
import { generateKeyPairSync, createVerify, createPrivateKey } from "node:crypto";

describe("zello packets", () => {
  it("encodes the documented 16 kHz 60 ms codec header", () => {
    const encoded = codecHeaderBase64({ sampleRate: 16000, framesPerPacket: 1, frameSizeMs: 60 });
    assert.equal(encoded, "gD4BPA==");
    assert.deepEqual(decodeCodecHeader(encoded), {
      sampleRate: 16000,
      framesPerPacket: 1,
      frameSizeMs: 60,
    });
  });

  it("decodes the common 16 kHz 20 ms Zello header", () => {
    assert.equal(codecHeaderBase64({ sampleRate: 16000, framesPerPacket: 1, frameSizeMs: 20 }), "gD4BFA==");
    assert.deepEqual(decodeCodecHeader("gD4BFA=="), {
      sampleRate: 16000,
      framesPerPacket: 1,
      frameSizeMs: 20,
    });
  });

  it("round-trips an opus payload behind the 9-byte header", () => {
    const opus = Uint8Array.of(1, 2, 3, 4);
    const packet = encodeAudioPacket({ streamId: 22695, packetId: 0, opus });
    assert.equal(packet.length, 13);
    assert.equal(packet[0], 0x01);
    const decoded = decodeAudioPacket(packet);
    assert.ok(decoded);
    assert.equal(decoded.streamId, 22695);
    assert.equal(decoded.packetId, 0);
    assert.deepEqual(Array.from(decoded.opus), [1, 2, 3, 4]);
    assert.equal(decodeAudioPacket(Uint8Array.of(0x02, 0, 0)), null);
  });

  it("slices pcm into 20 ms frames", () => {
    const frames = takePcmFrames([], Uint16Array.from({ length: 700 }, (_, index) => index), 320);
    assert.equal(frames.length, 2);
    assert.equal(frames[0]?.length, 320);
    assert.equal(frames[1]?.[0], 320);
  });
});

describe("floor", () => {
  it("lets the first talker hold the channel and keeps a priority break-in", () => {
    const zello = stepFloor(idleFloor(), { type: "zello-start", speaker: "สมชาย" });
    assert.equal(zello.effect, "take-zello");
    const blocked = stepFloor(zello.floor, { type: "livekit-start", speaker: "หน่วย 1", priority: false });
    assert.equal(blocked.effect, "ignore");
    const preempt = stepFloor(zello.floor, { type: "livekit-start", speaker: "หัวหน้า", priority: true });
    assert.equal(preempt.effect, "take-livekit");
    assert.equal(preempt.floor.holder, "livekit");
    const released = stepFloor(preempt.floor, { type: "livekit-stop", speaker: "หัวหน้า" });
    assert.equal(released.effect, "release");
    assert.equal(released.floor.holder, "idle");
  });
});

describe("zello logon", () => {
  it("uses channels as a list and omits the consumer token on Zello Work", () => {
    assert.equal(zelloWebSocketUrl({ network: "takbai", override: "" }), "wss://zellowork.io/ws/takbai");
    const work = zelloLogon({
      username: "bot",
      password: "secret",
      channel: "กู้ภัย",
      authToken: "ignored",
      network: "takbai",
      seq: 1,
    });
    assert.deepEqual(work["channels"], ["กู้ภัย"]);
    assert.equal("auth_token" in work, false);
    const consumer = zelloLogon({
      username: "bot",
      password: "secret",
      channel: "กู้ภัย",
      authToken: "jwt",
      network: "",
      seq: 1,
    });
    assert.equal(consumer["auth_token"], "jwt");
  });

  it("signs a developer token the Zello consumer API can verify", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const token = signZelloDevToken("issuer-1", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    const [header, payload, signature] = token.split(".");
    assert.ok(header && payload && signature);
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${payload}`);
    verifier.end();
    assert.equal(verifier.verify(publicKey, Buffer.from(signature, "base64url")), true);
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as { iss: string };
    assert.equal(claims.iss, "issuer-1");
  });

  it("normalizes a single-line PEM so Node can load the key and sign a token", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const smashed = pem.replace(/\n/g, " ").trim();
    const squashed = pem.replace(/\n/g, "");
    const escaped = pem.replaceAll("\n", "\\n");
    assert.throws(() => createPrivateKey(smashed));
    assert.throws(() => createPrivateKey(squashed));
    const normalized = normalizePrivateKeyPem(smashed);
    createPrivateKey(normalized);
    createPrivateKey(normalizePrivateKeyPem(squashed));
    createPrivateKey(normalizePrivateKeyPem(escaped));
    assert.match(normalized, /^-----BEGIN PRIVATE KEY-----\n/);
    assert.match(normalized, /\n-----END PRIVATE KEY-----\n$/);
    const bodyLines = normalized.trim().split("\n").slice(1, -1);
    assert.ok(bodyLines.every((line, index) => index === bodyLines.length - 1 || line.length === 64));
    const verify = (token: string) => {
      const [header, payload, signature] = token.split(".");
      assert.ok(header && payload && signature);
      const verifier = createVerify("RSA-SHA256");
      verifier.update(`${header}.${payload}`);
      verifier.end();
      assert.equal(verifier.verify(publicKey, Buffer.from(signature, "base64url")), true);
    };
    verify(signZelloDevToken("issuer-1", smashed));
    verify(signZelloDevToken("issuer-1", squashed));
    verify(signZelloDevToken("issuer-1", escaped));
    verify(signZelloDevToken("issuer-1", pem));
  });
});

describe("status", () => {
  it("marks the bridge busy only while Zello holds the floor", () => {
    const snapshot = createSnapshot({
      channel: "ตากใบ",
      livekit: "connected",
      zello: "online",
      floor: "zello",
      speaker: "สมชาย",
      livekitSpeaker: null,
      startedAt: 0,
      now: 5000,
    });
    assert.equal(snapshot.connected, true);
    assert.equal(snapshot.busy, true);
    assert.equal(snapshot.speaker, "สมชาย");
    assert.equal(snapshot.uptimeSeconds, 5);
    assert.equal(snapshot.livekitError, null);
  });
});
