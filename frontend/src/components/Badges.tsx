const STATUS_STYLES: Record<string, string> = {
  success: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  warning: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  failed: "bg-rose-500/15 text-rose-400 border-rose-500/30",
  cancelled: "bg-ink-700/40 text-ink-300 border-ink-600",
  running: "bg-cyan-500/15 text-cyan-400 border-cyan-500/30",
  queued: "bg-ink-700/40 text-ink-300 border-ink-600",
  online: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  offline: "bg-rose-500/15 text-rose-400 border-rose-500/30",
  unknown: "bg-ink-700/40 text-ink-300 border-ink-600",
};

export function StatusBadge({ status }: { status: string }) {
  const style = STATUS_STYLES[status] ?? STATUS_STYLES.unknown;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${style}`}>
      {status === "running" && <span className="h-1.5 w-1.5 animate-pulse-soft rounded-full bg-cyan-400" />}
      {status}
    </span>
  );
}

export function EmptyState({ icon, title, hint }: { icon: string; title: string; hint: string }) {
  return (
    <div className="card flex flex-col items-center gap-2 p-12 text-center">
      <div className="text-4xl">{icon}</div>
      <div className="font-semibold text-white">{title}</div>
      <div className="max-w-md text-sm text-ink-400">{hint}</div>
    </div>
  );
}

export function ErrorBanner({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  return (
    <div className="animate-fade-up mb-4 flex items-start justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
      <span className="whitespace-pre-wrap">{message}</span>
      {onDismiss && (
        <button onClick={onDismiss} aria-label="Dismiss" className="text-rose-400 hover:text-white">✕</button>
      )}
    </div>
  );
}
