import {isIP} from 'node:net';
import {safeHttpGet,responseText,parsePublicURL,isPublicIPAddress} from './web-security.js';

const err=(message,status=400)=>Object.assign(new Error(message),{status});
const text=(x,max=1000)=>String(x??'').replace(/[\u0000-\u001f\s]+/g,' ').trim().slice(0,max);
const validResult=(item)=>item&&typeof item.url==='string'&&/^https?:\/\//i.test(item.url);
const trimItems=(items,limit)=>items.filter(validResult).slice(0,limit).map(x=>({
  title:text(x.title||x.url,220),url:x.url,snippet:text(x.snippet,1100),
  ...(x.published?{published:text(x.published,100)}:{}),
  ...(x.sources?.length?{sources:x.sources}:{})
}));
function safeResultURL(link){
  try{
    // Do not treat malformed relative redirects like http:///go/v1/... as
    // public hostnames. Literal private IPs are not usable web search leads.
    if(!/^https?:\/\/[^/]/i.test(link))return null;
    const url=parsePublicURL(link),host=url.hostname.replace(/^\[|\]$/g,'');
    if(isIP(host)?!isPublicIPAddress(host):!host.includes('.'))return null;
    return url.href;
  }catch{return null}
}
export function availableSearchProviders(env=process.env){
  return [
    {id:'wikipedia',name:'Wikipedia article search',configured:true,scope:'Encyclopedia only; not a general web search'},
    {id:'searxng',name:'SearXNG (general web)',configured:!!env.NORI_SEARXNG_URL,scope:'Self-hosted or user-chosen SearXNG JSON API'},
    {id:'brave',name:'Brave Search API (general web)',configured:!!env.NORI_BRAVE_SEARCH_API_KEY,scope:'Requires user-provided API key'}
  ];
}
export async function searchWeb({query,provider,language='th',limit=6,env=process.env,get=safeHttpGet,signal,searxngURL,engines}){
  if(typeof query!=='string'||query.trim().length<2||query.length>400)throw err('Search query must have 2–400 characters');
  const count=Math.min(10,Math.max(1,Number(limit)||6));
  const selected=provider||env.NORI_WEB_SEARCH_PROVIDER||(
    env.NORI_SEARXNG_URL?'searxng':env.NORI_BRAVE_SEARCH_API_KEY?'brave':'wikipedia'
  );
  let url,headers={},localOrigin=null;
  if(selected==='wikipedia'){
    const lang=['th','en','ja','zh','ko'].includes(language)?language:'th';
    url=new URL('https://'+lang+'.wikipedia.org/w/api.php');
    url.searchParams.set('action','query');
    url.searchParams.set('list','search');
    url.searchParams.set('srsearch',query);
    url.searchParams.set('srlimit',String(count));
    url.searchParams.set('format','json');
  }else if(selected==='searxng'){
    const endpoint=searxngURL||env.NORI_SEARXNG_URL;
    if(!endpoint)throw err('SearXNG is not configured',503);
    url=new URL(endpoint);
    if(url.hostname==='localhost'&&url.protocol==='http:')url.hostname='127.0.0.1';
    if(!['http:','https:'].includes(url.protocol))throw err('SearXNG must use HTTP(S)');
    if(url.username||url.password)throw err('SearXNG URL credentials are not accepted',403);
    // The endpoint is configured by the Nori operator, not by the model.
    // Only the exact origin may use loopback if explicitly supplied.
    if(['127.0.0.1','[::1]'].includes(url.hostname))localOrigin=url.origin;
    url.pathname=url.pathname.replace(/\/$/,'')+'/search';
    url.searchParams.set('q',query);
    url.searchParams.set('format','json');
    url.searchParams.set('language',language);
    if(engines?.length)url.searchParams.set('engines',engines.join(','));
  }else if(selected==='brave'){
    if(!env.NORI_BRAVE_SEARCH_API_KEY)throw err('Brave Search API key is not configured',503);
    url=new URL('https://api.search.brave.com/res/v1/web/search');
    url.searchParams.set('q',query);
    url.searchParams.set('count',String(count));
    headers={'x-subscription-token':env.NORI_BRAVE_SEARCH_API_KEY};
  }else throw err('Unknown Web Search provider',400);
  const response=await get(url.href,{signal,maxBytes:1_700_000,timeoutMs:18000,
    extraHeaders:headers,allowLocalOrigin:localOrigin,
    accept:'application/json'});
  if(!response.contentType.includes('json'))throw err(
    selected+' returned '+response.contentType+' instead of JSON. Check endpoint and JSON API support.',502);
  let parsed;
  try{parsed=JSON.parse(responseText(response.body,response.contentType))}
  catch{throw err('Search provider returned invalid JSON',502)}
  if(parsed.error)throw err('Search provider error: '+text(parsed.error.info||parsed.error.message||parsed.error.code),502);
  let items=[];
  if(selected==='wikipedia'&&!Array.isArray(parsed.query?.search))throw err('Wikipedia search response did not contain search results',502);
  if(selected==='searxng'&&!Array.isArray(parsed.results))throw err('SearXNG returned an invalid JSON search response',502);
  if(selected==='brave'&&!Array.isArray(parsed.web?.results))throw err('Brave Search API response did not contain web results',502);
  if(selected==='wikipedia'){
    const lang=url.hostname.split('.')[0];
    items=(parsed.query?.search||[]).map(x=>({
      title:x.title,
      url:'https://'+lang+'.wikipedia.org/wiki/'+encodeURIComponent(String(x.title||'').replaceAll(' ','_')),
      snippet:String(x.snippet||'').replace(/<[^>]*>/g,' '),
      published:x.timestamp
    }));
  }else if(selected==='searxng'){
    items=(parsed.results||[]).map(x=>({title:x.title,url:x.url,
      snippet:x.content||x.snippet,published:x.publishedDate,
      sources:[...new Set((Array.isArray(x.engines)?x.engines:[x.engine]).map(name=>text(name,50)).filter(Boolean))].slice(0,12)}));
  }else items=(parsed.web?.results||[]).map(x=>({
    title:x.title,url:x.url,snippet:x.description,published:x.page_age
  }));
  const received=items.length;
  items=items.map(x=>({...x,url:safeResultURL(x.url)})).filter(x=>x.url);
  const results=trimItems(items,count);
  const sources=[...new Set(results.flatMap(item=>item.sources||[]))].slice(0,24);
  const unavailable=Array.isArray(parsed.unresponsive_engines)?parsed.unresponsive_engines
    .filter(x=>Array.isArray(x)&&typeof x[0]==='string').map(x=>({name:text(x[0],50),reason:text(x[1],120)})).slice(0,24):[];
  const encyclopediaOnly=results.length>0&&results.every(item=>{
    const hostname=new URL(item.url).hostname;
    return hostname==='wikipedia.org'||hostname.endsWith('.wikipedia.org');
  });
  const coverage=!results.length?'no-results':encyclopediaOnly?'wikipedia-only':'public-web-results';
  return{
    query,provider:selected,coverage,discardedInvalidURLs:received-items.length,
    scope:selected==='wikipedia'?'wikipedia-articles':'general-web',
    count:Math.min(items.length,count),
    results,
    ...(selected==='searxng'?{sources,unavailable}:{}),
    note:selected==='wikipedia'
      ?'Wikipedia article search only. This does not search the entire web. Set SearXNG or Brave to enable general-web results.'
      :coverage==='no-results'?'No usable results for this query from this provider; not proof that the information or other sources do not exist. Try another query/provider or read a known URL.':coverage==='wikipedia-only'?'This response contains only Wikipedia pages; the provider can search general websites. Try different keywords or available engines for broader sources.':'Results are leads, not independently verified facts. Check relevance; if these hits do not answer the question, try a materially different query (keywords, language, domain) or read a known source. Read original pages before citing them.'
  };
}
