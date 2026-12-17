import {expect,test} from 'bun:test';
import {memorySections,aiCandidates,brief,historyPrompt,confirmedWords,parseModelNotes,type Memory} from '../../src/lib/topic-memory';
import {detectDate,dateOnly,notePayload,readMinutes} from '../../src/lib/minutes-import';

test('日期取自文件名或正文，保留会议当地日期，不制造转写',async()=>{
  const note=await readMinutes(new File(['2024年2月29日召开。'],'例会2025-04-06.md'),'topic');
  expect(note.date).toBe('2025-04-06');
  expect(detectDate('2024年2月29日')).toBe('2024-02-29');
  expect(detectDate('2023-02-29')).toBe('');
  const [payload]=notePayload([note]);
  expect(dateOnly(new Date(payload.date))).toBe(note.date);
  expect(payload).not.toHaveProperty('transcripts');
  expect(payload.topic).toBe('topic');
  expect(()=>notePayload([{...note,markdown:' '}])).toThrow();
  expect(()=>notePayload(Array(13).fill(note))).toThrow();
});

test('笔记导入与模板不同，接受长正文并拒绝超限文本',async()=>{
  const note=await readMinutes(new File(['甲'.repeat(50000)],'旧会议.txt'),'');
  expect(note.markdown.length).toBe(50000);
  expect(notePayload([note])[0].topic).toBeNull();
  await expect(readMinutes(new File(['甲'.repeat(100001)],'超长.txt'),'')).rejects.toThrow();
});

const syntheticPhone = '138' + '0'.repeat(8);

test('无模型结果时不从纪要生成候选，重复、联系方式及无依据的负责人和期限不采纳',()=>{
  const text=`会议决定发布。顾言负责联调。联系电话：${syntheticPhone}。`;
  expect(aiCandidates('[]',text,[])).toEqual([]);
  const task={kind:'task',body:'顾言负责联调',quote:'顾言负责联调。',owner:'李明',deadline:'周六'};
  const reply=JSON.stringify([task,task,{kind:'term',body:syntheticPhone,quote:`联系电话：${syntheticPhone}。`}]);
  expect(aiCandidates(reply,text,[])).toEqual([{kind:'task',body:'顾言负责联调',quote:'顾言负责联调。'}]);
  expect(aiCandidates(reply,text,[task as {kind:'task';body:string}])).toEqual([]);
});

test('长纪要分段不截尾，按段核对模型摘录',()=>{
  const text='第一项。'.repeat(24500)+'\n最后一项明确下周启动。';
  const parts=memorySections(text);
  expect(parts.join('')).toBe(text);
  expect(parts.every(part=>part.length<=6000)).toBe(true);
  const reply=JSON.stringify([{kind:'decision',body:'下周启动',quote:'最后一项明确下周启动。'}]);
  expect(aiCandidates(reply,parts[0],[])).toHaveLength(0);
  expect(aiCandidates(reply,parts.at(-1)!,[])).toHaveLength(1);
});

test('一次模型输出分开校验记忆和热词；词库去重，缺失记忆仍能保留热词',()=>{
  const source='顾言负责星河平台联调，周四前完成。技术栈为 Qwen 和 TypeScript。';
  const reply=JSON.stringify({memories:[{kind:'task',body:'联调',quote:'顾言负责星河平台联调，周四前完成。',owner:'顾言',deadline:'周四前'}],hotwords:['顾言','星河平台','顾言','Qwen','李明','TypeScript',syntheticPhone]});
  const parsed=parseModelNotes(reply);
  expect(confirmedWords(parsed.hotwords,source,['qwen'])).toEqual(['顾言','星河平台','TypeScript']);
  expect(aiCandidates(reply,source,[])[0]).toMatchObject({owner:'顾言',deadlineText:'周四前'});
  expect(parseModelNotes('{"hotwords":["星河平台"]}')).toEqual({memories:[],hotwords:['星河平台']});
  expect(()=>parseModelNotes('{}')).toThrow();
});

test('模型需提供原文可定位的证据，不能把提议提升为决定',()=>{
  const text='建议将培训推迟，尚未决定。';
  const reply=JSON.stringify([{kind:'decision',body:'培训延期',quote:text},{kind:'task',body:'发通知',quote:'已批准'},{kind:'term',body:'新项目',quote:text}]);
  expect(aiCandidates(reply,text,[])).toEqual([{kind:'question',body:'培训延期',quote:text}]);
  expect(()=>aiCandidates('invalid',text,[])).toThrow();
});

test('回顾置顶优先，已完成、同场和超量记忆禁止作为背景',()=>{
  const row:Memory={kind:'task',body:'核对清单',source:'old',id:1,title:'旧会议',date:null,updated:'',archived:false,pinned:false,revision:1};
  const done={...row,archived:true};
  const pin={...row,pinned:true,kind:'decision' as const};
  expect(brief([row,done,pin])).toEqual([pin,row]);
  expect(()=>historyPrompt([done],'new')).toThrow();
  expect(()=>historyPrompt([row],'old')).toThrow();
  expect(()=>historyPrompt(Array(7).fill(row),'new')).toThrow();
  expect(historyPrompt([row],'new')).not.toContain('旧会议');
  expect(historyPrompt([row],'new')).toContain('核对清单');
});
