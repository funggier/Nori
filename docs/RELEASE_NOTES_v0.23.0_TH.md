# Nori v0.23.0 — Automatic Safe Rollover by Default

## ประเด็นสำคัญ
- Automatic Safe Rollover **เป็น ON โดยค่าเริ่มต้น** ไม่ต้องเปิดราย Session อีกต่อไป
- Session เก่าที่เป็นค่าเริ่มต้น OFF จาก v0.22 (revision 0) เปลี่ยนเป็น automatic; หากผู้ใช้ปิดเอง (revision > 0) จะเคารพค่า OFF เดิม
- ใช้ขนาด Context ที่ Ollama โหลดจริงจาก `/api/ps` ร่วมกับ Native Prompt Usage (85%) หลังจบ Chat; ไม่บังคับให้ตั้ง Context Window ใหม่หรือปิด Agent Tools หากไม่มีการใช้ Tool จริง
- **ห้ามส่งต่ออัตโนมัติ** เมื่อพบ Durable Task ใน Group หรือเคยเสนอ/ใช้ Tool ใน Session, Checkpoint ไม่สมบูรณ์, ไม่มี Source User เพียงพอ, Native Prompt Usage ไม่ตรงกับโมเดล, Runtime Context ไม่ทราบและไม่ตั้งเอง
- ขยายสถานะ `checking` และตรวจ Session/Settings ใหม่ก่อนสรุปและก่อน Commit; ไม่ทำงานซ้ำหลังรีสตาร์ต
- ระบุ Summary ใหม่ด้วย Provenance `model_generated_guarded_auto` พร้อม Message IDs และสถานะ unverified; ไม่มีการเล่น Tool/Task/Approval ซ้ำ
- ผู้ใช้เลือก Disable / Enable ได้จาก Context โดยไม่ต้องอนุมัติสรุปทีละ Session
- ระบบ Manual Handoff/Reviewed EpiWeave/Auto Profile Memory ยังทำงานแยกจากกันและมีเงื่อนไขสิทธิ์เหมือนเดิม

## วิธีทดลอง
เปิด Nori ตามปกติ ดูใน Context จะเห็น Automatic Safe Rollover: ON (default). หลัง Chat ที่ใกล้เกณฑ์โดยไม่มี Tool/Task ระบบจะสร้าง Session ใหม่และเปิดให้เอง. สามารถปิดได้ในหน้าเดียวกัน

อ่านคู่มือ `docs/AUTO_ROLLOVER_DEFAULT_TH.md`. รูปแบบการปล่อยรุ่นประกอบด้วย Portable Windows x64, เอกสารภาษาไทย และ Release Notes
## Plugin Allow / Ask ต่อ SessionGroup
- ยืนยันขอบเขตเดิมใน Core: Permission และ Enabled ของ Plugin อยู่ใน `Data/SessionGroups/{groupId}/plugins.json` ไม่ได้ผูกกับ Session หรือ Chat
- เพิ่มส่วนรวม **SessionGroup · Tool Permission** ในหน้า Plugins ให้กำหนด Ask / Allow สำหรับทุก Plugin ที่รองรับได้จากกลุ่มเดียว; เพิ่มทางเข้าจาก **SessionGroup Details** 
- สิทธิ์ Allow ของ Plugin ที่ Enabled ใช้ต่อได้ทุก Session ในกลุ่มและ Session ใหม่จาก Handoff / Automatic Rollover **ไม่ต้องขอ Allow ใหม่ราย Session**
- ไม่ถ่ายทอดข้าม SessionGroup, เปลี่ยน Revision แล้ว Ticket ที่เตรียมไว้ก่อนหน้าต้องตรวจสิทธิ์ใหม่, ยังแยก Enable/Disable จาก Ask/Allow
- ทดสอบ Node Group Permission และ Chromium UI ครบทั้ง 5 Plugin และ 2 SessionGroups
- ดู `docs/GROUP_PLUGIN_PERMISSIONS_TH.md`
## SessionGroup — Durable Workspace / Disposable Sessions
- ย้าย Model, Agent Tools ON/OFF, Thinking, Context Window, Group Agent Rules และ Auto Rollover Settings ไป `workspace.json` ภายใน SessionGroup พร้อม Revision/CAS
- ทุก Session อ่านค่าเดียวกันจาก Group; API ตั้งค่าฝั่ง Session เดิมยังซิงก์เป็น Group เพื่อความเข้ากันได้; หน้า SessionGroup Details มีเมนูแก้ Group Policies / ดู Group Continuity
- บันทึกความคืบหน้า Chat ที่สำเร็จไว้ใน `continuity.json` ของกลุ่มแบบ durable (excerpt ล่าสุดสูงสุด 12 รอบ + Message IDs); ระบบย่อด้วย Ollama แบบ Tool-free และไม่เขียนทับเมื่อ Source Revision เปลี่ยน
- Group Continuity และ Group Tool Permissions/Durable Task/OngoingUnderstanding ไม่ถูกลบเมื่อผู้ใช้ลบ Session ทั้งหมด; Session ใหม่จะเห็นกฎ, เป้าหมาย, สรุปและ Task overview ที่ยังไม่สั่งงาน
- ไม่คัดลอก Transcript/Tool Actions ไป Session ใหม่; ข้อมูลจาก AI ยังไม่ยืนยัน; การลบ Session จะลบ Transcript ต้นฉบับ
- เอกสาร `docs/SESSIONGROUP_WORKSPACE_TH.md` พร้อม Regression/Chromium/Portable แบบลบ Session ทั้งหมดแล้วสร้างใหม่
- หน้า **SessionGroup Details** สามารถเปิด/ปิด Automatic Safe Rollover ให้มีผลกับทุก Session ในกลุ่มได้ แม้จะลบ Session ทั้งหมดแล้ว; โหมดนี้ยังต้องผ่านเงื่อนไขความปลอดภัยเดิม
