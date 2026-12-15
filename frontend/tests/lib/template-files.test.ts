import {expect,test} from 'bun:test';
import {extractionRequest,possibleCarryover,readSample} from '../../src/lib/template-files';
import {selectTemplate} from '../../src/lib/template-preferences';
import {blankReview,reviewBatch,reviewDelay} from '../../src/lib/meeting-review';

test('手选、专题、全局依次回退，显式自动摘要覆盖默认值',()=>{
  const items=['manual','topic','global'].map(id=>({id,name:id,description:id}));
  expect(selectTemplate(items,'manual','topic','global')).toBe('manual');
  expect(selectTemplate(items,'auto','topic','global')).toBe('auto');
  expect(selectTemplate(items,'deleted','topic','global')).toBe('topic');
  expect(selectTemplate(items,undefined,'deleted','global')).toBe('global');
  expect(selectTemplate([],undefined,undefined,'deleted')).toBe('auto');
});

test('提炼只带样例正文，不带文件名、原件或空白扫描件',()=>{
  const samples=[{name:'私人文件.pdf',text:'第一份',pdf:'JVBERi0='},{name:'内部.docx',text:'另一份'}];
  expect(JSON.parse(extractionRequest(samples,'保留表格'))).toEqual({requirements:'保留表格',examples:['第一份','另一份']});
  expect(()=>extractionRequest([{name:'scan.pdf',text:'  '}],'')).toThrow('扫描件');
  expect(()=>extractionRequest(samples,'甲'.repeat(64000))).toThrow('64000');
});

test('可发现样例日期金额和已标明的负责人，正常模板占位符不触发',()=>{
  const old='负责人：张三，2026年3月1日，预算15万元。';
  expect(possibleCarryover('张三 2026年3月1日 15万元',old)).toEqual(['张三','2026年3月1日','15万元']);
  expect(possibleCarryover('负责人：{{姓名}}，{{日期}}，{{金额}}',old)).toEqual([]);
});

test('自由正文不要求二级标题，不静默裁剪或解码损坏文件',async()=>{
  const text='一、正文\n\n| 条目 | 负责人 |\n| --- | --- |';
  expect((await readSample(new File([text],'样例.MD'))).text).toBe(text);
  await expect(readSample(new File(['甲'.repeat(32001)],'过长.txt'))).rejects.toThrow('32000');
  await expect(readSample(new File(['broken'],'损坏.docx'))).rejects.toThrow();
  await expect(readSample(new File(['空'],'旧文件.doc'))).rejects.toThrow('DOCX');
});

test('1、2、4 小时合成定稿按批去重，暂停加快，空闲不发送',()=>{
  for (const hours of [1,2,4]) {
    const data=Array.from({length:hours*720},(_,index)=>({id:`seg_${index}`,timestamp:index*5,text:`讨论第 ${index} 项`}));
    const book=blankReview();
    book.rows=data.slice(0,-2).map(row=>({key:row.id,original:row.text,risk:'low',reason:'正常'}));
    const pending=reviewBatch(data,book);
    expect(pending).toEqual(data.slice(-2));
    expect(reviewDelay(pending,false)).toBe(35000);
    expect(reviewDelay(pending,true)).toBe(8000);
    expect(reviewDelay(data.slice(-10),false)).toBe(8000);
    expect(reviewDelay([],false)).toBe(Infinity);
  }
});
