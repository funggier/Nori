const KiB=1024,MiB=KiB*KiB;
const maxXmlBytes=8*MiB, maxXmlTotal=32*MiB, maxText=140_000;
const numeric=new Intl.Collator('en',{numeric:true});
const compare=(a,b)=>numeric.compare(a,b);
const guard=(message,status=422)=>Object.assign(new Error(message),{status});

function parser(SaxesParser,xml,handlers){
  const xmlParser=new SaxesParser({xmlns:false});
  for(const [event,fn] of Object.entries(handlers))xmlParser.on(event,fn);
  xmlParser.on('doctype',()=>{throw guard('Document XML must not contain a DTD');});
  xmlParser.write(xml).close();
}

function readXmlParts(yauzl,file,wanted){
  return new Promise((resolve,reject)=>{
    yauzl.open(file,{lazyEntries:true,autoClose:false,validateEntrySizes:true},(openError,archive)=>{
      if(openError)return reject(openError);
      const parts=new Map();
      let total=0;
      const finish=(error)=>{
        archive.close();
        if(error)reject(error);
        else resolve(parts);
      };
      if(archive.entryCount>20_000)return finish(guard('Document contains too many archive entries',413));
      archive.once('error',finish);
      archive.once('end',()=>finish());
      archive.on('entry',entry=>{
        if(!wanted(entry.fileName)){archive.readEntry();return;}
        if(parts.has(entry.fileName))return finish(guard('Document contains duplicate XML archive entries'));
        total+=entry.uncompressedSize;
        if(entry.uncompressedSize>maxXmlBytes||total>maxXmlTotal||parts.size>=512)
          return finish(guard('Document XML exceeds the extraction limit',413));
        archive.openReadStream(entry,async (error,stream)=>{
          if(error)return finish(error);
          try {
            let size=0;
            const data=[];
            for await(const chunk of stream){
              size+=chunk.length;
              if(size>entry.uncompressedSize)throw guard('Document XML exceeds its declared size');
              data.push(chunk);
            }
            parts.set(entry.fileName,Buffer.concat(data,size).toString('utf8'));
            archive.readEntry();
          }catch(readError){finish(readError);}
        });
      });
      archive.readEntry();
    });
  });
}

function accumulator(limit=maxText){
  let size=0,truncated=false;
  const pieces=[];
  return {
    add(value){
      if(!value)return;
      const remaining=limit-size;
      if(value.length>remaining)truncated=true;
      if(remaining){
        const piece=value.slice(0,remaining);
        size+=piece.length;
        pieces.push(piece);
      }
    },
    get value(){return pieces.join('');},
    get truncated(){return truncated;}
  };
}

function wordOrSlides(Saxes,parts,type,out){
  const slide=type==='pptx';
  const main=slide?[...parts.keys()].sort(compare):['word/document.xml'];
  if(!main.length||(!slide&&!parts.has(main[0])))throw guard('Document is missing its main XML content');
  const names=slide?main:[...main,...[...parts.keys()].filter(name=>name!==main[0]).sort(compare)];
  const prefix=slide?'a:':'w:';
  for(const name of names){
    if(slide||name!==main[0])
      out.add('\n'+(slide?'Slide '+name.match(/(\d+)\.xml$/)?.[1]:name.replace(/^word\/|\.xml$/g,''))+'\n');
    let inText=false;
    parser(Saxes,parts.get(name),{
      opentag(tag){
        if(tag.name===prefix+'t')inText=true;
        if(tag.name===prefix+'br')out.add('\n');
        if(tag.name===prefix+'tab')out.add('\t');
      },
      text(value){if(inText)out.add(value);},
      cdata(value){if(inText)out.add(value);},
      closetag(tag){
        if(tag.name===prefix+'t')inText=false;
        if(tag.name===prefix+'p'||tag.name===prefix+'tr')out.add('\n');
        if(!slide&&tag.name==='w:tc')out.add('\t');
      },
    });
    if(out.truncated)break;
  }
}

function sharedStrings(Saxes,xml){
  if(!xml)return [];
  const strings=[];
  let item=null,inText=false;
  const onText=value=>{if(inText&&item)item.add(value);};
  parser(Saxes,xml,{
    opentag(tag){
      if(tag.name==='si')item=accumulator(20_000);
      if(tag.name==='t')inText=true;
    },
    text:onText,cdata:onText,
    closetag(tag){
      if(tag.name==='t')inText=false;
      if(tag.name==='si'&&item){
        if(strings.length>=100_000)throw guard('Spreadsheet has too many shared strings',413);
        strings.push(item.value);
        item=null;
      }
    }
  });
  return strings;
}

function worksheetNames(Saxes,parts){
  const relations=new Map(),names=new Map();
  const book=parts.get('xl/workbook.xml'), rels=parts.get('xl/_rels/workbook.xml.rels');
  if(!book||!rels)return names;
  parser(Saxes,rels,{opentag(tag){
    if(tag.name!=='Relationship')return;
    const {Id,Target,TargetMode}=tag.attributes;
    if(typeof Target==='string'&&TargetMode!=='External'&&/^(?:\/?xl\/)?worksheets\/sheet\d+\.xml$/.test(Target))
      relations.set(Id,Target.startsWith('/')?Target.slice(1):Target.startsWith('xl/')?Target:'xl/'+Target);
  }});
  parser(Saxes,book,{opentag(tag){
    if(tag.name!=='sheet')return;
    const target=relations.get(tag.attributes['r:id']);
    if(target&&tag.attributes.name)names.set(target,tag.attributes.name);
  }});
  return names;
}

function spreadsheet(Saxes,parts,out){
  const names=worksheetNames(Saxes,parts);
  const strings=sharedStrings(Saxes,parts.get('xl/sharedStrings.xml'));
  const sheets=[...parts.keys()].filter(name=>name.startsWith('xl/worksheets/')).sort(compare);
  if(!sheets.length)throw guard('Spreadsheet is missing its worksheet XML');
  for(const name of sheets){
    out.add('\n'+(names.get(name)||'Sheet '+name.match(/(\d+)\.xml$/)?.[1])+'\n');
    let kind=null,cell=null,inValue=false;
    const onText=value=>{if(inValue&&cell)cell.add(value);};
    parser(Saxes,parts.get(name),{
      opentag(tag){
        if(tag.name==='c'){cell=accumulator(20_000);kind=tag.attributes.t;}
        if(tag.name==='v'||tag.name==='t')inValue=true;
      },
      text:onText,cdata:onText,
      closetag(tag){
        if(tag.name==='v'||tag.name==='t')inValue=false;
        if(tag.name==='c'&&cell){
          const value=cell.value;
          out.add((kind==='s'?(strings[Number.parseInt(value,10)]??''):value)+'\t');
          cell=null;
        }
        if(tag.name==='row')out.add('\n');
      }
    });
    if(out.truncated)break;
  }
}

function openDocument(Saxes,xml,type,out){
  if(!xml)throw guard('Document is missing content.xml');
  let paragraph=0;
  const onText=value=>{if(paragraph)out.add(value);};
  parser(Saxes,xml,{
    opentag(tag){
      if(tag.name==='text:p'||tag.name==='text:h')paragraph++;
      if(!paragraph&&type==='ods'&&tag.name==='table:table')out.add('\n'+(tag.attributes['table:name']??'Sheet')+'\n');
      if(!paragraph&&type==='odp'&&tag.name==='draw:page')out.add('\n'+(tag.attributes['draw:name']??'Slide')+'\n');
      if(paragraph&&tag.name==='text:s')out.add(' '.repeat(Math.max(1,Math.min(1000,Number.parseInt(tag.attributes['text:c'],10)||1))));
      if(paragraph&&tag.name==='text:tab')out.add('\t');
      if(paragraph&&tag.name==='text:line-break')out.add('\n');
    },
    text:onText,cdata:onText,
    closetag(tag){
      if(tag.name==='text:p'||tag.name==='text:h'){
        paragraph--;
        if(type!=='ods')out.add('\n');
      }
      if(tag.name==='table:table-cell')out.add('\t');
      if(tag.name==='table:table-row')out.add('\n');
    }
  });
}

export async function officeText(require,file,type){
  const yauzl=require('yauzl'),{SaxesParser}=require('saxes');
  const selected={
    docx:/^word\/(?:document|(?:header|footer)\d+|footnotes|endnotes)\.xml$/,
    xlsx:/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/,
    pptx:/^ppt\/slides\/slide\d+\.xml$/,
  }[type]??/^content\.xml$/;
  const parts=await readXmlParts(yauzl,file,name=>selected.test(name));
  const out=accumulator();
  if(type==='docx'||type==='pptx')wordOrSlides(SaxesParser,parts,type,out);
  else if(type==='xlsx')spreadsheet(SaxesParser,parts,out);
  else openDocument(SaxesParser,parts.get('content.xml'),type,out);
  return {text:out.value.trim(),type,truncated:out.truncated};
}
