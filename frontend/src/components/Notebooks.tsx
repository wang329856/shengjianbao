'use client';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Folder, FolderPlus, Settings2 } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { parseMeetingHints } from '@/lib/meeting-hints';

type Topic = { id:string; name:string; parent:string|null; template:string; words:string };
type Library = { topics:Topic[]; links:Record<string,string> };
type Change = {action:'Save';topic:Topic} | {action:'Remove';id:string} | {action:'Assign';id:string;meetings:string[]};
const empty = { topics:[] as Topic[], links:{} as Library['links'], recording:'', importing:'', ready:false, hints:'', authorized:false };
export function takeHints() {
  const hints = state.authorized ? parseMeetingHints(state.hints).words.join('\n') : undefined;
  publish({authorized:false,hints:''});
  return hints;
}
function HintField({ label, value, change }: { label:string; value:string; change:(value:string)=>void }) {
  const {words, ignored} = parseMeetingHints(value);
  return <div className="min-w-0 space-y-1.5 text-sm">
    <label className="block font-medium">{label}
      <span className="my-1 block text-xs font-normal text-muted-foreground">每行一个，或用中文逗号、英文逗号、顿号分隔。空格不分词，例如 LM Studio 算一个词。</span>
      <textarea className="block min-h-24 w-full rounded-md border bg-background p-2 font-normal" maxLength={2000} value={value}
        placeholder={'例如：张三，李明、LM Studio\n生煎包'} onChange={event=>change(event.target.value)}/>
    </label>
    <div aria-live="polite" className="text-xs text-muted-foreground">去重后可用 {words.length} / 200 个，每个最多 30 字。
      {ignored>0 && <span className="text-amber-700 dark:text-amber-400">有 {ignored} 个超长或超量词条不会发送。</span>}
    </div>
    {words.length>0 && <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">{words.map(word=><span key={word} className="max-w-full break-all rounded bg-secondary px-2 py-0.5 text-xs">{word}</span>)}</div>}
  </div>;
}
export function SessionHints() {
  const library = useLibrary();
  const words = library.topics.find(topic=>topic.id===library.recording)?.words ?? '';
  const [open,show] = useState(false);
  useEffect(()=>publish({hints:words,authorized:false}),[library.recording,words]);
  return <><button className="text-xs text-primary" onClick={()=>show(true)}>{library.authorized?'本次热词已授权':'百炼热词'}</button>
    <Dialog open={open} onOpenChange={show}><DialogContent><DialogTitle>本次实时转写热词</DialogTitle><DialogDescription>仅在下一次使用百炼官方实时接口时发送下方确认的热词，不发送历史会议。</DialogDescription>
      <HintField label="本次人名和术语" value={library.hints} change={hints=>publish({hints,authorized:false})}/>
      <label><input type="checkbox" checked={library.authorized} onChange={event=>publish({authorized:event.target.checked})}/> 允许本次发送上述热词给百炼</label>
      <Button onClick={()=>show(false)}>完成</Button></DialogContent></Dialog></>;
}
let state = empty;
const listeners = new Set<() => void>();
function publish(change:Partial<typeof state>) {
  state = {...state,...change};
  listeners.forEach(notify => notify());
}
let queue = Promise.resolve(true);
function update(change?:Change) {
  queue = queue.then(async () => {
    try {
      const result = await invoke<Library>('notebooks',{change});
      const valid = (id:string) => result.topics.some(topic => topic.id === id) ? id : '';
      publish({...result, recording:valid(state.recording), importing:valid(state.importing), ready:true});
      return true;
    } catch (error) {
      publish({ready:true});
      toast.error('专题操作失败', {description:String(error)});
      return false;
    }
  });
  return queue;
}
let initialized = false;
function subscribe(notify:()=>void) {
  listeners.add(notify);
  if (!initialized) { initialized = true; void update(); }
  return () => { listeners.delete(notify); };
}
export function useLibrary() { return useSyncExternalStore(subscribe,()=>state,()=>empty); }
export function pendingTopic(kind:'recording'|'importing') { return state[kind]; }
export async function fileMeeting(meeting:string, kind:'recording'|'importing', id=state[kind]) {
  if (id) await update({action:'Assign',meetings:[meeting],id});
  if (state[kind] === id) publish({[kind]:''});
}
function ordered(topics:Topic[]) {
  return topics.filter(topic=>!topic.parent).flatMap(root=>[root,...topics.filter(topic=>topic.parent===root.id)]);
}
function Options({topics}:{topics:Topic[]}) {
  return <><option value="">未归类</option>{ordered(topics).map(topic=><option key={topic.id} value={topic.id}>{topic.parent && `${topics.find(parent=>parent.id===topic.parent)?.name} / `}{topic.name}</option>)}</>;
}
export function TopicPicker({meeting,kind='recording',disabled=false}:{meeting?:string;kind?:'recording'|'importing';disabled?:boolean}) {
  const library = useLibrary();
  return <label className="inline-flex items-center gap-1 rounded-lg border bg-background px-2 py-1 text-xs" title="专题可在左侧会议笔记库创建">
    <Folder size={14}/>专题<select aria-label="本次会议专题" disabled={disabled} className="max-w-32 bg-background" value={meeting ? library.links[meeting] ?? '' : library[kind]} onChange={event=>{
      const id = event.target.value;
      if (meeting) void update({action:'Assign',meetings:[meeting],id}); else publish({[kind]:id});
    }}><Options topics={library.topics}/></select>
  </label>;
}
export function useTopicBrowser(start:()=>void) {
  const {topics,links} = useLibrary();
  const [filter,choose] = useState('*');
  const [selected,select] = useState<string[]|null>(null);
  const [draft,edit] = useState<Topic|null>(null);
  const [templates,load] = useState<{id:string;name:string}[]>([]);
  const [removing,remove] = useState(false);
  const editing = Boolean(draft);
  useEffect(()=>{
    remove(false);
    if (editing) invoke<typeof templates>('api_list_templates').then(load).catch(console.warn);
  },[editing]);
  const current = topics.find(topic=>topic.id===filter);
  const match = ({id}:{id:string}) => filter==='*' || (links[id]??'')===filter || (!!current && topics.some(topic=>topic.parent===filter && topic.id===links[id]));
  const move = async (meetings:string[],id:string) => {
    if (meetings.length && await update({action:'Assign',meetings,id})) {select(null);toast.success(`已整理 ${meetings.length} 场会议`);}
  };
  const field = 'block w-full rounded-md border bg-background px-2 py-1.5 text-sm';
  const panel = <div className="mb-2 space-y-1 border-b pb-2 text-xs">
    <div className="flex items-center gap-2"><strong className="mr-auto">专题</strong>
      <button onClick={()=>select(selected ? null : [])}>{selected ? '取消' : '批量'}</button>
      {current && <button title="管理专题" onClick={()=>edit(current)}><Settings2 size={15}/></button>}
      <button title="新建专题" onClick={()=>edit({id:crypto.randomUUID(),name:'',parent:current && !current.parent ? current.id : null,template:'',words:''})}><FolderPlus size={16}/></button>
    </div>
    <div className="max-h-36 overflow-auto">
      {[{id:'*',name:'全部会议',parent:null},{id:'',name:'未归类',parent:null},...ordered(topics)].map(topic=><button key={topic.id} className={`flex w-full items-center gap-1 truncate rounded p-1 text-left hover:bg-secondary ${topic.parent?'pl-5':''} ${filter===topic.id?'bg-accent font-medium text-primary':''}`} onClick={()=>choose(topic.id)} onDragOver={event=>event.preventDefault()} onDrop={event=>{
        event.preventDefault();const meeting = event.dataTransfer.getData('application/x-meeting');
        if (meeting && topic.id!=='*') void move([meeting],topic.id);
      }}><Folder size={13}/><span className="truncate">{topic.name}</span></button>)}
    </div>
    {current && <button className="text-primary" onClick={()=>{publish({recording:current.id});start();}}>在此专题记录会议 →</button>}
    {selected && <select className={field} disabled={!selected.length} value="-" onChange={event=>void move(selected,event.target.value)}><option disabled value="-">将 {selected.length} 场会议移至…</option><Options topics={topics}/></select>}
    <Dialog open={editing} onOpenChange={open=>{if(!open) edit(null);}}><DialogContent>
      <DialogTitle>会议专题</DialogTitle><DialogDescription>专题只整理笔记，不移动录音。删除后会议回到未归类，子专题保留。</DialogDescription>
      {draft && <form className="space-y-3 text-sm" onSubmit={async event=>{
        event.preventDefault();
        if(await update(removing ? {action:'Remove',id:draft.id} : {action:'Save',topic:draft})) {choose(removing?'*':draft.id);edit(null);}
      }}>
        <label className="block">名称<input autoFocus required maxLength={60} className={field} value={draft.name} onChange={event=>edit({...draft,name:event.target.value})}/></label>
        <label className="block">上级专题<select className={field} value={draft.parent??''} onChange={event=>edit({...draft,parent:event.target.value||null})}><option value="">顶级专题</option>{topics.filter(topic=>!topic.parent && topic.id!==draft.id).map(topic=><option key={topic.id} value={topic.id}>{topic.name}</option>)}</select></label>
        <label className="block">默认纪要模板<select className={field} value={draft.template} onChange={event=>edit({...draft,template:event.target.value})}><option value="">自动</option>{templates.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <HintField label="常用人名和术语" value={draft.words} change={words=>edit({...draft,words})}/>
        <p className="text-xs text-muted-foreground">仅保存到本机，录音前单独授权才会发送至百炼。</p>
        <div className="flex justify-end gap-2">{topics.some(topic=>topic.id===draft.id)&&<Button type="button" variant="outline" onClick={()=>remove(!removing)}>{removing?'取消删除':'删除专题'}</Button>}<Button type="submit" disabled={!draft.name.trim()}>{removing?'确认删除并保留会议':'保存'}</Button></div>
      </form>}
    </DialogContent></Dialog>
  </div>;
  return {match,panel,selected,toggle:(id:string)=>select(previous=>previous?.includes(id)?previous.filter(item=>item!==id):[...(previous??[]),id])};
}
