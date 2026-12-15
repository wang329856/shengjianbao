import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';

export function useRefinement(open: boolean) {
  const [enabled, enable] = useState(false);
  const [model, select] = useState('');
  const [count, change] = useState('');
  const [models, load] = useState<Array<{id:string; displayName:string; status:{type:string}}>>([]);
  useEffect(() => {
    if (!open) return;
    let active = true;
    invoke<typeof models>('speaker_list_models').then(list => {
      if (active) load(list.filter(item => item.status.type === 'available'));
    }).catch(console.warn);
    invoke<{autoDiarize:boolean; numSpeakers?:number}>('get_meeting_api_config').then(config => {
      if (active) { enable(config.autoDiarize); change(String(config.numSpeakers ?? '')); select(''); }
    }).catch(console.warn);
    return () => { active = false; };
  }, [open]);
  const valid = !count || (/^\d+$/.test(count) && Number(count) >= 1 && Number(count) <= 50);
  return { enabled, enable, valid, options: { model, count: count ? Number(count) : null }, fields: (
    <div className="grid min-w-0 grid-cols-1 gap-3 text-sm sm:grid-cols-[minmax(0,1fr)_9rem]">
      <div className="min-w-0">本机声纹模型
        <Select value={model || 'default'} onValueChange={value=>select(value==='default'?'':value)}>
          <SelectTrigger aria-label="本机声纹模型" className="mt-1 h-auto min-h-9 min-w-0 gap-2 whitespace-normal text-left [overflow-wrap:anywhere] [&>span]:line-clamp-none [&>span]:min-w-0 [&>svg]:shrink-0"><SelectValue/></SelectTrigger>
          <SelectContent collisionPadding={12} className="w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-1.5rem)] min-w-0 [overflow-wrap:anywhere] [&_[data-radix-select-viewport]]:min-w-0">
            <SelectItem value="default">使用默认模型</SelectItem>
            {models.map(item=><SelectItem className="whitespace-normal [&>span]:min-w-0" key={item.id} value={item.id}>{item.displayName}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <label className="min-w-0">发言人数（可选）<input type="text" inputMode="numeric" value={count} aria-invalid={!valid} onChange={event => change(event.target.value)} placeholder="留空自动识别" className="mt-1 block w-full rounded border bg-background p-2"/></label>
      <p className="col-span-full text-xs text-muted-foreground">{valid ? '仅对本次精校生效。保留人工标注和主动清空的说话人。' : '请输入 1–50 的整数或留空。'}</p>
    </div>
  ) };
}
