# Nori launcher for its bundled upstream SearXNG application.
import asyncio
import os
import sys
import threading


def exit_when_nori_stops():
    sys.stdin.buffer.read()
    os._exit(0)


threading.Thread(target=exit_when_nori_stops, daemon=True).start()
if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

from searx import settings
if not settings["general"]["contact_url"]:
    settings["general"]["contact_url"] = "https://github.com/funggier/Nori"

from searx.webapp import app
from waitress import create_server

port = int(os.environ.get("NORI_SEARXNG_PORT", "0"))
try:
    server = create_server(app, host="127.0.0.1", port=port, threads=6)
except OSError:
    print("NORI_SEARXNG_BIND_ERROR", flush=True)
    raise
print(f"NORI_SEARXNG {server.effective_port}", flush=True)
try:
    server.run()
finally:
    server.close()
