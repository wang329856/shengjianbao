import {expect,test} from 'bun:test';
import {deadline,fromNotes,insights,recommendHistory,similar,summaryText,taskFields} from '../../src/lib/topic-insights';
import type {Memory} from '../../src/lib/topic-memory';

const base:Memory={kind:'task',id:1,revision:1,source:'one',date:'2026-12-17',title:'试点',updated:'2026-12-17',pinned:false,archived:false,body:'顾言负责核对试点数据',owner:'顾言',due:'2026-12-18'};
const decision:Memory={...base,id:2,owner:null,due:null,kind:'decision',body:'会议决定平台分批上线'};

test('日期以会议当天为基准，推算跨年、星期、明确截止日期',()=>{
  expect(taskFields('联调由顾言负责，下周三交付','2026-12-17')).toEqual({owner:'顾言',due:'2026-12-23'});
  expect(taskFields('顾言负责，明天完成','2026-12-31').due).toBe('2027-01-01');
  expect(taskFields('顾言负责，周五前完成','2026-12-17').due).toBe('2026-12-18');
  expect(taskFields('负责人：顾言，截止日期：2026年2月30日','2026-01-01').due).toBeNull();
  expect(taskFields('顾言负责升级 v1.2','2026-01-01').due).toBeNull();
  expect(taskFields('负责人：顾言，截止日期：2026年12月21日')).toEqual({owner:'顾言',due:'2026-12-21'});
});

test('同专题多份纪要去重，保留最新来源、表格字段和相似建议',()=>{
  const notes=[{id:'old',title:'首轮',created_at:'2026-12-16',text:'会议决定逐步开放。'},
    {id:'new',title:'第二轮',created_at:'2026-12-17',text:'会议决定逐步开放。\n顾言负责核对试点数据并反馈\n术语：星河平台、API\n|任务|负责人|截止日期|\n|---|---|---|\n|回归|王晓铭|下周一|'}];
  const items=fromNotes(notes,[base]);
  expect(items.filter(item=>item.kind==='decision').map(item=>item.source)).toEqual(['new']);
  expect(items.find(item=>item.owner==='王晓铭')?.due).toBe('2026-12-21');
  expect(items.filter(item=>item.kind==='term').map(item=>item.body)).toEqual(['星河平台','API']);
  expect(items.find(item=>item.owner==='顾言')?.similar?.id).toBe(1);
  expect(similar(base,{...base,kind:'question'})).toBe(false);
});

test('推荐排除本场、归档、无关记忆和时间晚于本场的记录',()=>{
  const rows=[base,decision,{...base,id:3,archived:true},{...base,id:4,source:'current'}, {...base,id:5,date:'2026-12-21'}];
  expect(recommendHistory(rows,'current','顾言，我们来核对试点数据','2026-12-18')).toEqual([base]);
  expect(recommendHistory(rows,'current','天气预报')).toEqual([]);
  expect(recommendHistory(Array.from({length:9},(_,index)=>({...base,id:index})),'new',base.body)).toHaveLength(6);
});

test('简报与时间线按会议日排序，归档不参与，待办到期日优先',()=>{
  const view=insights([base,decision,{...base,id:3,archived:true},{...decision,id:4,kind:'background',date:'2026-12-19',body:'第一轮已完成'},
    {...base,id:5,due:'2026-12-12',body:'复核试点清单'},{...decision,id:6,kind:'question',body:'是否延期？'}],'2026-12-17');
  expect(view.milestones.map(item=>item.id)).toEqual([4,2]);
  expect(view.tasks.map(item=>item.id)).toEqual([5,1]);
  expect(view.agenda).toContain('确认：是否延期？');
  expect(view.terms).toEqual(['顾言']);
  expect(view.overview).toContain('第一轮已完成');
  expect(deadline('2026-12-16','2026-12-17')).toBe('已逾期');
  expect(deadline('2026-12-17','2026-12-17')).toBe('今天到期');
  expect(deadline('2026-12-20','2026-12-17')).toBe('即将到期');
});

test('不同纪要格式只提取可见正文，不将思考过程记入专题',()=>{
  expect(summaryText({markdown:'会议决定延期'})).toBe('会议决定延期');
  expect(summaryText({markdown:'<think>隐私</think>正文'})).toBe('');
  expect(summaryText({summary_json:[{content:[{text:'顾言负责'}]}]})).toBe('顾言负责');
  expect(summaryText({action:{blocks:[{content:'复核'}]}})).toBe('复核');
});
