import {unzipSync} from 'fflate';
import type {PartialBlock} from '@blocknote/core';

export type NoteImage={name:string;data:string};
export type WordNote={blocks:PartialBlock[];images:NoteImage[];skipped:number};
type Run={type:'text';text:string;styles:{bold?:boolean;italic?:boolean;underline?:boolean;strike?:boolean}};
const children=(node:Element|undefined,tag:string)=>node?Array.from(node.children).filter(child=>child.localName===tag):[];
const child=(node:Element|undefined,tag:string)=>children(node,tag)[0];
const inside=(node:Element,tag:string)=>Array.from(node.getElementsByTagNameNS('*',tag));
function attribute(node:Element|undefined,key='val') {
  return node?Array.from(node.attributes).find(attr=>attr.localName===key)?.value??'':'';
}
function xml(bytes:Uint8Array) {
  const value=new TextDecoder(bytes[0]===255?'utf-16le':bytes[0]===254?'utf-16be':'utf-8',{fatal:true}).decode(bytes);
  if(/<!DOCTYPE/i.test(value))throw Error('不支持该文档结构');
  const document=new DOMParser().parseFromString(value,'application/xml');
  if(document.getElementsByTagName('parsererror').length)throw Error('Word 结构不完整，请另存为 DOCX');
  return document.documentElement;
}
function imageFormat(bytes:Uint8Array) {
  const header=String.fromCharCode(...bytes.subarray(0,12));
  if(header.startsWith('\x89PNG\r\n\x1a\n'))return 'png';
  if(header.startsWith('\xff\xd8\xff'))return 'jpeg';
  if(/^GIF8[79]a/.test(header))return 'gif';
  if(/^RIFF[\s\S]{4}WEBP/.test(header))return 'webp';
  return '';
}
function encode(bytes:Uint8Array) {
  const parts:string[]=[];
  for(let offset=0;offset<bytes.length;offset+=8192)parts.push(String.fromCharCode(...bytes.subarray(offset,offset+8192)));
  return btoa(parts.join(''));
}
export async function noteMarkdown(blocks:PartialBlock[]) {
  const {BlockNoteEditor}=await import('@blocknote/core');
  const editor=BlockNoteEditor.create({_headless:true});
  const markdown=(await editor.blocksToMarkdownLossy(blocks)).trim();
  if(!markdown)throw Error('没有可显示的纪要正文。');
  if(markdown.length>100000)throw Error('单份纪要超过 10 万字，请分开导入');
  return markdown;
}
export function wordNote(bytes:Uint8Array):WordNote {
  let expanded=0;
  const files=unzipSync(bytes,{filter:entry=>{
    if(!/^word\/(?:(?:document|styles|numbering)\.xml|_rels\/document\.xml\.rels|media\/[^/]+)$/.test(entry.name))return false;
    expanded+=entry.originalSize;
    if(expanded>24*1024*1024||entry.originalSize>12*1024*1024)throw Error('Word 解压后过大，请拆分文件');
    return true;
  }});
  if(!files['word/document.xml'])throw Error('Word 正文缺失，请另存为 DOCX');
  const body=child(xml(files['word/document.xml']),'body');
  if(!body)throw Error('无法读取 Word 正文');
  const optional=(path:string)=>files[path]?xml(files[path]):undefined;
  const styles=new Map(children(optional('word/styles.xml'),'style').map(node=>[attribute(node,'styleId'),node]));
  const numbering=optional('word/numbering.xml');
  const lists=new Map(children(numbering,'num').map(node=>[attribute(node,'numId'),attribute(child(node,'abstractNumId'))]));
  const definitions=new Map(children(numbering,'abstractNum').map(node=>[attribute(node,'abstractNumId'),node]));
  const links=new Map<string,string>();
  for(const relation of children(optional('word/_rels/document.xml.rels'),'Relationship')){
    if(attribute(relation,'TargetMode')==='External'||!attribute(relation,'Type').endsWith('/image'))continue;
    const target=attribute(relation,'Target').replace(/^\/word\//,'').replace(/^\.\//,'');
    if(/^media\/[^/\\]+$/.test(target))links.set(attribute(relation,'Id'),'word/'+target);
  }
  const blocks:PartialBlock[]=[];
  const images:NoteImage[]=[];
  const names=new Map<string,string>();
  let skipped=0,total=0;
  function imageBlock(node:Element,alignment:'center'|'right'|'justify'|'left'):PartialBlock|undefined {
    const blip=inside(node,'blip')[0];
    const path=links.get(attribute(blip,'embed')||attribute(inside(node,'imagedata')[0],'id'));
    const content=path&&files[path];
    const format=content&&imageFormat(content);
    if(!path||!content||!format){skipped++;return;}
    let name=names.get(path);
    if(!name){
      total+=content.length;
      if(total>8*1024*1024||images.length>=100)throw Error('图片超过 100 张或 8 MiB，请拆分纪要。');
      name='image-'+(images.length+1)+'.'+format;
      names.set(path,name);images.push({name,data:encode(content)});
    }
    const width=Math.round(Number(attribute(inside(node,'extent')[0],'cx'))/9525);
    return {type:'image',props:{name,url:'attachments/'+name,textAlignment:alignment,showPreview:true,previewWidth:width>0?Math.min(width,1200):undefined}};
  }
  function paragraph(node:Element) {
    const props=child(node,'pPr');
    const style=attribute(child(props,'pStyle'));
    const chain:Element[]=[];
    let current=styles.get(style);
    while(current&&!chain.includes(current)&&chain.length<12){chain.push(current);current=styles.get(attribute(child(current,'basedOn')));}
    const settings=[props,...chain.map(item=>child(item,'pPr'))];
    const setting=(key:string)=>settings.map(item=>child(item,key)).find(Boolean);
    const align=attribute(setting('jc'));
    const alignment=align==='center'?'center':align==='right'||align==='end'?'right':align==='both'||align==='distribute'?'justify':'left';
    const outline=attribute(setting('outlineLvl'));
    const label=attribute(child(chain[0],'name'))||style;
    const level=label.match(/^(?:heading|标题)\s*([1-6])$/i)?.[1];
    const heading=level?Number(level):/^(?:title|标题|主标题)$/i.test(label)?1:/^[0-5]$/.test(outline)?Number(outline)+1:0;
    const num=setting('numPr');
    const listId=attribute(child(num,'numId'));
    const bullet=children(definitions.get(lists.get(listId)??''),'lvl').find(item=>attribute(item,'ilvl')===(attribute(child(num,'ilvl'))||'0'));
    const pieces:PartialBlock[]=[];
    let runs:Run[]=[];
    let big=false;
    const flush=()=>{
      if(!runs.length)return;
      const text=runs.map(item=>item.text).join('');
      const depth=heading||(!blocks.length&&alignment==='center'&&text.length<=100&&(big||/纪要$/.test(text.trim()))?1:0);
      const props={textAlignment:alignment} as const;
      if(depth)pieces.push({type:'heading',props:{...props,level:depth as 1|2|3|4|5|6},content:runs});
      else if(listId&&listId!=='0')pieces.push({type:attribute(child(bullet,'numFmt'))==='bullet'?'bulletListItem':'numberedListItem',props,content:runs});
      else pieces.push({type:'paragraph',props,content:runs});
      runs=[];
    };
    const inherited=chain.map(item=>child(item,'rPr'));
    for(const run of inside(node,'r')){
      if(run.closest('del')||run.parentElement?.namespaceURI!==node.namespaceURI)continue;
      const runProps=child(run,'rPr');
      const runStyle=styles.get(attribute(child(runProps,'rStyle')));
      const formatting=[runProps,child(runStyle,'rPr'),...inherited];
      const prop=(key:string)=>formatting.map(item=>child(item,key)).find(Boolean);
      const enabled=(key:string)=>!!prop(key)&&!['false','0','none','off'].includes(attribute(prop(key)));
      if(Number(attribute(prop('sz')))>=32)big=true;
      const marks:Run['styles']={};
      if(enabled('b')||enabled('bCs'))marks.bold=true;
      if(enabled('i'))marks.italic=true;
      if(enabled('u'))marks.underline=true;
      if(enabled('strike'))marks.strike=true;
      for(const part of Array.from(run.children)){
        const tag=part.localName;
        if(tag==='drawing'||tag==='pict'||tag==='AlternateContent'){
          const image=imageBlock(part,alignment);
          if(image){flush();pieces.push(image);}
          continue;
        }
        const text=tag==='t'?part.textContent:tag==='br'||tag==='cr'?'\n':tag==='tab'?'\t':'';
        if(text)runs.push({type:'text',text,styles:marks});
      }
    }
    flush();
    if(!pieces.length)pieces.push({type:'paragraph',content:[]});
    return pieces;
  }
  function visit(container:Element){
    for(const node of Array.from(container.children)){
      if(node.localName==='p')blocks.push(...paragraph(node));
      else if(node.localName==='sdt'||node.localName==='sdtContent'||node.localName==='customXml')visit(node);
      else if(node.localName==='tbl'){
        const pictures:PartialBlock[]=[];
        const rows=children(node,'tr').map(row=>({cells:children(row,'tc').map(cell=>{
          const contents:Run[]=[];
          for(const para of children(cell,'p')){
            if(contents.length)contents.push({type:'text',text:'\n',styles:{}});
            for(const block of paragraph(para)){
              if(block.type==='image')pictures.push(block);
              else if(Array.isArray(block.content))contents.push(...block.content as Run[]);
            }
          }
          return contents;
        })})).filter(row=>row.cells.length);
        const width=rows.reduce((largest,row)=>Math.max(largest,row.cells.length),0);
        if(width>100||rows.length*width>10000)throw Error('表格过大，请拆分纪要。');
        for(const row of rows)while(row.cells.length<width)row.cells.push([]);
        if(rows.length)blocks.push({type:'table',content:{type:'tableContent',rows,headerRows:1}});
        blocks.push(...pictures);
      }
      if(blocks.length>10000)throw Error('纪要段落过多，请拆分导入。');
    }
  }
  visit(body);
  return {blocks,images,skipped};
}
