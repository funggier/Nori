# Nori v0.44.2 — Complete Portable Browser Runtime

## สรุป

แก้ไขชุด Portable Browser ที่ขาด Full Chrome ใน v0.44.1 โดยบรรจุ Browser Runtime ทั้งสองแบบกลับมาให้ครบ และตรวจการเปิดใช้งานจริงแบบ Offline หลังย้ายโฟลเดอร์

## สิ่งที่เปลี่ยนแปลง

- **Full Chrome for Testing**: รวม `chrome.exe`, `chrome.dll`, resources, locales และ hyphen data ไว้ใน `Runtime/Browsers/chromium-1255/` สำหรับ Browser แบบเต็มและงาน Automation ที่ต้องใช้ executable ของ Chrome โดยตรง
- **Chromium Headless Shell**: ยังคงรวม `chrome-headless-shell.exe` ไว้ใน `Runtime/Browsers/chromium_headless_shell-1255/` สำหรับ Playwright Headless และงาน WebAccess เบื้องหลัง
- **LocalComputer Browser Automation**: ปรับให้ค้นหาและใช้ Full Chrome ภายใน Nori ก่อน Chrome ที่ติดตั้งใน Windows โดยยังคงรองรับการระบุ `chrome_binary` หรือ `LCONNECT_CHROME_BINARY` เพื่อ override เมื่อจำเป็น
- **Playwright compatibility**: ตรวจว่า Full Chrome และ Headless Shell ใช้ revision เดียวกับ Playwright Core manifest
- **Portable build correction**: Build ใช้ Browser Runtime ที่ Nori จัดเก็บไว้ใน source `Runtime/Browsers` โดยตรง ไม่พึ่ง Base Portable ที่อาจมี Browser เพียงชนิดเดียว
- **Offline browser acceptance**: ทดสอบเปิด Full Chrome ด้วย executable path ที่ระบุโดยตรง, ตรวจว่า LocalComputer เลือก Full Chrome ภายใน Portable และทดสอบ Headless Shell ผ่าน Playwright headless launch
- **Legacy launcher exclusion**: ป้องกัน `Start-Nori-8898.cmd` จาก Base Portable เก่าหลุดเข้า Release ZIP

## การตรวจสอบก่อนเผยแพร่

Release นี้จะเผยแพร่ได้เมื่อผ่าน Node regression, Portable build/archive assertions, Full Chrome launch, Headless Shell launch และ Portable relocation acceptance โดยยืนยันจากผลรันจริงและ SHA-256 ของ ZIP ที่เผยแพร่ตรงกับไฟล์ที่ตรวจแล้ว

## การใช้งาน

ดาวน์โหลด ZIP และแตกไฟล์ไปยังโฟลเดอร์ที่ต้องการ Nori จะใช้ Browser Runtime ภายใน `Runtime/Browsers` ไม่ต้องติดตั้ง Chrome แยกเพื่อให้ Browser Automation และ WebAccess ใช้งาน Browser ที่บรรจุมาพร้อมโปรแกรม

ข้อมูลส่วนตัวและ Data ของผู้ใช้ไม่รวมอยู่ใน Release ZIP
