import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, formatBytes, formatTime } from "../api";
import { EmptyState, ErrorBanner } from "../components/Badges";
import { InfoTip } from "../components/InfoTip";
import { Confirm, Modal } from "../components/Modal";
import { useFetch } from "../hooks";
import { PageLoading } from "./Dashboard";
import type { ArchiveInfo, RepoInfo } from "../types";

export function RepoDetailPage() {
  const { repoId } = useParams();
  const navigate = useNavigate();
  const { data: repo, refresh } = useFetch<RepoInfo>(`/api/repos/${repoId}`);
  const { data: archiveData, refresh: refreshArchives, error: archiveError } =
    useFetch<{ archives: ArchiveInfo[] }>(`/api/archives/${repoId}`);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [deletingArchive, setDeletingArchive] = useState<ArchiveInfo | null>(null);
  const [removing, setRemoving] = useState(false);
  const [pruning, setPruning] = useState(false);

  if (!repo) return <PageLoading />;

  async function maintenance(action: string, label: string) {
    setError(null);
    setBusy(action);
    try {
      const result = await api.post<{ run_id?: number }>(`/api/repos/${repo!.id}/maintenance`, { action });
      setNotice(result.run_id
        ? `${label} started — follow it on the dashboard or in run #${result.run_id}.`
        : `${label} completed.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function deleteArchive() {
    if (!deletingArchive) return;
    setBusy("delete-archive");
    try {
      await api.del(`/api/archives/${repo!.id}/${encodeURIComponent(deletingArchive.name)}`);
      setDeletingArchive(null);
      refreshArchives();
      refresh();
    } catch (err) {
      setError((err as Error).message);
      setDeletingArchive(null);
    } finally {
      setBusy(null);
    }
  }

  async function removeRepo() {
    await api.del(`/api/repos/${repo!.id}`);
    navigate("/repos");
  }

  const stats = repo.stats ?? {};

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to="/repos" className="text-xs text-ink-400 hover:text-accent-500">← Repositories</Link>
          <h1 className="text-2xl font-extrabold text-white">{repo.name}</h1>
          <p className="font-mono text-xs text-ink-400">{repo.server_name} · {repo.path}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link className="btn btn-primary" to={`/browse/${repo.id}`}>Browse files</Link>
          <button className="btn btn-ghost" disabled={busy !== null}
            onClick={async () => { setBusy("refresh"); try { await api.post(`/api/repos/${repo.id}/refresh`); refresh(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); } }}>
            {busy === "refresh" ? "Refreshing…" : "⟳ Refresh stats"}
          </button>
          <button className="btn btn-danger" onClick={() => setRemoving(true)}>Remove from My Borg</button>
        </div>
      </header>

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {notice && (
        <div className="animate-fade-up mb-2 flex items-start justify-between gap-3 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-200">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="hover:text-white">✕</button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Original size" value={formatBytes(stats.total_size)}
          tip="Total size of all data across all archives, before deduplication and compression." />
        <Stat label="Compressed" value={formatBytes(stats.total_csize)}
          tip="Size after compression, before deduplication." />
        <Stat label="On disk" value={formatBytes(stats.unique_csize)} accent
          tip="Actual disk space used — after deduplication AND compression. This is what Borg saves you." />
        <Stat label="Encryption" value={stats.encryption_mode ?? repo.encryption}
          tip="The repository's encryption mode. repokey modes store the (passphrase-protected) key inside the repo." />
      </div>

      <section className="card p-6">
        <h2 className="mb-3 flex items-center text-sm font-bold uppercase tracking-wide text-ink-300">
          Maintenance
          <InfoTip text="Keep the repository healthy: 'check' verifies consistency, 'verify data' additionally re-reads every chunk (slow but thorough), 'compact' reclaims disk space after pruning, 'break lock' clears a stale lock left by an interrupted run." />
        </h2>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-ghost" disabled={busy !== null} onClick={() => maintenance("check", "Consistency check")}>Check</button>
          <button className="btn btn-ghost" disabled={busy !== null} onClick={() => maintenance("check_verify", "Full data verification")}>Check + verify data</button>
          <button className="btn btn-ghost" disabled={busy !== null} onClick={() => maintenance("compact", "Compaction")}>Compact</button>
          <button className="btn btn-ghost" disabled={busy !== null} onClick={() => maintenance("break_lock", "Break lock")}>Break lock</button>
          <button className="btn btn-ghost" disabled={busy !== null} onClick={() => setPruning(true)}>Prune…</button>
        </div>
      </section>

      <section className="card p-6">
        <h2 className="mb-3 flex items-center text-sm font-bold uppercase tracking-wide text-ink-300">
          Archives
          <InfoTip text="Each archive is a point-in-time snapshot. Thanks to deduplication, 50 archives of the same data barely take more space than one. Browse one to download or restore files from it." />
        </h2>
        {archiveError && <ErrorBanner message={archiveError} />}
        {!archiveData ? (
          <p className="animate-pulse-soft py-4 text-center text-sm text-ink-400">Loading archives from the server…</p>
        ) : archiveData.archives.length === 0 ? (
          <EmptyState icon="📦" title="No archives yet"
            hint="Create a backup job for this repository and run it — your first archive will appear here." />
        ) : (
          <ul className="divide-y divide-ink-800">
            {[...archiveData.archives].reverse().map((archive) => (
              <li key={archive.name} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <div>
                  <span className="font-mono text-ink-200">{archive.name}</span>
                  <span className="ml-3 text-xs text-ink-400">{formatTime(archive.time)}</span>
                </div>
                <div className="flex gap-2">
                  <Link className="btn btn-ghost !px-3 !py-1 text-xs"
                    to={`/browse/${repo.id}?backup=${encodeURIComponent(archive.name)}`}>
                    Browse & restore
                  </Link>
                  <button className="btn btn-danger !px-3 !py-1 text-xs" onClick={() => setDeletingArchive(archive)}>
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {pruning && (
        <PruneModal repo={repo} onClose={() => setPruning(false)}
          onStarted={(id) => { setPruning(false); setNotice(`Prune started — run #${id}.`); refreshArchives(); }} />
      )}
      {deletingArchive && (
        <Confirm title={`Delete archive?`} danger busy={busy === "delete-archive"}
          message={<>Archive <b className="font-mono">{deletingArchive.name}</b> will be <b>permanently deleted</b> from the repository. Space is reclaimed on the next compact. This cannot be undone.</>}
          confirmLabel="Delete archive" onConfirm={deleteArchive} onClose={() => setDeletingArchive(null)} />
      )}
      {removing && (
        <Confirm title={`Remove ${repo.name} from My Borg?`} danger
          message={<>This only removes the repository (and its jobs) from the My Borg dashboard. <b>All backup data on the server stays exactly where it is</b> and can be re-adopted anytime.</>}
          confirmLabel="Remove" onConfirm={removeRepo} onClose={() => setRemoving(false)} />
      )}
    </div>
  );
}

function Stat({ label, value, tip, accent }: { label: string; value: string; tip: string; accent?: boolean }) {
  return (
    <div className="card p-4">
      <div className="label !mb-1 flex items-center">{label}<InfoTip text={tip} /></div>
      <div className={`text-lg font-bold ${accent ? "text-mint-400" : "text-white"}`}>{value}</div>
    </div>
  );
}

const RETENTION_FIELDS = [
  ["keep_hourly", "Hourly"], ["keep_daily", "Daily"], ["keep_weekly", "Weekly"],
  ["keep_monthly", "Monthly"], ["keep_yearly", "Yearly"],
] as const;

function PruneModal({ repo, onClose, onStarted }: {
  repo: RepoInfo; onClose: () => void; onStarted: (runId: number) => void;
}) {
  const [retention, setRetention] = useState<Record<string, number>>({ keep_daily: 7, keep_weekly: 4, keep_monthly: 6 });
  const [preview, setPreview] = useState<{ keep: string[]; prune: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadPreview() {
    setBusy(true);
    setError(null);
    try {
      setPreview(await api.post(`/api/repos/${repo.id}/prune-preview`, { retention }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function run() {
    setBusy(true);
    try {
      const result = await api.post<{ run_id: number }>(`/api/repos/${repo.id}/prune`, { retention });
      onStarted(result.run_id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Prune ${repo.name}`} onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
        <p className="text-ink-300">
          Pruning deletes old archives according to a retention policy.
          <b className="text-white"> Preview first</b> — you'll see exactly what would be kept and deleted
          before anything happens.
        </p>
        <div className="grid grid-cols-5 gap-3">
          {RETENTION_FIELDS.map(([key, label]) => (
            <div key={key}>
              <label className="label">{label}</label>
              <input className="input" type="number" min={0} value={retention[key] ?? 0}
                onChange={(e) => setRetention({ ...retention, [key]: parseInt(e.target.value) || 0 })} />
            </div>
          ))}
        </div>
        {preview && (
          <div className="grid gap-3 sm:grid-cols-2">
            <PreviewList title={`Kept (${preview.keep.length})`} items={preview.keep} color="text-mint-400" />
            <PreviewList title={`Deleted (${preview.prune.length})`} items={preview.prune} color="text-rose-400" />
          </div>
        )}
        <div className="flex justify-end gap-3">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-ghost" disabled={busy} onClick={loadPreview}>
            {busy && !preview ? "Previewing…" : "Preview"}
          </button>
          <button className="btn btn-danger" disabled={busy || !preview} onClick={run}
            title={!preview ? "Run a preview first" : undefined}>
            Prune now
          </button>
        </div>
      </div>
    </Modal>
  );
}

function PreviewList({ title, items, color }: { title: string; items: string[]; color: string }) {
  return (
    <div className="rounded-lg border border-ink-800 bg-ink-950 p-3">
      <div className={`mb-1.5 text-xs font-bold uppercase tracking-wide ${color}`}>{title}</div>
      <ul className="max-h-40 space-y-0.5 overflow-y-auto font-mono text-[11px] text-ink-300">
        {items.length === 0 ? <li className="text-ink-400">none</li> :
          items.map((item, i) => <li key={i} className="truncate">{item}</li>)}
      </ul>
    </div>
  );
}
