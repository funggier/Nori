# Web Access examples

- “ช่วยค้นข่าวล่าสุดเกี่ยวกับระบบเสียง Unity แล้วอ้างอิงแหล่งข่าว” → web_search (general provider) → web_read several pages → cite original page URLs
- “เปิดอ่าน https://example.com/article และสรุป” → web_read directly; no Search Provider/API Key required
- “ค้นบทความสารานุกรมเกี่ยวกับการทำงานของ RNNoise” → web_search with provider wikipedia; label as Wikipedia-only scope
- “เปิดเว็บไซต์ JavaScript หน้านี้” → web_browser_open + web_browser_snapshot; browser uses Nori-bundled Full Chrome or Headless Shell
- “กรอกข้อมูลในฟอร์มนี้” → web_browser_fill, then web_browser_click only after approval according to Group permission
- “ดาวน์โหลดคู่มือ PDF นี้” → web_download to Nori Data/Downloads/WebAccess, never auto-opens

New Chromium profile: `Data/SessionGroups/<gid>/B/c/`; existing legacy profile stays at `Data/SessionGroups/<gid>/WebAccess/BrowserProfile/`. Native Windows path preflight is checked before launch (conservative maximum 185 characters). When the real profile path is too long, Nori uses a free temporary Windows SUBST drive rooted at Data, shows actual and effective lengths, and releases only its owned mapping when browsers close or Nori stops. If unavailable, the status explains why; existing profile storage is never moved. Browser installation: `Runtime/Browsers/`.
If the site has a login or paywall, do not bypass or expose credentials through search results.
