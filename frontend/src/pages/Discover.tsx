import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { ErrorBanner, StatusBadge } from "../components/Badges";
import { useFetch } from "../hooks";
import type { ServerInfo } from "../types";

interface DiscoveredRepo {
  path: string;
  archive_count: string;
  registered: boolean;
  name: string;
}

interface DiscoveredJob {
  kind: string;
  schedule: string | null;
  command: string;
  raw: string;
  location?: string;
  lineno?: number;
  unit?: string;
  repo_path: string | null;
  source_paths: string[];
  excludes: string[];
}

interface ScanResult {
  server_id: number;
  server_name: string;
  repos: DiscoveredRepo[];
  jobs: DiscoveredJob[];
}

export function DiscoverPage() {
  const { data: servers } = useFetch<ServerInfo[]>("/api/servers");
  const [serverId, setServerId] = useState<number | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function scan() {
    if (!serverId) return;
    setScanning(true); setError(null); setNotice(null); setResult(null);
    try {
      setResult(await api.get<ScanResult>(`/api/discover/servers/${serverId}/scan`));
    } catch (err) {
      setError((err as Error).message);
    } finally { setScanning(false); }
  }

  async function importRepo(repo: DiscoveredRepo) {
    if (!serverId) return;
    setBusy(repo.path); setError(null);
    try {
      await api.post(`/api/discover/servers/${serverId}/import-repo`, { path: repo.path, name: repo.name });
      setResult({ ...result!, repos: result!.repos.map((r) => r.path === repo.path ? { ...r, registered: true } : r) });
      setNotice(`Registered repository ${repo.path}`);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(null); }
  }

  async function importJob(job: DiscoveredJob) {
    if (!serverId || !result) return;
    setBusy(job.raw); setError(null);
    try {
      const name = `imported-${(job.repo_path || "job").split("/").filter(Boolean).pop()}`;
      const res = await api.post<{ job_id: number; external_to_disable: DiscoveredJob | null }>(
        `/api/discover/servers/${serverId}/import-job`,
        {
          repo_path: job.repo_path || undefined,
          name,
          source_paths: job.source_paths,
          excludes: job.excludes,
          schedule_cron: job.schedule || undefined,
          disable_external: job.kind === "cron" ? { kind: "cron", location: job.location, lineno: job.lineno, raw: job.raw } : (job.unit ? { kind: "systemd", unit: job.unit } : undefined),
        },
      );
      if (res.external_to_disable) {
        const ext = res.external_to_disable as unknown as DiscoveredJob;
        try {
          await api.post(`/api/discover/servers/${serverId}/disable-external`, {
            kind: ext.kind === "systemd" ? "systemd" : "cron",
            location: ext.location, lineno: ext.lineno, raw: ext.raw, unit: ext.unit,
          });
          setNotice(`Job imported and external schedule disabled. Manage it under Backups.`);
        } catch (err) {
          setNotice(`Job imported, but disabling the external schedule failed: ${(err as Error).message}`);
        }
      } else {
        setNotice(`Job imported. Manage it under Backups.`);
      }
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(null); }
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-extrabold text-white">Discover Borg installs</h1>
        <p className="text-sm text-ink-400">
          Scan a managed server for existing Borg repositories and externally-scheduled
          Borg jobs (cron / systemd), then import them into My Borg. Importing never
          deletes data — external schedules are only disabled, never removed.
        </p>
      </header>

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {notice && (
        <div className="animate-fade-up rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-300">
          {notice}
        </div>
      )}

      <section className="card flex flex-wrap items-end gap-4 p-6">
        <div className="min-w-56 flex-1">
          <label className="label">Server to scan</label>
          <select className="input" value={serverId ?? ""} onChange={(e) => setServerId(Number(e.target.value) || null)}>
            <option value="">Select a server…</option>
            {(servers || []).map((s) => (
              <option key={s.id} value={s.id}>{s.name} ({s.username}@{s.host})</option>
            ))}
          </select>
        </div>
        <button className="btn btn-primary" disabled={!serverId || scanning} onClick={scan}>
          {scanning ? "Scanning…" : "Scan for Borg"}
        </button>
      </section>

      {result && (
        <>
          <section className="card p-6">
            <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-ink-300">
              Repositories found on {result.server_name}
            </h2>
            {result.repos.length === 0 ? (
              <p className="text-sm text-ink-400">No Borg repositories found.</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-ink-400">
                    <th className="pb-2">Path</th><th className="pb-2">Archives</th><th className="pb-2">Status</th><th className="pb-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {result.repos.map((r) => (
                    <tr key={r.path} className="border-t border-ink-800">
                      <td className="py-2 font-mono text-xs text-ink-200">{r.path}</td>
                      <td className="py-2 text-ink-300">{r.archive_count}</td>
                      <td className="py-2">{r.registered ? <StatusBadge status="online" /> : <span className="text-xs text-ink-400">not registered</span>}</td>
                      <td className="py-2 text-right">
                        {!r.registered && (
                          <button className="btn btn-ghost" disabled={busy === r.path} onClick={() => importRepo(r)}>
                            {busy === r.path ? "Importing…" : "Import"}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="card p-6">
            <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-ink-300">
              External Borg jobs found
            </h2>
            {result.jobs.length === 0 ? (
              <p className="text-sm text-ink-400">No cron or systemd Borg jobs found.</p>
            ) : (
              <div className="space-y-3">
                {result.jobs.map((j, i) => (
                  <div key={i} className="rounded-lg border border-ink-800 p-4">
                    <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                      <StatusBadge status={j.kind === "cron" ? "queued" : "running"} />
                      <span className="font-semibold text-ink-200">{j.kind}</span>
                      {j.schedule && <span className="text-ink-400">schedule: <code>{j.schedule}</code></span>}
                      {j.location && <span className="text-ink-500">{j.location}:{j.lineno}</span>}
                      {j.unit && <span className="text-ink-500">{j.unit}</span>}
                    </div>
                    <code className="block overflow-x-auto rounded bg-ink-900 px-2 py-1 text-xs text-ink-300">{j.raw || j.command}</code>
                    {(j.source_paths.length > 0 || j.repo_path) && (
                      <div className="mt-2 text-xs text-ink-400">
                        {j.repo_path && <div>repo: <code>{j.repo_path}</code></div>}
                        {j.source_paths.length > 0 && <div>sources: {j.source_paths.join(", ")}</div>}
                        {j.excludes.length > 0 && <div>excludes: {j.excludes.join(", ")}</div>}
                      </div>
                    )}
                    {j.repo_path && (
                      <div className="mt-3">
                        <button className="btn btn-primary" disabled={busy === j.raw} onClick={() => importJob(j)}>
                          {busy === j.raw ? "Importing…" : "Import as My Borg job + disable external"}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      <p className="text-xs text-ink-500">
        After importing, manage schedules under <Link to="/jobs" className="text-accent-500 hover:underline">Backups</Link>.
      </p>
    </div>
  );
}
