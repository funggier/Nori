# คู่มือ Config และการย้าย Nori Portable (Windows)

> ครอบคลุม Nori 0.27.x และการตั้งค่าที่โปรแกรมอ่านได้จริง ณ วันที่ 5 ธันวาคม 2026

## หลักการ

- **ทุกอย่างที่ Nori ควบคุมได้** ควรอยู่ในโฟลเดอร์ Nori: `Runtime` (Node.js, Chromium, Chromium Headless Shell, SearXNG Python), `Plugins` (รวม Dependencies), `Config`, `Data` (Profiles, Sessions, Memory, Cache, Log, Downloads) และ `scripts`.
- **Ollama เป็น External Provider**: Nori เชื่อมผ่าน HTTP API และไม่ได้ติดตั้งหรือย้ายโมเดล Ollama ให้เอง. OpenRouter, OpenCode และเว็บไซต์เป็นบริการเครือข่ายภายนอกตามธรรมชาติ.
- ใช้ `Start-Nori.cmd`, `Status-Nori.cmd`, `Stop-Nori.cmd`. โปรแกรมควรทำงานหลังย้ายทั้งโฟลเดอร์ไปยังพาธอื่นโดยไม่แก้ `T:` หรือ `C:`.
- ห้ามอ้างว่า Windows, Driver, Firewall, OS APIs หรือผู้ให้บริการออนไลน์อยู่ในโฟลเดอร์ Nori. ส่วนเหล่านี้เป็นข้อจำกัดของแพลตฟอร์ม ไม่ใช่ Runtime ที่แพ็กเกจต้องดาวน์โหลด.

## การใช้งาน Config

1. คัดลอก `Config\Local.example.cmd` เป็น `Config\Local.cmd` **ภายในโฟลเดอร์ Nori ที่ใช้งาน**.
2. เอา `rem ` ออกจากบรรทัด `set "KEY=value"` ที่ต้องการกำหนดค่า. บรรทัดที่มี `rem` ยังไม่มีผล.
3. ปิดและเปิด Nori ใหม่ผ่าน `Stop-Nori.cmd` แล้ว `Start-Nori.cmd`. ค่าจากไฟล์นี้จะถูกส่งให้โปรเซส Nori ตอนเริ่ม.
4. `Config\Local.cmd` เป็นข้อมูลเฉพาะเครื่องและอาจมี API Keys; **ไม่ถูกใส่ใน Git หรือ Release ZIP**. เมื่อย้ายโฟลเดอร์ส่วนตัว ให้ย้าย `Config\Local.cmd` ด้วยถ้าต้องการค่าเดิม.

**ความสำคัญของการตั้งค่า:** ค่าใน `Config\Local.cmd` เป็น *Environment Override* สำหรับรายการที่โค้ดรองรับ ไม่ใช่การบังคับค่าใน UI ทุกกรณี. **Ollama URL, OpenRouter Key และ OpenCode Key ที่บันทึกใน Settings มีลำดับความสำคัญเหนือ Env fallback**; ต้องลบค่า UI ที่บันทึกไว้ก่อน Env จึงกลับมามีผล. ค่าประเภท Port, Timeout, Browser Engine และ Browser Executable เป็นค่าที่ใช้ตรงจาก Environment (แต่ Tool Arguments บางอย่างยังระบุค่าเฉพาะการเรียกได้).

## ตัวเลือกทั้งหมดที่รองรับใน Config

ตารางนี้ไม่นับ `NORI_LAUNCH_*` ซึ่งเป็นตัวแปรภายในที่ Nori สร้างเองและห้ามตั้งด้วยมือ.

| หมวด | ชื่อตัวแปร | ค่าเริ่มต้น / ค่าที่รองรับ | ผล / ลำดับความสำคัญ |
|---|---|---|---|
| Core | `NORI_HOST` | `127.0.0.1`; `localhost`, `127.0.0.1`, `::1` | บังคับ Host ที่เริ่มรับคำขอ ไม่รองรับ LAN |
| Core | `NORI_PORT` | `8787`; จำนวนเต็ม 1–65535 | บังคับ Port ตอนเริ่ม |
| Core | `NORI_DATA_DIR` | `Data` ภายในโฟลเดอร์ Nori | Override ตำแหน่ง Data; อย่าเลือกนอก Nori ถ้าต้องการ Portable |
| Model | `NORI_OLLAMA_URL` | `http://127.0.0.1:11434` | **Fallback**; URL ใน Settings > Ollama ชนะ |
| Model | `NORI_OLLAMA_LOAD_TIMEOUT_MS` | `240000`; จำกัด 30000–600000 ms | บังคับ Timeout สำหรับการรอ Model Response |
| Model | `NORI_OPENROUTER_API_KEY` | ไม่ตั้ง | **Fallback** หากไม่มี Key ใน Settings |
| Model | `NORI_OPENCODE_API_KEY` | ไม่ตั้ง | **Fallback** หากไม่มี Key ใน Settings |
| Memory | `NORI_AUTOMEMORY_TIMEOUT_MS` | `90000`; จำกัด 10000–180000 ms | บังคับ Timeout ของ Background Memory |
| Diagnostics | `NORI_DEBUG_CONTINUITY` | `0`; `1` เปิด Debug | บังคับการแสดง Continuity Diagnostics เพิ่มเติม |
| WebAccess | `NORI_WEB_SEARCH_PROVIDER` | ไม่ตั้ง; เลือก `wikipedia`, `searxng`, `brave` | บังคับค่าเริ่มต้น Search Provider ของ WebAccess (Tool อาจส่ง Provider รายคำค้น) |
| WebAccess | `NORI_SEARXNG_URL` | ไม่ตั้ง | ระบุ JSON API ของ SearXNG ที่ใช้กับ WebAccess เดิม |
| WebAccess | `NORI_BRAVE_SEARCH_API_KEY` | ไม่ตั้ง | คีย์ค้นเว็บ Brave สำหรับ WebAccess |
| WebAccess | `NORI_WEB_BROWSER_ENGINE` | `chromium`; หรือ `firefox`, `webkit` | บังคับ Engine; ตัวอื่นต้องบรรจุไบนารีเพิ่มไว้ใน Nori |
| WebAccess | `NORI_WEB_BROWSER_EXECUTABLE` | ไม่ตั้ง = Playwright เลือก Chromium ภายใน Nori | บังคับพาธ Executable; พาธสัมพัทธ์อ้างจาก **Nori root** |
| WebAccess | `NORI_WEB_BROWSER_HEADLESS` | `1`; `0` เปิดหน้าต่าง | ค่าอื่นนอกจาก `0` ถือว่า Headless |
| WebAccess | `NORI_WEB_DOWNLOAD_MAX_MB` | `20`; จำกัด 1–250 MB | บังคับเพดานขนาดไฟล์ดาวน์โหลด |
| WebAccess | `NORI_WEB_ALLOW_EXECUTABLE_DOWNLOADS` | `0`; `1` อนุญาต | บังคับนโยบายรับไฟล์ Script/Executable; **ไม่สั่งเปิด/รันไฟล์** |

### ตัวอย่างคำสั่งครบทุกตัวแปร

คัดลอกเฉพาะบรรทัดที่ต้องการไปยัง `Config\Local.cmd` — ไม่จำเป็นต้องใช้ทั้งหมดพร้อมกัน:

~~~cmd
@echo off
rem === Core ===
set "NORI_HOST=127.0.0.1"
set "NORI_PORT=8787"
set "NORI_DATA_DIR=%~dp0..\Data"

rem === Models (Ollama / external API providers) ===
set "NORI_OLLAMA_URL=http://127.0.0.1:11434"
set "NORI_OLLAMA_LOAD_TIMEOUT_MS=480000"
rem set "NORI_OPENROUTER_API_KEY=REPLACE_WITH_YOUR_OWN_KEY"
rem set "NORI_OPENCODE_API_KEY=REPLACE_WITH_YOUR_OWN_KEY"

rem === Memory / diagnostics ===
set "NORI_AUTOMEMORY_TIMEOUT_MS=90000"
set "NORI_DEBUG_CONTINUITY=0"

rem === WebAccess search ===
rem set "NORI_WEB_SEARCH_PROVIDER=searxng"
rem set "NORI_SEARXNG_URL=http://127.0.0.1:8080"
rem set "NORI_BRAVE_SEARCH_API_KEY=REPLACE_WITH_YOUR_OWN_KEY"

rem === WebAccess browser ===
set "NORI_WEB_BROWSER_ENGINE=chromium"
rem set "NORI_WEB_BROWSER_EXECUTABLE=Runtime\Browsers\chromium-1255\chrome-win64\chrome.exe"
set "NORI_WEB_BROWSER_HEADLESS=1"

rem === WebAccess downloads ===
set "NORI_WEB_DOWNLOAD_MAX_MB=20"
set "NORI_WEB_ALLOW_EXECUTABLE_DOWNLOADS=0"
~~~

หมายเหตุ: Chromium revision `1255` เป็นตัวอย่างสำหรับแพ็กเกจปัจจุบัน อาจเปลี่ยนตาม Playwright รุ่นใหม่; **แนะนำไม่ตั้ง `NORI_WEB_BROWSER_EXECUTABLE`** เพื่อให้ระบบเลือกตัวที่บรรจุมาอัตโนมัติ. การระบุพาธไบนารีภายนอก `C:\...` หรือ `T:\...` คือการยอมสละ Relocatable เฉพาะส่วนนั้นโดยผู้ใช้เอง.

## UI Settings และ Plugin Settings

- **Core Settings** ใช้จัดการ Model Providers, Ollama URL และค่าที่ Nori เปิดให้แก้ผ่าน UI; ค่าบางส่วนบันทึกใต้ Data และมีสิทธิเหนือ fallback จาก Env.
- **Plugins → Web Access** สำหรับเปิด/ปิดเครื่องมือเว็บและสิทธิ์ราย Workspace. ค่าที่มีเฉพาะ Env ยังสามารถตั้งผ่าน `Config\Local.cmd` ได้ตามตารางข้างต้น.
- **Plugins → SearXNG** เลือก SearXNG ที่รวมกับ Nori หรือเชื่อมของผู้ใช้เอง, เลือก Engines, ทดสอบผลค้น. ค่านี้อยู่ใน `Data\Plugins\SearXNG` และ **ไม่ใช่** `NORI_SEARXNG_URL` ของ WebAccess แบบ Legacy.
- **Plugin Permission และการเปิดใช้งานราย Workspace** ไม่ใช่ Environment Variables และยังต้องจัดการใน UI ตามระบบสิทธิ์; Config ไม่ข้ามการอนุญาตเครื่องมือ.
- **ตัวแปรภายใน `NORI_LAUNCH_NODE`, `NORI_LAUNCH_ENTRY`, `NORI_LAUNCH_OUT`, `NORI_LAUNCH_ERR`** ใช้เฉพาะ Launcher/Supervisor; ไม่ใช่ตัวเลือกให้ผู้ใช้ตั้งใน Config.

## โครงสร้างและการตรวจ Portable

~~~text
Nori-Portable-Windows-x64/
  Start-Nori.cmd
  Status-Nori.cmd
  Stop-Nori.cmd
  Config/
    Local.example.cmd
    Local.cmd                  (เฉพาะเครื่อง ไม่รวม Release)
  Runtime/
    node.exe
    Browsers/
      chromium-<revision>/
      chromium_headless_shell-<revision>/
    SearXNG/
      Python/
  Plugins/
    WebAccess/vendor/
    LocalComputer/vendor/
    SearXNG/
  Data/
    SessionGroups/<id>/WebAccess/BrowserProfile/
    Runtime/BrowserTemp/
    Downloads/WebAccess/
    Plugins/SearXNG/
~~~

`Build-Portable.ps1` และ `scripts\Build-Portable-From-Base.ps1` ต้องตรวจว่า Chromium และ Chromium Headless Shell ครบก่อนปล่อยชุดเต็ม. ทดสอบ Browser แบบ Offline ได้ด้วย:

~~~powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Assert-BundledChromium.ps1 -PortableRoot .
.\Runtime\node.exe .\tests\portable-bundled-browser-smoke.mjs .
~~~

การทดสอบแบบย้ายโฟลเดอร์ครบชุด: `scripts\Test-Portable-Relocation.ps1` โดยใช้ **ZIP ที่สร้างใหม่จริง** ไม่ใช่โฟลเดอร์ติดตั้งที่มีข้อมูลผู้ใช้อยู่แล้ว.

## ข้อจำกัดที่ต้องทราบ

- Ollama และ Model ที่ติดตั้งใน Ollama ไม่ย้ายตามโฟลเดอร์ Nori; ย้ายเครื่องแล้วอาจต้องติดตั้ง Ollama หรือเปลี่ยน Endpoint.
- Windows อาจสร้าง System Temporary/Crash Reporting/Network หรือ Windows Security Data ที่ระบบปฏิบัติการเป็นผู้จัดการเอง. การเก็บข้อมูล **ที่ Nori ควบคุม** ไว้ในโฟลเดอร์ Nori ไม่ใช่การรับประกันว่า Windows จะไม่เขียนไฟล์ใดภายนอกเลย.
- Browser Profiles/Session Auth อาจต้องยืนยันตัวตนใหม่เมื่อย้ายเครื่อง (เช่นการเข้ารหัสที่ผูกกับ Windows Account). ห้ามรับประกันว่าคุกกี้จะใช้งานข้ามเครื่องได้.
- ไฟล์ Config ที่ชี้ไปยัง Executable, Data หรือ API ภายนอกอย่างชัดแจ้งถือเป็น **การเลือกเชื่อมภายนอกเอง** ไม่ใช่ค่า Default ของชุด Portable.