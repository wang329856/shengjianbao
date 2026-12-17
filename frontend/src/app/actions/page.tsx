'use client';
import {useEffect,useState} from 'react';
import {useRouter} from 'next/navigation';
import {invoke} from '@tauri-apps/api/core';
import {toast} from 'sonner';
import {useLibrary} from '@/components/Notebooks';
import {useSidebar} from '@/components/Sidebar/SidebarProvider';
import {TaskFields,TaskMeta} from '@/components/ProjectDigest';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {kinds,type Entry,type Kind} from '@/lib/topic-memory';
import {dateLabel} from '@/lib/topic-insights';
import {readBoard,filterActions,type ActionRow} from '@/lib/action-board';

const tabs=[['task','待办'],['urgent','临期与逾期'],['decision','决策'],['question','待确认'],['archived','完成与归档']];
const field='min-w-0 rounded-lg border bg-background px-3 py-2 text-sm';
type Draft={topic:string;entry:Entry;original?:ActionRow};
export default function ActionsPage(){
  const {topics,ready}=useLibrary();
  const router=useRouter();
  const {setCurrentMeeting}=useSidebar();
  const [rows,setRows]=useState<ActionRow[]>([]);
  const [scope,setScope]=useState('');
  const [kind,setKind]=useState('task');
  const [query,setQuery]=useState('');
  const [draft,edit]=useState<Draft>();
  const [busy,setBusy]=useState(false);
  const [version,reload]=useState(0);
  const [status,setStatus]=useState('正在整理…');
  useEffect(()=>{
    let active=true;
    if(!ready)return;
    setStatus('正在整理…');
    readBoard(topics).then(data=>{if(active){setRows(data);setStatus('');}}).catch(()=>{if(active)setStatus('读取失败，点击重试');});
    return ()=>{active=false;};
  },[topics,ready,version]);
  const visible=filterActions(rows,scope,kind,query);
  async function save(topic:string,change:object){
    if(busy)return;
    setBusy(true);
    try{
      await invoke('topic_memory',{topic,change});
      edit(undefined);reload(value=>value+1);
      window.dispatchEvent(new CustomEvent('topic-memory-changed',{detail:topic}));
      toast.success('已同步专题记忆');
    }catch(error){toast.error(String(error));reload(value=>value+1);}
    finally{setBusy(false);}
  }
  function update(row:ActionRow,entry:Entry,archived=row.archived,pinned=row.pinned){
    return save(row.topic,{action:'Edit',id:row.id,revision:row.revision,entry,archived,pinned});
  }
  function submit(item:Draft){
    const {entry,original,topic}=item;
    const data={kind:entry.kind,body:entry.body.trim(),owner:entry.kind==='task'?entry.owner?.trim()||null:null,due:entry.kind==='task'?entry.due||null:null};
    if(original)return update(original,data);
    return save(topic,{action:'Add',entries:[data],source:null});
  }
  const options=topics.map(topic=><option key={topic.id} value={topic.id}>{topic.name}</option>);
  return <main className="glass-panel h-full overflow-y-auto rounded-2xl px-4 py-7 sm:px-10"><div className="mx-auto max-w-5xl space-y-5 pb-28">
    <header className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">任务与决策</h1>
      <Button disabled={busy} onClick={()=>topics.length?edit({topic:scope||topics[0].id,entry:{kind:kind==='decision'||kind==='question'?kind:'task',body:''}}):router.push('/library')}>{topics.length?'新建事项':'先到笔记库创建专题'}</Button>
    </header>
    <div className="flex flex-wrap gap-2"><input aria-label="搜索事项" className={field+' flex-1'} value={query} placeholder="搜索负责人、内容或来源会议" onChange={event=>setQuery(event.target.value)}/>
      <select aria-label="筛选专题" value={scope} onChange={event=>setScope(event.target.value)} className={field}><option value="">全部专题</option>{options}</select></div>
    <div className="flex flex-wrap gap-2">{tabs.map(([id,label])=><button key={id} className="rounded-full bg-muted px-3 py-2 text-xs aria-pressed:bg-primary aria-pressed:text-primary-foreground" aria-pressed={kind===id} onClick={()=>setKind(id)}>{label} · {filterActions(rows,scope,id,query).length}</button>)}</div>
    {status?<button onClick={()=>reload(value=>value+1)}>{status}</button>:!visible.length?<p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">暂无匹配事项。可从专题纪要提取，或在此新建。</p>:visible.map(row=><article key={row.id} className="space-y-3 rounded-2xl border bg-background/80 p-4">
      <div className="flex flex-wrap gap-2 text-xs text-muted-foreground"><strong className="text-primary">{row.pinned?'置顶 · ':''}{kinds[row.kind]} · {row.name}</strong>{dateLabel(row.date||row.updated)}
        {row.source && <button className="max-w-full truncate underline" onClick={()=>{if(row.source){setCurrentMeeting({id:row.source,title:row.title||'来源会议'});router.push('/meeting-details?id='+encodeURIComponent(row.source));}}}>{row.title||'来源会议'} ↗</button>}</div>
      <p className="whitespace-pre-wrap break-words font-medium">{row.body}</p>
      {!row.archived?<TaskMeta item={row}/>:<p className="text-xs">{row.owner} {row.due}</p>}
      <fieldset disabled={busy} className="flex flex-wrap items-center gap-3 text-xs text-primary">
        <Button size="sm" variant="outline" onClick={()=>void update(row,row,!row.archived,false)}>{row.archived?'恢复':row.kind==='task'?'标记完成':'归档'}</Button>
        <button onClick={()=>edit({topic:row.topic,entry:row,original:row})}>编辑</button>
        {!row.archived && <button onClick={()=>void update(row,row,false,!row.pinned)}>{row.pinned?'取消置顶':'置顶'}</button>}
        {row.kind==='task'&&!row.archived && <button onClick={()=>edit({topic:row.topic,entry:row,original:row})}>改派 / 调期</button>}
        {row.kind==='question'&&!row.archived && <button onClick={()=>edit({topic:row.topic,entry:{...row,kind:'decision'},original:row})}>转为决策</button>}
        {row.kind==='decision'&&!row.archived && <button onClick={()=>edit({topic:row.topic,entry:{kind:'task',body:'落实：'+row.body},original:undefined})}>新增跟进任务</button>}
        {row.archived && <button className="text-destructive" onClick={()=>{if(window.confirm('永久删除此事项？不会删除来源会议。'))void save(row.topic,{action:'Delete',id:row.id,revision:row.revision});}}>删除</button>}
      </fieldset>
    </article>)}
    <Dialog open={!!draft} onOpenChange={value=>{if(!value&&!busy)edit(undefined);}}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogTitle>{draft?.original?'编辑事项':'新建事项'}</DialogTitle><DialogDescription>保存后同步到专题、项目概览和会前简报，不会修改来源纪要。</DialogDescription>
      {draft && <fieldset disabled={busy} className="grid min-w-0 gap-3">
        <select aria-label="事项专题" disabled={!!draft.original} className={field} value={draft.topic} onChange={event=>edit({...draft,topic:event.target.value})}>{options}</select>
        <select aria-label="事项类别" className={field} value={draft.entry.kind} onChange={event=>edit({...draft,entry:{...draft.entry,kind:event.target.value as Kind}})}><option value="task">待办</option><option value="decision">决策</option><option value="question">待确认</option></select>
        <textarea aria-label="事项内容" rows={4} maxLength={320} className={field} value={draft.entry.body} onChange={event=>edit({...draft,entry:{...draft.entry,body:event.target.value}})}/>
        <TaskFields item={draft.entry} change={patch=>edit({...draft,entry:{...draft.entry,...patch}})}/>
        <Button disabled={!draft.entry.body.trim() || draft.entry.body.length>320} onClick={()=>void submit(draft)}>保存事项</Button>
      </fieldset>}
    </DialogContent></Dialog>
  </div></main>;
}
