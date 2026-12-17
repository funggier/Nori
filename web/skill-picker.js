export function createSkillPicker({input,popup,list,status,scope,load}){
  let current=null;
  let choices=[];
  let active=0;

  function close(){
    current=null;
    choices=[];
    list.replaceChildren();
    popup.hidden=true;
    input.removeAttribute('aria-activedescendant');
  }

  function token(){
    if(input.selectionStart!==input.selectionEnd)return null;
    const caret=input.selectionStart;
    const match=/(?:^|[\s([{])@([a-z0-9_-]*)$/i.exec(input.value.slice(0,caret));
    if(!match)return null;
    const query=match[1];
    const end=caret+(input.value.slice(caret).match(/^[a-z0-9_-]*/i)?.[0].length??0);
    return {query:query.toLowerCase(),start:caret-query.length-1,end};
  }

  function select(index){
    const choice=choices[index];
    const range=token();
    if(!choice||!range||current?.scope!==scope())return;
    const end=range.end+(input.value[range.end]===' '?1:0);
    const alias=(choice.aliases??[]).find(name=>name.toLowerCase()===range.query);
    input.setRangeText('@'+(alias??choice.id)+' ',range.start,end,'end');
    close();
    input.focus();
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }

  function highlight(index){
    active=index;
    for(const [i,option] of [...list.children].entries())option.setAttribute('aria-selected',String(i===active));
    const option=list.children[active];
    if(!option)return;
    input.setAttribute('aria-activedescendant',option.id);
    option.scrollIntoView({block:'nearest'});
  }

  function render(request){
    const range=token();
    if(!range||current!==request||request.scope!==scope())return;
    input.removeAttribute('aria-activedescendant');
    const exact=request.plugins?.filter(plugin=>plugin.id.toLowerCase()===range.query)??[];
    const aliases=request.plugins?.filter(plugin=>(plugin.aliases??[]).some(alias=>alias.toLowerCase()===range.query))??[];
    choices=exact.length?exact:aliases.length?aliases:request.plugins?.filter(plugin=>
      (plugin.id+' '+plugin.name+' '+plugin.description+' '+(plugin.aliases??[]).join(' ')).toLowerCase().includes(range.query)
    )??[];
    list.replaceChildren(...choices.map((plugin,index)=>{
      const option=document.createElement('div');
      option.id='skillOption-'+plugin.id;
      option.className='skillOption';
      option.setAttribute('role','option');
      const name=document.createElement('strong');
      name.textContent=plugin.name+(plugin.aliases?.length?' ('+plugin.aliases.join(', ')+')':'');
      option.append(name);
      if(plugin.description){
        const description=document.createElement('span');
        description.textContent=plugin.description;
        option.append(description);
      }
      option.addEventListener('mousedown',event=>event.preventDefault());
      option.addEventListener('click',()=>select(index));
      return option;
    }));
    status.textContent=request.error?'โหลดรายชื่อสกิลไม่สำเร็จ':
      !request.plugins?'กำลังโหลดสกิล…':
      !choices.length?'ไม่พบสกิลที่ตรงกัน':'';
    status.hidden=!status.textContent;
    list.hidden=!choices.length;
    if(choices.length)highlight(0);
  }

  function update(){
    const groupId=scope();
    if(input.disabled||groupId===null||!token()){close();return;}
    if(current?.scope===groupId){render(current);return;}
    close();
    const request={scope:groupId};
    current=request;
    popup.hidden=false;
    render(request);
    load(groupId).then(plugins=>{request.plugins=plugins;render(request);})
      .catch(()=>{request.error=true;render(request);});
  }

  input.addEventListener('input',event=>{if(!event.isComposing)update();});
  input.addEventListener('click',update);
  input.addEventListener('keyup',event=>{
    if(!event.isComposing&&['ArrowLeft','ArrowRight','Home','End'].includes(event.key))update();
  });
  input.addEventListener('compositionend',update);
  input.addEventListener('blur',close);

  return {
    syncScope(){
      if(current&&current.scope!==scope())close();
    },
    handleKey(event){
      if(!current||event.isComposing)return false;
      if(event.key==='Escape'){event.preventDefault();close();return true;}
      if(event.key==='Enter'&&!event.shiftKey&&!current.plugins&&!current.error){
        event.preventDefault();
        return true;
      }
      if((event.key==='Enter'&&!event.shiftKey)||(event.key==='Tab'&&!event.shiftKey)){
        if(!choices.length)return false;
        event.preventDefault();
        select(active);
        return true;
      }
      if(choices.length&&(event.key==='ArrowDown'||event.key==='ArrowUp')){
        event.preventDefault();
        highlight((active+(event.key==='ArrowDown'?1:-1)+choices.length)%choices.length);
        return true;
      }
      return false;
    }
  };
}
