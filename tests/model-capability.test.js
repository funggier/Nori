import test from 'node:test';
import assert from 'node:assert/strict';
import {toolCallingCapability,shouldDisableToolCalling} from '../src/core/model-providers.js';
import {readbackRecord} from '../src/core/durable-tasks.js';

test('Tool-calling capability is tri-state and only explicit unsupported disables model tool calls',()=>{
  const supported={toolsAvailable:true},unsupported={toolsAvailable:false},unknown={toolsAvailable:null};
  assert.equal(toolCallingCapability(supported),'supported');
  assert.equal(toolCallingCapability(unsupported),'unsupported');
  assert.equal(toolCallingCapability(unknown),'unknown');
  assert.equal(toolCallingCapability({}),'unknown');
  assert.equal(shouldDisableToolCalling(supported),false);
  assert.equal(shouldDisableToolCalling(unsupported),true);
  assert.equal(shouldDisableToolCalling(unknown),false);
  assert.equal(shouldDisableToolCalling(null),false);
});

test('Creative Apps uncertain configuration scopes are provider-specific and never persist raw paths',()=>{
  const blenderA=readbackRecord('CreativeApps','vgate_provider_configure',{provider:'blender',allowedRoot:'T:\\Blender\\ProjectA'});
  const blenderB=readbackRecord('CreativeApps','creative_set_program_location',{provider:'blender',location:'D:\\Apps\\Blender'});
  const unity=readbackRecord('CreativeApps','vgate_provider_set_enabled',{provider:'unity',enabled:true});
  assert.equal(blenderA.kind,'resource_scope');
  assert.equal(blenderA.target,blenderB.target);
  assert.notEqual(blenderA.target,unity.target);
  assert.equal(JSON.stringify(blenderA).includes('Blender'),false);
  assert.equal(readbackRecord('CreativeApps','vgate_provider_invoke',{toolName:'unity__write_file',args:{path:'T:\\Project\\a.txt'}}),undefined);
});

test('EpiWeave resource scopes use only schema-defined stable claim or hypothesis identities',()=>{
  const claimA=readbackRecord('EpiWeave','epiweave_record',{dedupeKey:'group:source-claim-1',subject:'Nori',predicate:'state',object:'A'});
  const claimB=readbackRecord('EpiWeave','epiweave_record',{dedupeKey:'group:source-claim-1',subject:'Nori',predicate:'state',object:'B'});
  const claimOther=readbackRecord('EpiWeave','epiweave_record',{dedupeKey:'group:source-claim-2',subject:'Nori',predicate:'state',object:'A'});
  const batch=readbackRecord('EpiWeave','epiweave_ingest',{claims:[{dedupeKey:'group:source-claim-1'}]});
  const transfer=readbackRecord('EpiWeave','epiweave_transfer_workspace_hypothesis',{candidateId:'candidate-1',revision:'r4'});
  assert.equal(claimA.kind,'resource_scope');
  assert.equal(claimA.target,claimB.target);
  assert.notEqual(claimA.target,claimOther.target);
  assert.equal(batch.target,claimA.target);
  assert.notEqual(transfer.target,claimA.target);
  assert.equal(readbackRecord('EpiWeave','epiweave_ingest',{claims:[{dedupeKey:'a'},{dedupeKey:'b'}]}),undefined);
  assert.equal(readbackRecord('EpiWeave','epiweave_record',{subject:'Nori',predicate:'state',object:'A'}),undefined);
});

test('WebAccess downloads scope only the known source URL; different URLs remain independent',()=>{
  const first=readbackRecord('WebAccess','web_download',{url:'https://example.com/a.zip',filename:'a.zip'});
  const sameSource=readbackRecord('WebAccess','web_download',{url:'https://example.com/a.zip',filename:'copy.zip'});
  const other=readbackRecord('WebAccess','web_download',{url:'https://example.com/b.zip',filename:'a.zip'});
  assert.equal(first.target,sameSource.target);
  assert.notEqual(first.target,other.target);
});
