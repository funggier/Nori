const fail=(message,status=422)=>Object.assign(new Error(message),{status});
// A management-only catalog, not an inference provider. Existing speech
// provider contracts and stored package IDs remain unchanged.
export function createPythonPackageCatalog(stt,tts){
 const managers={stt,tts};
 return {
  async describe(){
   const [s,t]=await Promise.all([stt.describe(),tts.describe()]);
   return {...s,id:'localpython-models',label:'LocalPython',models:[...['stt','tts'].flatMap((kind,i)=>([s,t][i].models||[]).map(m=>({...m,id:kind+':'+m.id,modelId:m.id,capability:kind.toUpperCase()})))],...(t.reason&&!s.reason?{reason:t.reason}:{})};
  },
  async inspect(file){
   let first;try{return {...await stt.inspect(file),packageProvider:'stt',capability:'STT'};}catch(e){first=e;}
   try{return {...await tts.inspect(file),packageProvider:'tts',capability:'TTS'};}catch(e){throw fail('Package incompatible with LocalPython STT or TTS: '+first.message+'; '+e.message);}
  },
  async install(file,{preview,...options}={}){
   const kind=preview?.packageProvider;if(!Object.hasOwn(managers,kind))throw fail('Inspect a supported LocalPython model first');
   return managers[kind].install(file,options);
  },
  async uninstall(id){const i=typeof id==='string'?id.indexOf(':'):-1,kind=id?.slice(0,i);if(i<1||!Object.hasOwn(managers,kind))throw fail('Select a specific STT or TTS model');return managers[kind].uninstall(id.slice(i+1));},
  provisionRuntime:(source,options)=>stt.provisionRuntime(source,options)
 };
}
