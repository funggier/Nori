# Nori v0.47.23 — Unity Standard User Startup

Windows x64 Portable candidate · 1 มกราคม 2027

## สิ่งที่ปรับปรุง

- เครื่องมือ creative_unity_editor_open เปิดโปรเจกต์ Unity โดยระบุพาธ Unity.exe และ Project โดยตรง ผ่าน Windows desktop shell ที่ตรวจแล้วว่าไม่ได้ยกระดับสิทธิ์ ไม่ใช้ generic elevated shell และไม่เปิดโปรเจกต์ซ้ำหากพบกระบวนการเดิม
- creative_unity_editor_status ตรวจหน้าต่าง Administrator Privileges Detected, Scene Backup Detected และ Enter Safe Mode? ก่อน Editor Bridge พร้อมทำงาน แสดงข้อความ ปุ่ม และ observationId สำหรับการแก้ไขที่รู้จักเท่านั้น
- creative_unity_editor_recover_startup มีการตรวจ PID เวลาเกิด process หน้าต่าง ปุ่ม และ action ซ้ำก่อนเลือก Restart as Standard User, Keep Backups หรือ Enter Safe Mode เท่านั้น ไม่กด Ignore Warning, Delete, Ignore หรือ Quit และไม่ควบคุมเมาส์ทั่วไป
- การเปิดหรือส่งคำสั่งไปยังหน้าต่างเป็นการรับคำสั่ง ไม่เท่ากับ Unity พร้อม Build ต้องอ่านสถานะจริงต่อ หากผลไม่แน่ชัดไม่ส่งซ้ำโดยอัตโนมัติ
- แยก Windows helper เป็นไฟล์สคริปต์ภายในโปรแกรมเพื่อเลี่ยงข้อจำกัดความยาว command line ของ Windows

## หลักฐานการทดลองจริง

Unity 6000.6.7f1: เปิดผ่าน Nori ที่รันสิทธิ์สูงโดยตรวจว่า Unity มี TokenElevation=false; สั่ง Restart as Standard User จากหน้าต่างจริงและยืนยัน Editor ใหม่พร้อมใช้งาน; สั่ง Keep Backups จากหน้าต่างจริงพร้อมตรวจ SHA-256 ของไฟล์กู้คืนตรงต้นฉบับ; ทดสอบ Safe Mode ด้วยข้อผิดพลาด C# จริง แก้ไฟล์ทดสอบและเปิด Editor ใหม่สำเร็จ. การทดสอบทั้งหมดบนโปรเจกต์แยกที่ไม่ใช่งานจริง. Source suite 822 tests: 820 ผ่าน, 0 fail, 2 skipped; มี native Windows probe test.

## ข้อจำกัดและการย้าย Data

เครื่องมือเปิด Unity ต้องมี Unity ติดตั้งและ Windows Explorer desktop shell ที่ไม่ยกระดับสิทธิ์ ถ้าไม่พร้อม Nori รายงานสถานะโดยไม่เปิดแบบ Administrator แทน ไม่มีการเปลี่ยน Role Configuration หรือรูปแบบข้อมูลของ v0.47.22 หยุดรุ่นเดิมด้วย Stop-Nori.cmd ก่อนคัดลอก Data ทั้งโฟลเดอร์ไปยังรุ่นใหม่ เก็บรุ่นเดิมสำรองไว้.

สถานะ candidate ท้องถิ่น; ผล Portable และ CI/การเผยแพร่ต้องตรวจแยกก่อน Stable Release.