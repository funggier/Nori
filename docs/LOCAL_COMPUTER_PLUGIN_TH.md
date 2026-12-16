# Local Computer — Plugin ของ Nori (คู่มือภาษาไทย)

**สถานะ:** Nori 0.3.0 เรียก MCP Tools จากสำเนา LConnect ได้จริงผ่านเครื่องเดียวกัน โดยไม่ใช้ OpenAI Tunnel และ AI สามารถค้น/เลือก Tool จากช่องแชทพร้อมบังคับ Permission ได้แล้ว

## จุดกำเนิดและชื่อ

Plugin ชื่อที่ผู้ใช้เห็นคือ **Local Computer** ใช้โค้ดที่คัดลอกและดัดแปลงจาก LConnect v1.3.2 ซึ่งเผยแพร่ภายใต้ MIT License

- โค้ดต้นทาง: `T:\Space\Products\MCPTools\LConnect`
- โฟลเดอร์สำเนาที่ Nori ใช้: `Plugins/LocalComputer/`
- Repository ต้นทาง: https://github.com/funggier/LConnect
- ใบอนุญาตเดิม: `Plugins/LocalComputer/vendor/LICENSE`
- โค้ดที่ใช้จริง: `Plugins/LocalComputer/vendor/lconnect-mcp.mjs` และ `modules/`
- ไลบรารี MCP ที่ต้องใช้: `Plugins/LocalComputer/vendor/node_modules/`

**Nori ไม่ต้องการให้ LConnect ต้นฉบับรันอยู่** และไม่ใช้ Tunnel ID, Organization ID, OpenAI Runtime API Key หรือ DPAPI Credential ของต้นฉบับ

## เปิดใช้งานในหน้าเว็บ

1. เปิด Nori ด้วย `Start-Nori.cmd`; ดูสถานะด้วย `Status-Nori.cmd`
2. เปิด http://127.0.0.1:8787/
3. สร้างหรือเลือก SessionGroup; เข้าเมนู **Plugins**
4. สามารถอ่าน `skill.md` และดู Tool Metadata (ชื่อ คำอธิบาย Input Schema ความเสี่ยง) ได้ก่อนเปิด Plugin
5. ตั้ง Tool Permission เป็น **Ask Before Use** (ค่าเริ่มต้น) หรือ **Allow All** (ต้องยืนยันรับความเสี่ยง)
6. เปิด **Local Computer** สำหรับกลุ่มนี้จึงจะเรียกเครื่องมือจริงได้; กด **ดู Metadata / เครื่องมือ** แล้วเลือก เช่น `list_directory`
7. ป้อน Arguments เป็น JSON เช่น `{"path":"T:\\Space\\Projects\\ProjectsAI\\Nori"}`
8. โหมด Ask Before Use ต้องตรวจสอบและอนุมัติแต่ละคำสั่ง; โหมด Allow All เรียกได้ทันทีเมื่อกดปุ่ม โดยไม่ต้องยืนยันคำสั่งเดิมซ้ำ
9. ปิด Plugin ภายในกลุ่มเมื่อไม่ต้องการใช้งาน

Nori จัดเก็บ `Data/SessionGroups/<group-id>/plugins.json` เป็นรายการ Plugin ที่เปิดใช้ และ `Data/SessionGroups/<group-id>/Tools/audit.jsonl` เป็นประวัติจำนวนครั้ง/ชื่อเครื่องมือ/ผลลัพธ์ (ไม่เก็บเนื้อหาคำสั่งเต็มใน Audit)

**ข้อควรทราบ:** ตั้งแต่ Nori 0.3.0 AI เลือก Tool ผ่านช่องแชทได้แล้ว โดยเปิด checkbox **Tools** และใช้โมเดลที่รองรับ Tool Calling; ระบบ Ask จะแสดงปุ่มอนุญาตในแชท ส่วน Allow All ไม่ถามซ้ำ การเลือกเครื่องมือด้วยตัวเองในหน้า Plugin Manager ยังใช้ได้เช่นกัน ดู [AGENT_TOOL_CALLING_TH.md](AGENT_TOOL_CALLING_TH.md)

## Progressive Discovery และข้อมูล Plugin

- Nori อ่าน `plugin.json` เพื่อค้นหาความสามารถ
- เมื่อเลือก Plugin แล้วจึงอ่าน `skill.md` ของ Plugin นั้น
- **อ่าน Metadata ของเครื่องมือได้แม้ Plugin ปิดอยู่**; การดูชื่อ คำอธิบาย Schema และความเสี่ยงไม่ใช่การอนุญาตเรียก Tool
- สำเนา LConnect ปัจจุบันให้เครื่องมือ MCP 154 ตัว ครอบคลุม Filesystem, Git, Terminal, Process, Browser/Windows Tools และอื่น ๆ
- เครื่องมือบางตัวต้องมีโปรแกรม/Driver ของ Windows แยก (Git, Browser Driver เป็นต้น) Nori ไม่อ้างว่าความสามารถที่ต้องพึ่งสิ่งเหล่านั้นใช้งานได้ทุกเครื่อง

## การควบคุมสิทธิ์และความปลอดภัย

- ค่าเริ่มต้น Local Computer **Disabled ทุก SessionGroup** แม้ติดตั้งไฟล์ Plugin แล้ว และ Permission เริ่มต้น **Ask Before Use**
- **Allow All** ใช้ได้เฉพาะหลังผู้ใช้ยืนยันรับความเสี่ยง และยังต้องเปิด Plugin ในกลุ่มก่อน; ป้องกันด้วย Core API ไม่ใช่ UI อย่างเดียว
- มี **Single-use Ticket** อายุไม่เกิน 2 นาทีทั้งสองโหมด; เมื่อเปลี่ยน Permission/Enablement จะทำให้ Ticket เดิมใช้ต่อไม่ได้
- Ask Before Use ปฏิเสธคำสั่งที่ไม่ยืนยันรายครั้ง; Allow All ไม่ต้องยืนยันรายคำสั่ง แต่ยังบันทึก Audit และตรวจ Permission จริง
- Nori จำกัด API ให้ฟังเฉพาะ loopback และปฏิเสธคำสั่งข้าม Origin ที่ Browser แจ้ง
- ใน Understanding mode การตั้ง Allow All หรือการยืนยันคำขอ Ask ที่ระบุไว้เป็นรายครั้ง อนุญาตให้เข้าถึง filesystem ตามสิทธิ์บัญชี Windows โดยไม่ต้องขออนุญาตพาธเพิ่ม. ถ้าผู้ดูแลตั้ง `NORI_LOCAL_COMPUTER_FULL_ACCESS=0` ผ่าน Config จะคงข้อจำกัดพาธ Runtime; การตั้ง `1` ไม่ข้าม Permission ของ SessionGroup. ต้องรีสตาร์ต Nori เมื่อแก้ Config
- โหมด `NORI_TRUSTED_AGENT=1` กำหนดค่าเริ่มต้นใหม่สำหรับ LocalComputer, CreativeApps, WebAccess เป็น Enabled + Allow All แต่ SessionGroup ที่เคยบันทึกค่า off/ask ไว้แล้วจะคงค่าของตน. ตั้งค่าผ่านแชท/หน้า Plugins ตามความต้องการได้
- **ข้อจำกัดสำคัญ:** การจำกัดเส้นทาง Filesystem ไม่ใช่ Sandbox ของ Windows; Tools ประเภท Terminal/Process, Browser หรือ Service สามารถกระทบไฟล์/ระบบนอก Nori ด้วยสิทธิ์ของ Windows account ที่รัน Nori ได้ และการคลิกยืนยันยัง **ไม่ใช่ระบบยืนยันตัวตนที่ป้องกันโปรแกรมอันตรายภายในเครื่อง**; อย่าเปิด API ให้ LAN/อินเทอร์เน็ตก่อนมีระบบ Login/Authorization และ Sandbox ที่เหมาะสม
- ไฟล์ `Data/` และ Credential ของผู้ใช้ห้ามรวมใน ZIP สำหรับแจกจ่าย; ประวัติ Audit ไม่ใช่ตัวแทนการทำ rollback
- Plugin แบบคัดลอกใช้ต้นฉบับใน Nori Folder แยกขาด; อัปเดต LConnect เดิม **ไม่อัปเดต Plugin อัตโนมัติ**

## API ที่เพิ่ม

- `GET /api/groups/:groupId/plugin-access`
- `PUT /api/groups/:groupId/plugins/LocalComputer/enable` (enabled + expectedRevision)
- `PUT /api/groups/:groupId/plugins/LocalComputer/permission` (ask/allow + expectedRevision; allow ต้อง acknowledgedRisk:true)
- `GET /api/groups/:groupId/plugins/LocalComputer/tools?q=...`
- `POST /api/groups/:groupId/plugins/LocalComputer/prepare` (toolName + arguments)
- `POST /api/groups/:groupId/plugins/LocalComputer/execute` (ticketId + confirmed:true)

ทดสอบเส้นทาง HTTP ด้วย `node tests/local-computer-live-smoke.js` และเครื่องมือจริงด้วย `node tests/local-computer-capabilities-smoke.mjs` บน Windows ที่มีเดสก์ท็อปสำหรับทดสอบ ให้เพิ่ม `--desktop` เพื่อทดสอบเมาส์และคีย์บอร์ดกับหน้าต่างทดสอบ ดูการตั้งค่า SSH และรายการเครื่องมือใหม่ใน [บันทึกรุ่น v0.39.0](RELEASE_NOTES_v0.39.0_TH.md)
