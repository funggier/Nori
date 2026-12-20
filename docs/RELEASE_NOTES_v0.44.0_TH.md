# Nori v0.44.0 — Safe Suspension, Browser Lifecycle and Tool Discovery Recovery

วันที่ 20 ธันวาคม 2026

## ภาพรวม

v0.44.0 รวมการปรับปรุงความต่อเนื่องของ Agent และความปลอดภัยของการหยุด/ทำงานต่อ โดยเน้นให้สถานะที่แสดงสอดคล้องกับผลจาก Runtime จริง ป้องกันการ replay ผลข้างเคียง และรักษา Portable Runtime หลังย้ายตำแหน่ง

## Safe Suspension และ Conversation Continuation

- แยกสถานะการรับคำขอ Pause (`pauseAccepted`) ออกจากสถานะที่ Generation หยุดและเข้าสู่ Suspended จริง เพื่อไม่ให้ UI รายงานว่าหยุดแล้วก่อน Runtime ยืนยัน
- ใช้ `attemptId` ป้องกันผลตอบกลับจากคำขอ Pause เก่ามาเขียนทับสถานะใหม่
- รองรับการ Pause ในกรณี Chat lifecycle ถูกปิด, การอ่านไฟล์แบบ read-only โดยตรง, Context/Output continuation, Pending Approval และ Tool ที่ถูก Dispatch ไปแล้ว
- หาก Pause เกิดก่อน Dispatch ให้บันทึก blocked effect/checkpoint; หาก Tool ถูก Dispatch แล้วให้รอผลที่รับเข้าระบบแล้วจบก่อนหยุด และ fence การ Dispatch ถัดไป
- Stale Approval ต้องไม่สามารถนำกลับมา Replay ได้
- Parent Cancellation และ Force Stop มีลำดับความสำคัญเหนือ Safe Pause; แยก Parent Abort ออกจาก Internal Steering Cancellation เพื่อไม่ให้การส่งข้อความแทรกระหว่างทำงานถูกตีความเป็นการยกเลิก Parent
- หาก Stop ระหว่าง Semantic Consolidation ให้ reconcile Assistant outcome, pending work, Understanding phase และ Chat Ticket เป็น interrupted/cancelled ไม่ใช่ completed

## Tool Discovery, Dispatch และ Tool Experience

- เมื่อ Direct Tool Lookup ไม่พบ Tool ให้ fallback ไปค้น Full Live Plugin Catalog แทนการสรุปว่าไม่มี Tool
- Heuristic ranking ใช้จัด Candidate เท่านั้น ไม่ถือเป็น Semantic Verification
- ก่อน Dispatch ตรวจสอบ Live Schema, parameter constraints, Plugin scope, risk และ Ask/Allow permission อีกครั้ง
- Tool Experience ไม่เก็บ Raw Arguments, Credentials, Paths, Outputs หรือ Free-text Errors เพื่อหลีกเลี่ยงการบันทึกข้อมูลอ่อนไหวหรือข้อมูลจากเครื่องโดยไม่จำเป็น
- เพิ่ม Regression สำหรับการเปลี่ยน Arguments, No Progress และ Progress Reset ของ Agent Loop

## Browser Lifecycle

- รอ Navigation Commit และ Document Readiness ก่อนรายงานผลการเปิดหน้าเว็บ
- ยืนยันการปิด Chromium ก่อน Cleanup Managed Browser Profile
- หากยืนยันการ Shutdown ไม่ได้ ให้เก็บ Profile ไว้เพื่อป้องกันข้อมูลเสียหาย
- ไม่ Kill Chrome ที่ใช้ External User Data Directory ของผู้ใช้

## Portable Runtime

- ปรับ Portable Build ให้ประกอบ Source และ Tests จาก Checkout ปัจจุบันบนฐาน Runtime ที่ตรวจสอบแล้ว
- ตรวจ Bundled Node.js, Chromium, SearXNG/Python และ Attachments Runtime รวมถึง Browser launch smoke test
- เพิ่ม Safe Suspension, Tool Discovery, Browser lifecycle และ Agent Loop regressions เข้า Portable Qualification
- Portable Relocation Acceptance ต้องตรวจการย้ายโฟลเดอร์ไปยัง Path ที่มีช่องว่าง, Persistence, Knowledge, Memory, Context และ Real LocalComputer MCP
- ไม่รวม User Data, Credentials หรือ Local Configuration ใน Portable ZIP

## การตรวจสอบ

- Source full test suite: **470 passed, 0 failed, 2 skipped** (Node.js v24.18.0)
- Safe Suspension / Tool Discovery / Browser regression: **52/52 ผ่าน**
- Real Browser Safe Suspension E2E: **1/1 ผ่าน**
- Real-model Tool Discovery Recovery: **ผ่าน** ด้วย Ollama `qwen3.5:4b` โดยบังคับให้ Direct Lookup ไม่พบ แล้วตรวจว่า Full Live Catalog fallback สามารถเรียก LocalComputer Tool ได้จริง
- Analysis Intent matrix: **31/31 cases ผ่าน** ด้วย Ollama `qwen3.5:4b` แบ่งเป็น 6 successful sessions; การรัน Full Matrix แบบไม่แบ่ง Batch ที่ Timeout ไม่ถูกนับเป็นผลผ่าน
- Portable Relocation Acceptance จาก ZIP v0.44.0: **PASS** — แตกไฟล์และย้ายไปยัง Path ที่มีช่องว่าง, Real LocalComputer MCP, Knowledge/Session Context Import, Global/Group Memory Persistence, Safe Rollover, Long Session Context 805 Messages, SearXNG Live Search และ LAN Lifecycle/Authentication/Shutdown ผ่านทั้งหมด
- Portable Agent/Task/Workspace/Provider UI: **PASS** — Auto Chat Git, Group Workspace, Group Plugin Permissions, Chat Attachments, Context Handoff, Live Task Continuation และ Model Providers
- Portable Task/Agent Loop suites: **75/75 ผ่าน**; Supervisor/SQLite lifecycle: **8/8 ผ่าน**; ChatGPT provider integration: **3/3 ผ่าน**; Chat/Reasoning/Permission suite: **20/20 ผ่าน**
- Portable LAN smoke: API รายงาน version=0.44.0 และ HEALTHY; Authentication ผ่าน; Stop ยืนยันปิด Process tree ที่เป็นของชุดทดสอบเท่านั้น; External Ollama ไม่ถูกหยุด
- GitHub Actions exact-commit CI: ยังไม่เริ่ม เนื่องจาก Release Commit ยังไม่ได้รับอนุมัติให้สร้าง/Push; ต้องตรวจจาก Commit ของ Release โดยตรงก่อนสร้าง Tag/เผยแพร่

## ขอบเขตและข้อควรทราบ

- ไม่เปลี่ยน Windows Defender Firewall Policy; Windows อาจแสดง Firewall Prompt หนึ่งครั้งเมื่อเปิดโปรแกรมจากตำแหน่งใหม่
- ไม่หยุด Ollama, Nori Production หรือ Browser Profile ภายนอก
- ไม่เขียนทับ Release/Tag v0.43.6 และไม่รวม User Data
- การเผยแพร่ v0.44.0 ต้องใช้ Commit, Tag และ Portable Assets ที่ผ่านการตรวจสอบตรงกัน
