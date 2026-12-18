# Nori v0.42.1 — Web research reliability and flexible reasoning

- WebAccess ใช้ SearXNG ที่มากับ Nori หรือ endpoint/engines ที่ตั้งใน Plugins → SearXNG ตามค่าเริ่มต้น โดยไม่ต้องตั้ง Brave Search API key; ยังรองรับ legacy environment override เฉพาะ WebAccess และการเลือก Wikipedia หรือ Brave API โดยตรง
- แยกสถานะ configuration, runtime และผลค้นจริง; แยกผลค้นว่าง, ผลเฉพาะ Wikipedia และผลเว็บทั่วไป รวม contributing engines และ unresponsive engines
- URL ต้นทางอ่านผ่าน WebAccess ได้โดยไม่ต้องมี Search API key; Chromium และ download ยังคงใช้สิทธิ์เดิม
- ปรับ WorkingMindset และ Core ให้ทดสอบข้อสรุปด้วยหลักฐาน พิจารณาวิธีอื่นเมื่อเหมาะสม ไม่สรุปข้อจำกัดทั้งหมดจากความล้มเหลวครั้งเดียว และเปิดพื้นที่ให้สำรวจสมมติฐานใหม่โดยไม่เพิ่มรอบ inference หรือโหลด catalog เพิ่มทุกข้อความ; แยกการหยอกล้อ/คุยเล่นออกจากการวิเคราะห์หรือทำงาน ให้ตอบเบาและเป็นธรรมชาติตามอารมณ์ผู้ใช้ได้
- ป้องกัน model ส่ง argument นอก schema เช่น SearXNG URL ภายในที่ควรควบคุมโดย operator เท่านั้น; คง SSRF, Workspace permission และ revision guard
- ข้อจำกัด: ผลค้นขึ้นกับบริการและ upstream engine ในขณะนั้น; ไม่รับประกันทุกเว็บ/ทุกคำค้น หรือผลพฤติกรรมทุกโมเดล; ไม่ได้เปลี่ยน Nori ที่กำลังรันหรือ Data เดิม

การทดสอบ: ดูผล qualification ของ release และ SHA256SUMS.txt ประกอบ
