'use client';
import { useConfig } from '@/contexts/ConfigContext';
import type { ReviewRow } from '@/lib/meeting-review';

interface ConfidenceIndicatorProps {
  review?: ReviewRow;
  confidence?: number | null;
  showIndicator?: boolean;
}

export const ConfidenceIndicator: React.FC<ConfidenceIndicatorProps> = ({
  review,
  confidence,
  showIndicator = true,
}) => {
  const {showConfidenceIndicator, confidenceProblems} = useConfig();
  if (!showIndicator || !showConfidenceIndicator) return null;
  return <ConfidenceDot confidence={confidence} problemsOnly={confidenceProblems} review={review}/>;
};

export function ConfidenceDot({confidence, problemsOnly, review}: {confidence?: number|null; problemsOnly:boolean; review?:ReviewRow}) {
  if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    if (review && !review.ignored) {
      if (problemsOnly && review.risk==='low') return null;
      const [label,color] = {low:['低','bg-green-500'], medium:['中','bg-orange-500'], high:['高','bg-red-500']}[review.risk];
      const description=`AI 校对风险${label} · ${review.reason}`;
      return <span role="img" tabIndex={0} title={description} aria-label={description} className={`mt-2 h-3 w-3 shrink-0 rounded-full ${color}`}/>;
    }
    if (problemsOnly) return null;
    const hint = '未评分：本段没有可用的模型置信度，不代表识别错误';
    return <span tabIndex={0} role="img" title={hint} aria-label={hint} className="mt-2 h-3 w-3 shrink-0 rounded-full border-2 border-slate-500 dark:border-slate-400"/>;
  }
  if (problemsOnly && confidence >= 0.8) return null;

  // Get color class based on confidence threshold
  const getColorClass = (conf: number): string => {
    if (conf >= 0.8) return 'bg-green-500'; // 80-100%: High confidence
    if (conf >= 0.7) return 'bg-yellow-500'; // 70-79%: Good confidence
    if (conf >= 0.4) return 'bg-orange-500'; // 40-79%: Medium confidence
    return 'bg-red-500'; // Below 50%: Low confidence
  };

  // Get descriptive label for accessibility
  const getConfidenceLabel = (conf: number): string => {
    if (conf >= 0.8) return '高置信度';
    if (conf >= 0.7) return '较高置信度';
    if (conf >= 0.4) return '中等置信度';
    return '低置信度';
  };

  const confidencePercent = Math.floor(confidence * 100 + 1e-8);
  const colorClass = getColorClass(confidence);
  const label = getConfidenceLabel(confidence);

  return (
    <span
      role="img"
      className={`mt-2 h-3 w-3 shrink-0 rounded-full ${colorClass}`}
      tabIndex={0}
      title={`模型识别置信度 ${confidencePercent}% · ${label}，并非正确率${confidence<0.8?'，建议回听':''}`}
      aria-label={`模型识别置信度：${confidencePercent}%`}
    />
  );
};
