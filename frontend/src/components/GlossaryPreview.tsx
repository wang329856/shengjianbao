'use client';
import { useState } from 'react';
import {supportsBailianWord, type Glossary} from '@/lib/glossary';

export function WordCounts({list}:{list:Glossary}) {
  return <span className="inline-flex flex-wrap gap-1.5 text-xs tabular-nums">
    {list.groups.map(group=><span key={group.level} className="rounded-md bg-secondary px-1.5 py-0.5 text-secondary-foreground">{group.level} {group.entries.length}</span>)}
  </span>;
}

export function GlossaryPreview({list,topic,exclude,weights=false}:{list:Glossary;topic?:string;exclude?:(word:string)=>void;weights?:boolean}) {
  const [query,search]=useState('');
  const matches=(text:string)=>text.toLowerCase().includes(query.trim().toLowerCase());
  return <div className="space-y-2 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>入选 {list.words.length} / 200 · 本场优先，重复词只计一次</strong>
      <input type="search" aria-label="搜索入选词条" placeholder="搜索词条或误听" className="min-w-0 rounded border bg-background px-2 py-1" value={query} onChange={event=>search(event.target.value)}/>
    </div>
    {list.groups.map(group=><section className="rounded-lg border p-2" key={group.level}>
      <div className="mb-1 flex flex-wrap justify-between gap-1"><strong>{group.level} · {group.entries.length}{group.level==='专题' && `　${topic||'未选择'}`}</strong>
        <span className="text-muted-foreground">{weights?`百炼权重 ${group.weight}`:group.level==='全局'?'所有会议':group.level==='本场'?'仅此会议':'同一专题'}</span></div>
      <div className="flex max-h-24 flex-wrap gap-1 overflow-auto [overflow-wrap:anywhere]">
        {group.entries.filter(entry=>matches(entry.word)||matches(entry.alias)).map(entry=><span className="max-w-full rounded-md bg-secondary px-2 py-1" key={entry.word}>
          {entry.word}{weights && !supportsBailianWord(entry.word) && <strong> · 仅校对</strong>}
          {!weights && list.aliases.some(pair=>pair.after===entry.word) && <span className="text-muted-foreground"> · 常误听为 {entry.alias}</span>}
          {exclude && <button type="button" className="ml-2 text-muted-foreground hover:text-destructive" aria-label={`本场排除${entry.word}`} onClick={()=>exclude(entry.word)}>×</button>}
        </span>)}
        {!group.entries.length && <span className="text-muted-foreground">暂无入选词条</span>}
      </div>
    </section>)}
    {!!list.skipped.length && <div className="flex flex-wrap gap-2">本场已排除：{list.skipped.map(word=><button key={word} disabled={!exclude} className="text-primary" onClick={()=>exclude?.(word)}>{word}{exclude?' ＋恢复':''}</button>)}</div>}
    {!!list.omitted.length && <details className="text-amber-700 dark:text-amber-400"><summary className="cursor-pointer">超限或格式不符，未入选 {list.omitted.length} 个</summary><p className="max-h-24 overflow-auto break-all">{list.omitted.join('、')}</p></details>}
  </div>;
}
