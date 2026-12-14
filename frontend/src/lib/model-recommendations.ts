import type { MeetingApiConfig } from './meeting-api';

export type ChineseCapabilityLevel = 1 | 2 | 3 | 4 | 5;
export type DeviceLoadLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface ModelRecommendation {
  id: string;
  displayName: string;
  shortName: string;
  sceneTag: string;
  summary: string;
  chineseCapability: {
    level: ChineseCapabilityLevel;
    label: string;
    detail: string;
  };
  deviceLoad: {
    level: DeviceLoadLevel;
    label: string;
    requirement: string;
  };
  supportsLivePreview?: boolean;
  /** Higher means better default for Chinese meeting scenes when auto-picking among available local models. */
  chinesePriority: number;
}

export const QWEN_MODEL_RECOMMENDATIONS: Record<string, ModelRecommendation> = {
  'qwen3-asr:1.7b-gpu': {
    id: 'qwen3-asr:1.7b-gpu',
    displayName: 'Qwen3-ASR 1.7B（GPU 高精版）',
    shortName: 'Qwen 1.7B GPU',
    sceneTag: '中文旗舰 · 实时字幕',
    summary: '中文会议、专业术语与中英夹杂识别准确率最高，支持边说边显示实时预览。',
    chineseCapability: {
      level: 5,
      label: '极佳',
      detail: '长句、专有名词与中英混合首选',
    },
    deviceLoad: {
      level: 'high',
      label: '较高负载',
      requirement: '需 NVIDIA 独显（建议 6GB+ 显存）',
    },
    supportsLivePreview: true,
    chinesePriority: 100,
  },
  'qwen3-asr:0.6b-gpu': {
    id: 'qwen3-asr:0.6b-gpu',
    displayName: 'Qwen3-ASR 0.6B（GPU 流畅版）',
    shortName: 'Qwen 0.6B GPU',
    sceneTag: '均衡高效 · 实时字幕',
    summary: '兼顾中文会议识别准确度与显存占用，支持边说边显示实时预览。',
    chineseCapability: {
      level: 4,
      label: '优秀',
      detail: '日常中文与中英混合会议稳定流畅',
    },
    deviceLoad: {
      level: 'medium',
      label: '中等负载',
      requirement: '需 NVIDIA 独显（4GB 显存即可）',
    },
    supportsLivePreview: true,
    chinesePriority: 90,
  },
  'qwen3-asr:0.6b': {
    id: 'qwen3-asr:0.6b',
    displayName: 'Qwen3-ASR 0.6B（CPU 轻量版）',
    shortName: 'Qwen 0.6B 轻量',
    sceneTag: '轻薄本首选 · 中文优化',
    summary: '无需独立显卡，普通办公本即可流畅离线运行，专为中文会议场景优化。',
    chineseCapability: {
      level: 4,
      label: '优秀',
      detail: '日常中文与中英混说准确清晰',
    },
    deviceLoad: {
      level: 'low',
      label: '低负载',
      requirement: '普通电脑 CPU 流畅（建议 8GB 内存）',
    },
    supportsLivePreview: false,
    chinesePriority: 80,
  },
  'qwen3-asr:1.7b': {
    id: 'qwen3-asr:1.7b',
    displayName: 'Qwen3-ASR 1.7B（CPU 高精版）',
    shortName: 'Qwen 1.7B CPU',
    sceneTag: '离线高精',
    summary: '无独显环境下追求更高中文准确率的选择，适合性能较好的多核电脑。',
    chineseCapability: {
      level: 5,
      label: '极佳',
      detail: '复杂中文讨论与专业词汇表现突出',
    },
    deviceLoad: {
      level: 'high',
      label: '较高负载',
      requirement: 'CPU 占用较高（建议 16GB 内存 + 8 核以上）',
    },
    supportsLivePreview: false,
    chinesePriority: 85,
  },
};

export const WHISPER_PRIMARY_MODEL_IDS = [
  'large-v3-turbo',
  'medium-q5_0',
  'large-v3',
] as const;

export const WHISPER_MODEL_RECOMMENDATIONS: Record<string, ModelRecommendation> = {
  'large-v3-turbo': {
    id: 'large-v3-turbo',
    displayName: 'Whisper Large V3 Turbo',
    shortName: 'Whisper Turbo',
    sceneTag: '多语种均衡',
    summary: '兼顾速度与多语种准确度，适合中英日韩等多语种混合会议。',
    chineseCapability: {
      level: 4,
      label: '良好',
      detail: '中文可用，跨语种会议适应性强',
    },
    deviceLoad: {
      level: 'medium',
      label: '中等负载',
      requirement: '建议 8GB+ 内存，有独显或 Apple Silicon 更佳',
    },
    chinesePriority: 65,
  },
  'medium-q5_0': {
    id: 'medium-q5_0',
    displayName: 'Whisper Medium（轻量量化）',
    shortName: 'Whisper Medium',
    sceneTag: '多语种轻量',
    summary: '体积小、响应快，老旧电脑或低配设备进行多语种转写的实用选择。',
    chineseCapability: {
      level: 3,
      label: '实用',
      detail: '常规中文与英文发言基本准确',
    },
    deviceLoad: {
      level: 'low',
      label: '低负载',
      requirement: '普通轻薄本 CPU 可稳定运行',
    },
    chinesePriority: 55,
  },
  'large-v3': {
    id: 'large-v3',
    displayName: 'Whisper Large V3（完整版）',
    shortName: 'Whisper Large V3',
    sceneTag: '多语种高精',
    summary: 'Whisper 家族完整精度版本，适合重要跨国会议离线精转。',
    chineseCapability: {
      level: 4,
      label: '较高',
      detail: '多语种准确度高，中文弱于 Qwen3-ASR',
    },
    deviceLoad: {
      level: 'high',
      label: '高负载',
      requirement: '建议独显或 16GB+ 高性能设备',
    },
    chinesePriority: 60,
  },
  'large-v3-q5_0': {
    id: 'large-v3-q5_0',
    displayName: 'Whisper Large V3（量化版）',
    shortName: 'Whisper V3 量化',
    sceneTag: '多语种压缩',
    summary: '相比完整版显著缩小体积与内存占用，准确度略有折中。',
    chineseCapability: {
      level: 4,
      label: '良好',
      detail: '多语种识别稳定',
    },
    deviceLoad: {
      level: 'medium',
      label: '中等负载',
      requirement: '建议 8GB+ 内存',
    },
    chinesePriority: 58,
  },
  small: {
    id: 'small',
    displayName: 'Whisper Small',
    shortName: 'Whisper Small',
    sceneTag: '入门轻量',
    summary: '轻量级多语种模型，中文专业词易出现同音错字，仅建议低配备用。',
    chineseCapability: {
      level: 2,
      label: '一般',
      detail: '中文会议易出现同音词误差',
    },
    deviceLoad: {
      level: 'low',
      label: '低负载',
      requirement: '低配设备也可快速运行',
    },
    chinesePriority: 40,
  },
};

export type OnlinePresetKey = 'bailian-streaming' | 'bailian-segmented' | 'openai' | 'custom';

export interface OnlinePresetRecommendation extends ModelRecommendation {
  key: OnlinePresetKey;
  recommended?: boolean;
}

export const ONLINE_PRESET_RECOMMENDATIONS: OnlinePresetRecommendation[] = [
  {
    key: 'bailian-streaming',
    id: 'qwen-audio-3.1-asr-flash-streaming',
    displayName: '百炼 Qwen 实时转写',
    shortName: '百炼实时转写',
    sceneTag: '推荐 · 中文会议首选',
    summary: '阿里云百炼实时流式识别，边说边出中文字幕，并支持逐句区分说话人。',
    chineseCapability: {
      level: 5,
      label: '旗舰级',
      detail: '中文、口音、专业词与实时字幕最佳',
    },
    deviceLoad: {
      level: 'minimal',
      label: '极低负载',
      requirement: '云端算力识别，轻薄本零压力',
    },
    supportsLivePreview: true,
    chinesePriority: 120,
    recommended: true,
  },
  {
    key: 'bailian-segmented',
    id: 'qwen3-asr-flash',
    displayName: '百炼 Qwen 分段转写',
    shortName: '百炼分段转写',
    sceneTag: '中文高精 · 稳定',
    summary: '按发言停顿整句上传识别，上下文更完整，网络波动时更稳健。',
    chineseCapability: {
      level: 5,
      label: '极佳',
      detail: '中文与中英混合整句识别精准',
    },
    deviceLoad: {
      level: 'minimal',
      label: '极低负载',
      requirement: '云端算力识别，本机几乎零消耗',
    },
    supportsLivePreview: false,
    chinesePriority: 110,
  },
  {
    key: 'openai',
    id: 'gpt-4o-mini-transcribe',
    displayName: 'OpenAI 音频转写',
    shortName: 'OpenAI 转写',
    sceneTag: '跨国多语种',
    summary: '适合全英文或跨国多语种会议，使用 OpenAI 官方语音接口。',
    chineseCapability: {
      level: 4,
      label: '良好',
      detail: '英文与多语种突出，中文略逊于百炼',
    },
    deviceLoad: {
      level: 'minimal',
      label: '极低负载',
      requirement: '云端算力识别，需可访问 OpenAI 网络',
    },
    supportsLivePreview: false,
    chinesePriority: 95,
  },
  {
    key: 'custom',
    id: 'custom',
    displayName: '自定义兼容接口',
    shortName: '自定义接口',
    sceneTag: '企业 / 进阶',
    summary: '连接团队自建或第三方 OpenAI 兼容语音转写服务。',
    chineseCapability: {
      level: 3,
      label: '取决于服务',
      detail: '识别效果由目标模型决定',
    },
    deviceLoad: {
      level: 'minimal',
      label: '极低负载',
      requirement: '由远端服务器承担算力',
    },
    supportsLivePreview: false,
    chinesePriority: 50,
  },
];

export interface LocalHardwareGuidance {
  recommendedModelId: string;
  alternativeModelId: string;
  headline: string;
  detail: string;
}

export function getLocalHardwareGuidance(gpuAvailable: boolean): LocalHardwareGuidance {
  if (gpuAvailable) {
    return {
      recommendedModelId: 'qwen3-asr:1.7b-gpu',
      alternativeModelId: 'qwen3-asr:0.6b-gpu',
      headline: '已检测到 NVIDIA 显卡加速，推荐优先使用 Qwen3-ASR GPU 版',
      detail:
        '显存 6GB 及以上推荐 1.7B 高精版（中文会议识别最佳）；4GB 显存推荐 0.6B 流畅版，两者均支持边说边显示实时字幕。',
    };
  }
  return {
    recommendedModelId: 'qwen3-asr:0.6b',
    alternativeModelId: 'qwen3-asr:1.7b',
    headline: '当前为 CPU 运行环境，推荐优先使用 Qwen3-ASR 0.6B 轻量版',
    detail:
      '普通轻薄本即可流畅完成中文及中英混合会议转写；若内存 ≥16GB 且更看重复杂术语准确率，可选 1.7B CPU 版，或切换至联网模式零负担运行。',
  };
}

export function getWhisperRecommendation(modelName: string): ModelRecommendation {
  const exact = WHISPER_MODEL_RECOMMENDATIONS[modelName];
  if (exact) return exact;
  const isTinyOrBase = modelName.startsWith('tiny') || modelName.startsWith('base');
  return {
    id: modelName,
    displayName: `Whisper ${modelName}`,
    shortName: `Whisper ${modelName}`,
    sceneTag: isTinyOrBase ? '极速测试' : '多语种扩展',
    summary: isTinyOrBase
      ? '体积极小但中文准确率有限，仅建议用于快速测试或超低配设备。'
      : 'Whisper 扩展版本，适合有特定多语种或量化需求的用户。',
    chineseCapability: {
      level: isTinyOrBase ? 2 : 3,
      label: isTinyOrBase ? '较弱' : '一般',
      detail: isTinyOrBase ? '中文会议错字较多，不推荐正式会议' : '多语种通用，中文弱于 Qwen3-ASR',
    },
    deviceLoad: {
      level: isTinyOrBase ? 'low' : 'medium',
      label: isTinyOrBase ? '低负载' : '中等负载',
      requirement: isTinyOrBase ? '几乎所有电脑均可运行' : '视模型体积而定',
    },
    chinesePriority: isTinyOrBase ? 20 : 45,
  };
}

export function renderCapabilityStars(level: ChineseCapabilityLevel): string {
  return `${'★'.repeat(level)}${'☆'.repeat(5 - level)}`;
}

export function formatActiveTranscriptionLabel(
  provider: string,
  model: string,
  apiConfig?: MeetingApiConfig | null
): string {
  if (provider === 'qwen') {
    return QWEN_MODEL_RECOMMENDATIONS[model]?.shortName ?? (model || 'Qwen3-ASR');
  }
  if (provider === 'localWhisper') {
    return WHISPER_MODEL_RECOMMENDATIONS[model]?.shortName ?? (model ? `Whisper ${model}` : 'Whisper');
  }
  if (provider === 'parakeet') {
    return model ? `Parakeet ${model}` : 'Parakeet';
  }
  if (provider === 'meeting-api') {
    if (apiConfig?.mode === 'online') {
      if (apiConfig.protocol === 'bailian-streaming') return '百炼实时转写';
      if (apiConfig.protocol === 'qwen-chat' && apiConfig.model === 'qwen3-asr-flash') {
        return '百炼分段转写';
      }
      return apiConfig.model || model || '联网接口';
    }
    if (apiConfig?.mode === 'local') {
      return `本机服务 · ${apiConfig.model || model || 'Qwen3-ASR'}`;
    }
    if (model === 'qwen-audio-3.1-asr-flash-streaming') return '百炼实时转写';
    return model || '转写服务';
  }
  return model || '未选择模型';
}
