import { Link } from "react-router-dom";
import { formatBytes, formatTime } from "../api";
import { EmptyState, StatusBadge } from "../components/Badges";
import { Donut, SegmentDonut } from "../components/Donut";
import { InfoTip } from "../components/InfoTip";
import { useFetch, useLiveRuns } from "../hooks";
import type { DashboardSummary, RunInfo } from "../types";

export function DashboardPage() {
  const { data, refresh, setData } = useFetch<DashboardSummary>("/api/dashboard/summary");

  useLiveRuns((event) => {
    setData((prev) => {
      if (!prev) return prev;
      const active = [...prev.active_runs];
      const idx = active.findIndex((r) => r.id === event.run_id);
      const terminal = ["success", "warning", "failed", "cancelled"].includes(event.status);
      if (idx >= 0) {
        if (terminal) {
          active.splice(idx, 1);
          setTimeout(refresh, 400); // pull fresh summary + recent list
        } else {
          active[idx] = { ...active[idx], status: event.status, progress: event.progress };
        }
      } else if (!terminal) {
        refresh();
        return prev;
      }
      return { ...prev, active_runs: active };
    });
  }, refresh);

  if (!data) return <PageLoading />;

  const runs = data.runs_30d;
  const totalRuns = Object.values(runs).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-6">
      <header className="flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-extrabold text-white">Dashboard</h1>
          <p className="text-sm text-ink-400">Your backup fleet at a glance.</p>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Servers" value={data.servers.total}
          sub={`${data.servers.online} online${data.servers.needs_setup ? ` · ${data.servers.needs_setup} need setup` : ""}`}
          to="/servers" />
        <StatCard label="Repositories" value={data.repositories} sub="encrypted vaults" to="/repos" />
        <StatCard label="Backup jobs" value={data.jobs} sub="configured" to="/jobs" />
        <StatCard label="Runs (30d)" value={totalRuns}
          sub={`${runs.success ?? 0} succeeded · ${runs.failed ?? 0} failed`} to="/jobs" />
      </div>

      <section className="card p-6">
        <h2 className="mb-1 flex items-center text-sm font-bold uppercase tracking-wide text-ink-300">
          Live activity
          <InfoTip text="Jobs currently running. Progress percentages are estimates based on the previous run's size — Borg can't know the total up front, so we never show a fake number." />
        </h2>
        {data.active_runs.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-400">
            No jobs running right now. Quiet is good. ✨
          </p>
        ) : (
          <div className="mt-4 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {data.active_runs.map((run) => <LiveRunCard key={run.id} run={run} />)}
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card p-6">
          <h2 className="mb-4 flex items-center text-sm font-bold uppercase tracking-wide text-ink-300">
            Last 30 days
            <InfoTip text="Outcome of every run (backups, prunes, checks, restores) over the last 30 days. Warnings mean Borg finished but reported something worth reading in the log." />
          </h2>
          {totalRuns === 0 ? (
            <p className="py-6 text-center text-sm text-ink-400">No runs yet.</p>
          ) : (
            <SegmentDonut
              centerLabel={`${Math.round(((runs.success ?? 0) / totalRuns) * 100)}%`}
              centerSub="success"
              segments={[
                { value: runs.success ?? 0, color: "#34d399", label: "Success" },
                { value: runs.warning ?? 0, color: "#fbbf24", label: "Warning" },
                { value: runs.failed ?? 0, color: "#fb7185", label: "Failed" },
                { value: runs.cancelled ?? 0, color: "#64748b", label: "Cancelled" },
              ]}
            />
          )}
        </section>

        <section className="card p-6">
          <h2 className="mb-4 text-sm font-bold uppercase tracking-wide text-ink-300">Recent runs</h2>
          {data.recent_runs.length === 0 ? (
            <EmptyState icon="📦" title="Nothing yet"
              hint="Add a server, create a repository, and run your first backup." />
          ) : (
            <ul className="divide-y divide-ink-800 text-sm">
              {data.recent_runs.slice(0, 8).map((run) => (
                <li key={run.id} className="flex items-center justify-between gap-2 py-2">
                  <Link to={`/jobs/runs/${run.id}`} className="truncate text-ink-200 hover:text-accent-500">
                    <span className="font-mono text-ink-400">#{run.id}</span>{" "}
                    {run.kind}{run.archive_name ? ` — ${run.archive_name}` : ""}
                  </Link>
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="text-xs text-ink-400">{formatTime(run.started_at)}</span>
                    <StatusBadge status={run.status} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function LiveRunCard({ run }: { run: RunInfo }) {
  const progress = run.progress ?? {};
  const percent = progress.percent ?? null;
  return (
    <div className="animate-fade-up flex flex-col items-center rounded-xl border border-ink-800 bg-ink-850 p-4">
      <Donut
        percent={percent}
        size={110}
        label={`${run.kind}${run.archive_name ? ` · ${run.archive_name}` : ""}`}
        sublabel={percent !== null && progress.estimated ? "estimated" : undefined}
      />
      <div className="mt-3 w-full space-y-0.5 text-center font-mono text-[11px] text-ink-400">
        {progress.original_size !== undefined && (
          <div>
            {formatBytes(progress.original_size)} read
            {progress.deduplicated_size !== undefined &&
              ` · ${formatBytes(progress.deduplicated_size)} new`}
          </div>
        )}
        {progress.nfiles !== undefined && <div>{progress.nfiles.toLocaleString()} files</div>}
        {progress.current_path && <div className="truncate" title={progress.current_path}>{progress.current_path}</div>}
      </div>
      <Link to={`/jobs/runs/${run.id}`} className="mt-2 text-xs text-accent-500 hover:underline">
        View log →
      </Link>
    </div>
  );
}

function StatCard({ label, value, sub, to }: { label: string; value: number; sub: string; to: string }) {
  return (
    <Link to={to} className="card block p-5 transition hover:border-accent-600">
      <div className="text-3xl font-extrabold text-white">{value}</div>
      <div className="mt-1 text-sm font-semibold text-ink-300">{label}</div>
      <div className="text-xs text-ink-400">{sub}</div>
    </Link>
  );
}

export function PageLoading() {
  return (
    <div className="flex h-64 items-center justify-center text-sm text-ink-400">
      <span className="animate-pulse-soft">Loading…</span>
    </div>
  );
}
