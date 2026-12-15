'use client';
import {useEffect, useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {toast} from 'sonner';
import {Button} from '@/components/ui/button';
import {Dialog, DialogContent, DialogTitle, DialogDescription} from '@/components/ui/dialog';
import {useRecordingState} from '@/contexts/RecordingStateContext';

const preference = 'shengjian.autoCheck';
type Release = {version:string; notes:string; size:number};
export function ReleaseSettings() {
  const [enabled, setEnabled] = useState(false);
  useEffect(()=>setEnabled(localStorage.getItem(preference)==='true'),[]);
  return <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
    <label><input type="checkbox" checked={enabled} onChange={event=>{
      localStorage.setItem(preference,String(event.target.checked)); setEnabled(event.target.checked);
    }}/> 启动时自动检查 GitHub 稳定版</label>
    <Button variant="outline" size="sm" onClick={()=>window.dispatchEvent(new Event('release-check'))}>检查更新</Button>
    <p className="text-xs text-muted-foreground">只检查版本，确认后才下载和安装。</p>
  </div>;
}

export function ReleaseUpdate() {
  const [release,show] = useState<Release|null>(null);
  const [busy,setBusy] = useState(false);
  const [percent,setPercent]=useState(0);
  const [failed,setFailed]=useState(false);
  const {isRecording,isStopping} = useRecordingState();
  useEffect(()=>{
    let running = false;
    async function check(manual:boolean) {
      if(running) return;
      running=true;
      const pending = manual ? toast.loading('正在检查 GitHub 稳定版…') : undefined;
      try {
        const result = await invoke<Release|null>('check_release');
        if(result && (manual||localStorage.getItem('shengjian.skipVersion')!==result.version)) {show(result);setFailed(false);} else if(manual) toast.success('已是最新稳定版');
      } catch(error) { if(manual) toast.error(String(error)); }
      finally { running=false; if(pending!==undefined) toast.dismiss(pending); }
    }
    const manual=()=>void check(true);
    const timer=setTimeout(()=>{ if(localStorage.getItem(preference)==='true') void check(false); },5000);
    window.addEventListener('release-check',manual);
    return ()=>{ clearTimeout(timer); window.removeEventListener('release-check',manual); };
  },[]);
  return <Dialog open={!!release && !isRecording && !isStopping} onOpenChange={open=>{if(!open && !busy) show(null);}}>
    {release && <DialogContent><DialogTitle>更新到 v{release.version}</DialogTitle>
      <DialogDescription>将从官方 GitHub 获取 {(release.size/1048576).toFixed(1)} MB 安装包。签名验证通过后会关闭应用并启动安装，请先保存编辑。</DialogDescription>
      <div className="max-h-60 overflow-auto whitespace-pre-wrap break-words text-sm">{release.notes}</div>
      {busy && <progress className="w-full" max={100} value={percent} aria-label="安装包下载进度"/>}
      <Button disabled={busy} onClick={async()=>{
        setBusy(true);setPercent(0);
        let stop:(()=>void)|undefined;
        try {stop=await listen<number>('release-progress',event=>setPercent(event.payload));await invoke('install_release',{version:release.version});}
        catch(error){setFailed(true);toast.error(String(error));} finally {stop?.();setBusy(false);}
      }}>{busy?percent===100?'正在校验签名…':`正在下载 ${percent}%`:failed?'重新下载并安装':'下载并安装'}</Button>
      <Button variant="ghost" disabled={busy} onClick={()=>{localStorage.setItem('shengjian.skipVersion',release.version);show(null);}}>跳过此版本（仍可手动检查）</Button>
    </DialogContent>}
  </Dialog>;
}
