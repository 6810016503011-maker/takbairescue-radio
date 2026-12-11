# สะพานเสียง LiveKit ↔ Zello

โปรแกรมนี้เป็นโปรเซสยาว ๆ ที่เข้าห้อง LiveKit เป็นผู้ใช้ชื่อ `Zello` และเข้าช่อง Zello ผ่าน Channel API (`wss://zello.io/ws` หรือ `wss://zellowork.io/ws/<network>`) เพื่อส่งเสียงสองทาง

- คนพูดในเว็บ: บอทได้เสียง PCM จาก LiveKit แปลงเป็น Opus 20 ms / 16 kHz แล้วส่ง `start_stream` ตามด้วยแพ็กเก็ตไบนารี และ `stop_stream` เมื่อปล่อยปุ่ม
- คนพูดใน Zello: บอทได้ `on_stream_start` และแพ็กเก็ต Opus แล้วปล่อยแทร็กไมโครโฟนเข้าห้อง LiveKit เมื่อจบจะส่งข้อความ end-of-transmission (`topic: eot`) แล้วถอดแทร็ก เพื่อให้เว็บเล่นเสียงสิ้นสุดข้อความ
- พูดได้ทีละฝั่ง รหัสสิทธิ์พิเศษของ LiveKit แทรกเสียงจาก Zello ได้ เสียงของบอทเองไม่ถูกส่งย้อนกลับ

เว็บอ่านสถานะที่ `GET /status` และ `GET /health` (มี CORS)

## สิ่งที่ต้องเตรียม

1. บัญชีบอทใน Zello ที่เป็นสมาชิกของช่องแล้ว ถ้าเป็นช่องที่มีรหัส ให้ใส่บัญชีนี้ในช่องจากคอนโซล Zello Channel API ไม่มีช่องรหัสช่องในคำสั่ง `logon`
2. ชื่อช่อง (`ZELLO_CHANNEL`)
3. อย่างใดอย่างหนึ่ง
   - **Zello Work:** ชื่อเน็ตเวิร์ก `ZELLO_NETWORK` ไม่ต้องใช้โทเคนนักพัฒนา
   - **Zello Friends and Family / Consumer:** โทเคนนักพัฒนา `ZELLO_AUTH_TOKEN` หรือคู่ `ZELLO_ISSUER` + `ZELLO_PRIVATE_KEY` (PEM) จากหน้านักพัฒนาของ Zello
4. ค่า LiveKit ชุดเดียวกับเว็บ: URL, API key, API secret, ชื่อห้อง
5. ที่โฮสต์โปรเซสยาว เช่น Render หรือ Fly.io Netlify Functions ถือ WebSocket ไม่ได้

บัญชีฟรีของแอป Zello ทั่วไปมักไม่มี Channel API ใช้ Zello Work หรือบัญชีนักพัฒนาที่ออก JWT ได้

## ตัวแปรแวดล้อม

| ชื่อ | จำเป็น | ความหมาย |
| --- | --- | --- |
| `LIVEKIT_URL` | ใช่ | เช่น `wss://xxx.livekit.cloud` |
| `LIVEKIT_API_KEY` | ใช่ | |
| `LIVEKIT_API_SECRET` | ใช่ | |
| `LIVEKIT_ROOM` | ใช่ | ห้องเดียวกับเว็บ เช่น `rescue-takbai-test` |
| `ZELLO_USERNAME` | ใช่ | ชื่อผู้ใช้บอท |
| `ZELLO_PASSWORD` | ใช่ | รหัสของบอท |
| `ZELLO_CHANNEL` | ใช่ | ชื่อช่อง |
| `ZELLO_NETWORK` | Work | ชื่อเน็ตเวิร์ก Zello Work |
| `ZELLO_AUTH_TOKEN` | Consumer | JWT ที่ออกแล้ว |
| `ZELLO_ISSUER` | Consumer | ผู้ออกโทเคน ถ้าไม่มี `ZELLO_AUTH_TOKEN` |
| `ZELLO_PRIVATE_KEY` | Consumer | PEM หรือพาธไฟล์คีย์ |
| `ZELLO_CHANNEL_PASSWORD` | ไม่ | เก็บไว้ให้ผู้ดูแล โปรโตคอลไม่ส่งค่านี้ |
| `ZELLO_WS_URL` | ไม่ | ทับที่อยู่ WebSocket |
| `ZELLO_BOT_IDENTITY` | ไม่ | ค่าเริ่มต้น `Zello` |
| `PORT` | ไม่ | พอร์ตสถานะ ค่าเริ่มต้น `8080` |

บนเว็บตั้ง `ZELLO_BRIDGE_URL` เป็นที่อยู่ HTTPS ของบริการนี้ เช่น `https://takbai-zello.onrender.com` ไม่ต้องมี `/status` ท้าย

## รันและทดสอบ

```bash
cd bridge
npm install
npm test
npm run build
npm start
```

## ขึ้น Render

1. New Web Service จาก repo นี้
2. Root directory: `bridge`
3. Runtime: Docker (`Dockerfile` ในโฟลเดอร์นี้)
4. Health check path: `/health`
5. ใส่ตัวแปรด้านบน แล้ว deploy
6. คัดลอก URL ของบริการไปใส่ `ZELLO_BRIDGE_URL` บน Netlify แล้ว redeploy เว็บ

## ขึ้น Fly.io

```bash
cd bridge
fly launch --no-deploy
fly secrets set LIVEKIT_URL=... LIVEKIT_API_KEY=... LIVEKIT_API_SECRET=... LIVEKIT_ROOM=... \
  ZELLO_USERNAME=... ZELLO_PASSWORD=... ZELLO_CHANNEL=... ZELLO_NETWORK=...
fly deploy
```

เปิดพอร์ต `8080` และใช้ `/health` เป็น health check รันเพียงอินสแตนซ์เดียว เพราะสถานะว่าใครกำลังพูดอยู่ในหน่วยความจำ

## ข้อจำกัด

- Zello Work กับ Consumer คนละที่อยู่และคนละวิธีเข้า บัญชีฟรีในแอปมือถืออย่างเดียวมักต่อ Channel API ไม่ได้
- เสียงที่ส่งเข้า Zello เป็น Opus 16 kHz โมโน เฟรมละ 20 ms หนึ่งเฟรมต่อแพ็กเก็ต
- ถ้า Zello ส่งเฟรม 60 ms บอทยังถอด Opus ได้ แต่ตั้งค่าส่งออกไว้ที่ 20 ms
- รหัสช่องของ Zello ไม่ถูกส่งใน `logon` ต้องเชิญบัญชีบอทเข้าช่องก่อน
- มีบอทได้ตัวเดียวต่อหนึ่งห้อง ถ้าเปิดสองตัว เสียงจะวน

---

# LiveKit ↔ Zello audio bridge

Long-running process that joins a LiveKit room as `Zello` and a Zello channel through the Channel API, and cross-patches audio both ways.

Web users are forwarded as Opus (`start_stream`, 9-byte audio packets, `stop_stream`). Zello users are published as a LiveKit microphone track. When that stream ends the bot sends an `eot` data message and unpublishes the track so the web app plays the end tone. One side talks at a time. A LiveKit priority attribute can break in. The bot's own audio is not sent back to its source.

`GET /status` and `GET /health` return JSON and allow browser CORS. Point the web app's `ZELLO_BRIDGE_URL` at this service's HTTPS origin.

## What you must create

1. A Zello bot user that is already a member of the channel. The Channel API logon has no channel-password field, so `ZELLO_CHANNEL_PASSWORD` is recorded for operators and is not sent.
2. The channel name.
3. One of:
   - **Zello Work:** `ZELLO_NETWORK`. No developer token.
   - **Zello Friends and Family / consumer:** `ZELLO_AUTH_TOKEN`, or `ZELLO_ISSUER` plus `ZELLO_PRIVATE_KEY` (PEM) from Zello's developer console.
4. The same LiveKit URL, key, secret, and room the web app uses.
5. A host that can hold WebSockets (Render or Fly.io). Netlify Functions cannot run this process.

A normal free Zello mobile account usually cannot use the Channel API. Use Zello Work, or a consumer developer account that can issue the JWT.

## Run

```bash
cd bridge
npm install
npm test
npm run build
npm start
```

## Render

1. New Web Service from this repo.
2. Root directory: `bridge`.
3. Runtime: Docker.
4. Health check path: `/health`.
5. Set the env vars above and deploy.
6. Put the service origin in the Netlify `ZELLO_BRIDGE_URL` and redeploy the web app.

## Fly.io

```bash
cd bridge
fly launch --no-deploy
fly secrets set LIVEKIT_URL=... LIVEKIT_API_KEY=... LIVEKIT_API_SECRET=... LIVEKIT_ROOM=... \
  ZELLO_USERNAME=... ZELLO_PASSWORD=... ZELLO_CHANNEL=... ZELLO_NETWORK=...
fly deploy
```

Expose port `8080`. Run a single instance; the floor holder is kept in memory.

## Limits

- Work and consumer Zello use different WebSocket hosts and logon fields.
- Outbound audio is 16 kHz mono Opus, 20 ms, one frame per packet. Inbound 60 ms Opus packets are still decoded.
- Do not run two bridges in the same LiveKit room.
