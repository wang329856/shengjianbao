'use client';
import {useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {Pin} from 'lucide-react';
import {kinds,type Entry,type Memory} from '@/lib/topic-memory';
import {deadline} from '@/lib/topic-insights';

type Props={topic:string;row?:Memory;initial?:Entry;source?:string|null;dismiss?:()=>void;follow?:(row:Memory)=>void;board?:boolean;children?:ReactNode};
const field='min-w-0 rounded-md border border-transparent bg-transparent px-1 py-0.5 outline-none hover:border-border focus:border-primary/50 focus:bg-background focus:ring-1 focus:ring-primary/20';
const action='rounded px-1 py-1 text-xs text-primary hover:bg-secondary disabled:opacity-50';

export function InlineProjectItem({topic,row,initial,source,dismiss,follow,board=false,children}:Props){
  const [draft,setDraft]=useState<Entry>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const area=useRef<HTMLTextAreaElement>(null);
  const lock=useRef(false);
  const cancel=useRef(false);
  const revision=useRef(row?.revision);
  const item=draft??row??initial!;
  const due=deadline(item.due);
  useLayoutEffect(()=>{
    const input=area.current;
    if(!input)return;
    const resize=()=>{input.style.height='auto';input.style.height=input.scrollHeight+4+'px';};
    resize();
    const observer=new ResizeObserver(resize);
    observer.observe(input.parentElement!);
    return ()=>observer.disconnect();
  },[item.body]);
  function change(patch:Partial<Entry>){
    if(!draft)revision.current=row?.revision;
    setDraft({...item,...patch});setError('');
  }
  function reset(){setDraft(undefined);setError('');dismiss?.();}
  async function save(archive=false,convert=false,pin=row?.pinned??false){
    if(lock.current||cancel.current)return;
    if(!item.body.trim()){
      if(!row){reset();return;}
      setError('内容不能为空。按 Esc 可恢复原文。');return;
    }
    const kind=convert?'decision':item.kind;
    const entry={kind,body:item.body.trim(),owner:kind==='task'?item.owner?.trim()||null:null,due:kind==='task'?item.due||null:null};
    if(row && !row.archived && !archive && row.pinned===pin && entry.kind===row.kind && entry.body===row.body && entry.owner===(row.owner??null) && entry.due===(row.due??null)){reset();return true;}
    lock.current=true;setBusy(true);setError('');
    try{
      const change=row?{action:'Edit',id:row.id,revision:draft?revision.current:row.revision,entry,archived:archive,pinned:pin&&!archive}:{action:'Add',source:source??null,entries:[entry]};
      const rows=await invoke<Memory[]>('topic_memory',{topic,change});
      window.dispatchEvent(new CustomEvent('topic-memory-changed',{detail:topic}));
      window.dispatchEvent(new CustomEvent('project-items-saved',{detail:{topic,rows}}));
      reset();return true;
    }catch(failure){setError(String(failure).slice(0,180)+' · 修改未保存，按 Esc 取消。');}
    finally{lock.current=false;setBusy(false);}
  }
  if(row?.archived)return <div className="flex items-center justify-between gap-2 py-2 text-sm"><span className="break-words text-muted-foreground">{kinds[row.kind]} · {row.body} {row.owner} {row.due}</span><button disabled={busy} className={action+' shrink-0'} onClick={()=>void save()}>恢复</button>{error&&<span role="alert">{error}</span>}</div>;
  return <article className={board?'min-w-0 py-1':'space-y-1 border-t py-2 first-of-type:mt-1 last:pb-0'} aria-busy={busy}
    onBlur={event=>{
      if(event.currentTarget.contains(event.relatedTarget as Node)||cancel.current||lock.current)return;
      if(draft||!row)void save();
    }}
    onKeyDown={event=>{
      if(event.nativeEvent.isComposing || event.keyCode===229 || busy)return;
      if(event.key==='Escape'){
        event.preventDefault();event.stopPropagation();cancel.current=true;reset();(event.target as HTMLElement).blur();cancel.current=false;
      }else if((event.key==='Enter'&&!event.shiftKey&&!(event.target instanceof HTMLButtonElement || event.target instanceof HTMLSelectElement))||((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s')){
        event.preventDefault();void save();
      }
    }}>
    {children && <fieldset disabled={busy} className="mb-2 min-w-0">{children}</fieldset>}
    <div className={'flex min-w-0 gap-2 '+(board?'flex-wrap items-start':'flex-col')}>
    <div className="flex min-w-0 flex-1 items-start gap-1">
      {row && item.kind==='task' && <input type="checkbox" aria-label={'完成待办：'+item.body} className="mt-1.5 h-4 w-4 shrink-0 cursor-pointer accent-primary" checked={false} disabled={busy} onChange={()=>void save(true)}/>}
      <textarea ref={area} rows={1} autoFocus={!row} readOnly={busy} aria-label={kinds[item.kind]+'内容'} placeholder={'输入'+kinds[item.kind]+'，回车保存'} maxLength={320}
        value={item.body} onChange={event=>change({body:event.target.value})} className={field+' block w-full min-w-0 flex-1 resize-none overflow-hidden break-words text-sm leading-relaxed'}/>
      {board&&row&&<button aria-pressed={row.pinned} aria-label={row.pinned?'取消置顶':'置顶'} title={row.pinned?'取消置顶':'置顶'} className="rounded p-1.5 text-muted-foreground hover:bg-secondary aria-pressed:text-primary" disabled={busy} onClick={()=>void save(false,false,!row.pinned)}><Pin size={14} fill={row.pinned?'currentColor':'none'}/></button>}
    </div>
    {item.kind==='task' && <div className={'flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground '+(board?'w-full sm:w-72':'')}>
      <input className={field+' w-20 flex-1'} aria-label="负责人" placeholder="未指定负责人" value={item.owner??''} maxLength={60} readOnly={busy} onChange={event=>change({owner:event.target.value})}/>
      <input className={field+' max-w-full'} aria-label="截止日期" type="date" value={item.due??''} readOnly={busy} onChange={event=>change({due:event.target.value})}/>
      {due&&<span className={due==='已逾期'?'text-destructive':'text-primary'}>{due}</span>}
    </div>}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {row && <>
        {row.kind!=='task'&&<button className={action+' text-muted-foreground'} disabled={busy} onClick={()=>void save(true)}>归档</button>}
        {board&&<select aria-label="事项类别" className={field+' text-xs text-muted-foreground'} value={item.kind} disabled={busy} onChange={event=>change({kind:event.target.value as Entry['kind']})}><option value="task">待办</option><option value="decision">决议</option><option value="question">待确认</option></select>}
        {row.kind==='question'&&<button className={action} disabled={busy} onClick={()=>void save(false,true)}>转为决议</button>}
        {row.kind==='decision'&&follow&&<button className={action} disabled={busy} onClick={async()=>{if(!draft||await save())follow({...row,body:item.body});}}>新增跟进任务</button>}
      </>}
      {(draft||busy||!row)&&<span role="status" className="text-xs text-muted-foreground">{busy?'保存中…':'离开保存 · Esc 取消'}</span>}
    </div>
    {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
  </article>;
}
