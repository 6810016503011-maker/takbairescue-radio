# ระบบวิทยุสื่อสารเพื่อทีมกู้ภัย

หน้าจอควบคุมวิทยุสำหรับทีมอาสากู้ภัย สร้างด้วย TanStack Start, React, TypeScript และ Tailwind CSS รองรับหน้าจอมือถือและคอมพิวเตอร์ พร้อมโหมดกลางคืน

> **สถานะสำคัญ:** ตั้งค่า LiveKit และรหัสเข้าเครื่องตาม [SETUP-TH.md](./SETUP-TH.md) แล้ว หน้านี้เข้าห้องเสียงจริงได้ ไมโครโฟนเปิดเฉพาะตอนกดค้างเพื่อพูด และต้องเชื่อมต่อกับเปิดเครื่องพร้อมกันก่อนจึงส่งเสียงได้ พูดได้ทีละคน เว้นแต่มีรหัสสิทธิ์พิเศษ ช่องฉุกเฉินยังไม่เชื่อมระบบรับแจ้งเหตุ และแท็บบันทึกการสื่อสารยังเป็นที่ว่าง ผู้ดูแลดูประวัติการพูดได้ในศูนย์ผู้ดูแล อย่าใช้แอปนี้แทนช่องทางฉุกเฉินของหน่วยงาน

## ความต้องการ

- Bun หรือ Node.js พร้อม npm
- การเชื่อมต่ออินเทอร์เน็ตสำหรับติดตั้งแพ็กเกจและโหลดแบบอักษรภาษาไทย

ใช้ Bun ตามไฟล์ล็อกแพ็กเกจที่มากับโครงการ หรือใช้ npm ได้เช่นกัน

## ติดตั้งและเปิดใช้งาน

```bash
# ทางเลือกที่แนะนำ
bun install
bun run dev

# หรือใช้ npm
npm install
npm run dev
```

เปิด URL ที่เครื่องมือแสดงในหน้าต่างคำสั่งเพื่อใช้งาน

## ทดสอบและสร้างรุ่นใช้งาน

```bash
bun run test
bun run build
bun run preview
```

คำสั่ง `npm run test`, `npm run build` และ `npm run preview` ใช้แทนคำสั่ง Bun ได้

```bash
bun run typecheck
bun run lint
```

`bun run test` ตรวจกฎความปลอดภัยของ PTT การตรวจรหัสเข้าเครื่อง และการออก token โดยไม่ต้องมีเซิร์ฟเวอร์เสียง `bun run test:e2e` เป็นการทดสอบเบราว์เซอร์ ต้องเปิด `livekit-server --dev` และแอปไว้ก่อน

## เผยแพร่บน Netlify

โปรเจกต์สร้างด้วย `vite build` และปลั๊กอิน `@netlify/vite-plugin` ซึ่งเขียนฟังก์ชันเซิร์ฟเวอร์ตัวเดียวที่รับเส้นทาง `/*` ไฟล์ `netlify.toml` ตั้งค่า publish เป็น `dist/client` อย่าสั่ง deploy จากที่นี่ถ้ายังไม่ได้ตรวจค่า env บน Netlify

```bash
bun install
bun run test
bun run build
```

บน Netlify ให้เชื่อม repo แล้วปล่อยให้ใช้คำสั่งใน `netlify.toml` สถานะเซิร์ฟเวอร์ (ค่า LiveKit ที่ไม่ได้ล็อกด้วย env, รหัสที่แฮช, รายชื่อที่ถูกระงับ, ประวัติการพูด, เซสชัน) เก็บใน Netlify Blobs ชื่อ `rescue-radio` ข้อมูล blob ของเว็บที่ออนไลน์อยู่เดิมใช้โครงคนละแบบ จึงต้องตั้งค่าใหม่ผ่าน env หรือหน้า `/setup`

`bun run build` (และ `bun run build:netlify`) ยังใช้ปลั๊กอิน Netlify ตามเดิม ไซต์ทดสอบที่บัญชี Netlifyเต็มเครดิตย้ายไป Cloudflare Workers แล้ว สร้างด้วย `RADIO_HOST=cloudflare` (`bun run build:cloudflare` หรือ `bun run deploy:cloudflare`) ใช้ `@cloudflare/vite-plugin` ค่าคงที่ของไซต์ทดสอบอยู่ใน `wrangler.jsonc` ส่วนโปรดักชันอยู่คนละไฟล์ที่ `wrangler.prod.jsonc` ขึ้นโปรดักชันด้วย `RADIO_HOST=cloudflare wrangler deploy -c wrangler.prod.jsonc` ความลับใส่ด้วย `wrangler secret put` ห้ามใส่ในไฟล์ สถานะวิทยุเก็บใน Cloudflare KV ชื่อผูก `RADIO_STATE`

## Environment variables

ชื่อค่าอยู่ใน `.env.example` ไฟล์ `.env` จริงห้ามส่งต่อและห้ามใส่ใน git ไม่มีตัวแปรเหล่านี้ที่มี prefix `VITE_`

| ชื่อ | ใช้ทำอะไร |
| --- | --- |
| `LIVEKIT_URL` | ที่อยู่ WebSocket ของ LiveKit ถ้าตั้งคู่กับคีย์และรหัสลับ จะล็อกหน้า `/setup` |
| `LIVEKIT_API_KEY` | คีย์สำหรับเซ็น token อยู่ฝั่งเซิร์ฟเวอร์ |
| `LIVEKIT_API_SECRET` | รหัสลับสำหรับเซ็น token อยู่ฝั่งเซิร์ฟเวอร์ |
| `LIVEKIT_ROOM` | ชื่อห้องเสียง ค่าเริ่มต้น `rescue-takbai` |
| `RADIO_ACCESS_CODE` | รหัสทีมร่วม ถ้าเว้นว่าง ใช้รหัสที่บันทึกจาก `/setup` |
| `RADIO_PRIORITY_CODE` | รหัสสิทธิ์แทรกช่อง ถ้าเว้นว่าง ใช้ค่าที่บันทึกไว้ |
| `RADIO_ADMIN_PIN` | รหัสผู้ดูแลอย่างน้อย 10 ตัว ใช้เมื่อหน้าตั้งค่าถูกล็อกด้วย env |
| `BACKUP_WS_URL` | ที่อยู่ WebSocket ของช่องสื่อสารสำรอง |
| `BACKUP_WS_SECRET` | รหัสสำหรับเซ็นตั๋วเข้าช่องสำรองและการแจ้งเตือน |
| `ZELLO_BRIDGE_URL` | ที่อยู่ HTTPS ของสะพานเสียงในโฟลเดอร์ `bridge/` แอปจะดึง `{url}/status` |

ถ้าตั้ง `LIVEKIT_URL`, `LIVEKIT_API_KEY` และ `LIVEKIT_API_SECRET` ครบ หน้า `/setup` จะแก้ค่า LiveKit ไม่ได้ (`fromEnv: true`) รหัสทีม รหัสสิทธิ์พิเศษ และรหัสผู้ดูแลยังอ่านจาก env ตามตาราง ถ้า env ว่างจึงค่อยอ่านค่าที่แฮชไว้ใน Blobs หรือ KV

ก่อนสลับโปรดักชันมาที่โค้ดนี้ ต้องตั้งอย่างน้อย `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `RADIO_ACCESS_CODE`, `RADIO_ADMIN_PIN` (ยาวอย่างน้อย 10 ตัว) และถ้าจะใช้ช่องสำรองหรือ Zello ให้ตั้ง `BACKUP_WS_URL`, `BACKUP_WS_SECRET`, `ZELLO_BRIDGE_URL` ด้วย รายละเอียดภาษาไทยอยู่ใน [SETUP-TH.md](./SETUP-TH.md)

## English

This is the Tak Bai rescue push-to-talk console. `bun run build` (or `npm run build`) emits the Netlify site: static files in `dist/client` and one server function for `/*`. `RADIO_HOST=cloudflare` (`bun run build:cloudflare` / `bun run deploy:cloudflare`) builds the same app as a Worker with static assets and Cloudflare KV. The committed `wrangler.jsonc` is the TEST site; production uses `wrangler.prod.jsonc` via `RADIO_HOST=cloudflare wrangler deploy -c wrangler.prod.jsonc`. Do not deploy until the env vars above are set. Secrets stay in `wrangler secret put`, not in these files. LiveKit env vars lock `/setup`. Codes are hashed. Session tokens use an httpOnly cookie plus `sessionStorage`, not `localStorage`. `GET` on write-only APIs returns JSON 405.

## โครงสร้างโฟลเดอร์หลัก

```text
src/
  components/ui/       ส่วนควบคุมและหน้าตา UI
  hooks/               Hooks ที่ใช้ร่วมกัน
  lib/                 กฎสถานะวิทยุและเครื่องมือทั่วไป
  routes/              หน้าหลักและโครงหน้าของแอป
  test/                การทดสอบอัตโนมัติ
  styles.css           สี ธีม และรูปแบบรวม
public/                ไฟล์สาธารณะ เช่น favicon
```

## PTT และการตรวจสอบระบบวิทยุ

กฎ PTT ใน `src/lib/radio-console-state.ts` อนุญาตให้ส่งเสียงได้ก็ต่อเมื่อสถานะเชื่อมต่อเป็น `connected` และเครื่องเปิดอยู่พร้อมกันเท่านั้น หน้าจอไม่ได้ล็อกค่าออฟไลน์ไว้อีกต่อไป สถานะมาจาก LiveKit และไมโครโฟนจะเปิดเฉพาะตอนที่กด PTT ค้างไว้และกฎนี้ผ่าน

ก่อนใช้งานจริง ให้ทดสอบกับผู้ทดสอบในช่องทดสอบ โดยตรวจการกดค้าง การปล่อยปุ่ม การขาดการเชื่อมต่อ และสิทธิ์ไมโครโฟน

## แก้ไขหน้าตาในอนาคต

- ปรับหน้าหลักและมุมมองทั้งหมดใน `src/routes/index.tsx`
- ปรับสี ฟอนต์ และ Light/Night Mode ใน `src/styles.css`
- ปรับเงื่อนไขความปลอดภัยและป้ายสถานะใน `src/lib/radio-console-state.ts`
- เพิ่มหรือปรับการทดสอบใน `src/test/`
- หลังแก้ไข ให้รัน `bun run test` และ `bun run build` ก่อนเผยแพร่
