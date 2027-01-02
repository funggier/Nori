"""Exercise the real TTS host protocol with an in-process worker double."""
import base64
import importlib.util
import io
import json
from pathlib import Path
from unittest.mock import patch

host_path = Path(__file__).resolve().parents[1] / "src/core/voice-input/localpython-host/tts/host.py"
spec = importlib.util.spec_from_file_location("host_under_test", host_path)
host = importlib.util.module_from_spec(spec)
spec.loader.exec_module(host)

manifest = {
    "package": {"id": "demo", "version": "1.0.0"},
    "engine": {"voices": [{"id": "a"}, {"id": "b"}], "sample_rate": 24000, "language": "en"},
    "runtime": {"wheels": []},
}

class Worker:
    pid = 12345
    def __init__(self):
        self.stdin = self.stdout = self
        self.requests = []
    def __enter__(self): return self
    def __exit__(self, *_): return False
    def write(self, data): self.requests.append(json.loads(data))
    def flush(self): pass
    def readline(self, _):
        return (json.dumps({"version": 1, "request_id": self.requests[-1]["request_id"], "ok": True,
                            "sample_rate": 24000, "pcm16_b64": base64.b64encode(bytes(16)).decode()}) + "\n").encode()
    def close(self): pass
    def wait(self, timeout): return 0

def run(messages, resident):
    worker = Worker()
    data = type("Input", (), {"buffer": io.BytesIO(b"".join((json.dumps(m)+"\n").encode() for m in messages))})()
    replies = []
    with patch.object(host, "verify"), patch.object(host, "find", return_value=(manifest, Path("."))), \
         patch.object(host.p, "core_python", return_value=Path("unused.exe")), \
         patch.object(host.subprocess, "Popen", return_value=worker), \
         patch.object(host.sys, "stdin", data), patch.object(host, "reply", side_effect=replies.append):
        host.synth(Path("."), manifest, Path("."), "a", resident=resident)
    return worker.requests, replies

requests, replies = run([
    {"text": "one", "voice": "b", "speed": 1.4, "seed": 42, "newJob": True},
    {"text": "two", "voice": "a", "speed": 0.8, "seed": 11, "newJob": True},
], True)
assert [r["voice_id"] for r in requests] == ["a", "b", "a"]
assert [(r["speed"], r["seed"]) for r in requests[1:]] == [(1.4, 42), (0.8, 11)]
assert replies[0] == {"ok": True, "ready": True, "workerPid": 12345}
assert len(replies) == 3
try:
    run([{"text": "bad", "voice": "unknown"}], True)
except ValueError as e:
    assert "unknown voice" in str(e)
else:
    raise AssertionError("Unknown voice accepted")
requests, _ = run([{"text": "lazy", "voice": "b"}], False)
assert requests[0]["voice_id"] == "a"
print("PASS: actual host forwards resident per-request voices/speed/seed on same worker; rejects unknown voice; lazy legacy voice unchanged")
