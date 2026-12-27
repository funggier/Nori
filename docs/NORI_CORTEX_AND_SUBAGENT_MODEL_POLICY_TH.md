# NoriCortex และ Subagent Model Policy (หลัง v0.46.1)

> **v0.47.1 supersedes v0.47.0 external Child policy:** ChatGPT-MCP เป็น Main-only external controller; Child ใช้ native model เท่านั้น, historical external assignments read-only/no replay, และ automatic Context continuation เป็น Core-managed. รายละเอียดล่าสุด: [Workspace Navigation & Core policy](NORI_WORKSPACE_NAVIGATION_TH.md).

## เป้าหมายที่ยืนยันจากผู้ใช้ 27 ธันวาคม 2026
- Core เป็นเจ้าของ Memory/Understanding/Knowledge; ผู้ใช้ดูสถานะและประวัติได้ ไม่ต้องปรับ model, retention, เปิด/ปิด หรือแก้ record เอง; ใช้ข้อความสนทนาเพื่อแก้ความเข้าใจ
- **NoriCortex** เป็นระบบความจำเดียวในมุมของผู้ใช้และโมเดล: ความเข้าใจปัจจุบัน (OngoingUnderstanding), ประวัติและหลักฐานต้นทาง, ความรู้ใช้ซ้ำ (EpiWeave), ความจำเชิงทักษะ (Tool Experience). เก็บฐานและ path เดิมเพื่อ migration/recovery; ไม่คัดลอกหรือสังเคราะห์ข้อมูลซ้ำเพื่อรวมฐาน
- EpiWeave/OngoingUnderstanding เป็นบริการ Core ที่ไม่อยู่ในตัวเลือก Plugin Off/Ask/On. คง compatibility tool IDs และ source/authority/permission ของข้อมูลเดิม; ไม่เผย private evidence เป็น global อัตโนมัติเพียงเพราะเปิดใช้ Core
- Single: Root และ Child ใช้ provider/model เดียวกันที่ Root ใช้จริง; งาน logical หลาย Session แยกกัน แต่ physical generation หนึ่ง slot. Model ของ root เปลี่ยนได้เมื่อการเปลี่ยนไม่ทำให้ Child ที่ยังรันอยู่เกิด routing ขัดกัน. Child ไม่มีตัวเลือก model อิสระใน Single; คงค่าที่เคยเลือกสำหรับ Parallel เพื่อกลับมาใช้ได้
- Parallel: เลือก default Child provider และ model จาก catalog จริงเหมือน composer; Child ที่เปิดเองเลือกได้เช่นกัน. Root native ไม่สามารถเลือก ChatGPT-MCP Child. Root ChatGPT-MCP สามารถตั้ง native Child model อื่นและรันผ่าน Nori Core ได้; Child ที่ใช้ MCP เองต้องผ่าน external inbox จริง ไม่สมมติว่ามี native invocation. MCP Single แสดงความจริงว่า external channel ต้องมีผู้เรียก external ไม่ fallback เป็นโมเดลอื่นเอง
- Model Policy ใน Core ไม่ใช่ UI-only: read projection, creation, settings, HTTP Chat admission, root-controller/MCP และ scheduler ต้องใช้ effective routing เดียวกัน; active model pinned ตาม ticket; ไม่เปลี่ยนงานที่กำลังดำเนินโดยเงียบ ๆ
- ข้อมูล Session, history, revisions และ provider settings เดิมไม่ลบ. Legacy groups รักษาความหมายจน activate Scoped Sessions.
- ทดสอบ Qwen3.5:4b + 2b จริงด้วย isolated runtime, capture actual overlapping provider generation windows, independent completion, scope/receipt; compare Single effective routing. ใช้ CPU resource ที่มี ไม่เริ่ม 27B

## ลำดับ
1. ทำ Core routing และ policy race/migration tests ก่อน UI.
2. Cortex service contract + automatic ownership/read-only UI + verification of existing memory stores and knowledge retrieval; รักษา evidence boundary, no duplicate model calls.
3. UI catalog และ status ตาม Core, regression Chrome จริงทั้ง root/child settings และ Memory.
4. ทดสอบ parallel 4B+2B จริง, source regression, exact commit CI, portable relocation/Stop-Move-Delete, audit secrets/bytes, publish immutable new release after acceptance only. v0.46.1 remains unchanged.
