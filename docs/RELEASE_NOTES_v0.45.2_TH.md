# Nori v0.45.2 — Single Instance and Reliable Lifecycle

วันที่: 21 ธันวาคม 2026

## ภาพรวม

ทำให้ Nori Core มีขอบเขตการทำงานแบบหนึ่ง Instance ต่อหนึ่ง Installation Folder อย่างชัดเจน พร้อมแก้กรณี Stop ไม่พบ Process เพราะไฟล์ `Data/Runtime/nori-process.json` หายไป การป้องกันการเปิดซ้ำทำงานในระดับ Node Core ด้วย Atomic Lock และมีการตรวจจับ Instance เดิมจาก Executable/Command Line/Installation Identity ใน Windows Lifecycle scripts

## สิ่งที่เปลี่ยนแปลง

- **Single Instance per Installation:** เพิ่ม Atomic Instance Lock ที่ `Data/Runtime/nori-instance.lock` ภายใต้ Installation Root จึงไม่ขึ้นกับ `NORI_DATA_DIR` และไม่ใช้พอร์ตเป็นตัวระบุ Instance
- **Concurrent Start Protection:** Node Core ต้องได้สิทธิ์สร้าง Lock แบบ exclusive ก่อนสร้าง Server; การเริ่มพร้อมกันจาก Installation เดียวกันจึงไม่สามารถครอบครอง Lock เดียวกันได้
- **Serialized Stale-Lock Recovery:** ใช้ Recovery Lock แยกเพื่อป้องกันผู้เริ่มหลายรายลบ Lock เก่าพร้อมกันจนเผลอลบ Lock ใหม่ของ Instance ที่เพิ่งเริ่ม
- **Fail-Closed Lock Validation:** Lock ที่อ่านไม่ได้หรือ metadata ไม่ครบจะไม่ถูกลบอัตโนมัติ เพราะไม่สามารถยืนยันได้ว่าไม่มี Instance ทำงานอยู่
- **Missing-State Recovery:** Start/Status/Stop ค้นหา Process จาก Executable Path, Command Line และ Server Entry Path ของ Installation นั้น เมื่อ State File หายสามารถกู้ข้อมูล PID/เวลาเริ่มต้น/URL จาก Instance Lock ที่ตรวจสอบได้
- **Duplicate Start Reconciliation:** หาก Start สองรายการแข่งขันกัน รายการที่ไม่ได้เป็นเจ้าของ Instance จะตรวจพบ Core ที่ชนะการสร้าง Lock และรายงาน Instance เดิมแทนการเปิดซ้ำ
- **Verified Stop:** Stop ตรวจ Process Creation Identity, Process Tree และ Listener หลังหยุด ก่อนลบ State และ Instance Lock; จะไม่ปิด Process จาก Installation อื่นหรือ Process ที่เพียงใช้พอร์ตเดียวกัน
- **Portable Compatibility:** คงการกำหนด Data Directory แยกได้ โดย Instance Lock ยังคงผูกกับ Installation Folder

## การตรวจสอบ

- Instance-lock regression tests: **5 tests passed, 0 failed**
- ทดสอบ exclusive ownership ต่อ Installation Root
- ทดสอบว่า Installation Root คนละแห่งมี Lock แยกกัน
- ทดสอบการกู้ Stale Lock ภายใต้ Recovery Lock
- ทดสอบว่า Malformed Lock ถูกปฏิเสธแบบ Fail-Closed
- ทดสอบ Node launcher สอง Process ที่เริ่มพร้อมกัน: มีเพียงหนึ่ง Process ที่ได้ Lock
- Full regression suite: **500 tests, 498 passed, 0 failed, 2 skipped**; `npm test` exit code 0
- Windows process-tree smoke: ปิด Root/Child/Grandchild ได้ และยืนยันว่า unrelated Node process ยังทำงานอยู่
- Windows missing-state lifecycle smoke: Start กู้ PID เดิมจาก Instance Lock ได้หลังลบ State File; Stop ปิด Process และลบ Lock/State ได้
- Cross-installation isolation smoke: Stop ของ Installation หนึ่งไม่ปิด Process หรือ Lock ของอีก Installation
- PowerShell Lifecycle scripts: Parser ผ่าน
- `git diff --check`: ผ่าน

- Portable build: `Build-Portable.ps1` สำเร็จ Exit Code 0; bundled Chromium launch smoke, Safe Suspension/Tool Discovery/Browser lifecycle tests (58/58), ChatGPT-MCP Tunnel DPAPI/credential/profile acceptance และ Browser E2E (1/1) ผ่าน
- Packaged instance-lock tests: **5/5 ผ่าน** ด้วย Node.js ที่ bundle ใน Portable Runtime
- Packaged Windows lifecycle smokes: Missing-State Recovery, Cross-Installation Stop Isolation และ Process-Tree Shutdown ผ่าน; Portable Data กลับมาไม่มีไฟล์หลังทดสอบ
- Live Portable Nori server acceptance: เริ่ม Core จริงบน loopback, ลบ State File แล้ว Start กู้ PID เดิม, Stop แบบ Graceful ปิด Process/Listener/Lock ได้ครบ; จากนั้นเปิด Start PowerShell สองรายการพร้อมกัน ได้ผล `STARTED` และ `Already running` โดยมี Node Core เพียงหนึ่ง Process และ Listener เพียงหนึ่งรายการ ก่อนลบ State File และยืนยัน Graceful Stop อีกครั้ง
- Portable source parity: ไฟล์ Lifecycle, Instance Lock, tests, README, version และ release notes ที่เปลี่ยนภายหลัง Build ถูกคัดลอกจาก Source ปัจจุบันและตรวจ SHA-256 เท่ากัน

Portable ZIP ที่จะเผยแพร่ต้องถูกสร้างใหม่จาก Source ที่ Tag แล้ว และตรวจ SHA-256 หลัง Build

## ขอบเขตและข้อควรทราบ

- Instance Lock เป็นขอบเขตต่อ Installation Folder ไม่ใช่ข้อห้ามใช้พอร์ตซ้ำระหว่าง Installation คนละแห่ง; หากสอง Installation ตั้งพอร์ตเดียวกัน ระบบปฏิบัติการจะปฏิเสธ Listener ที่ชนกัน และ Stop ต้องไม่ปิดเจ้าของพอร์ตที่ไม่ใช่ Nori Instance ของตน
- Malformed Instance Lock จะทำให้ Start ปฏิเสธการเริ่มระบบเพื่อความปลอดภัย ต้องตรวจสอบและแก้ไข Lock ที่เสียหายก่อนเริ่มใหม่
- Recovery Lock ที่ถูกทิ้งไว้จาก Process ที่ถูกยุติระหว่าง Stale-Lock Recovery อาจต้องตรวจสอบและจัดการด้วยตนเอง; ห้ามลบ Lock ที่ยังไม่ทราบเจ้าของโดยเดา
- External Ollama, Browser Profiles ที่ผู้ใช้เปิดเอง และ Process ของ Installation อื่น ไม่อยู่ในขอบเขต Stop

## การใช้งาน

ใช้ `Start-Nori.cmd`, `Status-Nori.cmd` และ `Stop-Nori.cmd` ตามปกติ การเรียก Start ซ้ำจาก Installation Folder เดิมจะใช้ Instance ที่ทำงานอยู่แล้ว หาก State File หาย Lifecycle จะพยายามค้นหาและกู้ข้อมูลจาก Process Identity ที่ตรวจสอบได้
