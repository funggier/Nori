# Nori v0.45.7 — Complete Portable Shutdown and Relocation

## สรุป

ปรับปรุงการปิด Nori Portable ให้ครบทั้ง Core, Process Tree และ ChatGPT-MCP Tunnel เพื่อให้สามารถ ZIP, ย้ายโฟลเดอร์ และเปิดใช้งานจากตำแหน่งใหม่ได้อย่างมั่นใจ

## สิ่งที่เปลี่ยนแปลง

- `Stop-Nori.cmd` ปิด Nori Core และ Process Tree ก่อน จากนั้นหยุด ChatGPT-MCP Tunnel ที่ตรงกับ Executable และ Profile ของ Installation นี้
- กรณี Nori Core ปิดไปก่อนแล้ว Stop จะยังค้นหาและปิด Tunnel ที่เหลืออยู่ รวมถึง PowerShell startup launcher ที่อาจยังทำงานและเริ่ม Tunnel ซ้ำ
- รองรับ Tunnel client หลาย Process ที่ใช้ Executable/Profile ของ Installation เดียวกัน และหยุด Process Tree ของแต่ละตัว
- Harden Tunnel ID collision detection against transient null or malformed `ExecutablePath` metadata, preventing the reported `ArgumentException` from breaking Settings save/connect.
- ใช้ PID และ Creation Time ตรวจสอบ Process identity ก่อนหยุด เพื่อไม่กระทบ Process ของ Installation อื่น
- ล้าง Nori Core state, MCP loopback state, Tunnel PID/State/Health markers และ Instance Lock เฉพาะเมื่อยืนยันได้ว่าเป็นข้อมูลค้างของ Installation นี้
- ปรับ Process Tree fallback ให้เรียก Windows taskkill ผ่าน Process API แทนการส่ง native stderr เข้า PowerShell error stream
- หลัง ZIP แล้ว Extract บนเครื่องและ Windows account เดิม ระบบตรวจและ re-harden ACL ของ DPAPI Credential ก่อนถอดรหัส
- เพิ่ม Portable lifecycle acceptance ที่ตรวจ Start → Stop → ZIP extraction → ย้ายโฟลเดอร์ไป Path ที่มีช่องว่าง → Start → Stop พร้อมตรวจ Process, Port และ Runtime markers

## ขอบเขตการย้ายเครื่อง

DPAPI Credential ยังคงใช้ Windows DPAPI CurrentUser จึงสามารถกู้คืน ACL หลัง ZIP/Extract ภายใต้ Windows account เดิมได้ แต่ไม่สามารถรับประกันการถอดรหัสบน Windows account หรือเครื่องอื่นได้ หากย้ายไปเครื่อง/บัญชีใหม่ ต้องตั้งค่า Runtime API Key ใหม่ผ่าน Settings

## Verification

- Node.js test suite: 502 tests, 500 passed, 0 failed, 2 skipped.
- PowerShell parser และ Module import: ผ่านทุกไฟล์ที่แก้ไข
- Tunnel process-tree fixture: duplicate roots 2 Process ถูกหยุด, startup launcher ถูกหยุด และ unrelated process ยังคงทำงาน
- DPAPI ZIP/Extract: ถอดรหัส Credential ได้ภายใต้ Windows CurrentUser เดิม และ ACL ถูก re-harden
- Windows process-tree smoke: root, child และ grandchild ถูกหยุด โดย unrelated Node process ยังคงทำงาน
- Windows instance lifecycle smoke: กู้คืนจาก missing state, ป้องกัน duplicate instance, หยุด Process และลบ lock ได้ โดยไม่กระทบ Installation อื่น
- Live installed Start/Stop: Nori Core และ Tunnel เริ่มได้; healthz/readyz เป็น HTTP 200 และ MCP loopback endpoint ผ่าน; Stop-Nori.cmd จบด้วย Exit Code 0 และตรวจไม่พบ Nori-owned Process, Listener หรือ Runtime marker ค้าง (หยุด Core process 5 ตัว)
- Live Tunnel control-plane poll: การตรวจระยะสั้นไม่พบ successful poll แม้ metadata fetch และ local readiness ผ่าน จึงไม่ถือว่า control-plane polling ผ่านการรับรองใน Release นี้
- Portable ZIP acceptance: Build จะ Extract ZIP จริง, Start, Stop, ย้ายโฟลเดอร์ไป Path ที่มีช่องว่าง แล้ว Start/Stop ซ้ำก่อนยืนยัน Build สำเร็จ
- GitHub CI: รอผล exact-commit

## การปิดโปรแกรม

ใช้ `Stop-Nori.cmd` ที่โฟลเดอร์หลัก และรอข้อความ `STOPPED successfully` ก่อน ZIP หรือย้ายโฟลเดอร์ หาก Stop รายงานข้อผิดพลาดหรือพบ Process/Listener ค้าง อย่าเพิ่งย้ายโฟลเดอร์
