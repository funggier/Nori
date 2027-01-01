# คู่มือ Config และการย้าย Nori Portable (Windows)

> ครอบคลุม Nori v0.45.9 ณ 24 ธันวาคม 2026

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
| Trusted Agent | `NORI_TRUSTED_AGENT` | `0` ปกติ; `1` เปิด Enabled + Allow All เป็นค่าเริ่มต้นสำหรับ LocalComputer, CreativeApps, WebAccess | ตั้งค่าผ่าน Config เท่านั้น; กลุ่มที่มีการตั้งค่า explicit off/ask ยังคงค่าเดิม; รีสตาร์ต Nori หลังเปลี่ยน |
| Local Computer | `NORI_LOCAL_COMPUTER_FULL_ACCESS` | ไม่กำหนด = ตามสิทธิ์ Tool ที่ยืนยันใน Understanding mode; `1` เปิดขอบเขต host, `0` คงข้อจำกัดพาธ Runtime | สิทธิ์ filesystem เท่านั้น ตามบัญชี Windows; Shell/Process ไม่ใช่ filesystem sandbox |
| Core | `NORI_HOST` | ค่าเริ่มต้น `127.0.0.1`; loopback หรือ private IPv4 เฉพาะเครื่อง เช่น `192.168.1.165` | เปิดรับคำขอบน IP ที่กำหนด; LAN ต้องมีรหัสผ่าน |
| Core | `NORI_LAN_PASSWORD` | ไม่ตั้ง = Nori สร้างให้ใน `Data/Runtime/lan-password.txt` เมื่อเปิด LAN | บังคับรหัสผ่านสำหรับ LAN (ขั้นต่ำ 16 UTF-8 bytes); ชื่อผู้ใช้ `nori` |
| Core | `NORI_PORT` | `8787`; จำนวนเต็ม 1–65535 | บังคับ Port ตอนเริ่ม |
| Scoped Sessions | `NORI_SCOPED_SESSIONS` | `1` ค่าเริ่มต้น Main Chat + Subagents; `0` โหมด legacy ก่อนเปิดใช้ | กลุ่มใหม่มี Root; กลุ่มเดิมเปิดใช้ผ่าน Group Settings เมื่อไม่มีงาน active. ไม่แปลงกลุ่ม Scoped กลับอัตโนมัติ; รีสตาร์ตหลังเปลี่ยน. Main & Subagent Generation Scheduler ตั้งจาก Settings และ Group |
| External Intelligence | `NORI_CHATGPT_MCP_ENABLED` | `0` ปิดเป็นค่าเริ่มต้น; `1` เปิด | เปิด endpoint MCP เฉพาะ `/mcp/chatgpt` ให้ ChatGPT ทำหน้าที่ External Intelligence ผ่าน Nori Core โดยไม่เรียก Nori Model; ต้องเปิด Understanding Core ด้วย; รีสตาร์ต Nori หลังเปลี่ยน; Secure MCP Tunnel เป็น lifecycle แยกและเริ่มแบบ manual ดู [คู่มือ Tunnel](CHATGPT_MCP_TUNNEL_TH.md) |
| Core | `NORI_DATA_DIR` | `Data` ภายในโฟลเดอร์ Nori | Override ตำแหน่ง Data; อย่าเลือกนอก Nori ถ้าต้องการ Portable |
| Model | `NORI_OLLAMA_URL` | `http://127.0.0.1:11434` | **Fallback**; URL ใน Settings > Ollama ชนะ |
| Model | `NORI_OLLAMA_NUM_THREAD` | ไม่ตั้งหรือ `0` = Ollama เลือกเอง; จำนวนเต็มบวก | จำนวน CPU threads ที่ส่งเป็น `options.num_thread` ให้ Ollama ทุก generation (Analysis, Model, Consolidation) เช่น 10; ไม่ผูก affinity และอาจ reload โมเดลเมื่อเปลี่ยนค่า |
| Model | `NORI_OLLAMA_LOAD_TIMEOUT_MS` | `0` = ไม่จำกัด; 30000–2147483647 ms | เวลารอขณะ Ollama ยังไม่ส่งข้อมูล ก่อนหรือระหว่างสตรีม รวม Understanding Analysis, การวิเคราะห์ข้อความเสริม และการสังเคราะห์ระหว่าง Chat |
| Core | `NORI_ATTACHMENT_MAX_BYTES` | `104857600`; 1024–1073741824 ไบต์ | ขนาดสูงสุดต่อไฟล์แนบใน Chat อ่านเพิ่มใน [คู่มือไฟล์แนบ](CHAT_ATTACHMENTS_TH.md) |
| Model | `NORI_OPENROUTER_API_KEY` | ไม่ตั้ง | **Fallback** หากไม่มี Key ใน Settings |
| Model | `NORI_OPENCODE_API_KEY` | ไม่ตั้ง | **Fallback** หากไม่มี Key ใน Settings |
| Memory | `NORI_AUTOMEMORY_TIMEOUT_MS` | `0` = ไม่จำกัด; ค่าบวกจำกัด 10000–180000 ms | บังคับ Timeout ของ Background Memory |
| Diagnostics | `NORI_DEBUG_CONTINUITY` | `0`; `1` เปิด Debug | บังคับการแสดง Continuity Diagnostics เพิ่มเติม |
| WebAccess | `NORI_WEB_SEARCH_PROVIDER` | ไม่ตั้ง; เลือก `wikipedia`, `searxng`, `brave` | บังคับค่าเริ่มต้น Search Provider ของ WebAccess (Tool อาจส่ง Provider รายคำค้น) |
| WebAccess | `NORI_SEARXNG_URL` | ไม่ตั้ง | override JSON API เฉพาะ WebAccess; ถ้าไม่ตั้งจะใช้ SearXNG ที่ตั้งผ่าน Plugins |
| SearXNG | `NORI_SEARXNG_PORT` | ไม่ตั้งหรือ `0` เลือกพอร์ตอัตโนมัติ กำหนดเองได้ตั้งแต่ 1–65535 | ให้ SearXNG ในตัวฟังที่ `127.0.0.1` ด้วยพอร์ตที่กำหนด ถ้าเปิดพอร์ตไม่ได้จะแจ้งข้อผิดพลาด |
| WebAccess | `NORI_BRAVE_SEARCH_API_KEY` | ไม่ตั้ง | คีย์ค้นเว็บ Brave สำหรับ WebAccess |
| WebAccess | `NORI_WEB_BROWSER_ENGINE` | `chromium`; หรือ `firefox`, `webkit` | บังคับ Engine; ตัวอื่นต้องบรรจุไบนารีเพิ่มไว้ใน Nori |
| WebAccess | `NORI_WEB_BROWSER_EXECUTABLE` | ไม่ตั้ง = Playwright เลือก Chromium ภายใน Nori | บังคับพาธ Executable; พาธสัมพัทธ์อ้างจาก **Nori root** |
| WebAccess | `NORI_WEB_BROWSER_HEADLESS` | ไม่กำหนด: Native Window เมื่อ Windows/Chromium และ helper พร้อม; `1` Headless, `0` headed | บังคับโหมด Browser; headless แสดง viewport preview ไม่ใช่หน้าต่างจริง |
| WebAccess | `NORI_WEB_BROWSER_WINDOW_FPS` | `12`; 1–30 FPS | จำกัดอัตราเฟรมสูงสุดของ Native Window stream (เฉพาะผู้ชมที่เปิดอยู่) |
| WebAccess | `NORI_WEB_DOWNLOAD_MAX_MB` | `20`; จำกัด 1–250 MB | บังคับเพดานขนาดไฟล์ดาวน์โหลด |
| WebAccess | `NORI_WEB_ALLOW_EXECUTABLE_DOWNLOADS` | `0`; `1` อนุญาต | บังคับนโยบายรับไฟล์ Script/Executable; **ไม่สั่งเปิด/รันไฟล์** |

### ตัวอย่างคำสั่งครบทุกตัวแปร

คัดลอกเฉพาะบรรทัดที่ต้องการไปยัง `Config\Local.cmd` — ไม่จำเป็นต้องใช้ทั้งหมดพร้อมกัน:

~~~cmd
@echo off
rem === Trusted local autonomy (explicit opt-in) ===
rem set "NORI_TRUSTED_AGENT=1"
rem set "NORI_LOCAL_COMPUTER_FULL_ACCESS=1"

rem === Core ===
set "NORI_HOST=192.168.1.165"\nrem set "NORI_LAN_PASSWORD=REPLACE_WITH_YOUR_OWN_STRONG_PASSWORD"\nset "NORI_PORT=8787"
rem ChatGPT-MCP is a separate External Intelligence endpoint; its tunnel has a manual lifecycle.
rem See docs\CHATGPT_MCP_TUNNEL_TH.md for importing LConnect credentials and Start/Stop/Status.
rem set "NORI_CHATGPT_MCP_ENABLED=1"
rem set "NORI_SCOPED_SESSIONS=1"
set "NORI_DATA_DIR=%~dp0..\Data"

rem === Models (Ollama / external API providers) ===
set "NORI_OLLAMA_URL=http://127.0.0.1:11434"
set "NORI_OLLAMA_LOAD_TIMEOUT_MS=0"
set "NORI_OLLAMA_NUM_THREAD=10"
set "NORI_ATTACHMENT_MAX_BYTES=104857600"
rem set "NORI_OPENROUTER_API_KEY=REPLACE_WITH_YOUR_OWN_KEY"
rem set "NORI_OPENCODE_API_KEY=REPLACE_WITH_YOUR_OWN_KEY"

rem === Memory / diagnostics ===
set "NORI_AUTOMEMORY_TIMEOUT_MS=0"
set "NORI_DEBUG_CONTINUITY=0"

rem === WebAccess search ===
rem set "NORI_WEB_SEARCH_PROVIDER=searxng"
rem set "NORI_SEARXNG_URL=http://127.0.0.1:8080"
rem set "NORI_SEARXNG_PORT=8080"
rem set "NORI_BRAVE_SEARCH_API_KEY=REPLACE_WITH_YOUR_OWN_KEY"

rem === WebAccess browser ===
set "NORI_WEB_BROWSER_ENGINE=chromium"
rem set "NORI_WEB_BROWSER_EXECUTABLE=Runtime\Browsers\chromium-1255\chrome-win64\chrome.exe"
rem set "NORI_WEB_BROWSER_HEADLESS=1"
rem set "NORI_WEB_BROWSER_WINDOW_FPS=12"

rem === WebAccess downloads ===
set "NORI_WEB_DOWNLOAD_MAX_MB=20"
set "NORI_WEB_ALLOW_EXECUTABLE_DOWNLOADS=0"
~~~

หมายเหตุ: Chromium revision `1255` เป็นตัวอย่างสำหรับแพ็กเกจปัจจุบัน อาจเปลี่ยนตาม Playwright รุ่นใหม่; **แนะนำไม่ตั้ง `NORI_WEB_BROWSER_EXECUTABLE`** เพื่อให้ระบบเลือกตัวที่บรรจุมาอัตโนมัติ. การระบุพาธไบนารีภายนอก `C:\...` หรือ `T:\...` คือการยอมสละ Relocatable เฉพาะส่วนนั้นโดยผู้ใช้เอง.

## เปิด Nori จากอุปกรณ์อื่นใน LAN

เมื่อใช้ Nori บนเครือข่ายส่วนตัวที่เชื่อถือได้ สามารถกำหนด IPv4 ของเครื่องที่รัน Nori ได้ เช่นเครื่องนี้ `192.168.1.165`:

~~~cmd
@echo off
set "NORI_HOST=192.168.1.165"
set "NORI_PORT=8787"
rem set "NORI_LAN_PASSWORD=REPLACE_WITH_YOUR_OWN_STRONG_PASSWORD"
~~~

บันทึกใน **`Config\Local.cmd`** (ไม่ใช่ `Local.example.cmd`) ปิด Nori ด้วย `Stop-Nori.cmd` แล้วเปิดใหม่ด้วย `Start-Nori.cmd`. จากเครื่องอื่นเปิด `http://192.168.1.165:8787`. เบราว์เซอร์จะถามชื่อผู้ใช้ `nori` และรหัสผ่าน. ถ้าไม่ได้ตั้ง `NORI_LAN_PASSWORD` Nori จะสร้างรหัสผ่านแบบสุ่มครั้งแรกใน `Data\Runtime\lan-password.txt` และใช้ค่าเดิมเมื่อเริ่มครั้งต่อไป. เปิดไฟล์นี้ **บนเครื่องเจ้าของ Nori** เพื่ออ่านรหัสผ่าน; ห้ามแชร์เป็นสาธารณะ. ไฟล์นี้อยู่ใน `Data` ไม่ถูกรวมใน ZIP ที่แจก.

- รองรับเฉพาะ IPv4 ภายใน `10.x.x.x`, `172.16–172.31.x.x` และ `192.168.x.x` ที่เป็น IP ของเครื่องที่รัน Nori; ไม่รองรับ `0.0.0.0`, Wildcard IPv6 หรือ Public IP เพื่อหลีกเลี่ยงการเปิด Agent ทั้งเครื่องโดยไม่ตั้งใจ.
- **LAN HTTP Basic ไม่เข้ารหัส**: รหัสผ่าน ข้อความสนทนา และผลจากเครื่องมืออาจถูกดักรับบนเครือข่ายได้ แม้จะมี Login. ใช้เฉพาะเครือข่ายภายในที่เชื่อถือได้ ห้าม Port Forward, เปิดผ่าน Internet หรือ Public Wi-Fi; หากต้องการใช้จากเครือข่ายอื่นให้ใช้ HTTPS/TLS หรือ Tunnel ที่มีการยืนยันตัวตน.
- ระบบ Firewall ของ Windows อาจขัดขวางเครื่องอื่นเข้าใช้งาน TCP 8787 แม้เข้าจากเครื่องเดียวกันสำเร็จ; ต้องกำหนด Allow เฉพาะเครือข่าย Private ที่จำเป็นด้วยตนเอง ไม่เปลี่ยนกฎ Firewall อัตโนมัติ.
- หากคัดลอก `Data` ข้าม Windows User แล้วอ่านไฟล์รหัสผ่านไม่ได้เนื่องจาก ACL ของ Windows ให้เจ้าของโฟลเดอร์ลบเฉพาะ `Data\Runtime\lan-password.txt` เมื่อปิด Nori และเริ่มใหม่เพื่อสร้างรหัสผ่านใหม่ (ข้อมูล Session/Memory ไม่ถูกลบ).
- `Status-Nori.cmd` ใช้รหัสผ่านจาก Config หรือไฟล์ที่สร้างเพื่อตรวจ Health; `Stop-Nori.cmd` ยังตรวจ Process Identity ก่อนสั่งปิดเหมือนเดิม.
- อย่าใส่รหัสผ่านจริงลงใน `Local.example.cmd` หรือ GitHub และอย่าตั้ง `NORI_LAN_PASSWORD` สั้นกว่า 16 ไบต์.

## Launcher สำหรับ LAN พอร์ต 8898

Portable package มีไฟล์ `Start-Nori-8898.cmd` เป็นทางเลือกสำหรับเครื่องที่ต้องการเปิด Nori ผ่าน LAN ที่พอร์ต 8898 และเปิด ChatGPT-MCP โดยใช้ Lifecycle script ชุดเดียวกับ `Start-Nori.cmd`.

- ค่าเริ่มต้นในไฟล์เป็นตัวอย่าง: Host `192.168.1.162`, Port `8898` และ LAN password ตัวอย่างที่อยู่ในไฟล์. **ต้องแก้ Host ให้เป็น Private IPv4 ของเครื่องที่รัน Nori และเปลี่ยน password เป็นค่าลับเฉพาะเครื่องก่อนเปิดใช้งานบนเครือข่ายจริง**.
- รหัสผ่านตัวอย่างนี้เป็นค่าที่ทราบได้จากไฟล์ Release จึงไม่ใช่รหัสผ่านสำหรับป้องกันเครื่องจากผู้ที่ดาวน์โหลด Release. ห้ามใช้ค่าเดิมบนเครือข่ายที่มีผู้ใช้คนอื่น.
- สามารถกำหนดค่าทับค่าเริ่มต้นได้ใน `Config\\Local.cmd`; Launcher จะโหลดไฟล์นี้หลังจากตั้งค่าเริ่มต้นแล้ว. หรือแก้ค่าที่บรรทัด `NORI_HOST`, `NORI_PORT`, `NORI_LAN_PASSWORD` ใน Launcher โดยตรง.
- `Status-Nori.cmd` และ `Stop-Nori.cmd` ใช้ตัวอ่าน Credential กลาง: อ่านจาก Config/Environment, runtime secret file หรือ Launcher ที่ตรงกับพอร์ต (หรือ Launcher เดียวที่ไม่กำกวมเมื่อ Config override Port) โดยไม่รัน Launcher และไม่แสดงรหัสผ่าน.
- LAN ใช้ HTTP Basic ซึ่งไม่เข้ารหัสข้อมูล. ใช้เฉพาะ Private LAN ที่เชื่อถือได้เท่านั้น ห้าม Port Forward หรือเปิดผ่าน Internet/Public Wi-Fi.

หากย้ายไปเครื่องอื่นหรือเครือข่ายอื่น ให้แก้ Host และ password ก่อนเริ่มครั้งแรก. ค่าตัวอย่างนี้ไม่ใช่การตรวจจับ IP อัตโนมัติและไม่รับประกันว่า IP ดังกล่าวจะตรงกับทุกเครือข่าย.

## UI Settings และ Plugin Settings

- **Core Settings** ใช้จัดการ Model Providers, Ollama URL และค่าที่ Nori เปิดให้แก้ผ่าน UI; ค่าบางส่วนบันทึกใต้ Data และมีสิทธิเหนือ fallback จาก Env.
- **Plugins → Web Access** สำหรับเปิด/ปิดเครื่องมือเว็บและสิทธิ์ราย Workspace. ค่าที่มีเฉพาะ Env ยังสามารถตั้งผ่าน `Config\Local.cmd` ได้ตามตารางข้างต้น.
- **Plugins → SearXNG** เลือกบริการในตัวหรือ URL ของบริการที่มีอยู่ เลือกแหล่งค้นหาและทดสอบผลค้น ค่าจากหน้าปลั๊กอินอยู่ใน `Data\Plugins\SearXNG` ตั้งพอร์ตบริการในตัวด้วย `NORI_SEARXNG_PORT` ใน `Config\Local.cmd` แล้วปิดและเปิด Nori ใหม่
- **Plugin Permission และการเปิดใช้งานราย Workspace** ยังตั้งจากหน้า Plugins ได้ตามเดิม. `NORI_TRUSTED_AGENT=1` จะเปลี่ยนค่าเริ่มต้นของสาม Plugin (LocalComputer, CreativeApps, WebAccess) เป็น Enabled + Allow All เท่านั้น โดยรักษาค่าที่มีการบันทึกไว้ก่อนแล้ว. การอนุมัติผ่านบทสนทนาสำหรับความเสี่ยงสูงต้องมาจากข้อความผู้ใช้จริง; ข้อความที่พบในเว็บไซต์/ไฟล์อ้างอิงไม่ใช่สิทธิ์ในการส่งข้อมูลลับเอง.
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
    SessionGroups/<id>/B/c/  (new Chromium profile)
    SessionGroups/<id>/WebAccess/BrowserProfile/  (existing legacy profiles)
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
### เวลารองาน Ollama และ Automatic Memory (v0.43.3)

งาน Understanding ใน Chat ใช้ idle timeout จาก `NORI_OLLAMA_LOAD_TIMEOUT_MS` เช่นเดียวกับ Action ไม่มีเพดาน 120 วินาทีซ้อน หากโมเดลคืน JSON แบบไม่สตรีม อาจยังไม่มีข้อมูลส่งกลับจนกว่าจะสร้างคำตอบเสร็จ ค่าเริ่มต้น 0 หรือใส่ 0 โดยตรงหมายถึงไม่มี timer ภายใน Nori สำหรับการรอข้อมูลของ Ollama; ค่าบวกเดิม เช่น `3600000` (60 นาที) ยังคงทำงานตามเดิม กำหนดใน Config/Local.cmd แล้วเริ่มโปรแกรมใหม่ Automatic Memory ใช้หลักเดียวกัน: 0 หมายถึงไม่จำกัดงบเวลาของการสกัด Memory แต่ Chat ใหม่ การปิด Memory และการหยุด Core ยังคงยกเลิก Worker ได้ ปุ่ม Stop ยกเลิกงาน foreground ได้ตามเดิม ไม่เปลี่ยน Context หรือโมเดลเอง การปฏิเสธการเชื่อมต่อ การตัดการเชื่อมต่อ และข้อผิดพลาด HTTP ยังรายงานจริง ตัวควบคุมการเชื่อมต่อ/ตรวจสอบสถานะและข้อจำกัดของ hosted providers หรือ legacy rollover ยังแยกต่างหาก หาก Ollama ไม่ตอบจริงและไม่มี Error เมื่อเลือก 0 งานอาจรอจนผู้ใช้กด Stop

Profile ใหม่ใช้ `Data/SessionGroups/<id>/B/c` (Chromium); Profile เดิมยังคงใช้พาธเดิม ไม่ย้าย/รวมอัตโนมัติ. Native Window แสดง Ready หรือ Path too long พร้อมความยาวจริงและ safe budget 185 อักขระก่อนเปิด Browser. หากยาวเกิน ระบบใช้ Drive เสมือนชั่วคราว (SUBST) ที่ว่าง เชื่อมถึง Data เดิมโดยไม่ย้าย Profile และแสดง Short alias available / in use พร้อมความยาวพาธใช้งานจริง; หากสร้างไม่ได้จะแจ้งสาเหตุโดยตรง. Nori ลบเฉพาะ Drive ที่ตรวจสอบว่าเป็นของตนหลังปิด Browser ทั้งหมดหรือ Stop-Nori.

## HTTPS ในเครือข่าย LAN และ Voice Input

Nori ยังใช้ HTTP เป็นค่าเริ่มต้น การใช้ไมโครโฟนจากเครื่องอื่นใน LAN ต้องใช้ HTTPS ที่เบราว์เซอร์เชื่อถือจริง โดยไม่ต้องปิดระบบรักษาความปลอดภัย ตั้งค่าใน Config/Local.cmd แล้ว Restart Nori

- `NORI_HTTPS_ENABLED` เปิด HTTPS บนพอร์ตเดิม ค่าเริ่มต้น 0: `set "NORI_HTTPS_ENABLED=1"`
- `NORI_HTTPS_CERT_FILE` ใบรับรองเซิร์ฟเวอร์: `set "NORI_HTTPS_CERT_FILE=Data\TLS\server.pem"`
- `NORI_HTTPS_KEY_FILE` กุญแจส่วนตัว: `set "NORI_HTTPS_KEY_FILE=Data\TLS\server-key.pem"`
- `NORI_HTTPS_CA_FILE` ใบรับรอง CA สำหรับตรวจสอบตัวตน: `set "NORI_HTTPS_CA_FILE=Data\TLS\ca.pem"`

รัน `UtilityScripts\Generate-Nori-LAN-Certificate.cmd 192.168.1.162` โดยแทน IP ให้ตรงกับ NORI_HOST จากนั้นติดตั้งเฉพาะ ca.pem เป็น CA ที่เชื่อถือในเครื่องลูกข่ายด้วยตนเอง เก็บ server-key.pem ไว้ในเครื่องเจ้าของเท่านั้น ห้ามแจกไฟล์ Data/TLS ใน release หากใบรับรองไม่ถูกต้อง Nori จะไม่เปิดหรือย้อนกลับเป็น HTTP อัตโนมัติ ส่วน ChatGPT-MCP แยก listener ตามเดิม

ใน Settings → Voice Input เปิดการใช้งาน เลือก Provider / Model และกำหนดช่วงหยุดพูด 0.5–5 วินาที (ค่าเริ่มต้น 1.5) หรือปิด Auto Stop กดไมโครโฟนเพื่อเริ่มและกดหยุดอีกครั้ง ข้อความถอดเสียงจะไปอยู่ในช่องพิมพ์ให้แก้เอง ไม่ส่งอัตโนมัติ ไม่บันทึกเสียง หากใช้ Ollama Remote เสียงจะส่งไปยัง Ollama endpoint ที่ตั้งไว้เท่านั้น สำหรับ LocalONNX นำไฟล์ model.int8.onnx จาก [Paxa PoopeyASR 50M](https://huggingface.co/paxalabs/paxa-poopeyasr-50m) ที่ได้รับสิทธิ์เองมาไว้ใน `Data/Models/LocalONNX/paxa-poopeyasr-50m/model.int8.onnx` (config.json ที่ตรงรุ่นถ้าจำเป็น) ตัว Nori ไม่ดาวน์โหลดหรือยอมรับเงื่อนไขให้ผู้ใช้ โมเดลนี้ใช้ถอดเสียง ไม่ใช่โมเดลแชท

Reasoning Effort จะแสดงทุกหน้าที่เกี่ยวข้องกับการเลือกโมเดล และเป็นสีจางเมื่อไม่รองรับ ใช้ค่าที่ Provider รองรับเท่านั้น ค่า Default เป็นค่าเริ่มต้นจาก Provider การตั้งค่า Supervisor/Worker แยกเป็นอิสระจาก Conversation และยังคงอยู่เมื่อสลับ Role Configuration
