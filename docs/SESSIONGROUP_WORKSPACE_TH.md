# Nori v0.23 — SessionGroup คือ Workspace จริง, Session เป็นพื้นที่ชั่วคราว

## โครงสร้างและความเป็นเจ้าของข้อมูล

**SessionGroup** เป็นพื้นที่ทำงานถาวร (Durable Workspace) ที่เก็บเป้าหมายงาน กฎตั้งต้น เครื่องมือ สิทธิ์และสถานะความคืบหน้า ส่วน **Session** เป็นเพียงหน้าต่างบทสนทนา/ประวัติข้อความเฉพาะช่วง ซึ่งลบได้โดยไม่ลบ SessionGroup และการตั้งค่าของมัน

ไฟล์ใน Group:

- `group.json` — ชื่อกลุ่ม เป้าหมาย และเวลา
- `workspace.json` — **Model**, **Agent Tools ON/OFF**, **Thinking**, **Context Window**, **Group Agent Rules**, **Automatic Rollover** และ Revision พร้อมเวลาปรับปรุง
- `plugins.json` — Enabled/Disabled และ Ask/Allow ของ Plugin ทั้งหมดใน Group; ยังคงมีการยืนยันเมื่อเลือก Allow และ Revision กัน Ticket ค้าง
- `continuity.json` — **Group Continuity**: สรุปแบบ AI (ไม่ถือเป็นข้อเท็จจริงที่พิสูจน์แล้ว), ขั้นตอนถัดไป, และสำเนา excerpt จาก Chat ที่เสร็จสมบูรณ์ 12 ช่วงล่าสุด พร้อม Message IDs เก่า; อยู่ **นอก Session**
- `OngoingUnderstanding/` — ความเข้าใจโครงการแบบ Revisioned พร้อมหลักฐาน/บันทึกตาม Plugin (หรือ `understanding.json` กรณี Legacy)
- `Tasks/` — Durable Tasks, หลักฐานและ Write-Ahead Tool Action ledger ตามกลุ่ม
- `Tools/audit.jsonl` — การตรวจ Tool Calls ที่บันทึกในกลุ่ม
- `Sessions/` — ประวัติ Chat, Checkpoint เฉพาะ Turn, และบันทึกเครื่องมือราย Session ที่ลบได้

การลบ **Session** ไม่ได้ลบไฟล์ Group เหล่านี้. เมื่อสร้าง Session ใหม่จะอ่าน Workspace Policy และ Group Continuity โดยตรง, เห็นรายการ Durable Tasks ของกลุ่มในบริบทแบบ **read-only** แต่ **ไม่เริ่ม Task ไม่เล่น Tool ซ้ำ และไม่ถือว่า AI สรุปเป็นผลพิสูจน์**.

## การตั้งค่าในหน้าเว็บ
1. เลือก SessionGroup จาก Sidebar แล้วกด **SessionGroup Details**
2. ปรับ **Group Agent Rules**, **Group Model**, **Agent Tools**, **Automatic Safe Rollover**, **Thinking** และ **Context Window**. กดบันทึกเพียงครั้งเดียวและจะมีผลกับ Session เดิมและใหม่ทุกอันในกลุ่ม
3. กด **Plugin Permissions · SessionGroup** เพื่อเข้าหน้า Plugins และกำหนด Ask/Allow ของแต่ละ Plugin. ส่วนนี้เป็นค่า Group อยู่แล้ว; กลุ่มอื่นไม่รับสิทธิ์นั้น
4. ดู **Group Continuity** เพื่อตรวจสรุป/ข้อความต้นทางที่ Group เก็บไว้ (ข้อมูล AI อาจผิด ต้องตรวจสอบ)
5. เมื่อลบ Session เก่าจนหมด สามารถสร้าง Session ใหม่ใน Group เดิมได้ทันที ไม่ต้องสร้าง Group ใหม่หรือกำหนดกฎและ Plugin ซ้ำ

## Group Continuity และความแม่นยำ

Nori บันทึก excerpt ของข้อความผู้ใช้และคำตอบ **หลัง Chat สำเร็จ** ลง Group อย่างอะตอมมิกและมี Message IDs อ้างอิง จากนั้นสามารถใช้ Ollama ปรับสรุปความคืบหน้าเพิ่มเติมแบบ Tool-free **เมื่อไม่มี Durable Task ค้างในกลุ่ม** โดยการสรุป AI อยู่หลังการสนทนาและไม่เปลี่ยน Task/Tool permissions

- เก็บการสนทนาล่าสุดสูงสุด 12 ช่วงใน Group Continuity; ไม่ได้ย้าย Transcript ทั้งหมดมาเก็บถาวร
- ถ้า Ollama ทำสรุปไม่สำเร็จ จะยังมี excerpt ที่บันทึกไว้และความจำ/Task ระดับ Group
- Source Message ID จาก Session ที่ถูกลบเป็นร่องรอยอ้างอิงเดิม ไม่ได้หมายความว่า Transcript ต้นฉบับยังเปิดอ่านได้
- คำตอบของ AI ไม่ใช่หลักฐาน Tool สำเร็จ; ความคืบหน้าแบบยืนยันต้องดู Durable Task/Tool audit
- การลบ Session คือการลบ **Transcript ต้นฉบับ**; หากต้องการเก็บข้อความทั้งหมดไว้ตรวจย้อนหลัง ควรสำรองหรือ Export ก่อนลบ ไม่ควรถือว่า Group Continuity แทน Transcript ฉบับเต็ม
- Memory ของโปรไฟล์เป็นระบบแยกต่างหาก; **Profile Memory เรียนรู้อัตโนมัติโดยไม่ต้องอนุมัติทีละรายการ** ตามค่าตั้งต้นเดิม
- OngoingUnderstanding แยกจาก Group Continuity และสามารถเก็บหลักฐาน/Revision ขนาดยาวกว่า
- งานที่มี Tool Effects ที่ไม่แน่นอนยังต้องตรวจสอบก่อนดำเนินต่อ ไม่ให้ AI เรียกซ้ำโดยพลการ

## Migration / API

Nori สามารถอ่านข้อมูล Group เก่าที่ยังไม่มี `workspace.json`: จะสร้าง Workspace Policy ครั้งเดียวจาก Session ที่อัปเดตล่าสุด (หากมี). **SessionGroup ที่ไม่มี Session อยู่แล้วจะใช้ค่าเริ่มต้น** เพราะไม่สามารถกู้ค่าที่เคยเก็บเฉพาะ Session ที่ถูกลบไปก่อนอัปเกรดได้. ไม่มีการสร้าง SessionGroup ที่ผู้ใช้เคยลบขึ้นใหม่

- `GET /api/groups/{gid}/workspace` → `{workspace,continuity}`
- `PUT /api/groups/{gid}/workspace` → กำหนด `expectedRevision` และ `model,useTools,thinkMode,contextWindow,agentRules`
- การตั้งค่า Model/Thinking/Tools/Context จากหน้า Chat หรือ API Session เดิมจะซิงก์เป็น **ค่า Group** เพื่อรองรับ Client เก่า; การเปลี่ยน Session จึงไม่ทำให้ค่ากลับเป็นของแต่ละหน้าต่างอีก
- `GET/PUT /api/groups/{gid}/sessions/{sid}/auto-rollover` ยังเข้ากันได้กับ Client เก่า แต่การกำหนดค่าเป็น **Group Policy** ร่วมกัน
- การเปลี่ยน Group Policy ใช้ Revision กันการบันทึกจากหน้าเว็บที่ข้อมูลเก่า และปฏิเสธการเปลี่ยนระหว่าง Group มี Chat/Rollover ทำงานอยู่

## การทดสอบ
- `node --test tests/group-workspace.test.js tests/group-permissions.test.js`
- `node tests/live-group-workspace-ui-smoke.js`
- `node tests/live-group-plugin-permissions-ui-smoke.js`
- `powershell -ExecutionPolicy Bypass -File scripts/Test-Portable-Relocation.ps1`

มี Regression แบบ **สร้าง 2 Session → ตั้งค่า Group → บันทึกความคืบหน้า → ลบทุก Session → เปิด Store ใหม่ → สร้าง Session ใหม่ → เช็กกฎ/สิทธิ์/Tasks/Continuity/การแยกกลุ่ม** รวม UI บน Chromium และ Portable ที่ย้ายตำแหน่งจริง