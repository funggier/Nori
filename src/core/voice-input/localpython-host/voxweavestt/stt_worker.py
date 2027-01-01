"""Versioned JSONL STT worker protocol client (v2).

Prototype control plane for explicit, trusted offline STT plugins. The worker
may be an external executable with the current user's Windows permissions.
This client never starts a worker on import or when a package is installed.
"""

from __future__ import annotations

import base64
import json
import os
from pathlib import Path
import queue
import subprocess
import threading
from typing import Any
from .language_codes import LANGUAGE_PATTERN, normalize_language_selection, worker_language

PROTOCOL = 2
MAX_REQUEST = 400_000
MAX_RESPONSE = 1_000_000
MAX_EVENTS = 128


class STTWorkerError(RuntimeError):
    pass


def validate_result(response: object, expected_id: int) -> dict:
    if not isinstance(response, dict):
        raise STTWorkerError("STT worker response is not a JSON object")
    if (
        type(response.get("version")) is not int
        or response["version"] != PROTOCOL
        or type(response.get("request_id")) is not int
        or response["request_id"] != expected_id
        or type(response.get("ok")) is not bool
    ):
        raise STTWorkerError("invalid STT worker version/request_id/ok")
    if response["ok"] is False:
        detail = response.get("error", "unknown STT worker error")
        raise STTWorkerError(str(detail)[:250])
    events = response.get("events", [])
    if not isinstance(events, list) or len(events) > MAX_EVENTS:
        raise STTWorkerError("invalid STT event array")
    for event in events:
        if (
            not isinstance(event, dict)
            or event.get("type") not in ("transcript.partial", "transcript.final")
            or not isinstance(event.get("stream_id"), str)
            or not isinstance(event.get("segment_id"), str)
            or not isinstance(event.get("text"), str)
            or type(event.get("start_frame")) is not int
            or type(event.get("end_frame")) is not int
            or not 0 <= event["start_frame"] < event["end_frame"]
            or len(event["text"]) > 50_000
        ):
            raise STTWorkerError("invalid STT transcript event")
    return response


class STTWorkerClient:
    """Synchronous request/response worker with bounded messages and timeouts.

    One control request in flight per worker. Streaming audio is sent in short
    frames; a production engine will need binary IPC and asynchronous events.
    """

    def __init__(
        self, command: list[str], *,
        model_dir: Path, timeout: float = 5.0,
        env: dict[str, str] | None = None,
    ) -> None:
        if not command or not 0.1 <= timeout <= 120:
            raise ValueError("worker command/timeout invalid")
        self.command = command
        self.model_dir = Path(model_dir)
        self.timeout = timeout
        self.env = env
        self.process: subprocess.Popen[str] | None = None
        self._responses: queue.Queue[dict | Exception] = queue.Queue(maxsize=32)
        self._reader: threading.Thread | None = None
        self._next_request = 0
        self._lock = threading.Lock()
        self._closed = False

    def __enter__(self) -> "STTWorkerClient":
        self.start()
        return self

    def start(self) -> None:
        if self.process is not None or self._closed:
            raise STTWorkerError("worker was already started/closed")
        if not self.model_dir.is_dir() or self.model_dir.is_symlink():
            raise STTWorkerError("worker model directory unavailable")
        environment = os.environ.copy()
        # Remote Browser credentials belong to the parent Core only. Model
        # workers may execute external package code and must never inherit them.
        environment.pop("VOXWEAVESTT_WEB_USER", None)
        environment.pop("VOXWEAVESTT_WEB_PASSWORD", None)
        environment.update({
            "PYTHONNOUSERSITE": "1", "PYTHONDONTWRITEBYTECODE": "1",
            "HF_HOME": str(self.model_dir / ".cache" / "hf"),
            # Portable Python workers also enforce this with -X utf8 and
            # bootstrap sys.stdout.reconfigure() because -I ignores env.
            "PYTHONIOENCODING": "utf-8",
        })
        if self.env is not None:
            environment.update(self.env)
        self.process = subprocess.Popen(
            self.command, cwd=self.model_dir, env=environment,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, text=True, encoding="utf-8",
            bufsize=1, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        self._reader = threading.Thread(
            target=self._read_loop, name="VoxWeaveSTT worker stdout", daemon=True
        )
        self._reader.start()

    def _read_loop(self) -> None:
        assert self.process is not None and self.process.stdout is not None
        try:
            while True:
                line = self.process.stdout.readline(MAX_RESPONSE + 1)
                if not line:
                    code = self.process.poll()
                    detail = f" (exit code {code})" if code is not None else ""
                    self._responses.put(STTWorkerError("worker stdout closed" + detail))
                    return
                if len(line) > MAX_RESPONSE or not line.endswith("\n"):
                    self._responses.put(STTWorkerError("worker response too large"))
                    return
                try:
                    value = json.loads(line)
                except json.JSONDecodeError:
                    self._responses.put(STTWorkerError("worker sent invalid JSON"))
                    return
                self._responses.put(value)
        except Exception as exc:
            self._responses.put(STTWorkerError(f"worker reader failed: {exc}"))

    def request(self, method: str, **params: Any) -> dict:
        if self.process is None or self.process.stdin is None or self._closed:
            raise STTWorkerError("worker is not running")
        with self._lock:
            self._next_request += 1
            req_id = self._next_request
            command = {"version": PROTOCOL, "request_id": req_id, "method": method, **params}
            serialized = json.dumps(command, ensure_ascii=False, separators=(",", ":"))
            if len(serialized.encode("utf-8")) > MAX_REQUEST:
                raise STTWorkerError("worker request too large")
            try:
                self.process.stdin.write(serialized + "\n")
                self.process.stdin.flush()
            except (BrokenPipeError, OSError) as exc:
                raise STTWorkerError("worker stdin unavailable") from exc
            try:
                response = self._responses.get(timeout=self.timeout)
            except queue.Empty as exc:
                self.close()
                raise STTWorkerError("worker response timeout") from exc
            if isinstance(response, Exception):
                self.close()
                raise response
            return validate_result(response, req_id)

    def health_check(self) -> dict:
        return self.request("health_check")

    def initialize(self) -> dict:
        return self.request("initialize")

    def open_stream(self, stream_id: str, *, sample_rate: int = 16000,
                    language: str | list[str] | None = None) -> dict:
        if not isinstance(stream_id, str) or not stream_id or len(stream_id) > 128:
            raise ValueError("invalid stream_id")
        if not 8000 <= sample_rate <= 192000:
            raise ValueError("invalid sample_rate")
        if language is not None:
            selected = normalize_language_selection(language)
            language = worker_language(selected)
        return self.request("open_stream", stream_id=stream_id,
                            sample_rate=sample_rate, channels=1,
                            language=language)

    def push_audio(self, stream_id: str, offset_frames: int, pcm16: bytes,
                   *, sample_rate: int = 16000) -> dict:
        if (not isinstance(stream_id, str) or not stream_id
            or type(offset_frames) is not int or offset_frames < 0
            or len(pcm16) % 2 or len(pcm16) > sample_rate * 2):
            raise ValueError("invalid streaming audio frame (max 1 second)")
        encoded = base64.b64encode(pcm16).decode("ascii")
        return self.request("push_audio", stream_id=stream_id,
                            offset_frames=offset_frames,
                            frames=len(pcm16) // 2, pcm16_b64=encoded)

    def finalize_stream(self, stream_id: str) -> dict:
        return self.request("finalize_stream", stream_id=stream_id)

    def cancel_stream(self, stream_id: str) -> dict:
        return self.request("cancel_stream", stream_id=stream_id)

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        process = self.process
        if process is None:
            return
        if process.stdin is not None:
            try:
                process.stdin.close()
            except OSError:
                pass
        try:
            process.wait(timeout=1.0)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=2.0)
        if process.stdout is not None:
            process.stdout.close()

    def __exit__(self, *_args: object) -> None:
        self.close()
