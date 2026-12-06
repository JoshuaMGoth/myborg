import { useState } from "react";
import { Link } from "react-router-dom";
import { api, timeAgo } from "../api";
import { EmptyState, ErrorBanner, StatusBadge } from "../components/Badges";
import { InfoTip } from "../components/InfoTip";
import { Confirm, Modal } from "../components/Modal";
import { useFetch } from "../hooks";
import { PageLoading } from "./Dashboard";
import type { ServerInfo, TestResult } from "../types";

export function ServersPage() {
  const { data: servers, refresh } = useFetch<ServerInfo[]>("/api/servers");
  const [adding, setAdding] = useState(false);
  const [wizardFor, setWizardFor] = useState<ServerInfo | null>(null);
  const [deleting, setDeleting] = useState<ServerInfo | null>(null);
  const [editing, setEditing] = useState<ServerInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState<number | null>(null);

  if (!servers) return <PageLoading />;

  async function test(server: ServerInfo) {
    setError(null);
    setTesting(server.id);
    try {
      const result = await api.post<TestResult>(`/api/servers/${server.id}/test`);
      refresh();
      if (!result.borg_installed) setWizardFor({ ...server, ...result });
    } catch (err) {
      setError((err as Error).message);
      refresh();
    } finally {
      setTesting(null);
    }
  }

  async function remove() {
    if (!deleting) return;
    await api.del(`/api/servers/${deleting.id}`);
    setDeleting(null);
    refresh();
  }

  return (
    <div className="space-y-6">
      <header className="flex items-end justify-between">
        <div>
          <h1 className="flex items-center text-2xl font-extrabold text-white">
            Servers
            <InfoTip text="Machines My Borg manages over SSH. Nothing is installed on them — My Borg runs the borg binary remotely using its own dedicated SSH key." />
          </h1>
          <p className="text-sm text-ink-400">Agentless — just SSH.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setAdding(true)}>+ Add server</button>
      </header>

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      {servers.length === 0 ? (
        <EmptyState icon="🖥" title="No servers yet"
          hint="Add your first server to start backing it up. You'll need SSH access and about one minute." />
      ) : (
        <div className="card divide-y divide-ink-800">
          {servers.map((server) => (
            <div key={server.id} className="flex flex-wrap items-center gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2.5">
                  <Link to={`/servers/${server.id}`} className="font-semibold text-white hover:text-accent-500">
                    {server.name}
                  </Link>
                  <StatusBadge status={server.status} />
                  {!server.setup_complete && server.status !== "unknown" && (
                    <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-400">
                      needs setup
                    </span>
                  )}
                </div>
                <div className="mt-0.5 truncate font-mono text-xs text-ink-400">
                  {server.username}@{server.host}:{server.port}
                  {server.os_info && ` · ${server.os_info}`}
                  {server.borg_version && ` · borg ${server.borg_version}`}
                </div>
                <div className="text-[11px] text-ink-400">
                  {server.repo_count} repositories · last seen {timeAgo(server.last_seen_at)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button className="btn btn-ghost" disabled={testing === server.id} onClick={() => test(server)}>
                  {testing === server.id ? "Testing…" : "Test & detect"}
                </button>
                {!server.setup_complete && server.status === "online" && (
                  <button className="btn btn-primary" onClick={() => setWizardFor(server)}>
                    Setup wizard
                  </button>
                )}
                <button className="btn btn-ghost" onClick={() => setEditing(server)}>Edit</button>
                <button className="btn btn-danger" onClick={() => setDeleting(server)}>Remove</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {adding && <ServerFormModal onClose={() => { setAdding(false); refresh(); }} />}
      {editing && <ServerFormModal existing={editing} onClose={() => { setEditing(null); refresh(); }} />}
      {wizardFor && (
        <SetupWizard server={wizardFor} onClose={() => { setWizardFor(null); refresh(); }} />
      )}
      {deleting && (
        <Confirm
          title={`Remove ${deleting.name}?`}
          message={
            <>
              This removes the server <b>and its repository/job records from My Borg only</b>.
              Nothing on the server itself — including backup data — is touched.
            </>
          }
          confirmLabel="Remove server" danger
          onConfirm={remove} onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

export function ServerFormModal({ existing, onClose }: { existing?: ServerInfo; onClose: () => void }) {
  const [name, setName] = useState(existing?.name ?? "");
  const [host, setHost] = useState(existing?.host ?? "");
  const [port, setPort] = useState(existing?.port ?? 22);
  const [username, setUsername] = useState(existing?.username ?? "root");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<ServerInfo | null>(null);
  const { data: keyInfo } = useFetch<{ public_key: string; authorize_command: string }>(
    "/api/settings/ssh-key"
  );

  async function save() {
    setError(null);
    setBusy(true);
    try {
      if (existing) {
        await api.put(`/api/servers/${existing.id}`, { name, host, port, username });
        onClose();
      } else {
        const server = await api.post<ServerInfo>("/api/servers", { name, host, port, username });
        setCreated(server);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (created && keyInfo) {
    return (
      <Modal title="Authorize My Borg's SSH key" onClose={onClose} wide>
        <div className="space-y-4 text-sm text-ink-300">
          <p>
            <b className="text-white">{created.name}</b> was added. Now authorize My Borg's key on the
            server so it can connect. Run this as <b>{username}</b> on <b>{host}</b>:
          </p>
          <CopyBlock text={keyInfo.authorize_command} />
          <p className="text-xs text-ink-400">
            Prefer to do it manually? Append this public key to <code>~/.ssh/authorized_keys</code>:
          </p>
          <CopyBlock text={keyInfo.public_key} />
          <p>
            Then click <b>Test & detect</b> on the server list. My Borg will pin the host key,
            detect the OS, and check for an existing Borg installation.
          </p>
          <div className="flex justify-end">
            <button className="btn btn-primary" onClick={onClose}>Done</button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={existing ? `Edit ${existing.name}` : "Add server"} onClose={onClose}>
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      <div className="space-y-4">
        <div>
          <label className="label">
            Display name
            <InfoTip text="A friendly name shown in My Borg, e.g. 'web1' or 'NAS'. It doesn't need to match the hostname." />
          </label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <label className="label">Host / IP</label>
            <input className="input" value={host} placeholder="192.168.1.50"
              onChange={(e) => setHost(e.target.value)} />
          </div>
          <div>
            <label className="label">SSH port</label>
            <input className="input" type="number" value={port}
              onChange={(e) => setPort(parseInt(e.target.value) || 22)} />
          </div>
        </div>
        <div>
          <label className="label">
            SSH user
            <InfoTip text="The user My Borg connects as. It needs read access to everything you want to back up — root is simplest; a dedicated 'backup' user is more locked-down." />
          </label>
          <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} />
        </div>
        {existing && (
          <p className="text-xs text-ink-400">
            Changing host or port clears the pinned host key — you'll re-trust it on the next
            connection test.
          </p>
        )}
        <div className="flex justify-end gap-3">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !name || !host} onClick={save}>
            {busy ? "Saving…" : existing ? "Save changes" : "Add server"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function SetupWizard({ server, onClose }: { server: ServerInfo & Partial<TestResult>; onClose: () => void }) {
  const [step, setStep] = useState<"intro" | "installing" | "done" | "failed">("intro");
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState<string | null>(null);

  async function install() {
    setStep("installing");
    setError(null);
    try {
      const result = await api.post<{ borg_version: string }>(`/api/servers/${server.id}/install-borg`);
      setVersion(result.borg_version);
      setStep("done");
    } catch (err) {
      setError((err as Error).message);
      setStep("failed");
    }
  }

  return (
    <Modal title={`Set up Borg on ${server.name}`} onClose={onClose} wide>
      {step === "intro" && (
        <div className="space-y-4 text-sm text-ink-300">
          <p>
            <b className="text-white">{server.name}</b> doesn't have BorgBackup installed yet.
            My Borg can install it for you using the server's package manager
            {server.package_manager && server.package_manager !== "unknown" && (
              <> (<b className="text-white">{server.package_manager}</b> detected)</>
            )}.
          </p>
          {server.install_command ? (
            <>
              <p className="text-xs text-ink-400">Exactly what will run — nothing happens behind your back:</p>
              <CopyBlock text={server.install_command} />
              <div className="flex justify-end gap-3">
                <button className="btn btn-ghost" onClick={onClose}>Not now</button>
                <button className="btn btn-primary" onClick={install}>Install Borg</button>
              </div>
            </>
          ) : (
            <>
              <p>
                No supported package manager was detected. Install Borg manually, then click{" "}
                <b>Test & detect</b> again:{" "}
                <a className="text-accent-500 hover:underline"
                  href="https://borgbackup.readthedocs.io/en/stable/installation.html">
                  installation guide →
                </a>
              </p>
              <div className="flex justify-end">
                <button className="btn btn-ghost" onClick={onClose}>Close</button>
              </div>
            </>
          )}
        </div>
      )}
      {step === "installing" && (
        <div className="flex flex-col items-center gap-3 py-8 text-sm text-ink-300">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-ink-700 border-t-accent-500" />
          Installing Borg on {server.name}… this can take a minute.
        </div>
      )}
      {step === "done" && (
        <div className="space-y-4 text-center text-sm text-ink-300">
          <div className="text-4xl">🎉</div>
          <p>
            <b className="text-white">Borg {version}</b> is installed and ready on{" "}
            <b className="text-white">{server.name}</b>.
          </p>
          <p>Next: create a repository on this server, then your first backup job.</p>
          <button className="btn btn-primary" onClick={onClose}>Finish</button>
        </div>
      )}
      {step === "failed" && (
        <div className="space-y-4 text-sm">
          <ErrorBanner message={error ?? "Install failed"} />
          <div className="flex justify-end gap-3">
            <button className="btn btn-ghost" onClick={onClose}>Close</button>
            <button className="btn btn-primary" onClick={install}>Retry</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function CopyBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg border border-ink-700 bg-ink-950 p-3 pr-20 font-mono text-xs text-ink-200">
        {text}
      </pre>
      <button
        className="absolute right-2 top-2 rounded-md border border-ink-700 bg-ink-850 px-2 py-1 text-[11px] font-semibold text-ink-300 hover:text-white"
        onClick={() => {
          navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied ✓" : "Copy"}
      </button>
    </div>
  );
}
