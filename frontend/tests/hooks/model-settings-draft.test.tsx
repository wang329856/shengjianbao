import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ModelConfig } from '../../src/components/ModelSettingsModal';

const originals = {
  config: { ...await import('../../src/contexts/ConfigContext') },
  sidebar: { ...await import('../../src/components/Sidebar/SidebarProvider') },
  downloads: { ...await import('../../src/contexts/OllamaDownloadContext') },
  builtin: { ...await import('../../src/components/BuiltInModelManager') },
  core: { ...await import('@tauri-apps/api/core') },
  select: { ...await import('../../src/components/ui/select') },
};
const saved: ModelConfig = { provider: 'builtin-ai', model: 'saved-local', whisperModel: 'large-v3',
  customOpenAIEndpoint: 'http://localhost:8000/v1', customOpenAIModel: 'saved-api', customOpenAIApiKey: 'fixture-key' };
const commits: ModelConfig[] = [];
const downloadingModels = new Set<string>();
const setup = () => {
  const Container = ({ children }: any) => <div>{children}</div>;
  mock.module('../../src/components/ui/select', () => ({ ...originals.select, Select: Container, SelectTrigger: Container, SelectContent: Container, SelectItem: Container, SelectValue: () => null }));
  mock.module('../../src/contexts/ConfigContext', () => ({ ...originals.config, useConfig: () => ({ modelConfig: saved, setModelConfig: (value: ModelConfig) => commits.push(value), providerApiKeys: {} }) }));
  mock.module('../../src/components/Sidebar/SidebarProvider', () => ({ ...originals.sidebar, useSidebar: () => ({ serverAddress: '' }) }));
  mock.module('../../src/contexts/OllamaDownloadContext', () => ({ ...originals.downloads, useOllamaDownload: () => ({ downloadingModels, isDownloading: () => false, getProgress: () => 0 }) }));
  mock.module('../../src/components/BuiltInModelManager', () => ({ ...originals.builtin, BuiltInModelManager: ({ onModelSelect }: any) => <button onClick={() => onModelSelect('draft-local')}>选择本机模型</button> }));
  mock.module('@tauri-apps/api/core', () => ({ ...originals.core, invoke: async (command: string) => command === 'builtin_ai_list_models' ? [] : false }));
};
setup();
const { ModelSettingsModal } = await import('../../src/components/ModelSettingsModal');
const { ModelSourcePicker } = await import('../../src/components/ModelSourcePicker');
let renderer: ReactTestRenderer | undefined;
beforeEach(() => { setup(); commits.length = 0; });
afterEach(() => { act(() => renderer?.unmount()); renderer = undefined; });
afterAll(() => {
  mock.module('../../src/contexts/ConfigContext', () => originals.config);
  mock.module('../../src/components/Sidebar/SidebarProvider', () => originals.sidebar);
  mock.module('../../src/contexts/OllamaDownloadContext', () => originals.downloads);
  mock.module('../../src/components/BuiltInModelManager', () => originals.builtin);
  mock.module('@tauri-apps/api/core', () => originals.core);
  mock.module('../../src/components/ui/select', () => originals.select);
});
async function show(onSave: (value: ModelConfig) => Promise<void>) {
  await act(async () => { renderer = create(<ModelSettingsModal modelConfig={saved} setModelConfig={() => { throw new Error('unused prop'); }} onSave={onSave} skipInitialFetch />); });
}
const saveButton = () => renderer!.root.findAllByType('button').find(button => button.children.includes('保存设置'))!;

test('real form keeps model selection local until Save succeeds', async () => {
  const persisted: ModelConfig[] = [];
  await show(async value => { persisted.push(value); });
  act(() => renderer!.root.findAllByType('button').find(button => button.children.includes('选择本机模型'))!.props.onClick());
  expect(commits).toEqual([]); expect(saved.model).toBe('saved-local'); expect(persisted).toEqual([]);
  await act(async () => { await saveButton().props.onClick(); });
  expect(persisted[0].model).toBe('draft-local'); expect(commits[0].model).toBe('draft-local');
});
test('real form can switch API source without changing active configuration; failed Save leaves it unchanged', async () => {
  await show(async () => { throw new Error('write failed'); });
  await act(async () => renderer!.root.findByType(ModelSourcePicker).props.onChange('custom-openai'));
  expect(commits).toEqual([]); expect(saved.provider).toBe('builtin-ai');
  await act(async () => { await saveButton().props.onClick(); });
  expect(commits).toEqual([]);
  expect(JSON.stringify(renderer!.toJSON())).toContain('保存失败，请重试');
});
