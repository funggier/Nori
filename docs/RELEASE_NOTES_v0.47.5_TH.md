# Nori v0.47.5 – NoriComputer Live Browser Window

## สิ่งที่เปลี่ยน
- Windows Native Browser Window: สตรีมหน้าต่าง Chromium จริงทั้งแท็บ แถบ URL และหน้าเว็บผ่าน Windows Graphics Capture. ใช้ Live Browser Window ของ SessionGroup เดียวกับ Main/Subagent โดยไม่ต้องสร้าง VM, ติดตั้ง Remote Desktop หรือใช้ FFmpeg.
- Virtual Cursor ของ Nori แสดงการเคลื่อนไหวจากการส่งพิกัดเมาส์จริงให้ Chromium ในขณะที่เมาส์ Windows ของผู้ใช้แยกต่างหาก. Human Take control/Return control ควบคุม browser ตัวเดิมโดยใช้ input ที่จำกัดอยู่ใน native window ที่ตรวจ identity.
- Native window stream ออกผ่าน Nori API เดิม ไม่ poll ภาพ JPEG จาก WebAccess viewport; จำกัด frame rate (ตั้งค่า FPS ได้), ขนาด และ backpressure; หยุด stream เมื่อปิด viewer แต่ไม่ปิด Browser หรือ Agent. ไม่เพิ่ม context/model calls.
- ตรวจสอบแท็บที่ Chromium เลือกจริงผ่าน native UI Automation, URL ของ Omnibox และ browser page ที่ตรวจได้; คืน control ไปยัง model โดยไม่สลับเป็นแท็บผิด. Human address entry ยังคงผ่าน public URL และ egress guard.
- WebAccess egress handles a browser disconnect/reset while DNS or CONNECT is pending; no upstream dial after a closed browser socket and no unhandled socket error. Existing public URL and egress checks remain unchanged.
- Profile ใหม่ใช้ `Data/SessionGroups/<id>/B/c` (Chromium); Profile เดิมยังคงใช้พาธเดิม ไม่ย้าย/รวมอัตโนมัติ. Native Window แสดง Ready หรือ Path too long พร้อมความยาวจริงและ safe budget 185 อักขระก่อนเปิด Browser. หากยาวเกิน ระบบใช้ Drive เสมือนชั่วคราว (SUBST) ที่ว่าง เชื่อมถึง Data เดิมโดยไม่ย้าย Profile และแสดง Short alias available / in use พร้อมความยาวพาธใช้งานจริง; หากสร้างไม่ได้จะแจ้งสาเหตุโดยตรง. Nori ลบเฉพาะ Drive ที่ตรวจสอบว่าเป็นของตนหลังปิด Browser ทั้งหมดหรือ Stop-Nori.
- Explicit headless viewport preview ยังเป็นตัวเลือกที่ติดป้ายกำกับตามจริง; ไม่มี desktop capture หรือ global mouse input. Helper แบบ portable ใช้ Windows API และ static C++ runtime, มี manifest SHA-256.
- Native Browser Window ต้องมี interactive Windows desktop และรองรับ Windows Graphics Capture; ทดสอบบน Windows 10 Pro 22H2 x64. หน้าต่าง minimize ไม่สามารถสตรีมภาพ WGC ได้จน Restore; ไม่จับ OS dialogs/Desktop. ดูรายละเอียดและข้อจำกัดใน [NORI_COMPUTER_TH.md](NORI_COMPUTER_TH.md).

## หลักฐานการตรวจรับ
- Native helper บนเครื่องจริง: changing compositor frames, actual browser tab creation, stale PID creation time rejection, native pointer and text input; no global cursor injection.
- Native UI บนเครื่องจริง: full Chromium window stream, independent measured Nori cursor, actual human address navigation, actual native tab switch, same browser handoff, stale ticket rejection, per-Group isolation, viewer close and narrow/mobile layout tested. Explicit headless preview regression tested separately.
- Source, Portable ZIP relocation, Stop-Nori with a live native stream and owned helper, artifact and CI checks are separate release gates. Release metadata records exact qualified artifact and commit after all applicable gates.

รุ่นนี้ยังไม่ใช่ RemoteComputer แบบ Desktop ทั้งระบบ และไม่เปลี่ยน provider/model lifecycle หรือเพิ่มงานให้โมเดล.
