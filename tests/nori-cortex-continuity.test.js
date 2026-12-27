import test from 'node:test';
import assert from 'node:assert/strict';
import {continuityView} from '../src/core/nori-cortex.js';
test('Continuity view links exact current understanding and work snapshots, open effects and latest user source without inventing completion',async()=>{
 const current={exists:true,revision:8,hash:'current-hash',understanding:{goal:'Build Nori',current_state:'Current design',next_steps:['test'],open_questions:['Why did run fail?'],requirements:['keep stop reliable'],decisions:['same Core']}};
 const work={exists:true,revision:3,hash:'work-hash',understanding:{current_state:'Test pending',next_steps:['inspect receipt']}};
 const memory={read:async()=>current,readWork:async()=>work,lifecycleView:async()=>({unresolved:[{id:'effect-1',toolName:'workspace_run_script',status:'uncertain',args:{secret:'do not emit'}}]})};
 const store={getGroup:()=>({id:'g',rootSessionId:'root',sessionExecution:'scoped'}),getSession:()=>({id:'child',status:'idle',provider:'ollama',model:'mock'}),messages:()=>[{id:'m1',role:'user',content:'Original source',createdAt:'now'},{id:'m2',role:'assistant',content:'claim',thinking:'private'}]};
 const before=JSON.stringify({current,work});const brief=await continuityView({store,memory,groupId:'g',sessionId:'child'});
 assert.equal(brief.current.revision,8);assert.equal(brief.current.hash,'current-hash');assert.equal(brief.work.revision,3);
 assert.equal(brief.latestUserMessage.id,'m1');assert.equal(brief.unresolvedEffects.total,1);assert.equal(brief.unresolvedEffects.items[0].id,'effect-1');
 assert.doesNotMatch(JSON.stringify(brief),/do not emit|private/);assert.equal(JSON.stringify({current,work}),before);
});
