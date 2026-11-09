import { expect, test, type Page } from "@playwright/test";
import { RoomServiceClient, TrackSource, type ParticipantInfo } from "livekit-server-sdk";

// Requires `livekit-server --dev` and `bun run dev` with .env pointing at it.
const accessCode = process.env["RADIO_ACCESS_CODE"] ?? "rescue-dev-code";
const roomName = process.env["LIVEKIT_ROOM"] ?? "rescue-takbai";
const rooms = new RoomServiceClient(
  process.env["LIVEKIT_HTTP_URL"] ?? "http://127.0.0.1:7880",
  process.env["LIVEKIT_API_KEY"] ?? "devkey",
  process.env["LIVEKIT_API_SECRET"] ?? "secret",
);

test("token endpoint, room join, PTT publish, and remote audio", async ({
  page,
  browser,
  request,
}) => {
  const denied = await request.post("/api/radio-token", {
    data: { callsign: "unit-denied", accessCode: "wrong-code" },
  });
  expect(denied.status()).toBe(401);
  const deniedBody = (await denied.json()) as { token?: string; error?: string };
  expect(deniedBody.error).toBe("invalid_code");
  expect(deniedBody.token).toBeUndefined();

  const stamp = Date.now().toString().slice(-6);
  const listener = `listener-${stamp}`;
  const speaker = `speaker-${stamp}`;

  await signIn(page, listener);
  await expect(page.getByText("เชื่อมต่อแล้ว").first()).toBeVisible();
  await expect.poll(() => micState(listener)).toBe("none");

  const other = await browser.newPage();
  await signIn(other, speaker);
  await expect(other.getByText("เชื่อมต่อแล้ว").first()).toBeVisible();
  await expect(page.getByText("2 คน").first()).toBeVisible();

  const ptt = other.getByRole("button", { name: "กดค้างเพื่อพูด" });
  await expect(ptt).toBeEnabled();
  const box = await ptt.boundingBox();
  if (!box) throw new Error("PTT button was not visible");
  await other.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await other.mouse.down();

  await expect.poll(() => micState(speaker)).toBe("live");
  await expect.poll(() => micState(listener)).not.toBe("live");
  await expect
    .poll(() =>
      page.locator("#radio-remote-audio audio").evaluateAll((elements) =>
        elements.some((element) => {
          const media = element as HTMLAudioElement;
          return media.srcObject !== null;
        }),
      ),
    )
    .toBe(true);

  await other.mouse.up();
  await expect.poll(() => micState(speaker)).toBe("muted");
  await other.close();
});

async function signIn(page: Page, callsign: string) {
  await page.goto("/");
  const dialog = page.getByRole("dialog");
  // The first click can land before hydration attaches the handler.
  await expect(async () => {
    if (await dialog.isVisible()) return;
    await page.getByRole("button", { name: "เข้าสู่ระบบวิทยุ" }).first().click();
    await expect(dialog).toBeVisible({ timeout: 1500 });
  }).toPass();
  await page.getByLabel("ชื่อเรียก").fill(callsign);
  await page.getByLabel("รหัสเข้าเครื่อง").fill(accessCode);
  await page.getByRole("button", { name: "เปิดวิทยุ" }).click();
}

async function micState(identity: string): Promise<"none" | "muted" | "live" | "missing"> {
  let people: ParticipantInfo[];
  try {
    people = await rooms.listParticipants(roomName);
  } catch {
    return "missing";
  }
  const person = people.find((entry) => entry.identity === identity);
  if (!person) return "missing";
  const mic = person.tracks.find((track) => track.source === TrackSource.MICROPHONE);
  if (!mic) return "none";
  return mic.muted ? "muted" : "live";
}
