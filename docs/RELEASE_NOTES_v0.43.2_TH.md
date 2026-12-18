# Nori v0.43.2 — Ollama timeout continuity

แก้ปัญหา [Ollama error: The operation was aborted due to timeout] เมื่อการประมวลผล Understanding ของงานปัจจุบันเกิน 120 วินาที แม้การตั้งค่าเวลารอ Ollama สูงกว่า

- ยกเลิก deadline 120 วินาทีที่ซ้อนอยู่ใน Understanding Analysis, การวิเคราะห์ใหม่เมื่อผู้ใช้ส่งข้อความเสริม และการสังเคราะห์ Understanding ของ Chat ที่ใช้ Ollama
- ให้ Ollama transport ใช้ `NORI_OLLAMA_LOAD_TIMEOUT_MS` ตามการตั้งค่าเดิม (ค่าเริ่มต้น 240,000 ms) สำหรับช่วงรอข้อมูลก่อนตอบหรือระหว่างการสตรีม โดยไม่เพิ่ม Context หรือเปลี่ยนโมเดลเอง
- ปุ่ม Stop และการยกเลิกคำขอเก่าจาก live steering ยังทำงานตามเดิม ไม่เพิ่มการเรียกโมเดล ไม่เปลี่ยนเงื่อนไข checkpoint หรือการไม่ replay ผล Tool
- ไม่เปลี่ยน deadline ของ hosted providers, งาน background memory และ legacy rollover ที่มีขอบเขตเวลาแยก

ทดสอบจากกรณีจริงบน Windows PC-II ที่บันทึก Error หลัง 120.132 วินาที พร้อมโมเดล qwen3.5:9b และ Context 214,016 ที่ Ollama รายงานตรงกัน; regression ใช้ mock HTTP และเร่งตัวจับเวลาที่เคยจำกัด เพื่อพิสูจน์ว่าการวิเคราะห์ สังเคราะห์ ข้อความเสริม และการเปิดรอบใหม่ไม่ถูกตัดก่อนกำหนด รวมทดสอบ Stop ระหว่างการวิเคราะห์และสังเคราะห์

หากโมเดลยังไม่ส่งข้อมูลเป็นเวลานานจริง idle timeout ยังสามารถยุติคำขอได้อย่างถูกต้อง สำหรับ CPU และ Context ใหญ่ ให้พิจารณาเพิ่มเวลารอใน Config/Local.cmd ตามทรัพยากรและงานจริง เช่น `set "NORI_OLLAMA_LOAD_TIMEOUT_MS=3600000"` (60 นาที) โดยเริ่มโปรแกรมใหม่ ไม่รับประกันว่าการสร้างคำตอบทุกงานจะเสร็จภายในเวลาที่กำหนด
