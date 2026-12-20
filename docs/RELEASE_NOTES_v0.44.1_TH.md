# Nori v0.44.1 — Headless Portable Runtime and Complete Shutdown

วันที่ 20 ธันวาคม 2026

## ภาพรวม

v0.44.1 เป็น Patch Release ต่อจาก v0.44.0 โดยคง Safe Suspension, Tool Discovery Recovery และ Browser Lifecycle พร้อมแก้การทดสอบหลังย้าย Portable และทำให้การปิด Nori ปิดทรัพยากรที่ Nori เป็นเจ้าของก่อนคืนโฟลเดอร์ให้ระบบปฏิบัติการ

## Portable Browser แบบ Headless

- Portable ZIP รวมเฉพาะ Chromium Headless Shell ที่ Playwright ใช้กับ WebAccess แบบ Headless เป็นค่าเริ่มต้น
- ไม่รวม Full Chrome for Testing Binary ใน Release ZIP เนื่องจากไม่สามารถยืนยันเงื่อนไขการเผยแพร่ Binary ดังกล่าวได้
- เก็บ `LICENSE.headless_shell` และประกาศสิทธิ์ของ FFmpeg ที่มากับ Browser payload ไว้ในชุด Portable
- WebAccess Headless Automation ยังคงทำงานได้โดยไม่ต้องติดตั้ง Chrome เพิ่ม
- Browser แบบมีหน้าต่างผ่าน LocalComputer ต้องใช้ Chrome ที่ติดตั้งแยก หรือกำหนด Executable Path เอง

## Shutdown และการย้าย/ลบ Portable

- เพิ่ม Local Shutdown Endpoint ที่รับคำสั่งเฉพาะ Local Client และต้องมี Shutdown Token แบบสุ่มที่สร้างตอน Start
- Stop-Nori ขอ Graceful Shutdown ก่อน เพื่อปิด HTTP Server, Browser Contexts, Plugin Brokers, SearXNG Settings, Knowledge, Memory และ Runtime resources
- รอให้ Core และ Process ที่ Nori เป็นเจ้าของหยุดจริงก่อนลบ Lifecycle State
- หาก Graceful Shutdown ไม่สำเร็จ ใช้ Process Tree Fallback โดยตรวจ PID ร่วมกับ Creation Time เพื่อไม่หยุด Process อื่นที่ใช้ PID ซ้ำ
- ตรวจสอบ Process ลูกที่เหลือหลัง Core ปิด และหยุดเฉพาะ Process ที่อยู่ใน Process Tree ซึ่งบันทึกไว้
- ตรวจ PID/Creation Time ซ้ำ และตรวจ Listener ของ Port ที่บันทึกไว้อีกครั้งก่อนลบ Lifecycle State; หาก Port ถูก Process อื่นยึด จะเตือนโดยไม่ปิด Process นั้น
- ไม่หยุด Ollama, Browser Profile ภายนอก หรือ Process ที่ไม่ได้เป็นของ Nori
- เพิ่ม Portable Stop → Verify Process/Port Exit → Move Folder → Delete Folder Acceptance

## Portable Relocation Test

- แก้ Test Harness ให้เปลี่ยน Working Directory ไปยัง Portable Root ก่อนรัน Safe Suspension / Tool Discovery tests ซึ่งอาศัย Relative Plugin Paths
- รันทดสอบกับโฟลเดอร์ที่ย้ายไปยัง Path ที่มีช่องว่าง
- ตรวจสอบ Headless Shell Offline Launch และยืนยันว่า Release ZIP ไม่มี Full Chrome for Testing Folder

## การตรวจสอบ

- Source Test หลังแก้ Fixture Path: 470 passed, 0 failed, 2 skipped; รวม 472 Tests จาก 101 ไฟล์ (122.50 วินาที)
- Focused Safe Suspension / Tool Discovery / Browser regression ใน Portable: 52/52 ผ่าน
- Real Browser Safe Suspension E2E ใน Portable: 1/1 ผ่าน
- Full Portable Relocation Acceptance: Exit Code 0; ทดสอบ Import, Task Continuation, Knowledge, Real LocalComputer MCP, Browser Safe Suspension, LAN Authentication และ UI หลังย้ายไป Path ที่มีช่องว่าง
- Stop/Move/Delete Acceptance: เรียกผ่าน Entry Points จริง `Start-Nori.cmd` และ `Stop-Nori.cmd`; ทดสอบทั้ง `forced_fallback` และ authenticated `graceful` บน Portable ที่ย้ายตำแหน่งแล้ว ตรวจ Core PID, Process Creation Time, Listener Port, ลบ Lifecycle State, ย้ายโฟลเดอร์ไป Path ที่มีช่องว่าง และลบโฟลเดอร์จริงสำเร็จ (`PORTABLE_PROCESS_TREE_FALLBACK_PASS`, `PORTABLE_STOP_MOVE_DELETE_PASS`)
- Exact-Commit CI และ GitHub Release ยังไม่ดำเนินการ

## ความเข้ากันได้และข้อควรทราบ

- v0.44.0 Tag และ Release History เดิมคงเดิม ไม่มีการย้ายหรือเขียนทับ Tag
- Data และ Credentials ของผู้ใช้ไม่รวมอยู่ใน Release ZIP
- Windows Firewall Policy ไม่ถูกเปลี่ยนแปลงโดย Release
- Stop-Nori ไม่ปิด Ollama หรือโปรแกรมภายนอกที่ผู้ใช้อาจกำลังใช้งาน
