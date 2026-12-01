# Nori — Decision Log

วันที่เริ่มต้น: 2026-12-01

## ยืนยันจากบทสนทนา
- ชื่อโครงการ: **Nori**
- ที่เก็บบนเครื่อง: `T:\Space\Projects\ProjectsAI\Nori`
- แนวทาง: สร้าง Agent ใหม่แบบ minimal core และ modular extensions แทนการดัดแปลง Agent สำเร็จรูปเป็นฐาน
- ต้องเป็น **Model-Agnostic**; ไม่ฝึก AI Model จากศูนย์เพื่อเริ่มต้น
- เริ่มทดลองจาก **Session Group** และความต่อเนื่องข้าม Context/Session โดยอาศัย **OngoingUnderstanding** สำหรับความเข้าใจที่สังเคราะห์แล้ว
- แยก Persistent Understanding จาก Durable Execution State
- แนวคิด ROAS และ Autonomous Research เป็นเป้าหมายอนาคต ไม่ใช่งานที่เปิดใช้งานตอนเตรียม Repo
- ยังไม่เริ่ม Implement Agent ในขั้นเตรียมโครงการนี้

## ยังไม่ตัดสินใจ
- ภาษาโปรแกรมและ Toolchain
- รูปแบบ UI/CLI/Web
- Storage engine และ schema รุ่นแรก
- Model providers และ API contract ที่รองรับในรุ่นแรก
- License
- Versioning/Release policy

## ข้อสังเกต
- งานนี้ควร portable/relocatable และออกแบบเป็น modular ตามความเหมาะสม
- หากมีข้อจำกัดที่ทำให้บางส่วนย้ายเครื่องไม่ได้หรือไม่เหมาะกับ module ให้ระบุข้อยกเว้นก่อนลงมือพัฒนา
