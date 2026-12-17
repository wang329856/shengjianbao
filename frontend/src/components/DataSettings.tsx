'use client';
import {useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {FolderOpen,HardDrive} from 'lucide-react';
import {toast} from 'sonner';
import {Button} from './ui/button';
import {BentoCard} from './design-system/BentoGrid';
import {useConfig} from '@/contexts/ConfigContext';
import {useLibrary} from './Notebooks';
import {useSidebar} from './Sidebar/SidebarProvider';
import {readBoard} from '@/lib/action-board';
import {summaryText,day} from '@/lib/topic-insights';

export function DataSettings(){
  const {storageLocations,loadPreferences}=useConfig();
  const {meetings}=useSidebar();
  const {topics,links,ready}=useLibrary();
  const [scope,choose]=useState('');
  const [progress,setProgress]=useState('');
  const notes=meetings.filter(note=>!scope || links[note.id]===scope);
  const selected=topics.filter(topic=>!scope||topic.id===scope);
  useEffect(()=>{void loadPreferences();},[loadPreferences]);
  const handleOpenFolder = async (folderType: 'database' | 'models' | 'recordings') => {
    try {
      switch (folderType) {
        case 'database':
          await invoke('open_database_folder');
          break;
        case 'models':
          await invoke('open_models_folder');
          break;
        case 'recordings':
          await invoke('open_recordings_folder');
          break;
      }
    } catch (error) {
      toast.error('无法打开目录');console.error(`Failed to open ${folderType} folder:`, error);
    }
  };


  async function download(){
    if(!window.confirm('将导出未加密的纪要正文、标题、专题及记忆（含已归档记录），请妥善保管。继续吗？'))return;
    try{
      setProgress('整理专题…');
      const memories=await readBoard(selected);
      const entries=[];
      for(const note of notes){
        setProgress('读取纪要 '+(entries.length+1)+' / '+notes.length);
        const response=await invoke<{data?:unknown}|null>('api_get_summary',{meetingId:note.id});
        entries.push({id:note.id,title:note.title,date:note.created_at,topic:links[note.id]||null,markdown:summaryText(response?.data)});
      }
      const payload={version:1,topics:selected.map(({id,name,parent})=>({id,name,parent})),memories,notes:entries};
      const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
      const link=document.createElement('a');link.href=url;link.download='生煎包-笔记资料-'+day()+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch{toast.error('资料导出失败，未生成不完整的文件');}finally{setProgress('');}
  }
  return <div className="space-y-4"><BentoCard className="space-y-4 p-6 text-sm">
    <strong>笔记资料导出</strong>
    <div className="flex flex-wrap items-center gap-3"><select className="max-w-full rounded-lg border bg-background p-2" aria-label="导出专题" value={scope} disabled={!!progress} onChange={event=>choose(event.target.value)}>
      <option value="">全部专题及未归类</option>{topics.map(topic=><option key={topic.id} value={topic.id}>{topic.name}</option>)}</select>
      <span>{notes.length} 篇笔记 · {selected.length} 个专题</span><Button disabled={!ready||!!progress} onClick={()=>void download()}>{progress||'导出 JSON'}</Button></div>
    <p className="text-xs text-muted-foreground">仅导出笔记信息、可读取的纪要和专题记忆，不包含录音、转写、模型、密钥或设置。不是完整数据库备份，不支持直接恢复。</p>
  </BentoCard>
        <BentoCard className="md:col-span-6 p-6">
          <div className="mb-3 flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-primary" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-foreground">本机数据与模型目录</h3>
          </div>
          <p className="mb-4 text-xs leading-relaxed text-muted-foreground">
            所有会议记录、录音音频与离线模型均保存在本机，可一键打开目录进行备份或清理空间。
          </p>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/65 bg-secondary/40 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">会议录音目录</div>
                <div className="truncate font-mono text-[11px] text-muted-foreground">
                  {storageLocations?.recordings || '正在加载…'}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleOpenFolder('recordings')}
                className="shrink-0 gap-1.5"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                打开
              </Button>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/65 bg-secondary/40 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">离线模型目录</div>
                <div className="truncate font-mono text-[11px] text-muted-foreground">
                  {storageLocations?.models || '正在加载…'}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleOpenFolder('models')}
                className="shrink-0 gap-1.5"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                打开
              </Button>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/65 bg-secondary/40 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">会议数据库目录</div>
                <div className="truncate font-mono text-[11px] text-muted-foreground">
                  {storageLocations?.database || '正在加载…'}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleOpenFolder('database')}
                className="shrink-0 gap-1.5"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                打开
              </Button>
            </div>
          </div>
        </BentoCard>

  </div>;
}
