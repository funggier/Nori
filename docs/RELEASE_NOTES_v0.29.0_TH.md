# Nori v0.29.0 · ตั้งเพดานงาน Agent และดูความคิดของโมเดลในแชท

5 ธันวาคม 2026

## สิ่งที่เปลี่ยน

- **เพดานรอบ Agent** และ **เพดานเรียกเครื่องมือ** ตั้งแยกกันได้ใน **Workspace → ตั้งค่า Workspace** ค่าเริ่มต้นของทั้งสองช่องคือเว้นว่าง ซึ่งหมายถึงไม่จำกัด ตั้งเป็นจำนวนเต็มบวกได้ตามงาน เช่น 10,000 รอบ หรือ 20,000 ครั้ง
- ปุ่ม **Stop** หยุดงานจากแชทได้ เมื่อถึงเพดานที่กำหนด Nori จะแจ้งว่าพักเพราะอะไร การบันทึกความคืบหน้ายังทำตามหลักฐานที่มี
- เพิ่มส่วน **ความคิดของโมเดล** แบบพับได้ในแชท เมื่อเปิด Thinking เป็น **Auto** หรือ **On** และผู้ให้บริการส่งข้อความส่วนนี้มา แชทปกติแสดงตามสตรีม ส่วน Agent แสดงหลังจบแต่ละรอบ
- บันทึกความคิดแยกจากคำตอบเพื่อเปิดอ่านหลังรีโหลด สูงสุด 30,000 ตัวอักษรต่อข้อความ โหมด Thinking **Off** ซ่อนข้อความส่วนนี้สำหรับคำตอบใหม่

## ดาวน์โหลดและใช้งาน

แตก ZIP Windows Portable แล้วเปิด `Start-Nori.cmd` หากย้ายจากรุ่นก่อน ให้ปิด Nori ก่อน แล้วนำ `Data/` และ `Config/Local.cmd` เดิมไปยังโฟลเดอร์รุ่นใหม่

- `Nori-v0.29.0-Portable-Windows-x64.zip` รวม Node.js, Chromium, Chromium Headless Shell, SearXNG และ Plugin dependencies
- `Nori-v0.29.0-Documentation-TH.zip` รวมคู่มือภาษาไทยและตัวอย่าง Config
- `Nori-v0.29.0-ReleaseNotes-TH.md`
- `Nori-v0.29.0-SHA256.txt`

[คู่มือ Workspace](https://github.com/funggier/Nori/blob/v0.29.0/docs/SESSIONGROUP_WORKSPACE_TH.md) · [คู่มือ Agent และ Thinking](https://github.com/funggier/Nori/blob/v0.29.0/docs/AGENT_TOOL_CALLING_TH.md)
