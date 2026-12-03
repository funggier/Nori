# Nori v0.21.0 — Safe Context Rollover

## ความสามารถใหม่
- ระบบแนะนำการเตรียม Rollover เมื่อการใช้ Context Window ที่ร้องขออยู่ใกล้ 80% โดยใช้ Ollama prompt usage เมื่อมี หรือประมาณจาก UTF-8 bytes ที่ไม่ใช่ Tokenizer จริง
- **Generate Rollover Draft (Ollama)** ช่วยสรุปความคืบหน้าและสิ่งที่ไม่แน่ใจ พร้อม Source Message IDs จาก Session เดิม โดยไม่เรียก Tool
- Preview อายุ 10 นาที ใช้ครั้งเดียว ตรวจแหล่งข้อความ/สถานะ Session/เป้าหมาย Group/Task revision ใหม่ก่อนยืนยัน
- เมื่อผู้ใช้ตรวจและยืนยันแล้ว Core จึงสร้าง Session ใหม่ที่ว่างและเชื่อม Durable Task เดิมเฉพาะเมื่อมีสถานะ planned/paused และไม่มี Action uncertain
- ไม่คัดลอกหรือสั่ง Tools เดิมซ้ำ และไม่เปลี่ยน Permission/EpiWeave/Global Memory จากการสรุป
- จำกัดรูปแบบข้อมูลส่วนบุคคลที่โมเดลสร้างขึ้นผ่านตัวกรองเบื้องต้น
- Handoff แบบเดิมที่ผู้ใช้เขียนสรุปเองยังใช้งานได้; ปรับข้อความใน System Prompt ให้เห็นชัดว่าข้อมูล Draft โดย AI ไม่ใช่หลักฐานยืนยันผลสำเร็จ

## ข้อจำกัด
การเปลี่ยน Session ในรุ่นนี้ต้องกดยืนยัน เนื่องจาก AI-generated summary อาจคลาดเคลื่อนและ Task ที่มี Tool Effects ต้องมนุษย์กำกับ นี่คือ **AI-assisted safe rollover**, ยังไม่ใช่การย้าย Session แบบ unattended/ไม่มีการอนุมัติ

## การทดสอบ
ชุดทดสอบ Node.js, Chromium UI (ใหม่และ Legacy), Ollama qwen3.5:4b จริง, Windows Portable ZIP ย้ายโฟลเดอร์, ระบบ Revision/Task/Auto Memory เดิม
