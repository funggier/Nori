# Nori v0.47.3 — NoriComputer (Live Group Browser)

## สิ่งใหม่
- เปิดเมนู `···` ของ SessionGroup → NoriComputer เพื่อดูภาพ Browser จริงใน Inspector ข้าง Chat หรือขยายเต็มพื้นที่ ใช้ Playwright Chromium tab/profile เดิมของ WebAccess ใน Group ไม่สร้าง browser สำหรับผู้ใช้แยกจาก Agent
- เปิด WebAccess ของ Group ใน Plugins & Permissions ก่อนใช้งาน กด Take control เพื่อรับช่วง Browser และ Return control เพื่อให้ Agent ทำต่อบนหน้าเดิม; ผู้ใช้เปิด/นำทาง public HTTP(S), click, scroll, keyboard, พิมพ์/วางข้อความได้ ผู้ส่งคำสั่ง Browser ระหว่าง human takeover มีได้เฉพาะ lease ที่ถูกต้อง
- Agent ที่ออกคำสั่งไว้ก่อน takeover ไม่ replay หลัง return: Core ตรวจ epoch และสิทธิ์ก่อน dispatch ป้องกัน effect ที่ไม่ได้เกิดจริงถูกบันทึกเป็น uncertain. Native Agent และ ChatGPT-MCP ผ่าน broker เดียวกัน
- คำสั่ง pointer ผูก revision ของภาพที่เห็น ปฏิเสธภาพเก่าหลังมี mutation อื่น; ไม่เก็บ frame, lease หรือข้อความพิมพ์ใน audit/model context ขณะผู้ใช้ควบคุม
- ปิด Inspector จะหยุดดึงภาพเท่านั้น ไม่หยุด Browser, Chat หรือ Core; กลับมาเปิดต่อได้ด้วย lease ที่มีผล. Close browser ของผู้ใช้, Group deletion และ Stop-Nori ยังคงเป็น lifecycle ของ Core.
- Group แยก profile; ไม่ลดการป้องกัน private/local network, DNS/egress, popup/download เดิม. LAN HTTP ที่ตั้งค่าอยู่ไม่ encrypted ต้องใช้ trusted LAN และหลีกเลี่ยงพิมพ์รหัสผ่านผ่าน LAN HTTP.

## การใช้งาน
1. เปิด WebAccess ของ Group ที่ต้องการ
2. ให้ Nori เปิด public website ผ่าน WebAccess หรือกด Take control แล้วกรอก URL
3. ขณะ Agent เป็นเจ้าของ Inspector จะแสดงภาพให้ดู แต่ไม่ส่ง pointer/keyboard; กด Take control และรอการทำงานเดิมจบก่อนเริ่มควบคุม
4. กด Return control เมื่อพร้อมให้ Nori ทำต่อบน tab เดิม ปิด Inspector ไม่เปลี่ยนเจ้าของ
5. ก่อนย้าย/ลบ installation ต้องใช้ Stop-Nori.cmd และรอสถานะ STOPPED successfully

## ขอบเขต
- Windows x64 portable; ใช้ browser runtime เดิม ไม่ใช่ desktop streaming, VM, RemoteComputer หรือ public CDP.
- รุ่นนี้ไม่ขยายสิทธิ์เข้าถึง private LAN/localhost ใน browser ไม่รองรับ popup หลาย tab
- ชุดตรวจรับ: Core lease/epoch, HTTP/MCP effects, SSRF regression, actual Chromium UI same tab, screenshots + pointer, Group isolation/mobile, portable Stop ที่มี browser human takeover และ process ลูก/หลาน, exact archive/CI.
