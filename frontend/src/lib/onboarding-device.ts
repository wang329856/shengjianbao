export interface DeviceInfo {
  ramMb?: number;
  cores?: number;
  summary?: string;
}

export interface CudaInfo {
  hasNvidiaGpu?: boolean;
  gpuName?: string;
  vramMb?: number;
  probeOk?: boolean;
}

export const BASIC_ASR = 'qwen3-asr:0.6b';
export const MULTILINGUAL_ASR = 'large-v3-turbo';

export function recommendDevice(device: DeviceInfo, cuda: CudaInfo) {
  const ram = device.ramMb ?? 0;
  const vram = cuda.vramMb ?? 0;
  const gpu = cuda.probeOk && vram >= 4000;
  const powerfulCpu = ram >= 14 * 1024 && (device.cores ?? 0) >= 8;
  const asr = gpu ? (vram >= 6000 ? 'qwen3-asr:1.7b-gpu' : 'qwen3-asr:0.6b-gpu')
    : powerfulCpu ? 'qwen3-asr:1.7b' : BASIC_ASR;
  const summary = device.summary === 'qwen3.5:4b' ? device.summary : 'qwen3.5:2b';
  const specs = [ram ? (ram / 1024).toFixed(1) + ' GiB 内存' : '内存未知',
    device.cores ? device.cores + ' 核 CPU' : '核心数未知',
    cuda.gpuName, vram ? (vram / 1024).toFixed(1) + ' GiB 显存' : null].filter(Boolean).join(' · ');
  const reason = gpu ? 'CUDA 自检通过，推荐用显卡加速中文转写，可开启实时预览。'
    : powerfulCpu ? '多核和内存条件较好，中文术语较多时可用高精版；录音卡顿可换轻量版。'
    : ram > 0 && ram < 7168 ? '内存偏紧，建议先只下载轻量转写，纪要可稍后配置。'
    : '先用轻量版识别中文，不需要独显。';
  const warning = cuda.hasNvidiaGpu && !cuda.probeOk ? '未通过 CUDA 自检，可在语音转写设置检查运行库。'
    : cuda.probeOk && !gpu ? '显存不足或未知，暂不推荐 GPU 版。'
    : !ram ? '部分配置未能读取，采用保守推荐。' : '';
  return { asr, summary, specs, reason, warning };
}
