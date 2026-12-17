'use client';
import {useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {invoke} from '@tauri-apps/api/core';
import {toast} from 'sonner';
import {ArrowUpRight,CheckCheck,ListTodo,Plus,Search} from 'lucide-react';
import {useLibrary} from '@/components/Notebooks';
import {useSidebar} from '@/components/Sidebar/SidebarProvider';
import {InlineProjectItem} from '@/components/InlineProjectItem';
import {kinds,type Entry,type Memory} from '@/lib/topic-memory';
import {day} from '@/lib/topic-insights';
import {readBoard,filterActions,taskGroups,type ActionRow} from '@/lib/action-board';

const tabs=[['task','待办清单'],['urgent','临期与逾期'],['decision','决议'],['question','待确认'],['archived','完成与归档']];
const field='min-w-0 rounded-lg border bg-background px-3 py-2 text-sm';
export default function ActionsPage(){
  const {topics,ready}=useLibrary();
  const router=useRouter();
  const {setCurrentMeeting}=useSidebar();
  const [rows,setRows]=useState<ActionRow[]>([]);
  const [scope,setScope]=useState('');
  const [kind,setKind]=useState('task');
  const [query,setQuery]=useState('');
  const [draft,setDraft]=useState<{topic:string;entry:Entry;source?:string|null}>();
  const [version,reload]=useState(0);
  const [status,setStatus]=useState('正在整理…');
  const [today,setToday]=useState(()=>day());
  const start=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const timer=setInterval(()=>setToday(day()),60000);
    return ()=>clearInterval(timer);
  },[]);
  useEffect(()=>{
    let active=true;
    if(!ready)return;
    setStatus('正在整理…');
    readBoard(topics).then(data=>{if(active){setRows(data);setStatus('');}}).catch(()=>{if(active)setStatus('读取失败，点击重试');});
    const saved=(event:Event)=>{
      const {topic,rows:next}=(event as CustomEvent<{topic:string;rows:Memory[]}>).detail;
      const name=topics.find(item=>item.id===topic)?.name;
      if(name&&Array.isArray(next))setRows(old=>[...old.filter(row=>row.topic!==topic),...next.map(row=>({...row,topic,name}))]);
    };
    window.addEventListener('project-items-saved',saved);
    return ()=>{active=false;window.removeEventListener('project-items-saved',saved);};
  },[topics,ready,version]);
  const list=(tab:string)=>filterActions(rows,scope,tab,query,today);
  const visible=list(kind);
  const tasks=list('task');
  const due=tasks.filter(row=>row.due && row.due<=today).length;
  const completed=list('archived').filter(row=>row.kind==='task').length;
  const isTasks=kind==='task'||kind==='urgent';
  const groups=isTasks?taskGroups(visible,today):[{name:tabs.find(tab=>tab[0]===kind)![1],items:visible}];
  const options=topics.map(topic=><option key={topic.id} value={topic.id}>{topic.name}</option>);
  function create(follow?:ActionRow){
    if(draft)return;
    const category=follow?'task':kind==='decision'||kind==='question'?kind:'task';
    setDraft({topic:follow?.topic||scope||topics[0].id,entry:{kind:category,body:follow?('落实：'+follow.body).slice(0,320):''},source:follow?.source});
    start.current?.scrollIntoView({block:'start'});
  }
  async function remove(row:ActionRow){
    if(!window.confirm('永久删除此事项？不会删除来源会议。'))return;
    try{
      await invoke('topic_memory',{topic:row.topic,change:{action:'Delete',id:row.id,revision:row.revision}});
      setRows(current=>current.filter(item=>item.id!==row.id));
      window.dispatchEvent(new CustomEvent('topic-memory-changed',{detail:row.topic}));
    }catch(reason){toast.error(String(reason));}
  }
  return <main className="glass-panel h-full overflow-y-auto rounded-2xl px-4 py-7 sm:px-10"><div ref={start} className="mx-auto max-w-5xl space-y-5 pb-28">
    <header className="flex flex-wrap items-center gap-3"><div className="mr-auto"><h1 className="flex items-center gap-2 text-2xl font-bold"><ListTodo size={24}/>任务与决策</h1>
      <p className="mt-1 text-xs text-muted-foreground">待办 {tasks.length} 项 · <span className={due?'text-destructive':''}>今天到期或已逾期 {due} 项</span> · 已完成 {completed} 项</p></div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground"><CheckCheck size={15}/><progress className="h-1.5 w-24 accent-primary" value={completed} max={Math.max(1,completed+tasks.length)} aria-label="待办完成进度"/>{completed} / {completed+tasks.length}</div>
    </header>
    <div className="flex flex-wrap gap-2"><label className={'flex flex-[1_1_220px] items-center gap-2 '+field}><Search size={15} className="text-muted-foreground"/><input aria-label="搜索事项" className="min-w-0 flex-1 bg-transparent outline-none" value={query} placeholder="搜索任务、负责人、来源会议" onChange={event=>setQuery(event.target.value)}/></label>
      <select aria-label="筛选专题" value={scope} onChange={event=>setScope(event.target.value)} className={field+' max-w-full'}><option value="">全部专题</option>{options}</select></div>
    <div className="flex flex-wrap gap-1.5">{tabs.map(([id,label])=><button key={id} className="rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-secondary aria-pressed:bg-primary aria-pressed:text-primary-foreground" aria-pressed={kind===id} onClick={()=>setKind(id)}>{label} · {list(id).length}</button>)}</div>
    {!topics.length&&ready?<button className="text-sm text-primary" onClick={()=>router.push('/library')}>先到笔记库创建专题 →</button>:draft?<section className="space-y-2 rounded-xl border border-primary/40 bg-background p-3">
      <InlineProjectItem board topic={draft.topic} initial={draft.entry} source={draft.source} dismiss={()=>setDraft(undefined)}>
        <div className="flex items-center gap-2 text-xs">新增{kinds[draft.entry.kind]}<select aria-label="事项专题" disabled={!!draft.source} value={draft.topic} onChange={event=>setDraft({...draft,topic:event.target.value})} className={field}>{options}</select></div>
      </InlineProjectItem>
    </section>:<button className="flex w-full items-center gap-2 rounded-xl border border-dashed border-primary/40 bg-primary/5 px-4 py-3 text-left text-sm font-medium text-primary hover:bg-primary/10" disabled={!topics.length} onClick={()=>create()}><Plus size={16}/>添加{kind==='decision'?'决议':kind==='question'?'待确认事项':'待办'}</button>}
    {status?<button onClick={()=>reload(value=>value+1)}>{status}</button>:!visible.length?<p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">{query?'没有匹配的事项':isTasks?'当前清单没有待办':'暂无记录'}</p>:groups.map(group=><section key={group.name} className="min-w-0 space-y-2" aria-label={group.name}>
      <h2 className={'text-sm font-semibold '+(group.name==='已逾期'?'text-destructive':group.name==='今天到期'?'text-primary':'')}>{group.name} · {group.items.length}</h2>
      <div className="divide-y rounded-xl border bg-background/80 px-3 sm:px-5">{group.items.map(row=><div key={row.id} className="min-w-0 py-2">
        <InlineProjectItem board row={row} topic={row.topic} follow={draft?undefined:decision=>create({...row,...decision})}/>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span className="max-w-full truncate rounded bg-muted px-1.5 py-0.5">{row.name}</span>
          {row.source&&<button className="inline-flex min-w-0 max-w-full items-center hover:text-primary" onClick={()=>{if(row.source){setCurrentMeeting({id:row.source,title:row.title||'来源会议'});router.push('/meeting-details?id='+encodeURIComponent(row.source));}}}><span className="truncate">{row.title||'来源会议'}</span><ArrowUpRight size={13}/></button>}
          {row.archived&&<button className="ml-auto text-destructive" onClick={()=>void remove(row)}>永久删除</button>}
        </div>
      </div>)}</div>
    </section>)}
  </div></main>;
}
