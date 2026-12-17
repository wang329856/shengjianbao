'use client';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Folder, FolderPlus, Settings2 } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { glossary, parseTerm, preferTerm, splitTerms, supportsBailianWord } from '@/lib/glossary';
import { matchTopic } from '@/lib/meeting-review';
import { beginReview } from '@/services/reviewStore';
import { GlossaryPreview, WordCounts } from './GlossaryPreview';
import { TopicMemory } from './TopicMemory';
import { useSidebar } from './Sidebar/SidebarProvider';
import { ImportMinutes } from './ImportMinutes';

type Topic = { id:string; name:string; parent:string|null; template:string; words:string };
type Library = { topics:Topic[]; links:Record<string,string>; global:string; automatic:boolean };
type Change = {action:'Save';topic:Topic} | {action:'Remove';id:string} | {action:'Assign';id:string;meetings:string[]} | {action:'Preferences';words:string;automatic:boolean};
const empty = { topics:[] as Topic[], links:{} as Library['links'], recording:'', importing:'', ready:false, hints:'', authorized:'', excluded:[] as string[], global:'', automatic:false };
function prepared(library:typeof empty) {
  const topic=library.topics.find(item=>item.id===library.recording);
  return glossary(library.hints,topic?.words??'',library.global,library.excluded);
}
let pending: {words:string;excluded:string[];submitted:string[]}|undefined;
export function takeHints() {
  const entries=prepared(state).selected.filter(entry=>supportsBailianWord(entry.word));
  const endpoint=state.authorized;
  pending={words:state.hints,excluded:state.excluded,submitted:endpoint?entries.map(entry=>entry.word):[]};
  publish({authorized:''});
  return endpoint && entries.length ? 'sj-v2:'+JSON.stringify([endpoint,entries.map(entry=>[entry.word,entry.weight])]) : undefined;
}
export function startGlossary(id:string) {
  const snapshot=pending;
  pending=undefined;
  beginReview(id,snapshot?.words??'',snapshot?.excluded??[],snapshot?.submitted??[]);
  publish({hints:'',authorized:'',excluded:[]});
}
function HintField({ label, value, change }: { label:string; value:string; change:(value:string)=>void }) {
  const {words, omitted} = glossary(value,'','');
  return <div className="min-w-0 space-y-1.5 text-sm">
    <label className="block font-medium">{label}
      <span className="my-1 block text-xs font-normal text-muted-foreground">每行一个，或用中文逗号、英文逗号、顿号分隔。空格不分词，例如 LM Studio 算一个词。</span>
      <textarea className="block min-h-24 w-full rounded-md border bg-background p-2 font-normal" maxLength={2000} value={value}
        placeholder={'例如：张三，李明、LM Studio\n生煎包'} onChange={event=>change(event.target.value)}/>
    </label>
    <div aria-live="polite" className="text-xs text-muted-foreground">去重后可用 {words.length} / 200 个，每个最多 30 字。
      {omitted.length>0 && <span className="text-amber-700 dark:text-amber-400">有 {omitted.length} 个超长、超量或格式不符的词条不会发送。</span>}
    </div>
    <span className="text-xs text-muted-foreground">也可填写“误听→正确写法”，例如 王小明→王晓铭。百炼只接收正确写法。</span>
  </div>;
}
export function SessionHints({endpoint='',recent}:{endpoint?:string;recent?:string}) {
  const library = useLibrary();
  const topic = library.topics.find(item=>item.id===library.recording);
  const last = !library.recording && recent && library.topics.find(item=>item.id===library.links[recent]);
  const list=prepared(library);
  const count=list.words.filter(supportsBailianWord).length;
  const enabled=/^wss:\/\/dashscope(?:-intl)?\.aliyuncs\.com\//.test(endpoint);
  const [open,show] = useState(false);
  useEffect(()=>{if(state.authorized && state.authorized!==endpoint) publish({authorized:''});},[endpoint]);
  return <>{last && <button className="max-w-40 truncate text-xs text-primary" onClick={()=>publish({recording:last.id})}>沿用上次 · {last.name}</button>}
    {topic && <TopicMemory topic={topic} recap remember={rememberWord}/>}
    <button className="flex flex-wrap items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium hover:bg-secondary" onClick={()=>show(true)}>智能词库 <WordCounts list={list}/>{enabled && <span className="text-primary">{library.authorized?'百炼已授权':'百炼未授权'}</span>}</button>
    <Dialog open={open} onOpenChange={show}><DialogContent className="max-h-[86vh] max-w-xl grid-cols-[minmax(0,1fr)] overflow-y-auto"><DialogTitle>本次会议 · 智能词库</DialogTitle><DialogDescription>选专题即可带入常用词。临时用词只填一次，录音后可在校对面板继续使用。点 × 仅在本场排除。</DialogDescription>
      <TopicPicker/>
      <HintField label="本场补充（可选）" value={library.hints} change={hints=>publish({hints})}/>
      <GlossaryPreview list={list} topic={topic?.name} weights={enabled} exclude={word=>publish({excluded:library.excluded.includes(word)?library.excluded.filter(item=>item!==word):[...library.excluded,word]})}/>
      {enabled?<label className="text-sm"><input type="checkbox" disabled={!count || !library.ready} checked={library.authorized===endpoint} onChange={event=>publish({authorized:event.target.checked?endpoint:''})}/> 允许本次发送 {count} 个热词至百炼官方实时接口。修改词表后需重新勾选。</label>:<p className="text-xs text-muted-foreground">当前转写模式不发送百炼热词，可在录音后授权 AI 校对使用。</p>}
      <Button onClick={()=>show(false)}>完成</Button></DialogContent></Dialog></>;
}
let state = empty;
const listeners = new Set<() => void>();
function publish(change:Partial<typeof state>) {
  const next={...state,...change};
  if (state.authorized && (state.recording!==next.recording || JSON.stringify(prepared(state).selected)!==JSON.stringify(prepared(next).selected))) next.authorized='';
  state=next;
  listeners.forEach(notify => notify());
}
let queue = Promise.resolve(true);
function update(change?:Change | (()=>Change)) {
  queue = queue.then(async () => {
    try {
      const result = await invoke<Library>('notebooks',{change:typeof change==='function'?change():change});
      const valid = (id:string) => id===unfiled || result.topics.some(topic => topic.id === id) ? id : '';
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
const unfiled='__unfiled__';
export async function syncWords(topicId:string,terms:string[]) {
  return update(()=>{
    const topic=state.topics.find(item=>item.id===topicId);
    if(!topic) throw Error('专题不存在');
    const known=new Set(glossary('',topic.words,state.global).words.map(word=>word.toLowerCase()));
    const added=terms.filter(word=>{
      if(known.has(word.toLowerCase()) || !parseTerm(word) || /[,，、\n→]/.test(word))return false;
      known.add(word.toLowerCase());return true;
    });
    const words=[topic.words,...added].filter(Boolean).join('\n');
    if(glossary(words,'','').omitted.length || words.length>2000)throw Error('词库已满，记忆已保存，词库未修改');
    return {action:'Save',topic:{...topic,words}};
  });
}
export async function rememberWord(topicId:string, word:string) {
  const saved=await update(()=>{
    const topic=state.topics.find(item=>item.id===topicId);
    if ((topicId && !topic) || !parseTerm(word) || /[,，、\n]/.test(word)) throw Error('请检查专题或词条格式');
    const words=preferTerm(topic?.words??state.global,word);
    if (glossary(words,'','').omitted.length || words.length>2000) throw Error('词库已满，请先整理');
    return topic ? {action:'Save',topic:{...topic,words}} : {action:'Preferences',words,automatic:state.automatic};
  });
  if (saved) toast.success(`已记入「${state.topics.find(item=>item.id===topicId)?.name??'全局'}」词库`);
  return saved;
}
export function SuggestedTopic({text}:{text:string}) {
  const library=useLibrary();
  if (!library.automatic || library.recording || !text) return null;
  const matched=matchTopic(library.topics,text);
  const topic=library.topics.find(item=>item.id===matched);
  return topic?<button className="text-xs text-primary" onClick={()=>publish({recording:topic.id})}>根据本场发言推荐 · 选用「{topic.name}」</button>:null;
}
export async function fileMeeting(meeting:string, kind:'recording'|'importing', id=state[kind]) {
  let destination=id;
  if (!id && state.automatic && state.topics.length) {
    try {
      const page=await invoke<{transcripts:{text:string}[]}>('api_get_meeting_transcripts',{meetingId:meeting,limit:100,offset:0});
      destination=matchTopic(state.topics,page.transcripts.map(row=>row.text).join('\n'));
    } catch { toast.warning('专题匹配未完成，会议保留在未归类'); }
  }
  if (destination && destination!==unfiled && await update({action:'Assign',meetings:[meeting],id:destination}) && !id) {
    toast.success(`已自动归入「${state.topics.find(topic=>topic.id===destination)?.name}」`,{action:{label:'撤销',onClick:()=>{
      if (state.links[meeting]===destination) void update({action:'Assign',meetings:[meeting],id:''});
    }}});
  }
  if (state[kind] === id) publish({[kind]:''});
}
function ordered(topics:Topic[]) {
  return topics.filter(topic=>!topic.parent).flatMap(root=>[root,...topics.filter(topic=>topic.parent===root.id)]);
}
function Options({topics,automatic=false}:{topics:Topic[];automatic?:boolean}) {
  return <>{automatic && <option value="">自动匹配</option>}<option value={automatic?unfiled:''}>未归类</option>{ordered(topics).map(topic=><option key={topic.id} value={topic.id}>{topic.parent && `${topics.find(parent=>parent.id===topic.parent)?.name} / `}{topic.name}</option>)}</>;
}
export function TopicPicker({meeting,kind='recording',disabled=false}:{meeting?:string;kind?:'recording'|'importing';disabled?:boolean}) {
  const library = useLibrary();
  return <label className="inline-flex items-center gap-1 rounded-lg border bg-background px-2 py-1 text-xs" title="专题可在笔记库创建">
    <Folder size={14}/>专题<select aria-label="本次会议专题" disabled={disabled} className="max-w-32 bg-background" value={meeting ? library.links[meeting] ?? '' : library[kind]} onChange={event=>{
      const id = event.target.value;
      if (meeting) void update({action:'Assign',meetings:[meeting],id}); else publish({[kind]:id});
    }}><Options topics={library.topics} automatic={!meeting && (library.automatic || library[kind]===unfiled)}/></select>
  </label>;
}
export function useTopicBrowser(start:()=>void,initialFilter='*') {
  const {meetings}=useSidebar();
  const [imported,setImported]=useState<string[]>([]);
  const {topics,links,global,automatic} = useLibrary();
  const [prefs,setPrefs]=useState<{words:string;automatic:boolean;scope:string;initial:string}|null>(null);
  const [query,search]=useState('');
  const [filter,choose] = useState(initialFilter);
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
  const importer = <>
    <ImportMinutes topics={ordered(topics)} current={current?.id??''} refresh={async (scope,ids)=>{await update();choose(scope);select(null);setImported(ids);}}/>
  </>;
  const panel = <div className="space-y-3 text-sm">
    <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
      <button onClick={()=>{search('');setPrefs({words:global,automatic,scope:'',initial:global});}}>智能词库</button>
      <button onClick={()=>select(selected ? null : [])}>{selected ? '取消' : '批量'}</button>
      {current && <button className="flex items-center gap-1" title="管理专题" onClick={()=>edit(current)}><Settings2 size={15}/>管理专题</button>}
      <button className="flex items-center gap-1 text-primary" title="新建专题" onClick={()=>edit({id:crypto.randomUUID(),name:'',parent:current && !current.parent ? current.id : null,template:'',words:''})}><FolderPlus size={16}/>新建专题</button>
    </div>
    <div data-topic-strip className="flex gap-1.5 overflow-x-auto pb-1">
      {[{id:'*',name:'全部笔记',parent:null},{id:'',name:'未归类',parent:null},...ordered(topics)].map(topic=><button key={topic.id} aria-pressed={filter===topic.id} className={'flex max-w-64 shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors '+(filter===topic.id?'border-primary/20 bg-primary/10 font-semibold text-primary':'border-transparent bg-muted/50 hover:bg-secondary')} onClick={()=>{choose(topic.id);select(null);}} onDragOver={event=>event.preventDefault()} onDrop={event=>{
        event.preventDefault();const meeting = event.dataTransfer.getData('application/x-meeting');
        if (meeting && topic.id!=='*') void move([meeting],topic.id);
      }}><Folder size={13}/><span className="truncate">{topic.parent && topics.find(parent=>parent.id===topic.parent)?.name+' / '}{topic.name}</span></button>)}
    </div>
    {current && <div className="flex flex-wrap items-center gap-2"><TopicMemory topic={current} remember={rememberWord} notes={meetings.filter(item=>links[item.id]===current.id)} selected={selected} imported={imported} onImported={()=>setImported([])} knownWords={glossary('',current.words,global).words} syncWords={syncWords}/><button className="text-primary" onClick={()=>{publish({recording:current.id});start();}}>在此专题记录会议 →</button></div>}
    {selected && <select className={field} disabled={!selected.length} value="-" onChange={event=>void move(selected,event.target.value)}><option disabled value="-">将 {selected.length} 场会议移至…</option><Options topics={topics}/></select>}
    <Dialog open={!!prefs} onOpenChange={open=>{if(!open)setPrefs(null);}}><DialogContent className="max-h-[85vh] max-w-xl grid-cols-[minmax(0,1fr)] overflow-y-auto">
      <DialogTitle>智能词库与归类</DialogTitle>
      <DialogDescription>本场词在录音工作台补充。这里管理长期用词，切换范围前请先保存修改。</DialogDescription>
      {prefs && <>
        <select className={field} aria-label="词库范围" value={prefs.scope} disabled={prefs.words!==prefs.initial || prefs.automatic!==automatic} onChange={event=>{
          const scope=event.target.value;
          const words=topics.find(item=>item.id===scope)?.words??global;
          setPrefs({scope,words,automatic,initial:words});search('');
        }}><option value="">全局 · {splitTerms(global).length} 个</option>{ordered(topics).map(item=><option key={item.id} value={item.id}>专题 · {item.name} · {splitTerms(item.words).length} 个</option>)}</select>
        <HintField label={prefs.scope?'专题人名和术语':'全局人名和术语'} value={prefs.words} change={words=>setPrefs({...prefs,words})}/>
        <input className={field} type="search" placeholder="搜索人名、术语或误听" value={query} onChange={event=>search(event.target.value)}/>
        <div className="flex max-h-36 flex-wrap gap-1 overflow-y-auto">{splitTerms(prefs.words).filter(raw=>raw.toLowerCase().includes(query.trim().toLowerCase())).map(raw=><button className="max-w-full break-all rounded-md bg-secondary px-2 py-1 text-xs hover:text-destructive" title="移除，保存后生效" key={raw} onClick={()=>setPrefs({...prefs,words:splitTerms(prefs.words).filter(item=>item!==raw).join('\n')})}>{raw} ×</button>)}</div>
        {!prefs.scope && <><label className="text-sm"><input type="checkbox" checked={prefs.automatic} onChange={event=>setPrefs({...prefs,automatic:event.target.checked})}/> 会中推荐专题，录音保存或导入时自动归类</label>
        <p className="text-xs text-muted-foreground">本机匹配前 100 段，至少命中两个不同关键词且无并列。手选优先。</p></>}
        <Button onClick={async()=>{if(await update(()=>{
          const topic=state.topics.find(item=>item.id===prefs.scope);
          if ((prefs.scope && !topic) || (topic?.words??state.global)!==prefs.initial) throw Error('词库已变化，请重新打开后再编辑');
          return topic?{action:'Save',topic:{...topic,words:prefs.words}}:{action:'Preferences',words:prefs.words,automatic:prefs.automatic};
        }))setPrefs(null);}}>保存</Button></>}
    </DialogContent></Dialog>
    <Dialog open={editing} onOpenChange={open=>{if(!open) edit(null);}}><DialogContent className="max-h-[90vh] overflow-y-auto">
      <DialogTitle>会议专题</DialogTitle><DialogDescription>专题只整理笔记，不移动录音。删除后永久清除本专题记忆，会议回到未归类，子专题保留。</DialogDescription>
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
  return {match,panel,importer,current,filter,reset:()=>{choose('*');select(null);},selected,toggle:(id:string)=>select(previous=>previous?.includes(id)?previous.filter(item=>item!==id):[...(previous??[]),id])};
}
