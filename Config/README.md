# Config

Copy `Local.example.cmd` to `Local.cmd`, uncomment the settings you want to use, and restart Nori with `Start-Nori.cmd`.

Common settings
- `NORI_HOST`: defaults to `127.0.0.1` (localhost only for safety).
- `NORI_PORT`: defaults to `8787`.
- `NORI_OLLAMA_URL`: defaults to `http://127.0.0.1:11434`.
- `NORI_DATA_DIR`: optional absolute or relative path for data storage (default `./Data`).
- `NORI_OLLAMA_LOAD_TIMEOUT_MS` controls how long Nori waits for an HTTP response from each Ollama model call. It defaults to 240,000 ms and accepts 30,000–600,000 ms.

- `NORI_OPENROUTER_API_KEY` supplies the OpenRouter key when a key has not been saved in Settings.
- `NORI_OPENCODE_API_KEY` supplies the OpenCode Console key for Console, Go, and linked Workspace models.

Use **Settings → Ollama** to change the address or choose **OpenRouter** or **OpenCode** in Settings to save an API key. Changes apply to future requests as soon as you save. You can test either connection from its settings page. The example also lists the background memory timeout, continuity diagnostics, and WebAccess settings.

Binding to non-loopback interfaces is deliberately blocked in this version because authentication and authorization for LAN clients are not implemented. Do not expose the server through a reverse proxy without adding authentication.
