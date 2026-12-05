# Nori v0.27.1 — Full Portable Chromium และ Config มาตรฐานเดียวกัน

วันที่เผยแพร่: 5 ธันวาคม 2026

## สิ่งที่เปลี่ยนแปลง

- **Full Portable ต้องรวม Chromium และ Chromium Headless Shell** ภายใน `Runtime/Browsers`. สคริปต์ Build ทั้งสองแบบตรวจไฟล์ไบนารี, Manifest ที่ตรงกับ Playwright Core และโครงสร้างสำคัญก่อนสร้าง Release; หากไม่ครบจะรายงานข้อผิดพลาดแทนการปล่อย ZIP ที่ขาด Browser
- **ย้ายโฟลเดอร์ได้ง่ายขึ้น**: Browser Profile ของแต่ละ Workspace อยู่ใต้ `Data/SessionGroups`; Browser Temp ที่ Nori ควบคุมอยู่ใต้ `Data/Runtime/BrowserTemp`; พาธ `NORI_WEB_BROWSER_EXECUTABLE` แบบสัมพัทธ์จะคำนวณจาก Nori Root ไม่ใช่ Working Directory และตัดไฟล์ทะเบียน Playwright `.links` ที่ผูกกับเครื่องที่ Build ออกจาก Release
- **Config มีตัวอย่างครบทั้ง 17 ค่าที่ผู้ใช้กำหนดได้จริง** ใน `Config/Local.example.cmd`. คู่มือ `docs/CONFIG_TH.md` ระบุค่าเริ่มต้น ตัวเลือกที่บังคับผ่าน Config ได้ และลำดับความสำคัญระหว่าง Config กับ Settings/UI
- **Self-contained Components**: Node.js, Playwright/Chromium, SearXNG Windows-native, Plugins และ Dependencies ภายใน Nori; **Ollama ยังคงเป็นบริการโมเดลภายนอก** ที่ Nori เชื่อมต่อผ่าน HTTP API. บริการออนไลน์เช่น OpenRouter/OpenCode ยังต้องอาศัยเครือข่าย
- เพิ่มการทดสอบ `scripts/Assert-BundledChromium.ps1`, `tests/portable-bundled-browser-smoke.mjs` และ `tests/config-documentation.test.js`; การตรวจ Package/Relocation ต้องทดสอบเปิด Chromium จากโฟลเดอร์ที่ย้ายแล้วโดยไม่โหลด Browser ใหม่

## การใช้งานและการย้ายจาก v0.27.0

แตก ZIP ใหม่แล้วเปิด `Start-Nori.cmd`. หากมีข้อมูลใน Nori รุ่นเดิม ให้หยุด Nori ก่อนและคัดลอกเฉพาะ `Data` และ `Config/Local.cmd` (ถ้ามี) จากโฟลเดอร์เก่าไปยัง Nori ใหม่ โดยตรวจให้แน่ใจว่า **ไม่มี Nori สองตัวเปิดใช้งาน Data ชุดเดียวกันพร้อมกัน**. ไม่จำเป็นต้องติดตั้ง Chromium, SearXNG, Python หรือ Node.js เพิ่มจากระบบภายนอก.

คู่มือเต็ม: `docs/CONFIG_TH.md`, `docs/WEB_ACCESS_TH.md`, `docs/USAGE_TH.md`.

## ข้อจำกัด

- Ollama/โมเดล Ollama **ไม่รวม** ใน ZIP และอาจต้องตั้งค่า endpoint ให้ตรงเครื่องหลังย้าย
- การย้าย Browser Session Login/Cookies ข้ามบัญชีหรือข้ามเครื่องอาจไม่สำเร็จ หาก Windows เข้ารหัสข้อมูลไว้กับบัญชีเดิม
- Windows ยังเป็นผู้ดูแล System Temp, Windows Security, Crash Reporting และการเชื่อมต่อเครือข่ายบางส่วนได้; คำว่า Portable ครอบคลุมข้อมูลและ Runtime ที่ Nori ควบคุม ไม่ได้ห้าม Windows สร้างไฟล์ของระบบ
- สิทธิ์ของเครื่องมือเว็บไซต์และ Plugin Workspace ยังคงต้องตั้งใน UI ตาม Permission ที่ Nori รองรับ. Config ไม่ข้าม Permission ของ Plugin

## ไฟล์ใน Release

- `Nori-v0.27.1-Portable-Windows-x64.zip` — ชุด Nori Full Portable
- `Nori-v0.27.1-Documentation-TH.zip` — คู่มือภาษาไทยรวม Config, Plugins, Licenses
- `Nori-v0.27.1-ReleaseNotes-TH.md` — บันทึกการเปลี่ยนแปลง
- `Nori-v0.27.1-SHA256.txt` — ค่า Hash สำหรับตรวจสอบไฟล์

