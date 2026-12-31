# UtilityScripts — Ollama Server (Windows)

ตั้งค่าที่ **Settings → Generation Process Scheduler** ของ Nori installation ที่ต้องการ: Ollama capacity และ Ollama maximum simultaneous requests per model (ค่าเริ่มต้น 1). สคริปต์อ่าน per-model parallel จาก Data/Global/model-providers.json โดยอัตโนมัติ (รองรับ NORI_DATA_DIR จาก Config/Local.cmd).

- `Restart-Ollama-Parallel.cmd`: Start หรือ Restart ด้วยค่าจาก Settings; คงค่า iGPU ตาม environment เดิม
- `Start-Ollama-Parallel-Off.cmd`: Start/Restart โดยบังคับ OLLAMA_NUM_PARALLEL=1 ไม่เปลี่ยน Settings ของ Nori
- `Start-Ollama-iGPU-On.cmd`: Start/Restart ตั้ง OLLAMA_IGPU_ENABLE=1 และ OLLAMA_VULKAN=1 พร้อมค่า Parallel จาก Settings
- `Start-Ollama-iGPU-Off.cmd`: Start/Restart ตั้งสองค่านี้เป็น 0 พร้อมค่า Parallel จาก Settings; ไม่ปิด CUDA/ROCm โดยตรง
- `Stop-Ollama.cmd`: หยุด Ollama Server เฉพาะ local listener ที่ตรวจ executable และ PID ได้จริง

Restart จะยุติคำขอของ Ollama ที่กำลังดำเนินงานจากทุกโปรแกรม จึงควรหยุดงานก่อนกดเอง. หากพอร์ตถูกโปรแกรมอื่นถือครอง หรือไม่สามารถตรวจ identity ได้ จะไม่หยุดโปรเซสใด. สคริปต์ใช้ค่าเฉพาะโปรเซสที่เปิดเอง ไม่แก้ Environment Variables ของ Windows และไม่ตั้ง OLLAMA_MAX_LOADED_MODELS. ค่า Host, โมเดลและตำแหน่งโมเดลเดิมคงอยู่. Stop-Nori.cmd ยังไม่หยุด Ollama ภายนอก

เมื่อใช้ Ollama เครื่องอื่น ให้นำวิธีตั้ง OLLAMA_NUM_PARALLEL ไปใช้กับ server เครื่องนั้นเอง. Nori ไม่เปลี่ยนค่า environment ของ remote server.

ใช้ `ollama ps` ดูโมเดลที่โหลดและ PROCESSOR. การเปิด iGPU/Vulkan ไม่รับประกันว่า hardware/backend รองรับ; อาจใช้ RAM ร่วมกับ CPU. สำหรับการจำกัด thread ของ Ollama ที่ Nori ส่งคำขอ ให้ใช้ NORI_OLLAMA_NUM_THREAD ใน Config/Local.cmd เหมือนเดิม.
