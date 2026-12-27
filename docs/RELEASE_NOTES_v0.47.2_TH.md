# Nori v0.47.2 — Execution Workspace และ Continuity

## สิ่งใหม่
- LocalComputer ผ่าน Nori Core มี Execution Workspace: สร้าง/อ่าน/แก้ script ด้วย relative path, SHA-256 readback, scratch แยก Session และ shared scope ใน Group; รัน Python portable, bundled Node หรือ Windows PowerShell; ตรวจ exit/output และ publish ไฟล์ที่ตรวจ SHA แล้วเข้า Group Files.
- Script รันด้วยสิทธิ์ผู้ใช้ที่เปิด Nori และผ่าน permission ของ Group; ไม่ใช่ OS sandbox. Windows Job Object ผูกทุก process ที่สร้างจากการรันเข้ากับ helper, เริ่ม process แบบ suspended ก่อน assign job และ kill-on-close แม้ parent ออกหรือ Core ตาย.
- NoriCortex เพิ่ม nori_read_continuity: อ่าน current Understanding กับ work checkpoint ที่เก็บจริง พร้อม revision/hash, ข้อความผู้ใช้ล่าสุดแบบย่อและ source ID, สถานะ Session, unresolved Effect IDs. ไม่สร้างความเข้าใจใหม่ ไม่เพิ่ม model call ไม่ replay งาน และไม่แทนหลักฐานจริง. ใช้ร่วมกันใน native Agent และ ChatGPT-MCP; ข้อมูล scope ตาม Session เดียวกัน.
- ปรับการค้น tool แบบ exact: connector LocalComputer ขัดข้องไม่ควรปิดกั้น Core-owned Workspace tools; แจ้ง catalog error ตามจริง.
- Sidebar PC กว้าง 310px และปรับตามจอ; เอาปุ่ม Plugins ล่างออก ลดเมนูซ้ำ; Settings > Plugin Default กำหนดค่าเริ่มต้นของ Group ใหม่; Group Settings ยังคง scope เดิม.
- ChatGPT-MCP เป็น Main-only External Intelligence ใช้ Core ร่วมกับ provider อื่น ไม่ใช่ callback สำหรับ native child model และไม่เปิดให้แชทผ่าน Nori.

## ขอบเขต
- Windows x64 เท่านั้นสำหรับ Job Object และ portable Python รุ่นนี้; ไม่อ้างว่า Linux ใช้ได้แล้ว.
- NoriComputer/Browser takeover เป็นแนวคิดถัดไป; RemoteComputer ยังพักไว้ ไม่รวมรุ่นนี้.
- Release ต้องผ่าน source suite, native and MCP integration, actual Chromium navigation, exact CI, packaged runtime, nested process fallback/graceful Stop-Move-Delete, archive checksums และ verification ตามหลักฐานจริงใน GitHub Release.
