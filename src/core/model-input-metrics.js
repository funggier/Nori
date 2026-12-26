// Passive attribution of the actual Core input handed to a provider adapter.
// These are JSON UTF-8 bytes, NOT provider wire bytes or model token counts.
// No input values, text, paths, schemas or attachments are retained.
export function measureModelInput(messages,tools=[]){
  try{
    if(!Array.isArray(messages)||!Array.isArray(tools))return null;
    const byRole={};
    let bytes=2+Math.max(0,messages.length-1);
    for(const message of messages){
      const encoded=JSON.stringify(message);
      if(typeof encoded!=='string')return null;
      const size=Buffer.byteLength(encoded,'utf8');
      const role=['system','developer','user','assistant','tool'].includes(message?.role)?message.role:'other';
      const item=byRole[role]??={count:0,bytes:0};
      item.count++;
      item.bytes+=size;
      bytes+=size;
    }
    return {measurement:'core_json_utf8',messagesBytes:bytes,messageCount:messages.length,
      toolsBytes:Buffer.byteLength(JSON.stringify(tools),'utf8'),toolCount:tools.length,byRole};
  }catch{
    // Telemetry must never prevent actual generation.
    return null;
  }
}
