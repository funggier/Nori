import {createHash} from 'node:crypto';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const high=n=>n>=0xd800&&n<=0xdbff,low=n=>n>=0xdc00&&n<=0xdfff;
const splitPair=(s,i)=>i>0&&i<s.length&&high(s.charCodeAt(i-1))&&low(s.charCodeAt(i));
function strictText(s){if(typeof s!=='string'||s.includes('\0')||!s.isWellFormed())fail('INVALID_TEXT','Expected valid Unicode text without NUL bytes.');return s;}
export function encodeDocumentBytes(text){return Buffer.from(strictText(text),'utf8');}
export function openDocument(bytes,{lightweight=false}={}){
 if(!Buffer.isBuffer(bytes))fail('INVALID_TEXT','Expected bytes.');
 const decoded=bytes.toString('utf8');if(!Buffer.from(decoded,'utf8').equals(bytes))fail('INVALID_TEXT','File is not valid UTF-8.');
 strictText(decoded);const bom=decoded.startsWith('\ufeff'),text=bom?decoded.slice(1):decoded;
 if(lightweight)return{bytes,bom,text,meta:{revision:hash(bytes),sizeBytes:bytes.length,encoding:bom?'utf8-bom':'utf8'}};
 const lines=[],styles=new Set();let start=0,logical=0;
 for(const m of text.matchAll(/\r\n|\r|\n/g)){
  const value=text.slice(start,m.index),eol=m[0];lines.push({text:value,rawStart:start,logicalStart:logical,eol});
  styles.add(eol);logical+=value.length+1;start=m.index+eol.length;
 }
 lines.push({text:text.slice(start),rawStart:start,logicalStart:logical,eol:''});
 const preferred=styles.values().next().value??'\n';
 const eolName=x=>x==='\r\n'?'CRLF':x==='\r'?'CR':'LF';
 const meta={revision:hash(bytes),sizeBytes:bytes.length,encoding:bom?'utf8-bom':'utf8',lineCount:lines.length,
  eol:styles.size>1?'mixed':styles.size===0?'none':eolName(preferred),preferredEol:eolName(preferred),hasFinalNewline:/(?:\r\n|\r|\n)$/.test(text),columnEncoding:'utf16'};
 return{bytes,bom,text,lines,logicalText:lines.map(x=>x.text).join('\n'),preferred,meta};
}
function offset(d,p,key='logicalStart'){
 if(!p||!Number.isSafeInteger(p.line)||p.line<1||p.line>d.lines.length||!Number.isSafeInteger(p.column))fail('INVALID_POSITION','Expected 1-based line and UTF-16 column in the current snapshot.');
 const line=d.lines[p.line-1];if(p.column<1||p.column>line.text.length+1||splitPair(line.text,p.column-1))fail('INVALID_POSITION','Column is outside the line or splits a Unicode surrogate pair.');
 return line[key]+p.column-1;
}
function position(d,n){
 let lo=0,hi=d.lines.length-1;
 while(lo<hi){const mid=Math.floor((lo+hi+1)/2);if(d.lines[mid].logicalStart<=n)lo=mid;else hi=mid-1;}
 return{line:lo+1,column:n-d.lines[lo].logicalStart+1};
}
const endPosition=d=>({line:d.lines.length,column:d.lines.at(-1).text.length+1});
export function readDocumentRange(d,{start={line:1,column:1},end=endPosition(d),maxChars=12000}={}){
 if(!Number.isSafeInteger(maxChars)||maxChars<2||maxChars>24000)fail('INVALID_LIMIT','maxChars must be 2–24000.');
 const a=offset(d,start),b=offset(d,end);if(b<a)fail('INVALID_RANGE','Range end precedes start.');
 let stop=Math.min(b,a+maxChars);if(splitPair(d.logicalText,stop))stop--;const next=position(d,stop);
 return{revision:d.meta.revision,range:{start,end:next},requestedEnd:end,text:d.logicalText.slice(a,stop),truncated:stop<b,...(stop<b?{nextStart:next}:{})};
}
export function findDocumentText(d,{query,start={line:1,column:1},limit=20}={}){
 strictText(query);const q=query.replace(/\r\n|\r|\n/g,'\n');
 if(!q||q.length>2000||!Number.isSafeInteger(limit)||limit<1||limit>100)fail('INVALID_QUERY','Use 1–2000 characters, limit 1–100.');
 const matches=[];let at=offset(d,start),next=null;
 while(at<=d.logicalText.length){
  const i=d.logicalText.indexOf(q,at);if(i<0)break;
  const j=i+q.length;at=j;
  if(splitPair(d.logicalText,i)||splitPair(d.logicalText,j))continue;
  if(matches.length===limit){next=position(d,i);break;}
  const a=position(d,i),b=position(d,j),line=d.lines[a.line-1].text;
  const left=Math.max(0,a.column-1-80);let end=Math.min(line.length,a.column-1+160);
  if(splitPair(line,end))end--;
  const begin=splitPair(line,left)?left-1:left;
  matches.push({range:{start:a,end:b},snippet:line.slice(begin,end),snippetStartColumn:begin+1});
 }
 return{revision:d.meta.revision,matches,truncated:next!==null,...(next?{nextStart:next}:{})};
}
function preview(s){let stop=Math.min(s.length,160);if(splitPair(s,stop))stop--;return s.slice(0,stop);}
export function planDocumentEdit(d,{expectedSha256,expectedTargetSha256,edits}={}){
 if(typeof expectedSha256!=='string'||expectedSha256.toLowerCase()!==d.meta.revision)fail('STALE_FILE','Document revision changed; inspect the current file again.');
 if(!Array.isArray(edits)||!edits.length||edits.length>100)fail('INVALID_EDITS','Provide 1–100 edits on one snapshot.');
 const parsed=edits.map((edit,i)=>{
  const a=offset(d,edit?.range?.start,'rawStart'),b=offset(d,edit?.range?.end,'rawStart');
  if(b<a)fail('INVALID_RANGE','Range end precedes start.');
  strictText(edit.text);if(edit.text.length>20000)fail('INVALID_EDITS','Replacement exceeds 20000 characters.');
  return{a,b,text:edit.text.replace(/\r\n|\r|\n/g,d.preferred),range:edit.range,index:i};
 }).sort((a,b)=>a.a-b.a||a.b-b.b);
 for(let i=1;i<parsed.length;i++)if(parsed[i].a<parsed[i-1].b||parsed[i].a===parsed[i-1].a)fail('OVERLAPPING_EDITS','Changes must not overlap or share an insertion point.');
 let after=d.text;for(let i=parsed.length-1;i>=0;i--){const e=parsed[i];after=after.slice(0,e.a)+e.text+after.slice(e.b);}
 const target=Buffer.from((d.bom?'\ufeff':'')+after,'utf8'),targetSha256=hash(target);
 if(expectedTargetSha256!==undefined&&(typeof expectedTargetSha256!=='string'||expectedTargetSha256.toLowerCase()!==targetSha256))fail('TARGET_HASH_MISMATCH','Plan differs from the previewed target hash.');
 const changes=parsed.slice(0,12).map(e=>{const removed=d.text.slice(e.a,e.b);return{range:e.range,removed:preview(removed),added:preview(e.text),clipped:removed.length>160||e.text.length>160};});
 return{target,beforeSha256:d.meta.revision,targetSha256,edits:changes,editCount:parsed.length,changesTruncated:changes.length<parsed.length};
}

export function planLegacyEdit(d,{expectedSha256,expectedTargetSha256,edits}={}){
 const beforeSha256=d.meta.revision;
 if(expectedSha256!==undefined&&String(expectedSha256).toLowerCase()!==beforeSha256)
  throw Object.assign(new Error('File changed. Read the current target before editing.'),{code:'STALE_FILE',details:{beforeSha256}});
 if(!Array.isArray(edits)||!edits.length)fail('INVALID_EDITS','Provide at least one edit.');
 let after=(d.bom?'\ufeff':'')+d.text;const changes=[];
 const reject=(code,message,edit)=>{throw Object.assign(new Error(message),{code,details:{edit}});};
 for(const [i,edit] of edits.entries()){
  const {oldText,newText,occurrence}=edit??{};
  if(typeof oldText!=='string'||!oldText)reject('EMPTY_ANCHOR','Include adjacent text for insertion.',i+1);
  strictText(oldText);strictText(newText);
  if(occurrence!==undefined&&(!Number.isSafeInteger(occurrence)||occurrence<1))reject('INVALID_OCCURRENCE','Occurrence must be a positive integer.',i+1);
  let index=after.indexOf(oldText);
  if(occurrence===undefined&&index>=0&&after.indexOf(oldText,index+1)>=0)reject('AMBIGUOUS_MATCH','Include more surrounding text or specify occurrence.',i+1);
  for(let n=1;index>=0&&n<occurrence;n++)index=after.indexOf(oldText,index+oldText.length);
  if(index<0)reject('MATCH_NOT_FOUND','Check occurrence, whitespace and line endings.',i+1);
  if(i<8)changes.push({edit:i+1,line:after.slice(0,index).split('\n').length,removed:oldText.slice(0,120),added:newText.slice(0,120),clipped:oldText.length>120||newText.length>120});
  after=after.slice(0,index)+newText+after.slice(index+oldText.length);
 }
 const target=encodeDocumentBytes(after),targetSha256=hash(target),summary={beforeSha256,targetSha256,editCount:edits.length,changes,changesTruncated:changes.length<edits.length};
 if(expectedTargetSha256!==undefined&&String(expectedTargetSha256).toLowerCase()!==targetSha256)
  throw Object.assign(new Error('The edit does not produce the previewed target hash. Preview again before writing.'),{code:'TARGET_HASH_MISMATCH',details:summary});
 return{target,...summary};
}