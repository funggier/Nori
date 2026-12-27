# Nori v0.46.1 — Nori Next

## ขอบเขตของการเปลี่ยนแปลง
- SessionGroup เป็น Main Chat (Root) จริง; Subagent เป็น Session ถาวร เปิดดูและทำงานแยกกันได้ ไม่ใช่การสร้าง Session ใหม่เมื่อ Context เต็ม
- Root เรียกใช้และควบคุม Child ด้วย Core เดียวกัน: สร้าง เริ่ม ส่งคำสั่งเพิ่มเติม อ่านและรอผลโดยไม่ใช้รอบโมเดลเพิ่ม พักแบบปลอดภัยและบังคับหยุด; ผู้ใช้ยังเปิด Child เองได้
- OngoingUnderstanding, Analysis, Context, Model/Provider/Think/Context และ lifecycle แยกตาม Session; การอ่านข้าม Session อ้างถึง ID ต้นทาง ไม่ป้อนประวัติพี่น้องโดยอัตโนมัติ; เก็บประวัติ Revision แบบเดิมโดยไม่สร้างความเข้าใจใหม่เพื่อ archive
- กลุ่มกำหนดค่า default ของ Child และ Plugin access จริงร่วมกันทั้งหมด ส่วน Plugins หลักเป็น template สำหรับ Group ใหม่เท่านั้น; Global Memory ยังอยู่แต่ย้าย shortcut เข้า Settings
- Model Scheduler เริ่มต้น Single physical generation ทั้งระบบ; หากผู้ใช้ตั้งค่า Provider parallel สามารถกำหนดจำนวนช่องต่อ Provider และ Group single/parallel ได้ตามทรัพยากรจริง
- ChatGPT-MCP External Intelligence มี inbox ถาวร, ack และ response ผ่าน Core สำหรับ Session ที่เลือก External; รองรับไฟล์แนบและการอ่านข้อความจากไฟล์ตาม ID โดยไม่เรียกโมเดล Native สำหรับ External Session เอง
- เครื่องมือ Coding: exact file line range, SHA256 ก่อน/หลังและ readback, แยก blocked/preview/failed/uncertain/succeeded, การจำรูปแบบ schema/tool ที่ใช้สำเร็จและเหตุผลความล้มเหลว; CPU/Core วัด Model/Tool runtime truth ไม่เพิ่มรอบโมเดลเพื่อ telemetry
- Stop-Nori ตรวจสอบ process tree และ owned orphan/Tunnel ในขอบเขตโฟลเดอร์จริง; ไม่หยุด process ของโปรแกรมอื่น

## การอัปเกรดและใช้งาน
- กลุ่มใหม่เป็น Main + Subagent โดยค่าเริ่มต้นในโปรแกรมที่รันจริง; ตัวเลือก `NORI_SCOPED_SESSIONS=0` ใช้สำหรับ compatibility ก่อนเปิดใช้งาน Scoped Groups
- กลุ่มเก่ารักษา ID และข้อความเดิมทั้งหมด; เปิด Group Settings → เปิดใช้ Main Chat และ Subagent เมื่อไม่มีงานทำอยู่ เพื่อจัดสรร Root โดยไม่ทับ Session เดิม
- เครื่อง RAM จำกัดใช้ Single ทั้ง Global Model Scheduler และ Group; ตั้ง default Child model เป็นตัวเดียวกับ Main ได้
- Portable Windows x64: แตก ZIP, รัน Start-Nori.cmd; ก่อนย้ายหรือ ZIP ต้องรัน Stop-Nori.cmd และตรวจข้อความสำเร็จ

## หลักฐานจากการทดสอบ source และ runtime จริง (2026-12-27 ICT)
- Full source regression หลังแก้ Core evidence gate: 642 tests, 640 pass, 0 fail, 2 skip. Regression ใหม่ 3 กรณีล้มเหลวก่อนแก้และผ่านหลังแก้; ชุดเกี่ยวข้องกับ Chat, MCP และการรายงาน 48/48 ผ่าน
- CI พบปัญหาการทดสอบ canonical path 3 กรณี. สร้าง TEMP junction จำลองบน Windows แล้วเกิดข้อผิดพลาดเดียวกัน; แก้เฉพาะ fixture ให้ใช้ native realpath ที่ตรงกับ filesystem API และเพิ่ม diagnostics เมื่อการตรวจ path identity ไม่ตรง โดยไม่ลดการตรวจของ Core. ทดสอบซ้ำกับ TEMP junction ผ่าน 17/17
- Actual Chromium ทดสอบ Root/Child พร้อมกัน สลับหน้า, queue/steer, settings, MCP external inbox/attachment, scheduler, reload และ safe pause/force stop ผ่าน; HTTP สอง scoped Chats ชนไฟล์เดียวกันหยุด effect ที่สองก่อน dispatch; Core shutdown รอ admitted headless child ผ่าน
- Windows 10 x64 + Ollama `qwen3.5:9b` CPU: Root สร้าง Child เอง สั่งงานและรอ Child โดยปล่อยช่อง inference. Child ทำงาน 8 รอบ แก้ไฟล์จริงตรงทุก byte ตรวจ CRLF, HEADER/FOOTER และ SHA256 ตรง; edit receipt succeeded, unresolved effects = 0
- การทดลอง Root รุ่นก่อนแก้เจอ false retry `unattempted_requested_evidence` หลังอ่านผล Child และหยุดแบบ `context_pressure` ที่ 10 รอบ (76 นาที); **ไม่ถือว่า Root รอบแรกสำเร็จ**. แก้ Core ให้แยกการเรียก controller จาก broker effect และนับ actual observations โดยไม่สร้าง receipt เทียม
- Stop-Nori บน candidate จริงหยุด 5 owned processes รวม Core/Plugin และปล่อย port; ย้ายโฟลเดอร์ไปชื่อมีช่องว่าง เปิดใหม่ยังพบ Root เดิมที่ paused, Child เดิมที่ completed, ticket และ SHA256 เดิม แล้วหยุดได้อีกครั้งโดยไม่แตะ instance อื่น
- หลังติดตั้ง Core ที่แก้แล้วบน candidate ที่ย้ายจริง: Qwen9B Root อ่านผล Child เดิมผ่าน `nori_read_subagent` และรายงานสถานะ completed พร้อม SHA256 ที่ถูกต้องใน 2 model rounds (7 นาที 51 วินาที); ไม่มี false retry, ไม่มี Child เพิ่ม, ไม่มีการแก้ไฟล์ซ้ำ, unresolved effects = 0. เป็นการทดสอบต่อจากข้อมูลเดิม ไม่ใช่การทำ Child ใหม่หรือกล่าวอ้างว่ารอบแรกสำเร็จ
- ข้อจำกัดที่ยังต้องคำนึงถึง: CPU-only กับ context/tool payload ขนาดใหญ่ใช้เวลาประมวลผล prompt สูงมาก; 16k context อาจพักงานได้เมื่อข้อมูลขั้นต่ำเกินขีดจำกัด. ปรับ Context Window/Think/Model และให้โมเดลใช้เครื่องมืออ่านแบบเฉพาะจุดตามงานจริง ไม่รับประกันความเร็วหรือความสำเร็จของทุกโมเดล/งาน. Ubuntu/Linux ยังไม่มีผลทดสอบหรือ artifact ที่รับรองแล้ว

## Release evidence
หลักฐานข้างต้นเป็นผลรับรอง source และ runtime candidate จริง. การเผยแพร่ผ่าน GitHub ต้องตรวจ exact commit CI, package ที่ build จาก tag เดียวกัน, portable relocation/Stop-Nori, secret audit และ checksum ของ assets ก่อนเผยแพร่; SHA และผลตรวจของ artifact ให้ระบุใน GitHub Release และไฟล์ checksum ที่แนบ โดยไม่แก้ไข tag เดิม.

## การแก้ไขจาก candidate v0.46.0
- ยังไม่ได้เผยแพร่ Release v0.46.0 เนื่องจากตรวจพบปัญหาจากการทดสอบ Portable จริง: สลับ Native Provider แล้วส่ง Workspace PUT โดยค่า External Intelligence ไม่เปลี่ยน ทำให้เกิด HTTP 409 แข่งกับการบันทึก Model และ UI ย้อนกลับไปเลือก Ollama ทั้งที่ Core บันทึก OpenRouter แล้ว
- v0.46.1 ไม่บันทึก External Intelligence ซ้ำเมื่อไม่เปลี่ยน และรอการบันทึก transition จริงก่อนอนุญาตให้พิมพ์/ส่งหรือเลือก Model; การ rollback ไม่ทับ Session ที่ผู้ใช้สลับหน้าไปแล้ว
- ทดสอบ Chromium จริงกับ mock Provider: ก่อนแก้มี Workspace PUT เกิน 1 ครั้ง หลังแก้ไม่มี, โมเดลที่เลือกตรง Core และคำตอบจริงจาก mock OpenRouter, OpenCode, ChatGPT; ตรวจ force stop, reload, scrolling และเปลี่ยน External เป็น Native ระหว่างหน่วงการตอบ PATCH โดยไม่ส่งก่อนบันทึกสำเร็จ
- ปรับ synthetic portable tests ให้สร้าง Task ที่มี Session owner, จำลอง Queue แบบไม่ abort ระหว่าง generation และ mock Provider ที่รองรับการอ่าน actual runtime status และ semantic summary แยกจากคำตอบผู้ใช้; คงการตรวจจริงทุกข้อ
- Full source suite หลังแก้ UI: 642 tests, 640 pass, 0 fail, 2 skip; หลักฐาน Qwen9B ด้านบนมาจาก Core candidate v0.46.0 ที่มี Core เดียวกัน การแก้ v0.46.1 เป็น UI และ fixtures ไม่ได้อ้างว่าเรียก Qwen ซ้ำบนไฟล์ ZIP ใหม่
