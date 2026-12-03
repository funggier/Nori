# Nori v0.22.0 — Opt-in Automatic Safe Context Rollover

## ใหม่
- ให้ผู้ใช้เปิด Automatic Safe Rollover ราย Session เอง (ค่าเริ่มต้น OFF) และยืนยันล่วงหน้าเป็นครั้งเดียว
- ตรวจ Native Prompt Tokens ที่ Ollama รายงาน **หลัง Chat สำเร็จ**; เมื่อ >=85% ของ Context Window ที่กำหนด และไม่มี Durable Tasks/Agent Tool Activity/การเปลี่ยนแปลงต้นทาง → สร้าง Summary แบบ Tool-free แล้วต่อใน Session ใหม่
- Core ทำงานหลังส่งข้อความสำเร็จโดยไม่ต้องเปิดหน้าเว็บค้าง (ฝั่ง UI ตรวจสถานะและเปิด Session ใหม่เมื่อเสร็จ)
- รักษาความต่อเนื่องของการเปิดโหมดใน Session ที่ส่งต่อ แต่ปิดอัตโนมัติใน Session ต้นทาง; รองรับปิดโหมดเพื่อหยุดงานที่กำลังสรุป
- ป้องกัน Replay ของ Task/Tool/Approval, ต้านการใช้ Draft ซ้ำ, ตรวจ Message ID/Context/Config Revision, ไม่มี Background Retry เมื่อรีสตาร์ต
- แยก `model_generated_opt_in_auto` จาก Rollover ที่ผู้ใช้ตรวจและยืนยันทีละรายการ
- Automatic Profile Memory (no-review) และ EpiWeave import (operator-reviewed) ยังคงแยกกัน

## กฎที่ตั้งใจจำกัด
ไม่อนุญาตใน Session ที่มี Tool History, กลุ่มที่มี Durable Tasks, ไม่ตั้ง Context Window, ไม่มี Ollama Native Prompt Usage, หรือข้อมูลต้นทางเปลี่ยน. ไม่ใช้ค่าประมาณ UTF-8 เป็นตัวสั่งเริ่ม Rollover. ผลสรุปโดย AI ยังไม่ใช่ข้อเท็จจริงที่ยืนยัน.

## ทดสอบ
Node automated regression; Chromium real opt-in and auto switch; real Ollama qwen3.5:4b synthetic summary; relocated Windows Portable ZIP and legacy features. อ่านคู่มือ docs/AUTO_SAFE_ROLLOVER_TH.md
