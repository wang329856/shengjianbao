'use client';

import { Switch } from './ui/switch';
import { FlaskConical, AlertCircle } from 'lucide-react';
import { useConfig } from '@/contexts/ConfigContext';
import {
  BetaFeatureKey,
  BETA_FEATURE_NAMES,
  BETA_FEATURE_DESCRIPTIONS,
} from '@/types/betaFeatures';
import { BentoCard } from '@/components/design-system/BentoGrid';

export function BetaSettings() {
  const { betaFeatures, toggleBetaFeature } = useConfig();
  const featureOrder: BetaFeatureKey[] = ['importAndRetranscribe'];

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 rounded-2xl border border-warning/35 bg-warning/10 p-4">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
        <div className="text-sm">
          <p className="font-semibold text-foreground">测试功能</p>
          <p className="mt-1 text-muted-foreground">
            这些功能仍在持续打磨中。启用后可提前体验，随时可安全关闭。
          </p>
        </div>
      </div>

      {featureOrder.map((featureKey) => (
        <BentoCard key={featureKey} className="p-6">
          <div className="flex items-center justify-between gap-6">
            <div className="flex-1">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-primary">
                  <FlaskConical className="h-4 w-4" aria-hidden="true" />
                </div>
                <h3 className="text-base font-semibold text-foreground">
                  {BETA_FEATURE_NAMES[featureKey]}
                </h3>
                <span className="rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-semibold text-warning">
                  测试版
                </span>
              </div>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {BETA_FEATURE_DESCRIPTIONS[featureKey]}
              </p>
            </div>

            <Switch
              aria-label={BETA_FEATURE_NAMES[featureKey]}
              checked={betaFeatures[featureKey]}
              onCheckedChange={(checked) => toggleBetaFeature(featureKey, checked)}
            />
          </div>
        </BentoCard>
      ))}

      <div className="rounded-2xl border border-primary/25 bg-accent/55 p-4 text-sm text-accent-foreground">
        <strong>说明：</strong> 关闭后会隐藏测试功能入口，不会影响已有会议记录与数据。
      </div>
    </div>
  );
}
