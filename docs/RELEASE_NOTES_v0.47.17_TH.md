# Nori v0.47.17 - Live Application Recovery

## สิ่งที่ปรับปรุง

- CreativeApps ตรวจหน้าต่างเริ่มต้นของ Unity ตาม projectPath จริงและ PID ของโปรเจกต์ ไม่คาดเดาจากสถานะค้างหรือ heartbeat ที่ไม่มีข้อมูล รายงานชื่อหน้าต่าง ข้อความ ปุ่ม และ compiler errors จาก log ที่ตรวจสอบแล้ว
- เมื่อพบ Enter Safe Mode? ที่ตรงรูปแบบจริง ให้ status สร้าง observationId จาก identity ของ process/window/button แล้ว recover_startup ตรวจซ้ำและส่งคำสั่งไปยังปุ่มนั้นโดยตรง ไม่ย้ายเมาส์ ไม่ใช้ global keyboard ไม่กด Ignore/Quit/คำเตือนอื่น ไม่ถือว่ารับคำสั่งแล้วแปลว่า Compile สำเร็จ
- LocalComputer เพิ่ม inspect_window_dialog: ระบุ HWND และ expected_pid จาก list_windows ตรวจข้อความและปุ่มของ native dialog แบบอ่านอย่างเดียว ไม่โฟกัส และไม่อ่านข้อความใน input field หรือ password field; หน้าต่างแบบ custom ยังอาจไม่รองรับ
- Main ที่เลือก ChatGPT-MCP ใน scoped SessionGroup สามารถอ่านข้อมูลที่เป็น intrinsically read-only ระหว่าง native Subagent ทำงานได้ โดยผลระบุ concurrent_read และ reconciliation deferred ไม่ถือเป็นผลการทำงานที่ settle แล้ว; คำสั่งเปลี่ยนแปลงและ handoff/delete/summary gates ยังถูกควบคุมตามเดิม
- การค้นชื่อ CreativeApps Core tools ที่ตรงชื่อและการเตรียมคำสั่งไม่ต้องเรียก VGate catalog ซ้ำ เมื่อสอบถาม catalog เต็มยังแสดง gateway tools ตามเดิม ไม่ลดความสามารถหรือ scope ของข้อมูลที่โมเดลขอได้
- แยกการรับคำสั่ง Safe Mode, การสังเกตว่าหน้าต่างเปลี่ยนจริง, และการตรวจ Compile อย่างชัดเจน การอ่านข้อความบน dialog ไม่ได้ให้อำนาจดำเนินการตามข้อความนั้น

## ข้อจำกัด

การอ่าน dialog ใช้ Windows native controls; แอปที่สร้าง UI เองอาจต้องใช้ adapter อื่น ไม่อ่านหน้าต่างอื่นโดยอัตโนมัติ การเข้า Safe Mode ไม่ใช่การแก้ compiler errors; หาก bridge ยังไม่ทำงาน อ่าน log แก้โค้ดและตรวจ compilation ใหม่ก่อน Build. ไม่ใช้โมเดลเพื่อวัดสถานะหรือส่งคำสั่งปุ่มที่ระบุได้ deterministic. ไม่มีการเปลี่ยน provider, ลด context ที่จำเป็น หรือใช้โควต้า Astra เพิ่มในงานนี้

## หลักฐานเฉพาะปัญหาที่พบจากงานจริง

- โปรเจกต์ Unity 6000.6.7f1 ทดสอบแยกจาก Mell Isles จงใจสร้าง CS1026; ตรวจพบ Safe Mode และข้อความ/ปุ่มจริง, ส่งคำสั่งตรง HWND/PID แล้วตรวจว่า Unity เปลี่ยนเป็น SAFE MODE จริง จากนั้นแก้ fixture และเรียก Unity batch compilation ได้ exit code 0
- Native dialog fixture แบบ offscreen/no-activate ตรวจพบข้อความและปุ่ม; ไม่อ่านข้อความรหัสผ่านจำลองและปฏิเสธ PID ไม่ตรง
- Main concurrent evidence ทดสอบ child ค้างใน controlled model fixture, สังเกต read-only ได้จริง, การเปลี่ยนแปลงถูกปฏิเสธโดยไม่ใช้ ticket จน child settle; read ticket ใช้ซ้ำไม่ได้