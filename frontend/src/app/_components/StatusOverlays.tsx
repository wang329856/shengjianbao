'use client';

interface StatusOverlaysProps {
  isProcessing: boolean;
  isSaving: boolean;
  sidebarCollapsed: boolean;
}

interface StatusOverlayProps {
  show: boolean;
  message: string;
}

function StatusOverlay({ show, message }: StatusOverlayProps) {
  if (!show) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute inset-x-0 bottom-6 z-30 flex justify-center px-4"
    >
      <div className="glass-dock pointer-events-auto flex items-center gap-3 rounded-full px-5 py-2.5 text-sm font-medium text-foreground">
        <div
          aria-hidden="true"
          className="h-4 w-4 animate-spin rounded-full border-2 border-primary/30 border-t-primary"
        />
        <span>{message}</span>
      </div>
    </div>
  );
}

export function StatusOverlays({ isProcessing, isSaving }: StatusOverlaysProps) {
  return (
    <>
      <StatusOverlay show={isProcessing} message="正在完成转写…" />
      <StatusOverlay show={isSaving} message="正在保存转写…" />
    </>
  );
}
