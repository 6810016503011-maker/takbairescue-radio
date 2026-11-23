import { useState } from "react";

import { displayCallsign, type PublicProfile } from "@/lib/dispatch-protocol";
import { compressProfilePhoto } from "@/lib/profile-photo";
import { getMyProfile, profilePhotoUrl, saveProfile, useProfiles } from "@/lib/profile-store";
import { PageIntro } from "@/components/radio/panels";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import "@/styles/dispatch-hud.css";

export function ProfilePanel(props: { token: string; identity: string | null; isAdmin: boolean }) {
  const { mine, profiles } = useProfiles(props.token);
  const me = mine ?? getMyProfile();
  return (
    <div className="space-y-6">
      <PageIntro title="โปรไฟล์ของฉัน" subtitle="ชื่อเรียก รูป และข้อมูลฉุกเฉินสำหรับวิทยุนี้" />
      {me || props.identity ? <ProfileForm token={props.token} profile={me} identity={props.identity ?? ""} /> : (
        <p className="text-sm text-muted-foreground">เข้าสู่ระบบวิทยุก่อนเพื่อแก้ไขโปรไฟล์</p>
      )}
      {props.isAdmin ? (
        <div className="space-y-3">
          <h2 className="text-lg font-bold">โปรไฟล์สมาชิก</h2>
          <ul className="grid gap-2">
            {Object.values(profiles).map((row) => (
              <li key={row.identity} className="rounded-xl border border-border px-3 py-3">
                <AdminCallsignRow token={props.token} profile={row} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function ProfileForm(props: { token: string; identity: string; profile: PublicProfile | null }) {
  const profile = props.profile;
  const [displayName, setDisplayName] = useState(profile?.displayName ?? "");
  const [callsign, setCallsign] = useState(profile?.callsign || props.identity);
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [unit, setUnit] = useState(profile?.unit ?? "");
  const [emergencyNote, setEmergencyNote] = useState(profile?.emergencyNote ?? "");
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const preview = photo
    ?? (profile && profile.photoVersion > 0 ? profilePhotoUrl(profile.identity, profile.photoVersion, props.token) : "");

  return (
    <form
      className="grid gap-4 rounded-2xl border border-border bg-card p-5"
      onSubmit={(event) => {
        event.preventDefault();
        setPending(true);
        setError(null);
        setSaved(false);
        void saveProfile(props.token, {
          displayName,
          callsign,
          phone,
          unit,
          emergencyNote,
          ...(photo ? { photo } : {}),
        })
          .then(() => setSaved(true))
          .catch((err: unknown) => setError(err instanceof Error && err.message === "callsign_taken" ? "ชื่อเรียกนี้มีผู้ใช้แล้ว" : "บันทึกไม่สำเร็จ"))
          .finally(() => setPending(false));
      }}
    >
      <div className="flex items-center gap-4">
        {preview ? <img className="profile-photo" src={preview} alt="" /> : <div className="profile-photo grid place-items-center font-extrabold">{(callsign || "?").slice(0, 2)}</div>}
        <div>
          <Label htmlFor="profile-photo">รูปโปรไฟล์</Label>
          <Input
            id="profile-photo"
            type="file"
            accept="image/*"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              void compressProfilePhoto(file)
                .then((data) => setPhoto(data))
                .catch(() => setError("ย่อรูปไม่สำเร็จ ลองเลือกรูปที่เล็กกว่า"));
            }}
          />
          <p className="mt-1 text-xs text-muted-foreground">ระบบจะครอปเป็นสี่เหลี่ยมจัตุรัสและย่อไม่เกิน 100 KB</p>
        </div>
      </div>
      <Field id="profile-callsign" label="ชื่อเรียก (call sign)" value={callsign} onChange={setCallsign} />
      <Field id="profile-name" label="ชื่อเล่น / ชื่อที่แสดง" value={displayName} onChange={setDisplayName} />
      <Field id="profile-phone" label="เบอร์โทร (เห็นเฉพาะผู้ดูแล)" value={phone} onChange={setPhone} />
      <Field id="profile-unit" label="หน่วย / ตำแหน่ง (ไม่บังคับ)" value={unit} onChange={setUnit} />
      <div>
        <Label htmlFor="profile-note">กรุ๊ปเลือด / ผู้ติดต่อฉุกเฉิน (ไม่บังคับ)</Label>
        <textarea
          id="profile-note"
          className="mt-1 w-full min-h-24 rounded-md border border-input bg-transparent px-3 py-2 text-sm"
          value={emergencyNote}
          onChange={(event) => setEmergencyNote(event.target.value)}
          maxLength={240}
        />
      </div>
      {error ? <p className="text-sm text-radio-red" role="alert">{error}</p> : null}
      {saved ? <p className="text-sm text-status-good">บันทึกแล้ว</p> : null}
      <Button type="submit" disabled={pending}>{pending ? "กำลังบันทึก…" : "บันทึกโปรไฟล์"}</Button>
    </form>
  );
}

function Field(props: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div>
      <Label htmlFor={props.id}>{props.label}</Label>
      <Input id={props.id} value={props.value} onChange={(event) => props.onChange(event.target.value)} />
    </div>
  );
}

function AdminCallsignRow(props: { token: string; profile: PublicProfile }) {
  const [callsign, setCallsign] = useState(props.profile.callsign);
  const [pending, setPending] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-3">
      {props.profile.photoVersion > 0 ? (
        <img className="member-avatar" src={profilePhotoUrl(props.profile.identity, props.profile.photoVersion, props.token)} alt="" />
      ) : (
        <div className="member-avatar">{displayCallsign(props.profile, props.profile.identity).slice(0, 2)}</div>
      )}
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{props.profile.displayName || props.profile.callsign}</div>
        <div className="text-xs text-muted-foreground">
          {props.profile.identity}
          {props.profile.phone ? ` · ${props.profile.phone}` : ""}
          {props.profile.unit ? ` · ${props.profile.unit}` : ""}
        </div>
      </div>
      <Input className="w-36" value={callsign} onChange={(event) => setCallsign(event.target.value)} aria-label="แก้ชื่อเรียก" />
      <Button
        type="button"
        variant="secondary"
        disabled={pending}
        onClick={() => {
          setPending(true);
          void saveProfile(props.token, { identity: props.profile.identity, callsign }).finally(() => setPending(false));
        }}
      >
        แก้ชื่อเรียก
      </Button>
    </div>
  );
}
