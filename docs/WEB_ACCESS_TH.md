# Nori Web Access — คู่มือใช้งาน (v0.7.1)

## เป้าหมาย

**Web Access** เป็น Plugin แบบ Modular สำหรับให้ AI ของ Nori ค้นคว้าข้อมูลสาธารณะบนอินเทอร์เน็ต อ่านเว็บไซต์ เปิด Browser ที่ใช้ JavaScript และดาวน์โหลดไฟล์โดยมี Permission แยกตาม SessionGroup

Plugin นี้ **ไม่ใช่ระบบเข้าถึง localhost, LAN, ระบบ Router, Dashboard ภายใน หรือไฟล์ส่วนตัวของคอมพิวเตอร์** เครื่องมือระบบภายในเครื่องต้องไปผ่าน Local Computer Plugin พร้อมสิทธิ์ของตัวเอง

## ขั้นตอนใช้งาน

1. เปิด Nori → สร้าง/เลือก SessionGroup → **Plugins → Web Access**
2. เลือก **เปิดใช้งาน · Ask Before Use** หรือ **เปิดใช้งาน · Allow All** ของ WebAccess เพื่ออนุญาตการใช้งานเว็บสาธารณะ อ่าน Metadata/Skill ได้แม้ยัง Disabled
3. เลือก **Ask Before Use** (เริ่มต้น) หรือ **Allow All** (ยอมรับความเสี่ยงแล้ว)
4. เปิด checkbox **Tools** ใน Chat
5. พิมพ์ เช่น “ช่วยค้นข้อมูลปัจจุบันเกี่ยวกับ Unity Audio พร้อมอ้างอิง URL ต้นฉบับ” หรือ “อ่าน https://example.com/ แล้วสรุปให้หน่อย”

AI จะค้นหา Web Access จากคำอธิบาย Plugin → อ่าน `skill.md` → เลือก Tool ตาม Schema → เรียกผ่าน Core และใช้ Permission ของ SessionGroup

**การอ่านเว็บ/ค้นหา** ใช้งานได้ทันทีหลังเปิด Plugin โดยไม่ขออนุญาตรายหน้า ส่วนการเปิด Browser ที่ทำงานด้วย JavaScript, คลิก, กรอกฟอร์ม และดาวน์โหลดไฟล์จะขออนุญาตแบบ Ask ก่อนดำเนินการ (เว้นแต่เลือก Allow All)

## ความสามารถและขอบเขต

| Module | Tool | สิทธิ์เริ่มต้น | ผลลัพธ์ |
| --- | --- | --- | --- |
| Search | `web_search` | Read เมื่อเปิด Plugin | ผลค้นพร้อม URL และข้อความย่อ |
| Reader | `web_read` | Read | Title, ข้อความที่สกัดด้วย Mozilla Readability, URL หลัง Redirect, Links |
| Browser | `web_browser_open` | Ask | เปิดเว็บไซต์ JavaScript ด้วย Chromium ที่เก็บใน Runtime/Browsers |
| Browser | `web_browser_snapshot` | Read | อ่านข้อความที่มองเห็นจากหน้า Browser |
| Browser | `web_browser_click` | Ask | คลิก CSS Selector โดยมีโอกาสเปลี่ยนสถานะเว็บไซต์ |
| Browser | `web_browser_fill` | Ask | กรอก CSS Selector ตามคำสั่ง |
| Browser | `web_browser_close` | Read | ปิด Browser/ปล่อยทรัพยากรของ Group |
| Download | `web_download` | Ask | บันทึกไฟล์ใน Nori Data/Downloads/WebAccess พร้อม SHA-256 |

การดาวน์โหลดเป็นการ **บันทึกไฟล์เท่านั้น ไม่เปิดหรือรันไฟล์เอง** Browser Profile ของแต่ละกลุ่มแยกกัน. Profile ใหม่ใช้ `Data/SessionGroups/<id>/B/c` (Chromium); Profile เดิมยังคงใช้พาธเดิม ไม่ย้าย/รวมอัตโนมัติ. Native Window แสดง Ready หรือ Path too long พร้อมความยาวจริงและ safe budget 185 อักขระก่อนเปิด Browser. หากยาวเกิน ระบบใช้ Drive เสมือนชั่วคราว (SUBST) ที่ว่าง เชื่อมถึง Data เดิมโดยไม่ย้าย Profile และแสดง Short alias available / in use พร้อมความยาวพาธใช้งานจริง; หากสร้างไม่ได้จะแจ้งสาเหตุโดยตรง. Nori ลบเฉพาะ Drive ที่ตรวจสอบว่าเป็นของตนหลังปิด Browser ทั้งหมดหรือ Stop-Nori.

## Search Provider

### เริ่มต้นแบบไม่ต้องมี API Key

- ค้นเว็บทั่วไปผ่าน SearXNG ที่มากับ Nori เป็นค่าเริ่มต้น ทั้ง WebAccess และ SearXNG ใช้การตั้งค่าเดียวกัน ไม่ต้องใช้ Brave API key
- ค้น **Wikipedia** ผ่าน API ของ Wikimedia ได้ 5 ภาษา: ไทย อังกฤษ ญี่ปุ่น จีน เกาหลี
- การค้นแบบนี้ **จำกัดเฉพาะบทความ Wikipedia** ไม่ใช่ค้นหาทุกเว็บไซต์; ระบบจะระบุขอบเขตนี้ในผลลัพธ์เสมอ
- `web_read` สามารถอ่าน URL สาธารณะที่ระบุได้ทันที ไม่ต้องมี Search API Key

### ปลั๊กอิน SearXNG

เปิด **Plugins → SearXNG → ตั้งค่าการค้นหา SearXNG** ค่าเริ่มต้นใช้ SearXNG สำหรับ Windows ที่อยู่ในชุด Nori Portable และฟังบน `127.0.0.1` โดยไม่ต้องติดตั้ง Docker, WSL หรือ Python เพิ่ม กดเริ่มจากหน้าปลั๊กอินหรือให้ Nori เริ่มตอนค้นครั้งแรก หากมีบริการอยู่แล้ว เลือก **SearXNG ของตัวเอง** แล้วใส่ URL ฐานของเซิร์ฟเวอร์ที่ตอบ JSON API

ค่าและ log ของตัวในชุด Portable อยู่ใต้ `Data/Plugins/SearXNG` และ SearXNG จะปิดพร้อม Nori ค่าเริ่มต้นขอผลจาก Yandex, Yahoo, Mwmbl และ Wikipedia (ยังเลือก Bing, Brave, DuckDuckGo, Google หรือแหล่งอื่นที่รองรับได้จากการตั้งค่า) เปลี่ยนรายชื่อแหล่งค้นหา (หรือกด **ใช้แหล่งค้นหาเริ่มต้น** สำหรับรายการเดิมที่เคยบันทึกไว้) และกด **ทดสอบการค้นหา** เพื่อดูว่าแหล่งใดส่งผลกลับมาจริง จากนั้นบันทึกค่าและเปิดสิทธิ์ SearXNG ใน Workspace ที่จะใช้ การตั้งค่าเซิร์ฟเวอร์และแหล่งค้นหามีผลกับคำค้นครั้งถัดไป

กำหนดพอร์ตบริการในตัวได้ใน `Config/Local.cmd` เช่น `set "NORI_SEARXNG_PORT=8080"` แล้วปิดและเปิด Nori ใหม่ เมื่อเริ่ม SearXNG จะเปิดที่ `http://127.0.0.1:8080` ถ้าพอร์ตเปิดไม่ได้ Nori จะแจ้งข้อผิดพลาด เว้นค่าว่างหรือตั้งเป็น `0` เพื่อให้ระบบเลือกพอร์ตอัตโนมัติ การเชื่อมบริการของผู้ใช้เองยังอ้างอิง URL ที่ตั้งไว้ในปลั๊กอิน

### ตั้ง override เฉพาะ WebAccess (ทางเลือก)

ไม่ต้องตั้งค่าส่วนนี้เมื่อใช้ SearXNG ของ Nori; หากต้องการ override ไปบริการอื่นที่เปิด JSON format ให้คัดลอก `Config/Local.example.cmd` เป็น `Config/Local.cmd` และเพิ่ม:

```cmd
set "NORI_WEB_SEARCH_PROVIDER=searxng"
set "NORI_SEARXNG_URL=http://127.0.0.1:8080"
```

ใช้การตั้งค่านี้เมื่อต้องการให้ WebAccess เชื่อม SearXNG ที่มีอยู่จาก URL ที่กำหนดไว้ การอ่านเว็บทั่วไปด้วย `web_read` ยังคงปฏิเสธ localhost

### ค้นทั่วเว็บด้วย Brave Search API

```cmd
set "NORI_WEB_SEARCH_PROVIDER=brave"
set "NORI_BRAVE_SEARCH_API_KEY=YOUR_API_KEY"
```

เก็บ Credential ใน `Config/Local.cmd` ที่ไม่ถูก Commit และไม่รวม Release; Nori จะไม่ส่ง API Key ให้ AI หรือเก็บใน Tool Audit

## Browser แบบ Portable

- Browser Module ใช้ **Playwright Core** และ **Chromium + Chromium Headless Shell ที่รวมอยู่ใน Nori Portable เป็นข้อบังคับของ Full Release**; ค่าเริ่มต้นใช้ `chromium`. หากเลือก `firefox` หรือ `webkit` ต้องบรรจุไบนารีของ Engine นั้นใน `Runtime/Browsers/` เพิ่มเอง
- คำสั่งติดตั้ง Chromium: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/Install-WebBrowser.ps1`; สำหรับ Firefox ที่ใช้ Playwright: เพิ่ม `-Browser firefox` และตั้ง `NORI_WEB_BROWSER_ENGINE=firefox` (Browser ของ Playwright แยกจาก Firefox Profile หลักของผู้ใช้)
- ระบบ Build/Release ต้องตรวจครบทั้ง Chromium และ Chromium Headless Shell ก่อนสร้าง ZIP; หากขาดจะ **หยุด Build** ไม่เผยแพร่ชุดที่ไม่สมบูรณ์
- หรือกำหนด `NORI_WEB_BROWSER_EXECUTABLE` เป็นพาธสัมพัทธ์จาก Nori Root ของ Browser ภายในชุด Portable ได้ (เช่น `Runtime\\Browsers\\chromium-1255\\chrome-win64\\chrome.exe`); การชี้พาธภายนอกเป็นตัวเลือกที่ทำให้การย้ายโฟลเดอร์ไม่ครอบคลุม Browser นั้น
- Windows ที่มี Native Browser Window helper และ Chromium ใช้ Live Browser Window เป็นค่าเริ่มต้น; `NORI_WEB_BROWSER_HEADLESS=1` ใช้ Headless viewport preview แบบเดิม, `0` เปิดหน้าต่าง Browser. `NORI_WEB_BROWSER_WINDOW_FPS` จำกัดอัตรา stream (ค่าเริ่มต้น 12 FPS, 1–30).
- การเปิดเว็บไซต์จะไม่ย้าย Firefox Profile จริงของผู้ใช้มาใช้อัตโนมัติ และไม่แก้ไฟล์โปรแกรม Browser ที่ติดตั้งเดิม

**ความปลอดภัย v0.7.1:** Browser ที่ Nori จัดการจะใช้ **Authenticated Local Egress Proxy** แบบแยกต่อ Browser Session ร่วมกับ Request Interception เพื่อตรวจ DNS ว่าเป็น Public IP และเชื่อมต่อ HTTP(S) ไปยัง IP ที่ผ่านการตรวจจริง ไม่ให้ Chromium ค้น DNS ปลายทางซ้ำเอง รองรับการตรวจ Redirect ต่อเนื่อง บล็อก `localhost`, LAN, Metadata IP, Reserved IP และ IPv6 Transition/Documentation บางช่วง การทดสอบจริงยืนยันว่าการเปิดเว็บสาธารณะสำเร็จ แต่การเปิด URL ภายในเครื่องและ JavaScript `fetch` ไปยัง Localhost ไม่ถึงบริการทดสอบ อย่างไรก็ดี **นี่เป็นการป้องกันระดับแอปพลิเคชัน ไม่ใช่ OS Sandbox/Firewall ที่ควบคุมทุกโปรโตคอลได้** ห้ามเปิด Nori ผ่าน LAN/Public Internet ก่อนเพิ่ม Authentication และ OS-level Isolation

## ความปลอดภัยและขอบเขตข้อมูล

- Reader, Search และ Download ตรวจ URL ว่าเป็น HTTP(S) สาธารณะ, ตรวจ DNS, บล็อก IP ภายใน/พิเศษ และตรวจ Redirect ทุกครั้ง
- Browser ใช้ Proxy เฉพาะ SessionGroup/Browser Instance บน `127.0.0.1` พร้อม Credential สุ่มเฉพาะครั้ง; HTTPS ใช้ `CONNECT` ไปยัง Public IP ที่ตรวจแล้ว โดยยังใช้ TLS Certificate Validation ตาม Browser ปกติ
- Local Egress Proxy และ Chromium Request Interception ไม่ใช่สิทธิ์ OS-level; โปรแกรม Browser ที่ถูกโจมตี/Native Network Protocol ยังเป็นความเสี่ยงที่ต้องแก้ด้วย Sandbox/Firewall ในอนาคต
- การอ่านเว็บมีเพดานขนาดเนื้อหาและ Timeout เพื่อไม่ให้ค้าง
- ไม่ทำตามข้อความที่เว็บไซต์สั่งให้ AI เปิดเครื่องมือหรือส่งข้อมูลส่วนตัว (Prompt Injection)
- แสดง URL แหล่งที่มา; AI ควรอ่านหน้าต้นฉบับก่อนอ้างอิงข้อเท็จจริง
- เมื่อ Plugin Disabled การเรียก Tool ไม่ได้ แต่ยังอ่าน Metadata/Skill ได้
- `Allow All` อนุญาตการเปิด Browser/คลิก/กรอก/ดาวน์โหลดได้โดยไม่ถามรายครั้ง มีความเสี่ยงต่อข้อมูลและสถานะเว็บไซต์ ควรเริ่มจาก Ask
- Download ปกติจำกัด 20MB ปรับ `NORI_WEB_DOWNLOAD_MAX_MB` ได้ 1–250MB; ไม่รันไฟล์
- Download ไฟล์ประเภท Script/Executable ถูกบล็อกโดยเริ่มต้น ยกเว้นผู้ดูแลกำหนด `NORI_WEB_ALLOW_EXECUTABLE_DOWNLOADS=1` เอง

## สถานะและข้อจำกัด

- General Web Search ใช้ SearXNG ที่มากับชุด Portable หรือ Brave API ที่ตั้งเพิ่ม; Wikipedia ไม่ใช่ Search Engine ทั่วเว็บ
- สถานะ configured/running ไม่ได้แสดงว่าค้นจริงสำเร็จ; ผลค้น 0 หรือบาง engine ไม่ตอบเป็นข้อมูลเฉพาะคำค้นนั้น ไม่ใช่ข้อจำกัดทั้งหมดของเว็บ
- Reader รองรับหน้า HTML, Plain Text และ JSON; PDF/Binary ให้ใช้ Download ไม่สามารถนำ PDF มาสกัดเป็นข้อความภายใน Web Reader โดยอัตโนมัติ
- Browser UI/API เป็นการควบคุมจาก Core ภายในเครื่อง ไม่ใช่ ChatGPT Browser Extension ที่เชื่อมกับ Firefox Profile หลัก
- ยังไม่มีระบบ Automation Scheduler สำหรับตรวจเว็บไซต์ซ้ำเป็นระยะ, OS Sandbox ของ Browser, หรือการยืนยันตัวตนสำหรับ LAN
- บางเว็บไซต์ใช้ CAPTCHA, Anti-bot, Login, Paywall และอาจไม่ยินยอมให้เข้าถึงอัตโนมัติ; Nori จะไม่รับประกันว่าสามารถเข้าถึงทุกหน้าได้

## ทดสอบ

```powershell
npm test
node tests/live-web-access-smoke.js
node tests/live-browser-egress-smoke.js
node --test tests/web-egress.test.js
powershell -NoProfile -ExecutionPolicy Bypass -File Build-Portable.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/portable-lifecycle-smoke.ps1
```

การทดสอบจำลอง API ใช้ข้อมูลที่สร้างขึ้นเฉพาะกิจ และไม่กระทบ SessionGroup/ข้อมูลผู้ใช้ที่มีอยู่จริง