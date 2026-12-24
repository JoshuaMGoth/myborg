import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { api, formatBytes } from "../api";
import { EmptyState, ErrorBanner } from "../components/Badges";
import { RestoreDialog } from "../components/RestoreDialog";
import { Modal } from "../components/Modal";
import { useFetch } from "../hooks";
import { PageLoading } from "./Dashboard";
import type { ArchiveInfo, FileEntry, IndexState, RepoInfo } from "../types";

const PAGE = 500;
type Sort = "name" | "size" | "mtime";

interface FilesResult { path: string; total: number; entries: FileEntry[]; index: IndexState }
interface SearchResult { entries: FileEntry[]; more: boolean; index: IndexState }

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const month = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "long", year: "numeric" });
const modified = (iso: string | null) => iso
  ? new Date(iso).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
  : "—";
const parentOf = (path: string) => path.split("/").slice(0, -1).join("/");

function icon(entry: FileEntry): string {
  if (entry.type === "d") return "📁";
  if (entry.type === "l") return "🔗";
  return "📄";
}

export async function downloadPaths(repoId: number, backup: string, paths: string[]) {
  const { url, filename } = await api.post<{ url: string; filename: string }>(
    `/api/archives/${repoId}/${encodeURIComponent(backup)}/download`, { paths });
  // A normal link, so the browser's own download manager does the work.
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
}

export function BrowsePage() {
  const { repoId } = useParams();
  const { data: repos, error } = useFetch<RepoInfo[]>("/api/repos");

  if (error) return <ErrorBanner message={error} />;
  if (!repos) return <PageLoading />;
  if (repos.length === 0) {
    return <EmptyState icon="📁" title="Nothing to browse yet"
      hint="Add a repository first. Its backups will appear here, sorted by date." />;
  }
  const repo = repos.find((r) => String(r.id) === repoId);
  if (!repo) return <Navigate to={`/browse/${repos[0].id}`} replace />;
  return <Browser key={repo.id} repo={repo} repos={repos} />;
}

function Browser({ repo, repos }: { repo: RepoInfo; repos: RepoInfo[] }) {
  const [params, setParams] = useSearchParams();
  const [list, setList] = useState<{ archives: ArchiveInfo[]; offline: string | null } | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(true);

  const load = useCallback(async () => {
    setRefreshing(true);
    setListError(null);
    const url = `/api/archives/${repo.id}`;
    try {
      // The remembered list shows at once; the computer is asked for news after.
      const known = await api.get<{ archives: ArchiveInfo[]; offline: string | null }>(`${url}?cached=true`);
      setList(known);
      setList(await api.get(url));
    } catch (err) {
      setListError((err as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, [repo.id]);
  useEffect(() => { load(); }, [load]);

  const archives = useMemo(() => [...(list?.archives ?? [])].reverse(), [list]);
  const selected = archives.find((a) => a.name === params.get("backup")) ?? archives[0];
  const path = params.get("path") ?? "";

  function go(next: { backup?: string; path?: string }) {
    const merged = new URLSearchParams(params);
    for (const [key, value] of Object.entries(next)) {
      if (value) merged.set(key, value); else merged.delete(key);
    }
    setParams(merged);
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white">Files</h1>
          <p className="text-sm text-ink-400">Pick a date, open folders, then download or restore what you need.</p>
        </div>
        <div className="flex items-center gap-2">
          {repos.length > 1 && <RepoPicker repo={repo} repos={repos} />}
          <button className="btn btn-ghost" disabled={refreshing} onClick={load}>
            {refreshing ? "Checking…" : "Refresh"}
          </button>
        </div>
      </header>

      {listError && <ErrorBanner message={listError} onDismiss={() => setListError(null)} />}
      {list?.offline && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          {repo.server_name} can't be reached. You can still look through backups that were opened before,
          but downloading and restoring need it to be on.
        </div>
      )}

      {!list ? (!listError && <p className="animate-pulse-soft py-10 text-center text-sm text-ink-400">Loading backups…</p>)
        : !selected ? (
          <EmptyState icon="📦" title="No backups yet" hint="Run a backup job for this repository, then come back here." />
        ) : (
          <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
            <BackupDates archives={archives} selected={selected} onSelect={(name) => go({ backup: name })} />
            <Files key={selected.name} repo={repo} archives={archives} archive={selected} path={path}
              onPath={(p) => go({ backup: selected.name, path: p })}
              onBackup={(backup, p) => go({ backup, path: p })} />
          </div>
        )}
    </div>
  );
}

function RepoPicker({ repo, repos }: { repo: RepoInfo; repos: RepoInfo[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn btn-ghost" onClick={() => setOpen(true)}>{repo.name} ▾</button>
      {open && (
        <Modal title="Choose a repository" onClose={() => setOpen(false)}>
          <ul className="space-y-1 text-sm">
            {repos.map((r) => (
              <li key={r.id}>
                <Link to={`/browse/${r.id}`} onClick={() => setOpen(false)}
                  className={`block rounded-lg px-3 py-2 hover:bg-ink-800 ${r.id === repo.id ? "text-accent-500" : "text-ink-200"}`}>
                  <span className="font-semibold">{r.name}</span>
                  <span className="ml-2 text-xs text-ink-400">{r.server_name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </>
  );
}

function BackupDates({ archives, selected, onSelect }: {
  archives: ArchiveInfo[]; selected: ArchiveInfo; onSelect: (name: string) => void;
}) {
  const [note, setNote] = useState<string | null>(null);
  const current = useRef<HTMLButtonElement>(null);
  useEffect(() => { current.current?.scrollIntoView({ block: "nearest" }); }, [selected.name]);

  const months: [string, ArchiveInfo[]][] = [];
  for (const archive of archives) {
    const label = month(archive.time);
    if (months[months.length - 1]?.[0] !== label) months.push([label, []]);
    months[months.length - 1][1].push(archive);
  }

  function jump(date: string) {
    if (!date) return;
    // How things were at the end of that day.
    const match = archives.find((a) => a.time.slice(0, 10) <= date);
    const target = match ?? archives[archives.length - 1];
    setNote(!match ? "That is before the oldest backup. Showing the oldest."
      : match.time.slice(0, 10) !== date ? "No backup that day. Showing the last one before it." : null);
    onSelect(target.name);
  }

  return (
    <aside className="card flex flex-col p-3">
      <label className="label" htmlFor="jump-date">Go to date</label>
      <input id="jump-date" type="date" className="input [color-scheme:dark]"
        min={archives[archives.length - 1].time.slice(0, 10)} max={archives[0].time.slice(0, 10)}
        onChange={(e) => jump(e.target.value)} />
      {note && <p className="mt-1.5 text-xs text-amber-200">{note}</p>}

      <select aria-label="Backup" className="input mt-2 lg:hidden" value={selected.name}
        onChange={(e) => { setNote(null); onSelect(e.target.value); }}>
        {months.map(([label, items]) => (
          <optgroup key={label} label={label}>
            {items.map((a) => <option key={a.name} value={a.name}>{day(a.time)}, {clock(a.time)}</option>)}
          </optgroup>
        ))}
      </select>

      <nav aria-label="Backups by date" className="mt-3 hidden max-h-[65vh] overflow-y-auto lg:block">
        {months.map(([label, items]) => (
          <section key={label} className="mb-3">
            <h2 className="sticky top-0 bg-ink-900 px-2 py-1 text-xs font-bold text-ink-300">{label}</h2>
            {items.map((a) => (
              <button key={a.name} title={a.name} ref={a.name === selected.name ? current : undefined}
                aria-current={a.name === selected.name}
                onClick={() => { setNote(null); onSelect(a.name); }}
                className={`flex w-full items-baseline justify-between rounded-md px-2 py-1.5 text-left text-sm ${
                  a.name === selected.name ? "bg-accent-600/15 text-accent-500" : "text-ink-200 hover:bg-ink-800"}`}>
                <span>{day(a.time)}</span>
                <span className="text-xs text-ink-400">{clock(a.time)}</span>
              </button>
            ))}
          </section>
        ))}
      </nav>
    </aside>
  );
}

function Files({ repo, archives, archive, path, onPath, onBackup }: {
  repo: RepoInfo; archives: ArchiveInfo[]; archive: ArchiveInfo; path: string;
  onPath: (path: string) => void; onBackup: (backup: string, path: string) => void;
}) {
  const base = `/api/archives/${repo.id}/${encodeURIComponent(archive.name)}`;
  const [sort, setSort] = useState<Sort>("name");
  const [desc, setDesc] = useState(false);
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const [everywhere, setEverywhere] = useState(false);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [more, setMore] = useState(false);
  const [index, setIndex] = useState<IndexState>({ state: archive.index });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; missing: boolean } | null>(null);
  const [picked, setPicked] = useState<Map<string, FileEntry>>(new Map());
  const [details, setDetails] = useState<FileEntry | null>(null);
  const [restoring, setRestoring] = useState<string[] | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed.trim()), 250);
    return () => clearTimeout(timer);
  }, [typed]);

  const searching = everywhere && query.length >= 2;

  const load = useCallback(async (offset: number, limit = PAGE) => {
    const request = ++latest.current;
    setLoading(true);
    try {
      if (searching) {
        const found = await api.get<SearchResult>(`${base}/search?${new URLSearchParams({ q: query, limit: "500" })}`);
        if (request !== latest.current) return;
        setEntries(found.entries);
        setTotal(found.entries.length);
        setMore(found.more);
        setIndex(found.index);
      } else {
        const result = await api.get<FilesResult>(`${base}/files?${new URLSearchParams({
          path, q: everywhere ? "" : query, sort, desc: String(desc), offset: String(offset), limit: String(limit),
        })}`);
        if (request !== latest.current) return;
        setEntries((old) => offset ? [...old, ...result.entries] : result.entries);
        setTotal(result.total);
        setMore(false);
        setIndex(result.index);
      }
      setError(null);
    } catch (err) {
      if (request !== latest.current) return;
      const failure = err as Error & { status?: number };
      setEntries([]);
      setTotal(0);
      setError({ message: failure.message, missing: failure.status === 404 && path !== "" });
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [base, path, query, sort, desc, everywhere, searching]);

  useEffect(() => { load(0); }, [load]);

  // While a backup is being read for the first time, show what is known so far.
  const working = index.state === "waiting" || index.state === "indexing";
  useEffect(() => {
    if (!working || error) return;
    const timer = setInterval(() => load(0), 2000);
    return () => clearInterval(timer);
  }, [working, error, load]);

  function open(folder: string) {
    setTyped("");
    setQuery("");
    setEverywhere(false);
    onPath(folder);
  }

  function toggle(entry: FileEntry) {
    setPicked((old) => {
      const next = new Map(old);
      if (!next.delete(entry.path)) next.set(entry.path, entry);
      return next;
    });
  }

  function toggleAll() {
    setPicked((old) => {
      const next = new Map(old);
      const all = entries.every((e) => next.has(e.path));
      for (const e of entries) if (all) next.delete(e.path); else next.set(e.path, e);
      return next;
    });
  }

  function sortBy(column: Sort) {
    if (column === sort) setDesc(!desc);
    else { setSort(column); setDesc(column !== "name"); }
  }

  async function download(paths: string[]) {
    setPreparing(true);
    setNotice(null);
    try {
      await downloadPaths(repo.id, archive.name, paths);
      setNotice("Your download is starting. Look in your browser's downloads.");
    } catch (err) {
      setError({ message: (err as Error).message, missing: false });
    } finally {
      setPreparing(false);
    }
  }

  const crumbs = path.split("/").filter(Boolean);
  const paths = picked.size ? [...picked.keys()] : path ? [path] : [];
  const pickedSize = [...picked.values()].reduce((sum, e) => sum + (e.size ?? 0), 0);
  const ready = index.state === "ready";
  const arrow = (column: Sort) => sort === column ? (desc ? " ↓" : " ↑") : "";
  const ariaSort = (column: Sort) => sort === column ? (desc ? "descending" : "ascending") : "none";

  return (
    <section className="card min-w-0 p-3 md:p-4" aria-label="Files in this backup">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input className="input min-w-0 flex-1 basis-48" type="search" value={typed} aria-label="Search"
          placeholder={everywhere ? "Search this whole backup, e.g. *.jpg" : "Filter this folder"}
          onChange={(e) => setTyped(e.target.value)} />
        <label className="flex items-center gap-2 text-xs text-ink-300">
          <input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} />
          Search every folder
        </label>
      </div>

      <nav aria-label="Folder path" className="mb-2 flex flex-wrap items-center gap-x-1 text-sm">
        <button className="py-1 text-accent-500 hover:underline" onClick={() => open("")}>All files</button>
        {crumbs.map((name, i) => (
          <span key={i} className="flex min-w-0 items-center gap-1">
            <span className="text-ink-600">/</span>
            {i === crumbs.length - 1 && !searching
              ? <span className="break-all py-1 font-semibold text-white">{name}</span>
              : <button className="break-all py-1 text-left text-accent-500 hover:underline"
                  onClick={() => open(crumbs.slice(0, i + 1).join("/"))}>{name}</button>}
          </span>
        ))}
      </nav>

      {working && <Progress index={index} />}
      {index.state === "failed" && !working && (
        <ErrorBanner message={`This backup could not be read. ${index.error ?? ""}`} />
      )}
      {notice && <p role="status" className="mb-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">{notice}</p>}
      {error && (error.missing ? (
        <div className="py-10 text-center text-sm text-ink-300">
          <p>This folder isn't in the backup from {day(archive.time)}.</p>
          <button className="btn btn-ghost mt-3" onClick={() => open(parentOf(path))}>Go up one folder</button>
        </div>
      ) : <ErrorBanner message={error.message} onDismiss={() => setError(null)} />)}

      {entries.length > 0 && (
        <table className="w-full table-fixed text-sm">
          <thead className="text-left text-xs text-ink-400">
            <tr className="border-b border-ink-800">
              <th className="w-9 py-2 pl-1">
                <input type="checkbox" aria-label="Select everything shown"
                  checked={entries.every((e) => picked.has(e.path))} onChange={toggleAll} />
              </th>
              <th aria-sort={ariaSort("name")}><button disabled={searching} onClick={() => sortBy("name")}>Name{arrow("name")}</button></th>
              <th className="w-20 text-right" aria-sort={ariaSort("size")}>
                <button disabled={searching} onClick={() => sortBy("size")}>Size{arrow("size")}</button></th>
              <th className="hidden w-48 pl-6 sm:table-cell" aria-sort={ariaSort("mtime")}>
                <button disabled={searching} onClick={() => sortBy("mtime")}>Modified{arrow("mtime")}</button></th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.path} className={`border-b border-ink-800/50 ${picked.has(entry.path) ? "bg-accent-600/10" : "hover:bg-ink-850"}`}>
                <td className="py-1.5 pl-1">
                  <input type="checkbox" aria-label={`Select ${entry.name}`} checked={picked.has(entry.path)}
                    onChange={() => toggle(entry)} />
                </td>
                <td className="min-w-0">
                  <button title={entry.name} className="flex w-full min-w-0 items-center gap-2 py-1.5 text-left text-ink-200 hover:text-accent-500"
                    onClick={() => entry.type === "d" ? open(entry.path) : setDetails(entry)}>
                    <span aria-hidden>{icon(entry)}</span>
                    <span className="min-w-0">
                      <span className="block truncate">{entry.name}</span>
                      {searching && <span className="block truncate text-xs text-ink-400">{parentOf(entry.path)}</span>}
                    </span>
                  </button>
                </td>
                <td className="whitespace-nowrap text-right text-xs text-ink-300">
                  {entry.type === "d" && !ready ? "" : formatBytes(entry.size)}
                </td>
                <td className="hidden whitespace-nowrap pl-6 text-xs text-ink-400 sm:table-cell">{modified(entry.mtime)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {entries.length === 0 && !error && (loading || !working) && index.state !== "failed" && (
        <p className="py-10 text-center text-sm text-ink-400">
          {loading ? "Loading…" : query ? "Nothing matches." : "This folder is empty."}
        </p>
      )}

      {(entries.length < total || more) && (
        <div className="py-3 text-center text-xs text-ink-400">
          {more ? "Showing the first 500 matches. Type more of the name to narrow it down." : (
            <button className="btn btn-ghost" disabled={loading || working} onClick={() => load(entries.length)}>
              Show more ({entries.length.toLocaleString()} of {total.toLocaleString()})
            </button>
          )}
        </div>
      )}

      <footer className="sticky bottom-0 -mx-3 -mb-3 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-b-xl border-t border-ink-800 bg-ink-900 p-3 md:-mx-4 md:-mb-4">
        <div className="text-xs text-ink-300">
          {picked.size > 0 ? (
            <>
              {picked.size.toLocaleString()} selected{ready && `, ${formatBytes(pickedSize)}`}
              <button className="ml-3 text-accent-500 hover:underline" onClick={() => setPicked(new Map())}>Clear</button>
            </>
          ) : `${total.toLocaleString()} ${total === 1 ? "item" : "items"}`}
        </div>
        <div className="flex gap-2">
          <button className="btn btn-ghost" disabled={!ready || preparing || paths.length === 0}
            title={paths.length === 0 ? "Select something first" : undefined} onClick={() => download(paths)}>
            {preparing ? "Preparing…" : picked.size ? "Download" : "Download folder"}
          </button>
          <button className="btn btn-primary" onClick={() => setRestoring(paths)}>
            {picked.size ? "Restore…" : path ? "Restore folder…" : "Restore everything…"}
          </button>
        </div>
      </footer>

      {details && (
        <FileDetails repo={repo} archives={archives} archive={archive} entry={details} onClose={() => setDetails(null)}
          onRestore={(backup) => {
            setDetails(null);
            if (backup === archive.name) setRestoring([details.path]);
            else onBackup(backup, parentOf(details.path));
          }} />
      )}
      {restoring && (
        <RestoreDialog repo={repo} archive={archive} paths={restoring} onClose={() => setRestoring(null)} />
      )}
    </section>
  );
}

function Progress({ index }: { index: IndexState }) {
  const done = index.entries ?? 0;
  const percent = index.expected ? Math.min(99, (done / index.expected) * 100) : null;
  return (
    <div role="status" className="mb-3 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-200">
      {index.state === "waiting"
        ? "Waiting to read this backup. Another one is being read, or the repository is being cleaned up."
        : `Reading this backup for the first time: ${done.toLocaleString()}${index.expected ? ` of about ${index.expected.toLocaleString()}` : ""} items. After this it opens instantly.`}
      {percent !== null && index.state === "indexing" && (
        <div className="mt-2 h-1.5 overflow-hidden rounded bg-ink-800">
          <div className="h-full bg-accent-500 transition-all" style={{ width: `${percent}%` }} />
        </div>
      )}
    </div>
  );
}

interface Version { archive: string; time: string; changed: boolean; entry: FileEntry | null }

function FileDetails({ repo, archives, archive, entry, onClose, onRestore }: {
  repo: RepoInfo; archives: ArchiveInfo[]; archive: ArchiveInfo; entry: FileEntry;
  onClose: () => void; onRestore: (backup: string) => void;
}) {
  const { data, error, refresh } = useFetch<{ versions: Version[]; not_ready: string[] }>(
    `/api/archives/${repo.id}/versions?path=${encodeURIComponent(entry.path)}`);
  const [failure, setFailure] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  // Only backups where the file is different from the one before.
  const versions = [...(data?.versions ?? [])].reverse().filter((v) => v.entry && v.changed);

  useEffect(() => {
    if (!reading) return;
    if (data && data.not_ready.length === 0) { setReading(false); return; }
    const timer = setInterval(refresh, 3000);
    return () => clearInterval(timer);
  }, [reading, data, refresh]);

  async function readRest() {
    setReading(true);
    try {
      for (const name of [...(data?.not_ready ?? [])].reverse()) {
        await api.post(`/api/archives/${repo.id}/${encodeURIComponent(name)}/index`);
      }
    } catch (err) {
      setReading(false);
      setFailure((err as Error).message);
    }
  }

  const download = (backup: string) =>
    downloadPaths(repo.id, backup, [entry.path]).catch((err) => setFailure((err as Error).message));

  return (
    <Modal title={entry.name} onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        {(failure || error) && <ErrorBanner message={failure ?? error!} onDismiss={() => setFailure(null)} />}
        <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-y-1 text-ink-300">
          <dt className="text-ink-400">Folder</dt><dd className="break-all">/{parentOf(entry.path)}</dd>
          <dt className="text-ink-400">Size</dt><dd>{formatBytes(entry.size)}</dd>
          <dt className="text-ink-400">Modified</dt><dd>{modified(entry.mtime)}</dd>
          {entry.type === "l" && <><dt className="text-ink-400">Points to</dt><dd className="break-all">{entry.link}</dd></>}
        </dl>
        <div className="flex gap-2">
          <button className="btn btn-primary" onClick={() => download(archive.name)}>Download</button>
          <button className="btn btn-ghost" onClick={() => onRestore(archive.name)}>Restore…</button>
        </div>

        <div>
          <h3 className="mb-1 font-bold text-white">Versions</h3>
          {!data ? <p className="text-ink-400">Looking through your backups…</p> : (
            <ul className="max-h-64 divide-y divide-ink-800 overflow-y-auto">
              {versions.map((v) => (
                <li key={v.archive} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <span className="text-ink-200">{modified(v.entry!.mtime)}</span>
                    <span className="ml-2 text-xs text-ink-400">
                      {formatBytes(v.entry!.size)}, first in the backup from {day(v.time)}
                    </span>
                  </span>
                  <span className="flex gap-3 text-xs">
                    <button className="text-accent-500 hover:underline" onClick={() => download(v.archive)}>Download</button>
                    {v.archive !== archive.name && (
                      <button className="text-accent-500 hover:underline" onClick={() => onRestore(v.archive)}>Open that backup</button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {data && data.not_ready.length > 0 && (
            <p className="mt-2 text-xs text-ink-400">
              {data.not_ready.length} of {archives.length} backups haven't been read yet, so there may be more versions.{" "}
              {reading ? <span className="animate-pulse-soft">Reading them now…</span>
                : <button className="text-accent-500 hover:underline" onClick={readRest}>Read them now</button>}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}
