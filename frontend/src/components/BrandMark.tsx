/** Xiaojian mascot app icon ("生煎包"), shared by wordmark, onboarding, and About view. */
export function BrandMark({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <img
      src="/mascot/icons/xiaojian-256.png"
      alt="生煎包"
      draggable={false}
      className={`select-none rounded-[22%] object-cover ${className}`}
    />
  );
}
