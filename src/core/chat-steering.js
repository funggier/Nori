export function createChatSteering(){
 const entries=new Map();
 const listeners=new Set();
 let applied=0;
 return {
  get pending(){return entries.size>applied;},
  publish(inputId,content,persist){
   const existing=entries.get(inputId);
   if(existing){
    if(existing.content!==content)throw Object.assign(new Error('Chat input ID is already in use'),{status:409});
    return {message:existing,replayed:true};
   }
   const message=persist();
   entries.set(inputId,message);
   for(const listener of listeners)listener();
   return {message,replayed:false};
  },
  appendTo(transcript){
   const pending=[...entries.values()].slice(applied);
   applied=entries.size;
   for(const message of pending)transcript.push({role:'user',content:message.content});
   return pending;
  },
  messages(){
   return [...entries.values()].slice(0,applied).map(message=>({role:'user',content:message.content}));
  },
  async watch(signal,run){
   signal?.throwIfAborted();
   if(entries.size>applied)return {changed:true};
   const controller=new AbortController();
   let changed=false;
   const update=()=>{changed=true;controller.abort();};
   const stop=()=>controller.abort(signal.reason);
   listeners.add(update);
   signal?.addEventListener('abort',stop,{once:true});
   try{
    const value=await run(controller.signal);
    signal?.throwIfAborted();
    return changed?{changed}:{changed,value};
   }catch(error){
    signal?.throwIfAborted();
    if(changed)return {changed};
    throw error;
   }finally{
    listeners.delete(update);
    signal?.removeEventListener('abort',stop);
   }
  }
 };
}
