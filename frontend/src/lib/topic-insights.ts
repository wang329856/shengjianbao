import {parseMeetingDate} from './meeting-time';
import {identity,localCandidates,type Memory,type Candidate,type Entry} from './topic-memory';
import {hasVisibleSummaryContent} from './summary-content';

export type SourceNote={id:string;title:string;created_at?:string};
export type Suggestion=Candidate & {source:string;title:string;similar?:Memory;nearby?:string;merge?:boolean};

export function day(value=new Date()) {
  return [value.getFullYear(),String(value.getMonth()+1).padStart(2,'0'),String(value.getDate()).padStart(2,'0')].join('-');
}
export function dateLabel(value?:string|null) {
  if(value?.length===10) return value;
  const parsed=parseMeetingDate(value);
  return parsed?day(parsed):'';
}
function plus(base:string,days:number) {
  const date=new Date(base+'T12:00:00');
  date.setDate(date.getDate()+days);
  return day(date);
}
export function deadline(due?:string|null,today=day()) {
  if(!due) return '';
  if(due<today) return '已逾期';
  if(due===today) return '今天到期';
  return due<=plus(today,3)?'即将到期':'未到期';
}
function extractDue(text:string,base:string) {
  const absolute=text.match(/(?<![\d.])(?:(\d{4})[年./-])?(\d{1,2})[月/-](\d{1,2})(?:日|号)?(?!\d)/);
  if(absolute && (base || absolute[1])) {
    const value=[absolute[1]||base.slice(0,4),absolute[2].padStart(2,'0'),absolute[3].padStart(2,'0')].join('-');
    return plus(value,0)===value?value:null;
  }
  if(!base) return null;
  const relative=text.match(/今天|明天|后天/);
  if(relative) return plus(base,['今天','明天','后天'].indexOf(relative[0]));
  const weekday=text.match(/(下|本|这)?(?:周|星期)([一二三四五六日天])/);
  if(!weekday) return null;
  const offset='一二三四五六日'.indexOf(weekday[2].replace('天','日'))-(new Date(base+'T12:00:00').getDay()+6)%7;
  return plus(base,offset+(weekday[1]==='下'||(!weekday[1] && offset<0)?7:0));
}
export function taskFields(body:string,date?:string,quote=body) {
  const owner=body.match(/由([\p{Script=Han}]{2,5})(?:负责|牵头|跟进)/u)?.[1]
    ?? body.match(/(?:负责人|责任人|牵头人)[：:]\s*([^，,、；;。\s|]{2,30})/)?.[1]
    ?? body.match(/(?:^|由|[，,：:\s])([\p{Script=Han}]{2,5}|[a-zA-Z]{2,20})(?:负责|牵头|跟进)/u)?.[1]?.replace(/^由/,'')
    ?? body.match(/\|\s*([\p{Script=Han}]{2,4})\s*\|\s*(?=\d|下?周|明天)/u)?.[1];
  const due=extractDue(quote.split(/截止(?:日期|时间)?[：:]?|最迟/).at(-1)!,dateLabel(date));
  return {owner:owner && !/^(请|安排|尚未|需要|未定|待定)/.test(owner)?owner:null,due};
}
export function summaryText(value:unknown):string {
  if(!hasVisibleSummaryContent(value))return '';
  function flatten(item:unknown):string {
    if(typeof item==='string')return item;
    if(Array.isArray(item))return item.map(flatten).join('\n');
    if(!item || typeof item!=='object')return '';
    const obj=item as Record<string,unknown>;
    if(typeof obj.markdown==='string')return obj.markdown;
    if(typeof obj.text==='string')return obj.text;
    return ['content','children','blocks','summary_json'].map(key=>flatten(obj[key])).filter(Boolean).join('\n');
  }
  return flatten(value)||Object.values(value).filter(item=>item && typeof item==='object').map(flatten).join('\n');
}
const normalize=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/会议决定|会议决议|一致同意|本次会议|[\s\p{P}]/gu,'');
function grams(text:string) {
  const pairs=new Set<string>();
  for(const word of text.normalize('NFKC').toLowerCase().match(/[\p{Script=Han}]+|[a-z0-9]+/gu)??[]){
    if(/^[a-z0-9]/.test(word)) {if(word.length>1)pairs.add(word);continue;}
    for(let index=1;index<word.length;index++)pairs.add(word.slice(index-1,index+1));
  }
  for(const stop of ['会议','负责','完成','截止','讨论','请在','决定','我们','需要','项目','工作','今天','安排','问题','进行','确认','时间'])pairs.delete(stop);
  return pairs;
}
export function similar(left:Entry,right:Entry) {
  if(left.kind!==right.kind || left.kind==='term')return false;
  const first=normalize(left.body),second=normalize(right.body);
  if(Math.min(first.length,second.length)<4)return false;
  if(first===second)return true;
  const words=grams(first),other=grams(second);
  const common=[...words].filter(word=>other.has(word)).length;
  return common>=3 && 2*common>=0.64*(words.size+other.size);
}
export function proposeItems(note:SourceNote,items:Candidate[],rows:Memory[],prior:Suggestion[]=[]):Suggestion[] {
  const suggestions:Suggestion[]=[];
  const existing=new Set([...rows,...prior].map(identity));
  for(const item of items){
    if(existing.has(identity(item)))continue;
    const fields=item.kind==='task'?taskFields(item.body,note.created_at,item.quote):{};
    const matched=rows.find(row=>!row.archived && similar(item,row));
    const nearby=[...prior,...suggestions].find(candidate=>similar(item,candidate));
    suggestions.push({...item,...fields,source:note.id,title:note.title,similar:matched,nearby:nearby?.body});
    existing.add(identity(item));
  }
  return suggestions;
}
export function fromNotes(notes:(SourceNote & {text:string})[],rows:Memory[]) {
  const result:Suggestion[]=[];
  for(const note of [...notes].sort((left,right)=>time(right.created_at)-time(left.created_at))){
    const items=localCandidates(note.text,[...rows,...result]);
    result.push(...proposeItems(note,items,rows,result));
  }
  return result;
}
const time=(value?:string|null)=>parseMeetingDate(value)?.getTime()??0;
const newest=(left:Memory,right:Memory)=>time(right.date||right.updated)-time(left.date||left.updated)||right.id-left.id;
export function recommendHistory(rows:Memory[],meeting:string,text:string,date?:string) {
  const input=grams(text);
  const before=time(date);
  return rows.filter(row=>!row.archived && row.source!==meeting && !(before && time(row.date)>before)).map(row=>{
    const words=grams(row.body+' '+(row.owner??''));
    const hits=[...words].filter(word=>input.has(word));
    const exact=row.kind==='term' && row.body.length>=2 && text.toLowerCase().includes(row.body.toLowerCase());
    const relevant=exact || hits.length>=2 || hits.some(word=>word.length>=4 || word===row.owner) || (words.size===1 && hits.length===1);
    const score=hits.length/Math.sqrt(Math.max(1,words.size))+(exact?2:0)+(row.pinned?0.6:0);
    return {row,score,relevant};
  }).filter(item=>item.relevant).sort((left,right)=>right.score-left.score||newest(left.row,right.row)).slice(0,6).map(item=>item.row);
}
export function insights(rows:Memory[],today=day()) {
  const active=rows.filter(row=>!row.archived).sort(newest);
  const tasks=active.filter(row=>row.kind==='task').sort((left,right)=>(left.due||'9999').localeCompare(right.due||'9999'));
  const questions=active.filter(row=>row.kind==='question');
  const decisions=active.filter(row=>row.kind==='decision');
  const milestones=active.filter(row=>row.kind==='decision'||row.kind==='background'||row.pinned);
  const terms=[...new Set(active.flatMap(row=>row.kind==='term'?[row.body]:row.owner?[row.owner]:[]))];
  const urgent=tasks.filter(row=>row.due && row.due<=plus(today,3));
  const agenda=[...urgent.slice(0,2).map(row=>'跟进：'+row.body),...questions.slice(0,2).map(row=>'确认：'+row.body)];
  if(!agenda.length && tasks.length)agenda.push('跟进：'+tasks[0].body);
  if(!agenda.length && decisions.length)agenda.push('回顾落实情况：'+decisions[0].body);
  const background=active.find(row=>row.kind==='background');
  const overview=[background?.body,decisions[0]?'最近决议：'+decisions[0].body:'',
    tasks.length?'待跟进 '+tasks.length+' 项，其中 '+urgent.length+' 项已逾期或三天内到期。':'',
    questions.length?questions.length+' 个问题待确认。':''].filter(Boolean).join(' ');
  const last=active.find(row=>row.source);
  return {active,tasks,questions,decisions,milestones,terms,urgent,agenda,overview,last};
}
