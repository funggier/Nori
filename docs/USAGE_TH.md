# Nori 0.1.0 — คู่มือเริ่มใช้งาน (MVP)

## สิ่งที่ใช้งานได้

- **Core API + Browser UI จริง** ในเครื่อง Localhost
- มี SessionGroup ได้หลายกลุ่ม และทุก Session อยู่ในกลุ่มนั้นเท่านั้น
- บันทึกชื่อกลุ่ม เป้าหมาย Session, ข้อความ และ Checkpoint ใน `Data/` เก็บต่อหลังปิดโปรแกรม
- คุยกับ **Ollama** ผ่าน `/api/chat` พร้อม Streaming และเลือกโมเดลจากรายการที่ Ollama ติดตั้งจริง
- เปลี่ยนโมเดลใน Session เดิมได้ และบันทึกโมเดลที่ใช้ในแต่ละคำตอบ
- Global Memory (แก้ไขเอง) และ Group Understanding (แก้ไขเองหรือสรุปข้อความผ่าน Ollama) พร้อม Revision Control
- Unified Plugin Discovery อ่าน `plugin.json` และ `skill.md` จาก `Plugins/` แต่ **ยังเรียก Tool Plugin ไม่ได้**
- API แสดงช่องทาง AI อื่นเป็น unavailable อย่างชัดเจน (ไม่ได้จำลองว่ารองรับแล้ว)

## วิธีเริ่ม

1. ติดตั้ง **Node.js 22 ขึ้นไป**; เครื่องพัฒนาปัจจุบันมี Node 24
2. เปิด Ollama Server ให้รับคำขอที่ `http://127.0.0.1:11434` เช่นเปิด Ollama ตามวิธีใช้งานของเครื่องหรือใช้ `ollama serve`
3. ตรวจว่ามีโมเดลด้วย `ollama list`. ถ้ายังไม่มี ให้ติดตั้งโมเดลผ่านคำสั่ง Ollama เช่น `ollama pull <model-name>` (เลือกเองตามทรัพยากร)
4. ดับเบิลคลิก `Start-Nori.cmd` ในโฟลเดอร์ Nori หรือสั่ง `npm start` จากโฟลเดอร์นั้น
5. เปิด Browser ที่ `http://127.0.0.1:8787`
6. กด **+** เพื่อสร้าง SessionGroup แล้วเลือก/สร้าง Session ภายในกลุ่ม เลือกโมเดลในช่อง Chat แล้วส่งข้อความ
7. กด **Understanding** สำหรับ Goal และ Local Group Understanding; กด **Global Memory** เพื่อเพิ่มความชอบของผู้ใช้
8. กด **↻** ในช่องแชทเพื่อเช็ก Ollama และรีเฟรชรายชื่อโมเดล

**ข้อมูลของผู้ใช้**: `Data/Global/`, `Data/SessionGroups/<group-id>/Sessions/<session-id>/` และ `understanding.json`. `Data/` ไม่ถูกนำขึ้น GitHub โดย `.gitignore`.

## API ที่มีในรุ่นนี้

- `GET /api/health`, `GET /api/models`, `GET /api/providers`
- `GET/POST /api/groups`; `GET/PATCH /api/groups/:groupId`
- `GET/POST /api/groups/:groupId/sessions`; `GET/PATCH /api/groups/:groupId/sessions/:sessionId`
- `GET /api/groups/:groupId/sessions/:sessionId/messages`
- `POST /api/groups/:groupId/sessions/:sessionId/chat` : SSE `start`, `token`, `done`, `error`
- `POST /api/groups/:groupId/sessions/:sessionId/chat/stop`
- `GET/PUT /api/memory/global`
- `GET/PUT /api/groups/:groupId/understanding`; `POST /api/groups/:groupId/understanding/refresh`
- `GET /api/plugins?q=...` และ `GET /api/plugins/:pluginId/skill`

## การตั้งค่า

ใช้ Environment variables:
- `NORI_HOST=127.0.0.1` : รุ่นนี้อนุญาตเฉพาะ Loopback เพราะยังไม่มี Login/Authentication
- `NORI_PORT=8787`
- `NORI_OLLAMA_URL=http://127.0.0.1:11434`
- `NORI_DATA_DIR` : ชี้ที่เก็บข้อมูลแบบระบุเอง; หากไม่กำหนดใช้ `Data/` ภายในโฟลเดอร์ Nori

ไม่ต้องลง `npm install` ในรุ่นนี้ เพราะใช้ Node.js built-in modules และ Web UI ไม่พึ่ง third-party packages.

## ข้อจำกัดที่ต้องทราบ

- **OngoingUnderstanding ที่เก็บใน Data/ ของ Nori เป็น Local MVP**; ยังไม่มีการเชื่อมต่อ MCP OngoingUnderstanding ภายนอกหรือซิงก์สองทางจริง
- `/understanding/refresh` ใช้ Ollama สรุป Session ล่าสุดแบบ manual; ไม่ได้สร้าง durable autonomous handoff pipeline แบบอัตโนมัติ
- ยังไม่มี Tool Invocation/Permission Manager, Plugin enable/disable per Group, Agent autonomous execution, Opencode/OpenRouter/OpenAI/ChatGPT Web Adapters
- Browser ปิดระหว่าง Response แล้ว Core จะทำงานต่อจนจบในกรณี Model Backend ยังทำงาน แต่ UI ยังไม่มี real-time reattach stream; กลับมาเปิดใหม่จะเห็นประวัติที่บันทึก
- คิวรันงานขั้นสูง, สลับ Session ระหว่าง response, Context budget/Window manager, Stop/Resume ขั้นสูง, multi-user, LAN login และระบบลบ/เปลี่ยนชื่อกลุ่ม (group rename ทำได้ผ่าน Understanding) ยังไม่ครบ
- **ไม่เปิด LAN** และไม่ควรตั้ง reverse proxy ให้เข้าถึงจากอินเทอร์เน็ตจนกว่าจะมีการยืนยันตัวตน/สิทธิ์

## ตรวจสอบ

จากโฟลเดอร์ Nori รัน `npm test` ซึ่งทดสอบ persistence, revision, plugin discovery และ API ด้วย Fake Ollama ไม่ต้องใช้โมเดลจริง และทดสอบสถานะ Ollama จริงด้วย `GET /api/models`. ทดสอบส่งข้อความจริงด้วย `node tests/live-ollama-smoke.js qwen3.5:0.8b` (ต้องติดตั้งโมเดลนี้ไว้ก่อน)

## Portable/Relocatable คือคุณสมบัติหลักของ Nori

- Nori ZIP รวม `Runtime/node.exe` (Windows-x64) เพื่อให้เครื่องปลายทางใช้งานโดยไม่ต้องติดตั้ง Node.js เพิ่ม และข้อมูลใน `Data/` ย้ายไปพร้อมโฟลเดอร์ได้
- **Ollama เป็นบริการ AI ภายนอกเท่านั้น**: ไม่มี Ollama executable, model weights หรือ service ของ Ollama ในแพ็กเกจ Nori ต้องเตรียม Ollama ที่ Endpoint ที่เชื่อมต่อได้แล้วตั้ง `NORI_OLLAMA_URL`
- Build ด้วย `powershell -NoProfile -ExecutionPolicy Bypass -File .\\Build-Portable.ps1` จะแพ็ก Nori โดย **ไม่คัดลอก Data/ หรือข้อมูลลับของเครื่องต้นทาง**
- คัดลอก `Config/Local.example.cmd` เป็น `Config/Local.cmd` เพื่อกำหนด URL, Port หรือ Data Path ของแต่ละเครื่อง; ใช้เส้นทางสัมพันธ์ได้
- โหมด `Think: Auto / On / Off` ในช่อง Chat เป็นตัวเลือกของ Ollama ที่ Model บางรุ่นอาจไม่รองรับ; `NORI_OLLAMA_LOAD_TIMEOUT_MS` ค่าเริ่มต้น 240000 ms ใช้เพิ่ม/ลดเวลารอโหลดโมเดลขนาดใหญ่ได้
- ช่วงนี้ Nori ยังไม่มี API Login จึงจำกัดการเปิดเว็บไว้ที่ Localhost เพื่อความปลอดภัย
