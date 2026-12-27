# Nori v0.47.1 — Workspace Navigation

## การใช้งาน
- Sidebar เป็นหน้าหลักสำหรับสลับ Main/Child. ปุ่ม + สร้าง Subagent และเมนู ··· แบบ ChatGPT รวม Group Settings, Group Files, NoriCortex, Group Status, Rename/Delete Group; Child มี Session Settings, Rename/Delete. สถานะและ effective model มาจาก Core ไม่ใช่คำอ้างของโมเดล. Completed หมายถึงรอบ Chat ล่าสุด ไม่ได้อ้างว่าโครงการทั้งหมดเสร็จแล้ว.
- Settings, Plugins และ Group/Session Settings เป็นหน้าเต็มใน workspace; Group Files, NoriCortex, Knowledge, Memory และ history เป็น Inspector ทางขวา (ปรับความกว้างด้วย drag/keyboard, ขยายเต็มพื้นที่ได้). Activity และ Inspector ไม่แย่งพื้นที่กัน. Popup เล็กสำหรับสร้าง/เปลี่ยนชื่อ/ยืนยันลบและการกระทำสั้น ๆ. ปิดหรือสลับหน้าขณะ Chat กำลังทำงานไม่หยุด Core.
- ChatGPT-MCP เป็นช่องทาง External Intelligence เฉพาะ Main Session; ไม่มีในตัวเลือก Subagent รวมถึง API. ChatGPT-MCP Main ควบคุม scope ของ Child ผ่านเครื่องมือ Core ได้โดยตรง และ delegate งานให้ native provider. Native Main Single ใช้โมเดล Main; External Main Single ใช้ shared native workers model จาก Group Settings หรือ native model เดิมของ Main; Parallel เลือกจาก provider model catalog. ChatGPT Model Provider โดยตรงยังเป็นตัวเลือก Native ตามปกติ.
- Historical external Child assignments เก็บให้อ่านทบทวนได้ ไม่ลบ transcript และไม่ replay อัตโนมัติ. Native Child รับงานใหม่จากคำสั่งใหม่เท่านั้น.
- Automatic Context continuation เป็น Core feature เปิดเสมอ. เอาสวิตช์ต่ออัตโนมัติออกจาก Group Settings และ Context page; Core ปฏิเสธ opt-out. การพัก/หยุดงานและการตรวจหลักฐานจริงยังคงเดิม. ไม่มีการเพิ่ม model call สำหรับ status telemetry.
- Nori RemoteComputer: แนวคิดพักไว้ตามผู้ใช้ ไม่รวมใน Release นี้.

## การทดสอบ
- Actual Chromium disposable Data: Sidebar menu keyboard and mobile, exact target rename, full-page Settings, resizable and expandable Inspector, active Chat survives opening surfaces, native child settings, scoped queue, permissions, read-only Cortex and Archive. ตรวจ UI dark และขอบเขตบน Windows.
- Core tests: root-only MCP, scoped child control and native generation, legacy external assignment preserved/read-only without replay, auto Context enabled after old opt-out and toggle rejection.
- Release qualification ต้องผ่าน exact source tests, CI, complete unmodified relocation with bundled viewers/browsers and Stop-Nori process-tree fallback + Stop-Move-Delete, source byte parity, checksum and redacted audit. ดูหลักฐาน exact SHA/CI/asset ใน GitHub Release. ไม่รับรอง Linux หรือ actual live cloud model generation ในรุ่น UI นี้.
