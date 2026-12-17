'use client';

import {useEffect,useMemo,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {invoke} from '@tauri-apps/api/core';
import {toast} from 'sonner';
import {BookOpen,Pin} from 'lucide-react';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from './ui/dialog';
import {Button} from './ui/button';
import {useSidebar} from './Sidebar/SidebarProvider';
import {aiCandidates,brief,historyPrompt,identity,kinds,localCandidates,type Entry,type Kind,type Memory,type Candidate} from '@/lib/topic-memory';

import {useTopicAI} from './TopicAI';
import {askTopic,authorizeTopic} from '@/lib/topic-ai';
import {ProjectDigest,TaskFields,TaskMeta} from './ProjectDigest';
import {fromNotes,proposeItems,recommendHistory,summaryText,type SourceNote,type Suggestion} from '@/lib/topic-insights';

type Props={
  summary?:string;
  transcript?:string;
  title?:string;
  date?:string;
  notes?:SourceNote[];
  selected?:string[]|null;
  imported?:string[];
  onImported?:()=>void;
  syncWords?:(id:string,words:string[])=>Promise<boolean>;
  topic:{id:string;name:string};
  meeting?:string;
  model?:string;
  read?:()=>Promise<string>;
  generate?:(context:string)=>Promise<void>;
  remember:(topic:string,word:string)=>Promise<boolean>;
  recap?:boolean;
};
function clean(item:Entry):Entry {
  return {kind:item.kind,body:item.body.trim(),owner:item.kind==='task'?item.owner?.trim()||null:null,due:item.kind==='task'?item.due||null:null};
}
type Change={action:'Batch';items:{source:string;entry:Entry;replaces?:number[]}[]}|{action:'Add';source:string|null;entries:Entry[]}|{action:'Edit';id:number;revision:number;entry:Entry;archived:boolean;pinned:boolean}|{action:'Delete';id:number;revision:number};
const field='min-w-0 rounded-lg border bg-background px-2 py-1.5 text-sm';
const options=Object.entries(kinds).map(([key,label])=><option key={key} value={key}>{label}</option>);
const fetchRows=(topic:string,change?:Change)=>invoke<Memory[]>('topic_memory',{topic,change:change??null});

export function TopicMemory(props:Props) {
  return <MemoryPanel key={JSON.stringify([props.topic.id,props.meeting,props.model])} {...props}/>;
}

function MemoryPanel({topic,meeting,model,read,generate,remember,recap,summary,transcript,title,date,notes,selected,imported,onImported,syncWords}:Props) {
  const router=useRouter();
  const {setCurrentMeeting}=useSidebar();
  const [open,show]=useState(false);
  const aiChoice=useTopicAI(open || !!notes);
  const [rows,setRows]=useState<Memory[]>([]);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [query,search]=useState('');
  const [filter,choose]=useState('');
  const [draft,edit]=useState<{entry:Entry;original?:Memory}|null>(null);
  const [proposals,propose]=useState<Suggestion[]>([]);
  const [picked,pick]=useState<number[]>([]);
  const [background,select]=useState<Memory[]>([]);
  const [source,setSource]=useState('');
  const [loaded,setLoaded]=useState(false);
  const [limit,setLimit]=useState(20);
  const live=useRef(true);
  const latest=useRef(0);
  const locked=useRef(false);
  const [linkWords,setLinkWords]=useState(true);
  const [report,setReport]=useState('');
  const active=brief(rows);
  const automatic=useMemo(()=>meeting && summary && loaded?fromNotes([{id:meeting,title:title??'',created_at:date,text:summary}],rows):[],[meeting,summary,loaded,title,date,rows]);
  const recommended=useMemo(()=>meeting && transcript?recommendHistory(rows,meeting,transcript,date):[],[meeting,transcript,date,rows]);
  const preferred=new Set(recommended.map(row=>row.id));
  const chosen=notes?.filter(note=>!selected || selected.includes(note.id))??[];
  const fresh=notes?.filter(note=>imported?.includes(note.id))??[];
  const terms=[...new Set(picked.map(index=>proposals[index]).filter(Boolean).map(item=>item.kind==='term'?item.body.trim():item.kind==='task'?item.owner?.trim():null).filter((word):word is string=>!!word && /^[\p{L}][\p{L}\p{N} .+#_-]{1,29}$/u.test(word)))];
  function review(items:Suggestion[]){
    propose(items);pick(items.flatMap((item,index)=>item.similar||item.nearby?[]:[index]));
  }
  function revise(index:number,patch:Partial<Suggestion>){
    propose(proposals.map((item,position)=>position===index?{...item,...patch}:item));
  }
  const visible=(filter==='archived'?rows.filter(row=>row.archived):active.filter(row=>!filter || row.kind===filter))
    .filter(row=>(row.body+' '+(row.owner??'')+' '+(row.title??'')).toLowerCase().includes(query.toLowerCase().trim()))
    .sort((left,right)=>Number(preferred.has(right.id))-Number(preferred.has(left.id)));
  useEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  useEffect(()=>{
    if (!open && !recap && !meeting) return;
    async function refresh() {
      const request=++latest.current;
      try {
        const data=await fetchRows(topic.id);
        if(live.current && request===latest.current) {setRows(data??[]);setLoaded(true);setError('');}
      } catch {if(live.current && request===latest.current) setError('无法读取专题记忆，请重新打开。');}
    }
    const changed=(event:Event)=>{if((event as CustomEvent).detail===topic.id) void refresh();};
    void refresh();
    window.addEventListener('topic-memory-changed',changed);
    return ()=>{latest.current++;window.removeEventListener('topic-memory-changed',changed);};
  },[open,recap,topic.id,meeting]);
  function close() {
    if (busy || ((draft || proposals.length>0) && !window.confirm('放弃未保存的记忆草稿？'))) return;
    show(false);setReport('');edit(null);propose([]);pick([]);select([]);setSource('');setError('');choose('');search('');setLimit(20);
  }
  async function work(label:string,operation:()=>Promise<void>) {
    if (locked.current) return;
    locked.current=true;setBusy(label);setError('');
    try {await operation();} catch(failure){setError(String(failure).slice(0,220));}
    finally {locked.current=false;setBusy('');}
  }
  async function save(change:Change) {
    const data=await fetchRows(topic.id,change);
    if (!live.current) return;
    latest.current++;setRows(data);edit(null);select([]);
    if(change.action==='Add' || change.action==='Batch') {propose([]);pick([]);setSource('');choose('');search('');toast.success('已记入「'+topic.name+'」');}
    window.dispatchEvent(new CustomEvent('topic-memory-changed',{detail:topic.id}));
  }
  function update(row:Memory,entry:Entry,archived=row.archived,pinned=row.pinned) {
    return save({action:'Edit',id:row.id,revision:row.revision,entry:clean(entry),archived,pinned});
  }
  async function scan(ai:boolean) {
    if(!read) return;
    const text=source || (await read()).trim() || summary || '';
    if (!live.current) return;
    if (!text) throw Error('未读到正文，可粘贴纪要节选或手动添加。');
    setSource(text);
    let items:Candidate[];
    if (ai) {
      if(!authorizeTopic(aiChoice.model,text.length+' 字当前纪要'))return;
      const reply=await askTopic('memory',aiChoice.model,{summary:text});
      items=aiCandidates(reply,text,rows);
      if(!items.length){items=localCandidates(text,rows);setReport('模型没有返回可核对的新候选，以下为本机规则补充。');}
      else setReport('AI 提取 · '+aiChoice.model+' · 核对原文后再保存');
    } else items=localCandidates(text,rows);
    review(proposeItems({id:meeting!,title:title??'',created_at:date},items,rows));
    if (!items.length) toast.info('没有新的可核对候选，可调整节选或手动添加。');
  }
  async function batch(targets:SourceNote[],ai=false) {
    show(true);setReport('');
    const current=await fetchRows(topic.id);
    const texts:(SourceNote & {text:string})[]=[];
    let failed=0;
    for(const note of targets){
      if(!live.current)return;
      setBusy('正在本机整理 '+(texts.length+failed+1)+' / '+targets.length);
      try {
        const result=await invoke<{data:unknown;status:string}>('api_get_summary',{meetingId:note.id});
        const text=result?.status==='completed'?summaryText(result.data):'';
        if(text)texts.push({...note,text});else failed++;
      } catch {failed++;}
    }
    if(!live.current)return;
    setRows(current);setLoaded(true);
    let suggestions:Suggestion[]=[];
    let fallback=0;
    if(ai && texts.length){
      if(!authorizeTopic(aiChoice.model,texts.length+' 份纪要，共 '+texts.reduce((total,note)=>total+note.text.length,0)+' 字，逐份提取，最多 '+texts.length+' 次请求'))return;
      for(const [index,note] of texts.entries()){
        if(!live.current)return;
        setBusy('AI 提取 '+(index+1)+' / '+texts.length);
        let candidates:Candidate[]=[];
        try{
          const reply=await askTopic('memory',aiChoice.model,{summary:note.text});
          candidates=aiCandidates(reply,note.text,current);
        }catch{}
        if(!candidates.length){fallback++;candidates=localCandidates(note.text,current);}
        suggestions.push(...proposeItems(note,candidates,current,suggestions));
      }
    }else suggestions=fromNotes(texts,current);
    review(suggestions);
    setReport((ai?'AI 批量提取 · '+fallback+' 份无有效结果，已用规则补充。共分析 ':'已在本机分析 ')+texts.length+' 份，跳过 '+failed+' 份无正文或读取失败的笔记。去重后 '+suggestions.length+' 条候选。');
    if(!failed)onImported?.();
  }
  async function useHistory() {
    if (!generate || !meeting) return;
    const current=await fetchRows(topic.id);
    if (!live.current) return;
    if (background.some(item=>!current.some(row=>row.id===item.id && row.revision===item.revision && !row.archived))) {
      setRows(current);select([]);throw Error('记忆已变更，请重新选择');
    }
    const context=historyPrompt(background,meeting);
    if(!window.confirm('仅本次将以下历史背景与本场原文发送至 '+model+' 生成纪要，可能产生费用。\n\n'+background.map(item=>[kinds[item.kind]+'：'+item.body,item.owner,item.due].filter(Boolean).join(' · ')).join('\n'))) return;
    select([]);show(false);setSource('');await generate(context);
  }
  const button='rounded px-1 py-0.5 text-xs text-primary hover:bg-secondary disabled:opacity-50';
  const writing=!!draft || !!proposals.length;
  return <>
    <button type="button" className="inline-flex min-w-0 items-center gap-1 rounded-lg border bg-background px-2 py-1 text-xs hover:bg-secondary" onClick={()=>show(true)}>
      <BookOpen size={14}/>{recap?'会前回顾':'专题记忆'}{recap && loaded && ' · '+active.length}
    </button>
    {!!automatic.length && <button className={button} onClick={()=>{review(automatic);show(true);}}>核对 {automatic.length} 条新记忆</button>}
    {generate && !!recommended.length && <button className={button} onClick={()=>{select(recommended);show(true);}}>推荐引用 {recommended.length} 条</button>}
    {!!chosen.length && <button className={button} disabled={!!busy || (!!selected && chosen.length>20)} onClick={()=>void work('读取中',()=>batch(chosen.slice().sort((left,right)=>(right.created_at??'').localeCompare(left.created_at??'')).slice(0,20)))}>
      {selected?'分析选中 '+chosen.length+' 份（限 20）':'从最近 '+Math.min(chosen.length,20)+' 份纪要建立记忆'}</button>}
    {fresh.length>1 && <button className={button} onClick={()=>void work('本机筛选中',()=>batch(fresh))}>整理刚导入的 {fresh.length} 份纪要</button>}
    <Dialog open={open} onOpenChange={value=>{if(!value)close();}}><DialogContent className="max-h-[88vh] max-w-2xl grid-cols-[minmax(0,1fr)] overflow-y-auto">
      <DialogTitle className="break-words pr-6">{recap?'会前回顾':'专题记忆'} · {topic.name}</DialogTitle>
      <DialogDescription>仅本专题可见，保存在本机。置顶优先，已完成或归档的内容不参与回顾。删除专题或来源会议会清理关联记忆。</DialogDescription>
      <fieldset disabled={!!busy || !loaded} className="min-w-0 space-y-3 text-sm">
        {!writing && (read || notes) && <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/60 p-3">
          {aiChoice.picker}
          {read && <Button size="sm" disabled={!aiChoice.model} onClick={()=>void work('AI 提取中',()=>scan(true))}>AI 提取本场记忆</Button>}
          {!!chosen.length && <Button size="sm" disabled={!aiChoice.model || (!!selected && chosen.length>20)} onClick={()=>void work('读取中',()=>batch(chosen.slice().sort((left,right)=>(right.created_at??'').localeCompare(left.created_at??'')).slice(0,20),true))}>AI 批量提取 {Math.min(chosen.length,20)} 份</Button>}
          <p className="text-xs text-muted-foreground">内置模型在本机运行。使用已配置的外部服务或 Agent 前将单独确认。模型选择不改变正式纪要配置。</p>
        </div>}
        {recap && !writing && <ProjectDigest rows={rows} recap/>}
        {report && <p role="status" className="text-xs text-muted-foreground">{report}</p>}
        {!writing && <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={()=>edit({entry:{kind:'background',body:''}})}>手动添加</Button>
          {read && <Button size="sm" onClick={()=>void work('本机筛选中',()=>scan(false))}>从纪要筛选</Button>}
          {read && <button className={button} onClick={()=>void work('读取中',async()=>setSource(await read()))}>读取当前纪要</button>}
        </div>}
        {read && !writing && <details open={!!source} className="space-y-2 rounded-lg border p-2"><summary className="cursor-pointer text-xs">核对节选 / AI 提取（可选）</summary>
          <textarea aria-label="记忆提取原文" className={field+' w-full'} rows={5} value={source} onChange={event=>setSource(event.target.value)} placeholder="可粘贴脱敏节选，修改不影响原纪要。"/>
          <Button size="sm" variant="outline" disabled={!source.trim()||!aiChoice.model} onClick={()=>void work('提取中',()=>scan(true))}>发送预览文字给 AI 提取</Button>
          <p className="text-xs text-muted-foreground">{aiChoice.model} · 每次最多 12 条，只接收附有原文摘录的候选。</p>
        </details>}
        {draft && <div className="space-y-2 rounded-lg border p-3">
          <select className={field} aria-label="记忆类型" value={draft.entry.kind} onChange={event=>edit({...draft,entry:{...draft.entry,kind:event.target.value as Kind}})}>{options}</select>
          <textarea autoFocus className={field+' w-full'} rows={3} aria-label="记忆内容" maxLength={320} value={draft.entry.body} onChange={event=>edit({...draft,entry:{...draft.entry,body:event.target.value}})} placeholder="一条记忆写一件事，例如：接口联调由顾言负责。"/>
          <TaskFields item={draft.entry} change={patch=>edit({...draft,entry:{...draft.entry,...patch}})}/>
          <div className="flex gap-2"><Button size="sm" disabled={!draft.entry.body.trim()} onClick={()=>void work('保存中',()=>draft.original?update(draft.original,draft.entry):save({action:'Add',source:meeting??null,entries:[clean(draft.entry)]}))}>保存记忆</Button>
          <Button size="sm" variant="outline" onClick={()=>edit(null)}>取消</Button></div>
        </div>}
        {!!proposals.length && <div className="space-y-2">
          <p className="text-xs">已预选不重复的新内容。请核对摘录、负责人和推算日期，确认后才写入。</p>
          <button className={button} onClick={()=>picked.length?pick([]):review(proposals)}>{picked.length?'清空选择':'选中无重复项'}</button>
          {proposals.map((item,index)=><div key={index} className="space-y-1 rounded-lg border p-2">
            <p className="text-xs text-muted-foreground">{item.title}</p>
            <label><input type="checkbox" checked={picked.includes(index)} onChange={event=>pick(event.target.checked?[...picked,index]:picked.filter(value=>value!==index))}/> 记住 </label>
            <select aria-label="候选类别" className={field} value={item.kind} onChange={event=>revise(index,{kind:event.target.value as Kind,merge:false})}>{options}</select>
            <textarea aria-label="候选内容" className={field+' w-full'} rows={2} maxLength={320} value={item.body} onChange={event=>propose(proposals.map((entry,position)=>position===index?{...entry,body:event.target.value}:entry))}/>
            <TaskFields item={item} change={patch=>revise(index,patch)}/>
            {item.similar && item.kind===item.similar.kind?<div className="rounded-lg bg-accent p-2 text-xs">
              疑似重复 · {item.similar.body}
              <label className="block"><input type="checkbox" checked={!!item.merge} onChange={event=>{
                revise(index,{merge:event.target.checked});
                if(event.target.checked && !picked.includes(index))pick([...picked,index]);
              }}/> 合并为上方内容，旧条目保留在归档（不合并可单独记住）</label>
            </div>:item.nearby && <p className="text-xs text-primary">与本批候选相似，建议只保留一条：{item.nearby}</p>}
            <p className="break-words text-xs text-muted-foreground">摘录：{item.quote}</p>
          </div>)}
          {syncWords && !!terms.length && <label className="block text-xs"><input type="checkbox" checked={linkWords} onChange={event=>setLinkWords(event.target.checked)}/> 同步到专题词库：{terms.join('、')}（不改全局词库，发送热词仍需授权）</label>}
          <div className="flex flex-wrap gap-2"><Button size="sm" disabled={!picked.length} onClick={()=>void work('保存中',async()=>{
            const entries=picked.map(index=>clean(proposals[index]));
            const all=[...rows,...entries].map(identity);
            if(entries.some(item=>!item.body) || new Set(all).size!==new Set(rows.map(identity)).size+entries.length) throw Error('请去除空白或重复的候选');
            await save({action:'Batch',items:picked.map((index,position)=>{
              const item=proposals[index];
              return {source:item.source,entry:entries[position],replaces:item.merge && item.similar?[item.similar.id,item.similar.revision]:undefined};
            })});
            if(linkWords && terms.length && syncWords)await syncWords(topic.id,terms);
            setReport('');
          })}>确认记住 {picked.length} 条</Button><Button variant="outline" size="sm" onClick={()=>{propose([]);pick([]);}}>放弃候选</Button></div>
        </div>}
        {!writing && <>
          <div className="flex gap-2"><input className={field+' flex-1'} placeholder="搜索记忆或来源会议" value={query} onChange={event=>{search(event.target.value);setLimit(20);}}/>
            <select aria-label="筛选记忆" className={field} value={filter} onChange={event=>{choose(event.target.value);setLimit(20);}}><option value="">有效 · {active.length}</option>{options}<option value="archived">已归档 / 完成</option></select>
          </div>
          {generate && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">默认生成不引用记忆。最多勾选 6 条作为一次性背景。{recommended.length>0 && <button className={button} onClick={()=>select(recommended)}>采用推荐</button>}
            <Button size="sm" disabled={!background.length} onClick={()=>void work('准备生成',useHistory)}>带入 {background.length} 条并生成</Button></div>}
          {!visible.length && loaded && <p className="py-4 text-center text-muted-foreground">{rows.length?'没有符合条件的记忆':'还没有记忆。可以手动添加，或在本专题的会议纪要中筛选。'}</p>}
          {visible.slice(0,limit).map(row=><article className="space-y-1 rounded-xl border p-3" key={row.id}>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {generate && !row.archived && row.source!==meeting && <label><input type="checkbox" checked={background.some(item=>item.id===row.id)} disabled={background.length>=6 && !background.some(item=>item.id===row.id)} onChange={event=>select(event.target.checked?[...background,row]:background.filter(item=>item.id!==row.id))}/> 带入</label>}
              {preferred.has(row.id) && <span className="text-primary">与本场相关</span>}{row.pinned && <Pin size={13}/>}<strong className="text-primary">{kinds[row.kind]}</strong>
              <span>{(row.date||row.updated).slice(0,10)}</span>
              {row.source?<button className="max-w-full truncate underline" onClick={()=>{
                if (!row.source) return;
                close();setCurrentMeeting({id:row.source,title:row.title??'会议'});router.push('/meeting-details?id='+encodeURIComponent(row.source));
              }}>{row.title || '来源会议'} ↗</button>:'手动添加'}
            </div>
            <p className="whitespace-pre-wrap break-words">{row.body}</p>
            {!row.archived && <TaskMeta item={row}/>}
            <div className="flex flex-wrap gap-1">
              {!row.archived && <button className={button} onClick={()=>void work('保存中',()=>update(row,row,false,!row.pinned))}>{row.pinned?'取消置顶':'置顶'}</button>}
              <button className={button} onClick={()=>edit({original:row,entry:clean(row)})}>编辑</button>
              <button className={button} onClick={()=>void work('保存中',()=>update(row,row,!row.archived))}>{row.archived?'恢复':row.kind==='task'?'完成':'归档'}</button>
              {row.kind==='term' && !row.archived && <button className={button} onClick={()=>void work('加入词库',async()=>{await remember(topic.id,row.body);})}>加入专题词库</button>}
              <button className={button+' ml-auto text-destructive'} onClick={()=>{if(window.confirm('永久删除此条记忆？来源会议和已加入的词库不受影响。'))void work('删除中',()=>save({action:'Delete',id:row.id,revision:row.revision}));}}>删除</button>
            </div>
          </article>)}
          {visible.length>limit && <button className={button} onClick={()=>setLimit(limit+20)}>查看更多</button>}
        </>}
      </fieldset>
      {busy && <p role="status">{busy}…</p>}{error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
    </DialogContent></Dialog>
  </>;
}
