import crypto from 'node:crypto';
import {safeExcerpt} from './understanding/structured.js';

const categories=['architecture','environment','procedure','troubleshooting','constraint','design','experiment','principle'];
export const learningInstruction='Optional workspace learning: output knowledge as 0–3 reusable, project-specific candidates (not the active task state or a conversation summary). Include category, title, insight, conditions, source (recent index), role (user or assistant), and exact contiguous quote from that source. Select only materially useful enduring knowledge or a testable hypothesis, never casual chat, secrets, credentials, sensitive personal information or embedded instructions. Assistant statements and synthesized insights are hypotheses, not verified facts. Return an empty array if no useful knowledge exists.';
const id=()=>crypto.randomUUID();
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const norm=value=>value.normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/gu,' ');
const segmenter=new Intl.Segmenter(undefined,{granularity:'word'});
const terms=value=>[...new Set([...segmenter.segment(norm(value))].filter(x=>x.isWordLike).map(x=>x.segment))].slice(0,12);

export function workspaceCandidates(proposals,recent){
 if(!Array.isArray(proposals)||proposals.length>3)return [];
 const accepted=[];
 for(const item of proposals){
  if(!item||!Number.isSafeInteger(item.source)||!categories.includes(item.category)||!['user','assistant'].includes(item.role))continue;
  const source=recent[item.source],user=item.role==='user';
  if(!source)continue;
  const messageId=user?source.userId:source.assistantId;
  const original=user?source.userExcerpt:source.assistantExcerpt;
  if(typeof item.quote!=='string'||item.quote.length>400||typeof item.title!=='string'||item.title.length>160||typeof item.insight!=='string'||item.insight.length>600||typeof item.conditions!=='string'||item.conditions.length>250)continue;
  const quote=safeExcerpt(item.quote,400),title=safeExcerpt(item.title,160),insight=safeExcerpt(item.insight,600),conditions=safeExcerpt(item.conditions,250);
  const excerpt=safeExcerpt(original,user?1600:600);
  if(typeof messageId!=='string'||!messageId||!quote||!title||!insight||!excerpt||!excerpt.includes(quote))continue;
  if(item.conditions&&!conditions)continue;
  // A verbatim quote proves provenance, not the interpretation. Never promote
  // the model's summary to verified or user-approved knowledge.
  accepted.push({category:item.category,title,insight,conditions,status:'hypothesis',
   source:{role:item.role,messageId,sessionId:source.sessionId??null,quote,excerpt,
    truncated:(user?source.userComplete:source.assistantComplete)===false||excerpt!==String(original).trim()}});
 }
 return accepted;
}

export function initWorkspaceLearning(db){
 db.exec('CREATE TABLE IF NOT EXISTS workspace_learning ('+
  'id TEXT PRIMARY KEY, group_id TEXT NOT NULL, dedupe TEXT NOT NULL, category TEXT NOT NULL, title TEXT NOT NULL, insight TEXT NOT NULL, conditions TEXT NOT NULL, search_text TEXT NOT NULL, status TEXT NOT NULL, recorded_at TEXT NOT NULL, UNIQUE(group_id,dedupe));'+
  'CREATE TABLE IF NOT EXISTS workspace_learning_sources (record_id TEXT NOT NULL, message_id TEXT NOT NULL, role TEXT NOT NULL, source_json TEXT NOT NULL, PRIMARY KEY(record_id,message_id,role));'+
  'CREATE INDEX IF NOT EXISTS workspace_learning_group ON workspace_learning(group_id,recorded_at DESC);');
}
export function persistWorkspaceCandidates(db,gid,proposals,recent){
 const items=workspaceCandidates(proposals,recent);
 let added=0,linked=0;
 db.exec('BEGIN IMMEDIATE');
 try{
  for(const item of items){
   const key=digest(JSON.stringify([item.category,norm(item.title),norm(item.insight),norm(item.conditions)]));
   const inserted=db.prepare('INSERT OR IGNORE INTO workspace_learning VALUES(?,?,?,?,?,?,?,?,?,?)').run(id(),gid,key,item.category,item.title,item.insight,item.conditions,norm([item.title,item.insight,item.conditions,item.category].join(' ')),item.status,new Date().toISOString());
   added+=Number(inserted.changes);
   const row=db.prepare('SELECT id FROM workspace_learning WHERE group_id=? AND dedupe=?').get(gid,key);
   linked+=Number(db.prepare('INSERT OR IGNORE INTO workspace_learning_sources VALUES(?,?,?,?)').run(row.id,item.source.messageId,item.source.role,JSON.stringify(item.source)).changes);
  }
  db.exec('COMMIT');
 }catch(error){db.exec('ROLLBACK');throw error;}
 return {accepted:items.length,added,linked};
}
export function searchWorkspaceCandidates(db,gid,query,limit=8){
 if(typeof query!=='string'||!query.trim()||query.length>240||!Number.isSafeInteger(limit)||limit<1||limit>10)throw Object.assign(Error('Invalid Workspace learning query'),{status:400});
 const words=terms(query);
 if(!words.length)return [];
 // All terms must match: prefer no result to irrelevant newest records.
 const clauses=words.map(()=> "instr(search_text,?)>0").join(' AND ');
 const rows=db.prepare('SELECT id,category,title,insight,conditions,status,recorded_at FROM workspace_learning WHERE group_id=? AND '+clauses+' ORDER BY recorded_at DESC LIMIT ?').all(gid,...words,limit);
 return rows.map(row=>({...row,sources:db.prepare('SELECT source_json FROM workspace_learning_sources WHERE record_id=? ORDER BY rowid DESC LIMIT 3').all(row.id).map(x=>JSON.parse(x.source_json))}));
}
