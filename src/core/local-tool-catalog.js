const instruction='This is the complete live LocalComputer catalog. Use exact tool names. Call nori_find_tools with an exact name for the full input schema and options. Metadata does not grant execution.';

export function localToolOverview(tools,budget,{detailedNames=null}={}){
  const groups=new Map();
  const selected=detailedNames===null?null:new Set(detailedNames);
  for(const tool of tools){
    const family=tool.metadata?.family||'other';
    if(!groups.has(family))groups.set(family,[]);
    const description=selected&&!selected.has(tool.name)?'':String(tool.description||'').replace(/\s+/g,' ').trim();
    groups.get(family).push({name:tool.name,description});
  }
  const render=width=>({total:tools.length,instruction,groups:Object.fromEntries(
    [...groups].sort(([a],[b])=>a.localeCompare(b)).map(([family,items])=>[family,items
      .sort((a,b)=>a.name.localeCompare(b.name))
      .map(({name,description})=>width&&description?`${name} — ${description.length>width?description.slice(0,width-1)+'…':description}`:name)])
  )});
  for(const width of [110,85,65,45,25,0]){
    const overview=render(width);
    if(JSON.stringify(overview).length<=budget)return overview;
  }
  return {total:tools.length,instruction:'Catalog exceeds the inline budget. Search by purpose or exact name with nori_find_tools.'};
}
