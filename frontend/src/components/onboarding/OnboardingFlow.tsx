import { ChineseWelcome } from './ChineseWelcome';
export function OnboardingFlow({ onComplete }: { onComplete: () => void }) {
  return <ChineseWelcome onComplete={onComplete} />;
}
