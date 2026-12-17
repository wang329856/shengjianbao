'use client';
import {useEffect,useMemo,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {useConfig} from '@/contexts/ConfigContext';
import {askTopic,authorizeTopic,digestInput,parseFindings,type Finding} from '@/lib/topic-ai';
import type {BuiltInModelInfo} from '@/lib/builtin-ai';
import type {Memory} from '@/lib/topic-memory';

const key=['shengjian','topic','model'].join('.');
export function useTopicAI(enabled:boolean) {
  const {modelConfig,isModelConfigLoading}=useConfig();
  const [local,setLocal]=useState<string[]>([]);
  const [preference,setPreference]=useState('');
  const configured=!isModelConfigLoading && modelConfig?.model?modelConfig.provider+':'+modelConfig.model:'';
  useEffect(()=>{
    if(!enabled)return;
    let active=true;
    const update=()=>{try{setPreference(window.localStorage.getItem(key)||'');}catch{setPreference('');}};
    update();window.addEventListener('topic-model',update);
    void invoke<BuiltInModelInfo[]>('builtin_ai_list_models').then(models=>{
      if(active)setLocal((models??[]).filter(item=>item.status?.type==='available').map(item=>'builtin-ai:'+item.name));
    }).catch(()=>{});
    return ()=>{active=false;window.removeEventListener('topic-model',update);};
  },[enabled]);
  const options=[...new Set([...local,configured].filter(Boolean))];
  const model=options.includes(preference)?preference:local[0]||configured;
  const picker=<label className="flex min-w-0 max-w-full flex-wrap items-center gap-2 text-xs">专题模型
    <select className="min-w-0 max-w-full rounded-lg border bg-background p-1.5" value={model} onChange={event=>{
      const next=event.target.value;setPreference(next);
      try{window.localStorage.setItem(key,next);window.dispatchEvent(new Event('topic-model'));}catch{}
    }}>
      {!options.length && <option value="">请在智能纪要设置中配置模型</option>}
      {options.map(name=><option key={name} value={name}>{name.startsWith('builtin-ai:')?'本机 · '+name.slice(11):'当前纪要服务 · '+name}</option>)}
    </select>
  </label>;
  return {model,picker};
}

export function TopicAI({rows,recap}:{rows:Memory[];recap:boolean}) {
  const {model,picker}=useTopicAI(true);
  const input=useMemo(()=>digestInput(rows),[rows]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [result,setResult]=useState<{source:string;items:Finding[]}>();
  const source=JSON.stringify([input,model,recap]);
  const items=source===result?.source?result.items:[];
  async function generate(){
    if(!authorizeTopic(model,input.records.length+' 条已确认记忆（含日期和负责人，不含完整纪要）'))return;
    setBusy(true);setError('');
    try {
      const reply=await askTopic(recap?'briefing':'project',model,input);
      setResult({source,items:parseFindings(reply,input.records.map(row=>row.id))});
    } catch {setError('模型不可用或结果没有有效来源，已保留本机整理。请检查模型或重试。');}
    finally{setBusy(false);}
  }
  return <div className="space-y-2 rounded-xl border bg-background/80 p-3">
    <div className="flex min-w-0 flex-wrap items-center gap-2">{picker}
      <button type="button" className="rounded-lg bg-primary px-3 py-1.5 text-xs text-primary-foreground disabled:opacity-50" disabled={!model||busy} onClick={()=>void generate()}>
        {busy?'正在分析…':recap?'生成 AI 会前简报':'生成 AI 项目概览'}
      </button>
    </div>
    <p className="text-xs text-muted-foreground">依据 {input.records.length} 条有效记忆 · 优先置顶、临期和近期节点。切换纪要服务请前往「设置 → 智能纪要」。</p>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {!!items.length && <div className="space-y-2"><strong className="text-xs text-primary">AI 分析 · 请核对依据，不写回记忆</strong>
      {items.map((item,index)=><details key={index}><summary className="cursor-pointer">{item.text} <span className="text-xs text-muted-foreground">依据 {item.refs.length}</span></summary>
        {item.refs.map(id=>{const row=rows.find(entry=>entry.id===id);return <p key={id} className="mt-1 text-xs text-muted-foreground">{row?.title||'手动添加'} · {row?.body} {row?.due}</p>;})}
      </details>)}
    </div>}
  </div>;
}
