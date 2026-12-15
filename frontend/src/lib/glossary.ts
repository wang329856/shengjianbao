export type Correction = { before:string; after:string };
export type TermLevel = '本场' | '专题' | '全局';
export type Entry = { word:string; alias:string; level:TermLevel; weight:number };

export function splitTerms(input:string) {
  return [...new Set(input.split(/[\n，,、]/u).map(item=>item.trim()).filter(Boolean))];
}

export function parseTerm(raw:string) {
  const parts=raw.split('→').map(part=>part.trim());
  if (parts.length>2 || parts.some(part=>!part || Array.from(part).length>30)) return null;
  const word=parts.at(-1)!;
  return {word,alias:parts.length===2 && parts[0]!==word ? parts[0] : ''};
}

export function glossary(session:string, topic:string, global:string, excluded:string[]=[]) {
  const selected:Entry[]=[];
  const omitted:string[]=[];
  const skipped:string[]=[];
  const seen=new Set<string>();
  const layers:[TermLevel,string,number][]=[['本场',session,5],['专题',topic,4],['全局',global,3]];
  for (const [level,input,weight] of layers) {
    for (const raw of splitTerms(input)) {
      const term=parseTerm(raw);
      if (!term) {omitted.push(raw);continue;}
      const key=term.word.normalize('NFKC').toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (excluded.includes(term.word)) {skipped.push(term.word);continue;}
      if (selected.length===200) {omitted.push(term.word);continue;}
      selected.push({...term,level,weight});
    }
  }
  const words=selected.map(entry=>entry.word);
  const aliases=selected.filter(entry=>entry.alias && !seen.has(entry.alias.normalize('NFKC').toLowerCase()) && !excluded.includes(entry.alias))
    .map(entry=>({before:entry.alias,after:entry.word}));
  const groups=layers.map(([level,,weight])=>({level,weight,entries:selected.filter(entry=>entry.level===level)}));
  return {selected,omitted,skipped,groups,words,aliases};
}
export type Glossary=ReturnType<typeof glossary>;

export function supportsBailianWord(word:string) {
  return /[^\x00-\x7f]/u.test(word) ? Array.from(word).length<=15 : word.split(/\s+/).length<=7;
}

export function correctedTerm(before:string,after:string) {
  const valid=(word:string)=>/^[\p{L}\p{N}][\p{L}\p{N} .+#_-]{0,29}$/u.test(word) && /\p{L}/u.test(word);
  if (before===after || !valid(after) || after.length<2) return null;
  return valid(before) ? `${before}→${after}` : after;
}

export function editCandidate(original:string, edited:string):Correction|null {
  const previous=Array.from(original.trim());
  const next=Array.from(edited.trim());
  let start=0;
  while (start<previous.length && previous[start]===next[start]) start++;
  let end=0;
  while (end<Math.min(previous.length,next.length)-start && previous.at(-1-end)===next.at(-1-end)) end++;
  const left=previous.slice(start,previous.length-end).join('');
  const right=next.slice(start,next.length-end).join('');
  if (!left || !right || Math.max(left.length,right.length)>10) return null;
  const prefix=previous.slice(0,start).join('');
  const name=prefix.match(/[赵钱孙李周吴郑王冯陈蒋沈韩杨朱秦许何吕张孔曹严金魏陶姜谢邹苏潘马方任袁柳唐罗丁胡林梁刘黄顾徐高郭钟董萧程肖曾彭蔡贾邓郑尹段叶范汪石田崔陆谭夏江杜]{1}[\p{Script=Han}]?$/u)?.[0];
  const adjacent=left.length===1 && right.length===1 && /\p{Script=Han}/u.test(right) ? prefix.match(/\p{Script=Han}$/u)?.[0] : undefined;
  const head=prefix.match(/[A-Za-z0-9_+-]+$/)?.[0] ?? name ?? adjacent ?? (prefix.length===1?prefix:'');
  const suffix=next.slice(next.length-end).join('');
  const tail=suffix.match(/^[A-Za-z0-9_+-]+/)?.[0] ?? (name && name.length===1 && right.length===1 ? suffix.match(/^[\p{Script=Han}](?=负责|参加|发言|，|。|$)/u)?.[0]??'' : '');
  const before=head+left+tail, after=head+right+tail;
  return correctedTerm(before,after) && correctedTerm(after,before) ? {before,after} : null;
}

export function preferTerm(input:string,raw:string) {
  const term=parseTerm(raw);
  if (!term) return input;
  return [raw,...splitTerms(input).filter(item=>parseTerm(item)?.word!==term.word)].join('\n');
}
