import {unzipSync} from 'fflate';

export interface FreeTemplate {markdown:string;reference:boolean;pdf?:string}
export interface Sample {name:string;text:string;pdf?:string}

function decode(bytes:Uint8Array) {
  const charset=bytes[0]===255 && bytes[1]===254?'utf-16le':bytes[0]===254 && bytes[1]===255?'utf-16be':'utf-8';
  const text=new TextDecoder(charset,{fatal:true}).decode(bytes);
  if (text.includes('\0')) throw Error('请将文件另存为 UTF-8 文本');
  return text;
}

export function wordText(bytes:Uint8Array) {
  const target='word/document.xml';
  const files=unzipSync(bytes,{filter:entry=>entry.name===target && entry.originalSize<=12*1024*1024});
  if (!files[target]) throw Error('Word 正文缺失或过大，请另存为 DOCX');
  const xml=decode(files[target]);
  if (/<!DOCTYPE/i.test(xml)) throw Error('不支持该文档结构');
  const document=new DOMParser().parseFromString(xml,'application/xml');
  const body=document.getElementsByTagNameNS('*','body')[0];
  if (!body) throw Error('无法读取 Word 正文');
  const lines:string[]=[];
  const descendants=(node:Element,name:string)=>Array.from(node.getElementsByTagNameNS('*',name));
  const content=(node:Element)=>descendants(node,'t').map(run=>run.textContent).join('').trim();
  for (const node of Array.from(body.children)) {
    if (node.localName==='p') {
      const style=descendants(node,'pStyle')[0]?.getAttribute('w:val')??'';
      const heading=style.match(/^(?:heading|标题)\s*([1-6])$/i);
      const prefix=heading?'#'.repeat(Number(heading[1]))+' ':descendants(node,'numPr').length?'1. ':'';
      lines.push(prefix+content(node));
    } else if (node.localName==='tbl') {
      const rows=descendants(node,'tr').map(row=>descendants(row,'tc').map(cell=>content(cell).replaceAll('|','\\|')));
      if (rows.length) rows.splice(1,0,rows[0].map(()=>'---'));
      lines.push(...rows.map(row=>`| ${row.join(' | ')} |`));
    }
  }
  return lines.join('\n');
}

async function pdfText(bytes:Uint8Array) {
  const pdf=await import('pdfjs-dist');
  pdf.GlobalWorkerOptions.workerSrc='/_next/static/pdf.worker.min.js';
  const task=pdf.getDocument({data:bytes.slice(),isEvalSupported:false,useSystemFonts:true});
  try {
    const document=await task.promise;
    if (document.numPages>60) throw Error('请选取不超过 60 页的样例');
    const pages:string[]=[];
    for (let index=1;index<=document.numPages;index++) {
      const page=await document.getPage(index);
      const text=await page.getTextContent();
      pages.push(text.items.map(item=>'str' in item?item.str+(item.hasEOL?'\n':''):'').join(''));
      page.cleanup();
    }
    return pages.join('\n\n');
  } finally {await task.destroy();}
}

export async function readSample(file:File,purpose:'template'|'minutes'='template'):Promise<Sample> {
  if (file.size>6*1024*1024) throw Error('单个文件最多 6 MiB');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const extension=file.name.split('.').pop()?.toLowerCase();
  let text:string;
  let pdf:string|undefined;
  if (extension==='pdf') {
    text=await pdfText(bytes);
    if (purpose==='template') {
      const parts:string[]=[];
      for (let offset=0;offset<bytes.length;offset+=8192) parts.push(String.fromCharCode(...bytes.subarray(offset,offset+8192)));
      pdf=btoa(parts.join(''));
    }
  } else if (extension==='docx') text=wordText(bytes);
  else if (['txt','md','markdown'].includes(extension??'')) text=decode(bytes);
  else throw Error('支持 DOCX、PDF、Markdown 和 TXT');
  if (!text.trim() && !pdf) throw Error('没有可读正文，请检查文件');
  if (purpose==='minutes' && text.length>100000) throw Error('单份纪要超过 10 万字，请分开导入');
  if (purpose==='template' && text.length>32000) throw Error('单份正文超过 32000 字，请截取代表性章节');
  return {name:file.name,text:text.trim(),pdf};
}

export function extractionRequest(samples:Sample[],requirements:string,options?:{mode:string;target:string;task:string;draft?:string;issues?:string[]}) {
  if (samples.some(item=>!item.text.trim())) throw Error('扫描件没有提取到文字，请使用原件参考或先转为可搜索文本');
  const message=JSON.stringify({examples:samples.map(item=>item.text),requirements,...options});
  if (message.length>64000) throw Error('多份样例合计过长，请精简到 64000 字以内');
  return message;
}

export function possibleCarryover(markdown:string,source:string) {
  const values=source.match(/[\w.+-]+@[\w.-]+\.[a-z]+|1[3-9]\d{9}|\d{4}[-年/.]\d{1,2}[-月/.]\d{1,2}日?|\d+(?:\.\d+)?(?:万元|亿元|元|美元)|(?:主持人|负责人|姓名|参会人)[：:]\s*[\u4e00-\u9fa5]{2,4}/gi)??[];
  return [...new Set(values.map(value=>value.split(/[：:]/).at(-1)!.trim()).filter(value=>markdown.includes(value)))];
}
