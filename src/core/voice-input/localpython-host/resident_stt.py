"""Trusted LocalPython persistent STT session. No audio or text saved."""
import argparse, base64, io, json, os, sys, uuid, wave
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import host as h
from windows_job import own_child_lifetime

def reply(obj):
    sys.stdout.buffer.write(json.dumps(obj,ensure_ascii=True,separators=(",",":")).encode()+b"\n")
    sys.stdout.buffer.flush()

def verified(root,pkg_id,version):
    m,physical=h.packages.load_installed(pkg_id,version,root=root,verify_assets=True)
    model=root/"models"/"universal"/"v4"/"stt"/pkg_id/version
    if model.resolve()!=physical.resolve(): raise ValueError("model installation identity mismatch")
    h.validate_provider(m)
    h.verify_exact_model_tree(physical,m)
    trust=h.read_trust(root,m)
    if not trust: raise ValueError("approved model trust missing")
    if m["runtime"]["wheels"] and h.tree_digest(h.runtime.runtime_dir(root,m))!=trust.get("dependencySha256"):
        raise ValueError("dependency SHA-256 mismatch")
    return m,model

def decode(client,raw):
    if len(raw)>44+32000*120+65536: raise ValueError("WAV too large")
    with wave.open(io.BytesIO(raw),"rb") as wav:
        if (wav.getframerate(),wav.getnchannels(),wav.getsampwidth(),wav.getcomptype())!=(16000,1,2,"NONE"): raise ValueError("expected mono PCM16 WAV")
        if not 0<wav.getnframes()<=16000*120: raise ValueError("invalid WAV duration")
        pcm=wav.readframes(wav.getnframes())
        if len(pcm)!=wav.getnframes()*2: raise ValueError("truncated WAV")
    sid=uuid.uuid4().hex
    segments=[];total=0
    def collect(res):
        nonlocal total
        for e in res.get("events",[]):
            if e["type"]=="transcript.final":
                if e["stream_id"]!=sid: raise ValueError("foreign stream")
                val=e["text"].strip()
                total+=len(val)
                if total>100000: raise ValueError("transcript too large")
                if val:segments.append(val)
    client.open_stream(sid,sample_rate=16000)
    try:
        for offset in range(0,len(pcm),32000): collect(client.push_audio(sid,offset//2,pcm[offset:offset+32000],sample_rate=16000))
        collect(client.finalize_stream(sid))
    except BaseException:
        try: client.cancel_stream(sid)
        except Exception: pass
        raise
    return " ".join(segments)

def main():
    parser=argparse.ArgumentParser()
    for x in ("root","id","version"): parser.add_argument("--"+x,required=True)
    a=parser.parse_args()
    root=Path(os.path.abspath(a.root));own_child_lifetime()
    sys.path.insert(0,str(root/"runtime"/"python"/"Lib"/"site-packages"/"pip"/"_vendor"))
    m,model=verified(root,a.id,a.version);approved=h.canonical_digest(m)
    env={"HF_HOME":str(root/"cache"/"huggingface"),"XDG_CACHE_HOME":str(root/"cache"),
         "TRANSFORMERS_OFFLINE":"1","HF_HUB_OFFLINE":"1","PIP_NO_INDEX":"1","UV_OFFLINE":"1"}
    with h.STTWorkerClient(h.runtime.build_worker_command(root,model,m),model_dir=model,timeout=120,env=env) as client:
        result=client.initialize()
        if result.get("ready") is not True or result.get("transcribes_speech") is not True: raise ValueError("STT worker not ready")
        health=client.health_check()
        if health.get("model_loaded") is not True: raise ValueError("worker cannot confirm resident model loaded")
        reply({"ok":True,"ready":True,"workerPid":client.process.pid})
        while True:
            line=sys.stdin.buffer.readline(5_300_001)
            if not line: break
            if len(line)>5_300_000 or not line.endswith(b"\n"): raise ValueError("request too large")
            msg=json.loads(line)
            # Reverify the manifest and exact model/dependency assets before a
            # new dictation. If tampered, close the existing worker.
            current,_=verified(root,a.id,a.version)
            if h.canonical_digest(current)!=approved: raise ValueError("installed model changed")
            raw=base64.b64decode(msg["wav"],validate=True)
            reply({"ok":True,"text":decode(client,raw)})
            # Ensure host does not retain the preceding private recording.
            del raw,msg,line
        client.request("shutdown")
if __name__=="__main__":
    try:main()
    except Exception as exc:
        reply({"ok":False,"error":"STT resident worker failed: "+type(exc).__name__})
        raise SystemExit(2)
