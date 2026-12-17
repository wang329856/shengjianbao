import {expect,test} from 'bun:test';
import {localCandidates,aiCandidates,brief,historyPrompt,type Memory} from '../../src/lib/topic-memory';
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

test('本机候选去重，未决提议不作为决议，过滤手机号码',()=>{
  const syntheticPhone = '138' + '0'.repeat(8);
  const rows=localCandidates('会议决定发布。\n会议决定发布。\n建议延期，尚未决定。\n顾言负责联调。\n王晓负责联系' + syntheticPhone + '。',[]);
  expect(rows.map(row=>row.kind)).toEqual(['decision','question','task']);
  expect(localCandidates('会议决定发布。',rows)).toHaveLength(0);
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
