import { FormEvent, useEffect, useRef, useState } from "react";
import { api, formatTime } from "../api";
import { ErrorBanner } from "../components/Badges";
import { InfoTip } from "../components/InfoTip";
import { useFetch } from "../hooks";
import { CopyBlock } from "./Servers";
import type { AuditEntry, SmtpSettings } from "../types";

export function SettingsPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-extrabold text-white">Settings</h1>
        <p className="text-sm text-ink-400">Notifications, access, and history.</p>
      </header>
      <SmtpSection />
      <ApiTokensSection />
      <UpdateSection />
      <HelpSection />
      <SshKeySection />
      <PasswordSection />
      <AuditSection />
    </div>
  );
}

function SmtpSection() {
  const { data: saved } = useFetch<SmtpSettings | null>("/api/settings/smtp");
  const [form, setForm] = useState<SmtpSettings & { password?: string }>({
    host: "", port: 587, username: "", from_addr: "", to_addrs: "",
    use_tls: true, notify_on_success: false, notify_on_failure: true,
  });
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (saved) setForm((f) => ({ ...f, ...saved })); }, [saved]);

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm({ ...form, [key]: value });
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setStatus(null);
    try {
      await api.put("/api/settings/smtp", { ...form, password: form.password ?? null });
      setStatus("Settings saved.");
    } catch (err) {
      setError((err as Error).message);
    } finally { setBusy(false); }
  }

  async function test() {
    setBusy(true); setError(null); setStatus(null);
    try {
      await api.post("/api/settings/smtp/test");
      setStatus("Test email sent — check your inbox.");
    } catch (err) {
      setError((err as Error).message);
    } finally { setBusy(false); }
  }

  return (
    <section className="card p-6">
      <h2 className="mb-1 flex items-center text-sm font-bold uppercase tracking-wide text-ink-300">
        Email notifications
        <InfoTip text="My Borg emails you when runs finish. Failures only by default — or successes too if you like confirmation. Works with any SMTP provider (Gmail app passwords, Mailgun, your own server…)." />
      </h2>
      <p className="mb-4 text-xs text-ink-400">Know the moment a backup fails.</p>
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {status && (
        <div className="animate-fade-up mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-300">
          {status}
        </div>
      )}
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label">SMTP host</label>
          <input className="input" value={form.host} placeholder="smtp.example.com"
            onChange={(e) => set("host", e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Port</label>
            <input className="input" type="number" value={form.port}
              onChange={(e) => set("port", parseInt(e.target.value) || 587)} />
          </div>
          <label className="mt-6 flex items-center gap-2 text-sm text-ink-300">
            <input type="checkbox" checked={form.use_tls} onChange={(e) => set("use_tls", e.target.checked)} />
            TLS
            <InfoTip text="Port 587 uses STARTTLS; port 465 uses implicit SSL (detected automatically). Leave enabled unless your server is plaintext-only (rare and discouraged)." />
          </label>
        </div>
        <div>
          <label className="label">Username</label>
          <input className="input" value={form.username} autoComplete="off"
            onChange={(e) => set("username", e.target.value)} />
        </div>
        <div>
          <label className="label">Password {saved?.has_password && "(saved — leave blank to keep)"}</label>
          <input className="input" type="password" value={form.password ?? ""} autoComplete="new-password"
            onChange={(e) => set("password", e.target.value)} />
        </div>
        <div>
          <label className="label">From address</label>
          <input className="input" value={form.from_addr} placeholder="myborg@example.com"
            onChange={(e) => set("from_addr", e.target.value)} />
        </div>
        <div>
          <label className="label">To address(es), comma-separated</label>
          <input className="input" value={form.to_addrs} placeholder="you@example.com"
            onChange={(e) => set("to_addrs", e.target.value)} />
        </div>
        <div className="flex gap-6 sm:col-span-2">
          <label className="flex items-center gap-2 text-sm text-ink-300">
            <input type="checkbox" checked={form.notify_on_failure}
              onChange={(e) => set("notify_on_failure", e.target.checked)} />
            Notify on failure
          </label>
          <label className="flex items-center gap-2 text-sm text-ink-300">
            <input type="checkbox" checked={form.notify_on_success}
              onChange={(e) => set("notify_on_success", e.target.checked)} />
            Notify on success
          </label>
        </div>
        <div className="flex gap-3 sm:col-span-2">
          <button type="submit" className="btn btn-primary" disabled={busy || !form.host}>Save</button>
          <button type="button" className="btn btn-ghost" disabled={busy || !saved} onClick={test}>
            Send test email
          </button>
        </div>
      </form>
    </section>
  );
}

interface ApiToken {
  id: number;
  name: string;
  created_at: string | null;
  last_used_at: string | null;
  revoked: boolean;
}

function ApiTokensSection() {
  const { data: tokens, refresh } = useFetch<ApiToken[]>("/api/tokens");
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true); setError(null);
    try {
      const res = await api.post<{ token: string }>("/api/tokens", { name: name || "integration" });
      setFresh(res.token);
      setName("");
      refresh();
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function revoke(id: number) {
    try { await api.del(`/api/tokens/${id}`); refresh(); }
    catch (err) { setError((err as Error).message); }
  }

  const active = (tokens ?? []).filter((t) => !t.revoked);
  return (
    <section className="card p-6">
      <h2 className="mb-1 flex items-center text-sm font-bold uppercase tracking-wide text-ink-300">
        API tokens
        <InfoTip text="Bearer tokens let external tools — like RIOT — manage My Borg through the REST API. Send as 'Authorization: Bearer mb_…' or the X-API-Token header. The token is shown once at creation; only its hash is stored." />
      </h2>
      <p className="mb-4 text-xs text-ink-400">
        For RIOT: create a token here, then paste it under RIOT → Add-ons → My Borg.
      </p>
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {fresh && (
        <div className="animate-fade-up mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-amber-300">Copy this token now — it won't be shown again</p>
          <CopyBlock text={fresh} />
          <button className="btn btn-ghost mt-2 !px-3 !py-1 text-xs" onClick={() => setFresh(null)}>Done</button>
        </div>
      )}
      <div className="flex items-end gap-3">
        <div className="min-w-48 flex-1">
          <label className="label">Token name</label>
          <input className="input" value={name} placeholder="e.g. RIOT"
            onChange={(e) => setName(e.target.value)} />
        </div>
        <button className="btn btn-primary" disabled={busy} onClick={create}>
          {busy ? "Creating…" : "Create token"}
        </button>
      </div>
      {active.length > 0 && (
        <table className="mt-4 w-full text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-ink-400">
              <th className="pb-2 pr-4">Name</th>
              <th className="pb-2 pr-4">Created</th>
              <th className="pb-2 pr-4">Last used</th>
              <th className="pb-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-800">
            {active.map((t) => (
              <tr key={t.id}>
                <td className="py-1.5 pr-4">{t.name}</td>
                <td className="py-1.5 pr-4 text-xs text-ink-400">{t.created_at ? formatTime(t.created_at) : "—"}</td>
                <td className="py-1.5 pr-4 text-xs text-ink-400">{t.last_used_at ? formatTime(t.last_used_at) : "never"}</td>
                <td className="py-1.5 text-right">
                  <button className="btn btn-ghost !px-3 !py-1 text-xs text-red-400" onClick={() => revoke(t.id)}>Revoke</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function SshKeySection() {
  const { data } = useFetch<{ public_key: string; authorize_command: string }>("/api/settings/ssh-key");
  if (!data) return null;
  return (
    <section className="card p-6">
      <h2 className="mb-1 flex items-center text-sm font-bold uppercase tracking-wide text-ink-300">
        My Borg's SSH key
        <InfoTip text="This dedicated ed25519 public key is what My Borg uses to reach your servers. Authorize it on any server you want to manage. The private key never leaves the My Borg host." />
      </h2>
      <p className="mb-4 text-xs text-ink-400">Authorize this key on each server you add.</p>
      <CopyBlock text={data.public_key} />
      <p className="mb-2 mt-4 text-xs text-ink-400">One-liner to authorize it (run on the server):</p>
      <CopyBlock text={data.authorize_command} />
    </section>
  );
}

function PasswordSection() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null); setStatus(null);
    try {
      await api.post("/api/auth/change-password", { current_password: current, new_password: next });
      setStatus("Password changed.");
      setCurrent(""); setNext("");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <section className="card p-6">
      <h2 className="mb-4 text-sm font-bold uppercase tracking-wide text-ink-300">Change password</h2>
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {status && <div className="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-300">{status}</div>}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-4">
        <div className="min-w-48 flex-1">
          <label className="label">Current password</label>
          <input className="input" type="password" value={current} autoComplete="current-password"
            onChange={(e) => setCurrent(e.target.value)} />
        </div>
        <div className="min-w-48 flex-1">
          <label className="label">New password (8+ chars)</label>
          <input className="input" type="password" value={next} autoComplete="new-password"
            onChange={(e) => setNext(e.target.value)} />
        </div>
        <button className="btn btn-primary" disabled={!current || next.length < 8}>Change</button>
      </form>
    </section>
  );
}

function AuditSection() {
  const { data: entries, refresh } = useFetch<AuditEntry[]>("/api/settings/audit");
  return (
    <section className="card p-6">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="flex items-center text-sm font-bold uppercase tracking-wide text-ink-300">
          Audit log
          <InfoTip text="Every consequential action — logins, restores, deletions, setting changes — is recorded here with who did it and when." />
        </h2>
        <button className="btn btn-ghost !px-3 !py-1 text-xs" onClick={refresh}>⟳ Refresh</button>
      </div>
      {!entries || entries.length === 0 ? (
        <p className="py-4 text-center text-sm text-ink-400">No entries yet.</p>
      ) : (
        <div className="max-h-96 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-ink-900">
              <tr className="text-left text-[11px] uppercase tracking-wide text-ink-400">
                <th className="pb-2 pr-4">When</th>
                <th className="pb-2 pr-4">User</th>
                <th className="pb-2 pr-4">Action</th>
                <th className="pb-2">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-800">
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td className="whitespace-nowrap py-1.5 pr-4 text-xs text-ink-400">{formatTime(entry.created_at)}</td>
                  <td className="py-1.5 pr-4 text-xs">{entry.user ?? "—"}</td>
                  <td className="py-1.5 pr-4 font-mono text-xs text-accent-500">{entry.action}</td>
                  <td className="max-w-[300px] truncate py-1.5 text-xs text-ink-300" title={entry.detail}>{entry.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

interface SystemInfo {
  version: string;
  install: { method: "button" | "docker" | "manual"; command: string | null };
  update: {
    current: string;
    latest: string | null;
    update_available: boolean;
    source: string | null;
    checked_at: string;
    release: { version: string; tarball: string; notes?: string; html_url?: string } | null;
  };
  branding: {
    name: string; vendor: string; homepage: string; github: string;
    website: string; license: string;
  };
}

interface UpdateStatus {
  state: "none" | "running" | "success" | "failed" | "rolled_back";
  message?: string;
  from?: string;
  to?: string;
  at?: number;
  running_version: string;
  log: string;
}

function UpdateSection() {
  const { data: info, refresh } = useFetch<SystemInfo>("/api/system/info");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [feedUrl, setFeedUrl] = useState<string>("");
  const [progress, setProgress] = useState<UpdateStatus | null>(null);
  const [restarting, setRestarting] = useState(false);
  const watching = useRef(false);
  const updating = progress?.state === "running";

  useEffect(() => {
    api.get<{ url: string | null }>("/api/system/update-feed")
      .then((f) => setFeedUrl(f.url ?? ""))
      .catch(() => {});
    api.get<UpdateStatus>("/api/system/update/status").then((s) => {
      // Old results are history, not news.
      if (s.state === "running" || Date.now() / 1000 - (s.at ?? 0) < 3600) setProgress(s);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!updating) return;
    watching.current = true;
    const timer = setInterval(() => {
      api.get<UpdateStatus>("/api/system/update/status").then((s) => {
        setRestarting(false);
        // Load the new version's own page once it is running.
        if (s.state === "success" && watching.current) window.location.reload();
        else setProgress(s);
      }).catch(() => setRestarting(true));
    }, 1500);
    return () => clearInterval(timer);
  }, [updating]);

  async function check() {
    setBusy(true); setError(null);
    try {
      const res = await api.post<SystemInfo["update"]>("/api/system/update/check");
      setStatus(!res.latest ? "No update source could be reached. Check this server's internet connection."
        : res.update_available ? `Update available: v${res.latest}` : `You're on the latest version (v${res.current}).`);
      refresh();
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function install() {
    setBusy(true); setError(null); setStatus(null);
    try {
      await api.post("/api/system/update");
      setProgress(await api.get<UpdateStatus>("/api/system/update/status"));
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function saveFeed() {
    setBusy(true); setError(null);
    try {
      await api.put("/api/system/update-feed", { url: feedUrl || null });
      setStatus("Update feed saved.");
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  const upd = info?.update;
  return (
    <section className="card p-6">
      <h2 className="mb-1 flex items-center text-sm font-bold uppercase tracking-wide text-ink-300">
        Software updates
        <InfoTip text="My Borg checks GitHub releases (and an optional private feed URL) for new versions. Installing one saves a copy of the database, swaps in the new code and restarts. If the new version doesn't start, the old one is put back." />
      </h2>
      <p className="mb-4 text-xs text-ink-400">
        Current version: <code className="text-accent-500">v{info?.version ?? "…"}</code>
        {upd?.latest && upd.latest !== info?.version && (
          <> · latest: <code className="text-emerald-400">v{upd.latest}</code> ({upd.source})</>
        )}
      </p>
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {status && <div className="animate-fade-up mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-300">{status}</div>}
      {progress && progress.state !== "none" && (
        <div role="status" className={`mb-4 rounded-lg border px-4 py-3 text-sm ${
          updating ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-200"
            : progress.state === "success" ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
            : "border-rose-500/30 bg-rose-500/10 text-rose-300"}`}>
          <div className={updating ? "animate-pulse-soft" : ""}>
            {updating && restarting ? "Restarting My Borg" : progress.message}{updating && "…"}
          </div>
          {!updating && progress.state !== "success" && progress.log && (
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer">Show details</summary>
              <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap font-mono">{progress.log}</pre>
            </details>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn btn-ghost" disabled={busy || updating} onClick={check}>Check for updates</button>
        {upd?.update_available && info?.install.method === "button" && (
          <button className="btn btn-primary" disabled={busy || updating} onClick={install}>
            {updating ? "Updating…" : `Update to v${upd.latest}`}
          </button>
        )}
        {upd?.update_available && upd.release?.html_url && (
          <a className="text-xs text-accent-500 hover:underline" href={upd.release.html_url} target="_blank" rel="noreferrer">
            What's new
          </a>
        )}
      </div>
      {upd?.update_available && info?.install.command && (
        <div className="mt-4 text-sm text-ink-300">
          <p className="mb-2">
            {info.install.method === "docker"
              ? "In Docker, update from the folder on the host where you installed My Borg:"
              : "This installation can't update itself. Run this on the server:"}
          </p>
          <CopyBlock text={info.install.command} />
        </div>
      )}
      <div className="mt-4 border-t border-ink-800 pt-4">
        <label className="label">Private update feed URL (optional)</label>
        <div className="flex gap-2">
          <input className="input flex-1" value={feedUrl} placeholder="https://pve3.example.com/myborg/latest.json"
            onChange={(e) => setFeedUrl(e.target.value)} />
          <button className="btn btn-ghost" disabled={busy} onClick={saveFeed}>Save</button>
        </div>
        <p className="mt-1 text-xs text-ink-500">A latest.json with {"{version, url, sha256?}"} hosted on your own server — used when it reports a newer version than GitHub.</p>
      </div>
    </section>
  );
}

function HelpSection() {
  return (
    <section className="card p-6">
      <h2 className="mb-1 text-sm font-bold uppercase tracking-wide text-ink-300">Help &amp; support</h2>
      <p className="mb-4 text-xs text-ink-400">
        My Borg is a <a className="text-accent-500 hover:underline" href="https://joshuagoth.com">Joshua Goth Software</a> application — MIT licensed.
      </p>
      <div className="flex flex-wrap gap-3">
        <a className="btn btn-ghost" href="https://github.com/JoshuaMGoth/myborg/issues/new" target="_blank" rel="noreferrer">
          Report a bug / request a feature
        </a>
        <a className="btn btn-ghost" href="mailto:me@joshuagoth.com?subject=My%20Borg%20support">
          Email support
        </a>
        <a className="btn btn-ghost" href="https://github.com/JoshuaMGoth/myborg" target="_blank" rel="noreferrer">
          Source code
        </a>
        <a className="btn btn-ghost" href="https://myborg.joshuagoth.com" target="_blank" rel="noreferrer">
          Website &amp; docs
        </a>
      </div>
      <p className="mt-4 text-xs text-ink-500">
        © Joshua Goth Software · <a className="text-accent-500 hover:underline" href="https://joshuagoth.com">joshuagoth.com</a>
      </p>
    </section>
  );
}

