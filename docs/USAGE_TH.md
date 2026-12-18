# Nori 0.12.0 — คู่มือเริ่มใช้งาน (MVP)

## สิ่งที่ใช้งานได้

- **Core API + Browser UI จริง** ในเครื่อง Localhost
- มี SessionGroup ได้หลายกลุ่ม และทุก Session อยู่ในกลุ่มนั้นเท่านั้น
- บันทึกชื่อกลุ่ม เป้าหมาย Session, ข้อความ และ Checkpoint ใน `Data/` เก็บต่อหลังปิดโปรแกรม
- คุยกับ **Ollama** ผ่าน `/api/chat` พร้อม Streaming และเลือกโมเดลจากรายการที่ Ollama ติดตั้งจริง
- เปลี่ยนโมเดลใน Session เดิมได้ และบันทึกโมเดลที่ใช้ในแต่ละคำตอบ
- Global Memory (แก้ไขเอง) และ Group Understanding (แก้ไขเองหรือสรุปข้อความผ่าน Ollama) พร้อม Revision Control
- **Context / ส่งต่อ Session (v0.11.0):** ปุ่ม **Context** แสดงค่าประมาณ (ไม่ใช่จำนวน Token ที่วัดจริง) เทียบกับเป้าหมาย `num_ctx` ที่กำหนดราย Session; หลังตอบกลับจะแสดงค่าที่ Ollama รายงานจริงเมื่อมีข้อมูล ปุ่ม **ส่งต่อ** ให้ผู้ใช้ตรวจสรุปและยืนยันสร้าง Session ใหม่ สามารถเชื่อม Task เดิมและส่งข้อความต่อได้ โดยไม่คัดลอก/Replay การเรียก Tool เดิม รายละเอียด [CONTEXT_HANDOFF_TH.md](CONTEXT_HANDOFF_TH.md)
- **Durable Tasks**: เปิดจากปุ่ม Tasks ใน Chat สร้างแผน/บันทึก Checkpoint ทำต่อข้าม Session ของกลุ่มเดิมได้ ต้องสั่ง Chat เองทุกครั้ง; ป้องกัน Tool ที่เคยทำสำเร็จซ้ำและให้ตรวจสอบผลที่ไม่แน่นอนก่อนดำเนินการต่อ ดู [DURABLE_TASKS_TH.md](DURABLE_TASKS_TH.md)
- **Web Access**: ค้นหา/อ่านเว็บไซต์สาธารณะจาก AI ได้ทันทีเมื่อเปิด Plugin; Search ทั่วเว็บใช้ SearXNG/Brave ส่วน Wikipedia ค้นเฉพาะบทความ Wikipedia; Browser Chromium แบบ Portable พร้อม Ask Before Use และ Downloads; ดู [WEB_ACCESS_TH.md](WEB_ACCESS_TH.md)
- **Creative Apps**: แปลง VGate Runtime เป็น Plugin ชื่อใหม่ รองรับ Blender, Unity, Godot, Roblox Studio, MonoGame, CLIP STUDIO PAINT โดยบอกพาธโปรแกรม/โปรเจกต์กับ AI ทางแชทได้โดยตรง เปิด Plugin และ Ask/Allow ราย SessionGroup; ดู [CREATIVE_APPS_TH.md](CREATIVE_APPS_TH.md)
- OngoingUnderstanding SQLite per SessionGroup: ใช้ Revision ของต้นฉบับจริง แยกฐานข้อมูลรายกลุ่ม ใช้ต่อข้าม Session, เก็บ Global Memory แยก; มี Revision History และตรวจ hash chain ดู [ONGOING_UNDERSTANDING_TH.md](ONGOING_UNDERSTANDING_TH.md)
- Skill-only Plugins อีก 5 ตัว: **ThinkingCNX, ThinkingAR, ThinkingEVO, MakePortableProgram, MakeModularProgram** พร้อมไฟล์อ้างอิง 23 ไฟล์ และสวิตช์ Enable/Disable ราย SessionGroup (ค่าเริ่มต้น Enabled)
- Unified Plugin Discovery อ่าน `plugin.json` และ `skill.md`; **Local Computer Plugin** ใช้ MCP Tools ได้จริงทั้งจาก Chat Agent และหน้า Plugins โดยบังคับ Tool Permission ราย SessionGroup (Ask ก่อน หรือ Allow All ตามที่ผู้ใช้เลือก)
- **OpenRouter และ OpenCode** ตั้ง API key ได้ใน **Settings** แล้วเลือกผู้ให้บริการกับโมเดลจากหน้าแชท OpenCode แสดงโมเดลแชทที่บัญชีเรียกผ่าน API ได้

## วิธีเริ่ม

1. **แพ็กเกจ Portable มี Node.js Runtime ในตัว** ไม่ต้องติดตั้งเพิ่ม; หากรันจาก Source ที่ยังไม่มี `Runtime/node.exe` ให้มี Node.js 24 ขึ้นไปบนเครื่องพัฒนา
2. ถ้าใช้โมเดลในเครื่อง ให้เปิด Ollama Server ที่ `http://127.0.0.1:11434` เช่นเปิดตามวิธีใช้งานของเครื่องหรือใช้ `ollama serve`
3. สำหรับ Ollama ให้ตรวจรายชื่อด้วย `ollama list` และติดตั้งโมเดลที่ต้องการด้วย `ollama pull <model-name>` สำหรับ OpenRouter หรือ OpenCode ให้ตั้ง API key ใน **Settings** หลังเปิด Nori
4. ดับเบิลคลิก `Start-Nori.cmd` เพื่อเปิด Core เป็น Background; ใช้ `Status-Nori.cmd` และ `Stop-Nori.cmd` ตรวจสอบและหยุด Nori (ไม่หยุด Ollama)
5. เปิด Browser ที่ `http://127.0.0.1:8787`
6. กด **+** เพื่อสร้าง SessionGroup แล้วเลือก/สร้าง Session ภายในกลุ่ม เลือกโมเดลในช่อง Chat แล้วส่งข้อความ
7. กด **Understanding** สำหรับ Goal และ Local Group Understanding; กด **Global Memory** เพื่อเพิ่มความชอบของผู้ใช้
8. กด **↻** ในช่องแชทเพื่อรีเฟรชรายชื่อโมเดลของผู้ให้บริการ

**ข้อมูลของผู้ใช้**: `Data/Global/`, `Data/SessionGroups/<group-id>/Sessions/<session-id>/` และ `understanding.json`. `Data/` ไม่ถูกนำขึ้น GitHub โดย `.gitignore`.

## ใช้ ChatGPT เป็นผู้ให้บริการโมเดล

1. เปิด **Settings → ChatGPT → Continue with ChatGPT** บนเครื่องที่รัน Nori
2. ลงชื่อเข้าใช้ในแท็บของ OpenAI แล้วอนุญาตให้ Nori ใช้แพ็กเกจ ChatGPT ของบัญชีที่เลือก
3. กลับไปที่หน้า Nori เลือก **ChatGPT** จากรายการผู้ให้บริการในหน้าแชท แล้วเลือกโมเดล
4. กด **Manage usage** เพื่อตรวจโควตาและขีดจำกัดใน ChatGPT หรือกลับไปที่ Settings เพื่อสลับบัญชีหรือออกจากระบบ

ถ้าใช้ Nori ผ่าน LAN ให้ทำข้อ 1–2 ในเบราว์เซอร์บนเครื่องเซิร์ฟเวอร์ จากนั้นเปิด **ใช้ผ่าน LAN บน Nori ที่คุณเข้าถึงคนเดียว** เพื่อใช้งานจากเครื่องอื่นของคุณ การตั้งค่านี้เลือกบัญชี ChatGPT สำหรับ Nori ที่เจ้าของบัญชีควบคุมและใช้งานคนเดียว แต่ละ Session ยังคงเลือกผู้ให้บริการและโมเดลของตัวเอง

เมื่อย้าย Portable ไปเครื่องหรือบัญชี Windows อื่น ให้ยืนยันบัญชี ChatGPT อีกครั้ง ส่วนประวัติการทำงานของ Nori จัดเก็บใน `Data/` ตามปกติ

## ควบคุมงานและสิทธิ์ผ่านแชท

- พิมพ์ **ขอสถานะ**, **ทำต่อ**, **พักไว้ก่อน** หรือ **หยุดงานนี้** ไม่ต้องใส่ Task ID ถ้ามีหลายงาน ให้ระบุชื่อ เช่น **ทำต่อ งาน ออก Windows Portable release**
- ถ้าผลคำสั่งเดิมค้าง ให้ตรวจสถานะในแชทก่อนเริ่มขั้นถัดไป เมื่อมีหลักฐานภายนอกสำหรับคำสั่งที่ค้างรายการเดียว บันทึกได้ด้วย **ยืนยันว่าคำสั่งเดิมสำเร็จ เพราะ ...** หรือ **ยืนยันว่าคำสั่งเดิมไม่ได้ทำงาน เพราะ ...**
- ถ้า LocalComputer แจ้งพาธอยู่นอกขอบเขต พิมพ์ **อนุญาตพาธ** ตามด้วยพาธโฟลเดอร์เต็ม เช่น `อนุญาตพาธ T:\Projects\Example` สิทธิ์นี้ใช้กับเครื่องมืออ่านไฟล์ อ่านข้อมูลไฟล์ และแสดงรายการโฟลเดอร์ของ Workspace นี้ ทุกคำขอยังคงใช้โหมด Ask หรือ Allow ของ LocalComputer ตามเดิม
- ยกเลิกด้วย **ถอนสิทธิ์พาธ** ตามด้วยโฟลเดอร์เดิม

## ระดับ Reasoning effort

เลือกโมเดลก่อน จากนั้นเลือก **Provider default** หรือระดับที่ปรากฏ เมื่อปิด **Think mode** หรือสลับไปยังโมเดลที่ใช้ระดับเดิมไม่ได้ Nori จะแจ้งว่ากลับไปใช้ **Provider default**

## การลบ Session และ SessionGroup

- คลิกไอคอน **ถังขยะ** ที่ Session เพื่อเลือกลบ Session เดียว (ข้อความและ Checkpoint จะหาย แต่ OngoingUnderstanding ของกลุ่มยังอยู่)
- คลิกไอคอน **ถังขยะ** ข้าง SessionGroup เพื่อลบทั้งกลุ่ม พร้อม Sessions, Plugin settings และ OngoingUnderstanding SQLite ของกลุ่มนั้น
- ต้องพิมพ์ชื่อให้ตรงในหน้าต่างยืนยันก่อนลบถาวร ระบบจะไม่ลบขณะ Chat/Understanding refresh กำลังทำงาน และการลบไม่กระทบ Global Memory หรือกลุ่มอื่น
- การลบนี้ไม่มี Undo/Recycle Bin แนะนำ Backup Data โดย Stop Nori ก่อนหากเป็นข้อมูลสำคัญ

## สั่งงานและทำต่อจากแชท

ส่งเป้าหมายผ่านแชทตามปกติ Nori บันทึกคำสั่งและจัดลำดับงานหลายช่วงเอง พิมพ์ **ทำต่อ** เพื่อเดินจากจุดที่บันทึกไว้ หากมีหลายงานที่ค้าง ให้ระบุชื่องานในข้อความ หากผลเครื่องมือยังไม่ชัด Nori จะแจ้งสถานะในแชท ดูรายละเอียดใน [คู่มือทำงานต่อจากแชท](DURABLE_TASKS_TH.md)

เมื่อเข้า Nori จากอีกเครื่องผ่าน LAN ให้เปิด IP ของเครื่อง Nori ในเบราว์เซอร์ Nori Core จะใช้ Ollama URL ที่ตั้งบนเครื่องเซิร์ฟเวอร์ เช่น `http://127.0.0.1:11434` เมื่อ Ollama รันร่วมเครื่อง หลัง Core รับคำสั่งแล้ว การปิดแท็บไม่หยุดงาน ใช้ปุ่ม **หยุดการตอบ** เมื่อต้องการยกเลิก

## API ที่มีในรุ่นนี้

- `GET /api/health`, `GET /api/models`, `GET /api/providers`
- `GET /api/providers/settings` อ่านค่าการเชื่อมต่อแบบซ่อนคีย์ และ `PUT /api/providers/settings` บันทึกค่าที่เปลี่ยน
- `POST /api/providers/:provider/test` ทดสอบการเชื่อมต่อที่บันทึกไว้
- `GET/POST /api/groups`; `GET/PATCH /api/groups/:groupId`
- `GET/POST /api/groups/:groupId/sessions`; `GET/PATCH /api/groups/:groupId/sessions/:sessionId`
- `GET /api/groups/:groupId/sessions/:sessionId/messages`
- `POST /api/groups/:groupId/sessions/:sessionId/chat` : SSE `start`, `token`, `done`, `error`
- `POST /api/groups/:groupId/sessions/:sessionId/chat/stop`
- `GET /api/groups/:groupId/sessions/:sessionId/chat/pending`
- `POST /api/groups/:groupId/sessions/:sessionId/chat/approve`
- `POST /api/groups/:gid/tasks/:tid/plan-preview` และ `plan-apply` (AI Model Proposal → Review → Explicit Confirm)
- `GET/POST /api/groups/:gid/tasks/:tid/progress` (Operator-confirmed evidence and status journal)
- `GET/PUT /api/memory/global`
- `GET/PUT /api/groups/:groupId/understanding`; `POST /api/groups/:groupId/understanding/refresh`
- `GET /api/plugins?q=...` และ `GET /api/plugins/:pluginId/skill`
- `GET /api/groups/:groupId/plugin-access`
- `PUT /api/groups/:groupId/plugins/LocalComputer/enable`
- `PUT /api/groups/:groupId/plugins/LocalComputer/permission` (ask/allow)
- `GET /api/groups/:groupId/plugins/LocalComputer/tools?q=...`
- `POST /api/groups/:groupId/plugins/LocalComputer/prepare`
- `POST /api/groups/:groupId/plugins/LocalComputer/execute` (Single-use Ticket + Confirmed)

## การตั้งค่า

ใช้ Environment variables:
- `NORI_HOST=127.0.0.1` : ค่าเริ่มต้นเป็น Loopback; LAN ใช้ IP ภายใน เช่น `192.168.1.165` และต้องยืนยันด้วย `nori` + `NORI_LAN_PASSWORD` หรือรหัสผ่านสุ่มที่ `Data/Runtime/lan-password.txt` (ดู `CONFIG_TH.md`)
- `NORI_PORT=8787`
- `NORI_OLLAMA_URL=http://127.0.0.1:11434`
- `NORI_DATA_DIR` : ชี้ที่เก็บข้อมูลแบบระบุเอง; หากไม่กำหนดใช้ `Data/` ภายในโฟลเดอร์ Nori

Web UI และ Core ไม่ต้องใช้ Web Framework เพิ่ม; Local Computer Plugin มี MCP SDK dependencies ของตัวเองใน `Plugins/LocalComputer/vendor/node_modules/`. Portable ZIP รวม Dependencies เหล่านี้แล้ว; หาก Build จาก Git clone ใหม่ `Build-Portable.ps1` จะติดตั้ง Dependencies ของ Plugin ผ่าน npm บนเครื่อง Build เมื่อยังไม่มี

## ข้อจำกัดที่ต้องทราบ

- **OngoingUnderstanding ที่เก็บใน Data/ ของ Nori เป็น Local MVP**; ยังไม่มีการเชื่อมต่อ MCP OngoingUnderstanding ภายนอกหรือซิงก์สองทางจริง
- `/understanding/refresh` ใช้ Ollama สรุป Session ล่าสุดแบบ manual; ไม่ได้สร้าง durable autonomous handoff pipeline แบบอัตโนมัติ
- มีทั้ง **Manual Tool Invocation และ Model-driven Tool Calling ใน Chat** พร้อม Permission ราย Group, Single-use Approval Ticket และ Trace แล้ว แต่ยังไม่มี Windows-level Sandbox, Agent autonomous task scheduling, cross-session handoff, OpenAI API โดยตรงและการเชื่อมบัญชี ChatGPT Web
- Browser ปิดระหว่าง Response แล้ว Core จะทำงานต่อจนจบในกรณี Model Backend ยังทำงาน แต่ UI ยังไม่มี real-time reattach stream; กลับมาเปิดใหม่จะเห็นประวัติที่บันทึก
- คิวรันงานขั้นสูง, สลับ Session ระหว่าง response, Context budget/Window manager, Stop/Resume ขั้นสูง, multi-user, LAN login และระบบลบ/เปลี่ยนชื่อกลุ่ม (group rename ทำได้ผ่าน Understanding) ยังไม่ครบ
- **เปิด LAN ได้เมื่อระบุ Private IPv4 และมีรหัสผ่าน** แต่ HTTP Basic ไม่เข้ารหัส ห้ามเปิดผ่าน Internet หรือ Public Wi-Fi; ดู `CONFIG_TH.md`

## ตรวจสอบ

จากโฟลเดอร์ Nori รัน `npm test` ซึ่งทดสอบ persistence, revision, plugin discovery และ API ด้วย Fake Ollama ไม่ต้องใช้โมเดลจริง และทดสอบสถานะ Ollama จริงด้วย `GET /api/models`. ทดสอบส่งข้อความจริงด้วย `node tests/live-ollama-smoke.js qwen3.5:0.8b` (ต้องติดตั้งโมเดลนี้ไว้ก่อน)

## Portable/Relocatable คือคุณสมบัติหลักของ Nori

- Nori ZIP รวม `Runtime/node.exe` (Windows-x64) เพื่อให้เครื่องปลายทางใช้งานโดยไม่ต้องติดตั้ง Node.js เพิ่ม และข้อมูลใน `Data/` ย้ายไปพร้อมโฟลเดอร์ได้
- **Ollama เป็นบริการ AI ภายนอกเท่านั้น**: ไม่มี Ollama executable, model weights หรือ service ของ Ollama ในแพ็กเกจ Nori ต้องเตรียม Ollama ที่ Endpoint ที่เชื่อมต่อได้แล้วตั้ง `NORI_OLLAMA_URL`
- Build ด้วย `powershell -NoProfile -ExecutionPolicy Bypass -File .\\Build-Portable.ps1` จะแพ็ก Nori โดย **ไม่คัดลอก Data/ หรือข้อมูลลับของเครื่องต้นทาง**
- คัดลอก `Config/Local.example.cmd` เป็น `Config/Local.cmd` เพื่อกำหนด URL, Port หรือ Data Path ของแต่ละเครื่อง; ใช้เส้นทางสัมพันธ์ได้
- โหมด `Think: Auto / On / Off` ในช่อง Chat เป็นตัวเลือกของ Ollama ที่ Model บางรุ่นอาจไม่รองรับ; `NORI_OLLAMA_LOAD_TIMEOUT_MS` ค่าเริ่มต้น 0 = ไม่จำกัด ใช้ค่าบวกเพื่อกำหนดเวลารอเมื่อโมเดลไม่ส่งข้อมูล
- Nori รองรับ HTTP Basic Login สำหรับ LAN แบบ Private IPv4 ที่ตั้งค่าไว้โดยเฉพาะแล้ว; **HTTP ไม่เข้ารหัสและไม่ควรเปิดผ่าน Internet**. Plugin Permissions ไม่ใช่ตัวแทนการ Login; รายละเอียด `CONFIG_TH.md`

## Start / Stop / Status

- `Start-Nori.cmd` เริ่ม Nori Background และบันทึก PID/เวลาเริ่ม/ที่อยู่ไฟล์ Core จากโฟลเดอร์นี้
- `Status-Nori.cmd` ตรวจ Process identity และ Health API
- `Stop-Nori.cmd` หยุดเฉพาะ Process ของ Nori ที่ตรวจตรงกับโฟลเดอร์ (รวม Child Process) โดยไม่สั่งหยุด Ollama
- สถานะและ Log อยู่ใน `Data/Runtime/` ของโปรแกรม ดูรายละเอียดที่ [LIFECYCLE_TH.md](LIFECYCLE_TH.md)

## Local Computer Plugin

1. สร้างหรือเลือก SessionGroup → เข้า **Plugins** → **Local Computer**
2. อ่าน `skill.md` และเปิดใช้งาน Plugin สำหรับกลุ่มนี้
3. สามารถเปิดดู Skill และ Metadata ของเครื่องมือ (ชื่อ/คำอธิบาย/Schema) ได้ **แม้ยังไม่ได้เปิดใช้ Plugin**
4. เลือก Tool Permission: **Ask Before Use** (ค่าเริ่มต้น ถามทุกครั้ง) หรือ **Allow All** (กดยืนยันยอมรับความเสี่ยงครั้งแรก)
5. เมื่อเปิดใช้ Plugin แล้วเลือกเครื่องมือ เช่น `list_directory` หรือ `git_status` ใส่ Arguments ในรูปแบบ JSON แล้วเรียกใช้ตามโหมด Permission
5. Nori แสดงผลลัพธ์จริง และบันทึก Audit (ไม่เก็บ Arguments/Output ทั้งหมด)

**Nori 0.3.0** รองรับให้ AI เลือก Tool ผ่านช่องแชทได้แล้วโดยเปิด checkbox **Tools** ใน Composer: ระบบค้น Plugin Description → อ่าน skill.md → เลือก Tool Schema → เรียกตาม Permission ของ SessionGroup โดย Ask Before Use แสดงกล่องอนุมัติในแชท และ Allow All ข้ามคำถามรายครั้ง ดู [AGENT_TOOL_CALLING_TH.md](AGENT_TOOL_CALLING_TH.md) และ [LOCAL_COMPUTER_PLUGIN_TH.md](LOCAL_COMPUTER_PLUGIN_TH.md) สำหรับรายละเอียดและข้อจำกัด

## EpiWeave (v0.12.0)
เปิด Plugins → EpiWeave ใน SessionGroup เพื่อใช้คลังความรู้ส่วนกลาง (Data/Global/EpiWeave). ทุกกลุ่มที่เปิดสามารถค้น Knowledge เดียวกันได้ และการลบ Session/SessionGroup จะไม่ลบความรู้. การล้างคลังทั้งหมดต้องใช้ Plugins/EpiWeave/Reset-Data.cmd โดยยืนยัน Y/y เท่านั้น; ทำได้ขณะ Nori เปิดหรือปิด. รายละเอียดอยู่ใน docs/EPIWEAVE_TH.md

## Nori v0.13.0 — Reviewed Knowledge Import
ผู้ใช้สามารถเปิด EpiWeave ใน SessionGroup แล้วคลิก "วิเคราะห์ความรู้จาก OngoingUnderstanding" เพื่อให้โมเดลที่เลือกเสนอ Atomic Claims จาก OngoingUnderstanding ของ **Nori SessionGroup นั้นเท่านั้น** จากนั้นตรวจข้อมูลเดิม เลือกรายการและยืนยันการบันทึกเข้าคลัง Global โดยมนุษย์ก่อนเสมอ ไม่ใช่การนำเข้าอัตโนมัติ ไม่ใช่การอ่าน ChatGPT Context/OngoingUnderstanding ข้ามแอป ไม่ยืนยันว่าข้อมูลที่ AI เสนอถูกต้อง ดู docs/KNOWLEDGE_IMPORT_TH.md

## v0.14.0 — Session Context Knowledge Import
ผู้ใช้สามารถเลือกวิเคราะห์เฉพาะข้อความที่ผู้ใช้ส่งใน Session ปัจจุบันของ Nori ได้โดยไม่ต้องมี OngoingUnderstanding Snapshot. จำกัดช่วงต่อรอบแบบปรับได้ 5/12/20/30 ข้อความและ Offset 0–100000 จากประวัติ Session ทั้งหมด (v0.20+) พร้อมตรวจ Source, เวลา, ความรู้เดิมและยืนยัน Global Sharing ก่อนบันทึก ไม่ใช่การอ่าน ChatGPT Context หรือพิสูจน์ข้อเท็จจริงแบบอัตโนมัติ ดู docs/SESSION_CONTEXT_KNOWLEDGE_TH.md

## v0.15.0 AI Answers → Knowledge (Reviewed)
เลือก Plugins → EpiWeave → วิเคราะห์ข้อความจาก Session ปัจจุบัน แล้วเลือกว่าอ่าน **เฉพาะข้อความผู้ใช้ / เฉพาะคำตอบ AI / ทั้งคู่**. ระบบแสดงคำตอบต้นทาง Model/Provider, เวลาข้อความ, Message ID และ URL ที่ AI อ้าง แต่ไม่ถือว่าลิงก์/คำตอบได้รับการพิสูจน์. ตรวจและเลือก Claims แล้วให้ความยินยอมแชร์เข้า Global Knowledge จึงเขียนได้. **EpiWeave เป็นคลังอ้างอิง ไม่ใช่ตัวบอกงานถัดไป — OngoingUnderstanding ยังคงดูแลสถานะงานปัจจุบัน**. ดู docs/AI_ANSWER_KNOWLEDGE_TH.md

## v0.16.0 Global / SessionGroup Memory
หน้าเว็บ: Global Memory อยู่ในเมนูด้านซ้าย และ Group Memory อยู่บนแถบด้านบนเมื่อเลือก SessionGroup. สามารถกำหนดข้อความ Preferences/Notes/Observations/Inferences และเก็บประวัติย้อนหลังกี่ Revision ตั้งแต่ 0–50 (ค่าเริ่มต้น 5 รุ่นก่อนหน้า + Current). หากบันทึกเกินจำนวนที่ตั้ง Revision Memory เก่าสุดจะถูกลบออกจริง; ประวัติของ OngoingUnderstanding ไม่ถูกตัดตามกติกานี้ ดู docs/TWO_LEVEL_MEMORY_TH.md

### ตัวเลือก Config ทั้งหมดและการบังคับค่า

ไฟล์ `Config/Local.example.cmd` มีตัวอย่าง Environment Override ที่ Nori ใช้ได้จริงครบทุกตัว. อ่าน [คู่มือ Config / Portable](CONFIG_TH.md) สำหรับค่าเริ่มต้น ขอบเขต Core/Plugin ลำดับความสำคัญเทียบกับ Settings และวิธีไม่ให้พาธ Absolute ผูกกับเครื่องเก่า.