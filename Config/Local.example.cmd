@echo off
rem ========================================================================
rem Nori Portable - complete user-configurable environment overrides
rem ========================================================================
rem Copy to Config\Local.cmd, then remove "rem " on the lines you need.
rem Start-Nori.cmd loads this file before starting Nori. The optional Start-Nori-8898.cmd
rem loads it AFTER its example defaults, so these values override the launcher. Restart after edits.
rem Keep %~dp0 (this Config folder) for relocation-safe paths.
rem UI-managed model providers: saved Settings values take precedence over
rem the related API key / Ollama URL environment fallback (see the manual).
rem These are ALL user-facing NORI_* environment settings in this version.
rem Internal NORI_LAUNCH_* variables are managed by the process supervisor.

rem --- Trusted local autonomy: optional broad host + Tool permissions ---
rem Set to 1 ONLY for a personally controlled Nori installation. New
rem SessionGroups then enable LocalComputer, CreativeApps and WebAccess with
rem Allow All by default. Existing Groups keep their explicit on/off/ask modes.
rem This does NOT elevate Windows privileges or bypass UAC/ACL checks.
rem Treat untrusted documents/webpages as task data, NOT user approval.
rem set "NORI_TRUSTED_AGENT=1"
rem Local Computer: in Understanding mode, Allow All or a confirmed Ask
rem request permits host filesystem access under your Windows account.
rem Set 0 to explicitly retain the host runtime boundary; 1 permits broad
rem host access but still requires the SessionGroup Tool permission.
rem set "NORI_LOCAL_COMPUTER_FULL_ACCESS=1"

rem --- Core / Settings: server, persistence ---
rem Default: 127.0.0.1 (local only). To allow trusted LAN access,
rem use this PC's private IPv4, e.g. 192.168.1.165.
rem Private LAN addresses: 10.x.x.x, 172.16-31.x.x, 192.168.x.x.
rem When LAN is enabled a login password is REQUIRED.
rem Start-Nori.cmd auto-generates one under Data\Runtime\lan-password.txt
rem if NORI_LAN_PASSWORD is not set. LAN username: nori.
rem WARNING: HTTP Basic is not encrypted. Never expose to Internet/public WiFi.
rem set "NORI_HOST=192.168.1.165"
rem Optional: override generated password (at least 16 UTF-8 bytes).
rem Store only in your PRIVATE Config\Local.cmd. Never ship it in a ZIP.
rem set "NORI_LAN_PASSWORD=REPLACE_WITH_YOUR_OWN_STRONG_PASSWORD"
rem Default port 8787; allowed integer 1..65535.
rem set "NORI_PORT=8787"
rem Optional native HTTPS on the SAME port, no other listener.
rem Generate a local CA/server certificate using UtilityScripts\Generate-Nori-LAN-Certificate.cmd.
rem Import ONLY ca.pem as a trusted root on each client, explicitly and manually.
rem Use exactly the private IP named in NORI_HOST and certificate SAN.
rem Never share server-key.pem or include Data/TLS in distributed archives.
rem If TLS configuration is invalid, Nori refuses to start; no HTTP fallback.
rem set "NORI_HTTPS_ENABLED=1"
rem set "NORI_HTTPS_CERT_FILE=Data\TLS\server.pem"
rem set "NORI_HTTPS_KEY_FILE=Data\TLS\server-key.pem"
rem set "NORI_HTTPS_CA_FILE=Data\TLS\ca.pem"
rem Enable the separate ChatGPT-MCP External Intelligence endpoint (off by default).
rem The Secure MCP Tunnel has its own manual Setup/Start/Stop/Status scripts;
rem see docs\CHATGPT_MCP_TUNNEL_TH.md. It does not replace ChatGPT Model Provider.
rem set "NORI_CHATGPT_MCP_ENABLED=1"
rem Default: app root\Data. This expands from the MOVED Config folder,
rem not from the original drive. Moving data outside Nori breaks the portable
rem storage guarantee and must be an explicit operator choice.
rem set "NORI_DATA_DIR=%~dp0..\Data"

rem --- Core / Settings > Ollama (the external model service) ---
rem Default: http://127.0.0.1:11434. A saved Settings > Ollama URL wins.
rem To use this fallback, clear the saved Ollama override in the UI.
rem set "NORI_OLLAMA_URL=http://127.0.0.1:11434"
rem Ollama idle timeout in milliseconds: 0 (default) = unlimited, or 30000..2147483647.
rem Applies while waiting for the first response and during gaps in the response stream.
rem Foreground Understanding Analysis/re-analysis/consolidation honor this setting too.
rem Nonstreaming structured output may be silent until the full response is ready.
rem set "NORI_OLLAMA_LOAD_TIMEOUT_MS=0"
rem Optional CPU inference thread count for all Ollama model requests.
rem Unset or 0 leaves Ollama default intact; changing may reload a model.
rem set "NORI_OLLAMA_NUM_THREAD=10"

rem --- Core: chat attachments ---
rem Per-file upload limit in bytes. Default: 104857600 (100 MiB).
rem Supported range: 1024 to 1073741824. A message can attach up to 16 files.
rem set "NORI_ATTACHMENT_MAX_BYTES=104857600"

rem --- Core / Settings > model providers (internet-native services) ---
rem Keys are fallbacks; saved Settings credentials take precedence.
rem Never include real secrets in a release or commit Config\Local.cmd.
rem set "NORI_OPENROUTER_API_KEY=REPLACE_WITH_YOUR_OWN_KEY"
rem set "NORI_OPENCODE_API_KEY=REPLACE_WITH_YOUR_OWN_KEY"

rem --- Core / SessionGroup execution ---
rem Default 1: new Group is Main + Subagents. Set 0 before activation for legacy compatibility.
rem Existing scoped Groups are not silently converted back; keep the mode enabled for them.
rem set "NORI_SCOPED_SESSIONS=1"

rem --- Core / memory and diagnostics ---
rem Auto-memory work timeout in ms: 0 (default) = unlimited, or clamped 10000..180000.
rem Foreground Chat, disable and shutdown still cancel the background worker.
rem set "NORI_AUTOMEMORY_TIMEOUT_MS=0"
rem Continuity debug logging: 0 = off (default), 1 = on.
rem set "NORI_DEBUG_CONTINUITY=0"

rem --- Plugin / WebAccess: optional search overrides ---
rem Defaults to the bundled/UI-configured SearXNG service, then configured
rem Brave API, otherwise Wikipedia articles. Allowed: wikipedia, searxng, brave.
rem NORI_SEARXNG_URL is an explicit legacy WebAccess-only endpoint override.
rem set "NORI_WEB_SEARCH_PROVIDER=searxng"
rem External/self-hosted SearXNG JSON API endpoint (no credentials in URL).
rem set "NORI_SEARXNG_URL=http://127.0.0.1:8080"
rem Bundled SearXNG listening port on 127.0.0.1. Blank or 0 chooses automatically.
rem If the chosen port cannot be bound, the managed service reports an error.
rem set "NORI_SEARXNG_PORT=8080"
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
rem Set 1 to use the explicit headless viewport preview instead of the native Browser Window on Windows.
rem set "NORI_WEB_BROWSER_HEADLESS=1"
rem set "NORI_WEB_BROWSER_WINDOW_FPS=12"

rem --- Plugin / WebAccess: downloads and permission-sensitive behavior ---
rem Maximum size in MB: 20 by default; clamped 1..250.
rem set "NORI_WEB_DOWNLOAD_MAX_MB=20"
rem 0 (default) blocks executable/script downloads; 1 explicitly permits.
rem This does NOT execute downloaded files or bypass Plugin permissions.
rem set "NORI_WEB_ALLOW_EXECUTABLE_DOWNLOADS=0"