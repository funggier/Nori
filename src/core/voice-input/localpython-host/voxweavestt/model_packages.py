"""Offline Universal .vwmodel v4 STT package inspection and installation.

Archive layout, format and metadata follow VoxWeaveTTS Universal v4.
The STT kind and protocol=2 are an additive *extension* that older
VoxWeaveTTS versions do not recognize.

This code does not execute untrusted model workers when installing.
No online dependency resolution, network, or package repair occurs.
"""

from __future__ import annotations

import hashlib
import json
import os
import platform
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import tempfile
import zipfile

FORMAT = "voxweavetts.model-package"
FORMAT_VERSION = 4
STT_PROTOCOL = 2
MAX_MANIFEST_BYTES = 131072
MAX_FILES = 512
MAX_UNCOMPRESSED = 12_000_000_000
MAX_RATIO = 1500
MAX_ARCHIVE_BYTES = 12_000_000_000
_ID = re.compile(r"[a-z][a-z0-9-]{1,39}\Z")
_VERSION = re.compile(r"(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\Z")
_LANGUAGE = re.compile(r"[a-z]{2,3}(?:-[A-Za-z]{2,4})?\Z")
_SHA = re.compile(r"[a-f0-9]{64}\Z")
_ALLOWED_SUFFIX = {
    ".py", ".txt", ".json", ".md", ".bin", ".npy", ".onnx", ".safetensors",
    ".model", ".fst", ".utf8", ".whl", ".pt", ".pth", ".tflite", ".vocab",
    ".yaml", ".yml", ".so", ".dll", ".exe", ".pyd", ".dat", ".spm",
    ".bpe", ".cfg", ".wav",
}
_WIN_DEVICE = {"CON", "PRN", "AUX", "NUL"} | {
    f"{p}{i}" for p in ("COM", "LPT") for i in range(1, 10)
}
_MARKER = ".nori-localpython-installed.json"


class STTPackageError(ValueError):
    """A package could not be safely validated or installed."""


def _asset_path(name: object) -> str:
    if not isinstance(name, str) or not 1 <= len(name) <= 230:
        raise STTPackageError("invalid package entry path")
    if name.startswith("/") or "\\" in name or ":" in name:
        raise STTPackageError("absolute or Windows package path forbidden")
    posix = PurePosixPath(name)
    parts = posix.parts
    if (
        len(parts) > 7 or posix.as_posix() != name
        or any(
            p in ("", ".", "..") or p.startswith(".")
            or p.endswith((" ", ".")) or p.split(".")[0].upper() in _WIN_DEVICE
            or any(ord(c) < 33 or c in '<>"|?*' for c in p)
            for p in parts
        )
        or posix.suffix.lower() not in _ALLOWED_SUFFIX
    ):
        raise STTPackageError("unsafe or unsupported package entry path")
    return name


def _exact_object(obj: object, keys: set[str], label: str) -> dict:
    if not isinstance(obj, dict) or set(obj) != keys:
        raise STTPackageError(f"invalid {label} fields")
    return obj


def validate_manifest(obj: object) -> dict:
    m = _exact_object(
        obj,
        {"format", "format_version", "package", "engine", "runtime", "rights", "files"},
        "v4 manifest",
    )
    if m["format"] != FORMAT or type(m["format_version"]) is not int or m["format_version"] != FORMAT_VERSION:
        raise STTPackageError("expected Universal .vwmodel v4 archive")

    pkg = _exact_object(
        m["package"], {"id", "version", "title", "kind", "languages"}, "package"
    )
    if (
        not isinstance(pkg["id"], str) or not _ID.fullmatch(pkg["id"])
        or not isinstance(pkg["version"], str) or not _VERSION.fullmatch(pkg["version"])
        or pkg["kind"] != "stt"
        or not isinstance(pkg["title"], str) or not 1 <= len(pkg["title"]) <= 120
        or not isinstance(pkg["languages"], list) or not 1 <= len(pkg["languages"]) <= 128
        or any(not isinstance(x, str) or not _LANGUAGE.fullmatch(x) for x in pkg["languages"])
        or len(set(pkg["languages"])) != len(pkg["languages"])
    ):
        raise STTPackageError("invalid STT package identity or languages")

    engine = _exact_object(
        m["engine"], {"protocol", "entrypoint", "operation", "capabilities"}, "engine"
    )
    if (
        type(engine["protocol"]) is not int or engine["protocol"] != STT_PROTOCOL
        or engine["entrypoint"] not in ("plugin/worker.py", "plugin/worker.exe")
        or engine["operation"] != "transcribe_stream"
    ):
        raise STTPackageError("unsupported STT worker protocol or entrypoint")

    # Optional v4 extension: old workers retain the original exact schema.
    # Only workers that explicitly declare support may receive multiple
    # manual language choices in open_stream; never silently use auto.
    capability_fields = {"streaming", "partial", "final", "sample_rates", "channels"}
    raw_caps = engine["capabilities"]
    if not isinstance(raw_caps, dict):
        raise STTPackageError("STT capabilities must be an object")
    if "language_candidates" in raw_caps:
        capability_fields.add("language_candidates")
    capabilities = _exact_object(raw_caps, capability_fields, "STT capabilities")
    if "language_candidates" in capabilities and type(capabilities["language_candidates"]) is not bool:
        raise STTPackageError("language_candidates must be boolean")
    if (
        capabilities["streaming"] is not True
        or type(capabilities["partial"]) is not bool
        or capabilities["final"] is not True
        or not isinstance(capabilities["sample_rates"], list)
        or not 1 <= len(capabilities["sample_rates"]) <= 16
        or any(type(x) is not int or not 8000 <= x <= 192000 for x in capabilities["sample_rates"])
        or len(set(capabilities["sample_rates"])) != len(capabilities["sample_rates"])
        or capabilities["channels"] != [1]
    ):
        raise STTPackageError("invalid mono streaming STT capabilities")

    runtime = _exact_object(m["runtime"], {"python", "platform", "wheels"}, "runtime")
    if (
        runtime["python"] not in ("3.11", "native")
        or runtime["platform"] not in ("windows-x64", "any")
        or not isinstance(runtime["wheels"], list)
        or len(runtime["wheels"]) > MAX_FILES
        or (runtime["python"] == "native") != (engine["entrypoint"] == "plugin/worker.exe")
        or (runtime["python"] == "native" and runtime["wheels"])
    ):
        raise STTPackageError("unsupported v4 runtime configuration")

    rights = m["rights"]
    rights_fields = {"spdx", "url", "attribution", "source"}
    if (
        not isinstance(rights, dict)
        or not rights_fields.issubset(rights) or set(rights)-rights_fields-{"review_status","usage"}
        or not isinstance(rights["spdx"], str) or not 1 <= len(rights["spdx"]) <= 80
        or not isinstance(rights["url"], str) or not rights["url"].startswith("https://")
        or len(rights["url"]) > 350
        or not isinstance(rights["attribution"], str)
        or not 1 <= len(rights["attribution"]) <= 1000
        or not isinstance(rights["source"], str)
        or not rights["source"].startswith("https://")
        or len(rights["source"]) > 350
        or ("review_status" in rights
            and rights["review_status"] not in ("declared", "review_required", "hold"))
        or ("usage" in rights and rights["usage"] not in ("personal-only","commercial-allowed","review-required"))
    ):
        raise STTPackageError("missing/invalid rights declaration")

    files = m["files"]
    if not isinstance(files, list) or not 2 <= len(files) <= MAX_FILES:
        raise STTPackageError("invalid file index")
    index = {}
    total = 0
    for row in files:
        row = _exact_object(row, {"path", "size", "sha256"}, "file index")
        name = _asset_path(row["path"])
        key = name.casefold()
        if (
            key == "manifest.json" or key in index
            or type(row["size"]) is not int or not 0 < row["size"] <= MAX_UNCOMPRESSED
            or not isinstance(row["sha256"], str) or not _SHA.fullmatch(row["sha256"])
        ):
            raise STTPackageError("duplicate, oversized or unpinned asset")
        if name.endswith(".py") and not name.startswith("plugin/"):
            raise STTPackageError("Python worker modules must stay in plugin/")
        if name.endswith((".dll", ".so", ".pyd")) and not (
            name.startswith("plugin/") or name.startswith("assets/")
        ):
            raise STTPackageError("native libraries outside approved namespaces")
        if name.endswith(".exe") and name != "plugin/worker.exe":
            raise STTPackageError("undeclared executable in model package")
        if name.endswith(".whl") and not name.startswith("runtime/wheels/"):
            raise STTPackageError("wheels must stay in runtime/wheels/")
        total += row["size"]
        index[key] = row
    if total > MAX_UNCOMPRESSED:
        raise STTPackageError("package exceeds maximum size")
    if engine["entrypoint"].casefold() not in index:
        raise STTPackageError("missing declared worker entrypoint")

    wheel_names = runtime["wheels"]
    if (
        not all(isinstance(w, str) for w in wheel_names)
        or len(set(wheel_names)) != len(wheel_names)
        or any(
            not w.startswith("runtime/wheels/") or not w.endswith(".whl")
            or w.casefold() not in index
            for w in wheel_names
        )
        or {row["path"] for row in files if row["path"].endswith(".whl")} != set(wheel_names)
    ):
        raise STTPackageError("runtime wheel index is incomplete or invalid")
    return m


def _read_archive(path: Path) -> dict:
    if path.suffix.lower() != ".lpmodel" or not path.is_file() or path.is_symlink():
        raise STTPackageError("select an existing local .lpmodel file")
    if path.stat().st_size > MAX_ARCHIVE_BYTES:
        raise STTPackageError("model ZIP exceeds archive size limit")
    try:
        with zipfile.ZipFile(path) as archive:
            infos = archive.infolist()
            if (
                not 3 <= len(infos) <= MAX_FILES + 1
                or infos[0].filename != "manifest.json"
                or infos[0].file_size > MAX_MANIFEST_BYTES
            ):
                raise STTPackageError("manifest.json must be first; invalid ZIP layout")
            try:
                manifest = validate_manifest(
                    json.loads(archive.read(infos[0]).decode("utf-8"))
                )
            except (ValueError, UnicodeError) as exc:
                raise STTPackageError("invalid v4 STT manifest") from exc
            index = {r["path"].casefold(): r for r in manifest["files"]}
            found = {info.filename.casefold() for info in infos}
            if found != set(index) | {"manifest.json"} or len(found) != len(infos):
                raise STTPackageError("ZIP index does not match manifest")
            for info in infos:
                mode = stat.S_IFMT(info.external_attr >> 16)
                if info.is_dir() or info.flag_bits & 1 or mode == stat.S_IFLNK:
                    raise STTPackageError("ZIP links, directories and encryption forbidden")
                if info.filename == "manifest.json":
                    continue
                row = index[info.filename.casefold()]
                if (
                    row["path"] != info.filename or row["size"] != info.file_size
                    or info.compress_size <= 0
                    or info.file_size > info.compress_size * MAX_RATIO
                ):
                    raise STTPackageError("unsafe ZIP entry or compression ratio")
            return manifest
    except (OSError, zipfile.BadZipFile) as exc:
        raise STTPackageError("unreadable .lpmodel ZIP") from exc


def inspect(path: str | Path, *, verify_hashes: bool = True) -> dict:
    """Inspect all metadata and optionally verify *each* asset's digest."""
    archive_path = Path(path)
    manifest = _read_archive(archive_path)
    if verify_hashes:
        with zipfile.ZipFile(archive_path) as archive:
            for row in manifest["files"]:
                digest = hashlib.sha256()
                size = 0
                with archive.open(row["path"]) as stream:
                    for block in iter(lambda: stream.read(1024 * 1024), b""):
                        size += len(block)
                        if size > row["size"]:
                            raise STTPackageError("file exceeds declared size")
                        digest.update(block)
                if size != row["size"] or digest.hexdigest() != row["sha256"]:
                    raise STTPackageError(f"hash mismatch: {row['path']}")
    return manifest


def _base(root: Path) -> Path:
    return root / "models" / "universal" / "v4" / "stt"


def _target(root: Path, manifest: dict) -> Path:
    pkg = manifest["package"]
    return _base(root) / pkg["id"] / pkg["version"]


def _safe_parent(root: Path, target: Path) -> None:
    root = root.resolve()
    if not target.resolve().is_relative_to(root):
        raise STTPackageError("model target escapes application root")
    path = root
    for component in target.relative_to(root).parts:
        path = path / component
        if path.is_symlink():
            raise STTPackageError("symlink in model installation path")


def _marker(manifest: dict) -> dict:
    return {
        "managed_by": "NoriLocalPython",
        "format_version": 4,
        "kind": "stt",
        "id": manifest["package"]["id"],
        "version": manifest["package"]["version"],
    }


def _installed_record(folder: Path) -> dict | None:
    try:
        if folder.is_symlink() or not folder.is_dir():
            return None
        marker = folder / _MARKER
        manifest_path = folder / "manifest.json"
        if (
            marker.is_symlink() or manifest_path.is_symlink()
            or not marker.is_file() or not manifest_path.is_file()
            or marker.stat().st_size > MAX_MANIFEST_BYTES
            or manifest_path.stat().st_size > MAX_MANIFEST_BYTES
        ):
            return None
        manifest = validate_manifest(json.loads(manifest_path.read_text("utf-8")))
        if json.loads(marker.read_text("utf-8")) != _marker(manifest):
            return None
        if (folder.parent.name, folder.name) != (
            manifest["package"]["id"], manifest["package"]["version"]
        ):
            return None
        return manifest
    except (OSError, ValueError, UnicodeError):
        return None


def _runtime_ready(root: Path, manifest: dict) -> bool:
    from .runtime_tools import runtime_ready
    if manifest['runtime']['python'] == 'native':
        return True
    return runtime_ready(root, manifest)


def list_installed(root: str | Path) -> list[dict]:
    base = _base(Path(root))
    if not base.is_dir() or base.is_symlink():
        return []
    result = []
    for package_folder in base.iterdir():
        if not package_folder.is_dir() or package_folder.is_symlink():
            continue
        for version_folder in package_folder.iterdir():
            found = _installed_record(version_folder)
            if found is not None:
                result.append({
                    "id": found["package"]["id"],
                    "version": found["package"]["version"],
                    "title": found["package"]["title"],
                    "languages": found["package"]["languages"],
                    "language_candidates": found["engine"]["capabilities"].get("language_candidates", False),
                    "runtime": found["runtime"]["python"],
                    "wheels": len(found["runtime"]["wheels"]),
                    "activation_ready": _runtime_ready(root, found)
                })
    return sorted(result, key=lambda d: (d["id"], d["version"]))


def install(archive: str | Path, *, root: str | Path) -> dict:
    """Install validated local assets only. No model is automatically run."""
    root_path = Path(root).resolve()
    manifest = inspect(archive)
    if manifest['runtime']['platform'] == 'windows-x64' and (
        os.name != 'nt' or platform.machine().lower() not in ('amd64', 'x86_64')
    ):
        raise STTPackageError('this model requires Windows x64')
    target = _target(root_path, manifest)
    _safe_parent(root_path, target)
    if target.exists() or target.is_symlink():
        raise STTPackageError("this model package version is already installed")
    target.parent.mkdir(parents=True, exist_ok=True)
    _safe_parent(root_path, target)
    stage = Path(tempfile.mkdtemp(prefix=".stt-v4-stage-", dir=target.parent))
    try:
        with zipfile.ZipFile(archive) as z:
            for row in manifest["files"]:
                output = stage.joinpath(*PurePosixPath(row["path"]).parts)
                output.parent.mkdir(parents=True, exist_ok=True)
                digest = hashlib.sha256()
                written = 0
                with z.open(row["path"]) as src, output.open("xb") as dst:
                    for block in iter(lambda: src.read(1024 * 1024), b""):
                        written += len(block)
                        if written > row["size"]:
                            raise STTPackageError("asset exceeds declared size")
                        digest.update(block)
                        dst.write(block)
                if written != row["size"] or digest.hexdigest() != row["sha256"]:
                    raise STTPackageError("asset changed during installation")
        from .runtime_tools import prepare_runtime
        prepare_runtime(root_path, manifest, stage)
        (stage / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", "utf-8"
        )
        (stage / _MARKER).write_text(
            json.dumps(_marker(manifest), ensure_ascii=False, indent=2) + "\n", "utf-8"
        )
        if target.exists() or target.is_symlink():
            raise STTPackageError("installation path became occupied")
        stage.rename(target)
        return {
            "id": manifest["package"]["id"],
            "version": manifest["package"]["version"],
            "installed_at": str(target),
            "worker_started": False,
            "activation_ready": _runtime_ready(root_path, manifest),
            "rights": {
                "spdx": manifest["rights"]["spdx"],
                "source": manifest["rights"]["source"],
                "review_status": manifest["rights"].get("review_status", "declared"),
            },
            "warning": "external worker code has the current user's Windows permissions",
        }
    finally:
        if stage.exists():
            shutil.rmtree(stage)


def load_installed(
    package_id: str, version: str, *, root: str | Path,
    verify_assets: bool = True,
) -> tuple[dict, Path]:
    """Return a managed package only after checking ownership and its hashes."""
    if not isinstance(package_id, str) or not _ID.fullmatch(package_id):
        raise STTPackageError("invalid package id")
    if not isinstance(version, str) or not _VERSION.fullmatch(version):
        raise STTPackageError("invalid package version")
    root_path = Path(root).resolve()
    target = _base(root_path) / package_id / version
    _safe_parent(root_path, target)
    m = _installed_record(target)
    if m is None:
        raise STTPackageError("model is not installed or ownership marker is invalid")
    if verify_assets:
        for row in m["files"]:
            file = target.joinpath(*row["path"].split("/"))
            if not file.is_file() or file.is_symlink() or file.stat().st_size != row["size"]:
                raise STTPackageError("installed package asset is absent or modified")
            with file.open("rb") as handle:
                actual = hashlib.file_digest(handle, "sha256").hexdigest()
            if actual != row["sha256"]:
                raise STTPackageError("installed package asset SHA-256 mismatch")
    return m, target


def uninstall(
    package_id: str, version: str, *, root: str | Path,
) -> dict:
    """Remove only a version with the exact VoxWeaveSTT ownership marker."""
    if not _ID.fullmatch(package_id) or not _VERSION.fullmatch(version):
        raise STTPackageError("invalid package id or version")
    root_path = Path(root).resolve()
    target = _base(root_path) / package_id / version
    _safe_parent(root_path, target)
    manifest = _installed_record(target)
    if manifest is None or manifest["package"]["id"] != package_id or manifest["package"]["version"] != version:
        raise STTPackageError("not an installed NoriLocalPython-managed model package")
    # Refuse to delete unknown user files or links placed inside a managed folder.
    known = {
        "manifest.json", _MARKER,
        *(row["path"] for row in manifest["files"]),
    }
    for child in target.rglob("*"):
        if child.is_symlink():
            raise STTPackageError("managed package contains a symlink; refusing removal")
        if child.is_file() and child.relative_to(target).as_posix() not in known:
            raise STTPackageError("managed package has unknown files; refusing removal")
    shutil.rmtree(target)
    # Shared runtime remains as a reusable offline cache; never delete
    # potential user-added files during package uninstall.
    if not any(target.parent.iterdir()):
        target.parent.rmdir()
    return {"uninstalled": True, "id": package_id, "version": version}
