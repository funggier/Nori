# Nori Workspace Navigation — v0.47.1

## สรุปความต้องการที่ผู้ใช้อนุมัติ (27/12/2026)
- Sidebar เป็น navigation หลัก: Group = Main Chat; Subagent แยกแถว แสดงสถานะจาก Core และ effective model; ปุ่ม + สำหรับสร้าง Child. คำสั่งจัดการทั้งหมดในเมนู ··· ของ Group/Child แบบ ChatGPT (ภาพอ้างอิงจากผู้ใช้). Group Files, Group Settings, Rename, Delete, Group status และ NoriCortex เข้าได้จากเมนู Group; Child Settings, Rename, Delete จาก Child.
- เอา Workspace button ออกจาก header; ไม่ซ่อน capability เดิม. สถานะจริง (Queued จาก actual generation scheduler; Running/Pending/Terminal จาก Core/checkpoint ไม่ใช่ model inference). ใช้ป้ายข้อความและสีร่วมกัน ไม่อ้างกำลังสร้าง token เมื่อแค่ active Chat.
- Settings/Plugins/Group/Session settings ใช้หน้าเต็มในพื้นที่ Main โดย sidebar ยังใช้ได้, ไม่ reset/stop Chat. ปุ่มกลับและ Close. Files/Cortex/Understanding/History ใช้ inspector ด้านขวา, ยุบ Activity pane ระหว่างเปิดเพื่อไม่ให้มี inspector แยกซ้อน; ตั้งขยาย/คืนขนาดได้. กดกลับเข้า Chat ไม่สร้าง session/ไม่ส่งงานซ้ำ. Popup เล็กสำหรับ Rename/Create/ยืนยันและ actions สั้นๆ. การเลื่อน/ข้อความ draft/transcript เดิมคงอยู่เมื่อสลับ surface ของ session เดิม.
- Dark, responsive, keyboard focus/escape, menu ไม่หลุดจาก viewport และไม่สูญหายเพราะ sidebar polling. ยืนยันลบและ server validation เดิมต้องอยู่; ไม่มีการแก้ semantics ของ Cortex, provider policy, permission หรือ shutdown.
- ยึด DOM/JS เดิมและ shared surface renderer, ไม่ยกเครื่อง framework. Model status projection จาก active exact session + checkpoint; ไม่มี extra model call. ไม่อ้างว่างานทั้ง project เสร็จเพราะ chat turn completed.

## Qualification
1. RED actual Chromium test: Group menu action, rename exact target, no workspace button/no always-visible delete, sidebar status + new child + correct scope, nonmodal Settings page, Files/Cortex inspector, demo active Chat continues while other views open, keyboard and mobile overflow. Test prior to implementation.
2. GREEN feature; update prior browser tests to use actual sidebar navigation (do not weaken business assertions); run full source suite and real Chromium affected smokes.
3. Version v0.47.1, docs, immutable prior tag, exact CI/secret scan, clean detached package, unmodified relocation incl new navigation smoke and Stop-Move-Delete, SHA/source parity/no private Data. Upload four GitHub assets draft, verify remote sha/size, then publish latest only after all gates.

## การตัดสินใจเพิ่มเติมของผู้ใช้ 11:54–11:56 ICT
- ChatGPT-MCP เป็น External Intelligence ของ **Main เท่านั้น** ไม่ใช่โมเดลที่ Nori ส่งงานกลับไปเรียกเว็บ ChatGPT ได้. Child ไม่มี option นี้เลย (รวมถึงเมื่อ Main เป็น MCP), API/store ปฏิเสธการใช้เป็น Child/default และไม่มีการสร้าง external assignment ใหม่. MCP Main เลือก scope child เพื่ออ่าน/ทำความเข้าใจ/ใช้เครื่องมือผ่าน Core ได้โดยตรง หรือสั่ง Native Child; การทำงานผ่านเว็บเองไม่ต้องสวม Provider ให้ Child.
- Native Main + Single: Child สืบทอดโมเดล Main ตาม v0.47.0. External Main + Single: Main ไม่ใช้ native inference slot; Child ทั้งกลุ่มใช้ native default จาก Group Settings หรือโมเดล native เดิมของ Main หากมี. การเปลี่ยนโมเดล shared ขณะ Child active ถูกปฏิเสธ. Parallel เลือก native provider/model ได้; รวม ChatGPT model provider ปกติที่ไม่ใช่ MCP.
- ข้อมูล external Child ที่สร้างใน v0.47.0 ไม่ลบ: effective provider = native, historical external assignment อ่านได้ตาม request ID (จบแล้ว/ยังไม่จบ) แต่ไม่ queue/replay/wait อัตโนมัติ. การเริ่มงานใหม่ต้องมาจากคำสั่งใหม่.
- Automatic Context continuation เป็น Core-owned เสมอสำหรับ Runtime จริง: remove toggle (ทั้ง Context budget และ Group Settings); ค่าที่เคยปิดถูก project เป็น enabled โดยไม่ทำลายประวัติ, API ปฏิเสธการแก้, รักษา safe pause/force stop, evidence/permission gates และ known context headroom. การทดสอบ compatibility แบบปิด Understanding lifecycle ยังคงทดสอบ legacy rollover เดิมได้ผ่าน DI ไม่ใช่ UI ผู้ใช้.
- Nori RemoteComputer Portable MCP สำหรับเครื่องใน LAN/Tailscale เป็นแนวคิดที่ผู้ใช้ขอ **พักไว้ก่อน** 12:02 ICT; ไม่พัฒนา ไม่บรรจุ ZIP ในรุ่นนี้.
