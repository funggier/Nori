import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';

function protectWindows(operation,value){
  const executable=join(process.env.SystemRoot||'C:\\Windows',
    'System32','WindowsPowerShell','v1.0','powershell.exe');
  const script=`
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Security
    $inputBytes=[Convert]::FromBase64String([Console]::In.ReadToEnd())
    $scope=[Security.Cryptography.DataProtectionScope]::CurrentUser
    $bytes=[Security.Cryptography.ProtectedData]::${operation}($inputBytes,$null,$scope)
    [Console]::Out.Write([Convert]::ToBase64String($bytes))
  `;
  const result=spawnSync(executable,['-NoProfile','-NonInteractive','-EncodedCommand',
    Buffer.from(script,'utf16le').toString('base64')],{
    input:value.toString('base64'),encoding:'ascii',windowsHide:true,timeout:15000,maxBuffer:1048576
  });
  if(result.status!==0||!result.stdout)throw new Error('Unable to access protected ChatGPT credentials.');
  return Buffer.from(result.stdout,'base64');
}

export function chatGPTCredentialFile(dataDir){
  const file=join(dataDir,'credentials','chatgpt.json');
  return {
    read(){
      let bytes;
      try{bytes=readFileSync(file);}catch(error){
        if(error.code==='ENOENT')return null;
        throw error;
      }
      if(process.platform==='win32')bytes=protectWindows('Unprotect',bytes);
      return JSON.parse(bytes.toString('utf8'));
    },
    write(value){
      let bytes=Buffer.from(JSON.stringify(value),'utf8');
      if(process.platform==='win32')bytes=protectWindows('Protect',bytes);
      mkdirSync(dirname(file),{recursive:true,mode:0o700});
      const temporary=file+'.'+randomUUID()+'.tmp';
      try{
        writeFileSync(temporary,bytes,{flag:'wx',mode:0o600,flush:true});
        renameSync(temporary,file);
      }finally{
        rmSync(temporary,{force:true});
      }
    }
  };
}
