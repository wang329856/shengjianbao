import {test,expect} from 'bun:test';
import {filterActions,taskGroups,type ActionRow} from '../../src/lib/action-board';
import {digestInput,parseFindings,authorizeTopic} from '../../src/lib/topic-ai';
const row:ActionRow={id:1,kind:'task',topic:'a',name:'平台',body:'核对数据',owner:'顾言',due:'2026-12-16',source:null,date:null,title:null,revision:1,updated:'2026-12-10',pinned:false,archived:false};
test('待办清单先列逾期与今天，排除已完成与决议',()=>{
  const rows=[row,{...row,id:2,due:null},{...row,id:3,due:'2026-12-17'},{...row,id:4,due:'2026-12-20'},{...row,id:5,due:'2026-12-21'},{...row,id:6,archived:true},{...row,id:7,kind:'decision' as const}];
  expect(taskGroups(rows,'2026-12-17').map(group=>group.items.map(item=>item.id))).toEqual([[1],[3],[4],[5],[2]]);
});

test('任务中心按专题和负责人过滤，归档不算逾期',()=>{
  const rows=[row,{...row,topic:'b',archived:true}];
  expect(filterActions(rows,'a','urgent','顾言','2026-12-17')).toEqual([row]);
  expect(filterActions(rows,'b','urgent','顾言','2026-12-17')).toEqual([]);
  expect(filterActions(rows,'','archived','平台')).toHaveLength(1);
});
test('概览使用程序判定的期限，只发有效记忆，不带来源原文',()=>{
  const input=digestInput([row,{...row,id:2,archived:true}],'2026-12-17');
  expect(input.records).toHaveLength(1);
  expect(input.records[0].status).toBe('已逾期');
  expect(input.records[0]).not.toHaveProperty('title');
  expect(authorizeTopic('builtin-ai:qwen3.5:4b','测试')).toBe(true);
});
test('只显示有合法引用的 AI 结果',()=>{
  const good={text:'核对数据逾期',refs:[1]};
  expect(parseFindings(JSON.stringify([good,{...good,refs:[999]}]),[1])).toEqual([good]);
  expect(()=>parseFindings('[]',[1])).toThrow();
  expect(()=>parseFindings('无效',[1])).toThrow();
});
