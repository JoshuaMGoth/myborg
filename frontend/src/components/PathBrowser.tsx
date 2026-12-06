import { useState } from "react";
import { Modal } from "./Modal";
import { ErrorBanner } from "./Badges";
import { useFetch } from "../hooks";

interface BrowseResult {
  path: string;
  directories: string[];
}

function parentOf(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  const idx = trimmed.lastIndexOf("/");
  return idx <= 0 ? "/" : trimmed.slice(0, idx);
}

function baseName(path: string): string {
  const parts = path.replace(/\/+$/, "").split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/**
 * Click-through directory browser for a server's filesystem, backed by
 * GET /api/servers/{id}/browse. Directories only — used for picking backup
 * source paths and restore destinations.
 */
export function DirectoryBrowser({ serverId, selected, onToggle }: {
  serverId: number;
  selected?: ReadonlySet<string>;
  onToggle?: (path: string) => void;
}) {
  const [path, setPath] = useState("/");
  const { data, error, loading, refresh } = useFetch<BrowseResult>(
    `/api/servers/${serverId}/browse?path=${encodeURIComponent(path)}`,
    [path, serverId]
  );

  const segments = path === "/" ? [] : path.split("/").filter(Boolean);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1 font-mono text-xs">
        <button className="text-accent-500 hover:underline" onClick={() => setPath("/")}>/</button>
        {segments.map((seg, i) => {
          const p = "/" + segments.slice(0, i + 1).join("/");
          return (
            <span key={p} className="flex items-center gap-1">
              <span className="text-ink-400">/</span>
              <button className="text-accent-500 hover:underline" onClick={() => setPath(p)}>
                {seg}
              </button>
            </span>
          );
        })}
        <button className="ml-auto text-ink-400 hover:text-white" title="Refresh" onClick={refresh}>
          ⟳
        </button>
      </div>

      {error && <ErrorBanner message={error} />}

      <div className="max-h-64 overflow-y-auto rounded-lg border border-ink-800 bg-ink-950">
        {loading ? (
          <p className="animate-pulse-soft p-4 text-center text-ink-400">Loading folders…</p>
        ) : !data || data.directories.length === 0 ? (
          <p className="p-4 text-center text-ink-400">No subfolders here.</p>
        ) : (
          <ul className="divide-y divide-ink-800/50">
            {path !== "/" && (
              <li>
                <button
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-mono text-xs text-ink-400 hover:bg-ink-850"
                  onClick={() => setPath(parentOf(path))}
                >
                  📁 ..
                </button>
              </li>
            )}
            {data.directories.map((dir) => {
              const checked = selected?.has(dir) ?? false;
              return (
                <li key={dir} className="flex items-center gap-1 font-mono text-xs hover:bg-ink-850">
                  {onToggle && (
                    <input
                      type="checkbox"
                      className="ml-3 shrink-0"
                      checked={checked}
                      onChange={() => onToggle(dir)}
                    />
                  )}
                  <button
                    className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-ink-200"
                    title={dir}
                    onClick={() => setPath(dir)}
                  >
                    📁 {baseName(dir)}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Modal wrapper around DirectoryBrowser for picking folders to back up. */
export function PathPickerModal({ serverId, initial, onAdd, onClose }: {
  serverId: number;
  initial?: string[];
  onAdd: (paths: string[]) => void;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set(initial ?? []));

  function toggle(path: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  return (
    <Modal title="Pick folders to back up" onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        <p className="text-ink-300">
          Browse the server's folders and tick the ones to include. You can combine picked
          folders with paths typed manually.
        </p>
        <DirectoryBrowser serverId={serverId} selected={selected} onToggle={toggle} />
        <div className="flex items-center justify-between">
          <span className="text-xs text-ink-400">
            {selected.size === 0 ? "Nothing selected." : `${selected.size} folder(s) selected.`}
          </span>
          <div className="flex gap-3">
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button
              className="btn btn-primary"
              disabled={selected.size === 0}
              onClick={() => onAdd([...selected])}
            >
              Add {selected.size > 0 ? `${selected.size} ` : ""}folder(s)
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
