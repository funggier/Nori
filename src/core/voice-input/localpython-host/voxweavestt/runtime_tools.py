"""Offline STT v4 Python 3.11 wheel environments and portable workers.

This module NEVER downloads dependencies. Only declared, pre-verified wheel
files are passed to the bundled uv installer. Untrusted Python/native workers
must only run after the user explicitly opts in; subprocesses are not sandboxes.
"""

from __future__ import annotations

import csv
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import zipfile

from .model_packages import STTPackageError

RUNTIME_FORMAT = "voxweavestt.stt-v4-runtime"
MARKER = ".voxweavestt-v4-runtime.json"
MAX_WHEEL_ITEMS = 30_000
MAX_WHEEL_ENTRY_BYTES = 3_000_000_000
MAX_WHEEL_RATIO = 1500


def portable_python(root: Path, *, require: bool = True) -> Path:
    """Never use the machine's Python/PATH to launch installed model code."""
    path = Path(root) / "runtime" / "python" / "python.exe"
    if require and (not path.is_file() or path.is_symlink()):
        raise STTPackageError(
            "portable Python 3.11 is missing at runtime/python/python.exe"
        )
    return path


def portable_uv(root: Path) -> Path:
    path = Path(root) / "runtime" / "tools" / "uv.exe"
    if not path.is_file() or path.is_symlink():
        raise STTPackageError(
            "offline uv installer missing at runtime/tools/uv.exe"
        )
    return path


def validate_python311(path: Path) -> None:
    """Verify the interpreter is 64-bit CPython 3.11 without importing packages."""
    try:
        result = subprocess.run(
            [str(path), "-I", "-S", "-B", "-c",
             "import sys,struct; print('%s.%s:%s' % "
             "(sys.version_info.major,sys.version_info.minor,struct.calcsize('P')*8))"],
            capture_output=True, text=True, timeout=15, check=False,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise STTPackageError("portable Python could not start") from exc
    if result.returncode != 0 or result.stdout.strip() != "3.11:64":
        raise STTPackageError("STT Python workers require portable CPython 3.11 x64")


def validate_wheels(manifest: dict, stage: Path) -> None:
    """Check compatible wheel names, ZIP paths and startup hooks before uv."""
    from packaging.tags import cpython_tags, compatible_tags
    from packaging.utils import parse_wheel_filename

    wheels = manifest["runtime"]["wheels"]
    if not wheels:
        return
    accepted = set(cpython_tags(python_version=(3, 11), platforms=["win_amd64"]))
    accepted.update(compatible_tags(
        python_version=(3, 11), interpreter="cp311",
        platforms=["win_amd64"],
    ))
    names: set[str] = set()
    for rel in wheels:
        file = stage.joinpath(*rel.split("/"))
        try:
            name, version, build, tags = parse_wheel_filename(file.name)
        except (ValueError, TypeError) as exc:
            raise STTPackageError(f"bad wheel filename: {file.name}") from exc
        if not any(t in accepted for t in tags):
            raise STTPackageError(f"wheel is not compatible with Python 3.11 Win64: {file.name}")
        identity = str(name).casefold()
        if identity in names:
            raise STTPackageError("multiple versions of the same wheel package")
        names.add(identity)
        if not file.is_file() or file.is_symlink():
            raise STTPackageError("wheel not found in extracted archive")
        try:
            with zipfile.ZipFile(file) as z:
                infos = z.infolist()
                if not infos or len(infos) > MAX_WHEEL_ITEMS:
                    raise STTPackageError("invalid wheel entry count")
                known: set[str] = set()
                wheel_metadata = 0
                for entry in infos:
                    key = entry.filename.casefold()
                    parts = entry.filename.split("/")
                    mode = stat.S_IFMT(entry.external_attr >> 16)
                    if (
                        not entry.filename or entry.filename.startswith("/")
                        or "\\" in entry.filename or ":" in entry.filename
                        or key in known or mode not in (0, stat.S_IFREG, stat.S_IFDIR)
                        or any(p in ("", ".", "..") for p in parts if not entry.is_dir() or p)
                        or entry.flag_bits & 1
                    ):
                        raise STTPackageError("wheel has unsafe path/link/encrypted entry")
                    known.add(key)
                    if (
                        key.endswith(".pth") or "/scripts/" in key
                        or key.endswith(".exe")
                    ):
                        raise STTPackageError("wheel startup hooks and scripts forbidden")
                    if (
                        entry.file_size > MAX_WHEEL_ENTRY_BYTES
                        or (entry.file_size and (
                            not entry.compress_size
                            or entry.file_size > entry.compress_size * MAX_WHEEL_RATIO
                        ))
                    ):
                        raise STTPackageError("wheel contains unsafe compression ratio")
                    if key.endswith(".dist-info/wheel"):
                        wheel_metadata += 1
                if wheel_metadata != 1:
                    raise STTPackageError("wheel must have a single WHEEL metadata file")
        except (zipfile.BadZipFile, OSError) as exc:
            raise STTPackageError("invalid wheel ZIP") from exc


def runtime_fingerprint(manifest: dict) -> str:
    index = {f["path"]: f["sha256"] for f in manifest["files"]}
    pairs = sorted((name, index[name]) for name in manifest["runtime"]["wheels"])
    encoded = json.dumps(
        ["stt-v4", "3.11", manifest["runtime"]["platform"], pairs],
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def runtime_dir(root: Path, manifest: dict) -> Path:
    return Path(root) / "runtime" / "environments-v4" / runtime_fingerprint(manifest)[:32]


def _marker(manifest: dict) -> dict:
    return {
        "format": RUNTIME_FORMAT,
        "fingerprint": runtime_fingerprint(manifest),
        "wheel_count": len(manifest["runtime"]["wheels"]),
    }


def runtime_ready(root: Path, manifest: dict) -> bool:
    runtime = manifest["runtime"]
    if runtime["python"] == "native":
        return True
    py = portable_python(root, require=False)
    if not py.is_file() or py.is_symlink():
        return False
    if not runtime["wheels"]:
        return True
    location = runtime_dir(root, manifest)
    marker = location / MARKER
    if (location.is_symlink() or not (location / "site-packages").is_dir()
        or marker.is_symlink() or not marker.is_file()):
        return False
    try:
        return json.loads(marker.read_text(encoding="utf-8")) == _marker(manifest)
    except (ValueError, OSError):
        return False


def _remove_absolute_wheel_origin(site: Path) -> None:
    """Remove uv's build-machine file:/// metadata and update wheel RECORD.

    Absolute direct_url.json values point to staging locations that disappear
    when the portable folder moves; keeping them violates relocatable metadata.
    The v4 package's SHA256 manifest retains provenance of original wheel data.
    """
    for metadata in site.glob("*.dist-info"):
        origin = metadata / "direct_url.json"
        if not origin.is_file():
            continue
        if origin.is_symlink():
            raise STTPackageError("unsafe installed wheel metadata link")
        origin.unlink()
        record = metadata / "RECORD"
        if not record.is_file() or record.is_symlink():
            raise STTPackageError("wheel installation missing RECORD")
        relative = origin.relative_to(site).as_posix().casefold()
        with record.open("r", encoding="utf-8", newline="") as stream:
            rows = list(csv.reader(stream))
        kept = [row for row in rows if not row or row[0].casefold() != relative]
        with record.open("w", encoding="utf-8", newline="") as stream:
            writer = csv.writer(stream, lineterminator="\n")
            writer.writerows(kept)


def prepare_runtime(root: Path, manifest: dict, stage: Path) -> bool:
    """Make a fingerprinted offline environment. Return True if newly built."""
    runtime = manifest["runtime"]
    if runtime["python"] == "native" or not runtime["wheels"]:
        # No dependencies to install. The model can be copied on a computer
        # without the Python worker runtime and activated after it is present.
        return False
    py = portable_python(root)
    if runtime_ready(root, manifest):
        return False
    validate_python311(py)

    validate_wheels(manifest, stage)
    uv = portable_uv(root)
    location = runtime_dir(root, manifest)
    base = location.parent
    base.mkdir(parents=True, exist_ok=True)
    if (base.is_symlink() or location.is_symlink()
        or location.exists() or not base.resolve().is_relative_to(root.resolve())):
        raise STTPackageError("runtime environment directory is not available")
    scratch = Path(tempfile.mkdtemp(prefix=".stt-runtime-", dir=base))
    try:
        site = scratch / "site-packages"
        wheels = [str(stage.joinpath(*r.split("/"))) for r in runtime["wheels"]]
        cmd = [
            str(uv), "pip", "install", "--offline", "--no-index", "--no-cache",
            "--only-binary", ":all:", "--no-deps", "--python", str(py),
            "--target", str(site), *wheels,
        ]
        env = os.environ.copy()
        env.update({
            "UV_OFFLINE": "1", "PIP_NO_INDEX": "1", "UV_NO_PROGRESS": "1",
            "PYTHONNOUSERSITE": "1", "UV_CACHE_DIR": str(root / "cache" / "uv"),
            "UV_PYTHON_DOWNLOADS": "never",
            "HOME": str(root / "data"),
        })
        (root / "cache" / "uv").mkdir(parents=True, exist_ok=True)
        completed = subprocess.run(
            cmd, cwd=str(root), env=env,
            capture_output=True, text=True, timeout=900, check=False,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if completed.returncode != 0 or not site.is_dir():
            raise STTPackageError(
                "offline uv wheel installation failed: "
                + (completed.stderr or completed.stdout)[-400:]
            )
        _remove_absolute_wheel_origin(site)
        (scratch / MARKER).write_text(
            json.dumps(_marker(manifest), sort_keys=True) + "\n",
            encoding="utf-8",
        )
        scratch.rename(location)
        return True
    finally:
        if scratch.exists():
            shutil.rmtree(scratch)


def build_worker_command(root: Path, model_dir: Path, manifest: dict) -> list[str]:
    """Construct a command from a *validated* installed manifest, not raw input."""
    engine = manifest["engine"]
    entry = model_dir.joinpath(*engine["entrypoint"].split("/"))
    if not entry.is_file() or entry.is_symlink():
        raise STTPackageError("installed worker entrypoint is missing")
    if manifest["runtime"]["python"] == "native":
        return [str(entry), "--model-dir", str(model_dir)]
    if not runtime_ready(root, manifest):
        raise STTPackageError("portable STT Python runtime is not ready")
    py = portable_python(root)
    bootstrap = Path(root) / "runtime" / "tools" / "worker_bootstrap.py"
    if not bootstrap.is_file() or bootstrap.is_symlink():
        raise STTPackageError("portable worker bootstrap missing")
    command = [
        # -I ignores PYTHON* environment variables on Windows. Explicit
        # UTF-8 mode is essential for Thai transcript JSON on stdout.
        str(py), "-X", "utf8", "-I", "-S", "-B", "-u", str(bootstrap),
        "--worker", str(entry), "--model-dir", str(model_dir),
    ]
    if manifest["runtime"]["wheels"]:
        command.extend([
            "--site-packages",
            str(runtime_dir(root, manifest) / "site-packages"),
        ])
    return command
