from pathlib import Path
def find_uv(root):
    p=Path(root)/"runtime"/"tools"/"uv.exe"
    return str(p) if p.is_file() and not p.is_symlink() else None
