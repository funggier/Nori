# Nori v0.43.6 — Complete Windows Process-Tree Shutdown

วันที่ 19 ธันวาคม 2026

## สิ่งที่เปลี่ยน
- ปรับ `Stop-Nori.cmd` / `scripts/Stop-Nori.ps1` ให้หยุด Process Tree ที่สืบทอดจาก Nori Core ไม่ใช่ตรวจเฉพาะ PID ของ `node src/server.js`
- เก็บ Snapshot ของ Root และ Descendant Processes ตาม ParentProcessId
- ปิด Process ลูกจากชั้นลึกสุดขึ้นมาก่อน แล้วใช้ Windows `taskkill /T /F` เป็นการกวาดซ้ำเพื่อป้องกัน race ระหว่างการหยุด
- ตรวจ Creation Time ของแต่ละ PID ก่อนสั่งปิด เพื่อป้องกัน PID reuse และไม่กระทบ Node/โปรแกรมอื่น
- ตรวจยืนยันว่า Process ที่อยู่ใน Snapshot สิ้นสุดทั้งหมดก่อนลบ `nori-process.json` และรายงาน STOPPED
- หากยังมี Process ที่เป็นของ Nori ทำงานอยู่ จะแจ้ง PID ที่เหลือและไม่รายงานว่าสำเร็จ
- เพิ่ม Windows process-tree smoke test ซึ่งสร้าง Root → Child → Grandchild และตรวจว่า Stop ปิดครบทุกตัว
- เพิ่ม process-tree shutdown smoke test เข้า GitHub Actions บน Windows

## หลักความปลอดภัย
- Stop ยึด Root PID, command line, executable entry path และ Creation Time ของ Nori ที่เริ่มจากโฟลเดอร์นี้
- Descendant PID จะถูกตรวจ Creation Time ซ้ำก่อน terminate; PID ที่ถูกนำกลับมาใช้ใหม่จะไม่ถูกสั่งปิด
- ไม่หยุด Ollama หรือ Process อื่นที่ไม่ได้อยู่ใน Process Tree ที่ตรวจสอบแล้ว
- Stop เป็น Force shutdown; งานที่กำลังทำและ MCP child processes อาจถูกขัดจังหวะ
- หากโปรแกรมภายนอก re-parent Process ออกจาก Windows process tree แล้ว ระบบจะไม่เดาความเป็นเจ้าของจากชื่อ executable เพียงอย่างเดียว

## การตรวจสอบ
- Full Node.js test suite: **423 passed, 0 failed** (Node.js v24.18.0)
- Windows process-tree smoke test: **PASS** — Root + Child + Grandchild stopped; unrelated sibling Node process preserved
- PowerShell 5.1 syntax checks และ `git diff --check`: **PASS**
- GitHub Actions exact-commit CI: ต้องผ่านก่อน Tag/Release
- Portable lifecycle smoke test: ต้องผ่านก่อน Release

## ขอบเขต
- ไม่ลบหรือแก้ไข User Data
- ไม่หยุด Ollama
- ไม่เปลี่ยนการจัดการ Process ของโปรแกรมภายนอก
