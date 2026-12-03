# Nori v0.25.3 — Context Status และการเรียกคืนความรู้ระหว่าง Session

วันที่เผยแพร่: 4 ธันวาคม 2026

## สิ่งที่เพิ่มและปรับปรุง

### 1. สถานะ Context ของ Session บนหน้า Chat

- เพิ่มแถบ **Context** มุมขวาบนของหน้า Chat แสดงจำนวน Prompt Tokens ล่าสุดที่ Ollama รายงานจริง และขนาด Context ที่โหลดใช้งานจริงหรือค่าที่ Workspace กำหนดไว้
- แสดงสัดส่วนเปอร์เซ็นต์/แถบความคืบหน้า และกดเปิด Context Budget เดิมได้
- ใช้ข้อมูลจาก Ollama ที่ Automatic Rollover ใช้อยู่แล้ว (`lastUsage.promptTokens`, `/api/ps` หรือค่า Context ที่กำหนด) ไม่สร้างระบบนับ Tokens อีกชุดหนึ่ง
- ข้อมูลไม่พอให้แสดง Unknown ไม่เดาตัวเลข และเคลียร์สถานะเก่าเมื่อเปลี่ยน Session หรือ Model

### 2. AI ค้นหลักฐานงานย้อนหลังได้เอง

- เพิ่มเครื่องมือใน Core แบบอ่านอย่างเดียว `nori_read_workspace_knowledge` เพื่อค้นหลักฐาน Git Status/Commit และ Test/Build ที่บันทึกไว้ใน **SessionGroup ปัจจุบัน** โดยเลือกดูรายการล่าสุดหรือประวัติ และใช้ตัวกรองกับ Cursor ได้
- เพิ่ม `nori_read_work_checkpoints` สำหรับอ่านบันทึก Core Work Checkpoints ใน OngoingUnderstanding ที่เก่ากว่าชุดย่อซึ่งโหลดเข้า Prompt โดยอัตโนมัติ
- ไม่เพิ่มหน้าต่าง UI หรือขั้นตอนอนุมัติการอ่านภายใน และไม่เรียกเครื่องมือภายนอก/แก้ไฟล์/เริ่ม Task เพียงเพราะค้นข้อมูล
- หลักฐานที่อ่านเป็น **ประวัติที่บันทึกไว้** ไม่ใช่สถานะสดของ Git/Process หรือหลักฐานว่าผลลัพธ์โครงการได้รับการยืนยันจากภายนอก

### 3. OngoingUnderstanding และ EpiWeave เปิดใช้แบบ Allow All เป็นค่าเริ่มต้น

- ตามการอนุญาตของผู้ใช้ ทั้งสอง Plugin เป็น **Enabled + Allow All** ตั้งแต่สร้าง SessionGroup ใหม่ รวมถึง Group เดิมที่ไม่เคยกำหนดสิทธิ์เอง
- OngoingUnderstanding บันทึกข้อมูลความจำและ Work Checkpoints ของแต่ละ Group ได้โดยไม่ถามยืนยันทุกครั้ง
- EpiWeave ค้นและบันทึกองค์ความรู้ลง **คลังส่วนกลาง** ที่ SessionGroup อื่นซึ่งเปิด Plugin นี้เรียกดูได้ โดยไม่ถามยืนยันซ้ำต่อ Tool Call
- สำหรับการนำเข้าความรู้จากหน้า Workspace ที่ผู้ใช้เลือก Claims ไว้แล้ว เมื่อ EpiWeave เป็น Allow All จะไม่ต้องติ๊กยืนยันแชร์ส่วนกลางซ้ำ; เมื่อผู้ใช้ตั้ง Ask เอง ระบบจะยังขอความยินยอมในการนำเข้าตามเดิม
- การตั้ง Ask หรือ Disabled เองยังมีผลเหนือค่าเริ่มต้น ไม่เขียนทับการตั้งค่าเก่า ไม่เปลี่ยนสิทธิ์ของ LocalComputer, CreativeApps หรือ WebAccess
- **Allow All คือการอนุญาตให้บันทึก ไม่ใช่การคัดลอกความจำทั้งหมดไปยังคลังส่วนกลางอัตโนมัติ** AI/ผู้ใช้ยังต้องเลือกเนื้อหาที่มีแหล่งอ้างอิงและเหมาะสม ห้ามเผยแพร่ Credential หรือข้อมูลลับ

## การทดสอบ

- Node.js Regression ก่อนจัดทำ Release: **167/167 ผ่าน** บน Windows 10; ครอบคลุม Group Isolation, Ask/Disable override, การบันทึก/อ่าน Global Knowledge จริง, พฤติกรรม Session Rollover และ Knowledge ที่คงอยู่
- ทดลองโมเดล Ollama `qwen3.5:4b` จริง: โมเดลเลือกใช้ `nori_read_workspace_knowledge` เอง และตอบ SHA ของข้อมูล Git ที่เก่ากว่ารายการที่ใส่ใน Prompt ได้ถูกต้อง ด้วยโปรเจกต์/ข้อมูลจำลองแยกต่างหาก
- ตรวจ Source Syntax, Git Diff และการคงข้อมูล Data/Config ก่อนอัปเดต Runtime ในเครื่องแล้ว
- **ข้อจำกัด:** ผล Ollama ดังกล่าวเป็นการทดสอบตัวอย่าง ไม่ได้พิสูจน์ว่าโมเดลจะเรียกค้นเองทุกครั้ง; Automatic Rollover เมื่อ Context เต็มจริงตามธรรมชาติยังไม่ผ่านการทดสอบจนหมดบริบท

## การใช้งานและอัปเดต

ใช้ **Nori-Portable-Windows-x64.zip** สำหรับ Windows x64 โดยแตกไฟล์ทั้งโฟลเดอร์ไปยังตำแหน่งที่ต้องการและใช้ `Start-Nori.cmd` / `Stop-Nori.cmd` / `Status-Nori.cmd`. Portable รวม Node.js Runtime และ Browser Runtime ตามแพ็กเกจที่ตรวจจริง; **Ollama ติดตั้งและทำงานแยกจาก Nori**.

**สำรอง Data/ และ Config/ ก่อนแทนที่ไฟล์โปรแกรม** และรักษาโฟลเดอร์เหล่านี้ไว้เมื่ออัปเดต อย่าคัดลอก Data/ ที่ว่างใน ZIP ไปทับข้อมูลเดิม. คู่มือภาษาไทยอยู่ใน ZIP โปรแกรมและ `Nori-v0.25.3-Documentation-TH.zip` แยกต่างหาก

Nori Core ใช้ Apache-2.0; Original MIT/Third-party Licenses ภายใน Plugin และ Node.js ยังคงเป็นของเจ้าของต้นฉบับ. ไม่รวมข้อมูลผู้ใช้หรือ Credential ใน Release.
