import { expect, test } from 'bun:test';
import { recommendDevice, BASIC_ASR } from '../../src/lib/onboarding-device';

const workstation = { cores: 8, ramMb: 15800, summary: 'qwen3.5:4b' };

test('检测缺失时不假设有显卡或高配 CPU', () => {
  const profile = recommendDevice({}, {});
  expect(profile.asr).toBe(BASIC_ASR);
  expect(profile.summary).toBe('qwen3.5:2b');
  expect(profile.warning).toContain('保守');
});

test('独显存在但缺少运行库时使用 CPU 并提示原因', () => {
  const profile = recommendDevice(workstation, {hasNvidiaGpu: true, vramMb: 8192, probeOk: false});
  expect(profile.asr).toBe('qwen3-asr:1.7b');
  expect(profile.warning).toContain('运行库');
  expect(profile.summary).toBe('qwen3.5:4b');
});

test('可用 CUDA 按显存选择中文 GPU 模型，未知显存不冒进', () => {
  const choose = (vramMb?: number) => recommendDevice({}, {vramMb, probeOk: true}).asr;
  expect(choose(8192)).toBe('qwen3-asr:1.7b-gpu');
  expect(choose(4096)).toBe('qwen3-asr:0.6b-gpu');
  expect(choose(2048)).toBe(BASIC_ASR);
  expect(choose()).toBe(BASIC_ASR);
});

test('内存或核心数不足均推荐中文轻量版，低内存提示分开下载', () => {
  expect(recommendDevice({...workstation, cores: 4}, {}).asr).toBe(BASIC_ASR);
  const low = recommendDevice({ramMb: 4096, cores: 8}, {});
  expect(low.asr).toBe(BASIC_ASR);
  expect(low.reason).toContain('内存偏紧');
});
