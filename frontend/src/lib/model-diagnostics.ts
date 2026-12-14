export interface DiagnosticEnvironment {
  appVersion: string;
  os: string;
  arch: string;
  cpuCores: number;
  whisperBackend: string;
  cudaProbeAvailable: boolean;
  cudaProbeDetail: string;
}

export interface ModelTestReport {
  ok: boolean;
  category: string;
  provider: string;
  model: string;
  backend: string;
  elapsedMs: number;
  summary: string;
  detail: string;
  suggestion: string;
  environment: DiagnosticEnvironment;
}

export function sanitizeDiagnosticText(text: string): string {
  return text
    .replace(/\b(?:https?|wss?):\/\/[^\s"']+/gi, '[URL]')
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer [REDACTED]')
    .replace(/\b(api[_-]?key|access[_-]?token|token|password|secret)["']?\s*[:=]\s*["']?[^\s"',;]+/gi, '$1=[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, 'sk-[REDACTED]')
    .replace(/(?:[A-Za-z]:[\\/]|\\\\|\/(?:Users|home)\/)[^"'\r\n]*/gi, '[PATH]')
    .replace(/[\w.+-]+@[\w.-]+\.\w+/g, '[EMAIL]')
    .trim();
}

function known(value: string, options: string[]): string {
  return options.includes(value) ? value : '其他';
}

function environmentLines(env: DiagnosticEnvironment): string[] {
  const version = /^\d+\.\d+\.\d+$/.test(env.appVersion) ? `v${env.appVersion}` : '未知';
  const system = known(env.os, ['windows', 'macos', 'linux']);
  const arch = known(env.arch, ['x86', 'x86_64', 'aarch64', 'arm']);
  const backend = known(env.whisperBackend.toLowerCase(), ['cpu', 'cuda', 'vulkan', 'metal', 'hipblas']);
  return [
    `- **应用版本**：${version}`,
    `- **系统架构**：${system} / ${arch}`,
    `- **CPU 逻辑核数**：${Number.isSafeInteger(env.cpuCores) ? env.cpuCores : '未知'}`,
    `- **Whisper 编译后端**：${backend}`,
    `- **NVIDIA CUDA 状态**：${env.cudaProbeAvailable ? '可用' : '不可用'}`,
  ];
}

export function formatDiagnosticMarkdown(report: ModelTestReport): string {
  const category = known(report.category, ['本地转写模型', '联网转写服务', '说话人识别模型', '智能纪要模型']);
  const backend = known(report.backend, [
    'Qwen3-ASR 原生 CUDA GPU', 'Qwen3-ASR ONNX CPU', '百炼实时 WebSocket', 'Qwen 音频接口',
    'OpenAI 音频兼容接口', 'sherpa-onnx CPU', '本地 Agent', '本地 CLI Agent', '内置 llama-helper',
    'Ollama 服务', '云端 API', 'API 接口', 'Whisper (Cpu)', 'Whisper (Cuda)', 'Whisper (Vulkan)',
    'Whisper (Metal)', 'Whisper (HipBlas)',
  ]);
  return [
    '### 生煎包模型诊断报告',
    `- **测试结果**：${report.ok ? '✅ 通过' : '❌ 失败'}`,
    `- **模型类别**：${category}`,
    `- **运行后端**：${backend}`,
    `- **耗时**：${Number.isSafeInteger(report.elapsedMs) ? `${report.elapsedMs} ms` : '未知'}`,
    '',
    '#### 运行环境',
    ...environmentLines(report.environment),
  ].join('\n');
}

export function formatEnvironmentMarkdown(env: DiagnosticEnvironment): string {
  return ['### 生煎包本机环境诊断', ...environmentLines(env)].join('\n');
}
