const PUSH_KEY = "rescue-radio-talk-push";

export function pushEnabled(): boolean {
  return typeof localStorage !== "undefined" && localStorage.getItem(PUSH_KEY) === "1";
}

export function workerHttpUrl(workerUrl: string): string {
  const url = new URL(workerUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  url.pathname = "";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

export function iosNeedsHomeScreen(userAgent: string, standalone: boolean): string | null {
  const iphone = /iPad|iPhone|iPod/u.test(userAgent);
  if (!iphone || standalone) return null;
  return "บน iPhone ต้องเพิ่มแอปไปที่หน้าจอโฮมก่อน จึงจะรับการแจ้งเตือนได้ เปิดใน Safari แล้วเลือก เพิ่มไปยังหน้าจอโฮม";
}

export function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined") return false;
  const navigatorWithStandalone = navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    navigatorWithStandalone.standalone === true
  );
}

export async function setTalkPush(input: {
  enabled: boolean;
  workerUrl: string;
  ticket: string;
}): Promise<"on" | "off" | "denied" | "unavailable"> {
  if (!input.enabled) {
    localStorage.setItem(PUSH_KEY, "0");
    await unsubscribePush(input.workerUrl, input.ticket);
    return "off";
  }
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return "unavailable";
  if ((await Notification.requestPermission()) !== "granted") return "denied";
  const vapid = await fetch(`${input.workerUrl}/push/vapid`);
  if (!vapid.ok) return "unavailable";
  const key = (await vapid.json()) as { publicKey?: string };
  if (!key.publicKey) return "unavailable";
  const registration = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const subscription = (
    await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeBase64Url(key.publicKey).buffer as ArrayBuffer,
    })
  ).toJSON();
  const saved = await fetch(`${input.workerUrl}/push/subscribe`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ticket: input.ticket,
      subscription: {
        endpoint: subscription.endpoint,
        p256dh: subscription.keys?.["p256dh"],
        auth: subscription.keys?.["auth"],
      },
    }),
  });
  if (!saved.ok) return "unavailable";
  localStorage.setItem(PUSH_KEY, "1");
  return "on";
}

export function notifyTalk(input: {
  workerUrl: string;
  liveKitToken: string;
  channel: string;
}): void {
  if (!input.workerUrl || !input.liveKitToken) return;
  const http = workerHttpUrl(input.workerUrl);
  void fetch("/api/backup-ticket", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: input.liveKitToken }),
  })
    .then((response) => response.json())
    .then((body: { ticket?: string }) => {
      if (!body.ticket) return;
      return fetch(`${http}/push/notify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ticket: body.ticket, channel: input.channel }),
      });
    })
    .catch(() => undefined);
}

async function unsubscribePush(workerUrl: string, ticket: string): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  const endpoint = subscription?.endpoint ?? "";
  await subscription?.unsubscribe();
  if (!endpoint || !ticket) return;
  await fetch(`${workerUrl}/push/unsubscribe`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ticket, endpoint }),
  }).catch(() => undefined);
}

function decodeBase64Url(value: string): Uint8Array {
  const padded =
    value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
