# การปิด Nori ก่อนย้ายหรือลบ Portable

Nori Portable สามารถ ZIP, ย้าย หรือลบโฟลเดอร์ได้หลังจากปิด Nori Core, Process Tree, ChatGPT-MCP Tunnel และ Process startup ที่ Nori เป็นเจ้าของทั้งหมดเรียบร้อยแล้ว

## ขั้นตอน

1. เปิดโฟลเดอร์ Nori Portable
2. รัน `Stop-Nori.cmd`
3. รอจน Stop แสดง `STOPPED successfully` และยืนยันว่าไม่มี Nori-owned Process หรือ Runtime marker ค้าง รวมถึง Tunnel ที่แยก Process ออกจาก Core
4. ตรวจว่า Port ที่ Nori เป็นเจ้าของถูกปล่อยแล้ว
5. จากนั้นจึง ZIP, ย้าย หรือ ลบโฟลเดอร์ Portable ได้

Stop จะปิด Runtime อย่างเป็นลำดับก่อน ได้แก่ HTTP Server, Browser Contexts, Plugin Brokers และบริการย่อยที่ Nori จัดการ จากนั้นหยุด ChatGPT-MCP Tunnel ที่ตรงกับ Executable และ Profile ของ Installation นี้ รวมถึง PowerShell startup launcher ที่อาจยังเริ่ม Tunnel อยู่ หาก Core ปิดไปก่อนแล้ว Stop จะยังตรวจและปิด Tunnel ที่เหลืออยู่ พร้อมล้างเฉพาะ Runtime markers ที่ยืนยันว่าเป็นของ Installation นี้ หากการปิดแบบปกติไม่สำเร็จ จะใช้ Process Tree Fallback โดยตรวจ PID และ Creation Time ก่อนหยุด Process เพื่อหลีกเลี่ยงการปิดโปรแกรมอื่น

## สิ่งที่ Stop จะไม่ปิด

- Ollama ทั้ง Local และ Remote
- Chrome/Browser Profile ที่ Nori ไม่ได้เป็นเจ้าของ
- โปรแกรมภายนอกที่ผู้ใช้เปิดเองและไม่ได้อยู่ใต้ Process Tree ที่ Nori เป็นเจ้าของ
- MCP หรือ Service ที่ไม่ได้อยู่ใต้ Process Tree ของ Nori

## ข้อมูลผู้ใช้

โดยค่าเริ่มต้น Nori เก็บข้อมูลไว้ใน `Data/` ภายใน Portable Folder

- หากต้องการ **ย้ายเครื่องหรือย้ายตำแหน่ง** ให้ย้ายทั้งโฟลเดอร์ Portable รวม `Data/` ไปด้วย
- หากต้องการ **ลบโปรแกรมและข้อมูลทั้งหมด** ให้ลบทั้งโฟลเดอร์หลัง Stop สำเร็จ
- หากต้องการลบเฉพาะโปรแกรมแต่เก็บข้อมูลไว้ ให้สำรอง `Data/` ไปยังตำแหน่งอื่นก่อนลบ Portable Folder
- หากตั้ง `NORI_DATA_DIR` ให้ชี้ไปยังตำแหน่งภายนอก ข้อมูลนั้นจะไม่ถูกลบเมื่อผู้ใช้ลบ Portable Folder

ก่อนลบ Lifecycle State, Stop จะตรวจ PID และ Creation Time ของ Process ที่บันทึกไว้ซ้ำ และตรวจ Listener ของ Port ที่บันทึกใน Lifecycle State อีกครั้ง หาก Port ถูก Process อื่นยึดหลัง Nori ปิดแล้ว Stop จะแจ้งเตือนแต่จะไม่ปิด Process นั้น

Stop จะลบเฉพาะ Lifecycle State, Tunnel PID/State/Health markers และ MCP loopback marker ที่ยืนยันว่าเป็นของ Nori และปิดแล้ว ไม่ลบ `Data/`, Credentials, Knowledge หรือ Memory ของผู้ใช้

เมื่อ ZIP แล้ว Extract บนเครื่องและ Windows account เดิม Nori จะตรวจและ re-harden ACL ของ DPAPI Credential ก่อนถอดรหัส แต่ DPAPI CurrentUser ยังผูกกับ Windows account/machine เดิม หากย้ายไปอีกเครื่องหรือ Windows account ต้องตั้งค่า Runtime API key ใหม่
