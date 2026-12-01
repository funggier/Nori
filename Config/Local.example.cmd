@echo off
rem Optional, copy this to Config\Local.cmd to customize this machine.
rem Portable defaults: keep Data inside Nori folder and use loopback-only binding.
rem set "NORI_PORT=8787"
rem set "NORI_HOST=127.0.0.1"
rem set "NORI_OLLAMA_URL=http://127.0.0.1:11434"
rem set "NORI_DATA_DIR=%~dp0..\Data"
rem Web Access: general Search Provider (optional); without it, Wikipedia articles only
rem set "NORI_WEB_SEARCH_PROVIDER=searxng"
rem set "NORI_SEARXNG_URL=http://127.0.0.1:8080"
rem set "NORI_BRAVE_SEARCH_API_KEY="
rem Web Access: optional Chromium executable (otherwise install into Runtime/Browsers)
rem set "NORI_WEB_BROWSER_EXECUTABLE=T:\Apps\Chromium\chrome.exe"
rem set "NORI_WEB_BROWSER_HEADLESS=1"
rem set "NORI_WEB_BROWSER_ENGINE=chromium"
rem set "NORI_WEB_DOWNLOAD_MAX_MB=20"
rem Executable/script downloads remain blocked unless explicitly enabled
rem set "NORI_WEB_ALLOW_EXECUTABLE_DOWNLOADS=0"
