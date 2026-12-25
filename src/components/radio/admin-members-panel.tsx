import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { readAdminPin } from "@/lib/member-auth-client";

type MemberRow = {
  username: string;
  status: string;
  fullName: string;
  radioId: string;
  phone: string;
  avatarDataUrl: string;
  createdAt: string;
};

export function AdminMembersPanel(props: { adminToken: string; pin?: string }) {
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const pin = props.pin || readAdminPin();

  async function load() {
    const response = await fetch("/api/admin/members", {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ action: "list", token: props.adminToken, pin }),
    });
    const body = (await response.json()) as { ok?: boolean; members?: MemberRow[]; pendingCount?: number };
    if (body.ok) {
      setMembers(body.members ?? []);
      setPendingCount(body.pendingCount ?? 0);
    }
  }

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.adminToken, pin]);

  async function act(action: string, username: string, extra: Record<string, unknown> = {}) {
    const response = await fetch("/api/admin/members", {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ action, username, token: props.adminToken, pin, ...extra }),
    });
    const body = (await response.json()) as { ok?: boolean; error?: string; temporaryPassword?: string };
    if (!body.ok) {
      setMessage(body.error || "ทำรายการไม่สำเร็จ");
      return;
    }
    if (body.temporaryPassword) setMessage(`รหัสผ่านชั่วคราว: ${body.temporaryPassword}`);
    else setMessage("บันทึกแล้ว");
    await load();
  }

  const pending = members.filter((row) => row.status === "pending");
  const approved = members.filter((row) => row.status === "approved" || row.status === "suspended");

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-border bg-card p-5">
        <h2 className="text-lg font-bold">
          รออนุมัติ {pendingCount > 0 ? <span className="ml-2 rounded-full bg-radio-red px-2 py-0.5 text-xs text-white">{pendingCount}</span> : null}
        </h2>
        {pending.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">ยังไม่มีผู้สมัครรออนุมัติ</p> : null}
        <ul className="mt-3 grid gap-3">
          {pending.map((row) => (
            <li key={row.username} className="rounded-xl border border-border p-3">
              <div className="flex items-center gap-3">
                {row.avatarDataUrl ? <img src={row.avatarDataUrl} alt="" className="size-12 rounded-full object-cover" /> : null}
                <div>
                  <p className="font-semibold">{row.fullName || row.username}</p>
                  <p className="text-xs text-muted-foreground">
                    {row.username} · {row.phone} · {new Date(row.createdAt).toLocaleString("th-TH")}
                  </p>
                </div>
              </div>
              <Input
                className="mt-2"
                value={edits[row.username] ?? row.radioId}
                onChange={(event) => setEdits((current) => ({ ...current, [row.username]: event.target.value }))}
                aria-label="แก้รหัสวิทยุก่อนอนุมัติ"
              />
              <div className="mt-2 flex gap-2">
                <Button
                  type="button"
                  className="bg-emerald-600 text-white hover:bg-emerald-700"
                  onClick={() => void act("approve", row.username, { radioId: edits[row.username] ?? row.radioId, fullName: row.fullName })}
                >
                  อนุมัติ
                </Button>
                <Button type="button" variant="destructive" onClick={() => void act("reject", row.username)}>
                  ปฏิเสธ
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section className="rounded-2xl border border-border bg-card p-5">
        <h2 className="text-lg font-bold">บัญชีสมาชิก</h2>
        <ul className="mt-3 grid gap-3">
          {approved.map((row) => (
            <li key={row.username} className="rounded-xl border border-border p-3">
              <p className="font-semibold">
                {row.fullName} · {row.radioId}
              </p>
              <p className="text-xs text-muted-foreground">
                {row.username} · {row.status === "suspended" ? "ระงับอยู่" : "อนุมัติแล้ว"}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => void act("reset-password", row.username)}>
                  รีเซ็ตรหัสผ่าน
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const next = window.prompt("รหัสวิทยุใหม่", row.radioId);
                    if (next) void act("update", row.username, { radioId: next });
                  }}
                >
                  แก้รหัสวิทยุ
                </Button>
                {row.status === "suspended" ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => void act("unsuspend", row.username)}>
                    ยกเลิกระงับ
                  </Button>
                ) : (
                  <Button type="button" variant="destructive" size="sm" onClick={() => void act("suspend", row.username)}>
                    ระงับการใช้งาน
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
        {message ? <p className="mt-3 text-sm">{message}</p> : null}
      </section>
    </div>
  );
}

export function usePendingMemberCount(adminToken: string, pin = ""): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!adminToken && !pin) return;
    let cancelled = false;
    const load = async () => {
      const response = await fetch("/api/admin/members", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "list", token: adminToken, pin: pin || readAdminPin() }),
      });
      const body = (await response.json()) as { pendingCount?: number };
      if (!cancelled && typeof body.pendingCount === "number") setCount(body.pendingCount);
    };
    void load();
    const id = window.setInterval(() => void load(), 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [adminToken, pin]);
  return count;
}
