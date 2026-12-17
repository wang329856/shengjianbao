'use client';

import {useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {invoke} from '@tauri-apps/api/core';
import {AudioLines,BookOpen,FileText,LayoutGrid,List,Pencil,Search,Trash2,X} from 'lucide-react';
import {toast} from 'sonner';
import {useLibrary,useTopicBrowser} from '@/components/Notebooks';
import {useSidebar,type CurrentMeeting} from '@/components/Sidebar/SidebarProvider';
import {Button} from '@/components/ui/button';
import {Dialog,DialogTitle,DialogContent,DialogDescription} from '@/components/ui/dialog';
import {groupMeetingsByTime,formatMeetingFullTime,parseMeetingDate} from '@/lib/meeting-time';
import {ProjectDigest} from '@/components/ProjectDigest';
import type {Memory} from '@/lib/topic-memory';

type LibraryPosition={query:string;source:string;filter:string;page:number;grid:boolean;top:number;left:number;expanded:string[]};
let savedPosition:LibraryPosition|undefined;

type Hit={id:string;matchContext:string};
const control='rounded-lg border bg-background px-2 py-1.5 text-xs';
const noteOnly=(item:CurrentMeeting)=>item.id.startsWith('minutes-');

function ProjectBrief({topic}:{topic:string}) {
  const [rows,setRows]=useState<Memory[]>([]);
  useEffect(()=>{
    let request=0;
    const load=()=>{
      const token=++request;
      invoke<Memory[]>('topic_memory',{topic,change:null}).then(data=>{
        if(request===token) setRows(data??[]);
      }).catch(()=>{if(request===token)setRows([]);});
    };
    const saved=(event:Event)=>{
      const detail=(event as CustomEvent<{topic:string;rows:Memory[]}>).detail;
      if(detail.topic===topic && Array.isArray(detail.rows)){request++;setRows(detail.rows);}
    };
    load();window.addEventListener('topic-memory-changed',load);window.addEventListener('project-items-saved',saved);
    return ()=>{request++;window.removeEventListener('topic-memory-changed',load);window.removeEventListener('project-items-saved',saved);};
  },[topic]);
  return <ProjectDigest rows={rows} topic={topic}/>;
}

export default function LibraryPage() {
  const router=useRouter();
  const {meetings,setCurrentMeeting,refetchMeetings}=useSidebar();
  const [position]=useState(()=>typeof window!=='undefined' && !new URLSearchParams(location.search).has('import')?savedPosition:undefined);
  const root=useRef<HTMLDivElement>(null);
  const browser=useTopicBrowser(()=>router.push('/'),position?.filter);
  const {topics,links,ready}=useLibrary();
  const [query,setQuery]=useState(position?.query??'');
  const [hits,setHits]=useState<Map<string,string>>(new Map());
  const [searching,setSearching]=useState(false);
  const [failed,setFailed]=useState(false);
  const [source,setSource]=useState(position?.source??'all');
  const [grid,setGrid]=useState(position?.grid??false);
  const [page,setPage]=useState(position?.page??0);
  const [previews,setPreviews]=useState<Record<string,string>>({});
  const [action,setAction]=useState<{item:CurrentMeeting;remove:boolean}|null>(null);
  const [title,setTitle]=useState('');
  const [busy,setBusy]=useState(false);
  const search=useRef<HTMLInputElement>(null);
  const keyword=query.trim().toLowerCase();
  const filtered=meetings.filter(item=>browser.match(item) && (source==='all'||noteOnly(item)===(source==='minutes')) &&
    (!keyword||item.title.toLowerCase().includes(keyword)||hits.has(item.id)));
  const last=Math.max(0,Math.ceil(filtered.length/48)-1);
  const current=Math.min(page,last);
  const shown=filtered.slice(current*48,current*48+48);
  const ids=JSON.stringify(shown.map(item=>item.id));
  useEffect(()=>{
    const focus=()=>{search.current?.focus();search.current?.select();};
    if(new URLSearchParams(location.search).has('search')) focus();
    if(!position)try {setGrid(localStorage.getItem('shengjian.library.view')==='grid');} catch {}
    window.addEventListener('focus-library-search',focus);
    return ()=>window.removeEventListener('focus-library-search',focus);
  },[]);
  const scope=JSON.stringify([keyword,source,browser.filter]);
  const previousScope=useRef(scope);
  const restoring=useRef(!!position);
  useEffect(()=>{
    if(scope!==previousScope.current){restoring.current=false;setPage(0);previousScope.current=scope;}
  },[scope]);
  useEffect(()=>{
    if(!restoring.current||!position||!ready||searching||!meetings.length||!root.current)return;
    const container=root.current;
    const content=container.firstElementChild!;
    const restore=()=>{
      const strip=container.querySelector('[data-topic-strip]');
      if(strip)strip.scrollLeft=position.left;
      for(const detail of Array.from(container.querySelectorAll('details[data-library-section]'))){
        if(position.expanded.includes(detail.getAttribute('data-library-section')!))detail.setAttribute('open','');
      }
      container.scrollTop=position.top;
    };
    const observer=new ResizeObserver(restore);
    observer.observe(content);
    const stop=()=>{restoring.current=false;observer.disconnect();};
    const frame=requestAnimationFrame(restore);
    const timeout=setTimeout(stop,1800);
    const events=['pointerdown','wheel','keydown','touchstart'];
    events.forEach(name=>container.addEventListener(name,stop));
    return ()=>{clearTimeout(timeout);cancelAnimationFrame(frame);observer.disconnect();events.forEach(name=>container.removeEventListener(name,stop));};
  },[position,ready,searching,meetings.length,ids]);
  function rememberPosition(){
    const container=root.current;
    if(!container)return;
    savedPosition={query,source,page:current,grid,filter:browser.filter,top:container.scrollTop,
      left:container.querySelector('[data-topic-strip]')?.scrollLeft??0,
      expanded:Array.from(container.querySelectorAll('details[open][data-library-section]'),item=>item.getAttribute('data-library-section')!)};
  }
  useEffect(()=>{
    let live=true;
    setHits(new Map());setFailed(false);setSearching(!!keyword);
    if(!keyword) return;
    const timer=setTimeout(()=>{
      invoke<Hit[]>('api_search_transcripts',{query:keyword}).then(results=>{
        const map=new Map<string,string>();
        for (const hit of results) if(!map.has(hit.id)) map.set(hit.id,hit.matchContext);
        if(live)setHits(map);
      }).catch(()=>{if(live)setFailed(true);}).finally(()=>{if(live)setSearching(false);});
    },220);
    return ()=>{live=false;clearTimeout(timer);};
  },[keyword,meetings]);
  useEffect(()=>{
    let live=true;
    if(ids!=='[]') invoke<Record<string,string>>('library_previews',{ids:JSON.parse(ids)}).then(data=>{
      if(live)setPreviews(data??{});
    }).catch(()=>{if(live)setPreviews({});});
    return ()=>{live=false;};
  },[ids]);
  function changeView(cards:boolean) {
    setGrid(cards);
    try {localStorage.setItem('shengjian.library.view',cards?'grid':'list');} catch {}
  }
  async function confirm() {
    if(!action||busy)return;
    setBusy(true);
    try {
      const meetingId=action.item.id;
      if(action.remove) await invoke('api_delete_meeting',{meetingId});
      else await invoke('api_save_meeting_title',{meetingId,title:title.trim()});
      await refetchMeetings();setAction(null);
      window.dispatchEvent(new Event('topic-memory-changed'));
      toast.success(action.remove?'笔记已删除':'标题已更新');
    } catch(reason){toast.error(String(reason));} finally {setBusy(false);}
  }
  function note(item:CurrentMeeting) {
    const imported=noteOnly(item);
    const topic=topics.find(entry=>entry.id===links[item.id]);
    const snippet=(hits.get(item.id)||previews[item.id]||'').replace(/[#*_~|>]+/g,' ').replace(/\s+/g,' ').trim();
    const checked=browser.selected?.includes(item.id);
    const Icon=imported?FileText:AudioLines;
    return <article key={item.id} draggable={!browser.selected} onDragStart={event=>event.dataTransfer.setData('application/x-meeting',item.id)}
      className={'group relative min-w-0 transition-colors hover:bg-muted/50 '+(grid?'rounded-2xl border bg-card p-4 shadow-sm':'border-b border-border/60 px-2 py-4')+(checked?' bg-primary/10 ring-1 ring-primary':'')}>
      <button className="focus-ring block w-full min-w-0 rounded-lg text-left" aria-pressed={browser.selected?checked:undefined} onClick={()=>{
        if(browser.selected) return browser.toggle(item.id);
        setCurrentMeeting(item);router.push('/meeting-details?id='+encodeURIComponent(item.id));
      }}>
        <div className="flex min-w-0 items-center gap-2 pr-16">
          {browser.selected && <span className="text-primary">{checked?'☑':'☐'}</span>}
          <Icon size={16} className="shrink-0 text-primary"/><h3 title={item.title} className="truncate text-[15px] font-semibold">{item.title}</h3>
        </div>
        <p className={'mt-2 break-words text-sm leading-6 text-muted-foreground '+(grid?'line-clamp-3 min-h-[4.5rem]':'line-clamp-2')}>{snippet||'打开查看笔记'}</p>
        <div className="mt-3 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <span className="max-w-[45%] truncate rounded-md bg-secondary px-2 py-1">{topic?.name||'未归类'}</span>
          <span className="shrink-0">{imported?'历史纪要':'转写'}</span>
          <span className="ml-auto truncate">{imported?parseMeetingDate(item.created_at)?.toLocaleDateString():formatMeetingFullTime(item.created_at)}</span>
        </div>
      </button>
      {!browser.selected && <div className="absolute right-2 top-3 flex text-muted-foreground">
        <button className="rounded-md p-1.5 hover:bg-secondary" title="重命名" onClick={()=>{setAction({item,remove:false});setTitle(item.title);}}><Pencil size={14}/></button>
        <button className="rounded-md p-1.5 hover:text-destructive" title="删除笔记" onClick={()=>setAction({item,remove:true})}><Trash2 size={14}/></button>
      </div>}
    </article>;
  }
  return <div ref={root} onClickCapture={rememberPosition} className="custom-scrollbar h-full min-w-0 overflow-y-auto"><div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-8 lg:px-12 lg:py-9">
    <header className="flex flex-wrap items-center gap-3"><h1 className="mr-auto text-2xl font-semibold tracking-tight">笔记库</h1>
      <div>{browser.importer}</div><Button size="sm" onClick={()=>router.push('/')}>新会议</Button>
    </header>
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-[1_1_240px] items-center gap-2 rounded-xl border bg-background/80 px-3 py-2 focus-within:ring-2 focus-within:ring-primary/40">
        <Search size={17} className="text-muted-foreground"/><input ref={search} aria-label="搜索笔记" placeholder="搜索标题、转写或历史纪要正文" className="min-w-0 flex-1 bg-transparent text-sm outline-none" value={query} onChange={event=>setQuery(event.target.value)}/>
        {query && <button aria-label="清空搜索" onClick={()=>{setQuery('');search.current?.focus();}}><X size={15}/></button>}
      </div>
      <select className={control} aria-label="笔记来源" value={source} onChange={event=>setSource(event.target.value)}><option value="all">全部来源</option><option value="minutes">历史纪要</option><option value="audio">转写笔记</option></select>
      <div className="flex rounded-lg border bg-muted/40 p-0.5">{[List,LayoutGrid].map((Icon,index)=><button key={index} title={index?'卡片视图':'列表视图'} aria-pressed={grid===!!index} className={'rounded-md px-2 py-1.5 '+(grid===!!index?'bg-background text-primary shadow-sm':'text-muted-foreground')} onClick={()=>changeView(!!index)}><Icon size={16}/></button>)}</div>
    </div>
    {browser.panel}
    {browser.current && !keyword && <ProjectBrief key={browser.current.id} topic={browser.current.id}/>}
    <div role="status" className="text-xs text-muted-foreground">{searching?'正在搜索正文…':failed?'正文搜索不可用，仅显示标题结果':filtered.length+' 篇笔记'}</div>
    {!filtered.length && !searching && <div className="rounded-2xl border border-dashed py-14 text-center">
      <BookOpen className="mx-auto mb-4 text-muted-foreground"/><h2 className="font-medium">{meetings.length?'没有符合条件的笔记':'从一份已有的纪要开始'}</h2>
      {meetings.length?<Button variant="link" onClick={()=>{setQuery('');setSource('all');browser.reset();}}>清除筛选</Button>:<p className="mt-2 text-sm text-muted-foreground">点击上方「导入历史纪要」，没有录音也能整理和编辑。</p>}
    </div>}
    {grid?<section aria-label="笔记卡片" className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,290px),1fr))] gap-4">{shown.map(note)}</section>:
      groupMeetingsByTime(shown).map(group=><section key={group.key}><h2 className="mb-2 text-sm font-semibold text-muted-foreground">{group.label}</h2>
        {group.items.map(note)}
      </section>)}
    {last>0 && <div className="flex items-center justify-center gap-3 text-xs"><Button size="sm" disabled={!current} onClick={()=>setPage(current-1)}>上一页</Button>{current+1} / {last+1}<Button size="sm" disabled={current===last} onClick={()=>setPage(current+1)}>下一页</Button></div>}
    <Dialog open={!!action} onOpenChange={open=>{if(!open&&!busy)setAction(null);}}><DialogContent className="grid-cols-[minmax(0,1fr)]">
      <DialogTitle>{action?.remove?'删除笔记？':'重命名笔记'}</DialogTitle>
      <DialogDescription className="break-words">{action?.remove?'将移除「'+action.item.title+'」和关联专题记忆，此操作不可撤销。':'修改笔记库中显示的标题。'}</DialogDescription>
      {!action?.remove && <input autoFocus className={control} aria-label="笔记标题" value={title} maxLength={160} onChange={event=>setTitle(event.target.value)}/>}
      <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={()=>setAction(null)}>取消</Button><Button variant={action?.remove?'destructive':'default'} disabled={busy||(!action?.remove&&!title.trim())} onClick={()=>void confirm()}>{action?.remove?'确认删除':'保存'}</Button></div>
    </DialogContent></Dialog>
  </div></div>;
}
