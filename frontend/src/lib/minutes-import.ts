import {readSample} from './template-files';

import {noteMarkdown,wordNote,type WordNote} from './word-note';

export type Note={title:string;markdown:string;date:string;topic:string;word?:WordNote};

export function dateOnly(value:Date) {
  return [value.getFullYear(),String(value.getMonth()+1).padStart(2,'0'),String(value.getDate()).padStart(2,'0')].join('-');
}

export function detectDate(text:string) {
  const match=text.match(/(?:^|\D)((?:19|20)\d{2})[年./_-]?(\d{1,2})[月./_-]?(\d{1,2})(?!\d)/);
  if(!match) return '';
  const [,year,month,day]=match;
  const date=[year,month.padStart(2,'0'),day.padStart(2,'0')].join('-');
  return dateOnly(new Date(date+'T12:00:00'))===date?date:'';
}

export async function readMinutes(file:File,topic:string):Promise<Note> {
  if(file.size>6*1024*1024)throw Error('单个文件最多 6 MiB');
  const word=/\.docx$/i.test(file.name)?wordNote(new Uint8Array(await file.arrayBuffer())):undefined;
  const text=word?await noteMarkdown(word.blocks):(await readSample(file,'minutes')).text;
  const title=file.name.replace(/\.[^.]+$/,'').trim().slice(0,160);
  return {title,markdown:text,topic,word,date:detectDate(title)||detectDate(text.slice(0,300))||dateOnly(new Date())};
}

export function notePayload(notes:Note[]) {
  if(!notes.length || notes.length>12) throw Error('一次可导入 1–12 份纪要');
  return notes.map(note=>{
    const title=note.title.trim(),markdown=note.markdown.trim();
    const date=new Date(note.date+'T12:00:00');
    if (!title || !markdown || !note.date || dateOnly(date)!==note.date) throw Error('请检查每份纪要的标题、日期和正文');
    if(title.length>160 || markdown.length>100000) throw Error('标题限 160 字，正文限 10 万字');
    return {title,markdown,date:date.toISOString(),topic:note.topic||null,...(note.word?{blocks:note.word.blocks,images:note.word.images}:{})};
  });
}
