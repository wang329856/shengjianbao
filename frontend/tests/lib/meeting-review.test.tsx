import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConfidenceDot } from '../../src/components/ConfidenceIndicator';
import { blankReview, checkedNotes, matchTopic, mergeReview, parseReview, replacement, reviewBatch, reviewPrompt, vocabularyFor } from '../../src/lib/meeting-review';

const segment = { id: 'seg_7', timestamp: 42, text: '今天讨论百灵平台' };
const suggestion = { index: 0, risk: 'high', reason: '专题词库同音词', before: '百灵', after: '百炼' };
const reply = JSON.stringify({ note: '讨论平台选型', rows: [suggestion] });
const parsed = parseReview(reply, [segment]);

test('任一来源变化或被删除时标记整条草稿过期，避免作为新上下文',()=>{
  const other={...segment,id:'seg_8',text:'另一个议题'};
  const record=parseReview(JSON.stringify({note:'两个议题',rows:[suggestion,{...suggestion,index:1}]}),[segment,other]);
  expect(checkedNotes(record,[segment,other])[0].outdated).toBeUndefined();
  expect(checkedNotes(record,[segment])[0].outdated).toBe(true);
  const edited={...other,text:'修改后的议题'};
  const updated=mergeReview(record,parseReview(reply,[edited]),[segment,edited]);
  expect(checkedNotes(updated,[segment,edited])[0].outdated).toBe(true);
});

test('只检查定稿，按段落标识跨保存去重', () => {
  const batch = reviewBatch([{ ...segment, partial:true }, { ...segment, id:'new' }], blankReview());
  expect(batch.map(row=>row.id)).toEqual(['new']);
  const saved = {...segment, sourceId:segment.id, id:'transcript-uuid'};
  expect(reviewBatch([saved],parsed)).toEqual([]);
  expect(reviewBatch([{...saved,text:'手改'}],parsed)).toHaveLength(1);
  expect(reviewBatch(Array.from({length:20},(_,index)=>({...segment,id:String(index)})),blankReview())).toHaveLength(12);
  expect(reviewPrompt(batch,['百炼'],'前情')).toContain('前情');
});

test('人工修改、删除或退回预览的段落拒绝迟到结果', () => {
  const book=blankReview();
  expect(mergeReview(book,parsed,[{...segment,text:'手改'}])).toBe(book);
  expect(mergeReview(book,parsed,[])).toBe(book);
  expect(mergeReview(book,parsed,[{...segment,partial:true}])).toBe(book);
  expect(mergeReview(parsed,parsed,[segment]).notes).toHaveLength(1);
  expect(()=>replacement(parsed.rows[0],'手改')).toThrow();
  expect(replacement(parsed.rows[0],segment.text)).toBe('今天讨论百炼平台');
  expect(()=>replacement({...parsed.rows[0],ignored:true},segment.text)).toThrow();
});

test('重复词、模型编造的原文不允许直接替换，异常批次拒绝入库', () => {
  expect(parseReview(reply,[{...segment,text:'百灵和百灵'}]).rows[0].after).toBeUndefined();
  expect(parseReview(reply,[{...segment,text:'今天讨论'}]).rows[0].after).toBeUndefined();
  expect(()=>parseReview('bad',[segment])).toThrow();
  expect(()=>parseReview(reply,[segment,segment])).toThrow();
  expect(()=>parseReview(reply.replace('high','unknown'),[segment])).toThrow();
  expect(parseReview('```json\n'+reply+'\n```',[segment])).toEqual(parsed);
});

test('真实零分也优先于 AI，缺分才显示风险且不编造百分比', () => {
  const dot=(confidence:number|null,problemsOnly=false)=>renderToStaticMarkup(<ConfidenceDot confidence={confidence} problemsOnly={problemsOnly} review={parsed.rows[0]}/>);
  expect(dot(0)).toContain('0%');
  expect(dot(0.95)).not.toContain('AI 校对');
  expect(dot(0.95,true)).toBe('');
  expect(dot(null,true)).toContain('AI 校对风险高');
  expect(dot(null)).not.toContain('%');
  expect(dot(null).match(/role="img"/g)).toHaveLength(1);
});

test('三级词库优先级、归类歧义与重叠关键词', () => {
  expect(vocabularyFor('本场，平台','专题、平台','全局,专题')).toEqual(['本场','平台','专题','全局']);
  const topics=[{id:'one',name:'项目',words:'项目甲,百炼'},{id:'two',name:'销售',words:'销售部,渠道'}];
  expect(matchTopic(topics,'项目甲')).toBe('');
  expect(matchTopic(topics,'项目甲使用百炼')).toBe('one');
  expect(matchTopic(topics,'项目甲使用百炼，销售部负责渠道')).toBe('');
});
