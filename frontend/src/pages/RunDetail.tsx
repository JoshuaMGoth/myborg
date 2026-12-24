import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, formatBytes, formatTime } from "../api";
import { StatusBadge } from "../components/Badges";
import { Donut } from "../components/Donut";
import { useFetch, useLiveRuns } from "../hooks";
import { PageLoading } from "./Dashboard";
import type { RunInfo } from "../types";

export function RunDetailPage() {
  const { runId } = useParams();
  const { data: run, refresh, setData } = useFetch<RunInfo>(`/api/jobs/runs/${runId}`);
  const [cancelling, setCancelling] = useState(false);
  const logRef = useRef<HTMLPreElement>(null);

  useLiveRuns((event) => {
    if (event.run_id !== Number(runId)) return;
    setData((prev) => prev ? { ...prev, status: event.status, progress: event.progress } : prev);
    if (["success", "warning", "failed", "cancelled"].includes(event.status)) {
      setTimeout(refresh, 400); // pull final stats + full log
    }
  }, refresh);

  // Periodically refresh the log while running.
  const active = run?.status === "running" || run?.status === "queued";
  useEffect(() => {
    if (!active) return;
    const interval = setInterval(refresh, 4000);
    return () => clearInterval(interval);
  }, [active, refresh]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [run?.log]);

  if (!run) return <PageLoading />;

  const progress = run.progress ?? {};
  const stats = (run.stats ?? {}) as Record<string, number | string | undefined>;

  async function cancel() {
    setCancelling(true);
    try {
      await api.post(`/api/jobs/runs/${run!.id}/cancel`);
    } finally {
      setCancelling(false);
      refresh();
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to="/jobs" className="text-xs text-ink-400 hover:text-accent-500">← Backups</Link>
          <h1 className="flex items-center gap-3 text-2xl font-extrabold text-white">
            Run #{run.id} · {run.kind}
            <StatusBadge status={run.status} />
          </h1>
          <p className="font-mono text-xs text-ink-400">
            {run.archive_name && `${run.archive_name} · `}
            {formatTime(run.started_at)}{run.finished_at && ` → ${formatTime(run.finished_at)}`}
            {` · trigger: ${run.trigger}`}
          </p>
          {run.kind === "restore" && run.options && (
            <p className="mt-1 font-mono text-xs text-ink-400">
              restore → {String(run.options.final_dest ?? run.options.dest_dir ?? "")}
              {Array.isArray(run.options.paths) && (run.options.paths as string[]).length > 0 &&
                ` · ${(run.options.paths as string[]).length} item(s)`}
            </p>
          )}
        </div>
        {active && (
          <button className="btn btn-danger" disabled={cancelling} onClick={cancel}>
            {cancelling ? "Cancelling…" : "✕ Cancel run"}
          </button>
        )}
      </header>

      {active && (
        <div className="card flex flex-wrap items-center gap-8 p-6">
          <Donut percent={progress.percent ?? null} size={120}
            sublabel={progress.percent != null && progress.estimated ? "estimated" : undefined} />
          <div className="grid flex-1 grid-cols-2 gap-4 sm:grid-cols-3">
            <Metric label="Data read" value={formatBytes(progress.original_size)} />
            <Metric label="Compressed" value={formatBytes(progress.compressed_size)} />
            <Metric label="New (deduped)" value={formatBytes(progress.deduplicated_size)} accent />
            <Metric label="Files" value={progress.nfiles?.toLocaleString() ?? "—"} />
            <div className="col-span-2">
              <div className="label !mb-1">Current file</div>
              <div className="truncate font-mono text-xs text-ink-300">{progress.current_path ?? "—"}</div>
            </div>
          </div>
        </div>
      )}

      {run.stats && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <MetricCard label="Original size" value={formatBytes(stats.original_size as number)} />
          <MetricCard label="Compressed" value={formatBytes(stats.compressed_size as number)} />
          <MetricCard label="Added to repo" value={formatBytes(stats.deduplicated_size as number)} accent />
          <MetricCard label="Files" value={(stats.nfiles as number)?.toLocaleString() ?? "—"} />
        </div>
      )}

      <section className="card p-6">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-ink-300">Log</h2>
        <pre ref={logRef}
          className="max-h-96 overflow-y-auto whitespace-pre-wrap rounded-lg border border-ink-800 bg-ink-950 p-4 font-mono text-xs leading-relaxed text-ink-300">
          {run.log?.trim() || (active ? "Waiting for output…" : "No log output.")}
        </pre>
      </section>
    </div>
  );
}

function Metric({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div>
      <div className="label !mb-1">{label}</div>
      <div className={`font-mono text-sm font-bold ${accent ? "text-mint-400" : "text-white"}`}>{value}</div>
    </div>
  );
}

function MetricCard({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="card p-4">
      <div className="label !mb-1">{label}</div>
      <div className={`text-lg font-bold ${accent ? "text-mint-400" : "text-white"}`}>{value}</div>
    </div>
  );
}
