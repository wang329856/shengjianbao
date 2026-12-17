'use client';
import {useEffect,useState} from 'react';
import {XiaojianCompanion} from './mascot/XiaojianCompanion';
import {XiaojianGuideModal} from './mascot/XiaojianGuideModal';
import {Switch} from './ui/switch';
import {useTopicAI} from './TopicAI';

const preference='shengjian.assistant.visible';
function useVisible(){
  const [visible,setVisible]=useState<boolean>();
  useEffect(()=>{
    const refresh=()=>setVisible(localStorage.getItem(preference)!=='false');
    refresh();window.addEventListener(preference,refresh);
    return ()=>window.removeEventListener(preference,refresh);
  },[]);
  return visible;
}
export function AssistantHost(){
  const visible=useVisible();
  const [guide,show]=useState(false);
  useEffect(()=>{
    if(visible!==false)return;
    const open=()=>show(true);
    window.addEventListener('xiaojian-open-guide',open);
    return ()=>window.removeEventListener('xiaojian-open-guide',open);
  },[visible]);
  return visible?<XiaojianCompanion/>:<XiaojianGuideModal open={guide} onOpenChange={show}/>;
}
export function AssistantSettings(){
  const visible=useVisible();
  const ai=useTopicAI(true);
  return <section className="bento-tile space-y-5 p-6 text-sm">
    <div className="flex items-center justify-between gap-4"><strong>显示悬浮小助手</strong>
      <Switch aria-label="显示悬浮小助手" disabled={visible===undefined} checked={visible??false} onCheckedChange={value=>{
        localStorage.setItem(preference,String(value));window.dispatchEvent(new Event(preference));
      }}/></div>
    <p>关闭后立即隐藏小包记，不影响录音、专题分析和纪要生成。</p>
    <button className="text-primary" onClick={()=>window.dispatchEvent(new Event('xiaojian-open-guide'))}>打开新手引导</button>
    <hr/>{ai.picker}<p className="text-xs text-muted-foreground">记忆提取、项目概览、会前简报共用此选择。可以单独使用已下载的内置模型，或调用智能纪要中配置的服务。外部请求需确认。</p>
  </section>;
}
