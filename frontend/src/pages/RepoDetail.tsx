import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, formatBytes, formatTime } from "../api";
import { EmptyState, ErrorBanner } from "../components/Badges";
import { InfoTip } from "../components/InfoTip";
import { Confirm, Modal } from "../components/Modal";
import { DirectoryBrowser } from "../components/PathBrowser";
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
  const [restoring, setRestoring] = useState<ArchiveInfo | null>(null);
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
        <div className="flex gap-2">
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
          <InfoTip text="Each archive is a point-in-time snapshot. Thanks to deduplication, 50 archives of the same data barely take more space than one. Click an archive to browse and restore files." />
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
                  <button className="btn btn-ghost !px-3 !py-1 text-xs" onClick={() => setRestoring(archive)}>
                    Browse & restore
                  </button>
                  <button className="btn btn-danger !px-3 !py-1 text-xs" onClick={() => setDeletingArchive(archive)}>
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {restoring && (
        <RestoreModal repo={repo} archive={restoring} onClose={() => setRestoring(null)}
          onStarted={(id) => { setRestoring(null); setNotice(`Restore started — run #${id}. Watch it live on the dashboard.`); }} />
      )}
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

interface ContentEntry {
  path: string;
  type: string;
  size?: number;
  mtime?: string;
}

/** Direct children of `prefix` within the fetched (recursive) entry list. */
function childEntries(entries: ContentEntry[], prefix: string): ContentEntry[] {
  const norm = prefix.replace(/^\/+|\/+$/g, "");
  return entries
    .map((e) => ({ ...e, path: (e.path ?? "").replace(/^\/+/, "") }))
    .filter((e) => {
      const p = e.path;
      if (!p) return false;
      if (norm) {
        if (!p.startsWith(norm + "/")) return false;
        const rest = p.slice(norm.length + 1);
        return rest.length > 0 && !rest.includes("/");
      }
      return !p.includes("/");
    });
}

function RestoreModal({ repo, archive, onClose, onStarted }: {
  repo: RepoInfo; archive: ArchiveInfo; onClose: () => void; onStarted: (runId: number) => void;
}) {
  const [prefix, setPrefix] = useState("");
  const [jumpTo, setJumpTo] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [destDir, setDestDir] = useState("/tmp/myborg-restore");
  const [showDestBrowser, setShowDestBrowser] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data: contents, loading } = useFetch<{ entries: ContentEntry[]; truncated: boolean }>(
    `/api/archives/${repo.id}/${encodeURIComponent(archive.name)}/contents${prefix ? `?prefix=${encodeURIComponent(prefix)}` : ""}`,
    [prefix]
  );

  const children = childEntries(contents?.entries ?? [], prefix);
  const prefixSegments = prefix.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);

  function navigateTo(p: string) {
    setSelected([]);
    setPrefix(p);
  }

  function toggle(path: string) {
    setSelected((prev) => prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]);
  }

  function selectAllShown() {
    const paths = children.map((c) => c.path);
    setSelected((prev) => [...new Set([...prev, ...paths])]);
  }

  async function restore() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<{ run_id: number }>(
        `/api/archives/${repo.id}/${encodeURIComponent(archive.name)}/restore`,
        { paths: selected, dest_dir: destDir }
      );
      onStarted(result.run_id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Restore from ${archive.name}`} onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        <div className="flex gap-3">
          <div className="flex-1">
            <label className="label">Restore to directory</label>
            <div className="flex gap-2">
              <input className="input flex-1 font-mono" value={destDir}
                onChange={(e) => setDestDir(e.target.value)} />
              <button type="button" className="btn btn-ghost shrink-0" title="Browse folders on the server"
                onClick={() => setShowDestBrowser((v) => !v)}>
                📁
              </button>
            </div>
            {showDestBrowser && (
              <div className="mt-2">
                <DirectoryBrowser serverId={repo.server_id}
                  selected={destDir ? new Set([destDir]) : undefined}
                  onToggle={(p) => setDestDir(p)} />
              </div>
            )}
          </div>
          <div className="w-56">
            <label className="label">Jump to path</label>
            <input className="input font-mono" value={jumpTo} placeholder="home/user/docs"
              onChange={(e) => setJumpTo(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") navigateTo(jumpTo.trim()); }} />
          </div>
        </div>
        <p className="-mt-2 text-[11px] text-ink-400">
          Files are restored <b>into</b> this directory on the server (created if missing). Restores never
          overwrite your live files in place — restoring to /tmp first and inspecting is a good habit.
        </p>

        {/* Breadcrumb navigation */}
        <div className="flex flex-wrap items-center gap-1 font-mono text-xs">
          <button className={`hover:underline ${prefix === "" ? "text-white" : "text-accent-500"}`}
            onClick={() => navigateTo("")}>archive root</button>
          {prefixSegments.map((seg, i) => {
            const p = prefixSegments.slice(0, i + 1).join("/");
            const active = i === prefixSegments.length - 1;
            return (
              <span key={p} className="flex items-center gap-1">
                <span className="text-ink-400">/</span>
                <button className={`hover:underline ${active ? "text-white" : "text-accent-500"}`}
                  onClick={() => navigateTo(p)}>{seg}</button>
              </span>
            );
          })}
        </div>

        <div className="max-h-72 overflow-y-auto rounded-lg border border-ink-800 bg-ink-950">
          {loading ? (
            <p className="animate-pulse-soft p-4 text-center text-ink-400">Reading archive contents…</p>
          ) : children.length === 0 ? (
            <p className="p-4 text-center text-ink-400">
              {contents?.truncated ? "Nothing at this level (list was truncated — jump deeper)." : "This folder is empty."}
            </p>
          ) : (
            <ul className="divide-y divide-ink-800/50">
              {children.map((entry) => {
                const isDir = entry.type === "d";
                return (
                  <li key={entry.path} className="flex items-center gap-1 font-mono text-xs hover:bg-ink-850">
                    <input type="checkbox" className="ml-3 shrink-0"
                      checked={selected.includes(entry.path)}
                      onChange={() => toggle(entry.path)} />
                    {isDir ? (
                      <button className="min-w-0 flex-1 truncate px-1.5 py-1.5 text-left text-accent-400 hover:underline"
                        title={`${entry.path}/ — click to open`}
                        onClick={() => navigateTo(entry.path)}>
                        📁 {entry.path.split("/").pop()}/
                      </button>
                    ) : (
                      <span className="min-w-0 flex-1 truncate px-1.5 py-1.5 text-ink-200">
                        📄 {entry.path.split("/").pop()}
                      </span>
                    )}
                    {!isDir && entry.size !== undefined && (
                      <span className="shrink-0 pr-3 text-ink-400">{formatBytes(entry.size)}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {contents?.truncated && (
            <p className="border-t border-ink-800 p-2 text-center text-[11px] text-ink-400">
              Archive listing truncated at 2,000 entries — open folders to narrow down.
            </p>
          )}
        </div>

        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3 text-xs text-ink-400">
            <span>
              {selected.length === 0
                ? "Nothing selected → the entire archive will be restored."
                : `${selected.length} item(s) selected.`}
            </span>
            <button type="button" className="text-accent-500 hover:underline" onClick={selectAllShown}>
              Select all shown
            </button>
            {selected.length > 0 && (
              <button type="button" className="text-ink-400 hover:text-white" onClick={() => setSelected([])}>
                Clear
              </button>
            )}
          </div>
          <div className="flex gap-3">
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={busy || !destDir} onClick={restore}>
              {busy ? "Starting…" : selected.length === 0 ? "Restore everything" : `Restore ${selected.length} item(s)`}
            </button>
          </div>
        </div>
      </div>
    </Modal>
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
