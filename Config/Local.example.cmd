@echo off
rem Copy this file to Config\Local.cmd and remove "rem" from settings you want to use.
rem Apply changes by restarting Nori with Start-Nori.cmd.

rem Nori HTTP server and portable data. Host must be localhost, 127.0.0.1, or ::1.
rem set "NORI_HOST=127.0.0.1"
rem set "NORI_PORT=8787"
rem set "NORI_DATA_DIR=%~dp0..\Data"

rem Ollama endpoint and time to wait for the HTTP response to each model call.
rem Timeout in milliseconds: default 240000, range 30000 to 600000. Example: 8 minutes.
rem set "NORI_OLLAMA_URL=http://127.0.0.1:11434"
rem set "NORI_OLLAMA_LOAD_TIMEOUT_MS=480000"

rem OpenRouter API key. This is the fallback for Settings > OpenRouter.
rem set "NORI_OPENROUTER_API_KEY=REPLACE_WITH_YOUR_OWN_KEY"

rem OpenCode Console workspace API key for Console, Go, and linked Workspace models.
rem set "NORI_OPENCODE_API_KEY=REPLACE_WITH_YOUR_OWN_KEY"

rem Background memory timeout in ms: default 90000, range 10000 to 180000.
rem set "NORI_AUTOMEMORY_TIMEOUT_MS=90000"
rem Continuity diagnostics: 1 enables additional logging, 0 leaves it off.
rem set "NORI_DEBUG_CONTINUITY=0"

rem Web search provider: wikipedia, searxng, or brave.
rem If unset, Nori tries a configured SearXNG URL, then Brave key, then Wikipedia.
rem set "NORI_WEB_SEARCH_PROVIDER=searxng"
rem set "NORI_SEARXNG_URL=http://127.0.0.1:8080"
rem set "NORI_BRAVE_SEARCH_API_KEY=REPLACE_WITH_YOUR_OWN_KEY"

rem WebAccess browser engine: chromium (bundled default), firefox, or webkit.
rem Optional executable needs to match the engine. Headless: 1 (default) or 0 (show window).
rem set "NORI_WEB_BROWSER_ENGINE=chromium"
rem set "NORI_WEB_BROWSER_EXECUTABLE=T:\Apps\Chromium\chrome.exe"
rem set "NORI_WEB_BROWSER_HEADLESS=1"

rem Web download cap in MB: default 20, range 1 to 250.
rem Executable and script downloads are blocked at 0 (default), allowed at 1.
rem set "NORI_WEB_DOWNLOAD_MAX_MB=20"
rem set "NORI_WEB_ALLOW_EXECUTABLE_DOWNLOADS=0"
