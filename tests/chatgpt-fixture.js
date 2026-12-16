import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';

export const issuer='https://auth.openai.com';
const apiOrigin='https://api.openai.com';
export const id='oaiapp_mock_chatgpt_client';
export const authScope='openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
export const model='chatgpt://gpt-mock';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'test-rsa',use:'sig',alg:'RS256'};
const b64=value=>Buffer.from(JSON.stringify(value)).toString('base64url');

function identity(nonce,{sub='test-user',aud=id}={}){
  const time=Math.floor(Date.now()/1000);
  const data=b64({alg:'RS256',kid:jwk.kid})+'.'+b64({
    iss:issuer,sub,aud,exp:time+3600,iat:time,nonce,email:'test@example.invalid'
  });
  return data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url');
}
const frame=value=>'data: '+JSON.stringify(value)+'\r\n\r\n';
const stream=(...values)=>new Response(values.map(frame).join(''),{headers:{'Content-Type':'text/event-stream'}});
const textMessage=text=>({type:'message',role:'assistant',content:[{type:'output_text',text}]});
const completed=(...output)=>({type:'response.completed',
  response:{status:'completed',output,usage:{input_tokens:123,output_tokens:15}}});
const reasoning={type:'reasoning',id:'rs_mock',summary:[],encrypted_content:'opaque-fixture'};
const tool={type:'function_call',namespace:'nori',id:'fc_mock',call_id:'call_mock',
  name:'nori_find_plugins',arguments:'{"query":"skill"}'};

export function fixture(){
  const mock={codeRequests:[],refreshRequests:[],infer:[],revoke:[],scope:authScope,nonce:null,
    lifetime:10,limit:false,codeFailure:false,noComplete:false,subject:'test-user'};
  mock.fetch=async(input,options)=>{
    const url=new URL(input);
    assert.equal(options.redirect,'error');
    if(url.origin===issuer){
      if(url.pathname==='/.well-known/jwks.json')return Response.json({keys:[jwk]});
      const params=Object.fromEntries(options.body);
      assert.equal(params.client_id,id);
      if(url.pathname.endsWith('/revoke')){
        mock.revoke.push(params);
        return new Response(null);
      }
      assert.equal(url.pathname,'/api/accounts/oauth/token');
      assert.equal(params.resource,apiOrigin+'/v1');
      if(params.grant_type==='authorization_code'){
        mock.codeRequests.push(params);
        if(mock.codeFailure)return Response.json({error:'invalid_grant'},{status:400});
        const idToken=identity(mock.nonce,{sub:mock.subject});
        if(mock.scope==='openid profile email')return Response.json({id_token:idToken,scope:mock.scope});
        return Response.json({token_type:'Bearer',id_token:idToken,
          access_token:'test-secret-access',refresh_token:'test-secret-refresh',expires_in:mock.lifetime,scope:mock.scope});
      }
      assert.equal(params.grant_type,'refresh_token');
      mock.refreshRequests.push(params);
      assert.equal(params.refresh_token,'test-secret-refresh');
      assert.equal(params.scope,undefined);
      return Response.json({token_type:'Bearer',access_token:'test-secret-access-2',
        refresh_token:'test-secret-refresh-2',expires_in:1800});
    }
    assert.equal(url.origin,apiOrigin);
    assert.match(options.headers.Authorization,/^Bearer test-secret-access(-2)?$/);
    if(url.pathname==='/v1/models')return Response.json({models:[
      {slug:'gpt-mock',display_name:'GPT test fixture',visibility:'list',context_window:128000,supported_reasoning_levels:[{effort:'low'},{effort:'high'}]},
      {slug:'hidden-model',display_name:'Hidden',visibility:'hide'}
    ]});
    assert.equal(url.pathname,'/v1/responses');
    const body=JSON.parse(options.body);
    mock.infer.push(body);
    assert.equal(body.model,'gpt-mock');
    assert.equal(body.store,false);
    assert.equal(body.stream,true);
    assert.equal(body.max_output_tokens,undefined);
    assert.equal(body.previous_response_id,undefined);
    assert.ok(body.input.every(item=>item.role!=='system'));
    if(mock.streamOverride)return mock.streamOverride();
    if(mock.limit)return stream({type:'response.failed',response:{error:{code:'subscription_sharing_usage_limit_exceeded'}}});
    if(mock.noComplete)return stream({type:'response.output_text.delta',delta:'Still streaming'});
    if(body.tools?.length){
      assert.equal(body.tools.length,1);
      assert.equal(body.tools[0].type,'namespace');
      assert.equal(body.tools[0].name,'nori');
      assert.ok(body.tools[0].tools.some(fn=>fn.type==='function'&&fn.name===tool.name));
      const output=body.input.find(item=>item.type==='function_call_output');
      if(!output)return stream(completed(reasoning,tool));
      assert.equal(output.call_id,tool.call_id);
      assert.ok(body.input.some(item=>item.type==='reasoning'&&item.encrypted_content==='opaque-fixture'));
      assert.ok(body.input.some(item=>item.type==='function_call'&&item.call_id===tool.call_id));
      return stream(completed(textMessage('Tool round completed')));
    }
    return stream({type:'response.output_text.delta',delta:'Nori ChatGPT works'},
      completed(textMessage('Nori ChatGPT works')));
  };
  return mock;
}
