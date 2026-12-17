import {invoke} from '@tauri-apps/api/core';
import {day,deadline} from './topic-insights';
import type {Memory} from './topic-memory';

export type ActionRow=Memory & {topic:string;name:string};
export function taskGroups(rows:ActionRow[],today=day()) {
  const groups=['已逾期','今天到期','即将到期','稍后','未设期限'].map(name=>({name,items:[] as ActionRow[]}));
  for(const row of rows){
    if(row.kind!=='task'||row.archived)continue;
    const state=deadline(row.due,today);
    const group=state==='已逾期'?0:state==='今天到期'?1:state==='即将到期'?2:state==='未到期'?3:4;
    groups[group].items.push(row);
  }
  return groups.filter(group=>group.items.length);
}
export async function readBoard(topics:{id:string;name:string}[]) {
  const rows:ActionRow[]=[];
  for(const topic of topics){
    const list=await invoke<Memory[]>('topic_memory',{topic:topic.id,change:null});
    for(const row of list??[])rows.push({...row,topic:topic.id,name:topic.name});
  }
  return rows;
}
export function filterActions(rows:ActionRow[],scope:string,kind:string,query:string,today=day()) {
  return rows.filter(row=>{
    if(scope && scope!==row.topic)return false;
    if(!['task','decision','question'].includes(row.kind))return false;
    if(![row.name,row.title,row.owner,row.body].join(' ').toLowerCase().includes(query.trim().toLowerCase()))return false;
    if(kind==='archived')return row.archived;
    if(row.archived)return false;
    if(kind==='urgent')return row.kind==='task' && ['今天到期','已逾期','即将到期'].includes(deadline(row.due,today));
    return row.kind===kind;
  }).sort((left,right)=>Number(right.pinned)-Number(left.pinned)||(left.due||'9999').localeCompare(right.due||'9999')||(right.date||right.updated).localeCompare(left.date||left.updated));
}
