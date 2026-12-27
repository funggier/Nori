# UtilityScripts: เปิด Ollama แบบเลือก iGPU

ใช้กับ Ollama ที่ติดตั้งอยู่บน Windows และไม่ต้องติดตั้งโปรแกรมเพิ่มเติม

1. หยุดงาน Nori ที่กำลังใช้โมเดลให้เรียบร้อย แล้ว Quit Ollama ตัวเดิมจาก System Tray/หน้าต่าง Server.
2. ดับเบิลคลิกไฟล์ใดไฟล์หนึ่ง:
   - **Start-Ollama-iGPU-On.cmd** เปิดการใช้ iGPU และ Vulkan ด้วย `OLLAMA_IGPU_ENABLE=1`, `OLLAMA_VULKAN=1`.
   - **Start-Ollama-iGPU-Off.cmd** ปิด iGPU และ Vulkan ด้วยค่า `0` ทั้งคู่; ไม่ได้เปลี่ยนการตั้งค่า CUDA/ROCm ของการ์ดจออื่น.
3. Script เปิด Ollama Server ด้วย `ollama serve` ให้ทันที ไม่ต้องเปิด Ollama ซ้ำ. เปิด Nori ตามปกติ. ตัวแปรเดิมของ Ollama เช่นตำแหน่งโมเดล, host/port, keep-alive ยังคงสืบทอดจาก Windows.
4. ทดสอบใน CMD อีกหน้าต่าง: `ollama run qwen3.5:2b` แล้ว `ollama ps` เพื่อดู PROCESSOR. การเปิด flag ไม่ได้รับประกันว่าการ์ดจอ/driver จะรองรับ หรือจะเร็วกว่า CPU.
5. เมื่อไม่มีงาน Nori ใช้ Ollama แล้ว สามารถกด Ctrl+C ที่หน้าต่าง Server เพื่อหยุด. เลือกอีก Script ได้ในรอบถัดไป.

ทั้งสอง Script ตรวจด้วย `ollama ps` ก่อนเปิด Server ถ้าพบว่า endpoint ที่กำหนดตอบอยู่แล้วจะแจ้งและไม่หยุด/เปลี่ยนแปลง Ollama เดิม. มี pause เมื่อจบ/เกิดข้อผิดพลาดให้ผู้ใช้อ่านข้อความได้ (การทดสอบอัตโนมัติใช้ `--no-pause`). ตัวแปรทั้งหมดใช้เฉพาะ Server process ที่เปิดจาก Script นั้น ไม่เขียน Environment Variables ถาวร. หากต้องการให้ Ollama เลือก backend ตามปกติ ให้เริ่มจากโปรแกรม Ollama เดิมตามวิธีปกติ.

หมายเหตุ: iGPU ใช้ RAM ร่วมกับ CPU; เลือกโมเดลขนาดเล็กเพื่อทดสอบก่อน. จำนวน CPU threads ของการเรียกโมเดลจาก Nori แยกต่างหาก กำหนด `NORI_OLLAMA_NUM_THREAD` ใน Config/Local.cmd ได้.
