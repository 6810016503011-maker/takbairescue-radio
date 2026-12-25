import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { compressProfilePhoto } from "@/lib/profile-photo";
import {
  fetchMemberMe,
  loginMember,
  logoutMember,
  memberErrorMessage,
  readMemberSession,
  registerMember,
  saveMemberProfile,
  type MemberUser,
} from "@/lib/member-auth-client";

type Mode = "login" | "register" | "profile" | "pending" | "blocked";

export function MemberAuthGate(props: {
  notice?: string | null;
  onApproved: (session: string, user: MemberUser) => Promise<void>;
  onAdminPin: (callsign: string, pin: string) => Promise<boolean>;
}) {
  const [mode, setMode] = useState<Mode>("login");
  const [user, setUser] = useState<MemberUser | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminCallsign, setAdminCallsign] = useState("ผู้ดูแล");
  const [adminPin, setAdminPin] = useState("");

  async function refresh() {
    const session = readMemberSession();
    if (!session) {
      setUser(null);
      setMode("login");
      return;
    }
    const me = await fetchMemberMe(session);
    if (!me) {
      await logoutMember(session);
      setUser(null);
      setMode("login");
      return;
    }
    setUser(me);
    if (!me.profileComplete) setMode("profile");
    else if (me.status === "approved") {
      await props.onApproved(session, me);
    } else if (me.status === "pending") setMode("pending");
    else setMode("blocked");
  }

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => {
      if (readMemberSession()) void refresh();
    }, 15_000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submitLogin() {
    setPending(true);
    setError(null);
    const result = await loginMember({ username, password });
    setPending(false);
    if (!result.ok) {
      setError(memberErrorMessage(result.error));
      return;
    }
    setUser(result.user);
    if (!result.user.profileComplete) setMode("profile");
    else if (result.user.status === "approved") await props.onApproved(result.session, result.user);
    else if (result.user.status === "pending") setMode("pending");
    else setMode("blocked");
  }

  async function submitRegister() {
    if (password !== confirm) {
      setError("รหัสผ่านทั้งสองช่องไม่ตรงกัน");
      return;
    }
    setPending(true);
    setError(null);
    const result = await registerMember({ username, password });
    setPending(false);
    if (!result.ok) {
      setError(memberErrorMessage(result.error));
      return;
    }
    setUser(result.user);
    setMode("profile");
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col justify-center px-4 py-8">
      <div className="rounded-3xl border border-border bg-card p-6 shadow-sm">
        <img src="/logo-256.webp?v=3" alt="" className="mb-4 h-16 w-auto object-contain" />
        {props.notice ? <p className="mb-3 text-sm font-semibold text-radio-red">{props.notice}</p> : null}
        {mode === "login" || mode === "register" ? (
          <>
            <div className="mb-4 grid grid-cols-2 gap-2">
              <Button type="button" variant={mode === "login" ? "default" : "outline"} onClick={() => setMode("login")}>
                เข้าสู่ระบบ
              </Button>
              <Button
                type="button"
                variant={mode === "register" ? "default" : "outline"}
                onClick={() => setMode("register")}
              >
                สมัครสมาชิกใหม่
              </Button>
            </div>
            <h1 className="text-xl font-bold">{mode === "login" ? "เข้าสู่ระบบ" : "สมัครสมาชิกใหม่"}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              สมาชิกทุกคนต้องสมัครบัญชีและรอผู้ดูแลอนุมัติก่อนเข้าห้องวิทยุ
            </p>
            <form
              className="mt-4 grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void (mode === "login" ? submitLogin() : submitRegister());
              }}
            >
              <div>
                <Label htmlFor="member-username">ชื่อผู้ใช้</Label>
                <Input id="member-username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
              </div>
              <div>
                <Label htmlFor="member-password">รหัสผ่าน</Label>
                <Input
                  id="member-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                />
              </div>
              {mode === "register" ? (
                <div>
                  <Label htmlFor="member-confirm">ยืนยันรหัสผ่าน</Label>
                  <Input
                    id="member-confirm"
                    type="password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    autoComplete="new-password"
                  />
                </div>
              ) : null}
              {error ? <p className="text-sm text-radio-red">{error}</p> : null}
              <Button type="submit" disabled={pending} className="h-11">
                {pending ? "กำลังดำเนินการ…" : mode === "login" ? "เข้าสู่ระบบ" : "สมัครสมาชิก"}
              </Button>
            </form>
            <button
              type="button"
              className="mt-4 text-sm text-muted-foreground underline"
              onClick={() => setAdminOpen((value) => !value)}
            >
              เข้าสู่ระบบผู้ดูแล (Admin PIN)
            </button>
            {adminOpen ? (
              <form
                className="mt-3 grid gap-3 rounded-2xl border border-border p-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  setPending(true);
                  setError(null);
                  void props.onAdminPin(adminCallsign, adminPin).then((ok) => {
                    setPending(false);
                    if (!ok) setError("รหัสผู้ดูแลไม่ถูกต้อง");
                  });
                }}
              >
                <div>
                  <Label htmlFor="admin-callsign">ชื่อเรียกผู้ดูแล</Label>
                  <Input id="admin-callsign" value={adminCallsign} onChange={(e) => setAdminCallsign(e.target.value)} />
                </div>
                <div>
                  <Label htmlFor="admin-pin-login">รหัสผู้ดูแล</Label>
                  <Input
                    id="admin-pin-login"
                    type="password"
                    value={adminPin}
                    onChange={(e) => setAdminPin(e.target.value)}
                  />
                </div>
                <Button type="submit" disabled={pending}>
                  เข้าแผงผู้ดูแล
                </Button>
              </form>
            ) : null}
          </>
        ) : null}
        {mode === "profile" && user ? (
          <MemberProfileForm
            user={user}
            pending={pending}
            error={error}
            onSave={async (patch) => {
              setPending(true);
              setError(null);
              const saved = await saveMemberProfile(patch);
              setPending(false);
              if (!saved.ok) {
                setError(memberErrorMessage(saved.error));
                return;
              }
              setUser(saved.user);
              if (saved.user.status === "approved") await props.onApproved(readMemberSession(), saved.user);
              else setMode("pending");
            }}
            onLogout={async () => {
              await logoutMember();
              setUser(null);
              setMode("login");
            }}
          />
        ) : null}
        {mode === "pending" && user ? (
          <PendingCard
            user={user}
            onRefresh={() => void refresh()}
            onEdit={() => setMode("profile")}
            onLogout={async () => {
              await logoutMember();
              setUser(null);
              setMode("login");
            }}
          />
        ) : null}
        {mode === "blocked" && user ? (
          <div className="grid gap-3">
            <h1 className="text-xl font-bold">{user.status === "suspended" ? "บัญชีถูกระงับ" : "บัญชีถูกปฏิเสธ"}</h1>
            <p className="text-sm text-muted-foreground">
              {user.rejectedReason || "กรุณาติดต่อผู้ดูแลเพื่อขอใช้งานอีกครั้ง"}
            </p>
            <Button type="button" variant="outline" onClick={() => setMode("profile")}>
              แก้ไขโปรไฟล์ / ติดต่อผู้ดูแล
            </Button>
            <Button
              type="button"
              onClick={async () => {
                await logoutMember();
                setUser(null);
                setMode("login");
              }}
            >
              ออกจากระบบ
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function MemberProfileForm(props: {
  user: MemberUser;
  pending?: boolean;
  error?: string | null;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
  onLogout?: () => Promise<void>;
}) {
  const [fullName, setFullName] = useState(props.user.fullName);
  const [radioId, setRadioId] = useState(props.user.radioId);
  const [phone, setPhone] = useState(props.user.phone);
  const [avatar, setAvatar] = useState(props.user.avatarDataUrl);
  const [localError, setLocalError] = useState<string | null>(null);
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void props.onSave({ fullName, radioId, phone, ...(avatar ? { avatar } : {}) });
      }}
    >
      <h1 className="text-xl font-bold">โปรไฟล์ของฉัน</h1>
      <p className="text-sm text-muted-foreground">กรอกข้อมูลให้ครบ รูปโปรไฟล์ไม่บังคับ</p>
      <div>
        <Label htmlFor="full-name">ชื่อ-นามสกุล</Label>
        <Input id="full-name" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
      </div>
      <div>
        <Label htmlFor="radio-id">รหัสวิทยุ / นามเรียกขาน</Label>
        <Input id="radio-id" value={radioId} onChange={(e) => setRadioId(e.target.value)} placeholder="ตากใบ 01" required />
      </div>
      <div>
        <Label htmlFor="member-phone">เบอร์โทรศัพท์</Label>
        <Input id="member-phone" value={phone} onChange={(e) => setPhone(e.target.value)} required />
      </div>
      <div>
        <Label htmlFor="member-avatar">รูปโปรไฟล์ (ไม่บังคับ)</Label>
        {avatar ? <img src={avatar} alt="" className="mb-2 size-16 rounded-full object-cover" /> : null}
        <Input
          id="member-avatar"
          type="file"
          accept="image/*"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            void compressProfilePhoto(file)
              .then(setAvatar)
              .catch(() => setLocalError("ย่อรูปไม่สำเร็จ"));
          }}
        />
      </div>
      {props.error || localError ? <p className="text-sm text-radio-red">{props.error || localError}</p> : null}
      <Button type="submit" disabled={props.pending}>
        บันทึกโปรไฟล์
      </Button>
      {props.onLogout ? (
        <Button type="button" variant="outline" onClick={() => void props.onLogout?.()}>
          ออกจากระบบ
        </Button>
      ) : null}
    </form>
  );
}

function PendingCard(props: {
  user: MemberUser;
  onRefresh: () => void;
  onEdit: () => void;
  onLogout: () => Promise<void>;
}) {
  return (
    <div className="grid gap-3">
      <h1 className="text-xl font-bold">รอแอดมินอนุมัติ</h1>
      <p className="inline-flex w-fit rounded-full bg-amber-500/15 px-3 py-1 text-sm font-semibold text-amber-700">
        รอผู้ดูแลอนุมัติ
      </p>
      {props.user.avatarDataUrl ? (
        <img src={props.user.avatarDataUrl} alt="" className="size-16 rounded-full object-cover" />
      ) : null}
      <p>ชื่อ-นามสกุล: {props.user.fullName}</p>
      <p>รหัสวิทยุ: {props.user.radioId}</p>
      <p>ชื่อผู้ใช้: {props.user.username}</p>
      <Button type="button" onClick={props.onRefresh}>
        ตรวจสอบสถานะอีกครั้ง
      </Button>
      <Button type="button" variant="outline" onClick={props.onEdit}>
        แก้ไขโปรไฟล์ของฉัน
      </Button>
      <Button type="button" variant="ghost" onClick={() => void props.onLogout()}>
        ออกจากระบบ
      </Button>
    </div>
  );
}
