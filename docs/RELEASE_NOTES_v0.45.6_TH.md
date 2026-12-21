# Nori v0.45.6 — ChatGPT-MCP Tunnel lifecycle reliability

## สรุป

แก้ไขการเชื่อมต่อ ChatGPT-MCP Tunnel ที่อาจไม่เริ่มทำงานอัตโนมัติในช่วงเริ่ม Nori และลดขั้นตอนที่ผู้ใช้ต้องสั่ง Connect เองหลังบันทึกการตั้งค่า

## สิ่งที่เปลี่ยนแปลง

- เมื่อบันทึก Tunnel ID, Organization ID และ Runtime API Key ครบจาก Nori Settings ระบบจะเริ่ม Tunnel ให้อัตโนมัติหลัง MCP loopback listener พร้อม
- ย้ายการเชื่อมต่ออัตโนมัติช่วง Startup ไปทำหลัง Web Server เริ่มรับการเชื่อมต่อ แทนการเริ่มระหว่างสร้าง App ซึ่งอาจเกิดก่อน Launcher เขียน Process Identity
- เพิ่มการ retry แบบจำกัดเวลาเฉพาะข้อผิดพลาดชั่วคราวที่เกิดจาก Nori Process Identity หรือ MCP endpoint ยังไม่พร้อม
- รวมการ Start ผ่าน Settings และ Startup ไว้ใน lifecycle path เดียว พร้อมป้องกันคำขอ Start ซ้อนกัน
- ระหว่าง Shutdown จะหยุดการเริ่ม Tunnel ใหม่ รอการเชื่อมต่อที่กำลังดำเนินการ แล้วจึงหยุดเฉพาะ Tunnel ที่ Nori เป็นเจ้าของ
- UI แสดงผลเมื่อบันทึกการตั้งค่าสำเร็จแต่เชื่อมต่อไม่สำเร็จ แยกจากสถานะ Connected

## Verification

- เพิ่ม HTTP test ยืนยัน Save แล้วเชื่อมต่อ Tunnel อัตโนมัติ และไม่ส่ง API Key กลับ Browser
- เพิ่ม Startup test จำลองช่วงที่ Launcher ยังไม่เผยแพร่ Process Identity และตรวจสอบการ retry จนเชื่อมต่อสำเร็จ
- ผ่านชุดทดสอบ ChatGPT-MCP Tunnel เฉพาะส่วนและ Node.js syntax checks
- การเชื่อมต่อกับ OpenAI control plane จริงต้องตรวจยืนยันบนเครื่องที่มี Credential จริงหลังติดตั้ง Release