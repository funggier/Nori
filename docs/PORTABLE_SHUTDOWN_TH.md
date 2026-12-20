# การปิด Nori ก่อนย้ายหรือลบ Portable

Nori Portable สามารถย้ายหรือลบโฟลเดอร์ได้หลังจากปิด Core และ Process ลูกที่ Nori เป็นเจ้าของเรียบร้อยแล้ว

## ขั้นตอน

1. เปิดโฟลเดอร์ Nori Portable
2. รัน `Stop-Nori.cmd`
3. รอจนแสดง `STOPPED successfully`
4. รอจน Stop ยืนยันว่า Port ของ Nori ถูกปล่อย และไม่มี Process ที่ Nori เป็นเจ้าของเหลืออยู่
5. จากนั้นจึงย้ายหรือ ลบโฟลเดอร์ Portable ได้

Stop จะพยายามปิด Runtime อย่างเป็นลำดับก่อน ได้แก่ HTTP Server, Browser Contexts, Plugin Brokers และบริการย่อยที่ Nori จัดการ หากการปิดแบบปกติไม่สำเร็จ จะใช้ Process Tree Fallback โดยตรวจ PID และ Creation Time ก่อนหยุด Process เพื่อหลีกเลี่ยงการปิดโปรแกรมอื่น

## สิ่งที่ Stop จะไม่ปิด

- Ollama ทั้ง Local และ Remote
- Chrome/Browser Profile ที่ Nori ไม่ได้เป็นเจ้าของ
- Blender, Unity, Godot และโปรแกรมภายนอกอื่น
- MCP หรือ Service ที่ไม่ได้อยู่ใต้ Process Tree ของ Nori

## ข้อมูลผู้ใช้

โดยค่าเริ่มต้น Nori เก็บข้อมูลไว้ใน `Data/` ภายใน Portable Folder

- หากต้องการ **ย้ายเครื่องหรือย้ายตำแหน่ง** ให้ย้ายทั้งโฟลเดอร์ Portable รวม `Data/` ไปด้วย
- หากต้องการ **ลบโปรแกรมและข้อมูลทั้งหมด** ให้ลบทั้งโฟลเดอร์หลัง Stop สำเร็จ
- หากต้องการลบเฉพาะโปรแกรมแต่เก็บข้อมูลไว้ ให้สำรอง `Data/` ไปยังตำแหน่งอื่นก่อนลบ Portable Folder
- หากตั้ง `NORI_DATA_DIR` ให้ชี้ไปยังตำแหน่งภายนอก ข้อมูลนั้นจะไม่ถูกลบเมื่อผู้ใช้ลบ Portable Folder

ก่อนลบ Lifecycle State, Stop จะตรวจ PID และ Creation Time ของ Process ที่บันทึกไว้ซ้ำ และตรวจ Listener ของ Port ที่บันทึกใน Lifecycle State อีกครั้ง หาก Port ถูก Process อื่นยึดหลัง Nori ปิดแล้ว Stop จะแจ้งเตือนแต่จะไม่ปิด Process นั้น

Stop จะลบเฉพาะ Lifecycle State ของ Process ที่ปิดแล้ว ไม่ลบ `Data/`, Credentials, Knowledge หรือ Memory ของผู้ใช้
