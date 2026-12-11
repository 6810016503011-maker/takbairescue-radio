import { useCallback, useEffect, useState } from "react";

import { readLocationPermission, requestLocationPermission, type LocationPermission } from "@/lib/ptt-location";
import "@/styles/dispatch-hud.css";

type MicState = "granted" | "denied" | "prompt" | "unsupported";

export function ReadinessPanel() {
  const [mic, setMic] = useState<MicState>("prompt");
  const [notify, setNotify] = useState<"granted" | "denied" | "prompt" | "unsupported">("prompt");
  const [location, setLocation] = useState<LocationPermission>("prompt");

  const refresh = useCallback(async () => {
    setLocation(await readLocationPermission());
    setNotify(notificationState());
    setMic(await microphoneState());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div>
      <h2 className="text-lg font-bold">ตรวจความพร้อม</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        อนุญาตไมโครโฟนเพื่อพูด และตำแหน่งที่ตั้งระหว่างกด PTT เท่านั้น ไม่ติดตามต่อเนื่อง
      </p>
      <div className="readiness-list">
        <Check
          title="ไมโครโฟน"
          detail={label(mic)}
          ok={mic === "granted"}
          action={mic === "granted" ? undefined : "อนุญาต"}
          onAction={async () => {
            try {
              const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
              for (const track of stream.getTracks()) track.stop();
            } catch {
              /* denied */
            }
            await refresh();
          }}
        />
        <Check
          title="การแจ้งเตือน"
          detail={label(notify)}
          ok={notify === "granted"}
          action={notify === "granted" || notify === "unsupported" ? undefined : "อนุญาต"}
          onAction={async () => {
            if ("Notification" in window) await Notification.requestPermission();
            await refresh();
          }}
        />
        <Check
          title="📍 ตำแหน่งที่ตั้ง — อนุญาต"
          detail={
            location === "granted"
              ? "ใช้เฉพาะตอนกดพูด ไม่ติดตามเบื้องหลัง"
              : location === "denied"
                ? "ไม่อนุญาต — กดพูดได้ตามปกติ แต่ไม่มีหมุดบนแผนที่"
                : location === "unsupported"
                  ? "อุปกรณ์นี้ไม่รองรับพิกัด"
                  : "กดเพื่ออนุญาตขณะใช้งาน"
          }
          ok={location === "granted"}
          action={location === "granted" || location === "unsupported" ? undefined : "อนุญาต"}
          onAction={async () => {
            await requestLocationPermission();
            await refresh();
          }}
        />
      </div>
    </div>
  );
}

function Check(props: {
  title: string;
  detail: string;
  ok: boolean;
  action?: string | undefined;
  onAction?: (() => void) | undefined;
}) {
  return (
    <div className="readiness-row">
      <div>
        <strong>
          {props.ok ? "✅ " : "⚪️ "}
          {props.title}
        </strong>
        <p>{props.detail}</p>
      </div>
      {props.action ? (
        <button type="button" className="dispatch-hud__btn" onClick={props.onAction}>
          {props.action}
        </button>
      ) : null}
    </div>
  );
}

function label(state: string): string {
  if (state === "granted") return "อนุญาตแล้ว";
  if (state === "denied") return "ไม่อนุญาต";
  if (state === "unsupported") return "ไม่รองรับ";
  return "ยังไม่ขออนุญาต";
}

function notificationState(): "granted" | "denied" | "prompt" | "unsupported" {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  return "prompt";
}

async function microphoneState(): Promise<MicState> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return "unsupported";
  const permissions = navigator.permissions;
  if (!permissions?.query) return "prompt";
  try {
    const status = await permissions.query({ name: "microphone" as PermissionName });
    if (status.state === "granted" || status.state === "denied") return status.state;
    return "prompt";
  } catch {
    return "prompt";
  }
}
