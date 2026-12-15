import {expect,test} from 'bun:test';
import {analyzeSamples,collapseExamples,collapseTables,designRequest,extractTemplate,inspectTemplate,targetLength,templateReply} from '../../src/lib/template-extraction';

const paragraph='会议听取了青山园区各组的阶段性工作汇报，逐项核对完成情况及存在问题。会议要求各部门在本月内补齐相关记录，尚有分歧的事项在下次会议继续讨论。';
const table='|工作任务|责任人|时限|\n|---|---|---|';
const samples=[{name:'保密.docx',text:['负责人：张三，预算15万元。',...Array.from({length:125},(_,index)=>`## ${index+1}、项目进展\n${paragraph}`),table,'|复核|张三|月底|'].join('\n')}];
const analysis=analyzeSamples(samples);
const compact=`# {{会议名称}}纪要\n一、{{议题名称}}\n按实际议题数量重复。按汇报、讨论、明确的决议组织自然段，分歧单列。\n${table}\n按实际任务逐行填写，缺少时省略。`;
const mechanical=Array.from({length:24},(_,index)=>`（${index+1}）{{部门${index+1}名称}}\n{{部门${index+1}工作进展}}\n每个部门均需逐项汇报已经完成的事项。`).join('\n');

test('长篇重复结构不按事项数放大预算，多样例只发送正文',()=>{
  expect(analysis.longest).toBeGreaterThan(9000);
  const more=[...samples,...samples,...samples];
  const repeated=analyzeSamples(more);
  expect(repeated.budget).toBe(analysis.budget);
  const message=JSON.parse(designRequest(more,'保留文风','smart',repeated));
  expect(message.examples).toEqual(more.map(item=>item.text));
  expect(message.task).toContain('横向比较');
  expect(JSON.stringify(message)).not.toContain('保密.docx');
  expect(targetLength(analysis,'deep')).toBeGreaterThan(targetLength(analysis,'smart'));
  expect(targetLength(analysis,'brief')).toBeLessThan(targetLength(analysis,'smart'));
  expect(JSON.parse(designRequest(samples,'','format',analysis)).mode).toContain('仅提取格式');
});

test('覆盖照搬、旧事实、连续编号、重复标题段落及表格行',()=>{
  const same=inspectTemplate(samples[0].text,analysis,'smart');
  expect(same.issues).toContain('与样例有大段相同文字');
  expect(same.issues.some(item=>item.includes('偏长'))).toBe(true);
  expect(same.carry).toEqual(['张三','15万元']);
  const rows=Array.from({length:10},(_,index)=>`|${index}|{{任务${index}}}|{{负责人}}|`).join('\n');
  const problems=inspectTemplate(mechanical+'\n'+table+'\n'+rows,analysis,'smart').issues;
  for (const issue of ['重复标题或条目','连续编号的占位符','重复段落','重复表格行']) expect(problems).toContain(issue);
  expect(inspectTemplate(compact,analysis,'smart').issues).toEqual([]);
});

test('合格初稿、无样例创建、关闭自动精炼都只调用一次',async()=>{
  for (const [input,output,refine] of [[samples,compact,true],[[],mechanical,true],[samples,mechanical,false]] as const) {
    let requests=0;
    const result=await extractTemplate([...input],'例会模板','smart',analyzeSamples([...input]),async()=>{requests++;return output;},refine);
    expect(requests).toBe(1);
    expect(result.text).toBe(output);
  }
});

test('二次精炼只发初稿和提示，最多追加一次且可恢复初稿',async()=>{
  const messages:string[]=[];
  const result=await extractTemplate(samples,'保留编号','smart',analysis,async message=>{
    messages.push(message);
    return messages.length===1?mechanical:compact;
  },true);
  expect(messages).toHaveLength(2);
  expect(messages[1]).not.toContain('青山园区');
  expect(JSON.parse(messages[1])).toMatchObject({requirements:'保留编号',draft:mechanical,examples:[]});
  expect(result.text).toBe(compact);
  expect(result.original).toBe(mechanical);
});

test('旧结论连续照搬时提取行文线索，不把整段事实再交给精炼模型',async()=>{
  const first=`# 纪要\n${paragraph}\n${table}`;
  const messages:string[]=[];
  const output=await extractTemplate(samples,'','smart',analysis,async message=>{
    messages.push(message);
    return messages.length===1?first:compact;
  },true);
  expect(inspectTemplate(first,analysis,'smart').copied).toEqual([paragraph]);
  expect(messages[1]).not.toContain('青山园区');
  expect(messages[1]).toContain('会议听取');
  expect(messages[1]).toContain('会议要求');
  expect(output.text).toBe(compact);
  expect(output.original).toBe(first);
});

test('二次请求失败、原样返回、丢表格或引入历史事实，保留初稿',async()=>{
  const first=mechanical+'\n'+table;
  for(const reply of [null,first,compact.replace(table,''),compact+'张三','<think>未生成正文','']) {
    let calls=0;
    const result=await extractTemplate(samples,'','smart',analysis,async()=>{
      if(++calls===1) return first;
      if (reply===null) throw Error('服务暂不可用');
      return reply;
    },true);
    expect(calls).toBe(2);
    expect(result.text).toBe(first);
    expect(result.notice).toContain('保留初稿');
  }
});

test('单独编辑不附历史正文，清理思考标记与围栏，超长回复不裁切',()=>{
  const edit=JSON.parse(designRequest(samples,'分歧另列','smart',analysis,compact));
  expect(edit.examples).toEqual([]);
  expect(edit.draft).toBe(compact);
  expect(templateReply('<think>分析</think>\n```markdown\n正文\n```')).toBe('正文');
  expect(()=>templateReply('甲'.repeat(32001))).toThrow('原稿未改变');
});

test('仅折叠同一表中同类占位行，保留不同用途的行、真实内容及落款',()=>{
  const rows=Array.from({length:100},(_,index)=>`|{{任务${index}}}|{{部门${index}}}|{{日期}}|`);
  const separate=`${table}\n|复核|{{负责人}}|{{日期}}|\n|签字|{{负责人}}|{{日期}}|`;
  const draft=`${table}\n${rows.join('\n')}\n\n${separate}\n\n记录：{{姓名}}`;
  const result=collapseTables(draft);
  expect(result.removed).toBe(100);
  expect(result.text).toContain('按本次实际事项');
  expect(result.text).toContain(separate);
  expect(result.text).toEndWith('记录：{{姓名}}');
  expect(collapseTables(result.text).removed).toBe(0);
  expect(collapseTables(table+'\n|确认|甲|周四|\n|确认|甲|周四|').removed).toBe(0);
  expect(collapseTables(table+'\n| {{事项 1}} | {{部门}} | {{时限}} |\n| {{事项 2}} | {{部门}} | {{时限}} |\n| ... | ... | ... |').removed).toBe(3);
});

test('金额替换为占位符后仍识别照搬的具体预算措辞',()=>{
  const sample=analyzeSamples([{name:'例会',text:'由第六组牵头，安排相关部门核对本期预算16万元，6月底前提交书面情况报告。'}]);
  const copy='由{{责任组}}牵头，安排相关部门核对本期预算{{金额}}万元，{{截止日期前}}提交书面情况报告。';
  expect(inspectTemplate(copy,sample,'smart').copied).toEqual([copy]);
});

test('同上写法只保留一条规则，不合并不同要求',()=>{
  const input='1. {{具体要求}}：写明任务。\n2. {{具体要求}}：同上逻辑，按实际内容展开。\n3. {{具体要求}}：同上。\n4. {{单独事项}}：列明风险。';
  expect(collapseExamples(input).text).toBe('1. {{具体要求}}：写明任务。\n按实际条数依次编号，重复上述写法，不固定数量。\n4. {{单独事项}}：列明风险。');
});
