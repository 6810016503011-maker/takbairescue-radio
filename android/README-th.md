# TAKBAIRESCUEPOC: แอป Android (Kotlin)

แอปวิทยุของทีม ทำงานบนระบบเดิม (Cloudflare Worker `takbairescue-radio`, ห้อง `rescuetakbai`) และใช้ API ชุดเดียวกับหน้าเว็บ

- App id: `th.takbairescue.radio` (ส่วนรุ่น debug ใช้ `th.takbairescue.radio.debug`)
- รองรับ Android 7.0 (API 24) ถึง Android 16 (API 36)
- แจกเป็นไฟล์ APK ที่เซ็นด้วย release keystore ซึ่งเก็บนอก repo

## Build

```bash
. /opt/android/env.sh                 # JDK 17 + Android SDK
./gradlew testDebugUnitTest           # unit test ของ floor/PTT/codec
./gradlew assembleRelease             # app/build/outputs/apk/release/app-release.apk
```

ไฟล์ตั้งค่าการเซ็นอยู่ที่ `/home/box/.secrets/takbairescuepoc-release.properties` (เปลี่ยนที่อยู่ได้ด้วย env `TAKBAI_SIGNING_PROPS`) ห้าม commit ไฟล์ keystore และรหัสผ่านเด็ดขาด
ถ้าเปลี่ยน keystore จะติดตั้งทับเวอร์ชันเดิมไม่ได้ ต้องลบแอปเก่าออกก่อน

## สิ่งที่มีในแอป

1. วิทยุหลัก: ใช้ LiveKit พร้อมกติกาคิวพูดแบบเดียวกับเว็บ (priority ได้ก่อน แล้วเรียงตามชื่อ) ระหว่างที่เราพูดจะปิดเสียงขาเข้า มีสัญญาณ EOT และเสียงจบ มีมิเตอร์ RX/TX ให้เลือกช่อง วิทยุ/สำรอง/Zello และมีหน้ารายชื่อสมาชิก
2. Foreground service: ใช้ประเภท mediaPlayback และ microphone ถือ WakeLock กับ WifiLock ไว้ และต่อใหม่ไม่รู้จบ (1, 2, 4, 8, 15, 30 วินาที) วิทยุจะไม่ปิดเองถ้าผู้ใช้ไม่ได้กดปิด
3. ปุ่ม PTT ภายนอก:
   - broadcast จากปุ่มข้างเครื่อง (รูปแบบของ Zello, Sonim, Kyocera, Runbo และอื่น ๆ)
   - ปุ่มหูฟังและ Bluetooth ผ่าน MediaSession
   - HFP vendor event
   - ให้ "เรียนรู้ปุ่ม" ได้ทุกปุ่ม และมี AccessibilityService ให้เปิดเพิ่มได้
   - ถ้าอุปกรณ์หลุดหรือพูดนานเกิน 90 วินาที จะหยุดส่งเสียงให้เองอัตโนมัติ
4. ช่องสำรอง: WebSocket ส่งเสียง μ-law ผ่าน `rescue-radio-backup`
5. คำสั่งเปิดหรือปิดวิทยุจากผู้ดูแล:
   - ผู้ดูแลสั่งได้จากหน้า "ผู้ดูแล" ในแอป ผ่าน `/api/radio-admin` action `radio-power`
   - เครื่องปลายทางรับคำสั่งทาง data topic `control` และเช็กซ้ำแบบอ่านอย่างเดียวผ่าน action `control`
   - เครื่องที่ถูกสั่งปิดจะตัดเสียงออก แต่ยังรอคำสั่ง "เปิด" อยู่
6. หน้าผู้ดูแลยังแบน/ปลดแบนชื่อเรียก และส่งประกาศหรือประกาศด่วนได้จากแอป

## สิ่งที่ต้องทดสอบบนเครื่อง vivo จริง

- ตั้งค่าตามหน้า "ตรวจความพร้อม" ในแอป ได้แก่
  - การแจ้งเตือน
  - ไมค์
  - ไม่จำกัดแบตเตอรี่ / อนุญาตให้ทำงานเบื้องหลังได้สูง
  - เริ่มอัตโนมัติ
  - ล็อกแอปไว้ในหน้าแอปล่าสุด
- ปิดจอทิ้งไว้ 30 นาทีขึ้นไป แล้วต้องยังได้ยินเสียงอยู่ และกด PTT จากการแจ้งเตือนหรือจากปุ่มภายนอกแล้วส่งเสียงออกได้
- สลับ Wi-Fi กับ 4G หรือเปิดโหมดเครื่องบินสักครู่ แล้วแอปต้องต่อกลับเองได้
- ทดสอบปุ่ม PTT จริงที่ทีมใช้ โดยเข้าไปที่ ตั้งค่า > PTT ขั้นสูง > เรียนรู้ปุ่ม
- รีสตาร์ตเครื่อง แล้วแอปต้องกลับมาฟังได้ (บน Android 15 ขึ้นไปจะแสดงแจ้งเตือนให้แตะเปิดแทน)
- เวลาทดสอบการส่งเสียง ให้ใช้ APK รุ่น debug ซึ่งแก้เซิร์ฟเวอร์ได้ในหน้าตั้งค่า แล้วชี้ไปที่ `https://takbairescue-radio-test.takbairescue.workers.dev` (ห้อง `rescue-takbai-test`) ส่วนรุ่น release ล็อกไว้กับเซิร์ฟเวอร์จริง
