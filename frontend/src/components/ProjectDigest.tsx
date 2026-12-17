'use client';
import {TopicAI} from './TopicAI';
import {useRouter} from 'next/navigation';
import {useSidebar} from './Sidebar/SidebarProvider';
import {dateLabel,deadline,insights} from '@/lib/topic-insights';
import type {Entry,Memory} from '@/lib/topic-memory';

export function TaskMeta({item}:{item:Entry}) {
  if(item.kind!=='task')return null;
  const state=deadline(item.due);
  return <span className="block break-words text-xs text-muted-foreground">{item.owner||'未指定负责人'} · {item.due||'未设期限'} <strong className={state==='已逾期'?'text-destructive':'text-primary'}>{state}</strong></span>;
}

export function TaskFields({item,change}:{item:Entry;change:(patch:Partial<Entry>)=>void}) {
  if(item.kind!=='task')return null;
  const field='mt-1 block w-full min-w-0 rounded-lg border bg-background p-1.5 text-sm';
  return <div className="grid gap-2 text-xs sm:grid-cols-2">
    <label className="min-w-0">负责人<input className={field} value={item.owner??''} maxLength={60} onChange={event=>change({owner:event.target.value})}/></label>
    <label className="min-w-0">截止日期<input className={field} type="date" value={item.due??''} onChange={event=>change({due:event.target.value})}/></label>
  </div>;
}

export function ProjectDigest({rows,recap=false}:{rows:Memory[];recap?:boolean}) {
  const {active,overview,last,decisions,tasks,questions,terms,agenda,milestones,urgent}=insights(rows);
  const {setCurrentMeeting}=useSidebar();
  const router=useRouter();
  if(!active.length)return null;
  const pinned=active.filter(row=>row.pinned);
  return <section aria-label={recap?'会前简报':'专题回顾'} className="min-w-0 space-y-3 break-words rounded-2xl border border-primary/15 bg-primary/5 p-4 text-sm">
    <div className="flex flex-wrap items-baseline gap-2"><strong>{recap?'会前简报':'项目概览'}</strong>
      <span className="text-xs text-muted-foreground">{last?'最近有记忆的会议 · '+dateLabel(last.date)+' '+(last.title??''):'来自已确认记忆'}</span></div>
    <TopicAI rows={rows} recap={recap}/>
    {overview && <p className="leading-relaxed">{overview}</p>}
    {recap && last?.source && <p className="text-xs">最近会议要点 · {active.filter(row=>row.source===last.source && row.kind!=='term').slice(0,3).map(row=>row.body).join('；') || '暂无已确认结论'}</p>}
    {recap && pinned.length>0 && <p>置顶 · {pinned.map(row=>row.body).join('；')}</p>}
    <div className="grid gap-3 sm:grid-cols-3">
      {([['决议',decisions],['待办',tasks],['待确认',questions]] as const).map(([name,items])=>{
        return <div key={String(name)} className="min-w-0 space-y-1.5"><h3 className="text-xs font-semibold text-primary">{String(name)} · {items.length}</h3>
          {items.slice(0,recap?4:2).map(row=><div key={row.id}><p className="line-clamp-2" title={row.body}>{row.body}</p><TaskMeta item={row}/></div>)}
          {!items.length && <span className="text-xs text-muted-foreground">暂无记录</span>}</div>;
      })}
    </div>
    {!!agenda.length && <div className="rounded-xl bg-background/75 p-3"><strong className="text-xs">下次建议讨论{urgent.length?' · '+urgent.length+' 项临期或逾期':''}</strong>
      {agenda.map(item=><p key={item} className="mt-1 text-xs">· {item}</p>)}</div>}
    {terms.length>0 && <p className="text-xs text-muted-foreground">人名与术语 · {terms.slice(0,10).join('、')}</p>}
    {!!milestones.length && <details><summary className="cursor-pointer text-xs font-medium text-primary">项目时间线 · {milestones.length} 个重要节点</summary>
      <ol className="mt-2 space-y-3 border-l pl-3">{milestones.map(row=><li key={row.id}>
        <div className="text-xs text-muted-foreground">{dateLabel(row.date||row.updated)} · {row.source?<button className="underline" onClick={()=>{
          if(!row.source)return;
          setCurrentMeeting({id:row.source,title:row.title??'会议'});router.push('/meeting-details?id='+encodeURIComponent(row.source));
        }}>{row.title||'来源会议'} ↗</button>:'手动添加'}</div>{row.body}</li>)}</ol></details>}
  </section>;
}
