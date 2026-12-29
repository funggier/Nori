# Nori v0.47.14 — Reliable & Efficient Result Transport

**29 ธันวาคม 2026 · Windows x64 Portable**

## เป้าหมาย

ต่อยอดจาก v0.47.13 หลังทดสอบ Nori-MCP กับงานจริง Riverward (Unity, Blender, เอกสาร Steam, ภาพ และการตรวจไฟล์) การอ่านผลเดิม 58,142 ตัวอักษรผ่าน MCP ต้องเรียก 10 หน้า (~40 วินาทีรวมตามการทดลองผ่านช่องทางจริง) แม้ไม่ต้องสั่งเครื่องมือใหม่ การอ่านหน้าเล็กเหมาะกับ Native model แต่ External Intelligence มีความสามารถรับข้อมูลมากกว่าเมื่อร้องขอ นอกจากนี้ตัว shell runtime เดิมใช้ tail ของ stdout/stderr โดยไม่ระบุว่าทิ้งข้อมูลไปเท่าใด ซึ่งแยกจากการที่ Nori แบ่งหน้า JSON

## สิ่งที่เปลี่ยน

- External ChatGPT-MCP `nori_read_tool_result`: ค่าเริ่มต้น/สูงสุด 24,000 UTF-16 code units ต่อหน้า จากเดิม 6,000; ระบุ limit เล็กลงได้ ระบบคำนวณขนาด MCP content JSON ที่ escape สองชั้น และลดหน้าเท่าที่จำเป็นให้ผลลัพธ์ไม่เกิน 44,000 UTF-8 bytes (เผื่อ transport envelope). Native model คง 1–6,000 และบังคับขอบเขตใน Core เพื่อไม่เพิ่มภาระ context, schema ยังโหลดตามต้องการ
- Scope, SHA-256, cursor, TTL, permission revision และ cache capacity ยังเดิม อ่านข้าม Group/Session หรือ replay mutation ไม่ได้; หลีกเลี่ยงตัด surrogate pair เมื่อทำได้ และใช้ nextOffset จริงทุกครั้ง
- Shell synchronous `powershell_run`/`command_run`: นับ bytes และ UTF-16 units ที่ได้รับจริง, retained/omitted/truncated แยก stdout/stderr. ใช้ StringDecoder สำหรับ UTF-8 ที่ถูกแบ่งระหว่าง stream chunks. เมื่อหมดเวลา/launch error หรือ tail ถูกตัด มี text header และ structured receipt `nori.shell-output.v1`; exit code แยกจาก output completeness. กรณีปกติไม่มี extra receipt/prompt payload
- Nori delivery ระบุ previewOnly และ sourceOutputComplete/sourceOutputTruncated เมื่อมี shell receipt; paging กู้เฉพาะ JSON ที่ tool ส่งกลับถึง Nori ไม่สามารถกู้ output ที่ tool ต้นทางทิ้งแล้ว. โมเดลควรใช้ file-backed output, targeted range หรือ process event cursor และตรวจผลก่อน replay. ไม่มีการเรียกโมเดลเพิ่ม

## หลักฐานจริงก่อน qualification

- Regression RED: ขาด output metadata, cap 6000, ไม่มี upstream-completeness status; GREEN: 10 targeted tests ผ่าน (รวมเดิม 5). ทดสอบ actual child process, UTF-8 split, timeout, native page guard, exact scoped HTTP paging, escaping/wire budget, SHA, permission fence, busy/argument/effect semantics
- Live source test: `node tests/live-tool-result-transport-smoke.mjs` ใช้ LocalComputer vendor จริงผ่าน loopback MCP; file 59,984 bytes, serialized 67,085 code units, SHA `2ce0b2d06a8e5680e866177cb134affbfe7cc9b0e0ebb05c42eeafab55e9bfe3`. 6K 12 pages/185ms vs 24K default 3 pages/30ms ใน loopback บนเครื่องเดียวกัน; SHA ตรง, actual max wire 34,712 bytes. ลดจำนวนรอบ 75%; ไม่อ้างว่าความเร็ว tunnel จริงจะตรงกับ loopback
- Actual shell command exit0 150,009 units: retained 120,000, omitted 30,009, sourceOutputComplete=false, retained cached JSON อ่านได้ 6 หน้าและ digest ตรง; ไม่เรียกโมเดล Ollama หรือส่งข้อมูลส่วนตัว
- ในงานจริงที่เห็นภาพ JPEG ไม่ครบ การอ่าน text preview โดย client โดยไม่ตรวจ terminal marker อาจเป็นสาเหตุ; ไม่สรุปว่า base64 ถูกทำลายที่ shell หากยังไม่มี evidence. การตรวจ source ยืนยันปัญหา silent tail truncation แยกต่างหาก

## สิ่งที่ยังไม่ทำ

ไม่เพิ่ม resource parallelism, ไม่แก้ปัญหา Unity compilation readiness ทั้งหมด, ไม่เพิ่ม file transfer แบบ atomic หรือ voice mode และไม่แก้ prompt prefill ของ native models ในรุ่นนี้. ต้องทดสอบ source suite, browser, Portable relocation/Stop-Nori และ exact CI ก่อน publish; user runtime v0.47.13 และเกม Riverward ไม่ถูกเปลี่ยนโดย release นี้.
