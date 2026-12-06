import { useState } from "react";
import { Link } from "react-router-dom";
import { api, formatTime } from "../api";
import { EmptyState, ErrorBanner, StatusBadge } from "../components/Badges";
import { InfoTip } from "../components/InfoTip";
import { Confirm, Modal } from "../components/Modal";
import { PathPickerModal } from "../components/PathBrowser";
import { useFetch, useLiveRuns } from "../hooks";
import { PageLoading } from "./Dashboard";
import type { JobInfo, RepoInfo, RunInfo } from "../types";

const CRON_PRESETS = [
  ["0 2 * * *", "Daily at 2:00 AM"],
  ["0 */6 * * *", "Every 6 hours"],
  ["0 2 * * 1-5", "Weekdays at 2:00 AM"],
  ["0 3 * * 0", "Sundays at 3:00 AM"],
  ["", "Manual only (no schedule)"],
] as const;

export function JobsPage() {
  const { data: jobs, refresh } = useFetch<JobInfo[]>("/api/jobs");
  const { data: runs, refresh: refreshRuns } = useFetch<RunInfo[]>("/api/jobs/runs?limit=25");
  const [editing, setEditing] = useState<JobInfo | null | "new">(null);
  const [deleting, setDeleting] = useState<JobInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useLiveRuns(() => { refreshRuns(); }, () => { refresh(); refreshRuns(); });

  if (!jobs) return <PageLoading />;

  async function runNow(job: JobInfo) {
    setError(null);
    try {
      await api.post(`/api/jobs/${job.id}/run`);
      refreshRuns();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove() {
    if (!deleting) return;
    await api.del(`/api/jobs/${deleting.id}`);
    setDeleting(null);
    refresh();
  }

  return (
    <div className="space-y-6">
      <header className="flex items-end justify-between">
        <div>
          <h1 className="flex items-center text-2xl font-extrabold text-white">
            Backups
            <InfoTip text="A backup job defines WHAT to back up (sources), WHAT TO SKIP (excludes), WHERE it goes (repository), WHEN it runs (schedule), and HOW LONG to keep it (retention)." />
          </h1>
          <p className="text-sm text-ink-400">Jobs, schedules, and run history.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing("new")}>+ New backup job</button>
      </header>

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      {jobs.length === 0 ? (
        <EmptyState icon="📦" title="No backup jobs yet"
          hint="Create a job to start protecting data. Pick a repository, choose folders, set a schedule — done." />
      ) : (
        <div className="card divide-y divide-ink-800">
          {jobs.map((job) => (
            <div key={job.id} className="flex flex-wrap items-center gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2.5">
                  <span className="font-semibold text-white">{job.name}</span>
                  {!job.enabled && (
                    <span className="rounded-full border border-ink-600 bg-ink-700/40 px-2.5 py-0.5 text-[11px] font-semibold text-ink-300">
                      disabled
                    </span>
                  )}
                  {job.last_run && <StatusBadge status={job.last_run.status} />}
                </div>
                <div className="mt-0.5 truncate font-mono text-xs text-ink-400">
                  {job.source_paths.join(", ")} → {job.repository_name} ({job.server_name})
                </div>
                <div className="text-[11px] text-ink-400">
                  {job.schedule_cron ? `cron: ${job.schedule_cron}` : "manual only"}
                  {job.last_run?.started_at && ` · last run ${formatTime(job.last_run.started_at)}`}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button className="btn btn-primary"
                  disabled={job.last_run?.status === "running" || job.last_run?.status === "queued"}
                  onClick={() => runNow(job)}>
                  ▶ Run now
                </button>
                <button className="btn btn-ghost" onClick={() => setEditing(job)}>Edit</button>
                <button className="btn btn-danger" onClick={() => setDeleting(job)}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <section className="card p-6">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-ink-300">Run history</h2>
        {!runs || runs.length === 0 ? (
          <p className="py-4 text-center text-sm text-ink-400">No runs yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-ink-400">
                <th className="pb-2 pr-4">Run</th>
                <th className="pb-2 pr-4">Kind</th>
                <th className="pb-2 pr-4">Archive</th>
                <th className="pb-2 pr-4">Started</th>
                <th className="pb-2 pr-4">Trigger</th>
                <th className="pb-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-800">
              {runs.map((run) => (
                <tr key={run.id} className="hover:bg-ink-850">
                  <td className="py-2 pr-4">
                    <Link to={`/jobs/runs/${run.id}`} className="font-mono text-accent-500 hover:underline">
                      #{run.id}
                    </Link>
                  </td>
                  <td className="py-2 pr-4">{run.kind}</td>
                  <td className="max-w-[220px] truncate py-2 pr-4 font-mono text-xs text-ink-300">
                    {run.archive_name ?? "—"}
                  </td>
                  <td className="py-2 pr-4 text-xs text-ink-400">{formatTime(run.started_at)}</td>
                  <td className="py-2 pr-4 text-xs text-ink-400">{run.trigger}</td>
                  <td className="py-2"><StatusBadge status={run.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {editing && (
        <JobFormModal existing={editing === "new" ? undefined : editing}
          onClose={() => { setEditing(null); refresh(); }} />
      )}
      {deleting && (
        <Confirm title={`Delete job "${deleting.name}"?`} danger
          message={<>The job configuration and its schedule are deleted. <b>Existing archives in the repository are NOT deleted</b> — they remain restorable.</>}
          confirmLabel="Delete job" onConfirm={remove} onClose={() => setDeleting(null)} />
      )}
    </div>
  );
}

const RETENTION_FIELDS = [
  ["keep_hourly", "Hourly"], ["keep_daily", "Daily"], ["keep_weekly", "Weekly"],
  ["keep_monthly", "Monthly"], ["keep_yearly", "Yearly"],
] as const;

function JobFormModal({ existing, onClose }: { existing?: JobInfo; onClose: () => void }) {
  const { data: repos } = useFetch<RepoInfo[]>("/api/repos");
  const [name, setName] = useState(existing?.name ?? "");
  const [repoId, setRepoId] = useState<number | "">(existing?.repository_id ?? "");
  const [sources, setSources] = useState((existing?.source_paths ?? []).join("\n"));
  const [excludes, setExcludes] = useState((existing?.excludes ?? []).join("\n"));
  const [cron, setCron] = useState(existing?.schedule_cron ?? "0 2 * * *");
  const [retention, setRetention] = useState<Record<string, number>>(
    existing?.retention ?? { keep_daily: 7, keep_weekly: 4, keep_monthly: 6 }
  );
  const [pruneAfter, setPruneAfter] = useState(existing?.prune_after_backup ?? true);
  const [enabled, setEnabled] = useState(existing?.enabled ?? true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const sourceList = sources.split("\n").map((s) => s.trim()).filter(Boolean);
  const valid = name && repoId !== "" && sourceList.length > 0;

  async function save() {
    setError(null);
    setBusy(true);
    const payload = {
      repository_id: repoId,
      name,
      source_paths: sourceList,
      excludes: excludes.split("\n").map((s) => s.trim()).filter(Boolean),
      schedule_cron: cron || null,
      retention: Object.values(retention).some((v) => v > 0) ? retention : null,
      prune_after_backup: pruneAfter,
      enabled,
    };
    try {
      if (existing) await api.put(`/api/jobs/${existing.id}`, payload);
      else await api.post("/api/jobs", payload);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={existing ? `Edit ${existing.name}` : "New backup job"} onClose={onClose} wide>
      {!repos ? <PageLoading /> : (
        <div className="space-y-4 text-sm">
          {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">Job name</label>
              <input className="input" value={name} placeholder="web1-home"
                onChange={(e) => setName(e.target.value)} autoFocus />
              <p className="mt-1 text-[11px] text-ink-400">Archive names become “name-2026-12-05_02-00-00”.</p>
            </div>
            <div>
              <label className="label">Repository</label>
              <select className="input" value={repoId}
                onChange={(e) => setRepoId(e.target.value ? parseInt(e.target.value) : "")}>
                <option value="">Select…</option>
                {repos.map((r) => (
                  <option key={r.id} value={r.id}>{r.name} ({r.server_name})</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label flex items-center justify-between">
                <span className="flex items-center">
                  Source paths (one per line)
                  <InfoTip text="Absolute paths on the server to back up, e.g. /home or /var/www. Everything under each path is included unless excluded." />
                </span>
                {repoId !== "" && (
                  <button type="button" className="btn btn-ghost !px-2 !py-0.5 text-[11px] normal-case"
                    onClick={() => setPickerOpen(true)}>
                    📁 Browse folders…
                  </button>
                )}
              </label>
              <textarea className="input h-24 font-mono" value={sources} placeholder={"/home\n/etc"}
                onChange={(e) => setSources(e.target.value)} />
            </div>
            <div>
              <label className="label">
                Exclude patterns (one per line)
                <InfoTip text="Borg patterns to skip, e.g. '*.tmp', '/home/*/.cache', 'node_modules'. Caches and temp files bloat backups with worthless data — exclude generously." />
              </label>
              <textarea className="input h-24 font-mono" value={excludes} placeholder={"*.tmp\n*/.cache"}
                onChange={(e) => setExcludes(e.target.value)} />
            </div>
          </div>

          <div>
            <label className="label">
              Schedule (cron)
              <InfoTip text="Standard 5-field cron: minute hour day-of-month month day-of-week. Example: '0 2 * * *' = every day at 2:00 AM. Leave empty for manual-only. Scheduling runs inside My Borg — no crontab needed on the server." />
            </label>
            <div className="flex gap-2">
              <input className="input flex-1 font-mono" value={cron} placeholder="0 2 * * *"
                onChange={(e) => setCron(e.target.value)} />
              <select className="input w-56" value=""
                onChange={(e) => setCron(e.target.value)}>
                <option value="" disabled>Presets…</option>
                {CRON_PRESETS.map(([value, label]) => (
                  <option key={label} value={value}>{label}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="label">
              Retention
              <InfoTip text="How many archives to keep per period — e.g. 7 daily + 4 weekly + 6 monthly gives fine-grained recent history and coarse long-term history. 0 disables a tier." />
            </label>
            <div className="grid grid-cols-5 gap-3">
              {RETENTION_FIELDS.map(([key, label]) => (
                <div key={key}>
                  <div className="mb-1 text-center text-[11px] text-ink-400">{label}</div>
                  <input className="input text-center" type="number" min={0} value={retention[key] ?? 0}
                    onChange={(e) => setRetention({ ...retention, [key]: parseInt(e.target.value) || 0 })} />
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-6">
            <label className="flex items-center gap-2 text-ink-300">
              <input type="checkbox" checked={pruneAfter} onChange={(e) => setPruneAfter(e.target.checked)} />
              Prune automatically after each backup
              <InfoTip text="After each successful backup, old archives beyond the retention policy are pruned automatically. Recommended — set-and-forget hygiene." />
            </label>
            <label className="flex items-center gap-2 text-ink-300">
              <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              Enabled
            </label>
          </div>

          <div className="flex justify-end gap-3">
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={!valid || busy} onClick={save}>
              {busy ? "Saving…" : existing ? "Save changes" : "Create job"}
            </button>
          </div>
        </div>
      )}
      {pickerOpen && (() => {
        const repo = repos?.find((r) => r.id === repoId);
        if (!repo) return null;
        return (
          <PathPickerModal
            serverId={repo.server_id}
            initial={sourceList}
            onAdd={(paths) => {
              const merged = [...new Set([...sourceList, ...paths])];
              setSources(merged.join("\n"));
              setPickerOpen(false);
            }}
            onClose={() => setPickerOpen(false)}
          />
        );
      })()}
    </Modal>
  );
}
