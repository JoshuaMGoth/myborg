import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { Logo } from "../components/Layout";
import { ErrorBanner } from "../components/Badges";

export function LoginPage({ needsSetup, onAuthed }: { needsSetup: boolean; onAuthed: (u: string) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (needsSetup && password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      if (needsSetup) {
        await api.post("/api/auth/setup", { username, password, email: email || null });
      } else {
        await api.post("/api/auth/login", { username, password });
      }
      onAuthed(username);
      navigate("/");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3">
          <Logo size={64} />
          <h1 className="text-2xl font-extrabold text-white">My Borg</h1>
          <p className="text-center text-sm text-ink-400">
            {needsSetup
              ? "Welcome! Create your admin account to get started."
              : "Sign in to manage your backups."}
          </p>
        </div>
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
        <form onSubmit={submit} className="card space-y-4 p-6">
          <div>
            <label className="label" htmlFor="username">Username</label>
            <input id="username" className="input" value={username} autoFocus
              autoComplete="username" required minLength={needsSetup ? 3 : 1}
              onChange={(e) => setUsername(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="password">Password</label>
            <input id="password" className="input" type="password" value={password}
              autoComplete={needsSetup ? "new-password" : "current-password"}
              required minLength={needsSetup ? 8 : 1}
              onChange={(e) => setPassword(e.target.value)} />
            {needsSetup && <p className="mt-1 text-[11px] text-ink-400">At least 8 characters.</p>}
          </div>
          {needsSetup && (
            <>
              <div>
                <label className="label" htmlFor="confirm">Confirm password</label>
                <input id="confirm" className="input" type="password" value={confirm}
                  autoComplete="new-password" required
                  onChange={(e) => setConfirm(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="email">Email (optional)</label>
                <input id="email" className="input" type="email" value={email}
                  onChange={(e) => setEmail(e.target.value)} />
              </div>
            </>
          )}
          <button className="btn btn-primary w-full justify-center" disabled={busy}>
            {busy ? "Please wait…" : needsSetup ? "Create admin account" : "Sign in"}
          </button>
        </form>
        <p className="mt-6 text-center text-[11px] text-ink-400">
          <a href="https://myborg.joshuagoth.com" className="hover:text-accent-500">myborg.joshuagoth.com</a>
          {" · "}
          <a href="https://github.com/JoshuaMGoth/myborg" className="hover:text-accent-500">open source</a>
        </p>
      </div>
    </div>
  );
}
