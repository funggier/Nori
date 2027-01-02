"""LocalPython TTS V4 host. Audio/text are exchanged over private pipes only."""
from __future__ import annotations
import argparse, base64, hashlib, json, os, re, subprocess, sys, tempfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent))
from tts import universal_model_v4 as p
from windows_job import own_child_lifetime

def digest(path):
    with path.open("rb") as f: return hashlib.file_digest(f,"sha256").hexdigest()

def canonical(m):
    return hashlib.sha256(json.dumps(m,sort_keys=True,ensure_ascii=True,separators=(",",":")).encode()).hexdigest()

def tree_digest(folder):
    if folder.is_symlink() or not folder.is_dir(): raise ValueError("dependency environment missing")
    h=hashlib.sha256()
    for f in sorted(folder.rglob("*"),key=lambda f:f.relative_to(folder).as_posix()):
        if f.is_symlink() or not f.resolve().is_relative_to(folder.resolve()): raise ValueError("unsafe dependency environment")
        if f.is_file():
            h.update(f.relative_to(folder).as_posix().encode()); h.update(b"\x00"); h.update(digest(f).encode())
    return h.hexdigest()

def validate(m):
    if m["package"]["kind"]!="tts" or m["runtime"]["python"]!="3.11" or m["engine"]["entrypoint"]!="plugin/worker.py": raise ValueError("LocalPython TTS requires a Python 3.11 TTS worker")

def rights(m): return {"usage":"review-required",**m["rights"]}
def trust_file(root,m):
    q=m["package"]
    return root/"trust-tts"/(q["id"]+"@"+q["version"]+".json")
def read_trust(root,m):
    f=trust_file(root,m)
    if f.is_symlink() or not f.is_file() or f.stat().st_size>4096: return None
    try:
        r=json.loads(f.read_text("utf-8"))
        if r.get("manifestSha256")==canonical(m) and re.fullmatch("[a-f0-9]{64}",r.get("archiveSha256","")): return r
    except (OSError,ValueError,TypeError): pass
    return None

def write_trust(root,m,sha):
    f=trust_file(root,m)
    f.parent.mkdir(exist_ok=True)
    if f.parent.is_symlink() or not f.parent.resolve().is_relative_to(root.resolve()): raise ValueError("unsafe trust folder")
    rec={"manifestSha256":canonical(m),"archiveSha256":sha,"dependencySha256":tree_digest(p.runtime_dir(root,m)) if m["runtime"]["wheels"] else None}
    with tempfile.NamedTemporaryFile(mode="w",encoding="utf-8",dir=f.parent,delete=False) as stream:
        tmp=Path(stream.name); json.dump(rec,stream)
    try: os.replace(tmp,f)
    finally: tmp.unlink(missing_ok=True)

def verify(root,m,folder):
    validate(m)
    trust=read_trust(root,m)
    if not trust: raise ValueError("external code trust missing or manifest changed")
    known={"manifest.json"}|{r["path"] for r in m["files"] if not r["path"].startswith("runtime/wheels/")}
    for f in folder.rglob("*"):
        if f.is_symlink() or not f.resolve().is_relative_to(folder.resolve()) or (f.is_file() and f.relative_to(folder).as_posix() not in known): raise ValueError("unsafe extra model files")
    for r in m["files"]:
        if not r["path"].startswith("runtime/wheels/") and digest(folder/r["path"])!=r["sha256"]: raise ValueError("model asset SHA-256 mismatch")
    if m["runtime"]["wheels"] and trust.get("dependencySha256")!=tree_digest(p.runtime_dir(root,m)): raise ValueError("dependency SHA-256 mismatch")

def find(root,id,version):
    if not p._ID.fullmatch(id or "") or not p._VERSION.fullmatch(version or ""): raise ValueError("invalid model ID")
    for m,folder in p.installed_packages(root):
        if m["package"]["id"]==id and m["package"]["version"]==version: return m,folder
    raise ValueError("model not installed")

def reply(value):
    sys.stdout.buffer.write(json.dumps(value,ensure_ascii=True,separators=(",",":")).encode()+b"\n");sys.stdout.buffer.flush()

def synth(root,m,folder,voice,resident=False):
    verify(root,m,folder)
    if voice not in {x["id"] for x in m["engine"]["voices"]}: raise ValueError("unknown voice")
    rate=m["engine"]["sample_rate"]
    # Preserve installation drive alias in paths, and use the verified shared bootstrap.
    cmd=[str(p.core_python(root)),"-I","-S","-B","-X","utf8","-u",str(root/"runtime"/"tools"/"worker_bootstrap.py"),"--worker",str(folder/"plugin"/"worker.py"),"--model-dir",str(folder)]
    if m["runtime"]["wheels"]: cmd += ["--site-packages",str(p.runtime_dir(root,m)/"site-packages")]
    env=os.environ.copy();env.update({"TRANSFORMERS_OFFLINE":"1","HF_HUB_OFFLINE":"1","UV_OFFLINE":"1","PIP_NO_INDEX":"1","PYTHONDONTWRITEBYTECODE":"1","PYTHONNOUSERSITE":"1"})
    with subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,cwd=str(root),env=env,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0)) as worker:
        try:
            seq=0
            def request(text,speed=1.0,seed=100,voice_id=voice):
                if voice_id not in {x["id"] for x in m["engine"]["voices"]}: raise ValueError("unknown voice")
                if type(speed) not in (int,float) or not 0.5<=speed<=5.0: raise ValueError('TTS speed must be between 0.5 and 5.0')
                if type(seed) is not int or not 0<=seed<=2147483647: raise ValueError('Invalid TTS seed')
                nonlocal seq
                seq+=1
                req={"version":1,"method":"synthesize","request_id":seq,"text":text,"voice_id":voice_id,"speed":speed,"seed":seed}
                worker.stdin.write(json.dumps(req,ensure_ascii=False,separators=(",",":")).encode()+b"\n");worker.stdin.flush()
                res=worker.stdout.readline(44_000_001)
                if not res or len(res)>44_000_000 or not res.endswith(b"\n"): raise ValueError("invalid worker response")
                r=json.loads(res)
                if r.get("version")!=1 or r.get("request_id")!=seq or r.get("ok") is not True or r.get("sample_rate")!=rate: raise ValueError("TTS worker synthesis failed")
                pcm=base64.b64decode(r["pcm16_b64"],validate=True)
                if not pcm or len(pcm)%2 or len(pcm)>32_000_000: raise ValueError("invalid PCM16 buffer")
                return pcm
            if resident:
                # Protocol v1 has no initialize/loaded verb. A successful,
                # discarded nonprivate warm-up synthesis proves readiness.
                lang=m["engine"].get("voice_language_map",{}).get(voice,m["engine"]["language"]).split("-")[0]
                warm={"th":"สวัสดี","en":"Hello","ja":"こんにちは","zh":"你好","ko":"안녕하세요","es":"Hola","fr":"Bonjour","de":"Hallo","ru":"Привет","it":"Ciao","pt":"Olá","vi":"Xin chào","id":"Halo","ar":"مرحبا","hi":"नमस्ते"}.get(lang,"Hello")
                request(warm)
                reply({"ok":True,"ready":True,"workerPid":worker.pid})
            approved=canonical(m)
            while True:
                line=sys.stdin.buffer.readline(40001)
                if not line: break
                if len(line)>40000 or not line.endswith(b"\n"): raise ValueError("oversize request")
                msg=json.loads(line)
                text=msg.get("text")
                if not isinstance(text,str) or not text.strip() or len(text)>5000: raise ValueError("invalid speech segment")
                if resident and msg.get("newJob") is True:
                    current,installed=find(root,m["package"]["id"],m["package"]["version"])
                    if canonical(current)!=approved: raise ValueError("installed model changed")
                    verify(root,current,installed)
                pcm=request(text,msg.get('speed',1.0),msg.get('seed',100),msg.get('voice',voice) if resident else voice)
                reply({"ok":True,"sampleRate":rate,"pcm":base64.b64encode(pcm).decode("ascii")})
                del pcm,text,msg,line
        finally:
            try: worker.stdin.close()
            except OSError: pass
            try: worker.wait(timeout=2)
            except subprocess.TimeoutExpired: worker.kill();worker.wait()

def main():
    a=argparse.ArgumentParser()
    a.add_argument("--root",required=True);a.add_argument("operation",choices=["list","inspect","install","uninstall","synthesize","resident"])
    for k in ("archive","sha256","id","version","voice"): a.add_argument("--"+k)
    a=a.parse_args();root=Path(os.path.abspath(a.root))
    sys.path.insert(0,str(root/"runtime"/"python"/"Lib"/"site-packages"/"pip"/"_vendor"))
    if a.operation in ("install","synthesize","resident"): own_child_lifetime()
    if a.operation=="list":
        rows=[]
        for m,folder in p.installed_packages(root):
            validate(m);q=m["package"]; t=read_trust(root,m); ready=bool(t) and p.ready(root,m)
            rows.append({"id":q["id"]+"@"+q["version"],"label":q["title"]+" ("+q["version"]+")","available":ready,"trusted":bool(t),"rights":rights(m),"voices":m["engine"]["voices"],"languages":q["languages"],"sampleRate":m["engine"]["sample_rate"]})
        return {"models":rows}
    if a.operation in ("inspect","install"):
        archive=Path(a.archive);sha=digest(archive)
        if a.operation=="install" and sha!=a.sha256: raise ValueError("archive SHA-256 mismatch")
        m=p.inspect_archive(archive);validate(m)
        if sha!=digest(archive): raise ValueError("archive changed")
        result={"package":m["package"],"rights":rights(m),"runtime":m["runtime"],"sha256":sha,"requiresTrust":True,"voices":m["engine"]["voices"],"sampleRate":m["engine"]["sample_rate"],"licenseFiles":[f["path"] for f in m["files"] if any(x in Path(f["path"]).name.lower() for x in ("license","notice","attribution","readme"))],"warning":"External Python worker runs with your OS permissions."}
        if a.operation=="install":
            # Never bless an existing unverified wheel tree with a new package
            # trust record. A reused fingerprint must have a prior matching
            # approved dependency digest.
            if m["runtime"]["wheels"] and p.runtime_dir(root,m).exists():
                previous=[read_trust(root,old) for old,_ in p.installed_packages(root) if p.fingerprint(old)==p.fingerprint(m)]
                current=tree_digest(p.runtime_dir(root,m))
                if not any(t and t.get("dependencySha256")==current for t in previous):
                    raise ValueError("existing dependency runtime has no matching approved SHA-256")
            p.install(archive,root=root)
            installed,_=find(root,m["package"]["id"],m["package"]["version"])
            if canonical(installed)!=canonical(m): raise ValueError("installed manifest mismatch")
            write_trust(root,installed,sha);result.update(workerStarted=False,activationReady=True)
        return result
    m,folder=find(root,a.id,a.version)
    if a.operation=="uninstall":
        verify(root,m,folder);result=p.remove(a.id,a.version,root=root);trust_file(root,m).unlink(missing_ok=True);return {"removed":result}
    synth(root,m,folder,a.voice,resident=a.operation=="resident")
    return None
if __name__=="__main__":
    try:
        result=main()
        if result is not None: reply({"ok":True,"result":result})
    except Exception as exc:
        # Never leak user speech text, worker diagnostics or payload data.
        reply({"ok":False,"error":str(exc)[:500] if isinstance(exc,ValueError) else type(exc).__name__})
        raise SystemExit(2)
