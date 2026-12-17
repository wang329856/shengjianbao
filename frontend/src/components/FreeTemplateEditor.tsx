'use client';

import {useEffect, useMemo, useRef, useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {toast} from 'sonner';
import {useConfig} from '@/contexts/ConfigContext';
import {useSidebar} from './Sidebar/SidebarProvider';
import {Dialog,DialogContent,DialogDescription,DialogTitle} from './ui/dialog';
import {Button} from './ui/button';
import {readSample,type FreeTemplate,type Sample} from '@/lib/template-files';
import {analyzeSamples,designRequest,extractTemplate,inspectTemplate,styles,templateReply,type Style} from '@/lib/template-extraction';
import type {FullTemplateItem} from './TemplateManager';
import type {PaginatedTranscriptsResponse} from '@/types';

type Mode='write'|'extract'|'reference';
export type TemplateDraft={mode:Mode;item?:FullTemplateItem;clone?:boolean};

function Preview({text}:{text:string}) {
  return <div className="prose prose-sm dark:prose-invert max-h-[46vh] max-w-none overflow-auto rounded-lg border bg-card p-4 [overflow-wrap:anywhere]">
    <Markdown remarkPlugins={[remarkGfm]} skipHtml components={{img:()=>null,a:({children})=><span>{children}</span>}}>{text}</Markdown>
  </div>;
}

export function FreeTemplateEditor({draft,close,refresh}:{draft:TemplateDraft;close:()=>void;refresh:()=>Promise<void>}) {
  const {modelConfig,isModelConfigLoading}=useConfig();
  const {meetings}=useSidebar();
  const {item,clone}=draft;
  const free=item?.free;
  const [mode,setMode]=useState<Mode>(draft.mode);
  const [name,setName]=useState((item?.name??'')+(clone?' 副本':''));
  const [body,setBody]=useState(free?.markdown??'');
  const [samples,setSamples]=useState<Sample[]>([]);
  const [requirements,setRequirements]=useState('');
  const [style,setStyle]=useState<Style>('smart');
  const [refine,setRefine]=useState(true);
  const [notice,setNotice]=useState('');
  const [previous,setPrevious]=useState('');
  const [change,setChange]=useState('');
  const [pdf,setPdf]=useState(free?.pdf);
  const [attach,setAttach]=useState(!!free?.pdf);
  const [preview,setPreview]=useState(false);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [trial,setTrial]=useState('');
  const [meeting,setMeeting]=useState('');
  const [result,setResult]=useState('');
  const [dirty,mark]=useState(false);
  const active=useRef(true);
  const lock=useRef(false);
  const filePicker = useRef<HTMLInputElement>(null);
  const model=`${modelConfig.provider}:${modelConfig.model}`;
  const native=['openai','claude'].includes(modelConfig.provider.toLowerCase());
  const includePdf=mode==='reference' && attach && !!pdf;
  const template:FreeTemplate={markdown:body,reference:mode==='reference',pdf:includePdf?pdf:undefined};
  const analysis=useMemo(()=>analyzeSamples(mode==='extract'?samples:[]),[samples,mode]);
  const check=useMemo(()=>inspectTemplate(mode==='extract'?body:'',analysis,style),[analysis,style,body,mode]);
  const carry=check.carry;
  const field='w-full rounded-lg border bg-background p-2 text-sm';
  useEffect(()=>{active.current=true;return ()=>{active.current=false;};},[]);
  useEffect(()=>setResult(''),[body,trial,mode,attach,model]);
  useEffect(()=>{setPrevious('');setNotice('');setChange('');},[samples,mode]);
  const dismiss=()=>{if (!busy && (!dirty || window.confirm('关闭后将丢弃未保存的模板修改，继续吗？'))) close();};
  async function work(label:string,operation:()=>Promise<void>) {
    if (lock.current) return;
    lock.current=true;setBusy(label);setError('');
    try {await operation();} catch(failure){setError(String(failure).slice(0,400));}
    finally {lock.current=false;setBusy('');}
  }
  async function loadFiles(files:File[]) {
    if (!files.length) return;
    if (mode === 'extract') {
      const remaining = 3 - samples.length;
      if (files.length > remaining) {
        throw Error(`最多 3 份样例，还可添加 ${remaining} 份。请重新选择文件。`);
      }
    } else if (files.length > 1) {
      throw Error('当前模式一次只能选择一份文件');
    }
    const parsed:Sample[]=[];
    for (const file of files) parsed.push(await readSample(file));
    if (mode === 'extract') {
      setSamples(current => [...current, ...parsed.map(({name, text}) => ({name, text}))]);
      setName(current => current || parsed[0].name.replace(/\.[^.]+$/, ''));
      mark(true);
      return;
    }
    if (body && !window.confirm('用新文件替换编辑区内容？')) return;
    const first=parsed[0];
    setName(current=>current||first.name.replace(/\.[^.]+$/,''));
    setSamples(parsed);setBody(first.text);setPdf(first.pdf);setAttach(false);mark(true);setPreview(false);
  }
  async function loadMeeting(id:string) {
    const parts:string[]=[];
    let offset=0;
    for (;;) {
      const page=await invoke<PaginatedTranscriptsResponse>('api_get_meeting_transcripts',{meetingId:id,limit:250,offset});
      parts.push(...page.transcripts.map(row=>row.speaker?`${row.speaker}：${row.text}`:row.text));
      if (parts.join('\n').length>60000) throw Error('会议较长，请粘贴代表性片段试写');
      if (!page.has_more) break;
      if (!page.transcripts.length) throw Error('会议原文读取不完整');
      offset+=page.transcripts.length;
    }
    setMeeting(id);setTrial(parts.join('\n'));
  }
  async function send(message:string,task:'extract'|'trial'='extract') {
    if (message.length>64000) throw Error('请缩短内容后重试');
    if (!active.current) throw Error('编辑器已关闭');
    return invoke<string>('xiaojian_chat',{message,meetingId:null,reviewModel:model,templateTask:task,trialTemplate:task==='trial'?template:null});
  }
  function replace(text:string,info:string,backup=body) {
    setPrevious(backup);setNotice(info);setBody(text);mark(true);setPreview(false);setError('');
  }
  async function ask(task:'extract'|'trial'|'edit'|'shorten') {
    if (task==='trial') {
      if (check.copied.length && !window.confirm('模板含与样例雷同的长句，可能把旧事实写入新纪要。确认核对过并继续试写？')) return;
      const reply=await send(`本次会议原文：${JSON.stringify(trial)}`,'trial');
      const text=reply.replace(/<think>[\s\S]*?<\/think>/gi,'').trim().replace(/^```(?:md|markdown)?\s*\n([\s\S]*?)\n```$/i,'$1').trim();
      if (!text) throw Error('模型未返回试写内容');
      if (active.current) setResult(text);
    } else if (task==='extract') {
      if (body && !window.confirm('重新提炼会替换当前编辑区，继续吗？')) return;
      let sent=false;
      const output=await extractTemplate(samples,requirements,style,analysis,message=>{
        if (sent) setBusy('正在合并重复结构，精炼初稿');
        sent=true;
        return send(message);
      },refine);
      if (active.current) replace(output.text,output.notice,output.original??body);
    } else {
      const request=task==='edit'?change:'进一步精简，合并同类写法，保留必要的章节、表格、编号与文风，不缩减未来成稿详略。';
      const text=templateReply(await send(designRequest([],request,style,analysis,body)));
      if (task==='shorten' && text.length>=body.length) throw Error('模型没有精简正文，已保留原稿');
      if (active.current) {replace(text,'已按要求调整，请检查正文。');setChange('');}
    }
  }
  async function save() {
    if (carry.length) throw Error('请先在正文中去除下方标记的旧事实');
    if (check.copied.length && !window.confirm('模板仍含与样例雷同的长句，可能把旧事实写入新纪要。确认这些都是通用表述并保存？')) return;
    if (template.reference && !window.confirm(`模板将保留历史样例${includePdf?'和完整 PDF':''}，导出 JSON 也会包含它。确认保存？`)) return;
    const id=clone||!item?`free_${crypto.randomUUID()}`:item.id;
    const description=template.reference?(includePdf?'直接参考 · 含 PDF 原件':'直接参考 · 样例文本'):'自由 Markdown · 按模板撰写';
    await invoke('api_save_custom_template',{id,template:{name:name.trim(),description,free:template,sections:[]}});
    window.dispatchEvent(new Event('templates-updated'));toast.success('模板已保存，可在会议详情或专题中选用');
    await refresh();close();
  }
  function download() {
    const url=URL.createObjectURL(new Blob([body],{type:'text/markdown;charset=utf-8'}));
    const anchor=document.createElement('a');anchor.href=url;anchor.download=`${name.trim()||'模板'}.md`;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const ready=!!body.trim() && body.length<=32000;
  return <Dialog open onOpenChange={open=>{if(!open)dismiss();}}><DialogContent className="max-h-[90vh] max-w-3xl grid-cols-[minmax(0,1fr)] overflow-y-auto">
    <DialogTitle>{item && !clone?'编辑模板':'创建模板'}</DialogTitle>
    <DialogDescription>文件在本机解析。提炼、修改、精简和试写会调用 {model}，外部服务或 Agent 可能联网、留存内容并产生费用。</DialogDescription>
    <fieldset disabled={!!busy} className="min-w-0 space-y-3 text-sm" onChange={()=>mark(true)}>
      <input className={field} aria-label="自由模板名称" placeholder="模板名称，例如：项目评审会" value={name} maxLength={100} onChange={event=>setName(event.target.value)}/>
      <div className="flex flex-wrap gap-2">{(['extract','reference','write'] as Mode[]).map(value=><Button type="button" key={value} size="sm" variant={mode===value?'default':'outline'} onClick={()=>{
        if(value===mode)return;
        if ((body || samples.length) && !window.confirm('切换模式会清空正文和样例，继续吗？'))return;
        setBody('');setSamples([]);setPdf(undefined);setAttach(false);setMode(value);setPreview(false);mark(true);
      }}>{{extract:'AI 提炼',reference:'直接参考',write:'自由编写'}[value]}</Button>)}</div>
      <div className="space-y-2 text-xs text-muted-foreground">
        <p>{mode==='extract'?'可一次多选或分次添加 1–3 份样例，也可只填写需求。仅发送下方可核对的文字。':mode==='reference'?'保留样例，生成时按其格式撰写。请先删除敏感内容。':'可直接写规则、表格和章节，不限结构。不要在模板中保留旧事实。'}</p>
        <input ref={filePicker} key={mode} className={mode==='extract'?'hidden':'block w-full'}
          type="file" aria-label="选择模板文件" accept=".docx,.pdf,.md,.markdown,.txt" multiple={mode==='extract'}
          onChange={event=>{
            const files=Array.from(event.target.files??[]);
            event.target.value='';
            void work('正在本地解析',()=>loadFiles(files));
          }}/>
        {mode==='extract' && <div className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" variant="outline" disabled={samples.length===3} onClick={()=>filePicker.current?.click()}>
            {samples.length===3?'已选满':samples.length?'继续添加样例':'添加样例'}
          </Button>
          <span aria-live="polite">已选 {samples.length} / 3 份 · 共 {analysis.size} 字</span>
        </div>}
        <p>DOCX、PDF、MD、TXT · 每份最多 6 MiB / 32000 字，PDF 最多 60 页</p>
      </div>
      {mode==='extract' && <>{samples.map((sample,index)=><div key={index} className="flex items-start gap-2 rounded-lg border p-2">
        <details className="min-w-0 flex-1"><summary className="cursor-pointer break-all py-1">核对或删改 · {sample.name} · {sample.text.length} 字</summary>
          <textarea aria-label={`样例 ${index+1}`} className={field} rows={6} value={sample.text} onChange={event=>setSamples(samples.map((entry,position)=>position===index?{...entry,text:event.target.value}:entry))}/>
        </details>
        <button type="button" className="shrink-0 px-2 py-1 text-xs text-destructive" aria-label={`移除样例 ${index+1} ${sample.name}`} onClick={()=>{
          setSamples(current=>current.filter((_,position)=>position!==index));
          setError('');
          mark(true);
        }}>移除</button>
      </div>)}
        <textarea className={field} rows={2} placeholder="描述需求，例如：公文语气，保留编号，任务按责任单位列表" value={requirements} onChange={event=>setRequirements(event.target.value)}/>
        <details className="rounded-lg border px-3 py-2"><summary className="cursor-pointer">提炼偏好 · {styles[style]}</summary>
          <select className={`${field} mt-2`} aria-label="提炼模式" value={style} onChange={event=>setStyle(event.target.value as Style)}>
            {Object.entries(styles).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select>
          <p className="mt-1 text-xs text-muted-foreground">智能模式学习结构与行文。精简模式保留关键规则，深度模式细化措辞与条件，仅格式模式保留版式。</p>
        </details>
        {!!samples.length && <label className="block text-xs"><input type="checkbox" checked={refine} onChange={event=>setRefine(event.target.checked)}/> 发现明显冗余或旧事实时自动精炼一次（额外调用可能收费，发送初稿、需求和检查结果）</label>}
        <Button type="button" className="h-auto whitespace-normal" disabled={isModelConfigLoading || (!samples.length && !requirements.trim())} onClick={()=>void work('正在提炼模板',()=>ask('extract'))}>发送样例文字与需求给 AI 提炼</Button>
        <p className="text-xs text-muted-foreground">保存时只保留编辑后的正文，不另存样例。请检查历史姓名、日期和金额；自动检查不能发现全部旧事实。</p></>}
      {mode==='reference' && pdf && <label className="block text-xs"><input type="checkbox" checked={attach} onChange={event=>setAttach(event.target.checked)}/> 保留 PDF 原件。OpenAI / Claude 接口试写和生成时附上完整文件（含未显示的内容），其他接口只用下方文字。{native?'请确认当前模型支持 PDF。':'当前模型走文字模式。'}</label>}
      {mode==='reference' && pdf && !body.trim() && <p>未读到正文时可勾选原件，在下方补充版式说明。仅文本模型无法读取扫描件。</p>}
      {mode==='extract' && !!analysis.size && !!body && <section aria-label="模板检查" className="space-y-1 rounded-lg border bg-muted/30 p-3 text-xs">
        <strong>样例共 {analysis.size} 字 · 模板 {body.length} 字{body.length<analysis.size?` · 精简 ${((1-body.length/analysis.size)*100).toFixed(1)}%`:''}</strong>
        <p>建议模板约 {check.target} 字以内，成稿按实际会议内容展开。</p>
        {!!check.features.length && <p>模板中检测到：{check.features.join('、')}</p>}
        {check.issues.length?<p className="text-amber-700 dark:text-amber-400">建议核对：{check.issues.join('、')}</p>:<p>本地检查未发现明显重复。可换一场会议试写，核对结构和文风。</p>}
        {check.copied.length>0 && <details><summary className="cursor-pointer">查看 {check.copied.length} 行相似内容，确认是否混入旧事实</summary>
          <div className="max-h-32 space-y-2 overflow-auto break-words">{check.copied.map((line,index)=><p key={index}>{line}</p>)}</div>
        </details>}
      </section>}
      {mode!=='reference' && (previous || notice) && <div className="flex flex-wrap items-center gap-2 text-xs" role="status">{notice}
        {!!previous && <button type="button" className="text-primary" onClick={()=>replace(previous,'已切换，可再次切换回来。')}>切换到上一稿</button>}
      </div>}
      <div className="flex flex-wrap items-center gap-3"><strong>{mode==='reference'?'样例文字':'模板正文'} · {body.length} 字</strong><button type="button" className="text-primary" onClick={()=>setPreview(!preview)}>{preview?'编辑正文':'预览排版'}</button><button type="button" disabled={!ready} onClick={download}>导出 MD</button></div>
      {preview?<Preview text={body}/>:<textarea aria-label="模板正文" className={`${field} min-h-48 font-mono`} value={body} onChange={event=>setBody(event.target.value)} placeholder={'# {{会议主题}}\n\n一、讨论结论\n仅记录明确结论。\n\n| 事项 | 责任人 | 期限 |\n| --- | --- | --- |'}/>}
      {!!carry.length && <p role="alert" className="break-all text-destructive">请删除疑似旧事实：{carry.join('、')}</p>}
      {body.length>32000 && <p className="text-destructive">请精简至 32000 字以内</p>}
      {mode!=='reference' && ready && <details className="space-y-2 rounded-lg border p-3"><summary className="cursor-pointer font-medium">用 AI 修改或精简模板</summary>
        <p className="text-xs text-muted-foreground">发送当前模板和本次修改要求，不附加原文件。修改后可切换回上一稿。</p>
        <textarea className={field} rows={2} aria-label="修改要求" value={change} onChange={event=>setChange(event.target.value)} placeholder="例如，按议题组织，保留领导讲话的详略，工作安排改为表格"/>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={isModelConfigLoading||!change.trim()} onClick={()=>void work('正在修改模板',()=>ask('edit'))}>按要求修改</Button>
          <Button type="button" variant="outline" size="sm" disabled={isModelConfigLoading} onClick={()=>void work('正在精简模板',()=>ask('shorten'))}>进一步精简</Button>
        </div>
      </details>}
      <details className="space-y-2 rounded-lg border p-3"><summary className="cursor-pointer font-medium">试写 · 不覆盖正式纪要</summary>
        <select className={field} value={meeting} aria-label="选择试写会议" onChange={event=>{const id=event.target.value;if(id)void work('读取会议',()=>loadMeeting(id));else{setMeeting('');setTrial('');}}}>
          <option value="">粘贴片段或选择已有会议</option>{meetings.map(entry=><option key={entry.id} value={entry.id}>{entry.title}</option>)}
        </select>
        <textarea aria-label="试写原文" className={field} rows={5} value={trial} onChange={event=>setTrial(event.target.value)}/>
        <Button type="button" disabled={!ready||!!carry.length||!trial.trim()||isModelConfigLoading} onClick={()=>void work('正在试写',()=>ask('trial'))}>发送模板、试写原文{includePdf && native?'和 PDF 原件':''}给 AI 试写</Button>
        {result && <Preview text={result}/>}
      </details>
    </fieldset>
    {error && <p role="alert" className="break-all text-sm text-destructive">{error}</p>}
    <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 bg-background py-2"><span role="status">{busy}</span><Button variant="outline" disabled={!!busy} onClick={dismiss}>取消</Button><Button disabled={!!busy||!ready||!name.trim()||!!carry.length} onClick={()=>void work('正在保存',save)}>保存模板</Button></div>
  </DialogContent></Dialog>;
}
