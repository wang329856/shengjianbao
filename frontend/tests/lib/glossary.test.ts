import { expect, test } from 'bun:test';
import { editCandidate, glossary, supportsBailianWord } from '../../src/lib/glossary';

test('即使全局已满，本场词优先，排除后自动补位，跨层全半角不重复',()=>{
  const global=Array.from({length:200},(_,index)=>`术语${index}`).join('、');
  const list=glossary('顾言，LM Studio','顾言,ＬＭ Studio,天枢',global,['术语0']);
  expect(list.groups.map(group=>group.entries.length)).toEqual([2,1,197]);
  expect(list.words.slice(0,4)).toEqual(['顾言','LM Studio','天枢','术语1']);
  expect(list.omitted).toEqual(['术语198','术语199']);
  expect(list.skipped).toEqual(['术语0']);
});

test('误听与实际人名重叠时不提供误替换映射，长词仅校对',()=>{
  expect(glossary('王小明','王小明→王晓铭','').aliases).toHaveLength(0);
  expect(glossary('','王小明→王晓铭','',['王晓铭']).aliases).toHaveLength(0);
  expect(supportsBailianWord('甲'.repeat(15))).toBe(true);
  expect(supportsBailianWord('甲'.repeat(16))).toBe(false);
  expect(supportsBailianWord('one two three four five six seven eight')).toBe(false);
});

test('手动短词替换提供可确认候选，不学习标点、纯数字和段落改写',()=>{
  expect(editCandidate('请王小明负责','请王晓铭负责')).toEqual({before:'王小明',after:'王晓铭'});
  expect(editCandidate('今天讨论百灵的接口','今天讨论百炼的接口')).toEqual({before:'百灵',after:'百炼'});
  expect(editCandidate('会议时间是12日','会议时间是18日')).toBeNull();
  expect(editCandidate('稍等。','稍等！')).toBeNull();
  expect(editCandidate('这是一个修改以前的完整段落','这里完全重新写了一段新的内容。')).toBeNull();
});
