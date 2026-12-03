# ใช้ Chat และ SessionGroup Workspace

## โครงสร้างและความเป็นเจ้าของข้อมูล

**SessionGroup** เป็นพื้นที่ทำงานถาวร (Durable Workspace) ที่เก็บเป้าหมายงาน กฎตั้งต้น เครื่องมือ สิทธิ์และสถานะความคืบหน้า ส่วน **Session** เป็นเพียงหน้าต่างบทสนทนา/ประวัติข้อความเฉพาะช่วง ซึ่งลบได้โดยไม่ลบ SessionGroup และการตั้งค่าของมัน

ไฟล์ใน Group:

- `group.json` — ชื่อกลุ่ม เป้าหมาย และเวลา
- `workspace.json` — **Model**, **Agent Tools ON/OFF**, **Thinking**, **Context Window**, **Group Agent Rules**, **Automatic Rollover** และ Revision พร้อมเวลาปรับปรุง
- `plugins.json` — Enabled/Disabled และ Ask/Allow ของ Plugin ทั้งหมดใน Group; ยังคงมีการยืนยันเมื่อเลือก Allow และ Revision กัน Ticket ค้าง
- `continuity.json` — **Group Continuity**: สรุปแบบ AI (ไม่ถือเป็นข้อเท็จจริงที่พิสูจน์แล้ว), ขั้นตอนถัดไป, และสำเนา excerpt จาก Chat ที่เสร็จสมบูรณ์ 12 ช่วงล่าสุด พร้อม Message IDs เก่า; อยู่ **นอก Session**
- `OngoingUnderstanding/` — ความเข้าใจโครงการแบบ Revisioned พร้อมหลักฐาน/บันทึกตาม Plugin (หรือ `understanding.json` กรณี Legacy)
- `Tasks/` — Durable Tasks, หลักฐานและ Write-Ahead Tool Action ledger ตามกลุ่ม
- `Tools/audit.jsonl` — การตรวจ Tool Calls ที่บันทึกในกลุ่ม
- `Sessions/` — ประวัติ Chat, Checkpoint เฉพาะ Turn, และบันทึกเครื่องมือราย Session ที่ลบได้

การลบ **Session** ไม่ได้ลบไฟล์ Group เหล่านี้. เมื่อสร้าง Session ใหม่จะอ่าน Workspace Policy และ Group Continuity โดยตรง, เห็นรายการ Durable Tasks ของกลุ่มในบริบทแบบ **read-only** แต่ **ไม่เริ่ม Task ไม่เล่น Tool ซ้ำ และไม่ถือว่า AI สรุปเป็นผลพิสูจน์**.

## พิมพ์คุยหรือสั่งงานได้ทันที

ส่งข้อความจากหน้าเริ่มต้นได้เลย เมื่อยังไม่มีกลุ่ม Nori จะสร้างกลุ่มชื่อ **Workspace** ให้ตอนส่งข้อความแรก หากกลุ่มที่เลือกไม่มี Session เหลือ Nori จะเปิด Session ใหม่ในกลุ่มเดิมโดยใช้โมเดล กฎ และการตั้งค่าของกลุ่ม การเปิดหน้าเว็บหรือเลือกกลุ่มจะยังไม่สร้าง Session ใหม่

ประวัติ Session เปิดดูได้จากลูกศรข้างชื่อกลุ่ม หากต้องการแยกโครงการให้ใช้ปุ่ม + ในแถบด้านข้างเพื่อสร้าง SessionGroup และเริ่มคุยในกลุ่มนั้น

## ดูข้อมูลและตั้งค่า Workspace

กด **Workspace** บนหน้า Chat เมื่อต้องการจัดการพื้นที่ทำงาน

- **Group Memory** และ **Global Memory** แสดงข้อมูลตามขอบเขต เปิด **Memory Records & Corrections** เพื่อดูรายการที่เรียนรู้และแหล่งที่มา พร้อมทำเครื่องหมายรายการที่ผิดหรือปฏิเสธการนำไปใช้
- **OngoingUnderstanding** แสดงสรุปสถานะ การตัดสินใจ ข้อเท็จจริง ขั้นตอนถัดไป และประวัติ Revision ของกลุ่ม กด **ดูบันทึกงานอัตโนมัติ** เพื่อดูสถานะ Task ผลการเรียก Tools และข้อมูลอ้างอิงที่ Core บันทึกไว้
- **Knowledge** ค้นข้อมูลและหลักฐานจากคลัง EpiWeave ที่ใช้ร่วมกันเมื่อเปิด Plugin ในกลุ่ม ส่วน **วิเคราะห์และอัปเดตคลังความรู้** ใช้เสนอรายการที่จะบันทึกเข้าคลังร่วมและให้ผู้ใช้ตรวจรายการก่อนนำเข้า
- **ตั้งค่า Workspace** ใช้แก้กฎ กลุ่มโมเดล Agent Tools, Thinking, Context Window และ Automatic Safe Rollover รวมถึงดู Group Continuity
- **Tasks**, **Plugins และสิทธิ์**, **Context** และตัวเลือกการจัดการ Session เปิดจาก Workspace ได้ตามต้องการ การใช้เครื่องมือยังเป็นไปตามสิทธิ์ของกลุ่ม

## บันทึกงานอัตโนมัติ

Core บันทึกสถานะ Task เมื่อเปลี่ยนขั้นตอน เมื่อมีผลการเรียก Tool ระหว่างงาน และเมื่อจบรอบสนทนา การเรียก Tool ในแชทที่ไม่ได้ผูก Task จะบันทึกเมื่อจบรอบเช่นกัน แต่ละบันทึกมี Revision และรหัสอ้างอิงถึง Task, Tool receipt หรือข้อความต้นทางตามที่มี การลบ Session ยังเก็บบันทึกงานไว้ใน SessionGroup เดิม

บันทึกงานเก็บสถานะที่ Core ตรวจพบและแยกผลที่ยังไม่ทราบออกจากผลที่ Tool รายงานว่าสำเร็จ ข้อมูลสถานะ Tool เพียงอย่างเดียวยังไม่ยืนยันว่าเป้าหมายโครงการสำเร็จ ระบบเก็บเฉพาะข้อมูลอ้างอิงของ Tool โดยเว้นข้อความสนทนา พารามิเตอร์ และผลลัพธ์ดิบไว้ในแหล่งเดิม เมื่อ Core เปิดใหม่หลังการเรียก Tool ถูกขัดจังหวะ จะอ่านสถานะจาก Task ledger เพื่อบันทึกว่าต้องตรวจสอบผล

เมื่อเข้าเงื่อนไข **Automatic Safe Rollover** ระบบบันทึกสรุปและข้อความอ้างอิงลง OngoingUnderstanding แล้วอ่านกลับเพื่อยืนยัน Revision และ checksum ก่อนสร้าง Session ใหม่ Session ใหม่อ่านสรุปจาก Revision ที่อ้างถึง ถ้าบันทึกหรือยืนยันไม่ได้ ระบบอยู่ใน Session เดิม การส่งต่อหลังจบคำตอบยังใช้กับกลุ่มที่ไม่มี Task และ Session ที่ไม่มีประวัติเรียก Tools

บันทึกงานอยู่ในฐานข้อมูล OngoingUnderstanding ของกลุ่มภายใต้ชุด `work-checkpoints` โดยแยกจากข้อเท็จจริงที่แก้ไขเองและการนำเข้าคลังความรู้ร่วม EpiWeave

## เริ่ม Task จากคำสั่งในแชท

เมื่อคำสั่งในแชททำให้ Nori ต้องเรียก Tool ที่เปลี่ยนแปลงระบบภายใน แอป หรือเว็บไซต์ ระบบใช้สิทธิ์ของ Workspace ตามปกติ หลังการอนุมัติแบบ Ask หรือเมื่อใช้ Allow ที่ตั้งไว้ Core จะสร้าง Task และเขียนบันทึกการเรียก Tool ก่อนลงมือ ผู้ใช้จึงเริ่มงานจากช่องแชทได้เลย แชททั่วไป การอ่านข้อมูลอย่างเดียว และการปฏิเสธ Tool จะยังไม่มี Task ใหม่

หากพูดสั้น ๆ ว่า **ทำต่อครับ** Nori จะอ้างถึง Task ล่าสุดที่ผูกกับ Session หรือ Task อัตโนมัติเพียงรายการเดียวที่ยังเปิดอยู่ใน Workspace กรณี Session ใหม่มีหลายงานที่เปิดอยู่ ให้เลือก Task ที่ต้องการทำต่อ การเริ่มงานอื่นในแชทจะสร้าง Task ของคำสั่งนั้นเมื่อจำเป็น การรับช่วงในรอบงานเดิมใช้คำสั่งเดิมโดยอัตโนมัติ

## รับช่วง Task ระหว่างที่ Nori กำลังทำงาน

เมื่อแชทผูกกับ Task อยู่แล้ว และ Ollama รายงานว่า Context ใกล้เต็มในขณะที่โมเดลยังขอเรียก Tools เพิ่ม Nori สามารถย้ายรอบงานเดิมไป Session ใหม่ได้หนึ่งครั้งโดยผู้ใช้พิมพ์คำสั่งครั้งเดียว ระบบรอให้ Tools รอบก่อนเสร็จ ตรวจหลักฐานใน Task ledger และอ่านกลับ Revision ของ OngoingUnderstanding ก่อนย้าย Session หน้าแชทติดตาม Session ใหม่เองและยังใช้ปุ่มหยุดได้

รอบงานเดิมใช้รหัส Task และ Run เดิม ข้อเสนอ Tool ที่ค้างจาก Context เก่าจะถูกทิ้งก่อนเริ่มใน Session ใหม่ คำสั่งที่มีผลข้างเคียงและใช้พารามิเตอร์เดิมจะถูกกันซ้ำแม้สลับลำดับคีย์ ส่วนการอนุมัติ Tool ใหม่ยังเป็นไปตาม Ask หรือ Allow ของกลุ่ม เอเจนต์รับบริบทใหม่จากคำสั่งเดิม ขั้นตอนที่ยังเปิด หลักฐานใน Task และผล Tool ล่าสุดแบบย่อในหน่วยความจำ

การย้ายต้องมีผล Tool ที่ยืนยันสถานะได้ในรอบที่กำลังทำ และประวัติ Tool ของ Session ต้องสัมพันธ์กับ Task นี้ กรณี Tool ยังไม่ทราบผล ขาดหลักฐาน หรือมีประวัติจากงานอื่น จะไม่ย้ายอัตโนมัติ ถ้า Core รีสตาร์ตระหว่างรอบงานจะรักษาบันทึกเดิมไว้และหยุดรอคำสั่งใหม่

## หลักฐาน Git / Test / Build ใน Knowledge

เมื่อ Agent ใช้ `git_status` หรือ `git_commit` สำเร็จ ระบบบันทึก SHA สถานะที่ Tool รายงาน เวลา และรหัสอ้างอิงของการเรียก Tool ให้อัตโนมัติ เปิดดูได้ที่ **Workspace → Knowledge → หลักฐาน Git / Test / Build ของ Workspace** ระบบรวมสถานะที่ตรวจซ้ำและเหมือนเดิมลงในข้อมูลเดิม ข้อมูลใหม่พร้อมแหล่งอ้างอิงจะปรากฏในบริบทของแชทถัดไปใน Workspace เดียวกัน

ฐานข้อมูลเก็บรหัสอ้างอิง repository ที่คำนวณจากตำแหน่งภายในกลุ่มและเก็บผลที่ตรวจสอบได้ตามชนิด Tool ข้อความ commit พาธ และผลลัพธ์ดิบจะอยู่ในแหล่งเดิม หากย้าย repository ไปตำแหน่งใหม่ หลักฐานเดิมยังคงใช้เป็นประวัติ ส่วน EpiWeave แบบใช้ร่วมกันยังใช้การอนุมัติและการนำเข้าตามเดิม

### หลักฐาน Test / Build จากกระบวนการที่จัดการได้

เมื่อ Agent ใช้ LocalComputer `run_tests` หรือ `run_build` ระบบบันทึกเพียงว่า **เริ่มกระบวนการแล้ว** พร้อมรหัส Tool Receipt, Session/Task, เวลา และรหัสโครงการแบบแฮช ไม่ถือว่าการเริ่มสำเร็จหมายถึงผลทดสอบผ่าน

เมื่อ Agent เรียก `read_process_events` หรือ `read_process_output` แล้ว Tool ส่งสถานะกระบวนการสุดท้ายกลับมา Core จะจับคู่ `session_id` เดิมกับ Workspace ที่เริ่มกระบวนการและตรวจว่า stream ปิดแล้ว จึงบันทึกผลอย่างใดอย่างหนึ่ง:

- `started` — รอหลักฐานยืนยันผล แม้กระบวนการจริงอาจสิ้นสุดไปแล้วก็ตาม
- `passed` — กระบวนการสิ้นสุดด้วย Exit Code 0 เท่านั้น **ไม่ได้หมายถึงตรวจจำนวน Test หรือสิ่งที่ Build สร้างแล้ว**
- `failed` — กระบวนการสิ้นสุดด้วย Exit Code ที่ไม่ใช่ 0
- `terminated` — กระบวนการถูกยุติด้วยสัญญาณ โดยไม่มี Exit Code

**ติดตามผลอัตโนมัติในโหมด Allow:** หาก Workspace เปิด LocalComputer และตั้งสิทธิ์เป็น `Allow` ไว้โดยผู้ใช้ Core จะเรียกเฉพาะเครื่องมือ `read_process_events` ที่ประกาศความเสี่ยง `read-only` ผ่าน Tool Broker (ตรวจสิทธิ์และบันทึก Audit ทุกครั้ง) เพื่อตรวจผลของกระบวนการที่เพิ่งเริ่มโดย Tool เดิม ใช้การติดตามแบบจำกัด 40 ครั้ง ระยะห่างเพิ่มจาก 2 วินาทีถึงไม่เกิน 12 วินาที ถ้าพบผลสิ้นสุดที่ตรวจสอบได้ก็หยุดติดตามทันที หากหมดรอบหรือสิทธิ์เปลี่ยน จะหยุดติดตามและคงสถานะ `started` ไว้เพื่อรอการตรวจด้วยคำสั่งที่ได้รับอนุญาต

โหมด `Ask Before Use` **ไม่ทำการอ่านอัตโนมัติ** เพราะเป็นการเรียก Tool ใหม่และไม่ควรข้ามการอนุมัติ สิทธิ์เปลี่ยน Plugin ถูกปิด ความปลอดภัยของ Tool เปลี่ยน หรือ Core ถูกหยุด ระบบจะไม่เรียก Tool เพิ่ม ไม่ขอสิทธิ์แทนผู้ใช้ และไม่เริ่ม Test/Build เดิมซ้ำหลังรีสตาร์ต ค่าที่บันทึกจากกระบวนการเดิมจึงอาจเป็นหลักฐานประวัติ ไม่ใช่สถานะปัจจุบัน

Core ไม่อ่านข้อความ log แล้วแต่งข้อเท็จจริงเป็นผลทดสอบเอง และไม่เก็บ raw path, command, stdout/stderr, API key หรือข้อความสนทนาลงบันทึก Knowledge หากไม่ได้เรียกอ่านสถานะสุดท้าย ผลจะยังอยู่ที่ `started` ไม่มีการอ้างว่าผ่านอัตโนมัติ บันทึกถูกจำกัดใน Group แม้จัดเก็บในฐานข้อมูลเดียวกัน การปิด EpiWeave สำหรับ Group จะหยุด ingest และการนำมาใช้ในบริบทของ Agent ส่วนการเผยแพร่ไปคลังความรู้ร่วมยังต้องผ่านการอนุมัติตามนโยบายเดิม

`GET /api/groups/{gid}/knowledge/observations` ตอบกลับ `observations` สำหรับ Git แบบเดิม และ `processes` สำหรับ Test/Build โดยมี `source.startActionId` และ `source.endActionId` เมื่อมีหลักฐานสิ้นสุด

### ค้นหลักฐานย้อนหลังและดูบันทึกล่าสุด

ใน **Workspace → Knowledge** เลือก **ประวัติ** หรือ **ล่าสุดที่บันทึก** พร้อมกรอง `Git status`, `Git commit`, `Test`, `Build` และค้นจากรหัส Repository แบบแฮชอย่างน้อย 8 ตัวอักษรได้ บันทึกจาก Group อื่นจะไม่ปรากฏ และการปิด Plugin สำหรับ Group จะไม่ทำให้ข้อมูลเดิมถูกเผยแพร่ข้าม Group

`GET /api/groups/{gid}/knowledge/observations` รองรับ `view=history|latest`, `kind=all|git_status|git_commit|test|build`, `repo=<8–64 hexadecimal characters>`, `status=all|started|passed|failed|terminated` (สำหรับ Test/Build) และ `limit=1..100`. ค่าปริยายยังเป็น History 30 รายการต่อประเภทเพื่อไม่ทำลาย Client เดิม. History สามารถเลื่อนย้อนหลังด้วย `beforeGit` และ `beforeProcess` จาก `next.git` / `next.process` ที่ API คืนมา (opaque encrypted cursor ใช้ได้เฉพาะ Group และ Core instance เดิม; หาก Core รีสตาร์ตให้เริ่มการค้นใหม่). ไม่เผยแพร่ global row sequence ที่อาจบอกกิจกรรมของ Group อื่น

**ล่าสุดที่บันทึก** หมายถึงรายการที่บันทึกล่าสุดต่อ Repository และชนิด ไม่ใช่สถานะ Git/Process ปัจจุบันที่ Core ตรวจสอบสด หากข้อมูลใหม่ขัดกับข้อมูลเก่าให้รักษาหลักฐานประวัติและเวลาต้นทาง ไม่ยกระดับเป็นข้อเท็จจริงที่ตรวจสอบ ณ ปัจจุบันโดยพลการ

## Group Continuity และความแม่นยำ

Nori บันทึก excerpt ของข้อความผู้ใช้และคำตอบ **หลัง Chat สำเร็จ** ลง Group อย่างอะตอมมิกและมี Message IDs อ้างอิง จากนั้นสามารถใช้ Ollama ปรับสรุปความคืบหน้าเพิ่มเติมแบบ Tool-free **เมื่อไม่มี Durable Task ค้างในกลุ่ม** โดยการสรุป AI อยู่หลังการสนทนาและไม่เปลี่ยน Task/Tool permissions

- เก็บการสนทนาล่าสุดสูงสุด 12 ช่วงใน Group Continuity; ไม่ได้ย้าย Transcript ทั้งหมดมาเก็บถาวร
- ถ้า Ollama ทำสรุปไม่สำเร็จ จะยังมี excerpt ที่บันทึกไว้และความจำ/Task ระดับ Group
- Source Message ID จาก Session ที่ถูกลบเป็นร่องรอยอ้างอิงเดิม ไม่ได้หมายความว่า Transcript ต้นฉบับยังเปิดอ่านได้
- คำตอบของ AI ไม่ใช่หลักฐาน Tool สำเร็จ; ความคืบหน้าแบบยืนยันต้องดู Durable Task/Tool audit
- การลบ Session คือการลบ **Transcript ต้นฉบับ**; หากต้องการเก็บข้อความทั้งหมดไว้ตรวจย้อนหลัง ควรสำรองหรือ Export ก่อนลบ ไม่ควรถือว่า Group Continuity แทน Transcript ฉบับเต็ม
- Memory ของโปรไฟล์เป็นระบบแยกต่างหาก; **Profile Memory เรียนรู้อัตโนมัติโดยไม่ต้องอนุมัติทีละรายการ** ตามค่าตั้งต้นเดิม
- OngoingUnderstanding แยกจาก Group Continuity และสามารถเก็บหลักฐาน/Revision ขนาดยาวกว่า
- งานที่มี Tool Effects ที่ไม่แน่นอนยังต้องตรวจสอบก่อนดำเนินต่อ ไม่ให้ AI เรียกซ้ำโดยพลการ

## Migration / API

Nori สามารถอ่านข้อมูล Group เก่าที่ยังไม่มี `workspace.json`: จะสร้าง Workspace Policy ครั้งเดียวจาก Session ที่อัปเดตล่าสุด (หากมี). **SessionGroup ที่ไม่มี Session อยู่แล้วจะใช้ค่าเริ่มต้น** เพราะไม่สามารถกู้ค่าที่เคยเก็บเฉพาะ Session ที่ถูกลบไปก่อนอัปเกรดได้. ไม่มีการสร้าง SessionGroup ที่ผู้ใช้เคยลบขึ้นใหม่

- `POST /api/chat/session` → เปิด Session สำหรับข้อความแรก รับ `model` และ `groupId` ถ้ามีกลุ่มที่เลือก เมื่อไม่มี Group จะเปิด Workspace เริ่มต้น หาก Client ยังแสดงหน้าเปล่าแต่มี Group แล้ว ให้เลือกกลุ่มก่อนส่ง
- `GET /api/groups/{gid}/understanding/work-checkpoints` → ดูบันทึกงานอัตโนมัติและสถานะการเปิดใช้งานของกลุ่ม
- `GET /api/groups/{gid}/workspace` → `{workspace,continuity}`
- `PUT /api/groups/{gid}/workspace` → กำหนด `expectedRevision` และ `model,useTools,thinkMode,contextWindow,agentRules`
- การตั้งค่า Model/Thinking/Tools/Context จากหน้า Chat หรือ API Session เดิมจะซิงก์เป็น **ค่า Group** เพื่อรองรับ Client เก่า; การเปลี่ยน Session จึงไม่ทำให้ค่ากลับเป็นของแต่ละหน้าต่างอีก
- `GET/PUT /api/groups/{gid}/sessions/{sid}/auto-rollover` ยังเข้ากันได้กับ Client เก่า แต่การกำหนดค่าเป็น **Group Policy** ร่วมกัน
- การเปลี่ยน Group Policy ใช้ Revision กันการบันทึกจากหน้าเว็บที่ข้อมูลเก่า และปฏิเสธการเปลี่ยนระหว่าง Group มี Chat/Rollover ทำงานอยู่

## การทดสอบ
- `node --test tests/group-workspace.test.js tests/group-permissions.test.js tests/workspace-knowledge-query.test.js tests/process-knowledge-observer.test.js`
- `node tests/live-managed-process-evidence-smoke.js` — ทดสอบกับ **LocalComputer MCP จริง** ในโฟลเดอร์จำลองใต้ `dist/` โดยรัน Test จริง 1 ครั้งแล้วตรวจว่าการติดตามใช้ read-only Tool Receipt และไม่รันซ้ำ (ต้องมี dependency ของ Plugin)
- `node tests/live-chat-first-ui-smoke.js`
- `node tests/live-group-workspace-ui-smoke.js`
- `node tests/live-group-plugin-permissions-ui-smoke.js`
- `powershell -ExecutionPolicy Bypass -File scripts/Test-Portable-Relocation.ps1`

มี Regression แบบ **สร้าง 2 Session → ตั้งค่า Group → บันทึกความคืบหน้า → ลบทุก Session → เปิด Store ใหม่ → สร้าง Session ใหม่ → เช็กกฎ/สิทธิ์/Tasks/Continuity/การแยกกลุ่ม** รวม UI บน Chromium และ Portable ที่ย้ายตำแหน่งจริง