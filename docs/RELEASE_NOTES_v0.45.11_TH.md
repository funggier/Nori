# Nori v0.45.11 — Group Archive และ Session Attachment Continuity

## สรุป

Release นี้ทำให้ไฟล์และสถานะการทำงานที่ผู้ใช้มองเห็นไม่สูญหายเมื่อ Refresh หน้าเว็บหรือเมื่อลบ Session โดยกำหนดอายุข้อมูลตามเจ้าของจริง: ข้อมูลที่บันทึกแล้วเป็นของ SessionGroup ส่วนไฟล์ที่ยังไม่ส่งเป็นของ Session

## การเปลี่ยนแปลงหลัก

### Group-owned Archive

- เมื่อลบ Session ถาวร ไฟล์แนบที่ถูกบันทึกและอ้างอิงจากข้อความใน Chat จะถูกย้ายไป Group Archive/Attachments เพื่อให้ข้อความเดิมยังเปิดพรีวิวและดาวน์โหลดไฟล์ได้
- Generated Output ของ Session จะถูกเก็บไว้ใน Group Archive/Output และยังแสดงรายการ/ดาวน์โหลดได้หลัง Session ถูกลบ
- ไฟล์ที่ยังค้างอยู่ใน Composer และยังไม่ได้ส่งจะถูกลบเมื่อ Session เจ้าของถูกลบ
- เมื่อลบ SessionGroup ถาวร จะลบทุกอย่างที่ Group เป็นเจ้าของ รวมทั้ง Sessions, staged Composer attachments, saved-message attachments, archived attachments และ generated Output
- Archive แยก Attachments กับ Output และโหลดข้อมูลเมื่อเปิดแผงที่เกี่ยวข้อง ไม่เพิ่มระบบ Task หรือ Approval ใหม่

### Persistent Session UI State

- Core เป็นเจ้าของ staged attachment bytes และ Activity milestones ที่ต้องกู้คืนได้
- Composer drafts และการเลือก Group/Session ยังคงเป็น state รายแท็บ และการกู้คืนไม่ส่งข้อความหรือไฟล์ซ้ำโดยอัตโนมัติ
- Session และ Group switching แยกข้อมูล Archive/Output ตามขอบเขต Group และล้างแผงเดิมเมื่อเปลี่ยน Group

### Windows File and Download Hardening

- ตรวจสอบ Group/Archive และ Archive subdirectory ทุกระดับก่อนอ่านหรือย้ายไฟล์ ปฏิเสธ symlink/junction ที่พาออกนอกพื้นที่
- Output download ตรวจ identity ของไฟล์ด้วย BigInt dev/inode ก่อนและหลังเปิด File Handle และตรวจ Path/realpath ซ้ำก่อนส่ง response
- Stream ข้อมูลจาก File Handle ที่ผ่านการตรวจสอบแล้ว ไม่เปิด Path ซ้ำหลัง validation
- Regression ครอบคลุมการแทนที่ Path ก่อนเปิด Handle และหลังเปิด Handle บน Windows; การแทนที่ชื่อ Path หลังเปิด Handle ต้องไม่เปลี่ยน bytes ที่ response ส่งกลับ

## Verification

- Source full suite: **549 tests, 547 passed, 0 failed, 2 skipped**.
- Focused attachment suite: **6 passed, 0 failed, 0 skipped**.
- Group Archive browser smoke: **10/10 checks passed**, รวมการคงไฟล์หลังลบ Session, preview/download, Group Output download, Group switch และ Group isolation.
- Windows process-tree shutdown smoke: **PASS**; process tree ที่เป็นของ Nori ถูกปิดครบและ unrelated Node process ยังคงทำงาน.
- Windows instance lifecycle missing-state smoke: **PASS** ใน isolated temporary installation; กู้ state จาก process identity, ตรวจ duplicate count, Stop ได้ และไม่กระทบ installation อื่น.
- Node syntax checks และ Git whitespace/diff checks: **PASS**.
- Portable package extraction/start/stop/relocation acceptance: ผลจะบันทึกหลังสร้างและตรวจ ZIP ของ Release นี้.

## ขอบเขตและข้อจำกัด

- การป้องกัน Download ครอบคลุม pathname replacement, symlink และ junction redirection ตาม regression ที่ระบุ
- ไม่อ้างว่าป้องกัน hostile same-user process ที่มีสิทธิ์เขียนไฟล์เดียวกันและแก้ bytes ผ่าน Writable Handle ระหว่าง streaming; Node FileHandle แบบ read-only ไม่ใช่ immutable snapshot
- Group Output รองรับ listing และ download; Output preview ยังไม่อยู่ใน Release นี้
- Release นี้ไม่เปลี่ยน SessionGroup data schema/ownership semantics ที่ผู้ใช้ยืนยันไว้ และไม่ Deploy ทับ Runtime ที่กำลังใช้งานโดยอัตโนมัติ

## Release Assets

- `Nori-v0.45.11-Portable-Windows-x64.zip` — Windows x64 Portable package.
- `Nori-v0.45.11-document.zip` — README, license notices and documentation from the release source tree.
- `Nori-v0.45.11-SHA256.txt` — SHA-256 checksums for both archives.

## Preservation

- Previous release/tag `v0.45.10` remains immutable.
- No prior release assets or tags are overwritten.
