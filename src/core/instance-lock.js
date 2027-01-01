import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Atomic installation-scoped ownership. The lock lives outside configurable
// NORI_DATA_DIR so every launcher for this folder shares the same gate.
export function acquireInstanceLock({
  root,
  scheme='http',
  tlsCaFile=null,
  pid=process.pid,
  processExists=(id)=>{try{process.kill(id,0);return true;}catch(error){return error.code==='EPERM';}}
}={}) {
  if(!root)throw new TypeError('Installation root is required');
  const installationRoot=fs.realpathSync(path.resolve(root));
  const runtimeDir=path.join(installationRoot,'Data','Runtime');
  fs.mkdirSync(runtimeDir,{recursive:true});
  const lockPath=path.join(runtimeDir,'nori-instance.lock');
  const recoveryPath=lockPath+'.recovery';
  const token=crypto.randomBytes(24).toString('hex');
  const host=process.env.NORI_HOST||'127.0.0.1';
  const port=process.env.NORI_PORT||'8787';
  const record={
    pid,root:installationRoot,token,createdAt:new Date().toISOString(),
    shutdownToken:process.env.NORI_SHUTDOWN_TOKEN||null,
    tlsCaFile:scheme==='https'?tlsCaFile:null,
    url:scheme+'://'+(host==='::1'?'[::1]':host)+':'+port
  };

  const readRecord=()=>{
    try{
      const value=JSON.parse(fs.readFileSync(lockPath,'utf8'));
      if(!value||!Number.isInteger(Number(value.pid))||Number(value.pid)<1||
         typeof value.root!=='string'||typeof value.token!=='string'||!value.token)
        throw new Error('Instance lock metadata is incomplete.');
      return value;
    }catch(error){
      if(error.code==='ENOENT')return null;
      throw Object.assign(new Error('Nori instance lock exists but cannot be verified; refusing a second instance. '+error.message),{
        code:'NORI_INSTANCE_LOCK_UNVERIFIED',lockPath,cause:error
      });
    }
  };

  // wx publishes the empty file before the owner finishes writing JSON.
  // A competing launcher may briefly observe that valid in-progress state.
  // Wait only on contention, never delete or accept an unreadable record.
  // Persistent corruption still fails closed; this is not a stale-lock bypass.
  const publicationWait=()=>{
    const waitArray=new Int32Array(new SharedArrayBuffer(4));
    for(let observation=0;;observation++){
      try{return readRecord();}catch(error){
        if(error.code!=='NORI_INSTANCE_LOCK_UNVERIFIED'||observation>=6)throw error;
        Atomics.wait(waitArray,0,0,40);
      }
    }
  };

  for(let attempt=0;attempt<4;attempt++){
    let fd;
    try{
      fd=fs.openSync(lockPath,'wx',0o600);
      fs.writeFileSync(fd,JSON.stringify(record)+'\n','utf8');
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      let released=false;
      const release=()=>{
        if(released)return;
        released=true;
        try{
          const current=readRecord();
          if(current&&current.token===token&&current.pid===pid&&
             path.resolve(current.root)===installationRoot)fs.unlinkSync(lockPath);
        }catch{}
      };
      return {lockPath,token,release};
    }catch(error){
      if(fd!==undefined)try{fs.closeSync(fd);}catch{}
      if(error.code!=='EEXIST')throw error;
    }

    const observed=publicationWait();
    if(!observed)continue;
    const ownerPid=Number(observed.pid);
    const ownerRoot=path.resolve(observed.root);
    if(processExists(ownerPid)){
      if(ownerRoot===installationRoot)
        throw Object.assign(new Error('Nori is already running from this installation folder (PID '+ownerPid+').'),{
          code:'NORI_INSTANCE_ALREADY_RUNNING',pid:ownerPid,lockPath
        });
      throw Object.assign(new Error('Nori instance lock belongs to a different or unverified installation root.'),{
        code:'NORI_INSTANCE_LOCK_UNVERIFIED',lockPath
      });
    }

    // Serialize stale-lock recovery. Without this second atomic gate, two
    // starters could both observe the old PID and one could unlink the
    // other's newly-created live lock.
    let recoveryFd;
    try{
      recoveryFd=fs.openSync(recoveryPath,'wx',0o600);
      fs.writeFileSync(recoveryFd,JSON.stringify({pid,token,createdAt:new Date().toISOString()}),'utf8');
      fs.fsyncSync(recoveryFd);
      fs.closeSync(recoveryFd);
    }catch(error){
      if(recoveryFd!==undefined)try{fs.closeSync(recoveryFd);}catch{}
      if(error.code==='EEXIST')
        throw Object.assign(new Error('Another Nori launcher is recovering the installation lock; retry Start.'),{
          code:'NORI_INSTANCE_LOCK_BUSY',lockPath,recoveryPath
        });
      throw error;
    }

    try{
      const current=publicationWait();
      if(!current)continue;
      if(current.token!==observed.token||Number(current.pid)!==ownerPid||
         path.resolve(current.root)!==ownerRoot)continue;
      if(processExists(ownerPid)){
        if(ownerRoot===installationRoot)
          throw Object.assign(new Error('Nori is already running from this installation folder (PID '+ownerPid+').'),{
            code:'NORI_INSTANCE_ALREADY_RUNNING',pid:ownerPid,lockPath
          });
        throw Object.assign(new Error('Nori instance lock belongs to a different or unverified installation root.'),{
          code:'NORI_INSTANCE_LOCK_UNVERIFIED',lockPath
        });
      }
      fs.unlinkSync(lockPath);
    }finally{
      try{
        const recovery=JSON.parse(fs.readFileSync(recoveryPath,'utf8'));
        if(recovery.token===token&&recovery.pid===pid)fs.unlinkSync(recoveryPath);
      }catch{}
    }
  }
  throw Object.assign(new Error('Could not acquire Nori installation instance lock.'),{
    code:'NORI_INSTANCE_LOCK_BUSY',lockPath
  });
}
