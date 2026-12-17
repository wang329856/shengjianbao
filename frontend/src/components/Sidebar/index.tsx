'use client';

import {useEffect} from 'react';
import {usePathname,useRouter} from 'next/navigation';
import {Home,NotebookPen,Search,FolderInput,Settings,ListChecks} from 'lucide-react';
import {useConfig} from '@/contexts/ConfigContext';
import {useImportDialog} from '@/contexts/ImportDialogContext';
import {useRecordingState} from '@/contexts/RecordingStateContext';
import Logo from '../Logo';
import Info from '../Info';

export default function Sidebar() {
  const router=useRouter();
  const path=usePathname();
  const {betaFeatures}=useConfig();
  const {openImportDialog}=useImportDialog();
  const {isRecording}=useRecordingState();
  useEffect(()=>{
    const tray=window as Window & {openSettings?:()=>void};
    tray.openSettings=()=>router.push('/settings');
    return ()=>{delete tray.openSettings;};
  },[router]);
  const inLibrary=path==='/library'||path==='/library/';
  const search=()=>{
    if(inLibrary) window.dispatchEvent(new Event('focus-library-search'));
    else router.push('/library?search=1');
  };
  const menus=[
    {label:'工作台',icon:Home,active:path==='/',go:()=>router.push('/')},
    {label:'笔记库',icon:NotebookPen,active:inLibrary||path?.includes('/meeting-details'),go:()=>router.push('/library')},
    {label:'任务决策',icon:ListChecks,active:path?.startsWith('/actions'),go:()=>router.push('/actions')},
    {label:'搜索',icon:Search,active:false,go:search},
    ...(betaFeatures.importAndRetranscribe?[{label:'导入音频',icon:FolderInput,active:false,go:()=>openImportDialog()}]:[]),
    {label:'设置',icon:Settings,active:path?.startsWith('/settings'),go:()=>router.push('/settings')},
  ];
  return <aside aria-label="主导航侧栏" className="relative z-30 h-screen w-[4.75rem] shrink-0 p-2 pr-1 sm:w-[5.5rem]">
    <nav aria-label="主要页面" className="glass-panel flex h-full flex-col items-center gap-2 overflow-y-auto rounded-2xl px-1 py-3">
      <Logo isCollapsed/>
      <div className="my-1 h-px w-9 shrink-0 bg-border"/>
      {menus.map(({label,icon:Icon,active,go})=><button key={label} type="button" onClick={go} aria-current={active?'page':undefined} title={label}
        className={'focus-ring relative flex w-full shrink-0 flex-col items-center gap-1 rounded-xl py-2.5 text-[11px] font-medium transition-colors '+(active?'bg-primary/10 text-primary':'text-muted-foreground hover:bg-secondary hover:text-foreground')+(label==='设置'?' mt-auto':'')}>
        <Icon size={20} aria-hidden="true"/>{label}
        {isRecording && label==='工作台' && <span aria-label="录音中" className="absolute right-2 top-2 h-2 w-2 rounded-full bg-red-500"/>}
      </button>)}
      <Info isCollapsed/>
    </nav>
  </aside>;
}
