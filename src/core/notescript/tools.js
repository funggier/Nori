const schema=(properties,required)=>({type:'object',properties,required,additionalProperties:false});
const t=(name,description,inputSchema,safety)=>({name,description,inputSchema,metadata:{family:'notescript-music',safety}});
const name={type:'string',description:'New filename (basename only, no path)'},markdown={type:'string',description:'Original NoteScript Markdown with fenced notescript block, tempo, time, track, sound or instrument, bar lines. Use only original/user-provided material.'};
export const noteScriptTools=[
 t('creative_notescript_status','Check the local optional NoteScript deterministic music engine and actual loaded state without starting it.',schema({},[]),'read-only'),
 t('creative_notescript_catalog','List available local sound packs, instrument IDs and their licenses; original audio rendering, no AI model usage.',schema({},[]),'read-only'),
 t('creative_notescript_validate','Validate exact original NoteScript Markdown before saving. Reports real track count, event count and duration.',schema({markdown},['markdown']),'read-only'),
 t('creative_notescript_create','Save NEW original music notation as a NoteScript .md in the persistent ProjectFile library (Data/NoteScript/projects), default storage if the user does not specify another output location. Retain the .md for later playback even when rendering WAV. Never overwrites. If the user specifies a different output location, deliver the requested artifact there using authorized file tools.',schema({name,markdown},['name','markdown']),'application-change'),
 t('creative_notescript_render','Render an existing NoteScript Play library project to a NEW WAV using its deterministic local renderer. Returns verified file path, bytes and digest; never overwrites.',schema({project:{type:'string',description:'Existing .md name from the persistent NoteScript ProjectFile library'},name},['project','name']),'application-change')
];const names=new Set(noteScriptTools.map(x=>x.name));export const isNoteScriptTool=n=>names.has(n);
function reply(result){const data={contract:'nori.notescript.v1',...result.data};return {content:[{type:'text',text:JSON.stringify(data)}],structuredContent:data,...(result.status>=400?{isError:true}:{})};}
export async function invokeNoteScriptTool(service,n,a={}){
 try{switch(n){
 case 'creative_notescript_status':return reply({status:200,data:service.status()});
 case 'creative_notescript_catalog':{const [s,i,p]=await Promise.all([service.request('GET','/v1/sounds'),service.request('GET','/v1/instruments'),service.request('GET','/v1/projects')]);if([s,i,p].some(x=>x.status>=400))return reply([s,i,p].find(x=>x.status>=400));return reply({status:200,data:{sounds:(s.data.sounds||[]).map(x=>({id:x.id,name:x.name,license:x.license,type:x.type})),instruments:(i.data.instruments||[]).map(x=>({id:x.id,name:x.name,license:x.license,format:x.format})),projects:p.data.projects}});}
 case 'creative_notescript_validate':return reply(await service.request('POST','/v1/analyze',{},a));
 case 'creative_notescript_create':return reply(await service.request('POST','/v1/projects',{},a));
 case 'creative_notescript_render':return reply(await service.render(a));
 default:return reply({status:404,data:{error:'Unknown NoteScript tool'}});
 }}catch(e){return reply({status:500,data:{error:String(e.message||e)}});}
}
