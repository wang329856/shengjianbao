'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { useConfig } from '@/contexts/ConfigContext';
import type { TranscriptSegmentData } from '@/types';
import type { InlineTranscriptChange } from './InlineTranscriptEditor';
import { rememberWord, useLibrary } from './Notebooks';
import { readReview, saveReview } from '@/services/reviewStore';
import { blankReview, checkedNotes, mergeReview, parseReview, replacement, reviewBatch, reviewDelay, reviewPrompt, segmentKey, type ReviewBook, type ReviewRow } from '@/lib/meeting-review';
import { correctedTerm, editCandidate, glossary, parseTerm, splitTerms, type Correction } from '@/lib/glossary';
import { GlossaryPreview, WordCounts } from './GlossaryPreview';

interface ReviewProps {
  id?: string;
  live?: boolean;
  paused?: boolean;
  disabled?: boolean;
  segments: TranscriptSegmentData[];
  onSave:(change:InlineTranscriptChange)=>Promise<void>;
  seek?:(id:string)=>void;
  loading?:boolean;
}

function clock(seconds:number) {
  return `${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`;
}

function CandidateEditor({pair,topic,confirm,dismiss}:{
  pair:Correction;topic?:string;confirm:(value:Correction,topic?:string)=>void;dismiss:()=>void;
}) {
  const [before,setBefore]=useState(pair.before);
  const [after,setAfter]=useState(pair.after);
  const value={before:before.trim(),after:after.trim()};
  const valid=correctedTerm(value.before,value.after)===`${value.before}→${value.after}`;
  const field='min-w-0 flex-1 rounded border bg-background px-2 py-1';
  return <div className="space-y-1 py-1">
    <div className="flex items-center gap-2">
      <input className={field} aria-label="候选误听" maxLength={30} value={before} onChange={event=>setBefore(event.target.value)}/>
      <span>→</span>
      <input className={field} aria-label="候选正确写法" maxLength={30} value={after} onChange={event=>setAfter(event.target.value)}/>
    </div>
    {!valid && <p className="text-destructive">请填写不同的短词，正确写法至少两个字，不含分隔符。</p>}
    <div className="flex flex-wrap gap-2">
      <button className="text-primary disabled:opacity-50" disabled={!valid} onClick={()=>confirm(value)}>本场记住</button>
      {topic && <button className="text-primary disabled:opacity-50" disabled={!valid} onClick={()=>confirm(value,topic)}>本场和专题记住</button>}
      <button onClick={dismiss}>忽略</button>
    </div>
  </div>;
}

export function useMeetingReview({id,live=false,paused=false,disabled=false,segments,onSave,seek,loading}:ReviewProps) {
  const library=useLibrary();
  const {modelConfig,isModelConfigLoading}=useConfig();
  const model=`${modelConfig.provider}:${modelConfig.model}`;
  const owner=id ? `${live?'live':'saved'}:${id}` : '';
  const topic=library.topics.find(item=>item.id===(live?library.recording:library.links[id??'']));
  const [open,setOpen]=useState(false);
  const [ready,setReady]=useState('');
  const [book,setBook]=useState(blankReview);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [risk,setRisk]=useState('all');
  const [permission,authorize]=useState('');
  const [saving,setSaving]=useState(false);
  const [confirmClear,confirm]=useState(false);
  const audio=useRef<AudioContext|null>(null);
  const generation=useRef(0);
  const currentBook=useRef(book);
  const working=useRef(false);
  const list=useMemo(()=>glossary([...(book.learned??[]),book.words].join('\n'),topic?.words??'',library.global,book.excluded),[book.learned,book.words,book.excluded,topic?.words,library.global]);
  const words=list.words;
  const identity=JSON.stringify([owner,model,modelConfig.customOpenAIEndpoint,modelConfig.ollamaEndpoint,isModelConfigLoading,topic?.id,book.words,book.excluded,disabled]);
  const approvedTerms=useRef(new Set<string>());
  const terms=list.selected.map(entry=>JSON.stringify([entry.word,entry.alias]));
  const needsApproval=!!permission && terms.some(term=>!approvedTerms.current.has(term));
  const latest=useRef({identity,segments,paused,needsApproval});
  latest.current={identity,segments,paused,needsApproval};
  const allowed=permission===identity && !needsApproval && !!id && ready===owner && !disabled && !isModelConfigLoading;
  const notes=useMemo(()=>open && !loading && ready===owner ? checkedNotes(book,segments) : [],[open,loading,ready,owner,book,segments]);
  const lastOwner=useRef(owner);
  useEffect(()=>{
    let active=true;
    setReady(''); setOpen(false); setError(''); confirm(false);setRisk('all');
    currentBook.current=blankReview(); setBook(currentBook.current);
    if (id) readReview(id,live).then(saved=>{
      if (!active) return;
      currentBook.current=saved; setBook(saved); setReady(owner);
    }).catch(()=>{if(active)setError('无法读取校对记录，请重新打开会议');});
    return ()=>{active=false;generation.current++;};
  },[id,live,owner]);

  useEffect(()=>{
    generation.current++;
    if (permission && owner===lastOwner.current && !disabled) {
      setError('专题、发送词条或模型已变化。请核对预览后重新允许处理。');
      setOpen(true);
    }
    lastOwner.current=owner;
    authorize('');
  },[identity,needsApproval]);

  useEffect(()=>()=>{
    if (audio.current) void audio.current.close();
    audio.current=null;
  },[owner,paused]);

  function store(next:ReviewBook) {
    if (!id || ready!==owner || latest.current.identity!==identity) return;
    currentBook.current=next; setBook(next);
    void saveReview(id,live,next).catch(()=>toast.warning('校对记录保存失败，请检查本机存储空间'));
  }

  function edited(original:string,text:string) {
    const candidate=editCandidate(original,text);
    if (!candidate) return;
    const snapshot=currentBook.current;
    const same=(item:Correction)=>item.before===candidate.before && item.after===candidate.after;
    const reverse=(item:Correction)=>item.before===candidate.after && item.after===candidate.before;
    const learned=snapshot.learned??[];
    const reversed=learned.includes(`${candidate.after}→${candidate.before}`);
    const candidates=(snapshot.candidates??[]).filter(item=>!same(item) && !reverse(item));
    if (!reversed && !list.aliases.some(same)) candidates.unshift(candidate);
    store({...snapshot,learned:learned.filter(raw=>raw!==`${candidate.after}→${candidate.before}`),candidates:candidates.slice(0,40)});
  }

  async function manualSave(change:InlineTranscriptChange) {
    await onSave(change);
    if (change.splitAt===undefined) edited(change.expectedText,change.text);
  }

  function learn(snapshot:ReviewBook, pair:Correction):ReviewBook {
    const raw=correctedTerm(pair.before,pair.after);
    if (!raw) return snapshot;
    const term=parseTerm(raw)!;
    approvedTerms.current.add(JSON.stringify([term.word,term.alias]));
    const learned=[raw,...(snapshot.learned??[]).filter(item=>parseTerm(item)?.word!==pair.after)].slice(0,100);
    return {...snapshot,learned,candidates:snapshot.candidates?.filter(item=>item.after!==pair.after)};
  }

  const reviews=useMemo(()=>{
    const map=new Map<string,ReviewRow>();
    if (ready!==owner) return map;
    const saved=new Map(book.rows.map(row=>[row.key,row]));
    for (const segment of segments) {
      const row=saved.get(segmentKey(segment));
      if (row && row.original===segment.text && !row.ignored) map.set(segment.id,row);
    }
    return map;
  },[segments,book.rows,ready,owner]);
  const issues=segments.filter(segment=>{
    const row=reviews.get(segment.id);
    return row && row.risk!=='low';
  });

  function stop() {generation.current++;authorize('');}
  async function run() {
    if (!id || disabled || loading || isModelConfigLoading || working.current || saving || ready!==owner || latest.current.identity!==identity || latest.current.needsApproval) return;
    const batch=reviewBatch(latest.current.segments,currentBook.current);
    if (!batch.length) {
      if (!live) authorize('');
      return;
    }
    working.current=true;setBusy(true);setError('');
    const token=generation.current;
    try {
      const last=checkedNotes(currentBook.current,latest.current.segments).at(-1);
      const previous=last && !last.outdated && last.time<=batch[0].timestamp ? last.text : '';
      const message=reviewPrompt(batch,words,previous,list.aliases);
      const reply=await invoke<string>('xiaojian_chat',{message,meetingId:null,reviewModel:model});
      if (token!==generation.current || latest.current.identity!==identity) return;
      const parsed=parseReview(reply,batch);
      const next=mergeReview(currentBook.current,parsed,latest.current.segments);
      if (next!==currentBook.current) store(next);
    } catch(failure) {
      if (token===generation.current) {stop();setError(String(failure).slice(0,240));}
    } finally {working.current=false;setBusy(false);}
  }
  const runRef=useRef(run);
  runRef.current=run;
  useEffect(()=>{
    if (!allowed || loading || busy || saving) return;
    const since=Date.now();
    const timer=setInterval(()=>{
      if (live && Date.now()-since<reviewDelay(reviewBatch(latest.current.segments,currentBook.current),latest.current.paused))return;
      void runRef.current();
    },live?2000:1250);
    return ()=>clearInterval(timer);
  },[allowed,loading,busy,saving,live]);

  async function play(segment:TranscriptSegmentData) {
    if (!live) return seek?.(segment.id);
    if (!paused) return toast.info('请先暂停录音再回听，避免重复录入');
    if (segment.endTime==null) return toast.info('本段暂无时间标记');
    try {
      if (audio.current) void audio.current.close();
      const context=new AudioContext(); audio.current=context;
      const clip=await invoke<ArrayBuffer>('replay_recent',{start:segment.timestamp,end:segment.endTime});
      if (!latest.current.paused || audio.current!==context) return;
      const samples=new Int16Array(clip,4);
      const buffer=context.createBuffer(1,samples.length,new DataView(clip).getUint32(0,true));
      const channel=buffer.getChannelData(0);
      for (let index=0;index<samples.length;index++)channel[index]=samples[index]/32768;
      const node=context.createBufferSource();node.buffer=buffer;node.connect(context.destination);node.start();
      node.onended=()=>{if(audio.current===context){audio.current=null;void context.close();}};
    } catch(failure){toast.error(String(failure));}
  }

  async function accept(segment:TranscriptSegmentData,row:ReviewRow) {
    if (saving || disabled) return;
    setSaving(true);
    try {
      const text=replacement(row,segment.text);
      await onSave({id:segment.id,expectedText:row.original,text});
      const snapshot=currentBook.current;
      const next=learn(snapshot,{before:row.before!,after:row.after!});
      store({...next,rows:snapshot.rows.map(item=>item.key===row.key?{...row,original:text,ignored:true}:item),
        notes:snapshot.notes.map(note=>note.sources?.includes(row.key)?{...note,outdated:true}:note)});
      toast.success(next===snapshot?'已采纳本段修改':'已采纳，已加入本场校对词库');
    } catch(failure){ toast.error(String(failure)); } finally{setSaving(false);}
  }

  const button='rounded-md border bg-background px-2 py-1 hover:bg-secondary disabled:opacity-50';
  const panel=id && <section className="min-w-0 shrink-0 border-b bg-card px-3 py-1.5 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <button className="font-semibold text-primary" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'▾':'▸'} {live?'实时纪要与校对':'AI 校对与纪要草稿'}</button>
      {ready===owner && <button onClick={()=>setOpen(!open)} aria-label="查看本场智能词库"><WordCounts list={list}/>{!!book.candidates?.length && <span className="ml-1 text-primary">待确认 {book.candidates.length}</span>}</button>}
      <span className="text-muted-foreground" role="status">{error?'处理已暂停':ready!==owner?'读取中…':busy?'正在整理…':allowed?'已开启':book.rows.length?`已检查 ${book.rows.length} 段`:'按需开启'}{issues.length>0 && ` · ${issues.length} 条待核对`}</span>
      {allowed && live && !busy && <button className="text-primary" disabled={saving} onClick={()=>void run()}>立即处理</button>}
      {allowed && <button className="ml-auto text-primary" onClick={stop}>停止处理</button>}
    </div>
    {open && <div className="mt-2 max-h-[32vh] space-y-2 overflow-y-auto pr-1 [overflow-wrap:anywhere]">
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {ready===owner && <>
        <details className="rounded-lg border p-2"><summary className="cursor-pointer font-medium text-primary">本场用词与发送预览 · 校对 {words.length} 个</summary>
          <p className="mt-2 text-muted-foreground">{allowed?'停止处理后可编辑。':''}本场用词会随会议保存。会中新词供后续校对使用，不会重启百炼连接。</p>
          {!!book.submitted?.length && <details><summary className="cursor-pointer">录音开始时授权的百炼热词 · {book.submitted.length} 个</summary><p>{book.submitted.join('、')}</p></details>}
          <textarea className="my-1 w-full rounded border bg-background p-2" disabled={busy||allowed||saving} aria-label="本场校对词库" placeholder="每行一个或用逗号、顿号分隔，支持 误听→正确写法" maxLength={2000} value={book.words} onChange={event=>store({...book,words:event.target.value})}/>
          <GlossaryPreview list={list} topic={topic?.name} exclude={busy||allowed||saving?undefined:word=>store({...book,excluded:book.excluded?.includes(word)?book.excluded.filter(item=>item!==word):[...(book.excluded??[]),word]})}/>
        </details>
        {!!book.candidates?.length && <div className="space-y-1 rounded-lg bg-secondary/50 p-2"><strong>从手动修改中发现 · 确认前仅保存在本机</strong>
          <p className="text-muted-foreground">可修正词条范围，不会再次修改原文。</p>
          {book.candidates.map(pair=><CandidateEditor key={JSON.stringify([owner,pair])} pair={pair} topic={topic?.id}
            dismiss={()=>store({...book,candidates:book.candidates?.filter(item=>item!==pair)})}
            confirm={(value,destination)=>{
              store(learn({...book,candidates:book.candidates?.filter(item=>item!==pair)},value));
              if (destination) void rememberWord(destination,`${value.before}→${value.after}`);
            }}/>) }
        </div>}
        {!!book.learned?.length && <div className="rounded-lg border p-2"><strong>本场纠错记忆 · {book.learned.length}</strong>
          {book.learned.map(raw=><div className="mt-1 flex flex-wrap gap-2" key={raw}>{raw}
            {topic && (splitTerms(topic.words).includes(raw)?<span>专题已记住</span>:<button className="text-primary" onClick={()=>void rememberWord(topic.id,raw)}>记入专题</button>)}
            {splitTerms(library.global).includes(raw)?<span>全局已记住</span>:<button className="text-primary" onClick={()=>void rememberWord('',raw)}>记入全局</button>}
            <button onClick={()=>store({...book,learned:book.learned?.filter(item=>item!==raw)})}>移除本场记忆</button>
          </div>)}
        </div>}
        {!allowed && <>
          <p>使用 <strong>{model}</strong> 处理本场定稿、发言人、上批要点、预览词条及误听对照。后续批次也会使用本场新确认的纠错。外部服务或 Agent 可能联网、留存并产生费用。原文仅在采纳后修改。</p>
          <button className={button} disabled={busy || disabled || isModelConfigLoading || !library.ready || loading || (!live && !segments.length)} onClick={()=>{approvedTerms.current=new Set(terms);authorize(identity);void run();}}>{live?'允许本场自动增量处理':'允许分批处理本场未检查段落'}</button>
        </>}
        {live && <p className="text-muted-foreground">暂停录音后可回听最近 3 分钟内的短段。停止录音后，可在会议详情继续检查。</p>}
        <p className="text-muted-foreground">{live?'按新增定稿量约 8–36 秒整理一次。':''}圆点优先显示识别分数；缺分时显示 AI 风险：红高、橙中、绿低。空心表示未评分。</p>
        {!!issues.length && <select className="rounded border bg-background p-1" aria-label="筛选校对疑点" value={risk} onChange={event=>setRisk(event.target.value)}><option value="all">全部疑点</option><option value="high">高风险</option><option value="medium">中风险</option></select>}
        {issues.filter(segment=>risk==='all'||reviews.get(segment.id)?.risk===risk).map(segment=>{
          const row=reviews.get(segment.id)!;
          return <div key={segment.id} className="space-y-1 rounded-lg border p-2">
            <p>{clock(segment.timestamp)} · {row.reason}</p>
            <p className="text-muted-foreground">{segment.text}</p>
            {row.after && <p className="font-medium">{row.before} → {row.after}</p>}
            <div className="flex flex-wrap gap-2 text-primary">
              <button disabled={disabled} onClick={()=>void play(segment)}>回听</button>
              {row.after && <button disabled={saving||disabled} onClick={()=>void accept(segment,row)}>采纳</button>}
              <button disabled={saving} onClick={()=>store({...book,rows:book.rows.map(item=>item.key===row.key?{...item,ignored:true}:item)})}>忽略</button>
              {topic && row.after && <button onClick={()=>void rememberWord(topic.id,correctedTerm(row.before!,row.after!)??row.after!)}>记入专题词库</button>}
            </div>
          </div>;
        })}
        {notes.length>0 && <div className="space-y-1 rounded-lg bg-secondary/50 p-2">
          <div className="flex justify-between"><strong>纪要草稿 · 未核实</strong><button onClick={()=>void navigator.clipboard.writeText(notes.map(note=>(note.outdated?'[原文已变化] ':'')+note.text).join('\n')).then(()=>toast.success('已复制草稿')).catch(()=>toast.error('复制失败'))}>复制</button></div>
          {notes.map(note=><p className="whitespace-pre-wrap" key={note.key}>{clock(note.time)}　{note.outdated && <strong>原文已变化 · </strong>}{note.text}</p>)}
        </div>}
        {!allowed && !busy && !saving && (book.rows.length>0 || book.words || !!book.candidates?.length || !!book.learned?.length || !!book.submitted?.length || !!book.excluded?.length) && <button className="text-muted-foreground" onClick={()=>{
          if(!confirmClear)return confirm(true);
          store(blankReview());confirm(false);
        }}>{confirmClear?'再次点击清除本场校对、草稿和临时用词':'清除校对记录与草稿'}</button>}
      </>}
    </div>}
  </section>;
  return {panel,reviews,open,running:allowed,manualSave,edited,words:ready===owner?words:[]};
}
