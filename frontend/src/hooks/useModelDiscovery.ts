'use client';
import { useEffect, useRef, useState } from 'react';

/** A list belongs to the exact unsaved connection. Old responses never replace a new connection. */
export function useModelDiscovery(identity: string, load: () => Promise<string[]>) {
  const owner = useRef(identity);
  owner.current = identity;
  const request = useRef(0);
  const [state, setState] = useState({ identity: '', models: [] as string[], loading: false, status: '', error: '' });
  useEffect(() => () => { request.current++; }, [identity]);
  const fetchModels = async () => {
    const generation = ++request.current;
    setState({ identity, models: [], loading: true, status: '', error: '' });
    try {
      const models = [...new Set((await load()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
      if (generation !== request.current || owner.current !== identity) return;
      setState({ identity, models, loading: false, status: models.length ? `已获取 ${models.length} 个模型` : '服务未提供模型列表，可手动填写', error: '' });
    } catch (error) {
      if (generation !== request.current || owner.current !== identity) return;
      setState({ identity, models: [], loading: false, status: '', error: String(error) });
    }
  };
  return { ...(state.identity === identity ? state : { models: [], loading: false, status: '', error: '' }), fetchModels };
}
