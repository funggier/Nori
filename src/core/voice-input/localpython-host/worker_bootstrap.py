"""Isolated portable Python worker bootstrap (standalone standard-library only).

Invoked with portable Python 3.11 -I, then explicitly adds the installed
model's plugin folder and its content-fingerprinted offline wheel environment.
This file is bundled under runtime/tools/ in the QA build.

Not a sandbox: a model worker still runs with the user's Windows permissions.
"""

from __future__ import annotations

import argparse
from pathlib import Path
import runpy
import sys


def main() -> int:
    # Force UTF-8 even if the portable runtime inherits Windows cp1252.
    # -I ignores PYTHONIOENCODING; stdout is a JSONL protocol channel.
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="strict")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8", errors="backslashreplace")
    parser = argparse.ArgumentParser()
    parser.add_argument("--worker", required=True)
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--site-packages")
    args = parser.parse_args()

    model_dir = Path(args.model_dir).absolute()
    worker = Path(args.worker).absolute()
    if (
        worker.resolve(strict=True) != model_dir.resolve(strict=True) / "plugin" / "worker.py"
        or not worker.is_file()
        or not worker.resolve(strict=True).is_relative_to(model_dir.resolve(strict=True))
    ):
        parser.error("worker must be the installed model's plugin/worker.py")
    if args.site_packages:
        site = Path(args.site_packages).absolute()
        if not site.is_dir() or site.name != "site-packages":
            parser.error("invalid private runtime site-packages")
        sys.path.insert(0, str(site))
    sys.path.insert(0, str(worker.parent))
    sys.argv = [str(worker), "--model-dir", str(model_dir)]
    runpy.run_path(str(worker), run_name="__main__")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
