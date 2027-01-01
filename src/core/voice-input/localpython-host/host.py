"""Nori's LocalPython package host. JSON stdout only, PCM/WAV only via stdin.
Core code from VoxWeaveSTT v0.1.6, pinned source noted in README.
"""
from __future__ import annotations
import argparse, hashlib, io, json, os, re, sys, tempfile, uuid, wave
from pathlib import Path

# -I -S -B disables ambient user site, PYTHONPATH, startup hooks and bytecode.
host = Path(__file__).resolve().parent
sys.path.insert(0, str(host))
from voxweavestt import model_packages as packages, runtime_tools as runtime
from voxweavestt.stt_worker import STTWorkerClient
from windows_job import own_child_lifetime

def canonical_digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode("utf-8")).hexdigest()

def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def tree_digest(root):
    """Pin the installed dependency environment bytes, not merely its name."""
    if not root.is_dir() or root.is_symlink():
        raise RuntimeError("dependency environment missing")
    h=hashlib.sha256()
    for item in sorted(root.rglob("*"), key=lambda p:p.relative_to(root).as_posix()):
        if item.is_symlink() or not item.resolve().is_relative_to(root.resolve()):
            raise RuntimeError("unsafe dependency environment link")
        if item.is_file():
            h.update(item.relative_to(root).as_posix().encode("utf-8"))
            h.update(b"\0")
            h.update(digest(item).encode("ascii"))
    return h.hexdigest()

def trust_file(root, pkg, version):
    # IDs already validated by list/load; never trust caller's arbitrary paths.
    return root/"trust"/(pkg+"@"+version+".json")

def read_trust(root, manifest):
    p=manifest["package"]
    dest=trust_file(root,p["id"],p["version"])
    if dest.is_symlink() or not dest.is_file() or dest.stat().st_size>4096:
        return None
    try:
        record=json.loads(dest.read_text("utf-8"))
        if (record.get("manifestSha256")!=canonical_digest(manifest)
            or not re.fullmatch(r"[a-f0-9]{64}",record.get("archiveSha256",""))):
            return None
        return record
    except (ValueError,OSError,TypeError):
        return None

def write_trust(root,manifest,archive_sha):
    p=manifest["package"]
    record={"manifestSha256":canonical_digest(manifest),"archiveSha256":archive_sha,
            "dependencySha256":tree_digest(runtime.runtime_dir(root,manifest)) if manifest["runtime"]["wheels"] else None}
    dest=trust_file(root,p["id"],p["version"])
    dest.parent.mkdir(parents=True,exist_ok=True)
    if dest.parent.is_symlink() or not dest.parent.resolve().is_relative_to(root.resolve()):
        raise RuntimeError("unsafe trust directory")
    with tempfile.NamedTemporaryFile(mode="w",encoding="utf-8",dir=dest.parent,delete=False) as f:
        tmp=Path(f.name)
        json.dump(record,f)
    try:
        os.replace(tmp,dest)
    finally:
        tmp.unlink(missing_ok=True)

def validate_provider(manifest):
    if manifest["runtime"]["python"]!="3.11" or manifest["engine"]["entrypoint"]!="plugin/worker.py":
        raise ValueError("LocalPython supports Python 3.11 workers only")
    if 16000 not in manifest["engine"]["capabilities"]["sample_rates"]:
        raise ValueError("LocalPython requires 16 kHz mono capability")

def public_rights(manifest):
    return {"usage":"review-required",**manifest["rights"]}

def list_models(root):
    result=[]
    for row in packages.list_installed(root):
        manifest,_=packages.load_installed(row["id"],row["version"],root=root,verify_assets=False)
        try:
            validate_provider(manifest)
        except ValueError:
            continue
        trust=read_trust(root,manifest)
        ready=row["activation_ready"] and trust is not None
        result.append({"id":row["id"]+"@"+row["version"],"label":row["title"]+" ("+row["version"]+")",
                       "available":ready,"trusted":trust is not None,"rights":public_rights(manifest),
                       "languages":row["languages"],
                       **({} if ready else {"reason":"model trust or offline runtime is not ready"})})
    return result

def verify_exact_model_tree(target, manifest):
    known={"manifest.json",packages._MARKER,*[f["path"] for f in manifest["files"]]}
    for item in target.rglob("*"):
        if item.is_symlink() or not item.resolve().is_relative_to(target.resolve()):
            raise RuntimeError("installed model contains an unsafe link")
        if item.is_file() and item.relative_to(target).as_posix() not in known:
            raise RuntimeError("installed model contains unapproved extra files")

def transcribe(root,pkg_id,version):
    manifest,physical_model_dir=packages.load_installed(pkg_id,version,root=root,verify_assets=True)
    model_dir=root/'models'/'universal'/'v4'/'stt'/pkg_id/version
    if model_dir.resolve()!=physical_model_dir.resolve(): raise RuntimeError('model alias does not match approved installation')
    validate_provider(manifest)
    verify_exact_model_tree(physical_model_dir,manifest)
    trust=read_trust(root,manifest)
    if not trust:
        raise RuntimeError("approved model digest changed or external-code trust missing")
    if manifest["runtime"]["wheels"] and tree_digest(runtime.runtime_dir(root,manifest))!=trust.get("dependencySha256"):
        raise RuntimeError("installed dependency environment SHA-256 mismatch")
    raw=sys.stdin.buffer.read(44+32000*120+65536+1)
    if len(raw)>44+32000*120+65536:
        raise ValueError("WAV input exceeds limit")
    with wave.open(io.BytesIO(raw),"rb") as audio:
        if (audio.getframerate(),audio.getnchannels(),audio.getsampwidth(),audio.getcomptype())!=(16000,1,2,"NONE"):
            raise ValueError("expected mono PCM16 WAV at 16 kHz")
        if not 0<audio.getnframes()<=16000*120:
            raise ValueError("WAV sample count exceeds limit")
        pcm=audio.readframes(audio.getnframes())
        if len(pcm)!=audio.getnframes()*2: raise ValueError("truncated WAV")
    # Package code runs only after explicit package digest approval. Offline
    # environment flags are not a sandbox; network and OS permissions are not
    # technically blocked for an arbitrary external worker.
    env={"HF_HOME":str(root/"cache"/"huggingface"),"XDG_CACHE_HOME":str(root/"cache"),
         "TRANSFORMERS_OFFLINE":"1","HF_HUB_OFFLINE":"1","PIP_NO_INDEX":"1","UV_OFFLINE":"1"}
    output=[]
    total_chars=0
    stream_id=uuid.uuid4().hex
    def collect(response):
        nonlocal total_chars
        for e in response.get("events",[]):
            if e["type"]=="transcript.final":
                if e["stream_id"]!=stream_id: raise RuntimeError("worker returned foreign stream")
                text=e["text"].strip()
                if text:
                    total_chars+=len(text)
                    if total_chars>100000: raise RuntimeError("worker transcript exceeds limit")
                    output.append(text)
    with STTWorkerClient(runtime.build_worker_command(root,model_dir,manifest),model_dir=model_dir,timeout=120,env=env) as client:
        result=client.initialize()
        if result.get("ready") is not True or result.get("transcribes_speech") is not True:
            raise RuntimeError("worker does not report a ready speech recognizer")
        client.open_stream(stream_id,sample_rate=16000)
        for offset in range(0,len(pcm),32000):
            collect(client.push_audio(stream_id,offset//2,pcm[offset:offset+32000],sample_rate=16000))
        collect(client.finalize_stream(stream_id))
        client.request("shutdown")
    return {"text":" ".join(output)}

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--root",required=True)
    p.add_argument("operation",choices=["list","inspect","install","uninstall","transcribe"])
    p.add_argument("--archive")
    p.add_argument("--sha256")
    p.add_argument("--id")
    p.add_argument("--version")
    a=p.parse_args()
    root=Path(os.path.abspath(a.root)) # preserve installation-owned drive alias for native DLL loader
    if a.operation in ("install","transcribe"): own_child_lifetime()
    # Use the trusted embedded pip vendor's packaging metadata utilities without
    # executing pip or loading its site startup hooks.
    sys.path.insert(0,str(root/"runtime"/"python"/"Lib"/"site-packages"/"pip"/"_vendor"))
    if a.operation=="list":
        return {"models":list_models(root)}
    if a.operation in ("inspect","install"):
        archive=Path(a.archive)
        sha=digest(archive)
        if a.operation=="install" and (not a.sha256 or sha!=a.sha256):
            raise ValueError("archive SHA-256 does not match approved digest")
        manifest=packages.inspect(archive)
        validate_provider(manifest)
        if digest(archive)!=sha: raise RuntimeError("archive changed during verification")
        if a.operation=="inspect":
            return {"package":manifest["package"],"rights":public_rights(manifest),"runtime":manifest["runtime"],
                    "sha256":sha,"requiresTrust":True,"licenseFiles":[f["path"] for f in manifest["files"] if any(x in Path(f["path"]).name.lower() for x in ("license","notice","attribution","readme"))],"warning":"External Python worker runs with your OS permissions."}
        info=packages.install(archive,root=root)
        installed,_=packages.load_installed(info["id"],info["version"],root=root,verify_assets=True)
        if canonical_digest(installed)!=canonical_digest(manifest):
            raise RuntimeError("installed model differs from approved manifest")
        write_trust(root,installed,sha)
        return {"package":installed["package"],"rights":public_rights(installed),"sha256":sha,"workerStarted":False,"activationReady":info["activation_ready"]}
    if a.operation=="uninstall":
        result=packages.uninstall(a.id,a.version,root=root)
        trust_file(root,a.id,a.version).unlink(missing_ok=True)
        return result
    return transcribe(root,a.id,a.version)

if __name__=="__main__":
    try:
        print(json.dumps({"ok":True,"result":main()},ensure_ascii=True,separators=(",",":")))
    except Exception as e:
        print(json.dumps({"ok":False,"error":str(e)[:500]},ensure_ascii=True,separators=(",",":")))
        raise SystemExit(2)
