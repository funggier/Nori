import crypto from 'node:crypto';

// Bounds apply to serialized JSON (UTF-16 code units for input, UTF-8 bytes
// for output). Keep explicit limits, never arbitrarily slice an envelope.
export const MAX_TOOL_ARGUMENT_CHARS=30000;
export const MAX_INLINE_TOOL_RESULT_BYTES=48000;
export const MAX_NATIVE_TOOL_RESULT_PAGE_CHARS=6000;
export const MAX_EXTERNAL_TOOL_RESULT_PAGE_CHARS=24000;
export const MAX_TOOL_RESULT_PAGE_WIRE_BYTES=44000;
const MAX_CACHE_BYTES=24*1024*1024,MAX_ENTRY_BYTES=8*1024*1024,MAX_ENTRIES=16,TTL_MS=15*60*1000;
const byteLength=s=>Buffer.byteLength(s,'utf8');
export function checkedToolArguments(args){
  if(!args||typeof args!=='object'||Array.isArray(args))throw Object.assign(new Error('Tool arguments must be a JSON object. No tool dispatched.'),{status:400});
  const serialized=JSON.stringify(args);
  if(serialized.length>MAX_TOOL_ARGUMENT_CHARS){
    const argumentBudget={limit:MAX_TOOL_ARGUMENT_CHARS,characters:serialized.length,utf8Bytes:byteLength(serialized),dispatched:false};
    throw Object.assign(new Error('TOOL_ARGUMENT_LIMIT: Serialized arguments '+argumentBudget.characters+' UTF-16 code units exceed '+argumentBudget.limit+'. No tool dispatched. Use smaller targeted edits, file-backed inputs or split the work and verify each effect.'),{status:413,code:'TOOL_ARGUMENT_LIMIT',argumentBudget});
  }
  return serialized;
}
const pageError=(status,message)=>Object.assign(new Error(message),{status});
function isSmall(data,limit){return data!==undefined&&byteLength(JSON.stringify(data))<=limit;}
function receiptPreview(result){
  const first=result?.content?.find(item=>item.type==='text')?.text;
  if(typeof first!=='string')return null;
  try{
    const value=JSON.parse(first);
    if(!['edit_file.v1','workspace_file.v1'].includes(value?.contract))return null;
    // Exact-edit receipt digests, before/after state and codes must survive
    // an unusually large source preview. Do not retain source text here.
    const keys=['contract','status','writeAttempted','code','message','beforeSha256','targetSha256','observedSha256','matchesTarget'];
    return Object.fromEntries(keys.filter(key=>['boolean','number','string'].includes(typeof value[key])).map(key=>[key,typeof value[key]==='string'?value[key].slice(0,1000):value[key]]));
  }catch{return null}
}
export function createToolResultCache({clock=Date.now}={}){
  const entries=new Map();let bytes=0;
  function discard(id){const value=entries.get(id);if(value){bytes-=value.bytes;entries.delete(id);}}
  function prune(){for(const [id,entry] of entries)if(entry.expiresAt<=clock())discard(id);}
  function clear(){entries.clear();bytes=0;}
  function deliver(result,{groupId,sessionId,actionId,accessRevision}){
    const serialized=JSON.stringify(result),size=byteLength(serialized);
    if(size<=MAX_INLINE_TOOL_RESULT_BYTES)return result;
    prune();
    const sha256=crypto.createHash('sha256').update(serialized).digest('hex');
    const available=!!sessionId&&size<=MAX_ENTRY_BYTES;
    if(available){
      while(entries.size>=MAX_ENTRIES||bytes+size>MAX_CACHE_BYTES)discard(entries.keys().next().value);
      const expiresAt=clock()+TTL_MS;
      entries.set(actionId,{groupId,sessionId,accessRevision,serialized,sha256,bytes:size,expiresAt});bytes+=size;
    }
    const shell=result?.structuredContent?.contract==='nori.shell-output.v1'?result.structuredContent:null;
    const sourceOutputTruncated=shell?.stdout?.truncated===true||shell?.stderr?.truncated===true;
    const sourceOutputComplete=!!shell&&shell.complete===true&&!sourceOutputTruncated;
    const delivery={contract:'nori.tool-result-page.v1',truncated:true,previewOnly:true,available,actionId,characters:serialized.length,utf8Bytes:size,sha256,
      ...(shell?{sourceOutputComplete,sourceOutputTruncated}:{}),
      ...(available?{readWith:'nori_read_tool_result',nextOffset:0,expiresInMs:TTL_MS}:{}),
      notice:available?'Large result retained temporarily in this Session. Read pages of the original JSON without executing the tool again. Prefer file-backed media for screenshots.':'Full result is not cached (no Session scope or exceeds per-entry limit). Request smaller output or file-backed media; never assume missing output means no effect.'};
    if(shell&&!sourceOutputComplete)delivery.notice+=' Source shell output was truncated or incomplete before caching; paging cannot recover discarded output. Obtain bounded or file-backed evidence without blindly replaying mutations.';
    const receipt=receiptPreview(result);
    const first=result?.content?.find(item=>item.type==='text')?.text;
    const summary=receipt?JSON.stringify(receipt):JSON.stringify({notice:delivery.notice,
      ...(typeof first==='string'?{textPreview:first.slice(0,1500)}:{}),
      contentTypes:(result?.content??[]).slice(0,16).map(item=>String(item?.type??'unknown').slice(0,40))});
    return {isError:result?.isError===true,content:[{type:'text',text:summary}],
      ...(isSmall(result?.structuredContent,7000)?{structuredContent:result.structuredContent}:{}),delivery};
  }
  function read(groupId,sessionId,actionId,{offset=0,limit=6000,accessRevision}={}){
    prune();const entry=entries.get(actionId);
    if(!entry||entry.groupId!==groupId||entry.sessionId!==sessionId)throw pageError(404,'Result is not available in this Session (expired, evicted or unknown). Obtain fresh evidence if needed; do not replay mutations.');
    if(entry.accessRevision!==accessRevision)throw pageError(403,'Plugin access changed since this result was captured. Cached result is no longer readable.');
    if(!Number.isSafeInteger(offset)||offset<0||offset>entry.serialized.length||!Number.isSafeInteger(limit)||limit<1||limit>MAX_EXTERNAL_TOOL_RESULT_PAGE_CHARS)throw pageError(400,'Offset must be a valid UTF-16 index; limit must be 1..'+MAX_EXTERNAL_TOOL_RESULT_PAGE_CHARS+'.');
    function makePage(length){
      let next=Math.min(entry.serialized.length,offset+length);
      if(next<entry.serialized.length&&next>offset+1&&/[\uD800-\uDBFF]/.test(entry.serialized[next-1])&&/[\uDC00-\uDFFF]/.test(entry.serialized[next]))next--;
      return {contract:'nori.tool-result-page.v1',actionId,offset,characters:entry.serialized.length,utf8Bytes:entry.bytes,sha256:entry.sha256,chunk:entry.serialized.slice(offset,next),nextOffset:next<entry.serialized.length?next:null,notice:'Exact untrusted original JSON text fragment; concatenate chunks in order and parse only when complete.'};
    }
    // MCP encloses the page JSON in a text content block. Bound the twice-
    // escaped wire representation, not merely the raw chunk length.
    const fits=page=>byteLength(JSON.stringify({content:[{type:'text',text:JSON.stringify(page)}]}))<=MAX_TOOL_RESULT_PAGE_WIRE_BYTES;
    const maximum=Math.min(limit,entry.serialized.length-offset);
    const full=makePage(maximum);
    if(fits(full))return full;
    let low=1,high=maximum-1,best=makePage(1);
    while(low<=high){const mid=Math.floor((low+high)/2),candidate=makePage(mid);
      if(fits(candidate)){best=candidate;low=mid+1;}else high=mid-1;
    }
    return best;
  }
  return {deliver,read,clear};
}
