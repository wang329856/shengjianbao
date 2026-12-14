'use client';
import { useId } from 'react';
import { Input } from './ui/input';
import { Button } from './ui/button';

export function ApiModelField({ value, onChange, models, loading, status, error, onFetch, canFetch = true }: {
  value: string; onChange(value: string): void; models: string[]; loading: boolean; status: string; error: string;
  onFetch(): void; canFetch?: boolean;
}) {
  const id = useId();
  return <div className="space-y-2">
    <label htmlFor={id} className="text-sm font-medium">模型</label>
    <div className="flex flex-wrap gap-2">
      <Input id={id} list={`${id}-models`} aria-label="模型 ID" autoComplete="off" value={value} onChange={event => onChange(event.target.value)}
        placeholder="输入或选择模型 ID" className="min-w-32 flex-1" />
      <datalist id={`${id}-models`}>{models.map(model => <option key={model} value={model} />)}</datalist>
      <Button type="button" variant="outline" disabled={loading || !canFetch} onClick={onFetch}>{loading ? '获取中…' : '获取模型'}</Button>
    </div>
    {status && <p role="status" className="text-xs text-gray-500">{status}</p>}
    {error && <p role="alert" className="text-xs text-red-600">{error}；也可以手动填写模型 ID。</p>}
  </div>;
}
