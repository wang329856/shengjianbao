import {extractionRequest,possibleCarryover,type Sample} from './template-files';

export const styles={
  smart:'智能提炼',
  brief:'精简提炼',
  deep:'深度提炼',
  format:'仅提取格式',
};
export type Style=keyof typeof styles;
const instructions:Record<Style,string>={
  smart:'提炼稳定结构、行文特点和动态组织规则。',
  brief:'只保留关键结构、必要字段和最重要的撰写规则。',
  deep:'详细归纳文体、称谓、详略比例、条件分支、措辞与排版，不扩写重复单元。',
  format:'只输出可直接套用的标题、编号、表头、语义字段和必要的重复或省略标记，不写内容和文风说明。',
};
const heading=/^(?:#{1,6}\s+|[一二三四五六七八九十百\d]+[、.．]\s*|[（(][一二三四五六七八九十百\d]+[）)]\s*)/;
const variable=/\{\{[^{}\n]{1,80}\}\}|\[[^\]\n]{1,60}\]|【[^】\n]{1,60}】/g;
const ordinal=/(?:第)?(?:\d+|[一二三四五六七八九十百]+)(?:个|项)?/g;
const tableDivider=/^\|?\s*:?-{3,}:?\s*\|[\s:|-]*$/;
const compact=(text:string)=>text.replace(/\s+/g,'');

export function analyzeSamples(samples:Sample[]) {
  const source=samples.map(sample=>sample.text).join('\n');
  const longest=Math.max(0,...samples.map(sample=>sample.text.length));
  const tables=new Set<string>();
  const levels=new Set<string>();
  const sections=new Set<string>();
  const passages=new Set<string>();
  for (const sample of samples) {
    const lines=sample.text.split('\n').map(line=>line.trim());
    lines.forEach((line,index)=>{
      if (index && tableDivider.test(line)) tables.add(compact(lines[index-1]));
      const prefix=line.match(heading)?.[0];
      if (prefix) levels.add(prefix.replace(ordinal,'N').trim());
      for (const token of line.match(/工作汇报|审议|表决|分歧|整改|决定|决议|部署|附件|落款|出席|列席|签字|抄送|会议要求|会议强调|会议指出/g)??[]) sections.add(token);
    });
    for (const line of lines) {
      if (/^\|/.test(line) || tableDivider.test(line)) continue;
      const plain=compact(line);
      for(let offset=0;offset+12<=plain.length;offset++) passages.add(plain.slice(offset,offset+12));
    }
  }
  const complexity=Math.min(6,sections.size)+Math.min(4,levels.size)+2*Math.min(4,tables.size);
  const budget=Math.min(2000,500+complexity*80+(longest>=5000?300:0));
  return {source,passages,longest,size:samples.reduce((total,item)=>total+item.text.length,0),budget,tables:tables.size};
}
type Analysis=ReturnType<typeof analyzeSamples>;

export function targetLength(analysis:Analysis,style:Style) {
  const weight={smart:1,brief:0.6,deep:1.55,format:0.5}[style];
  return Math.min(2500,Math.round(analysis.budget*weight/50)*50);
}

function frequentForms(text:string) {
  const counts=new Map<string,number>();
  const repeated=new Set<string>();
  function record(kind:string,form:string,limit:number) {
    const key=kind+form;
    const count=(counts.get(key)??0)+1;
    counts.set(key,count);
    if (count>=limit) repeated.add(kind);
  }
  for (const raw of text.split('\n')) {
    const line=raw.trim();
    if (!line || tableDivider.test(line)) continue;
    for(const token of line.match(variable)??[]) {
      const pattern=token.replace(ordinal,'@');
      if(pattern!==token) record('连续编号的占位符',pattern,3);
    }
    const form=compact(line.replace(heading,'').replace(variable,token=>token.replace(ordinal,'@')));
    if (/^\|.*\|/.test(line)) {
      if (line.match(variable) || !line.replace(/[|\s\d]/g,'')) record('重复表格行',form.replace(ordinal,'@'),3);
    } else if (heading.test(line) && form.length>=3) {
      record('重复标题或条目',form.replace(ordinal,'@'),3);
    } else if (form.length>=12) record('重复段落',form,3);
  }
  return Array.from(repeated);
}

function copiedLine(line:string,analysis:Analysis) {
  if (!analysis.passages.size || /^\s*\|/.test(line)) return false;
  const plain=compact(line);
  let matched=0;
  for (let index=0;index+12<=plain.length;index++) {
    if (analysis.passages.has(plain.slice(index,index+12))) {
      if (++matched>=7 || /预算|金额|支付|要求|通过|决定|调整|整改|同意|批准|提交/.test(plain.slice(index,index+12))) return true;
    }
  }
  return false;
}

export function inspectTemplate(text:string,analysis:Analysis,style:Style) {
  const issues=frequentForms(text);
  const target=targetLength(analysis,style);
  const carry=possibleCarryover(text,analysis.source);
  if (carry.length) issues.push('疑似保留历史事实');
  if (text.length>target*1.45 || (analysis.longest>=2000 && text.length>=analysis.longest*0.75)) issues.push('篇幅偏长，请合并同类结构');
  const copied=text.split('\n').filter(line=>copiedLine(line,analysis));
  if (copied.length) issues.push('与样例有大段相同文字');
  const features=[
    [/^#{1,6}\s+/m,'分级标题'],
    [/^\s*(?:#{1,6}\s*)?(?:[一二三四五六七八九十]+、|[（(][一二三四五六七八九十\d]+[）)])/m,'中文编号'],
    [/^\s*\|?\s*:?-{3,}:?\s*\|[\s:|-]*$/m,'表格'],
    [/逐项|逐一|按实际|重复|依次编号/,'动态展开'],
    [/省略|可选|若有|如有/,'条件栏目'],
    [/语体|语气|措辞|文风|行文|书面语/,'行文要求'],
  ] as const;
  return {issues,carry,target,copied,features:features.filter(([pattern])=>pattern.test(text)).map(([,label])=>label)};
}

export function templateReply(reply:string) {
  const text=reply.replace(/<think>[\s\S]*?<\/think>/gi,'').trim().replace(/^```(?:md|markdown)?\s*\n([\s\S]*?)\n```$/i,'$1').trim();
  if (!text || /<think>/i.test(text) || text.length>32000) throw Error('模型未返回完整可用的模板，原稿未改变');
  return text;
}

export function designRequest(samples:Sample[],requirements:string,style:Style,analysis:Analysis,draft?:string,issues?:string[]) {
  const mode=styles[style]+'。'+instructions[style];
  const target=`建议模板在 ${targetLength(analysis,style)} 字以内，简单文体可更短，不凑字数。必要的独特栏目和用户明确要求优先。`;
  const task=issues?'针对检查结果重新归纳草稿，保留独特结构和写作规则，消除重复，返回完整模板。':
    draft?'按用户要求修改草稿，返回完整模板。':samples.length>1?'逐份阅读并横向比较，合并共性，同类段落只示范一次，差异写成条件规则。':
    samples.length?'读完全文后归纳一份可复用的写作模板。同类段落只示范一次。':'按用户需求创建一份模板。';
  const rules='正文只写给未来撰稿人的简短指令，不能代写具体句子。仅标题、表头、落款和基本字段示范版式。示例：把多段汇报概括为「按实际议题逐项编号，每项用自然段归纳进展、分歧与明确要求，未涉及则省略」。禁止照录任何具体问题、措施、表决结果和事实，不得保留原句换词填空。表格保留表头和分隔行。只输出 Markdown。';
  return extractionRequest(draft?[]:samples,requirements,{draft,issues,mode,target,task:task+(draft && !issues?'':rules)});
}

function repairDraft(first:string,check:ReturnType<typeof inspectTemplate>) {
  const copied=new Set(check.copied);
  return first.split('\n').map(line=>{
    if (!copied.has(line)) return line;
    const cues=[...new Set(line.match(/会议(?:听取|认为|指出|强调|要求|决定)|汇报|进展|困难|分歧|讨论|建议|决议|责任|时限|措施|任务|数据|安排|落实|原因|背景/g)??[])];
    return `按本次原文归纳${cues.join('、')||'本段相关事项'}，未涉及的内容省略。`;
  }).join('\n');
}

export function collapseTables(text:string) {
  const lines=text.split('\n');
  const output:string[]=[];
  let removed=0;
  for(let index=0;index<lines.length;index++) {
    output.push(lines[index]);
    if (!tableDivider.test(lines[index].trim())) continue;
    let end=index+1;
    while (end<lines.length && /^\s*\|.*\|/.test(lines[end])) end++;
    const rows=lines.slice(index+1,end);
    const forms=rows.map(row=>compact(row.replace(variable,token=>token.replace(ordinal,'@'))).replace(/^\|\d+\|/,'|@|')).filter(form=>!/^[|.…]+$/.test(form));
    const same=rows.length>=2 && forms.every(form=>form===forms[0]);
    if (same && rows.every(row=>row.match(variable) || !row.replace(/[|\d\s.…]/g,''))) {
      output.push('','撰写规则：按本次实际事项逐项填表，每项一行，不固定行数。');
      removed+=rows.length;
      index=end-1;
    }
  }
  const result=output.join('\n');
  return result.length<=32000?{text:result,removed}:{text,removed:0};
}

export function collapseExamples(text:string) {
  const tables=collapseTables(text);
  let repeated=0;
  let field='';
  const result=tables.text.split('\n').flatMap(line=>{
    const item=line.match(/^\s*\d+[.、．]\s*(\{\{[^{}]+\}\})[：:]\s*(.*)$/);
    if (item && field===item[1] && /^同上(?:逻辑|格式|写法)?(?:[，,]按实际内容展开)?[。.]?$/.test(item[2])) {
      repeated++;
      return repeated===1?['按实际条数依次编号，重复上述写法，不固定数量。']:[];
    }
    field=item?.[1]??'';
    repeated=0;
    return [line];
  }).join('\n');
  return {...tables,text:result.length<=32000?result:tables.text};
}

export async function extractTemplate(samples:Sample[],requirements:string,style:Style,analysis:Analysis,
  send:(message:string)=>Promise<string>,refine:boolean) {
  const raw=templateReply(await send(designRequest(samples,requirements,style,analysis)));
  const {text:first,removed}=samples.length?collapseExamples(raw):{text:raw,removed:0};
  const notice=removed?`已将 ${removed} 行同类占位合并为按需填表规则。`:'';
  const check=inspectTemplate(first,analysis,style);
  if (!refine || !samples.length || !check.issues.length) return {text:first,notice,original:first!==raw?raw:undefined};
  try {
    const revision=collapseExamples(templateReply(await send(designRequest([],requirements,style,analysis,repairDraft(first,check),check.issues))));
    const revised=revision.text;
    const next=inspectTemplate(revised,analysis,style);
    const lostTable=analysis.tables>0 && first.split('\n').some(line=>tableDivider.test(line.trim())) &&
      !revised.split('\n').some(line=>tableDivider.test(line.trim()));
    const improved=next.issues.length<check.issues.length ||
      (next.issues.length===check.issues.length && revised.length<first.length*0.85);
    if (!improved || next.issues.some(issue=>!check.issues.includes(issue)) || next.carry.length>check.carry.length || lostTable || revised.length<Math.min(first.length,60))
      return {text:first,notice:notice+'二次精炼未明显改善或可能遗漏结构，已保留初稿。',original:first!==raw?raw:undefined};
    return {text:revised,original:raw,notice:notice+'已精炼一次，可还原初稿。'};
  } catch {
    return {text:first,notice:notice+'二次精炼未完成，已保留初稿。可稍后手动精简。',original:first!==raw?raw:undefined};
  }
}
