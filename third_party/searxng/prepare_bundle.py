# Extract the locked SearXNG source and apply the Windows compatibility change.
import shutil
import sys
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

archive_path, bundle = map(Path, sys.argv[1:])
upstream = bundle / "Upstream"
with ZipFile(archive_path) as archive:
    for item in archive.infolist():
        parts = PurePosixPath(item.filename).parts[1:]
        if item.is_dir() or not parts or (parts[0] != "searx" and parts[0] != "LICENSE"):
            continue
        if ".." in parts or any("\\" in part or ":" in part for part in parts):
            raise ValueError(f"Unexpected upstream source path: {item.filename}")
        target = upstream.joinpath(*parts)
        target.parent.mkdir(parents=True, exist_ok=True)
        with archive.open(item) as source, target.open("wb") as output:
            shutil.copyfileobj(source, output)

valkey = upstream / "searx" / "valkeydb.py"
original = valkey.read_text(encoding="utf-8")
before = (
    '        _pw = pwd.getpwuid(os.getuid())\n'
    '        logger.exception("[%s (%s)] can\'t connect valkey DB ...", _pw.pw_name, _pw.pw_uid)'
)
if "import pwd\n" not in original or before not in original:
    raise ValueError("Review the Windows Valkey compatibility change for this upstream version")
valkey.write_text(original.replace("import pwd\n", "").replace(
    before, '        logger.exception("Unable to connect to Valkey")'
), encoding="utf-8", newline="\n")

version = upstream / "searx" / "version_frozen.py"
version.write_text(
    'VERSION_STRING = "2026.12.3+e4b326b57"\n'
    'VERSION_TAG = "2026.12.3+e4b326b57"\n'
    'DOCKER_TAG = "2026.12.3-e4b326b57"\n'
    'GIT_URL = "https://github.com/searxng/searxng"\n'
    'GIT_BRANCH = "master"\n', encoding="ascii",
)
(bundle / "Python" / "python313._pth").write_text(
    "python313.zip\n.\n..\\Packages\n..\\Upstream\n", encoding="ascii",
)
