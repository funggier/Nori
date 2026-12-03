import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {invokeLocalComputer,closeLocalComputer} from '../Plugins/LocalComputer/vendor/nori-client.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dir=path.join(root,'dist','MCP Allowed Root Probe');const file=path.join(dir,'ok.txt');
fs.mkdirSync(dir,{recursive:true});
try{
 const response=await invokeLocalComputer('write_file',{path:file,content:'SAFE_WORKTREE_PROBE'});
 const data=JSON.stringify(response);
 if(response?.isError||fs.readFileSync(file,'utf8')!=='SAFE_WORKTREE_PROBE')
   throw Error('REAL_MCP_FIXTURE_SCOPE_FAILED '+data.slice(0,1500));
 console.log('REAL_MCP_WORKTREE_SCOPE_PASS');
}finally{
 await closeLocalComputer();
 fs.rmSync(dir,{recursive:true,force:true,maxRetries:4,retryDelay:100});
}
