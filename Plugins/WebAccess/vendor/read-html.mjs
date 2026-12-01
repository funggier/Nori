import {JSDOM} from 'jsdom';
import {Readability} from '@mozilla/readability';

export function extractArticle(html,url,{maxCharacters=15500}={}){
  const dom=new JSDOM(String(html).slice(0,3_000_000),{url,
    runScripts:'outside-only',includeNodeLocations:false});
  try{
    const doc=dom.window.document;
    for(const node of doc.querySelectorAll('script,style,iframe,object,embed,form,nav,footer,aside'))node.remove();
    const title=String(doc.title||'').trim().slice(0,350);
    const links=[...doc.querySelectorAll('a[href]')].slice(0,200).flatMap(a=>{
      try{
        const href=new URL(a.getAttribute('href'),url);
        if(!['http:','https:'].includes(href.protocol))return[];
        return[{text:(a.textContent||'').trim().slice(0,120),url:href.href}];
      }catch{return[]}
    }).filter(x=>x.text).slice(0,35);
    const parsed=new Readability(doc.cloneNode(true),{charThreshold:50}).parse();
    let content=parsed?.textContent?.replace(/\s*\n\s*/g,'\n').trim()||
      doc.body?.textContent?.replace(/\s+/g,' ').trim()||'';
    const truncated=content.length>maxCharacters;
    content=content.slice(0,maxCharacters);
    return{title:parsed?.title||title,byline:parsed?.byline||null,
      excerpt:parsed?.excerpt?.slice(0,500)||null,content,truncated,
      links};
  }finally{dom.window.close()}
}
