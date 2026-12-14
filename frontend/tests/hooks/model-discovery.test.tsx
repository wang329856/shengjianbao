import { afterEach, expect, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useModelDiscovery } from '../../src/hooks/useModelDiscovery';
let load: () => Promise<string[]>;
let discovery: ReturnType<typeof useModelDiscovery>;
let renderer: ReactTestRenderer | undefined;
function View({ identity }: { identity: string }) { discovery = useModelDiscovery(identity, load); return null; }
async function show(identity: string) { await act(async () => { if (renderer) renderer.update(<View identity={identity} />); else renderer = create(<View identity={identity} />); }); }
afterEach(() => { act(() => renderer?.unmount()); renderer = undefined; });
const deferred = () => { let resolve!: (models: string[]) => void; const promise = new Promise<string[]>(yes => { resolve = yes; }); return { promise, resolve }; };

test('does not fetch on mount; deduplicates discovery without changing selected model', async () => {
  let reads = 0; load = async () => { reads++; return ['z', 'a', 'z', '']; };
  await show('a'); expect(reads).toBe(0);
  await act(async () => { await discovery.fetchModels(); });
  expect(discovery.models).toEqual(['a', 'z']); expect(discovery.status).toBe('已获取 2 个模型');
});
test('discard responses from edited endpoints, credentials or providers', async () => {
  const old = deferred(); load = () => old.promise;
  await show('old'); let pending!: Promise<void>; act(() => { pending = discovery.fetchModels(); });
  load = async () => ['new-model']; await show('new'); expect(discovery.models).toEqual([]);
  await act(async () => { await discovery.fetchModels(); });
  await act(async () => { old.resolve(['obsolete']); await pending; });
  expect(discovery.models).toEqual(['new-model']);
});
test('failed or unsupported discovery remains retryable and permits manual model input', async () => {
  load = async () => { throw new Error('not supported'); }; await show('a');
  await act(async () => { await discovery.fetchModels(); }); expect(discovery.error).toContain('not supported');
  load = async () => []; await show('a');
  await act(async () => { await discovery.fetchModels(); }); expect(discovery.error).toBe(''); expect(discovery.status).toContain('手动填写');
});
