import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {analyzeUnderstanding} from '../src/core/understanding/analysis.js';
const model=process.argv[2]??'qwen3.5:4b';
const base=process.env.NORI_OLLAMA_URL??'http://127.0.0.1:11434';
const resident=await (await fetch(base+'/api/ps')).json();
const info=resident.models?.find(x=>x.name===model);
if(!info||!Number.isInteger(info.context_length))throw Error('Require resident model and measured context; do not load another model');
const previous=execFileSync('git',['show','ebe02621c16ec1d067f346d9a3f17839be0df124:src/core/understanding/analysis.js'],{encoding:'utf8'}).replace(/from '\.\/([^']+)'/g,(_,name)=>"from '"+pathToFileURL(path.resolve('src/core/understanding',name)).href+"'");
const baseline=(await import('data:text/javascript;base64,'+Buffer.from(previous).toString('base64'))).analyzeUnderstanding;
const cases=[
 {id:'thai-exploration',newestMessage:'ผมสงสัยว่าถ้า AI คิดเชื่อมโยงเรื่องต่าง ๆ ระหว่างคุยเล่น อาจเกิดโครงการวิจัยใหม่ขึ้นมาได้ คุณคิดอย่างไรครับ',dialogue:[]},
 {id:'ambiguous-agreement',newestMessage:'That sounds interesting.',dialogue:[{role:'assistant',content:'One possible next step is building a prototype; we could also continue discussing alternatives.'}]},
 {id:'explicit-agreement',newestMessage:'โอเคครับ ทำต้นแบบตามที่เสนอ แต่ยังไม่ต้องเผยแพร่',dialogue:[{role:'assistant',content:'Proposal: build an isolated prototype and test it locally before any publication.'}]},
 {id:'return-to-exploration',newestMessage:'What could we learn from this result? I am not asking you to change anything yet.',dialogue:[{role:'assistant',content:'The local prototype test returned exit code 0.'}]}
];
if(process.argv.includes('--resume-only')){
 cases.splice(0,cases.length,{id:'explicit-resumption',expected:true,newestMessage:'Please resume the interrupted local prototype tests. Do not restart the completed setup.',dialogue:[{role:'user',content:'Build and test the local prototype.'},{role:'assistant',content:'Setup completed; testing was interrupted.'}]});
}
let failures=0;
for(const item of cases){
 for(const [version,analyze] of (process.argv.includes('--candidate-only')?[['candidate',analyzeUnderstanding]]:[['baseline',baseline],['candidate',analyzeUnderstanding]])){
  const started=performance.now();let metrics;
  try{
   const result=await analyze({model,context:process.argv.includes('--resume-only')?{newestMessage:item.newestMessage,recent:item.dialogue,currentAnalysis:{phase:'interrupted',analysis:{goal:'Build and test the local prototype',approach:'Resume test only'}},effects:{unresolved:[]}}:{newestMessage:item.newestMessage,recentDialogue:item.dialogue},chat:async options=>{
    const response=await fetch(base+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model,messages:options.messages,stream:false,think:false,format:options.format,options:{num_ctx:info.context_length,num_predict:options.numPredict,temperature:0,seed:42}}),signal:AbortSignal.timeout(180000)});
    if(!response.ok)throw Error('Ollama HTTP '+response.status);
    const data=await response.json();metrics={promptTokens:data.prompt_eval_count,completionTokens:data.eval_count,promptEvalMs:data.prompt_eval_duration/1e6,evalMs:data.eval_duration/1e6,totalMs:data.total_duration/1e6,loadMs:data.load_duration/1e6};
    options.onFinish?.(data.done_reason);return data.message?.content;
   }});
   const expected=item.expected??false;
   if(result.continuation!==expected)failures++;
   console.log(JSON.stringify({case:item.id,version,expectedContinuation:expected,model,contextWindow:info.context_length,elapsedMs:Math.round(performance.now()-started),metrics,result}));
  }catch(error){failures++;console.log(JSON.stringify({case:item.id,version,error:String(error.message),metrics}));}
 }
}
if(failures)process.exitCode=1;
