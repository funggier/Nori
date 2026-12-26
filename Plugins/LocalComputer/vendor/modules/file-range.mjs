import {createHash} from 'node:crypto';

const fail=(code,message)=>Object.assign(new Error(message),{code});
const sameIdentity=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
const sameSnapshot=(a,b)=>sameIdentity(a,b)&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;

// Stream the full file for an exact SHA-256 and line count, retaining only the
// requested bounded text. Keep BOM and CRLF bytes in the returned raw text.
export async function readUtf8FileRange(handle,{path,startLine,endLine,max_chars}){
  const before=await handle.stat({bigint:true});
  if(!before.isFile())throw fail('INVALID_TEXT_RANGE','Range reads require a regular file');
  const hash=createHash('sha256');
  const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
  const pieces=[];
  let line=1,length=0,returnedEndLine=null,truncated=false,lastLinePartial=false,bytes=0;
  const consume=text=>{
    if(text.includes('\0'))throw fail('INVALID_TEXT','Expected UTF-8 text without NUL bytes');
    let offset=0;
    while(offset<text.length){
      const newline=text.indexOf('\n',offset);
      const end=newline<0?text.length:newline+1;
      if(line>=startLine&&line<=endLine){
        const segment=text.slice(offset,end);
        if(!truncated){
          const remaining=max_chars-length;
          let part=segment.slice(0,remaining);
          if(part.length<segment.length&&/[\uD800-\uDBFF]$/.test(part))part=part.slice(0,-1);
          if(part){pieces.push(part);length+=part.length;returnedEndLine=line;}
          if(part.length<segment.length){truncated=true;lastLinePartial=returnedEndLine===line;}
        }
      }
      if(newline>=0)line++;
      offset=end;
    }
  };
  try{
    for await(const bytesChunk of handle.createReadStream({autoClose:false})){
      hash.update(bytesChunk);bytes+=bytesChunk.length;
      consume(decoder.decode(bytesChunk,{stream:true}));
    }
    consume(decoder.decode());
  }catch(error){
    if(error instanceof TypeError)throw fail('INVALID_TEXT','Expected valid UTF-8 text');
    throw error;
  }
  const after=await handle.stat({bigint:true});
  if(!sameSnapshot(before,after)||BigInt(bytes)!==before.size)
    throw fail('STALE_FILE','File changed during range read; read the current file again');
  if(startLine>line)throw fail('RANGE_OUTSIDE_FILE','Requested start line is beyond end of file');
  const raw=pieces.join('');
  return {contract:'nori.file-range.v1',path,encoding:'utf-8',requestedStartLine:startLine,requestedEndLine:endLine,
    returnedStartLine:startLine,returnedEndLine:returnedEndLine??startLine,totalLines:line,
    sha256:hash.digest('hex'),bytesHashed:bytes,text:raw,truncated,lastLinePartial,
    ...(truncated?{nextLine:lastLinePartial?returnedEndLine:Math.min(line,(returnedEndLine??startLine-1)+1),remediation:'Read a smaller line range or use a larger max_chars if needed.'}:{}),
    snapshotMetadataStable:true};
}

export async function verifyRangeTarget(handle,resolveCurrent){
  const opened=await handle.stat({bigint:true});
  const current=await resolveCurrent();
  if(!sameSnapshot(opened,current))throw fail('STALE_FILE','File identity or metadata changed during range read');
}
