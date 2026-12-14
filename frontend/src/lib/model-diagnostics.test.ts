import { describe, expect, test } from 'bun:test';
import {
  formatDiagnosticMarkdown,
  formatEnvironmentMarkdown,
  sanitizeDiagnosticText,
  type DiagnosticEnvironment,
  type ModelTestReport,
} from './model-diagnostics';

const SAMPLE_ENV: DiagnosticEnvironment = {
  appVersion: '0.8.0',
  os: 'windows',
  arch: 'x86_64',
  cpuCores: 16,
  whisperBackend: 'cuda',
  cudaProbeAvailable: true,
  cudaProbeDetail: 'NVIDIA CUDA 推理组件就绪',
};

describe('model-diagnostics', () => {
  test('sanitizeDiagnosticText redacts Bearer tokens and sk- keys', () => {
    const raw = 'Authorization: Bearer secret_token_123 failed with key sk-abc123456789xyz';
    const sanitized = sanitizeDiagnosticText(raw);
    expect(sanitized).not.toContain('secret_token_123');
    expect(sanitized).not.toContain('sk-abc123456789xyz');
    expect(sanitized).toContain('Bearer [REDACTED]');
    expect(sanitized).toContain('sk-[REDACTED]');
  });

  test('formatDiagnosticMarkdown shares status and known backend without raw messages', () => {
    const report: ModelTestReport = {
      ok: false,
      category: '联网转写服务',
      provider: 'meeting-api',
      model: 'qwen-audio-3.1-asr-flash-streaming',
      backend: '百炼实时 WebSocket',
      elapsedMs: 312,
      summary: '百炼实时服务连接失败',
      detail: 'HTTP 401 with Bearer sk-verysecretkey12345',
      suggestion: '请核对 DashScope API Key 是否正确',
      environment: SAMPLE_ENV,
    };

    const md = formatDiagnosticMarkdown(report);
    expect(md).toContain('❌ 失败');
    expect(md).toContain('v0.8.0');
    expect(md).toContain('312 ms');
    expect(md).toContain('百炼实时 WebSocket');
    expect(md).not.toContain(report.suggestion);
    expect(md).not.toContain(report.summary);
    expect(md).not.toContain(report.model);
    expect(md).not.toContain('sk-verysecretkey12345');
  });

  test('both clipboard formats omit arbitrary model, server and hardware strings', () => {
    const privateText = 'private-data (user@example.test) https://example.test/?token=abc123';
    const environment = {
      ...SAMPLE_ENV, appVersion: privateText, os: privateText, arch: privateText,
      whisperBackend: privateText, cudaProbeDetail: privateText,
    };
    const markdown = formatDiagnosticMarkdown({
      ok: true, elapsedMs: 22, category: privateText, provider: privateText, model: privateText,
      backend: privateText, summary: privateText, detail: privateText, suggestion: privateText, environment,
    });
    expect(markdown).not.toContain('private-data');
    expect(formatEnvironmentMarkdown(environment)).not.toContain('private-data');
  });

  test('local detail removes repeated credentials, URLs, emails and home paths', () => {
    const raw = 'Bearer first BEARER second api_key="third" https://example.test/?token=fourth user@example.test C:\\Users\\Sample Name\\notes';
    expect(sanitizeDiagnosticText(raw)).not.toMatch(/first|second|third|fourth|example|Sample/);
  });

  test('formatEnvironmentMarkdown prints clean environment info', () => {
    const md = formatEnvironmentMarkdown(SAMPLE_ENV);
    expect(md).toContain('v0.8.0');
    expect(md).toContain('windows / x86_64');
    expect(md).toContain('NVIDIA CUDA 状态');
  });
});
