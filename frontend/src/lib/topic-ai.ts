import {invoke} from '@tauri-apps/api/core';
import {dateLabel,day,deadline,insights} from './topic-insights';
import type {Memory} from './topic-memory';

export type TopicTask='memory'|'project'|'briefing';
export type Finding={text:string;refs:number[]};
export function digestInput(rows:Memory[],today=day()) {
  const view=insights(rows,today);
  const priority=[...view.active.filter(row=>row.pinned),...view.urgent,...view.milestones.slice(0,8),...view.questions.slice(0,6),...view.active];
  const records=[...new Set(priority)].slice(0,40).map(row=>({id:row.id,kind:row.kind,body:row.body,date:dateLabel(row.date||row.updated),owner:row.owner||undefined,due:row.due||undefined,status:deadline(row.due,today)||undefined}));
  return {today,records};
}
export function parseFindings(reply:string,ids:number[]) {
  const clean=reply.replace(/<think>[\s\S]*?<\/think>/gi,'').trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'');
  let items:unknown;
  try {items=JSON.parse(clean);} catch {throw Error('模型输出格式不正确，请重试或切换模型。');}
  const valid:Finding[]=[];
  if(Array.isArray(items))for(const item of items){
    if(typeof item?.text!=='string'||!item.text.trim()||item.text.length>500||!Array.isArray(item.refs)||!item.refs.length)continue;
    if(!item.refs.every((id:unknown)=>typeof id==='number' && ids.includes(id)))continue;
    valid.push({text:item.text.trim(),refs:[...new Set<number>(item.refs)]});
  }
  if(!valid.length)throw Error('没有可追溯的 AI 结果，已保留本机整理。');
  return valid.slice(0,5);
}
export function authorizeTopic(model:string,scope:string) {
  return model.startsWith('builtin-ai:') || window.confirm('仅本次将'+scope+'交给 '+model+'。服务或 Agent 可能联网、留存或计费。是否继续？');
}
export function askTopic(task:TopicTask,model:string,data:unknown) {
  const message=JSON.stringify(data);
  if(!model || message.length>64000)throw Error('请先选择模型，或将正文缩短到 64000 字符以内。');
  return invoke<string>('xiaojian_chat',{message,meetingId:null,reviewModel:model,templateTask:task,trialTemplate:null});
}
