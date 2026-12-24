import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useFetch } from "../hooks";
import type { ArchiveInfo, RepoInfo, RunInfo } from "../types";
import { ErrorBanner } from "./Badges";
import { Modal } from "./Modal";
import { DirectoryBrowser } from "./PathBrowser";

interface Places { os: string; server: string; places: { kind: string; path: string }[] }

const OTHER = "other";
const KINDS: Record<string, string> = { home: "Home folder", temp: "Temporary folder" };

/** Restore into a brand-new folder on the backed-up computer. */
export function RestoreDialog({ repo, archive, paths, onClose }: {
  repo: RepoInfo; archive: ArchiveInfo; paths: string[]; onClose: () => void;
}) {
  const { data, error: placesError } = useFetch<Places>(`/api/archives/${repo.id}/restore-places`);
  const [place, setPlace] = useState("");
  const [other, setOther] = useState("");
  // No colons or slashes, so the name is valid on Windows and macOS too.
  const [folder, setFolder] = useState(`My Borg restore ${archive.time.slice(0, 10)}`);
  const [keep, setKeep] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runId, setRunId] = useState<number | null>(null);
  const [run, setRun] = useState<RunInfo | null>(null);

  useEffect(() => { if (data && !place) setPlace(data.places[0]?.path ?? OTHER); }, [data, place]);
  useEffect(() => { if (placesError) setPlace(OTHER); }, [placesError]);

  const finished = run !== null && !["queued", "running"].includes(run.status);
  useEffect(() => {
    if (runId === null || finished) return;
    const timer = setInterval(() => {
      api.get<RunInfo>(`/api/jobs/runs/${runId}`).then(setRun).catch(() => {});
    }, 1000);
    return () => clearInterval(timer);
  }, [runId, finished]);

  const destination = place === OTHER ? other.trim() : place;
  const everything = paths.length === 0;

  async function start() {
    setError(null);
    try {
      const { run_id } = await api.post<{ run_id: number }>(
        `/api/archives/${repo.id}/${encodeURIComponent(archive.name)}/restore`,
        { paths, dest_dir: destination, new_folder: folder.trim(), keep_structure: keep || everything });
      setRunId(run_id);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const what = everything ? "the whole backup" : paths.length === 1 ? `“${paths[0].split("/").pop()}”` : `${paths.length} items`;

  if (runId !== null) {
    const good = run?.status === "success" || run?.status === "warning";
    const where = String(run?.options?.final_dest ?? "");
    return (
      <Modal title={!finished ? "Restoring…" : good ? "Restored" : "Restore didn't finish"} onClose={onClose}>
        <div role="status" className="space-y-4 text-sm text-ink-300">
          {!finished && (
            <>
              <p>Restoring {what} on {repo.server_name}. You can close this; it keeps going.</p>
              <div className="h-1.5 overflow-hidden rounded bg-ink-800">
                <div className={`h-full bg-accent-500 transition-all ${run?.progress?.percent == null ? "animate-pulse-soft" : ""}`}
                  style={{ width: `${run?.progress?.percent ?? 100}%` }} />
              </div>
            </>
          )}
          {finished && good && (
            <>
              <p>Your files are on {repo.server_name}, in:</p>
              <p className="break-all rounded-lg border border-ink-800 bg-ink-950 p-3 font-mono text-xs text-white">{where}</p>
              {run?.status === "warning" && <p className="text-amber-200">Some items came with warnings. The log has the details.</p>}
            </>
          )}
          {finished && !good && (
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-ink-950 p-3 font-mono text-xs text-rose-300">
              {run?.log?.trim().slice(-1500) || "No details were recorded."}
            </pre>
          )}
          <div className="flex justify-end gap-3">
            <Link className="btn btn-ghost" to={`/jobs/runs/${runId}`}>View log</Link>
            <button className="btn btn-primary" onClick={onClose}>{finished ? "Done" : "Close"}</button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={`Restore ${what}`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        {(error || placesError) && <ErrorBanner message={error ?? placesError!} onDismiss={() => setError(null)} />}
        <fieldset>
          <legend className="label">Where on {repo.server_name}?</legend>
          {!data && !placesError && <p className="animate-pulse-soft py-2 text-ink-400">Looking for your Desktop…</p>}
          <div className="max-h-56 space-y-1 overflow-y-auto">
            {data?.places.map((p) => (
              <label key={p.path} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-ink-850">
                <input type="radio" name="place" checked={place === p.path} onChange={() => setPlace(p.path)} />
                <span className="min-w-0">
                  <span className="block font-semibold text-ink-200">{KINDS[p.kind] ?? p.kind}</span>
                  <span className="block truncate font-mono text-xs text-ink-400">{p.path}</span>
                </span>
              </label>
            ))}
            {(data || placesError) && (
              <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-ink-850">
                <input type="radio" name="place" checked={place === OTHER} onChange={() => setPlace(OTHER)} />
                <span className="font-semibold text-ink-200">Another folder</span>
              </label>
            )}
          </div>
          {place === OTHER && (
            <div className="mt-2 space-y-2">
              <input className="input font-mono" aria-label="Folder path" placeholder="/path/to/folder" value={other}
                onChange={(e) => setOther(e.target.value)} />
              <DirectoryBrowser serverId={repo.server_id} selected={new Set([other])} onToggle={setOther} />
            </div>
          )}
        </fieldset>

        <div>
          <label className="label" htmlFor="restore-folder">New folder name</label>
          <input id="restore-folder" className="input" value={folder} onChange={(e) => setFolder(e.target.value)} />
          <p className="mt-1 text-xs text-ink-400">
            Created for you. If the name is taken, a number is added, so existing files are never touched.
          </p>
        </div>

        {!everything && (
          <label className="flex items-start gap-2 text-xs text-ink-300">
            <input type="checkbox" className="mt-0.5" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
            Also recreate the folders above, such as home/you/Documents
          </label>
        )}

        <div className="flex justify-end gap-3">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!destination || !folder.trim()} onClick={start}>Restore</button>
        </div>
      </div>
    </Modal>
  );
}
