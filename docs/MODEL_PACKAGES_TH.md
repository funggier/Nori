# Model Package Manager — LocalPython / LocalONNX

ผู้ใช้ติดตั้งโมเดลตามประเภท runtime จาก Settings > LocalPython Models / LocalONNX Models แยกจาก Voice Input. Nori ไม่มี model weights ติดมากับโปรแกรมหลัก ผู้ใช้ดาวน์โหลดแพ็กเกจจาก repo โมเดลรายตัว หรือสร้างแพ็กเกจเองได้

## LocalPython (.lpmodel)
- รับ Universal V4 STT payload จาก VoxWeaveSTT เดิมด้วยนามสกุลใหม่ .lpmodel โดยไม่เปลี่ยน bytes ของแพ็กเกจเดิม. Python 3.11 + uv ที่ตรวจ manifest SHA ไว้แล้วจัดเป็น Runtime/LocalPython ซึ่งเตรียมได้ด้วยปุ่ม Prepare bundled LocalPython runtime และทำงานเมื่อต้องใช้เท่านั้น; ติดตั้ง runtime ไปยัง Data/ModelPackages/LocalPython และย้ายพร้อม Data ได้. สามารถเลือก runtime portable อื่นที่เชื่อถือได้บน Nori host.
- กด Inspect ให้แสดง package ID, version, languages, source, license, usage/review, hash และไฟล์ license. ติดตั้ง offline จาก wheels พร้อม trust ที่ผูกกับ SHA ของแพ็กเกจที่ตรวจแล้ว; ไม่มีการรัน Worker ระหว่าง Inspect หรือ Install. Worker ภายนอกทำงานด้วยสิทธิ์ OS ของผู้ใช้ ไม่ใช่ sandbox; ไม่ควรติดตั้งแพ็กเกจจากแหล่งที่ไม่รู้จัก. SHA ตรวจความสมบูรณ์ ไม่ใช่ลายเซ็นผู้เผยแพร่.
- การถอดเสียงเกิดเฉพาะตอนร้องขอ; ไม่มีการบันทึก audio/transcript เป็นไฟล์ใน provider. Runtime ปิด Worker และ descendants หลังจบหรือยกเลิก. Windows ใช้ alias ของ installation เมื่อจำเป็นสำหรับ DLL path length และตรวจลบตอน Stop-Nori, ไม่กระทบ drive อื่น.
- ชุด Whisper เดิม 5 รุ่นจัด repo แยกแบบ Model-STT-Python-WhisperTiny, Base, Small, Medium, LargeV3Turbo. ตรวจ SHA เดิมและ payload ครบ; .lpmodel เป็นชื่อ packaging แบบใหม่. ไม่เผยแพร่สาธารณะจนตรวจสิทธิ์แจกจ่ายครบ.

## LocalONNX (.onnxmodel)
- ZIP มี manifest.json เป็น entry แรก: format nori.model-package, format_version 1, package {id,version,kind:'stt',title,languages}, runtime {provider:'localonnx',adapter:'paxa-poopeyasr-ctc-v1',model:'assets/model.int8.onnx'}, rights {spdx,url,attribution,source,review_status,usage}, files map จากชื่อไฟล์ถึง {sha256,size}. ต้องมี License สำหรับตัวโมเดล, รองรับ matching assets/config.json, LICENSE/NOTICE/README/licences text metadata. สิทธิ์ usage: personal-only, commercial-allowed หรือ review-required; review_status: review_required, verified, user_provided. ข้อมูลนี้เป็นคำประกาศจากผู้จัดแพ็กเกจ ไม่ใช่การรับรองทางกฎหมายโดย Nori.
- ใช้ adapter ที่ Core รองรับจริง ไม่อนุญาตสคริปต์หรือ binary Worker ใน data-only archive; ไม่ใช่ generic inference สำหรับ ONNX graph ทุกชนิด. Paxa graph ต้องใช้ input/output และ vocabulary ตาม adapter. Model Package Manager ตรวจ hash, entry paths, duplicate, size, exact files ก่อน install ลง Data/ModelPackages/LocalONNX/<id>@<version>. Raw Paxa file เดิมใน Data/Models/LocalONNX ยังใช้ได้.
- Model-STT-ONNX-PaxaPoopeyASR มี builder เตรียมไว้ แต่ weights บน Hugging Face มีเงื่อนไขการเข้าถึง ต้องนำไฟล์ที่ได้รับสิทธิ์เองมาใช้. ไม่รวม weights นี้ใน Nori หรือ public release. Native ONNX CPU ทดสอบด้วยกราฟสังเคราะห์; ไม่อ้างความแม่นยำจริงของ Paxa.

## การใช้งาน
เลือกไฟล์จากเครื่องที่เปิด Web UI (อัปโหลดแยกตาม runtime ด้วย streaming) หรือระบุพาธไฟล์บน Nori host ถ้าใช้งานในเครื่องเดียวกัน. LAN ต้องใช้ HTTPS ที่เชื่อถือจริงสำหรับการติดตั้ง. Preview มีอายุจำกัด; ไม่มีการติดตั้งอัตโนมัติ. ติดตั้งแล้วเลือก Provider/Model ที่ Settings > Voice Input. Uninstall เฉพาะแพ็กเกจที่ตรวจ owner marker และไฟล์ที่จัดการ; หากพบไฟล์อื่นจะหยุดเพื่อไม่ลบข้อมูลผู้ใช้.
## LocalPython TTS

รองรับแพ็กเกจ TTS .lpmodel แยกจาก STT และใช้ runtime ร่วมกัน ไม่รวม weights ใน Nori ดู [Read Aloud](READ_ALOUD_TH.md).

## ModelLists
ใช้ repo ModelLists เป็นสารบัญกลางสำหรับโมเดล LocalPython/LocalONNX แยก STT/TTS พร้อม upstream, license, package hash และสถานะ ไม่ต้องผูกลิงก์รายโมเดลใน Nori release ทุกครั้ง เมื่อเผยแพร่ catalog แล้วให้ใช้ URL จริงของ ModelLists เป็นลิงก์หลัก (ยังไม่ระบุ URL สาธารณะที่ไม่ได้ตรวจยืนยัน).
