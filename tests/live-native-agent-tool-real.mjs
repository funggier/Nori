import fs from 'node:fs';import assert from 'node:assert/strict';
const endpoint=process.argv[2],input=process.argv[3];assert.ok(endpoint&&input);
const b=fs.readFileSync(input);let off=12,pcm,rate;
while(off+8<=b.length){let id=b.toString('ascii',off,off+4),n=b.readUInt32LE(off+4);if(id==='fmt '){assert.equal(b.readUInt16LE(off+10),1);rate=b.readUInt32LE(off+12);assert.equal(b.readUInt16LE(off+22),16);}if(id==='data')pcm=b.subarray(off+8,off+8+n);off+=8+n+(n%2);}
assert.equal(rate,16000);assert.ok(pcm?.length);
const models=await(await fetch(endpoint+'/v1/models')).json();const model=models.data[0].id;
const ws=new WebSocket(endpoint.replace(/^http:/,'ws:')+'/v1/realtime?model='+encodeURIComponent(model));
const done=Promise.withResolvers(),send=v=>ws.send(JSON.stringify(v));let rounds=0,toolCalls=0,spoken='',bytes=0,pending=null,events=[];
const timer=setTimeout(()=>done.reject(Error('LiveAgent QA timed out')),60000);
ws.addEventListener('error',()=>done.reject(Error('Socket error')));
ws.addEventListener('close',()=>done.reject(Error('Unexpected socket close')));
ws.addEventListener('message',e=>{try{
 const v=JSON.parse(e.data);events.push(v.type);
 switch(v.type){
 case 'session.created':
  send({type:'session.update',session:{type:'realtime',instructions:'Respond with function calls, and interleaved text and audio. When the user requests a project status, call read_status to obtain the exact status; report the result briefly in English.',output_modalities:['text','audio'],max_output_tokens:256,tools:[{type:'function',name:'read_status',description:'Read synthetic test project status',parameters:{type:'object',properties:{project:{type:'string'}},required:['project'],additionalProperties:false}}],tool_choice:'auto'}});break;
 case 'session.updated':
  for(let i=0;i<pcm.length;i+=5120)send({type:'input_audio_buffer.append',audio:pcm.subarray(i,i+5120).toString('base64')});send({type:'input_audio_buffer.commit'});send({type:'response.create',response:{output_modalities:['text'],tool_choice:'required'}});break;
 case 'response.output_item.added':if(v.item?.type==='function_call')pending={...v.item};break;
 case 'response.function_call_arguments.done':pending={...pending,...v};break;
 case 'response.output_text.delta':spoken+=v.delta;break;
 case 'response.output_audio.delta':bytes+=Buffer.from(v.delta,'base64').length;break;
 case 'response.done':{
  console.log('ROUND',++rounds,JSON.stringify({status:v.response?.status,tool:pending,text:spoken,bytes}));
  if(v.response?.status!=='completed')throw Error('Response not complete');
  if(pending){assert.equal(rounds,1);assert.equal(pending.name,'read_status');const args=JSON.parse(pending.arguments);assert.match(args.project,/nori/i);assert.ok(pending.call_id);toolCalls++;
   // synthetic isolated tool; no actual filesystem, app or external effects
   send({type:'conversation.item.create',item:{type:'function_call_output',call_id:pending.call_id,output:JSON.stringify({project:'Nori',status:'verified blue lighthouse'})}});pending=null;send({type:'response.create',response:{tool_choice:'none',output_modalities:['text','audio']}});
  }else{assert.equal(toolCalls,1);assert.equal(rounds,2);assert.match(spoken,/blue lighthouse/i);assert.ok(bytes>1000);done.resolve();}
  break;
 }
 case 'error':throw Error(JSON.stringify(v.error));
 }
 }catch(error){done.reject(error);}});
try{await done.promise;console.log('LFM3_LIVEAGENT_NATIVE_TOOL_PASS',JSON.stringify({toolCalls,rounds,spoken,bytes,events}));}
finally{clearTimeout(timer);ws.close();}
