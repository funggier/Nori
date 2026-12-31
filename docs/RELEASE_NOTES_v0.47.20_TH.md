# Nori v0.47.20 — Optional Ollama Model Residency Limit (Stable)

วันที่ 31 ธันวาคม 2026

## การเปลี่ยนแปลง

- เพิ่ม `UtilityScripts/Start-Ollama-MaxLoadedModels-On.cmd` เพื่อ Start/Restart Ollama พร้อม `OLLAMA_MAX_LOADED_MODELS=3` เฉพาะ process ที่เริ่มใหม่
- เพิ่ม `UtilityScripts/Start-Ollama-MaxLoadedModels-Off.cmd` เพื่อ Start/Restart โดยล้างตัวแปรดังกล่าวออกจาก process ใหม่และคืนค่าเริ่มต้นของ Ollama ไม่ใช่การตั้งเป็นศูนย์หรือเปลี่ยนค่า Windows
- ใช้ตัวตรวจสอบ local listener, executable, PID และ creation time เดียวกับ launcher v0.47.19; ไม่หยุดโปรแกรมอื่นหรือ server ระยะไกล และมี Pause ให้ดูผล
- คง `OLLAMA_NUM_PARALLEL` ตาม Nori Settings, ค่า Host และ environment อื่นตามเดิม; ไม่มีการบังคับจำกัดจำนวนโมเดลใน Core หรือการตั้งค่าเริ่มต้น
- เป็นการอัปเดต UtilityScripts เท่านั้น; ระบบ 1/2/3 บทบาทของ v0.47.19 คงเดิม และยังไม่รองรับ Realtime Voice

จำนวนโมเดลที่โหลดอยู่จริงขึ้นกับหน่วยความจำและ backend ใช้ `ollama ps` ตรวจหลังเปิดโมเดล แม้กำหนดสูงสุด 3 ก็ไม่ได้รับประกันว่าจะโหลดได้ครบทุกตัว ควรหยุดงานที่กำลังทำอยู่ก่อน Restart Ollama.

อัปเกรดตามปกติ: ปิด Nori รุ่นเดิมด้วย Stop-Nori.cmd, แตกไฟล์รุ่นใหม่, สำรองและคัดลอก Data ไปยังรุ่นใหม่ แล้วเปิด Start-Nori.cmd. เก็บรุ่นก่อนหน้าไว้เป็น backup.
