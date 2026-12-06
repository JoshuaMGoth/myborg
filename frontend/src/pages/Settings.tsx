import { FormEvent, useEffect, useState } from "react";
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
