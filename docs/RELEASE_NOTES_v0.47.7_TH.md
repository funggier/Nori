# Nori v0.47.7 - NoriWorking and Independent Navigation

## สิ่งที่เปลี่ยน
- เปลี่ยน "งานของ Nori" เป็น **NoriWorking**: ปุ่มอยู่ข้าง NoriCortex บนแถบ Chat, แผงเต็มความสูงติดกับ Chat และ NoriCortex ตามภาพตัวอย่างที่ผู้ใช้จัดวาง. เปิด ปิด และลากขอบปรับความกว้างแยกกัน (รวม keyboard), จำความกว้าง. เมื่อจอไม่กว้างพอ สลับแผงแทนการบีบ Chat จนใช้ไม่ได้; NoriWorking แสดงทับเฉพาะพื้นที่บทสนทนา ไม่บังแถบด้านบนและปุ่ม Send/Pause. Activity ใน Cortex เปิด NoriWorking โดยไม่ปิด Cortex เมื่อจอกว้าง. ใช้ history และสถานะเดิมของ Session ไม่คัดลอกข้อมูล.
- ใช้ปุ่ม × ด้านบนเป็นทางออกเดียวสำหรับแผงและหน้าต่างทั่วไป ไม่แสดงปุ่มปิดซ้ำด้านล่าง; คงปุ่มบันทึกและปุ่มดำเนินการเฉพาะที่จำเป็น.
- ผู้ใช้สามารถดู Session/SessionGroup อื่นและเปิด Settings, Files, Cortex ฯลฯ ระหว่าง Core ประมวลผล. การเปลี่ยน view ไม่ยกเลิกหรือส่งงานใหม่ และอาศัย ticket ที่ Core รับแล้วแม้ SSE start ยังไม่มา. เมื่อกลับสู่ Session เดิม โหลดข้อมูลและสถานะ ticket จริง. ก่อน Core รับข้อความหรือระหว่าง staging/คำสั่งควบคุมที่ยังไม่ยืนยัน ยังคงป้องกันการทิ้ง input/แก้ผิด Session. Legacy Group ยังคงการรับงานแบบ exclusive เดิม แต่เปิดดู Session อื่นได้.
- Model Scheduler แยกตาม Provider + Model: Model เดียวกันเข้าคิว ไม่กินช่องพร้อมกันอีก; โมเดลอื่นหรือ Provider อื่นรันได้เมื่อช่องว่างและนโยบาย SessionGroup อนุญาต. แสดงเหตุผลรอคิวจริง. ค่าเริ่มต้น Single ยังเหมือนเดิม; เปิด Settings > Model Scheduler > Provider parallel และกำหนด capacity ให้เหมาะกับ RAM/VRAM; Group แบบ Single ยังคงสืบทอดโมเดลเดิม. สำหรับโมเดลต่างกันภายใน Group ให้ตั้ง Parallel. การรับงานเข้าคิวไม่ใช่การรับประกันว่า Provider จะประมวลผลพร้อมกัน.
- กล่อง Model Round และ Auxiliary (Understanding Analysis / Consolidation) แสดง duration, Input/Output, Requests/Retries, Cached/Reasoning และ native provider timings เมื่อมีค่าจริง. ไม่เพิ่มการเรียกโมเดลสำหรับ telemetry. ใต้คำตอบเหลือ Nori · model · เวลารวมทั้งหมดเท่านั้น (ยังมีปุ่มดูกิจกรรม). เก็บข้อมูลเดิมใน Core และแสดงย้อนหลังได้.
- คง NoriComputer Live Browser และ UtilityScripts/iGPU ของ v0.47.6, Portable และ Stop-Nori; ไม่เปลี่ยน Runtime หรือ release เก่า.

- โลโก้ Nori ใหม่เป็นภาพ wordmark ริบบิ้นสีเงินขาวบนพื้นโปร่งใส (PNG) ข้างข้อความ Understanding-Driven Agent, ใช้เหมือนกันใน Sidebar และหน้า Chat ว่าง ไม่มีชื่อ Nori ซ้ำหรือกรอบสัญลักษณ์ の เดิม. งานภาพใหม่ ไม่คัดลอกโลโก้ AuralWeave.

## การทดสอบ
Source, CI และ Portable แบบย้ายไปโฟลเดอร์จริง; Chromium ใช้ข้อมูลจำลองและ Provider fixture เพื่อทดสอบเงื่อนไขขณะงานกำลังรัน, ไม่ยิง Ollama จริงหรือเปลี่ยนโมเดลของผู้ใช้. ตรวจรายละเอียด qualification และ SHA-256 ใน GitHub Release.
