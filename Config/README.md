# Config

Nori MVP reads configuration from environment variables:
- `NORI_HOST`: defaults to `127.0.0.1` (localhost only for safety).
- `NORI_PORT`: defaults to `8787`.
- `NORI_OLLAMA_URL`: defaults to `http://127.0.0.1:11434`.
- `NORI_DATA_DIR`: optional absolute or relative path for data storage (default `./Data`).

Binding to non-loopback interfaces is deliberately blocked in this version because authentication and authorization for LAN clients are not implemented. Do not expose the server through a reverse proxy without adding authentication.
