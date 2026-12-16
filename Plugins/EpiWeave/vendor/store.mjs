import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = () => new Date().toISOString();
const CHECK = (test, message) => { if (!test) throw new Error(message); };
const clean = (value, label, max = 500) => {
  CHECK(typeof value === 'string' && value.trim().length > 0 && value.length <= max, label + ' must be a non-empty string (max ' + max + ')');
  return value.trim();
};
const optional = (v, label, max = 1000) => v == null || v === '' ? null : clean(v, label, max);
const allowed = (v, options, label) => { CHECK(options.includes(v), 'Invalid ' + label); return v; };
const dateValue = (v, label) => {
  if (v == null || v === '') return null;
  CHECK(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(v) && !Number.isNaN(Date.parse(v)), 'Invalid ' + label + ' date');
  return v;
};
const VERIFICATION = ['hypothesis', 'reported', 'observed', 'verified', 'disputed', 'refuted'];
const EVIDENCE_KIND = ['user_report', 'document', 'source_code', 'test_result', 'primary_record', 'observation', 'research'];
function norm(s) { return s.normalize('NFKC').trim().toLocaleLowerCase('en'); }
function entitySpec(v, label) {
  if (typeof v === 'string') return { name: clean(v, label, 240), kind: 'concept' };
  CHECK(v && typeof v === 'object' && !Array.isArray(v), label + ' must be name or object');
  return {name: clean(v.name, label + '.name', 240),kind: clean(v.kind || 'concept',label + '.kind',64)};
}
function objSpec(v) {
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return {kind:'literal',value:String(v)};
  CHECK(v && typeof v === 'object' && !Array.isArray(v), 'object required');
  if (v.kind === 'literal') return {kind:'literal',value:clean(String(v.value), 'object.value', 1000)};
  if (v.kind === 'entity' || v.name) return {kind:'entity', entity:entitySpec({name:v.name,kind:v.entityKind || 'concept'}, 'object')};
  throw new Error('object must be literal or entity');
}
function confidence(v) {
  if (v == null) return null;
  CHECK(typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1,'confidence must be number in [0,1] or null');
  return v;
}
export class KnowledgeStore {
  constructor(dbFile = path.join(process.env.EPIWEAVE_DATA_DIR || path.join(ROOT,'Data'),'epiweave.sqlite')) {
    this.dbFile = path.resolve(dbFile);
    fs.mkdirSync(path.dirname(this.dbFile),{recursive:true});
    this.db = new DatabaseSync(this.dbFile,{timeout:5000});
    this.db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON;");
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS entities (id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL, kind TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(name_key,kind));" +
      "CREATE TABLE IF NOT EXISTS claims (id TEXT PRIMARY KEY,subject_id TEXT NOT NULL REFERENCES entities(id),predicate TEXT NOT NULL,object_kind TEXT NOT NULL,object_entity_id TEXT REFERENCES entities(id),object_value TEXT,polarity INTEGER NOT NULL CHECK(polarity IN (-1,1)),verification TEXT NOT NULL,confidence REAL CHECK(confidence IS NULL OR (confidence>=0 AND confidence<=1)),valid_from TEXT,valid_to TEXT,observed_at TEXT,recorded_at TEXT NOT NULL,source_kind TEXT NOT NULL,source_ref TEXT,origin_group TEXT,origin_session TEXT,notes TEXT, CHECK((object_kind='entity' AND object_entity_id IS NOT NULL AND object_value IS NULL) OR (object_kind='literal' AND object_entity_id IS NULL AND object_value IS NOT NULL)));" +
      "CREATE TABLE IF NOT EXISTS evidence (id TEXT PRIMARY KEY,claim_id TEXT NOT NULL REFERENCES claims(id),kind TEXT NOT NULL,ref TEXT NOT NULL,excerpt TEXT,observed_at TEXT,recorded_at TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS claim_links (new_id TEXT NOT NULL REFERENCES claims(id),prior_id TEXT NOT NULL REFERENCES claims(id),relation TEXT NOT NULL CHECK(relation IN ('supersedes','contradicts','supports')),recorded_at TEXT NOT NULL,PRIMARY KEY(new_id,prior_id,relation));" +
      "CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT,event_type TEXT NOT NULL,entity_id TEXT REFERENCES entities(id),claim_id TEXT REFERENCES claims(id),recorded_at TEXT NOT NULL,details_json TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS store_meta (key TEXT PRIMARY KEY,value TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS ingest_dedupe (dedupe_key TEXT PRIMARY KEY,claim_id TEXT NOT NULL REFERENCES claims(id));" +
      "CREATE TABLE IF NOT EXISTS import_receipts (id TEXT PRIMARY KEY,results_json TEXT NOT NULL);" +
      "CREATE INDEX IF NOT EXISTS idx_claim_subject ON claims(subject_id,recorded_at);" +
      "CREATE INDEX IF NOT EXISTS idx_claim_object ON claims(object_entity_id);" +
      "CREATE INDEX IF NOT EXISTS idx_claim_recorded ON claims(recorded_at);" +
      "CREATE INDEX IF NOT EXISTS idx_evidence_claim ON evidence(claim_id);" +
      "CREATE INDEX IF NOT EXISTS idx_links_prior ON claim_links(prior_id,relation);" +
      "CREATE INDEX IF NOT EXISTS idx_events_entity ON events(entity_id,seq);" +
      "CREATE VIRTUAL TABLE IF NOT EXISTS claim_search USING fts5(claim_id UNINDEXED,body,tokenize='unicode61');" +
      "PRAGMA user_version=1;"
    );
    if(!this.db.prepare("SELECT value FROM store_meta WHERE key='generation'").get()){
      this.db.prepare("INSERT OR IGNORE INTO store_meta(key,value) VALUES('generation',?)").run(randomUUID());
    }
  }
  close(){this.db.close();}
  transaction(fn){
    this.db.exec('BEGIN IMMEDIATE');
    try { const result=fn(); this.db.exec('COMMIT'); return result; }
    catch(error) {this.db.exec('ROLLBACK'); throw error;}
  }
  _entity(input){
    const e=entitySpec(input,'entity'), key=norm(e.name), id=randomUUID(), created=NOW();
    this.db.prepare('INSERT OR IGNORE INTO entities(id,name,name_key,kind,created_at) VALUES(?,?,?,?,?)').run(id,e.name,key,e.kind,created);
    return this.db.prepare('SELECT id,name,kind FROM entities WHERE name_key=? AND kind=?').get(key,e.kind);
  }
  _id(input) {
    if (typeof input === 'string') {
      const direct=this.db.prepare('SELECT id,name,kind FROM entities WHERE id=?').get(input);
      if (direct) return direct;
    }
    const e=entitySpec(input,'entity');
    return this.db.prepare('SELECT id,name,kind FROM entities WHERE name_key=? AND kind=?').get(norm(e.name),e.kind) || null;
  }
  _record(claim){
    CHECK(claim && typeof claim==='object' && !Array.isArray(claim),'claim object required');
    const dedupeKey=optional(claim.dedupeKey,'dedupeKey',240);
    if(dedupeKey){
      const prior=this.db.prepare('SELECT claim_id FROM ingest_dedupe WHERE dedupe_key=?').get(dedupeKey);
      if(prior){
        const old=this.claim(prior.claim_id);
        return {id:old.id,subject:old.subject,predicate:old.predicate,object:old.object,verification:old.verification,confidence:old.confidence,recordedAt:old.recordedAt,sourceGroup:old.sourceGroup,evidenceCount:old.evidence.length,duplicate:true};
      }
    }
    const subject=this._entity(claim.subject);
    const predicate=clean(claim.predicate,'predicate',120);
    const object=objSpec(claim.object);
    const objectEntity=object.kind==='entity'?this._entity(object.entity):null;
    const pol=allowed(claim.polarity || 'positive',['positive','negative'],'polarity')==='positive'?1:-1;
    const state=allowed(claim.verification || 'reported',VERIFICATION,'verification');
    const conf=confidence(claim.confidence);
    const from=dateValue(claim.validFrom,'validFrom'),to=dateValue(claim.validTo,'validTo');
    CHECK(!from || !to || Date.parse(from)<=Date.parse(to),'validTo must not precede validFrom');
    const observed=dateValue(claim.observedAt,'observedAt');
    const src=claim.source || {};
    CHECK(src && typeof src==='object' && !Array.isArray(src),'source must be object');
    const sourceKind=allowed(src.kind || 'agent_synthesis',['agent_synthesis','context','ongoing_understanding','manual','tool_result','document','repository','experiment'],'source.kind');
    const sourceRef=optional(src.ref,'source.ref',500);
    const group=optional(src.groupId,'source.groupId',200), session=optional(src.sessionId,'source.sessionId',200);
    const notes=optional(claim.notes,'notes',3000);
    const evidence=claim.evidence || [];
    CHECK(Array.isArray(evidence) && evidence.length<=20,'evidence must be an array (max 20)');
    if(state==='verified'){
      CHECK(evidence.some(x=>x && ['test_result','primary_record','source_code'].includes(x.kind) && typeof x.ref==='string' && x.ref.trim()),'Verified claims require at least one test_result, primary_record or source_code reference');
    }
    const linkSpecs=claim.links || [];
    CHECK(Array.isArray(linkSpecs) && linkSpecs.length<=20,'links must be an array (max 20)');
    const id=randomUUID(),timestamp=NOW();
    this.db.prepare('INSERT INTO claims(id,subject_id,predicate,object_kind,object_entity_id,object_value,polarity,verification,confidence,valid_from,valid_to,observed_at,recorded_at,source_kind,source_ref,origin_group,origin_session,notes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
      id,subject.id,predicate,object.kind,objectEntity?.id || null,object.kind==='literal'?object.value:null,
      pol,state,conf,from,to,observed,timestamp,sourceKind,sourceRef,group,session,notes
    );
    for(const e of evidence){
      CHECK(e && typeof e==='object','evidence item must be object');
      const kind=allowed(e.kind,EVIDENCE_KIND,'evidence.kind'),ref=clean(e.ref,'evidence.ref',500);
      this.db.prepare('INSERT INTO evidence(id,claim_id,kind,ref,excerpt,observed_at,recorded_at) VALUES(?,?,?,?,?,?,?)').run(
        randomUUID(),id,kind,ref,optional(e.excerpt,'evidence.excerpt',1500),dateValue(e.observedAt,'evidence.observedAt'),timestamp
      );
    }
    for(const link of linkSpecs){
      CHECK(link && typeof link==='object','link must be object');
      const relation=allowed(link.relation,['supersedes','contradicts','supports'],'link.relation');
      const prior=this.db.prepare('SELECT id,subject_id,predicate FROM claims WHERE id=?').get(clean(link.claimId,'link.claimId',80));
      CHECK(prior, 'Linked claim not found');
      if(relation==='supersedes')CHECK(prior.subject_id===subject.id && prior.predicate===predicate,'Supersedes must refer to same subject and predicate');
      this.db.prepare('INSERT INTO claim_links(new_id,prior_id,relation,recorded_at) VALUES(?,?,?,?)').run(id,prior.id,relation,timestamp);
    }
    if(dedupeKey)this.db.prepare('INSERT INTO ingest_dedupe(dedupe_key,claim_id) VALUES(?,?)').run(dedupeKey,id);
    const body=[subject.name,predicate,objectEntity?.name || object.value,notes || '',sourceRef || ''].join(' ');
    this.db.prepare('INSERT INTO claim_search(claim_id,body) VALUES(?,?)').run(id,body);
    this.db.prepare('INSERT INTO events(event_type,entity_id,claim_id,recorded_at,details_json) VALUES(?,?,?,?,?)').run(
      linkSpecs.some(x=>x.relation==='supersedes')?'revision':'claim_added',subject.id,id,timestamp,
      JSON.stringify({sourceKind,groupId:group,sessionId:session,links:linkSpecs})
    );
    return {id,subject:subject.name,predicate,object:objectEntity?.name || object.value,verification:state,confidence:conf,recordedAt:timestamp,sourceGroup:group,evidenceCount:evidence.length};
  }
  record(claim){return this.transaction(()=>this._record(claim));}
  ingest(claims,expectedStore,receiptId) {
    CHECK(Array.isArray(claims) && claims.length>0 && claims.length<=20,'claims must be an array with 1–20 items');
    return this.transaction(()=>{
      if(expectedStore!==undefined){
        CHECK(typeof expectedStore?.generation==='string','invalid expected knowledge store generation');
        const generation=this.db.prepare("SELECT value FROM store_meta WHERE key='generation'").get()?.value;
        if(generation!==expectedStore.generation)return {status:'stale_store'};
        if(expectedStore.eventsCount!==undefined){
          CHECK(Number.isSafeInteger(expectedStore.eventsCount)&&expectedStore.eventsCount>=0,'invalid expected knowledge store event count');
          const eventsCount=this.db.prepare('SELECT count(*) AS n FROM events').get().n;
          if(eventsCount!==expectedStore.eventsCount)return {status:'stale_store'};
        }
      }
      const results=claims.map(x=>this._record(x));
      if(receiptId!==undefined){
        const id=clean(receiptId,'import receipt ID',100);
        const receipt=results.map(({id,duplicate})=>({id,duplicate:duplicate===true}));
        this.db.prepare('INSERT INTO import_receipts(id,results_json) VALUES(?,?)').run(id,JSON.stringify(receipt));
      }
      return results;
    });
  }
  importReceipt(id){
    const row=this.db.prepare('SELECT results_json FROM import_receipts WHERE id=?').get(clean(id,'import receipt ID',100));
    return row?JSON.parse(row.results_json):null;
  }
  _details(row){
    const evidence=this.db.prepare('SELECT id,kind,ref,excerpt,observed_at AS observedAt,recorded_at AS recordedAt FROM evidence WHERE claim_id=? ORDER BY rowid').all(row.id);
    const links=this.db.prepare('SELECT new_id AS newClaimId,prior_id AS priorClaimId,relation,recorded_at AS recordedAt FROM claim_links WHERE new_id=? OR prior_id=? ORDER BY recorded_at').all(row.id,row.id);
    const superseded=this.db.prepare("SELECT 1 FROM claim_links WHERE prior_id=? AND relation='supersedes' LIMIT 1").get(row.id);
    return {...row,superseded:!!superseded,evidence,links};
  }
  _base(){
    return 'SELECT c.id,s.name AS subject,s.kind AS subjectKind,c.predicate,c.object_kind AS objectKind,COALESCE(o.name,c.object_value) AS object,c.polarity,c.verification,c.confidence,c.valid_from AS validFrom,c.valid_to AS validTo,c.observed_at AS observedAt,c.recorded_at AS recordedAt,c.source_kind AS sourceKind,c.source_ref AS sourceRef,c.origin_group AS sourceGroup,c.origin_session AS sourceSession,c.notes FROM claims c JOIN entities s ON s.id=c.subject_id LEFT JOIN entities o ON o.id=c.object_entity_id';
  }
  claim(id){
    const row=this.db.prepare(this._base()+' WHERE c.id=?').get(id);
    return row?this._details(row):null;
  }
  search(query,{limit=15,includeHistory=false}={}){
    const q=clean(query,'query',200),max=Math.max(1,Math.min(50,Number(limit)||15));
    const terms=q.split(/\s+/).filter(Boolean).slice(0,10);
    const fts=terms.map(t=>'"'+t.replaceAll('"','""')+'"*').join(' OR ');
    const like='%'+q.toLocaleLowerCase('en')+'%';
    let ids=[];
    try {ids=this.db.prepare('SELECT claim_id FROM claim_search WHERE claim_search MATCH ? LIMIT 200').all(fts).map(x=>x.claim_id);}catch { /* Unicode token/short substring fallback remains available. */ }
    const set=ids.slice(0,200);
    const whereSet=set.length?' OR c.id IN ('+set.map(()=>'?').join(',')+')':'';
    const filter=includeHistory?'':" AND NOT EXISTS (SELECT 1 FROM claim_links l WHERE l.prior_id=c.id AND l.relation='supersedes')";
    const rows=this.db.prepare(this._base()+" WHERE (lower(s.name) LIKE ? OR lower(c.predicate) LIKE ? OR lower(COALESCE(o.name,c.object_value)) LIKE ? OR lower(COALESCE(c.notes,'')) LIKE ? OR lower(COALESCE(c.source_ref,'')) LIKE ?"+whereSet+")"+filter+' ORDER BY c.recorded_at DESC LIMIT ?')
      .all(like,like,like,like,like,...set,max);
    return rows.map(x=>this._details(x));
  }
  neighbors(input,{depth=1,limit=80,includeHistory=false}={}){
    const start=this._id(input);
    if(!start)return {entity:null,claims:[]};
    const hops=Math.max(1,Math.min(3,Number(depth)||1)),max=Math.max(1,Math.min(200,Number(limit)||80));
    let frontier=[start.id];const visited=new Set(frontier),results=new Map();
    for(let d=0;d<hops && frontier.length && results.size<max;d++){
      const next=[];
      for(const entityId of frontier){
        const filter=includeHistory?'':" AND NOT EXISTS (SELECT 1 FROM claim_links l WHERE l.prior_id=c.id AND l.relation='supersedes')";
        const rows=this.db.prepare(this._base()+' WHERE (c.subject_id=? OR c.object_entity_id=?)'+filter+' ORDER BY c.recorded_at DESC LIMIT ?').all(entityId,entityId,Math.min(max,100));
        for(const row of rows){
          if(!results.has(row.id))results.set(row.id,this._details(row));
          const refs=this.db.prepare('SELECT subject_id,object_entity_id FROM claims WHERE id=?').get(row.id);
          for(const id of [refs.subject_id,refs.object_entity_id])if(id && !visited.has(id)){visited.add(id);next.push(id);}
          if(results.size>=max)break;
        }
        if(results.size>=max)break;
      }
      frontier=next;
    }
    return {entity:start,claims:[...results.values()],depth:hops,truncated:results.size>=max};
  }
  history(input,{limit=100}={}){
    const entity=this._id(input);
    if(!entity)return {entity:null,claims:[],events:[]};
    const max=Math.max(1,Math.min(300,Number(limit)||100));
    const rows=this.db.prepare(this._base()+' WHERE c.subject_id=? OR c.object_entity_id=? ORDER BY c.recorded_at DESC LIMIT ?').all(entity.id,entity.id,max);
    const events=this.db.prepare('SELECT seq,event_type AS eventType,claim_id AS claimId,recorded_at AS recordedAt,details_json AS details FROM events WHERE entity_id=? ORDER BY seq DESC LIMIT ?').all(entity.id,max).map(e=>({...e,details:JSON.parse(e.details)}));
    return {entity,claims:rows.map(x=>this._details(x)),events};
  }
  timeline({from=null,to=null,limit=100}={}){
    const start=dateValue(from,'from'),end=dateValue(to,'to'),max=Math.max(1,Math.min(300,Number(limit)||100));
    return this.db.prepare('SELECT seq,event_type AS eventType,claim_id AS claimId,recorded_at AS recordedAt,details_json AS details FROM events WHERE (? IS NULL OR recorded_at>=?) AND (? IS NULL OR recorded_at<=?) ORDER BY seq DESC LIMIT ?').all(start,start,end,end,max).map(e=>({...e,details:JSON.parse(e.details)}));
  }
  reset(){
    return this.transaction(()=>{
      const before=this.stats().counts;
      // Logical deletion in the SAME DB connection/transaction: safe while an MCP server
      // and Nori are running. No filesystem unlink, no cross-Group cascade.
      for(const table of ['evidence','claim_links','ingest_dedupe','import_receipts','claim_search','events','claims','entities']){
        this.db.exec('DELETE FROM '+table);
      }
      const generation=randomUUID(),when=NOW();
      this.db.prepare("INSERT INTO store_meta(key,value) VALUES('generation',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(generation);
      this.db.prepare("INSERT INTO store_meta(key,value) VALUES('last_reset_at',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(when);
      return {reset:true,at:when,generation,removed:before};
    });
  }
  stats(){
    const counts={};
    for(const name of ['entities','claims','evidence','claim_links','events'])counts[name]=this.db.prepare('SELECT count(*) AS n FROM '+name).get().n;
    return {database:this.dbFile,schemaVersion:1,scope:'global',sessionDeletionPolicy:'knowledge_retained',generation:this.db.prepare("SELECT value FROM store_meta WHERE key='generation'").get()?.value || null,lastResetAt:this.db.prepare("SELECT value FROM store_meta WHERE key='last_reset_at'").get()?.value || null,counts};
  }
}