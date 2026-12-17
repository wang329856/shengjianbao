'use client';
import {useEffect,useState} from 'react';
import dynamic from 'next/dynamic';
import {noteMarkdown} from '@/lib/word-note';
import {useRouter} from 'next/navigation';
import {invoke} from '@tauri-apps/api/core';
import {FilePlus2} from 'lucide-react';
import {toast} from 'sonner';
import {Button} from './ui/button';
import {Dialog,DialogContent,DialogTitle,DialogDescription} from './ui/dialog';
import {useSidebar} from './Sidebar/SidebarProvider';
import {matchTopic} from '@/lib/meeting-review';
import {dateOnly,detectDate,notePayload,readMinutes,type Note} from '@/lib/minutes-import';

type Props={topics:{id:string;name:string;parent:string|null;words:string}[];current:string;refresh:(scope:string,ids:string[])=>Promise<void>};
const field='block w-full min-w-0 rounded-lg border bg-background p-2 text-sm';
const Editor=dynamic(()=>import('./BlockNoteEditor/Editor'),{ssr:false});

export function ImportMinutes({topics,current,refresh}:Props) {
  const [open,show]=useState(false);
  useEffect(()=>{
    const url=new URL(window.location.href);
    if(url.searchParams.get('import')==='1'){
      show(true);url.searchParams.delete('import');window.history.replaceState(window.history.state,'',url);
    }
  },[]);
  const [notes,setNotes]=useState<Note[]>([]);
  const [index,focus]=useState(0);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const {refetchMeetings,setCurrentMeeting,meetings}=useSidebar();
  const router=useRouter();
  const note=notes[index];
  const suggested=notes.map(item=>item.topic?'':matchTopic(topics,item.title+' '+item.markdown));
  const count=suggested.filter(Boolean).length;
  function edit(patch:Partial<Note>) {
    setNotes(notes.map((entry,position)=>position===index?{...entry,...patch}:entry));
  }
  function close(){
    if(busy || (notes.length && !window.confirm('放弃本次未导入的内容？'))) return;
    show(false);setNotes([]);focus(0);setError('');
  }
  async function load(files:File[]) {
    if(!files.length) return;
    if(notes.length+files.length>12) {setError('一次最多导入 12 份纪要');return;}
    const parsed:Note[]=[];
    const failed:string[]=[];
    try {
      for(const file of files) {
        setBusy('本机读取 · '+file.name);
        try {parsed.push(await readMinutes(file,current));}
        catch(reason){failed.push(file.name+'：'+String(reason));}
      }
      if(parsed.length){focus(notes.length);setNotes([...notes,...parsed]);}
      setError(failed.join('；'));
    } finally {setBusy('');}
  }
  async function save() {
    setBusy('正在写入笔记库');setError('');
    try {
      const data=notePayload(await Promise.all(notes.map(async item=>item.word?{...item,markdown:await noteMarkdown(item.word.blocks)}:item)));
      const titles=new Set(meetings.map(item=>item.title));
      if (data.some(item=>titles.has(item.title)) || new Set(data.map(item=>item.title)).size!==data.length) {
        if(!window.confirm('发现同名笔记。继续将新建副本，不会覆盖旧笔记。')) return;
      }
      const ids=await invoke<string[]>('import_minutes',{notes:data});
      show(false);setNotes([]);focus(0);
      toast.success('已导入 '+ids.length+' 份纪要');
      const scope=notes.every(item=>item.topic===note.topic)?note.topic:'*';
      await Promise.all([refetchMeetings(),refresh(scope,scope && scope!=='*'?ids:[])]);
      if(ids.length>1) return;
      setCurrentMeeting({id:ids[0],title:data[0].title,created_at:data[0].date});
      router.push('/meeting-details?id='+encodeURIComponent(ids[0]));
    } catch(reason){setError(String(reason));}
    finally {setBusy('');}
  }
  return <>
    <button type="button" className="flex w-full items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left text-xs hover:bg-secondary" onClick={()=>show(true)}><FilePlus2 size={14}/>导入历史纪要</button>
    <Dialog open={open} onOpenChange={value=>{if(!value)close();}}><DialogContent className="max-h-[88vh] max-w-2xl grid-cols-[minmax(0,1fr)] overflow-y-auto">
      <DialogTitle>导入历史纪要</DialogTitle>
      <DialogDescription>无需录音或转写。正文和 Word 内嵌图片仅保存在本机，不保存原件，不调用 AI。日期优先取自文件名或文首，请核对。</DialogDescription>
      <fieldset disabled={!!busy} className="min-w-0 space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <input aria-label="选择历史纪要" className="min-w-0 max-w-full flex-1" type="file" multiple accept=".docx,.pdf,.txt,.md,.markdown" onChange={event=>{const files=Array.from(event.target.files??[]);event.target.value='';void load(files);}}/>
          <Button size="sm" variant="outline" disabled={notes.length>=12} onClick={()=>{focus(notes.length);setNotes([...notes,{title:'',date:dateOnly(new Date()),topic:current,markdown:''}]);}}>粘贴或新建</Button>
        </div>
        <p className="text-xs text-muted-foreground">DOCX、PDF、Markdown、TXT · 最多 12 份，每份 6 MiB / 10 万字，PDF 最多 60 页。扫描件需先转文字。</p>
        {note && <>
          <div className="flex items-center gap-2"><select aria-label="切换预览纪要" className={field} value={index} onChange={event=>focus(Number(event.target.value))}>
            {notes.map((item,position)=><option key={position} value={position}>{position+1} / {notes.length} · {item.title||'未命名'}</option>)}
          </select><button className="shrink-0 text-xs text-destructive" onClick={()=>{setNotes(notes.filter((_,position)=>position!==index));focus(Math.max(0,index-1));}}>移除本份</button></div>
          <label className="block">标题<input className={field} maxLength={160} value={note.title} onChange={event=>edit({title:event.target.value})}/></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="min-w-0">会议日期<input type="date" className={field} value={note.date} onChange={event=>edit({date:event.target.value})}/></label>
            <label className="min-w-0">归入专题<select className={field} value={note.topic} onChange={event=>edit({topic:event.target.value})}>
              <option value="">未归类</option>{topics.map(item=><option key={item.id} value={item.id}>{item.parent?topics.find(parent=>parent.id===item.parent)?.name+' / ':''}{item.name}</option>)}
            </select></label>
          </div>
          {count>0 && <button className="text-xs text-primary" onClick={()=>setNotes(notes.map((item,position)=>({...item,topic:item.topic||suggested[position]})))}>采用 {count} 份本机专题推荐{suggested[index]?' · 当前：'+topics.find(topic=>topic.id===suggested[index])?.name:''}</button>}
          {notes.length>1 && <button className="text-xs text-primary" onClick={()=>setNotes(notes.map(item=>({...item,topic:note.topic})))}>将全部归入当前所选专题</button>}
          {note.word?<div className="min-w-0 space-y-2">
            <p className="text-xs text-muted-foreground">正文预览 · 可直接修改 · 已读取 {note.word.images.length} 张图片</p>
            {!!note.word.skipped&&<p role="status" className="text-xs text-amber-700">有 {note.word.skipped} 个外链或不支持的图形未导入。</p>}
            <div className="max-h-80 overflow-auto rounded-xl border py-3">
              <Editor key={index+':'+note.markdown.slice(0,40)} initialContent={note.word.blocks} images={note.word.images} onChange={blocks=>edit({word:{...note.word!,blocks}})}/>
            </div>
          </div>:<label className="block">纪要正文 · {note.markdown.length} 字<textarea className={field} rows={9} maxLength={100000} value={note.markdown} onPaste={event=>{
            if(note.markdown || note.title) return;
            const text=event.clipboardData.getData('text/plain').trim();
            if(!text || text.length>100000) return;
            event.preventDefault();edit({markdown:text,title:text.split('\n')[0].replace(/^#+\s*/,'').slice(0,80),date:detectDate(text.slice(0,300))||note.date});
          }} onChange={event=>edit({markdown:event.target.value})}/></label>}
        </>}
      </fieldset>
      {error && <p role="alert" className="break-words text-xs text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2"><span className="min-w-0 break-all text-xs" role="status">{busy}</span><Button variant="outline" disabled={!!busy} onClick={close}>取消</Button><Button disabled={!notes.length || !!busy} onClick={()=>void save()}>导入 {notes.length} 份纪要</Button></div>
    </DialogContent></Dialog>
  </>;
}
