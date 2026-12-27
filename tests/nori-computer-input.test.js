import test from 'node:test';
import assert from 'node:assert/strict';
import {validateOperatorInput} from '../Plugins/WebAccess/vendor/browser.mjs';

test('operator input uses a bounded closed schema and rejects unapproved actions',()=>{
  const accepted=[
    {kind:'click',x:0.3,y:0.6},{kind:'click',x:1,y:0,count:2},
    {kind:'scroll',x:0.4,y:0.8,dx:-100,dy:1200},
    {kind:'type',text:'ทดสอบ'}, {kind:'key',key:'Enter'},{kind:'key',key:'Control+a'},
    {kind:'navigate',url:'https://example.com/'},{kind:'back'},{kind:'forward'},{kind:'reload'}
  ];
  for(const action of accepted)assert.deepEqual(validateOperatorInput(action),action);
  const bad=[null,{}, {kind:'eval',script:'window.x=1'},
    {kind:'click',x:-0.1,y:0.5},{kind:'click',x:NaN,y:0.5},{kind:'click',x:0,y:0,count:3},
    {kind:'key',key:'Control+Shift+i'},{kind:'type',text:'x'.repeat(4001)},
    {kind:'scroll',x:0,y:0,dx:0,dy:1201},{kind:'navigate',url:'file:///C:/secret'},
    {kind:'navigate',url:'http://127.0.0.1:1234/'},{kind:'navigate',url:'https://user:pass@example.com/'},
    {kind:'click',x:0,y:0,extra:'unexpected'}, {kind:'reload',url:'https://example.com/'}];
  for(const action of bad)assert.throws(()=>validateOperatorInput(action),e=>e.status>=400&&e.status<500,JSON.stringify(action));
});
