@echo off
rem ========================================================================
rem Nori Portable - complete user-configurable environment overrides
rem ========================================================================
rem Copy to Config\Local.cmd, then remove "rem " on the lines you need.
rem Start-Nori.cmd loads this file before starting Nori. Restart after edits.
rem Keep %~dp0 (this Config folder) for relocation-safe paths.
rem UI-managed model providers: saved Settings values take precedence over
rem the related API key / Ollama URL environment fallback (see the manual).
rem These are ALL user-facing NORI_* environment settings in this version.
rem Internal NORI_LAUNCH_* variables are managed by the process supervisor.

rem --- Core / Settings: server, persistence ---
rem Server accepts localhost only until API authentication is implemented.
rem Default: 127.0.0.1; allowed: localhost, 127.0.0.1, ::1.
rem set "NORI_HOST=127.0.0.1"
rem Default port 8787; allowed integer 1..65535.
rem set "NORI_PORT=8787"
rem Default: app root\Data. This expands from the MOVED Config folder,
rem not from the original drive. Moving data outside Nori breaks the portable
rem storage guarantee and must be an explicit operator choice.
rem set "NORI_DATA_DIR=%~dp0..\Data"

rem --- Core / Settings > Ollama (the external model service) ---
rem Default: http://127.0.0.1:11434. A saved Settings > Ollama URL wins.
rem To use this fallback, clear the saved Ollama override in the UI.
rem set "NORI_OLLAMA_URL=http://127.0.0.1:11434"
rem Request timeout in milliseconds, default 240000, range 30000..600000.
rem This directly overrides the model request timeout on the next launch.
rem set "NORI_OLLAMA_LOAD_TIMEOUT_MS=480000"

rem --- Core / Settings > model providers (internet-native services) ---
rem Keys are fallbacks; saved Settings credentials take precedence.
rem Never include real secrets in a release or commit Config\Local.cmd.
rem set "NORI_OPENROUTER_API_KEY=REPLACE_WITH_YOUR_OWN_KEY"
rem set "NORI_OPENCODE_API_KEY=REPLACE_WITH_YOUR_OWN_KEY"

rem --- Core / memory and diagnostics ---
rem Auto-memory timeout in ms, default 90000, clamped 10000..180000.
rem set "NORI_AUTOMEMORY_TIMEOUT_MS=90000"
rem Continuity debug logging: 0 = off (default), 1 = on.
rem set "NORI_DEBUG_CONTINUITY=0"

rem --- Plugin / WebAccess: search (legacy environment fallback) ---
rem This is not the SearXNG Plugin's UI-managed provider/engine selection.
rem Allowed: wikipedia, searxng, brave. If unset: configured SearXNG URL,
rem then configured Brave API key, otherwise Wikipedia article search.
rem set "NORI_WEB_SEARCH_PROVIDER=searxng"
rem External/self-hosted SearXNG JSON API endpoint (no credentials in URL).
rem The Nori-bundled SearXNG Plugin is instead configured via its own UI.
rem set "NORI_SEARXNG_URL=http://127.0.0.1:8080"
rem set "NORI_BRAVE_SEARCH_API_KEY=REPLACE_WITH_YOUR_OWN_KEY"

rem --- Plugin / WebAccess: Chromium or optional browser engines ---
rem Chromium is BUNDLED. Default engine: chromium. Other engines (firefox,
rem webkit) only work if their binaries are separately bundled in Nori.
rem set "NORI_WEB_BROWSER_ENGINE=chromium"
rem Optional executable override: path relative to app root. Leave unset
rem to let Playwright choose its correct bundled Chromium automatically.
rem Do not hardcode a machine-specific T:\ or C:\ location.
rem set "NORI_WEB_BROWSER_EXECUTABLE=Runtime\Browsers\chromium-1255\chrome-win64\chrome.exe"
rem Headless: 1 (default); set 0 to display the browser window.
rem set "NORI_WEB_BROWSER_HEADLESS=1"

rem --- Plugin / WebAccess: downloads and permission-sensitive behavior ---
rem Maximum size in MB: 20 by default; clamped 1..250.
rem set "NORI_WEB_DOWNLOAD_MAX_MB=20"
rem 0 (default) blocks executable/script downloads; 1 explicitly permits.
rem This does NOT execute downloaded files or bypass Plugin permissions.
rem set "NORI_WEB_ALLOW_EXECUTABLE_DOWNLOADS=0"
