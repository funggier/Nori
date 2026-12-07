# Nori v0.32.1

8 ธันวาคม 2026

- ค่าเริ่มต้นของ Nori ไม่มีเพดานจำนวนรอบ Agent และจำนวน Tool calls โมเดลส่งคำขอหลาย Tool ในรอบเดียวได้ โดย Nori ประมวลผลตามลำดับ
- Task ที่มีประวัติ Tool ครบ 500 รายการทำต่อได้ และเครื่องมือบันทึกความจำรองรับมากกว่า 2 ครั้งในข้อความเดียว
- เพดานที่ตั้งเองใน Workspace ยังมีผลตามเดิม

รุ่นนี้ใช้ Runtime และ Dependencies จาก v0.32.0 รวมถึง SearXNG ที่กำหนดพอร์ตได้ด้วย `NORI_SEARXNG_PORT` ใน `Config/Local.cmd`

[คู่มือ SessionGroup และเพดานที่ตั้งเองได้](https://github.com/funggier/Nori/blob/v0.32.1/docs/SESSIONGROUP_WORKSPACE_TH.md)
