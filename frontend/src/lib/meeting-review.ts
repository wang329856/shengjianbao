import type { TranscriptSegmentData } from '@/types';
import { glossary, type Correction } from './glossary';

export interface ReviewRow {
  key: string;
  original: string;
  risk: 'low' | 'medium' | 'high';
  reason: string;
  before?: string;
  after?: string;
  ignored?: boolean;
}
export interface ReviewBook {
  rows: ReviewRow[];
  notes: { key: string; time: number; text: string; sources: string[]; outdated?: boolean }[];
  words: string;
  excluded?: string[];
  learned?: string[];
  candidates?: Correction[];
  submitted?: string[];
}
export const blankReview = (): ReviewBook => ({ rows: [], notes: [], words: '' });

export function segmentKey(segment: TranscriptSegmentData) {
  return segment.sourceId || segment.id;
}

export function matchTopic(topics: Array<{id:string; name:string; words:string}>, text:string) {
  const content = text.normalize('NFKC').toLowerCase();
  const matches = topics.map(topic => {
    const terms = glossary('',`${topic.name}\n${topic.words}`.normalize('NFKC').toLowerCase(),'').words;
    const hits = terms.filter(word => word.length >= 2 && content.includes(word));
    const unique = hits.filter(word => !hits.some(other => other !== word && other.includes(word)));
    return { id:topic.id, score:unique.length };
  }).sort((left,right)=>right.score-left.score);
  if (!matches.length || matches[0].score < 2 || matches[0].score <= (matches[1]?.score ?? 0)) return '';
  return matches[0].id;
}

export function vocabularyFor(session:string, topic:string, global:string) {
  return glossary(session,topic,global).words;
}

export function reviewBatch(segments:TranscriptSegmentData[], book:ReviewBook) {
  const rows = new Map(book.rows.map(row=>[row.key,row.original]));
  const pending:TranscriptSegmentData[]=[];
  let length=0;
  for (const segment of segments) {
    if (segment.partial || rows.get(segmentKey(segment))===segment.text || !segment.text.trim()) continue;
    if (pending.length && length + segment.text.length > 2600) break;
    pending.push(segment);
    length+=segment.text.length;
    if (pending.length>=12) break;
  }
  return pending;
}

export function reviewDelay(batch:TranscriptSegmentData[],paused:boolean) {
  const length=batch.reduce((total,segment)=>total+segment.text.length,0);
  if (!length) return Infinity;
  if (paused || length>=600 || batch.length>=8) return 8000;
  return length<80 ? 35000 : 20000;
}

export function reviewPrompt(batch:TranscriptSegmentData[], words:string[], previous:string, aliases:Correction[]=[]) {
  if (batch.some(segment=>segment.text.length>6000)) throw Error('段落过长，请先分段后再校对');
  const input = batch.map((segment,index)=>({index,speaker:segment.speaker,text:segment.text}));
  return `仅根据本批新增发言写简短中文纪要，提取讨论、决定、待办及明确的负责人，不重复上批，不补造事实。前情仅用于消歧。结合词库、前后文、同音字和语义检查每段人名和术语误听，不做润色。仅在有证据时提出一处短语级替换，before 必须在原文唯一出现。没有疑点的段落用 low，疑似错误用 medium，明显错误用 high。逐段返回，必须包含所有 index。只输出以下 JSON 结构，不要 Markdown：
{"note":"本批要点","rows":[{"index":0,"risk":"low","reason":"未发现明显疑点","before":"","after":""}]}
aliases 是已确认的历史误听及正确写法，仅在上下文相符时参考，不要机械替换。会议数据：${JSON.stringify({words,aliases,previous:previous.slice(-500),input})}`;
}

export function parseReview(reply:string, batch:TranscriptSegmentData[]):ReviewBook {
  const clean=reply.replace(/<think>[\s\S]*?<\/think>/gi,'').trim().replace(/^```(?:json)?\s*|\s*```$/gi,'');
  const invalid=()=>new Error('模型未按要求返回完整校对结果，原文未变，请重试或更换纪要模型');
  let data;
  try { data=JSON.parse(clean); } catch {throw invalid();}
  if (!batch.length || !Array.isArray(data?.rows) || data.rows.length!==batch.length || typeof data.note!=='string' || data.note.length>1800) throw invalid();
  const rows:ReviewRow[]=batch.map((segment,index)=>{
    const value=data.rows.find((item:{index?:number})=>item?.index===index);
    if (!value || !['low','medium','high'].includes(value.risk) || typeof value.reason!=='string' || !value.reason.trim()) throw invalid();
    const row:ReviewRow={key:segmentKey(segment),original:segment.text,risk:value.risk,reason:value.reason.trim().slice(0,220)};
    const {before,after}=value;
    if (row.risk!=='low' && typeof before==='string' && typeof after==='string' && before.trim() && after.trim() && before!==after &&
      before.length<=60 && after.length<=60 && !/[\r\n]/.test(after) && segment.text.includes(before) && segment.text.indexOf(before)===segment.text.lastIndexOf(before)) {
      row.before=before; row.after=after;
    }
    return row;
  });
  return {rows,words:'',notes:data.note.trim()?[{key:rows[0].key,time:batch[0].timestamp,text:data.note.trim(),sources:rows.map(row=>row.key)}]:[]};
}

export function checkedNotes(book:ReviewBook, segments:TranscriptSegmentData[]) {
  const current=new Map(segments.filter(segment=>!segment.partial).map(segment=>[segmentKey(segment),segment.text]));
  const originals=new Map(book.rows.map(row=>[row.key,row.original]));
  return book.notes.map(note=>note.outdated || !note.sources?.every(key=>current.has(key) && current.get(key)===originals.get(key))
    ? {...note,outdated:true} : note);
}

export function mergeReview(book:ReviewBook, result:ReviewBook, segments:TranscriptSegmentData[]) {
  const current = new Map(segments.filter(segment=>!segment.partial).map(segment=>[segmentKey(segment),segment.text]));
  if (!result.rows.every(row=>current.get(row.key)===row.original)) return book;
  const keys=new Set(result.rows.map(row=>row.key));
  const retained=checkedNotes(book,segments).filter(note=>!keys.has(note.key));
  return {...book, rows:[...book.rows.filter(row=>!keys.has(row.key)),...result.rows],
    notes:[...retained, ...result.notes].sort((left,right)=>left.time-right.time)};
}

export function replacement(row:ReviewRow, current:string) {
  if (current!==row.original || !row.before || !row.after || row.ignored) throw Error('原句已变化，请重新校对');
  return current.replace(row.before,()=>row.after!);
}
