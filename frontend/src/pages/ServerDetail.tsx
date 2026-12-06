import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, timeAgo } from "../api";
import { EmptyState, ErrorBanner, StatusBadge } from "../components/Badges";
import { DirectoryBrowser } from "../components/PathBrowser";
import { Confirm } from "../components/Modal";
import { useFetch } from "../hooks";
import { PageLoading } from "./Dashboard";
import { ServerFormModal, SetupWizard } from "./Servers";
import type { RepoInfo, ServerInfo, TestResult } from "../types";

export function ServerDetailPage() {
  const { serverId } = useParams();
  const navigate = useNavigate();
  const { data: server, refresh } = useFetch<ServerInfo>(`/api/servers/${serverId}`);
  const { data: allRepos } = useFetch<RepoInfo[]>("/api/repos");
  const [testing, setTesting] = useState(false);
  const [wizardFor, setWizardFor] = useState<(ServerInfo & Partial<TestResult>) | null>(null);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!server) return <PageLoading />;

  const repos = (allRepos ?? []).filter((r) => r.server_id === server.id);

  async function test() {
    setError(null);
    setTesting(true);
    try {
      const result = await api.post<TestResult>(`/api/servers/${server!.id}/test`);
      refresh();
      if (!result.borg_installed) setWizardFor({ ...server!, ...result });
    } catch (err) {
      setError((err as Error).message);
      refresh();
    } finally {
      setTesting(false);
    }
  }

  async function remove() {
    await api.del(`/api/servers/${server!.id}`);
    navigate("/servers");
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to="/servers" className="text-xs text-ink-400 hover:text-accent-500">← Servers</Link>
          <h1 className="flex items-center gap-3 text-2xl font-extrabold text-white">
            {server.name}
            <StatusBadge status={server.status} />
          </h1>
          <p className="font-mono text-xs text-ink-400">
            {server.username}@{server.host}:{server.port}
            {server.os_info && ` · ${server.os_info}`}
            {server.borg_version && ` · borg ${server.borg_version}`}
          </p>
          <p className="mt-1 text-[11px] text-ink-400">
            Last seen {timeAgo(server.last_seen_at)}
            {server.host_key_fingerprint && " · host key pinned"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-ghost" disabled={testing} onClick={test}>
            {testing ? "Testing…" : "Test & detect"}
          </button>
          {!server.setup_complete && server.status === "online" && (
            <button className="btn btn-primary" onClick={() => setWizardFor(server)}>Setup wizard</button>
          )}
          <button className="btn btn-ghost" onClick={() => setEditing(true)}>Edit</button>
          <button className="btn btn-danger" onClick={() => setDeleting(true)}>Remove</button>
        </div>
      </header>

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      <section className="card p-6">
        <h2 className="mb-1 text-sm font-bold uppercase tracking-wide text-ink-300">Folders on this server</h2>
        <p className="mb-3 text-xs text-ink-400">
          Browse the filesystem to pick backup source paths or restore destinations.
        </p>
        <DirectoryBrowser serverId={server.id} />
      </section>

      <section className="card p-6">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-ink-300">Repositories</h2>
        {repos.length === 0 ? (
          <EmptyState icon="🗄" title="No repositories on this server"
            hint="Create a repository for this server from the Repositories page." />
        ) : (
          <ul className="divide-y divide-ink-800">
            {repos.map((repo) => (
              <li key={repo.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <div className="min-w-0">
                  <Link to={`/repos/${repo.id}`} className="font-semibold text-white hover:text-accent-500">
                    {repo.name}
                  </Link>
                  <span className="ml-3 font-mono text-xs text-ink-400">{repo.path}</span>
                </div>
                <span className="text-xs text-ink-400">{repo.job_count} job(s)</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editing && (
        <ServerFormModal existing={server} onClose={() => { setEditing(false); refresh(); }} />
      )}
      {wizardFor && (
        <SetupWizard server={wizardFor} onClose={() => { setWizardFor(null); refresh(); }} />
      )}
      {deleting && (
        <Confirm
          title={`Remove ${server.name}?`}
          message={
            <>
              This removes the server <b>and its repository/job records from My Borg only</b>.
              Nothing on the server itself — including backup data — is touched.
            </>
          }
          confirmLabel="Remove server" danger
          onConfirm={remove} onClose={() => setDeleting(false)}
        />
      )}
    </div>
  );
}
