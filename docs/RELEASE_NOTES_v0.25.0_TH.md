# Nori v0.25.0 — Workspace Knowledge หลักฐาน Test / Build

วันที่เผยแพร่: 3 ธันวาคม 2026

## การเปลี่ยนแปลงหลัก

Nori ใช้แชททำงานต่อโดยรักษา Task, SessionGroup, Memory และ OngoingUnderstanding ตาม v0.24.0 และเพิ่มความสามารถรวบรวมหลักฐานการพัฒนาโปรแกรมลง Knowledge ภายใน Workspace โดยไม่จำเป็นต้องคัดลอก Log ลงในแชทด้วยตนเอง

- **Test / Build Evidence:** เครื่องมือ LocalComputer `run_tests` และ `run_build` สร้างบันทึก `started` ก่อนเท่านั้น เมื่อตรวจ `read_process_events` หรือ `read_process_output` แล้ว Core จึงแยกผลเป็น `passed` (Exit Code 0), `failed` (Exit Code ไม่ใช่ 0) หรือ `terminated` (ถูกยุติ) โดยเชื่อมโยง Tool Receipt, Session, Task และรหัส Repository แบบแฮช
- **Automatic Process Observer:** เฉพาะ SessionGroup ที่ผู้ใช้เปิด LocalComputer และกำหนด `Allow` อยู่แล้ว Core จะอ่านสถานะกระบวนการที่เพิ่งเริ่มผ่าน read-only Broker โดยอัตโนมัติ (จำกัดจำนวนครั้งและมี backoff) **ไม่เรียก Test/Build ซ้ำ** โหมด Ask, การเปลี่ยนสิทธิ์, การปิด Plugin หรือการรีสตาร์ต Core จะหยุดการติดตามโดยไม่อนุมานว่างานผ่าน
- **ค้น Knowledge ได้ละเอียดขึ้น:** Workspace → Knowledge เลือกประวัติหรือล่าสุดที่ *เคยบันทึก* กรอง Git status, Git commit, Test, Build และค้นจากรหัส Repository; API รองรับการจำกัดจำนวนและ Cursor ที่เข้ารหัส แยก Group โดยไม่เปิดเผยข้อมูลระหว่างกลุ่ม
- **ความถูกต้องและความเป็นส่วนตัว:** เก็บหลักฐานสถานะพร้อมเวลาและ Receipt แต่ไม่บันทึกพาธโปรเจกต์ คำสั่ง stdout/stderr หรือรหัสลับลง Knowledge และไม่ส่งข้อมูลไป EpiWeave ที่ใช้ร่วมกันโดยอัตโนมัติ

## ข้อจำกัดที่ควรทราบ

- Exit Code 0 ยืนยันเพียงว่ากระบวนการสิ้นสุดด้วยรหัส 0 ไม่ยืนยันจำนวน Test ที่ผ่าน ความถูกต้องของสิ่งที่ Build หรือความสำเร็จของทั้งโครงการ
- รายการ "ล่าสุดที่บันทึก" หมายถึงหลักฐานล่าสุดในฐาน ไม่ใช่ผลตรวจสถานะปัจจุบันที่เรียกสด
- เมื่อ Group ใช้ `Ask` จะไม่มีการอ่านผลอัตโนมัติ และหากการติดตามถูกยกเลิกหรือ Core ปิดก่อนบันทึกผล กระบวนการอาจยังคงแสดง `started`
- OngoingUnderstanding, Profile Memory, Durable Task และการนำเข้า EpiWeave ยังคงมีขอบเขตและสิทธิ์แยกกัน

## ตรวจสอบการทำงาน

- Automated Node.js Regression: 161 รายการผ่านก่อนเตรียมแพ็กเกจ
- ทดสอบ Workspace Knowledge บน Chromium จริง รวมการกรองประวัติ/ล่าสุด
- ทดสอบ LocalComputer MCP จริงกับโปรเจกต์จำลอง: เรียก Test เพียงหนึ่งครั้ง ติดตามผลด้วย read-only Receipt จนได้ Exit Code 0
- ชุดตรวจสอบ Portable ที่ย้ายโฟลเดอร์จริงอยู่ใน `scripts/Test-Portable-Relocation.ps1`

คู่มือที่เกี่ยวข้อง: `docs/SESSIONGROUP_WORKSPACE_TH.md`, `docs/MEMORY_KNOWLEDGE_ARCHITECTURE_TH.md`

## การอัปเดตจากรุ่นก่อน

ใช้การอัปเดตโปรแกรมแบบรักษาโฟลเดอร์ `Data/` และ `Config/Local.cmd` เดิมไว้ ห้ามแทนที่โฟลเดอร์ Data ที่ใช้งานจริงด้วย Data จาก Release ที่ดาวน์โหลดมา ตรวจสอบ Backup ก่อนเปลี่ยนโปรแกรม
