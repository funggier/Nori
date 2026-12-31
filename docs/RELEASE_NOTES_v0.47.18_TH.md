# Nori v0.47.18 - Native Creative & Document Engine

## Nori Document Engine
- ใช้ระบบเดียวกันผ่านเครื่องมือ LocalComputer เดิม read_text_file, write_file, edit_file โดยเพิ่ม mode inspect/range/find และ range edit ที่อ้าง revision; ไม่เพิ่มชื่อเครื่องมือซ้ำซ้อน.
- 1-based line / UTF-16 column แบบ Monaco, สิ้นสุด range แบบ exclusive, อ่านแบบมีขอบเขต/หน้า ไม่ต้องส่งข้อความเดิมซ้ำตอนแก้ด้วยตำแหน่งที่มี revision SHA-256 ตรงกัน.
- แก้หลายตำแหน่งบน snapshot เดียว ไม่ให้ overlap หรือแยก surrogate pair; คง BOM, UTF-8, CRLF/LF, final newline และ mixed line endings ในส่วนที่ไม่ได้แก้, ตรวจ stale ก่อน atomic replace และอ่านกลับ SHA-256.
- ผ่าน broker, permission, effect journal และ Workspace Resource Map เดิม. schema เดิมยังเรียกได้แบบเดิมและรองรับตัวเลือกเพิ่ม; เครื่องมือไฟล์ทั่วไปยังใช้ได้ครบ.
- Monaco ใน Chat ยังอ่านและคัดลอกเฉพาะโค้ด/สิ่งที่ Nori ส่งให้ผู้ใช้ ไม่สร้างระบบแก้ไขเอกสารร่วมกันหรือส่งไฟล์ภายในมาทุกครั้ง.
- การเปรียบเทียบ fixture แก้ 200 บรรทัดผลลัพธ์ byte ตรงกัน: legacy exact-anchor argument 5,564 bytes, document range argument 218 bytes (ลดประมาณ 96% เฉพาะคำสั่งนี้ ไม่ใช่ตัวเลขโควต้าหรือ token ทั้งระบบ). แกนหลักยังเข้าถึงต้นฉบับและข้อมูลเต็มได้เมื่อจำเป็น.

## Krita Native Drawing
- ตรวจและติดตั้ง static Python module ใน Krita ที่ผู้ใช้ระบุ โดยไม่ overwrite module ต่างเนื้อหา. เครื่องมือ creative_krita_status/install_bridge/draw_document/job_status/cancel_job ใช้ Nori Core เดียวกันทั้ง provider native และ ChatGPT-MCP.
- วาด SVG layer ผ่าน Krita native API ในงาน background ที่ Nori เป็นเจ้าของ process tree; ไม่ใช้เมาส์และคีย์บอร์ดของผู้ใช้. ใช้รูปทรง vector local (ไม่ allow arbitrary Python, script/external SVG resource). ส่งออก PNG และ OpenRaster จาก actual native pixel projections; Krita batch export KRA และ PSD, ตรวจ dimensions, layer count และ SHA-256 ก่อน publish โฟลเดอร์ใหม่.
- KRA/PSD รักษาเลเยอร์ raster ที่แก้ต่อได้; SVG ต้นฉบับแยกอยู่ Source. ไม่อ้างว่า vector nodes ใน KRA ยังคงเป็น vector หลังแปลงผ่าน ORA. ฟังก์ชัน Krita GUI ทั้งหมดยังไม่ได้เปิดให้ควบคุม เช่น freehand brush แบบ native UI และแก้ไฟล์ KRA ที่เปิดอยู่; ไม่รบกวนผู้ใช้. ใช้ Clip Studio Paint connector เดิมสำหรับเปิด PSD หรือ guarded foreground operations.
- Job admission ไม่ใช่ completion; status poll อ่าน receipt ของ Session ที่ตรง scope, cancel เฉพาะ process tree ของงาน, ไม่มีการ overwrite output เดิม, recover ตรวจ exact published digests ไม่ replay งาน. Stop-Nori ปิด owned processes เท่านั้น.

## UI
- SessionGroup · Subagent model execution คือ policy เลือกโมเดลของ Subagent (Single shared native model / Parallel independent models).
- Main & Subagent Generation Scheduler คือ physical generation queue ระดับระบบ. Provider parallel และ capacity เป็นการอนุญาตให้ต่างโมเดล/Provider ประมวลผลพร้อมกันเมื่อทรัพยากรและ provider รองรับ. Model เดียวกันยังเข้า queue; ChatGPT-MCP external Main ไม่ใช้ native model slot.
- ไม่มีการเปลี่ยนค่า scheduler ของผู้ใช้โดยอัตโนมัติ.

## หลักฐานจริงบนเครื่องผู้ใช้
- Krita 5.3.5: 640x360 ผลงานทดสอบเกาะลอย, 2 เลเยอร์, PNG/ORA/KRA/PSD ผ่าน actual native app และ Windows Job Object; ตรวจ KRA XML, PSD layer count, dimensions และ SHA-256; reject SVG image/external ref; ไม่เปิดหน้าต่างวาดหรือใช้ mouse.
- Document Engine ทดสอบ Thai/emoji, UTF-8 BOM, mixed line endings, stale/overlap rejection, actual LocalComputer broker, read/write permission, verified readback. ไม่ใช้ quota Astra เพิ่ม.