import { useState } from "react";
import { Link } from "react-router-dom";
import { api, formatBytes } from "../api";
import { EmptyState, ErrorBanner } from "../components/Badges";
import { InfoTip } from "../components/InfoTip";
import { Modal } from "../components/Modal";
import { useFetch } from "../hooks";
import { PageLoading } from "./Dashboard";
import type { RepoInfo, ServerInfo } from "../types";

export function ReposPage() {
  const { data: repos, refresh } = useFetch<RepoInfo[]>("/api/repos");
  const [creating, setCreating] = useState(false);

  if (!repos) return <PageLoading />;

  return (
    <div className="space-y-6">
      <header className="flex items-end justify-between">
        <div>
          <h1 className="flex items-center text-2xl font-extrabold text-white">
            Repositories
            <InfoTip text="A Borg repository is an encrypted, deduplicated vault that holds your backup archives. Each repository lives on one of your servers." />
          </h1>
          <p className="text-sm text-ink-400">Encrypted vaults holding your backup archives.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>+ New / adopt</button>
      </header>

      {repos.length === 0 ? (
        <EmptyState icon="🗄" title="No repositories yet"
          hint="Create a new encrypted repository on one of your servers — or adopt an existing Borg repository you already have." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {repos.map((repo) => (
            <Link key={repo.id} to={`/repos/${repo.id}`}
              className="card block p-5 transition hover:border-accent-600">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">{repo.name}</span>
                <span className="text-[11px] text-ink-400">{repo.server_name}</span>
              </div>
              <div className="mt-1 truncate font-mono text-xs text-ink-400">{repo.path}</div>
              <div className="mt-3 flex items-center gap-4 text-xs text-ink-300">
                <span title="Original data size">{formatBytes(repo.stats?.total_size)}</span>
                <span className="text-ink-400">→</span>
                <span title="Actual disk used after dedup + compression" className="text-mint-400">
                  {formatBytes(repo.stats?.unique_csize)} on disk
                </span>
              </div>
              <div className="mt-2 flex gap-2 text-[10px] uppercase tracking-wide text-ink-400">
                <span className="rounded bg-ink-800 px-1.5 py-0.5">{repo.encryption}</span>
                <span className="rounded bg-ink-800 px-1.5 py-0.5">{repo.compression}</span>
                <span className="rounded bg-ink-800 px-1.5 py-0.5">{repo.job_count} jobs</span>
              </div>
            </Link>
          ))}
        </div>
      )}

      {creating && <RepoFormModal onClose={() => { setCreating(false); refresh(); }} />}
    </div>
  );
}

function RepoFormModal({ onClose }: { onClose: () => void }) {
  const { data: servers } = useFetch<ServerInfo[]>("/api/servers");
  const { data: options } = useFetch<{ encryption_modes: string[]; compression_presets: string[] }>(
    "/api/repos/options"
  );
  const [mode, setMode] = useState<"create" | "adopt">("create");
  const [serverId, setServerId] = useState<number | "">("");
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [encryption, setEncryption] = useState("repokey-blake2");
  const [compression, setCompression] = useState("zstd,3");
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [ack, setAck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ready = servers && options;
  const needsPass = mode === "create" ? encryption !== "none" : false;
  const valid =
    serverId !== "" && name && path &&
    (!needsPass || (passphrase.length >= 8 && passphrase === confirm && ack));

  async function save() {
    setError(null);
    setBusy(true);
    try {
      await api.post("/api/repos", {
        server_id: serverId, name, path, encryption, compression,
        passphrase: passphrase || null, mode,
      });
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={mode === "create" ? "New repository" : "Adopt existing repository"} onClose={onClose} wide>
      {!ready ? <PageLoading /> : (
        <div className="space-y-4">
          {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

          <div className="flex gap-2 rounded-lg bg-ink-850 p-1">
            {(["create", "adopt"] as const).map((m) => (
              <button key={m}
                className={`flex-1 rounded-md px-3 py-1.5 text-sm font-semibold transition ${
                  mode === m ? "bg-accent-600 text-white" : "text-ink-300 hover:text-white"
                }`}
                onClick={() => setMode(m)}>
                {m === "create" ? "Create new" : "Adopt existing"}
              </button>
            ))}
          </div>
          {mode === "adopt" && (
            <p className="text-xs text-ink-400">
              Registers a Borg repository that already exists on the server. My Borg verifies it can
              read it, then leaves it exactly as-is — all existing archives stay available.
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">Server</label>
              <select className="input" value={serverId}
                onChange={(e) => setServerId(e.target.value ? parseInt(e.target.value) : "")}>
                <option value="">Select…</option>
                {servers.filter((s) => s.setup_complete).map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Display name</label>
              <input className="input" value={name} placeholder="web1-main"
                onChange={(e) => setName(e.target.value)} />
            </div>
          </div>

          <div>
            <label className="label">
              Repository path
              <InfoTip text="Absolute path on the server where the repository lives (or will be created), e.g. /backups/main. For remote targets you can also use any Borg-supported URL." />
            </label>
            <input className="input font-mono" value={path} placeholder="/backups/main"
              onChange={(e) => setPath(e.target.value)} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {mode === "create" && (
              <div>
                <label className="label">
                  Encryption
                  <InfoTip text="repokey-blake2 (recommended): the encryption key is stored inside the repo, protected by your passphrase — fast and simple. keyfile modes keep the key outside the repo for extra safety. 'none' disables encryption entirely (not recommended)." />
                </label>
                <select className="input" value={encryption} onChange={(e) => setEncryption(e.target.value)}>
                  {options.encryption_modes.map((m) => <option key={m}>{m}</option>)}
                </select>
              </div>
            )}
            <div>
              <label className="label">
                Compression
                <InfoTip text="zstd,3 (recommended) is an excellent speed/size balance. lz4 is fastest, lzma smallest but slow. This applies to new backups; existing archives are unaffected." />
              </label>
              <select className="input" value={compression} onChange={(e) => setCompression(e.target.value)}>
                {options.compression_presets.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
          </div>

          {(mode === "adopt" || needsPass) && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label">
                  Passphrase{mode === "adopt" && " (if encrypted)"}
                  <InfoTip text="Encrypts the repository key. Borg cannot recover data without it — there is no reset, no backdoor. Store it in a password manager AND somewhere offline." />
                </label>
                <input className="input" type="password" value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)} />
              </div>
              {mode === "create" && (
                <div>
                  <label className="label">Confirm passphrase</label>
                  <input className="input" type="password" value={confirm}
                    onChange={(e) => setConfirm(e.target.value)} />
                </div>
              )}
            </div>
          )}

          {mode === "create" && needsPass && (
            <label className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <input type="checkbox" className="mt-0.5" checked={ack}
                onChange={(e) => setAck(e.target.checked)} />
              <span>
                I understand that <b>if I lose this passphrase, my backups are permanently
                unrecoverable</b>. I've stored it somewhere safe outside this machine.
              </span>
            </label>
          )}

          <div className="flex justify-end gap-3">
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={!valid || busy} onClick={save}>
              {busy ? "Working… (this can take a moment)" : mode === "create" ? "Create repository" : "Adopt repository"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
