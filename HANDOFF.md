# คู่มือส่งมอบงานวิทยุกู้ภัยตากใบ (HANDOFF)

เอกสารนี้เขียนให้บอท Grok ตัวใหม่บนบัญชีใหม่ อ่านแล้วทำงานต่อได้โดยไม่ต้องถามซ้ำในเรื่องที่ตัดสินใจแล้ว เครื่องคอมพิวเตอร์ของบอทใหม่จะว่างเปล่า ไม่มีไฟล์จากเครื่องเก่า ค่าลับทั้งหมดต้องให้ผู้ใช้ใส่ผ่านช่องกรอกรหัสลับ (secret-request card) ห้ามให้ผู้ใช้วางค่าลับในแชท และห้ามพิมพ์ค่าลับลงในเอกสาร บันทึก หรือคำตอบใด ๆ

- วันที่จัดทำ: 23 พฤศจิกายน 2026 เวลาประมาณ 23:00 เขตเวลา Asia/Bangkok (UTC+7)
- เจ้าของโครงการ: ซูลกีปลี นือเร็ง (Sulkiflee Nuerang)
- ภาษาที่ใช้กับผู้ใช้: **ไทยเสมอ**
- ที่เก็บโค้ด: https://github.com/6810016503011-maker/takbairescue-radio (repo ส่วนตัว)
- สาขาเว็บ/Worker/สะพานที่ใช้จริง: `cursor/radio-parity-428d` (ยังไม่ถูกผสานเข้า `main`)
- สาขาแอป Android: `cursor/native-android-app`
- ไซต์โปรดักชันปัจจุบัน: Cloudflare Worker `takbairescue-radio` ที่ https://takbairescue-radio.takbairescue.workers.dev

---

## 1. กฎที่ต้องปฏิบัติทุกครั้ง

1. **พูดกับผู้ใช้เป็นภาษาไทยเสมอ**
2. **ไม่มีไซต์ทดลองก่อนขึ้นโปรดักชัน** ขึ้นของจริงเลย แล้วให้ผู้ใช้เป็นคนรายงานบั๊ก อย่าสร้างเว็บทดลองหรือดึงผู้ใช้ไปทดสอบไซต์ทดลองเป็นเงื่อนไขก่อน deploy
3. **ห้ามแก้ Netlify โปรดักชัน `takbairescuepoc`** เว้นแต่ผู้ใช้สั่งชัดเจน คีย์ LiveKit บน Netlify อ่านอย่างเดียวเท่านั้น อย่าปิดหรือพักไซต์จนกว่าผู้ใช้ยืนยันว่า Cloudflare ใช้ได้แล้ว เมื่อถึงตอนนั้นให้ **พัก (pause) ไม่ลบ**
4. **สะพาน Zello ได้เพียงตัวเดียวที่ล็อกอินเป็น `takbai-link`** ห้ามเปิดสะพานสองตัวพร้อมกันในห้องเดียวกัน เสียงจะวน และบัญชีบอทจะชนกัน
5. **ห้ามปลุกบริการ Render เก่าชื่อ `zello-bridge`** (รหัสบริการ `srv-dbquhplg1s2s7388pejg`) ที่ถูกพักไว้แล้ว ใช้เฉพาะ `takbai-zello-bridge-test` (`srv-dbu257bl550s739n389g`)
6. **ห้ามย่อหรือตัดโค้ดแอป (no minify / no R8 shrink)** แจกเป็น APK ตัวเต็มผ่านลิงก์ดาวน์โหลด `minSdk` 24 เป้าหมายคือมือถือ vivo ของทีม
7. **ไอคอน launcher ต้องไม่เปลี่ยน** โลโก้ตราโล่ทางการในหน้าจอต้องใช้แบบไม่ครอป
8. **เก็บ APK รุ่นเก่าทั้งหมด** ใน KV และในแมนิเฟสต์ ห้ามลบรายการหรือท่อนของรุ่นเก่าเว้นแต่ผู้ใช้สั่ง
9. **ก่อนเขียน KV โปรดักชัน ต้องสำรองคีย์ที่จะแตะก่อนเสมอ** หลังทดสอบบนของจริง ให้ลบข้อมูล probe แล้วคืนคีย์ที่ไม่ได้ตั้งใจเปลี่ยน
10. **ห้ามซื้อหรืออัปเกรดบริการเสียเงิน** (เช่น LiveKit Ship, Render Starter, R2, Durable Objects แบบเสียเงิน, แผนที่เสียเงิน) ถ้าผู้ใช้ไม่ได้อนุมัติชัดเจน ใช้ไทล์ฟรี: OSM และ Esri satellite
11. รองรับอุปกรณ์ PTT ภายนอกทุกทางที่ทำได้ และเล่นเสียงวิทยุเป็นโหมดสื่อ (media) ไม่ใช่สายโทรศัพท์
12. ข้อมูลโควตา LiveKit แสดงเฉพาะผู้ดูแล ไม่โชว์ให้ผู้ใช้ทั่วไป
13. โปรไฟล์ต้องซิงค์สด ทั้งตอนใช้ LiveKit และตอนใช้ช่องสำรอง
14. **ห้ามพิมพ์ค่าลับ** ทั้งรหัสผ่าน, API secret, PIN, โทเคน, เนื้อไฟล์ keystore, เนื้อไฟล์ `.env` / `.properties` รายการด้านล่างบอก **ชื่อตัวแปรและที่ต้องตั้งเท่านั้น**
15. งานที่ออกไปข้างนอกแบบย้อนกลับไม่ได้ (ส่งเมล, โพสต์, ซื้อของ, ลบของบนคลาวด์) ต้องได้รับคำสั่งชัดจากผู้ใช้ก่อน

---

## 2. สถาปัตยกรรมโดยรวม

ระบบวิทยุของทีมช่วยเหลือมีสี่ส่วนหลักทำงานด้วยกัน

```
เว็บ (Cloudflare Worker takbairescue-radio)
แอป Android TAKBAIRESCUEPOC
        │
        ├── ระบบหลัก: LiveKit Cloud ห้อง rescuetakbai
        │     wss://takbai-radio-qr5kbnff.livekit.cloud
        │
        └── ระบบสำรอง: WebSocket บนสะพาน Render
              wss://takbai-zello-bridge-test.onrender.com
              ห้อง rescuetakbai-backup

สะพาน Node บน Render (takbai-zello-bridge-test)
        ├── เข้า LiveKit ในชื่อผู้ใช้ Zello (เมื่อ LiveKit ใช้ได้)
        └── เข้าช่อง Zello หลัก «มูลนิธิเซิ่งหมู่ธารน้ำใจ เขตตากใบ»
              ผ่านบัญชีบอท takbai-link ตัวเดียว
```

- **เว็บคอนโซล:** TanStack Start + Vite รันเป็น Cloudflare Worker `takbairescue-radio` สถานะวิทยุเก็บใน KV ชื่อผูก `RADIO_STATE` (เนมสเปซ `takbairescue-radio-state` รหัส `c5a579475907476680b356907359054d`)
- **แค็ตตาล็อกแอป:** `/app` เป็นหน้าภาษาไทยรายการ APK, `/app/manifest.json` เป็นแมนิเฟสต์ (มี ETag), `/app/TAKBAIRESCUEPOC.apk` เสิร์ฟไฟล์ที่ชี้ใน `latest`, `/app/TAKBAIRESCUEPOC-<รุ่น>.apk` เสิร์ฟรุ่นนั้นโดยตรง
- **ไฟล์ APK ใน KV:** เก็บเป็นท่อนคีย์ `app:file:<ชื่อไฟล์>:<ดัชนี>` เริ่มที่ 0 ขนาดท่อนไม่เกิน 20 MiB และแมนิเฟสต์ที่คีย์ `app:manifest`
- **Durable Object `RadioRoom`:** เคยใช้ในรุ่น 1.0.15 แล้วถูกย้อนกลับแล้ว **ต้องคง migration ชื่อ `v1-radio-room` คลาส `RadioRoom` และการผูก `RADIO_ROOM` ไว้ในคอนฟิกโปรดักชัน** ถ้าถอดออก การ deploy ครั้งถัดไปจะพัง โค้ดคลาสยังอยู่ใน repo (`src/lib/radio-room.do.ts` และ `export` จาก `src/server.ts`) แต่**ไม่ใช่เส้นทางเสียงที่ใช้งานอยู่** อย่าตั้ง `RADIO_DO_URL` บน Render
- **สะพาน Zello / สำรองเสียง:** บริการบน Render ชื่อ `takbai-zello-bridge-test` URL `https://takbai-zello-bridge-test.onrender.com` โค้ดอยู่โฟลเดอร์ `bridge/` รันด้วย Docker ตอนนี้ช่องสำรอง WebSocket ชี้มาที่สะพานตัวนี้ ไม่ใช่ Worker `rescue-radio-backup` ตัวเก่า
- **Keepalive:** Worker แยกชื่อ `takbai-bridge-keepalive` cron ทุก 10 นาที ยิง `GET /health` ที่สะพาน เพื่อไม่ให้แผนฟรีของ Render หลับ ซอร์สอยู่บนเครื่องเก่าที่ `/workspace/bridge-keepalive` ไม่ได้อยู่ใน repo นี้ การ probe LiveKit อยู่ที่ cron ของ Worker วิทยุ ไม่ได้อยู่ที่ keepalive
- **LiveKit Cloud:** โปรเจกต์โปรดักชันห้อง `rescuetakbai` แผนฟรี 5,000 นาที/เดือน
- **แอป Android:** Kotlin/Compose ชื่อ TAKBAIRESCUEPOC แพ็กเกจ `th.takbairescue.radio` รุ่นปล่อยชี้เซิร์ฟเวอร์ Cloudflare โปรดักชันโดยตรง
- **Netlify เดิม:** https://takbairescuepoc.netlify.app ไซต์ `takbairescuepoc` **ยังเปิดอยู่** ห้ามแก้ ห้ามลบ จะพักทีหลังเมื่อผู้ใช้ยืนยันแล้วเท่านั้น ประวัติพูดใน blob `history` ของ Netlify **ไม่ได้ย้ายมา**

สถานะวิทยุ (รายชื่อ, แบน, รหัสส่วนตัว, ประวัติพูด ฯลฯ) อยู่ที่คีย์ `state` ใน KV โปรดักชัน PIN ผู้ดูแลเก็บเป็นแฮช scrypt ในคีย์นี้ ไม่มีตัวแปร `RADIO_ADMIN_PIN` บน Worker โปรดักชัน

---

## 3. สถานะโปรดักชัน ณ วันที่จัดทำเอกสาร

ตรวจล่าสุด 23 พฤศจิกายน 2026 เวลาประมาณ 22:54 เขตเวลา Asia/Bangkok

### 3.1 Cloudflare Worker โปรดักชัน

| รายการ | ค่า |
| --- | --- |
| ชื่อ Worker | `takbairescue-radio` |
| URL | https://takbairescue-radio.takbairescue.workers.dev |
| บัญชี Cloudflare | รหัสบัญชี `9eef56179f2a0ad1be2719a26400e086` (บัญชีที่ `wrangler whoami` ผูกกับ Hide My Email ของเจ้าของ) |
| เวอร์ชันที่ใช้อยู่ | `16c80058-7926-4943-ab96-75b54248487d` ขึ้นเมื่อ 23 พ.ย. 2026 ราว 22:46 เขตเวลา Asia/Bangkok (รุ่นก่อนหน้า `a3dfb012-ebf8-442d-8216-b245089f0533`) |
| โค้ดสาขาฐาน | `cursor/radio-parity-428d` ปลาย `5f320f6` (ผสาน PR #44) |
| KV | binding `RADIO_STATE` เนมสเปซ `takbairescue-radio-state` รหัส `c5a579475907476680b356907359054d` |
| cron | `*/10 * * * *` (probe LiveKit หลังโควตาหมดอายุเท่านั้น ไคลเอนต์ล้างธงเองไม่ได้) |
| `/api/radio-setup` | `fromEnv: true`, `backupUrl` = `wss://takbai-zello-bridge-test.onrender.com`, `zelloUrl` = `https://takbai-zello-bridge-test.onrender.com`, `minutesQuota` / `preferBackup` = true, `quotaUntil` = 1 ธ.ค. 2026 00:00 เขตเวลา Asia/Bangkok |
| Vite `build.target` | `chrome80` (และ safari13 / firefox78 / edge88) ห้ามถอด เพราะโทรศัพท์กู้ภัยใช้ Chrome 83 |

### 3.2 คำเตือนเรื่องไฟล์ Wrangler

ไฟล์ `wrangler.jsonc` ที่ commit ใน repo เป็นคอนฟิก **ไซต์ทดสอบ** (`name`: `takbairescue-radio-test`, KV รหัส `38cca45fedaa457ca26e57a186fe3dc3`, ห้อง `rescue-takbai-test`) **ห้าม** `wrangler deploy` จากไฟล์นี้โดยไม่สลับคอนฟิก จะไปถูกไซต์ทดสอบ หรือถ้าเผลอเปลี่ยนชื่อ Worker แล้วขึ้น อาจทับของจริง

ไฟล์ `wrangler.prod.jsonc` ใน repo (PR #10 ยังเปิดอยู่) **ล้าสมัยและไม่ครบ** ไม่มี `LIVEKIT_API_KEY` ไม่มี Durable Object / migration `v1-radio-room` ไม่มี cron และ `BACKUP_WS_URL` ยังชี้ Worker สำรองตัวเก่า ห้ามใช้ไฟล์นี้ขึ้นโปรดักชันตัวเดียว

คอนฟิกโปรดักชันที่ใช้ขึ้นของจริงล่าสุดอยู่บนเครื่องเก่าที่ `/workspace/trp-deploy/wrangler.jsonc` (**ยังไม่ commit และห้าม commit ทั้งไฟล์** เพราะมี `LIVEKIT_API_KEY`) ค่าที่เปิดเผยได้ในคอนฟิกชุดนี้:

- `name`: `takbairescue-radio`
- `account_id`: `9eef56179f2a0ad1be2719a26400e086`
- `main`: `./src/server.ts`
- `compatibility_date`: `2026-11-17`
- `compatibility_flags`: `["nodejs_compat"]`
- `workers_dev`: `true`
- cron `*/10 * * * *`
- Durable Object binding `RADIO_ROOM` คลาส `RadioRoom` และ migration แท็ก `v1-radio-room`
- KV binding `RADIO_STATE` รหัส `c5a579475907476680b356907359054d`
- vars: `LIVEKIT_URL` = `wss://takbai-radio-qr5kbnff.livekit.cloud`, `LIVEKIT_ROOM` = `rescuetakbai`, `ZELLO_BRIDGE_URL` = `https://takbai-zello-bridge-test.onrender.com`, `BACKUP_WS_URL` = `wss://takbai-zello-bridge-test.onrender.com`, และ `LIVEKIT_API_KEY` (ถือเป็นความลับในทางปฏิบัติ ห้ามพิมพ์ค่า ห้าม commit)

วิธีขึ้น Worker ที่ใช้แล้วได้ผล: คัดลอกคอนฟิกโปรดักชันทับ `wrangler.jsonc` ชั่วคราว แล้ว

```bash
RADIO_HOST=cloudflare NODE_ENV=production bunx vite build
RADIO_HOST=cloudflare bunx wrangler deploy
```

ตรวจชื่อ Worker ในคอนฟิกให้เป็น `takbairescue-radio` ก่อนทุกครั้ง หลังขึ้นแล้วให้คืน `wrangler.jsonc` เป็นชุดทดสอบ และตรวจ `/api/radio-setup` ว่า `fromEnv` เป็น true, `backupUrl` ชี้ Render, และ `/app/manifest.json` ยังเสิร์ฟได้ ห้ามใช้ `wrangler deploy -c wrangler.prod.jsonc` ตัวเดียว เพราะจะดึงคีย์และข้าม vite build ไม่ครบ

### 3.3 สะพาน Render และ keepalive

| รายการ | ค่า |
| --- | --- |
| ชื่อบริการ | `takbai-zello-bridge-test` |
| รหัสบริการ | `srv-dbu257bl550s739n389g` |
| URL | https://takbai-zello-bridge-test.onrender.com |
| ช่อง Zello | มูลนิธิเซิ่งหมู่ธารน้ำใจ เขตตากใบ |
| บัญชีบอท | `takbai-link` ได้เพียงอินสแตนซ์เดียว |
| แผน | แผนฟรี ประมาณ 750 ชั่วโมง/เดือน พอสำหรับบริการเดียวทั้งเดือน |
| สถานะที่ตรวจล่าสุด | `GET /health` HTTP 200, `zello=online`, `livekit=disconnected` (โควตานาทียังไม่รีเซ็ต), มี `backupClients` |

Render ดีพลอยอัตโนมัติเมื่อพุชโค้ดใน `bridge/` เข้าสาขาที่เชื่อมไว้ (สาขาฐาน `cursor/radio-parity-428d`) อย่าตั้ง `RADIO_DO_URL` บริการเก่า `zello-bridge` (`srv-dbquhplg1s2s7388pejg`) **ต้องถูกพักต่อไป**

Worker `takbai-bridge-keepalive` ยิง `GET https://takbai-zello-bridge-test.onrender.com/health` ทุก 10 นาที อย่าลบถ้ายังใช้แผนฟรีของ Render

### 3.4 แอป Android ที่แจกอยู่

| รายการ | ค่า |
| --- | --- |
| รุ่นล่าสุด | **1.0.17** `versionCode` **18** |
| sha256 | `0d7c282640425ae998b0880acacbf93f8b3e204e7bcb15459f40eba1a75f2c91` |
| ขนาด | 29,000,954 ไบต์ |
| ใบรับรอง | ชุดเดียวกับรุ่นก่อนหน้า (ลายนิ้วมือขึ้นต้น `c97a6a2c`) เซ็น v2, `minSdk` 24, ไม่ minify |
| ลิงก์หลัก | https://takbairescue-radio.takbairescue.workers.dev/app/TAKBAIRESCUEPOC.apk |
| ลิงก์รุ่นนี้ | https://takbairescue-radio.takbairescue.workers.dev/app/TAKBAIRESCUEPOC-1.0.17.apk |
| แค็ตตาล็อก | https://takbairescue-radio.takbairescue.workers.dev/app |
| แมนิเฟสต์ | https://takbairescue-radio.takbairescue.workers.dev/app/manifest.json (`latestVersion` 1.0.17, `latestVersionCode` 18, `mandatory` false) |
| สาขาแอป | `cursor/native-android-app` ปลาย `52fe801` (ผสาน PR #45) |

รุ่นที่ยังอยู่ในแมนิเฟสต์ (ต้องเก็บไว้): 1.0.1 ถึง 1.0.14 และ 1.0.16 ถึง 1.0.17

**รุ่น 1.0.15 ไม่ได้อยู่ในแมนิเฟสต์และไม่แจก** เป็นรุ่นที่ทำให้ WebSocket เป็นระบบหลักถาวรผ่าน Durable Object ผู้ใช้สั่งย้อนกลับไปใช้แบบ 1.0.14 (สลับอัตโนมัติ) แล้ว มีไฟล์ค้างบนเครื่องเก่าที่ `/workspace/takbairescuepoc/TAKBAIRESCUEPOC-1.0.15.apk` อย่าตั้งเป็น `latest` และอย่าเพิ่มกลับเข้าแมนิเฟสต์โดยไม่ถูกสั่ง

สำเนา APK บนเครื่องเก่า (บอทใหม่จะไม่มี): `/workspace/takbairescuepoc/TAKBAIRESCUEPOC-1.0.0.apk` ถึง `TAKBAIRESCUEPOC-1.0.17.apk` และสำเนาชื่อ `TAKBAIRESCUEPOC.apk` ที่ชี้รุ่นล่าสุด

### 3.5 Worker ทดสอบ (อย่าสับสนกับโปรดักชัน)

| รายการ | ค่า |
| --- | --- |
| ชื่อ Worker | `takbairescue-radio-test` |
| URL | https://takbairescue-radio-test.takbairescue.workers.dev |
| ห้อง LiveKit | `rescue-takbai-test` (คนละโปรเจกต์: `wss://radio-wce0ada4.livekit.cloud`) |
| KV binding `RADIO_STATE` | รหัสเนมสเปซ `38cca45fedaa457ca26e57a186fe3dc3` |

สะพาน Render ชี้ห้องโปรดักชันแล้ว Worker ทดสอบจึงไม่ได้ต่อกับ Zello อย่าใช้ไซต์ทดสอบเป็นเงื่อนไขก่อนขึ้นของจริง

---

## 4. การสลับระบบส่งเสียง และงานวันที่ 1 ธันวาคม

ผู้ใช้ยืนยันแล้วว่าใช้แบบเดิม สลับอัตโนมัติ ไม่ต้องเปลี่ยนอะไร (หลังทดลอง 1.0.15 แล้วสั่งย้อนกลับ)

- **ระบบหลัก:** LiveKit ห้อง `rescuetakbai` เมื่อใช้ได้
- **ระบบสำรอง:** WebSocket บนสะพาน Render ห้อง `rescuetakbai-backup` เมื่อ LiveKit ล้มหรือโควตานาทีหมด
- ห้ามส่งเสียงสองระบบพร้อมกัน
- ตอนทำเอกสารนี้โควตา LiveKit แผนฟรี (5,000 นาที/เดือน) หมดแล้ว ธงร่วม `preferBackup` / `minutesQuota` เป็น true จนถึง **1 ธ.ค. 2026 00:00 เขตเวลา Asia/Bangkok** ระบบจึงใช้ Render เป็นหลักชั่วคราว
- เมื่อถึงเวลานั้น ระบบต้องกลับไปใช้ LiveKit อัตโนมัติ (ไคลเอนต์ล้างธงเองไม่ได้ ธงหมดอายุตาม `quotaUntil` และ cron ของ Worker เป็นคน probe)
- บัญชี Grok Bot ชุดนี้จ่ายเดือนเดียว อาจหมดอายุก่อนวันที่ 1 ธ.ค. รูทีนที่เคยตั้งไว้ชื่อ `check-livekit-main-room-after-quota-reset` ตอน 08:00 เขตเวลา Asia/Bangkok (ครั้งเดียว แล้วลบหลังรายงาน) **อาจไม่รัน** บอทใหม่หรือผู้ใช้ต้องเช็คเอง

### สิ่งที่ต้องตรวจในวันที่ 1 ธันวาคม 2026 (หลัง 00:00 และอีกครั้งช่วงเช้า)

1. `GET /api/radio-setup` และ `GET /api/health` ของ Worker โปรดักชัน: `minutesQuota` / `preferBackup` ควรเป็น false หลังโควตารีเซ็ต (หรือธงหมดอายุ)
2. การเข้าร่วมห้อง LiveKit ต้องไม่ขึ้น 429 `connection minutes limit exceeded` อีก (ลอง `GET https://takbai-radio-qr5kbnff.livekit.cloud/rtc/validate` หรือดูล็อกสะพาน)
3. เว็บและแอปที่เปิดอยู่ควรสลับกลับไประบบหลักเอง โดยยังมี Render เป็นสำรองถ้า LiveKit ใช้ไม่ได้
4. `GET https://takbai-zello-bridge-test.onrender.com/health` ยัง 200, `zello=online` สะพานควรเข้า LiveKit ได้เมื่อมีคนใช้วิทยุ
5. ยังมี `takbai-link` แค่อินสแตนซ์เดียว บริการ `zello-bridge` เก่ายังถูกพัก อย่าซื้อ LiveKit Ship ถ้าผู้ใช้ไม่ได้อนุมัติ
6. ถ้าธงยังไม่ตกหรือลูกข่ายยังไม่กลับไป LiveKit ให้หาสาเหตุจาก cron / `quotaUntil` / โควตาจริง อย่าสลับระบบถาวรเอง

---

## 5. วิธีบิลด์ เซ็น และเผยแพร่ APK

งานแอปทำบนสาขา `cursor/native-android-app` ผ่านพูลรีเควสต์ แล้วค่อยบิลด์จากปลายสาขานั้น

### 5.1 เพิ่มเลขรุ่น

ใน `android/app/build.gradle.kts` เพิ่มทั้งคู่ทุกครั้ง:

- `versionName` เช่น จาก `1.0.17` เป็นรุ่นถัดไป
- `versionCode` ตัวเลขเต็ม ต้องมากกว่าของที่ติดตั้งแล้ว (ตอนนี้ 18)

คง `isMinifyEnabled = false`, `minSdk = 24`, `applicationId` = `th.takbairescue.radio` อย่าเปลี่ยนไอคอน launcher

### 5.2 บิลด์และเซ็น

บนเครื่องที่มี Android SDK และ JDK 17 (เครื่องเก่าใช้ `. /opt/android/env.sh` JDK ที่ `/opt/jdk17` SDK ที่ `/opt/android/sdk` platform 36, build-tools 36.0.0):

```bash
cd android
./gradlew testDebugUnitTest
./gradlew assembleRelease
# ไฟล์ที่ได้: android/app/build/outputs/apk/release/app-release.apk
```

การเซ็นรุ่นปล่อยอ่านจากไฟล์คุณสมบัติ **นอก repo** ค่าเริ่มต้น:

- ไฟล์คุณสมบัติ: `/home/box/.secrets/takbairescuepoc-release.properties`
- เปลี่ยนที่อยู่ได้ด้วยตัวแปรสภาพแวดล้อม `TAKBAI_SIGNING_PROPS`
- คีย์ในไฟล์คุณสมบัติ (ชื่อเท่านั้น): `storeFile`, `storePassword`, `keyAlias`, `keyPassword`
- ไฟล์ keystore ที่ `storeFile` ชี้บนเครื่องเก่า: `/home/box/.secrets/takbairescuepoc-release.jks`

**ไฟล์กุญแจนี้อยู่บนเครื่องบอทเก่าเท่านั้น ไม่ได้อยู่ใน GitHub และไม่เคยถูก commit** ถ้าหายหรือเปลี่ยนกุญแจ แอปเวอร์ชันใหม่จะติดตั้งทับของที่แจกไปแล้วไม่ได้ ทุกเครื่องต้องถอนแล้วลงใหม่ **ผู้ใช้ต้องดาวน์โหลดไฟล์ keystore และรหัสผ่านเก็บไว้เองอย่างปลอดภัยก่อนย้ายบัญชี** แล้วค่อยใส่ให้บอทใหม่ผ่านช่องกรอกรหัสลับ ห้าม commit ห้ามส่งในแชท และห้ามพิมพ์รหัสผ่าน

คัดลอกไฟล์ที่ได้ไปเก็บชื่อ `TAKBAIRESCUEPOC-<รุ่น>.apk` แล้วคำนวณขนาดกับ sha256 ตรวจว่าใบรับรองชุดเดียวกับรุ่นก่อน และไม่มี minify

### 5.3 เผยแพร่ผ่าน KV (สำรองก่อนทุกครั้ง)

บัญชี Cloudflare นี้ยังไม่เปิด R2 จึงเก็บ APK ใน KV เป็นท่อน เสิร์ฟด้วย `src/lib/app-download.ts`

รูปแบบคีย์:

- `app:manifest` เป็น JSON มีอย่างน้อย `latest`, `latestVersion`, `latestVersionCode`, `mandatory`, และ `files` ที่แต่ละไฟล์มี `size`, `sha256`, `chunks`
- `app:file:<ชื่อไฟล์>:<ดัชนี>` เป็นไบต์ดิบของท่อน ดัชนีเริ่มที่ 0
- ชื่อไฟล์ที่เส้นทางรับได้: `TAKBAIRESCUEPOC.apk` หรือ `TAKBAIRESCUEPOC-<รุ่น>.apk` เท่านั้น

ขั้นตอน (สมมติรุ่นใหม่คือ 1.0.18 เปลี่ยนเลขตามจริง):

```bash
# 0) สำรองแมนิเฟสต์ปัจจุบันก่อนเสมอ
npx wrangler kv key get "app:manifest" \
  --namespace-id=c5a579475907476680b356907359054d \
  > app-manifest-backup.json

# 1) แบ่งไฟล์เป็นท่อนไม่เกิน 20 MiB = 20971520 ไบต์
split -b 20971520 TAKBAIRESCUEPOC-1.0.18.apk apkpart_

# 2) คำนวณขนาดและ sha256 ของไฟล์เต็ม
stat -c %s TAKBAIRESCUEPOC-1.0.18.apk
sha256sum TAKBAIRESCUEPOC-1.0.18.apk

# 3) อัปโหลดแต่ละท่อน (ใช้รหัสเนมสเปซโปรดักชันเท่านั้น อย่าทับท่อนรุ่นเก่า)
npx wrangler kv key put "app:file:TAKBAIRESCUEPOC-1.0.18.apk:0" \
  --namespace-id=c5a579475907476680b356907359054d \
  --path apkpart_aa
npx wrangler kv key put "app:file:TAKBAIRESCUEPOC-1.0.18.apk:1" \
  --namespace-id=c5a579475907476680b356907359054d \
  --path apkpart_ab

# 4) อัปเดตแมนิเฟสต์: รวมรายการรุ่นเก่าทั้งหมด แล้วตั้ง latest เป็นไฟล์ใหม่
# ห้ามลบรายการรุ่นเก่า และห้ามใส่ 1.0.15 กลับไปเป็น latest
npx wrangler kv key put "app:manifest" \
  --namespace-id=c5a579475907476680b356907359054d \
  --path manifest.json
```

หลังอัปโหลด ให้โหลดทั้ง `/app/TAKBAIRESCUEPOC.apk` และลิงก์รุ่นย่อย แล้วเทียบขนาดกับ SHA-256 รวมถึง `/app/manifest.json` ว่า `latestVersionCode` ตรง

ตั้งแต่ 1.0.16 เครื่องที่เปิดแอปอยู่จะเห็นป้ายอัปเดตภายในไม่กี่วินาที (โพล `GET /api/radio-dispatch` ทุก 3 วินาที แบกรุ่นล่าสุด แคชในหน่วยความจำประมาณ 30 วินาที จึงขึ้นได้ราว 3 วินาทีถึงประมาณ 33 วินาที) และตรวจอีกครั้งตอนเปิดหรือกลับมาที่แอปด้วย `GET /app/manifest.json` แบบมี ETag/304 มีโพลสำรองทุก 60 นาที ป้ายเป็นภาษาไทย กดครั้งเดียวแล้วติดตั้ง ปิดได้แต่จะกลับมาเมื่อเปิดแอปครั้งถัดไป เครื่องที่ยังเป็น 1.0.14 หรือเก่ากว่า ต้องดาวน์โหลดมือหรือรอได้ถึง 12 ชั่วโมง

ระวังโควตา KV ด้านล่าง อย่าใช้ `wrangler kv key list` กับเนมสเปซโปรดักชันถ้าไม่จำเป็น

---

## 6. ข้อจำกัดแผนฟรี (สำคัญมาก)

| บริการ | ขีดจำกัดที่ชนแล้วหรือใกล้ชน | หมายเหตุ |
| --- | --- | --- |
| Cloudflare KV | 1,000 writes/วัน และ 1,000 lists/วัน | วันที่ 23 พ.ย. 2026 ชนลิมิต list (รหัส 10048) จึงมี PR #37 ให้เลิก list ตอนอ่านสารบบโปรไฟล์ ก่อนเขียนต้องสำรองแบบระบุคีย์ อย่า list ทั้งเนมสเปซ |
| Cloudflare Workers | 100,000 คำขอ/วัน | โพลจากแอปทุก 3 วินาทีกินโควตานี้ อย่าเพิ่มความถี่โดยไม่คิด |
| Durable Objects | เป็นฟีเจอร์เสียเงินถ้าจะใช้จริง | 1.0.15 ถูกย้อนแล้ว คง migration ไว้เพื่อให้ deploy ได้ อย่าซื้อแผนถ้าผู้ใช้ไม่ได้อนุมัติ |
| R2 | ยังไม่เปิดใช้ | เคยได้รหัสผิดพลาด 10042 จึงเก็บ APK ใน KV |
| Render | ประมาณ 750 ชั่วโมง/เดือน | พอสำหรับสะพานตัวเดียวทั้งเดือน ต้องมี keepalive ห้ามปลุกบริการที่สอง |
| LiveKit Cloud Build | 5,000 นาทีผู้เข้าร่วม/เดือน | หมดแล้วจนถึง 1 ธ.ค. 2026 สะพานที่ค้างในห้อง 24 ชั่วโมงเป็นสาเหตุหลัก อย่าซื้อ Ship (ประมาณ 50 ดอลลาร์/เดือน) ถ้าผู้ใช้ไม่ได้อนุมัติ |
| แผนที่ | ใช้ไทล์ฟรี OSM และ Esri satellite เท่านั้น | ห้ามเปิดบริการแผนที่เสียเงิน |

หลังทดสอบบนโปรดักชัน ให้ลบโปรไฟล์/เซสชัน probe แล้วคืน `profiles:index` (และคีย์อื่นที่แตะ) จากไฟล์สำรอง อย่าลบโปรไฟล์จริงของอาสา

---

## 7. ประวัติพูลรีเควสต์โดยย่อ

Repo: https://github.com/6810016503011-maker/takbairescue-radio  
สาขาเริ่มต้น `main` ยังค้างที่เอกสารตั้งต้นคอมมิต `c52b446` **อย่าผสานเข้า `main` ถ้าผู้ใช้ไม่ได้สั่ง**

งานเว็บ/Worker/สะพานผสานเข้า `cursor/radio-parity-428d` งานแอปผสานเข้า `cursor/native-android-app` อย่าผสานสาขาแอปทั้งก้อนเข้าสาขาเว็บ

พูลรีเควสต์ที่ยังเปิดอยู่และอย่าผสานมั่ว: `#1` (parity เข้า `main`), `#4`, `#5` (แอปเข้า parity), `#9`, `#10` (`wrangler.prod.jsonc` ล้าสมัย) งานที่จำเป็นจากชุดนี้ส่วนใหญ่ถูกผสานหรือขึ้นของจริงผ่านพูลรีเควสต์ชุดหลังแล้ว

| ชุด | พูลรีเควสต์ | สาระ |
| --- | --- | --- |
| ต้นทาง | #2 #3 | มิเตอร์, PTT ฮาร์ดแวร์, โลโก้ตราในแอป |
| สะพานต้นทาง | #6 #7 #8 #11 | สตรีม Zello ตาม PTT, คิวและ pacer, แก้เสียงขาดบนช่องหลัก (แพ็กเก็ต 120 ms) |
| โทน PTT | #12 #13 | แอป 1.0.4 เสียงเริ่ม/จบการพูด |
| โควตา LiveKit | #14 #15 | แอป 1.0.5 ข้อความเมื่อนาทีหมด และการต่อใหม่ |
| ช่องสำรองเสียง | #16 #17 | แอป 1.0.6 สำรอง WebSocket บน Render เมื่อ LiveKit ใช้ไม่ได้ |
| บัญชีรายชื่อสำรอง | #18 #19 | แอป 1.0.7 ไม่เด้งออกจากระบบเมื่อขาดการเชื่อม |
| หยุดไล่สลับช่อง | #20 #21 | แอป 1.0.8 ธงโควตาร่วมถึง 1 ธ.ค. และพยายามให้จอดับแล้วยังฟังได้ |
| ศูนย์สั่งการ | #22 #23 | แอป 1.0.9 ศูนย์สั่งการ, ฟังซ้ำ, ประกาศ, โปรไฟล์ |
| 1.0.10 | #24 #25 #26 | โปรไฟล์สดบนช่องสำรอง, หน้าตาผู้พูด, ศูนย์สั่งการบนมือถือ |
| 1.0.11 | #27–#30 | แผนที่, โลโก้ตราโล่, สีป้ายผู้พูด, รูปโปรไฟล์ |
| 1.0.12–1.0.13 | #31–#34 | สลับแผนที่ดาวเทียม, รูปโปรไฟล์สด, กันแผนที่ทำให้หน้าศูนย์สั่งการว่าง |
| 1.0.14 | #35–#37 | ตรวจสุขภาพ, แค็ตตาล็อก `/app`, ตรวจอัปเดตในแอป, เลิก KV list ในสารบบโปรไฟล์ |
| 1.0.15 แล้วย้อน | #38–#41 | เคยทำให้ WebSocket เป็นหลักถาวร ผู้ใช้สั่งย้อนกลับแบบ 1.0.14 แต่**คง migration ของ Durable Object** |
| 1.0.16 | #42 #43 | ป้ายอัปเดตขึ้นเร็ว และคืนการสลับอัตโนมัติ |
| 1.0.17 | #44 #45 | VOX ใช้ได้ทั้ง LiveKit และช่องสำรอง Render |

---

## 8. งานที่ยังต้องให้ผู้ใช้ทดบนเครื่องจริง

สิ่งเหล่านี้ทดสอบในสภาพจำลองหรือบนเครื่องบอทแล้ว แต่**ยังไม่ได้ทดบน vivo ของทีม** อย่าบอกว่าใช้ได้แน่นอนจนกว่าผู้ใช้จะยืนยัน

1. **VOX ในแอป 1.0.17** ผู้ใช้รายงานว่าไม่จับเสียงอัตโนมัติ สาเหตุที่แก้แล้วในโค้ด: VOX เคยเปิดไมค์เฉพาะตอนต่อ LiveKit แต่ตอนนี้ระบบอยู่ที่ Render และระดับเสียงที่แอปอ่านได้ต่ำกว่าความจริงประมาณ 10 dB ตอนนี้ VOX ใช้ได้ทั้งสองระบบ มีแถบระดับในหน้าตั้งค่า ความไวสูง/กลาง/ต่ำ ทำงานเฉพาะตอนเปิดแอปค้างไว้บนหน้าจอ และจะไม่แย่งตอนคนอื่นกำลังพูด ปุ่ม PTT ยังส่งได้ทันที ยังรอให้ผู้ใช้ลองพูดแล้วให้เครื่องอื่นฟัง
2. **ป้ายอัปเดตในแอป (ตั้งแต่ 1.0.16)** ควรเด้งภายในไม่กี่วินาทีเมื่อมีรุ่นใหม่ เครื่องที่ยังเป็น 1.0.14 ต้องลง 1.0.16 หรือ 1.0.17 ก่อนครั้งหนึ่ง
3. **จอดับแล้วยังฟังได้หรือไม่** (งานจาก 1.0.8 เป็นต้นมา) รอผลการทดบน vivo ของผู้ใช้
4. **พัก Netlify** ทำได้ต่อเมื่อผู้ใช้ยืนยันว่า Cloudflare ใช้ได้บนเครื่องจริง แล้วพัก ไม่ลบ
5. **ตรวจวันที่ 1 ธ.ค.** ตามหัวข้อ 4 เพราะรูทีนของบัญชี Grok ชุดนี้อาจไม่รัน

---

## 9. รายการชื่อค่าลับและตัวแปร (มีแต่ชื่อ ห้ามใส่ค่า)

คัดลอกรายการนี้ได้ ห้ามเติมค่าลงในเอกสารหรือแชท Repo นี้**ไม่มี GitHub Actions secret** ณ วันที่จัดทำ บอทใหม่ต้องขอค่าผ่านช่องกรอกรหัสลับ แล้วตั้งในที่ที่ระบุ

### 9.1 Cloudflare Worker โปรดักชัน (`takbairescue-radio`) — secret

ตั้งด้วย `wrangler secret put` ที่ Worker โปรดักชันเท่านั้น

- `LIVEKIT_API_SECRET`
- `RADIO_ACCESS_CODE`
- `RADIO_PRIORITY_CODE`
- `BACKUP_WS_SECRET`

ไม่มี `RADIO_ADMIN_PIN` เป็น secret ของ Worker โปรดักชัน PIN อยู่ในแฮชใน KV

### 9.2 Cloudflare Worker โปรดักชัน — vars (อยู่ในคอนฟิก ไม่ใช่ wrangler secret)

- `LIVEKIT_URL`
- `LIVEKIT_API_KEY` (ถือเป็นความลับในทางปฏิบัติ ห้ามพิมพ์ค่า แม้ตอนนี้เก็บเป็น var)
- `LIVEKIT_ROOM`
- `ZELLO_BRIDGE_URL`
- `BACKUP_WS_URL` (ค่าที่ใช้จริงคือ `wss://takbai-zello-bridge-test.onrender.com`)

ตัวแปรเครื่องมือดีพลอยบนเครื่อง:

- `CLOUDFLARE_API_TOKEN` (โทเคนบัญชีสำหรับ Wrangler)
- `RADIO_HOST` (ค่า `cloudflare` เมื่อบิลด์ขึ้น Workers)
- `NODE_ENV`

### 9.3 Cloudflare Worker ทดสอบ (`takbairescue-radio-test`)

ใช้ชื่อชุดเดียวกับโปรดักชัน แต่เป็น **คนละค่า / คนละโปรเจกต์ LiveKit / คนละห้อง** อย่าสลับไปใส่ของโปรดักชันบนทดสอบหรือกลับกันโดยไม่ตั้งใจ

### 9.4 LiveKit Cloud

- `LIVEKIT_URL`
- `LIVEKIT_API_KEY`
- `LIVEKIT_API_SECRET`
- `LIVEKIT_ROOM`

โปรดักชันกับทดสอบคนละโปรเจกต์ ชุดโปรดักชันต้องเป็นชุดเดียวกับที่เว็บ สะพาน Render และตั๋วจาก `POST /api/radio-token` ใช้

สำเนาอ่านอย่างเดียวของชุดโปรดักชันที่เคยดึงจาก Netlify Blobs `site:radio-settings/config` อยู่ที่ไฟล์บนเครื่องเก่า `/home/box/.secrets/prod-livekit.env` คีย์ในไฟล์ (ชื่อเท่านั้น): `PROD_LIVEKIT_URL`, `PROD_LIVEKIT_API_KEY`, `PROD_LIVEKIT_API_SECRET`, `PROD_LIVEKIT_ROOM`, `PROD_ACCESS_CODE`, `PROD_PRIORITY_CODE`, `PROD_ADMIN_PIN_HASH`, `PROD_ADMIN_PIN_SALT`

คีย์ LiveKit บน Netlify อ่านอย่างเดียว ห้ามแก้

### 9.5 สะพาน Render (`takbai-zello-bridge-test` / `srv-dbu257bl550s739n389g`)

จำเป็น:

- `LIVEKIT_URL`
- `LIVEKIT_API_KEY`
- `LIVEKIT_API_SECRET`
- `LIVEKIT_ROOM`
- `ZELLO_USERNAME` (ค่าที่ใช้คือ `takbai-link` ห้ามเปิดซ้ำสองอินสแตนซ์)
- `ZELLO_PASSWORD`
- `ZELLO_CHANNEL`
- `BACKUP_WS_SECRET` (ต้องตรงกับ Worker วิทยุ)

สำหรับบัญชี Consumer / Friends and Family (อย่างใดอย่างหนึ่ง):

- `ZELLO_AUTH_TOKEN`
- หรือคู่ `ZELLO_ISSUER` + `ZELLO_PRIVATE_KEY`

ทางเลือก: `ZELLO_CHANNEL_PASSWORD` (เก็บให้ผู้ดูแล โปรโตคอลไม่ส่งค่านี้), `ZELLO_WS_URL`, `ZELLO_BOT_IDENTITY` (ค่าเริ่มต้น `Zello`), `ZELLO_NETWORK` (ใช้เฉพาะ Zello Work ไม่ใช่ชุดปัจจุบัน), `PORT`

เครื่องมือแดชบอร์ด Render: `RENDER_API_KEY`

**อย่าตั้ง `RADIO_DO_URL`**

### 9.6 Netlify ไซต์ `takbairescuepoc` (อ่านอย่างเดียว)

ชื่อไซต์ `takbairescuepoc` URL https://takbairescuepoc.netlify.app รหัสไซต์ `fba23d19-fa48-43b0-9229-523122d00660` ทีมของเจ้าของโครงการ

รายชื่อที่เคยเห็นใน env ของไซต์: `BACKUP_WS_SECRET`, `BACKUP_WS_URL`, `ZELLO_BRIDGE_URL` ค่า LiveKit และรหัสเข้าใช้ชุดเดิมอยู่ใน Blobs `site:radio-settings/config`

เครื่องมืออ่าน: `NETLIFY_AUTH_TOKEN` อย่าใช้โทเคนนี้เพื่อเปลี่ยนหรือพักไซต์จนกว่าผู้ใช้จะยืนยันและสั่งพัก `ZELLO_BRIDGE_URL` บน Netlify เคยชี้สะพานเก่าที่ถูกพัก ห้ามไปแก้ถ้าผู้ใช้ไม่ได้สั่ง

### 9.7 การเซ็นแอป Android รุ่นปล่อย

ดูหัวข้อ 5.2 และ 10 คีย์ในไฟล์คุณสมบัติ: `storeFile`, `storePassword`, `keyAlias`, `keyPassword` ตัวแปรทางเลือก `TAKBAI_SIGNING_PROPS`

### 9.8 เครื่องมือบนเครื่อง

- `GH_TOKEN` หรือการเชื่อมต่อ GitHub ของบอทใหม่ (repo ไม่มี Actions secret)
- `CLOUDFLARE_API_TOKEN`
- อย่าใส่ค่าจริงลง `.env.example` หรือไฟล์ที่ commit และห้ามขึ้นต้นชื่อด้วย `VITE_` เพราะจะไหลไปเบราว์เซอร์

Worker สำรองตัวเก่า `rescue-radio-backup` (`wss://rescue-radio-backup.bvjcjhhffhgvc.workers.dev`) เคยเป็นช่องสำรองและ Web Push ตอนนี้โปรดักชันไม่ใช้เป็นเส้นทางเสียงแล้ว ถ้ายังมี `BACKUP_WS_SECRET` บนตัวนั้น อย่าไปสลับค่าจนสะพาน Render รับตั๋วไม่ได้

---

## 10. ไฟล์ที่ผู้ใช้ต้องสำรองก่อนย้ายบอท

พาธด้านล่างอยู่บนเครื่องบอทเก่าเท่านั้น บอทใหม่จะไม่มี ชื่อไฟล์เท่านั้น ห้ามเปิดอ่านค่าในแชท

1. `/home/box/.secrets/takbairescuepoc-release.jks` — กุญแจเซ็น APK รุ่นปล่อย **ไม่อยู่ใน repo** ถ้าหายจะติดตั้งทับแอปที่แจกไปแล้วไม่ได้ ผู้ใช้ต้องดาวน์โหลดและเก็บไฟล์นี้พร้อมรหัสผ่านเอง
2. `/home/box/.secrets/takbairescuepoc-release.properties` — ไฟล์รหัสผ่านและนามแฝงคีย์ของกุญแจข้างบน (คีย์ในไฟล์: `storeFile`, `storePassword`, `keyAlias`, `keyPassword`)
3. `/home/box/.secrets/prod-livekit.env` — สำเนาอ่านอย่างเดียวของค่า LiveKit และรหัสวิทยุโปรดักชัน (คีย์ตามหัวข้อ 9.4)

นอกจากไฟล์แล้ว ผู้ใช้ควรมีทางเข้า (หรือสำรองโทเคนผ่านช่องรหัสลับ) ไปยังบัญชี Cloudflare, repo GitHub นี้, แดชบอร์ด Render ของสะพานชุดปัจจุบัน, แดชบอร์ด Netlify แบบอ่านอย่างเดียว, บัญชี LiveKit Cloud โปรเจกต์โปรดักชันและโปรเจกต์ทดสอบ, และบัญชี Zello ของบอท `takbai-link` พร้อมโทเคนนักพัฒนา

ไฟล์อื่นที่พบบนเครื่องเก่าแต่ไม่ใช่กุญแจรุ่นปล่อยของโครงการนี้: `/home/box/.android/debug.keystore`

อย่าส่งเนื้อไฟล์เหล่านี้ในแชท อีเมล หรือเอกสารส่งมอบฉบับอื่น

บันทึกปฏิบัติการบนเครื่องเก่า (ไม่อยู่ใน repo, บอทใหม่จะไม่มี): `/workspace/takbairescuepoc/PROD-CLOUDFLARE-NOTES.md`

---

## 11. วิธีให้บอทใหม่เริ่มงาน

1. อ่านเอกสารนี้ทั้งฉบับ แล้วเชื่อมต่อ GitHub เข้า repo นี้ checkout สาขา `cursor/radio-parity-428d` สำหรับเว็บ/Worker และ `cursor/native-android-app` สำหรับแอป อย่าทำงานบน `main`
2. ขอค่าลับผ่านช่องกรอกรหัสลับตามหัวข้อ 9–10 โดยเฉพาะไฟล์ keystore และรหัสเซ็นแอป อย่าให้ผู้ใช้วางค่าในแชท
3. ตรวจของจริงโดยไม่เขียนอะไรก่อน: `/api/radio-setup`, `/api/health`, `/app/manifest.json`, `/health` ของสะพาน Render และชื่อ Worker ก่อน deploy
4. เมื่อจะขึ้นเว็บหรือแอปใหม่ ให้ใช้พูลรีเควสต์เข้าสาขาที่ถูก แล้วค่อย deploy ตามหัวข้อ 3.2 และ 5 สำรอง KV ก่อนเขียน
5. ในวันที่ 1 ธ.ค. 2026 ให้ตรวจตามหัวข้อ 4 แม้ผู้ใช้จะไม่ได้ทักมา
6. พูดกับผู้ใช้เป็นภาษาไทยเสมอ อย่าอ้างว่ารุ่นใหม่ใช้ได้บนเครื่องจริงจนกว่าผู้ใช้จะลองแล้ว

---

## 12. สิ่งที่ตัดสินใจกับผู้ใช้แล้ว (ย่อ)

- โปรดักชันจริงอยู่ที่ Cloudflare แล้ว Netlify ยังเปิดไว้ก่อน จะพักไม่ลบเมื่อผู้ใช้ยืนยัน
- ใช้ช่อง Zello หลัก «มูลนิธิเซิ่งหมู่ธารน้ำใจ เขตตากใบ» ช่อง «สื่อสารธารน้ำใจตากใบlink» เป็นทางถอยถ้าเข้าช่องหลักไม่ได้
- ระบบส่งเสียงเป็นแบบสลับอัตโนมัติ: LiveKit เป็นหลัก Render เป็นสำรอง เมื่อโควตาหมดหรือใช้ไม่ได้จะสลับไปสำรอง เมื่อใช้ได้จะกลับมาหลัก ผู้ใช้เลือก «ใช้แบบเดิม สลับอัตโนมัติ ไม่ต้องเปลี่ยนอะไร» และสั่งย้อน 1.0.15 แล้ว
- แอปเป็นเนทีฟ Kotlin ชื่อ TAKBAIRESCUEPOC รองรับแอนดรอยด์ตั้งแต่ API 24 แจก APK ตรง ตัวเต็มไม่ย่อโค้ด เป้าคือเครื่อง vivo ไอคอน launcher ไม่เปลี่ยน โลโก้ตราโล่ใช้แบบไม่ครอป
- เสียงวิทยุเป็นโหมดสื่อ ไม่ใช่สายโทรศัพท์ รองรับอุปกรณ์ PTT ภายนอกหลายทาง มีวิดีโอตอนเปิดแอป
- ไม่มีขั้นตอนเว็บทดลองก่อนขึ้นของจริง สะพานล็อกอิน `takbai-link` ได้ตัวเดียว ห้ามปลุกสะพานเก่า
- อัปเกรดบริการเสียเงินทุกชนิดรอคำตกลง ใช้ไทล์แผนที่ฟรี
- เก็บ APK เก่าทั้งหมด สำรอง KV ก่อนเขียน ลบข้อมูล probe หลังทด
- ข้อมูลโควตาเป็นเรื่องของผู้ดูแล โปรไฟล์ซิงค์สด

จบเอกสาร
