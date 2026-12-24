import { useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { api } from "./api";
import { Layout } from "./components/Layout";
import { BrowsePage } from "./pages/Browse";
import { DashboardPage, PageLoading } from "./pages/Dashboard";
import { DiscoverPage } from "./pages/Discover";
import { JobsPage } from "./pages/Jobs";
import { LoginPage } from "./pages/Login";
import { RepoDetailPage } from "./pages/RepoDetail";
import { ReposPage } from "./pages/Repos";
import { RunDetailPage } from "./pages/RunDetail";
import { ServerDetailPage } from "./pages/ServerDetail";
import { ServersPage } from "./pages/Servers";
import { SettingsPage } from "./pages/Settings";

type AuthState =
  | { phase: "loading" }
  | { phase: "setup" }
  | { phase: "anonymous" }
  | { phase: "authed"; username: string };

export default function App() {
  const [auth, setAuth] = useState<AuthState>({ phase: "loading" });

  useEffect(() => {
    (async () => {
      const status = await api.get<{ needs_setup: boolean }>("/api/auth/status");
      if (status.needs_setup) {
        setAuth({ phase: "setup" });
        return;
      }
      try {
        const me = await api.get<{ username: string }>("/api/auth/me");
        setAuth({ phase: "authed", username: me.username });
      } catch {
        setAuth({ phase: "anonymous" });
      }
    })().catch(() => setAuth({ phase: "anonymous" }));
  }, []);

  if (auth.phase === "loading") return <PageLoading />;

  if (auth.phase !== "authed") {
    return (
      <Routes>
        <Route path="*" element={
          <LoginPage
            needsSetup={auth.phase === "setup"}
            onAuthed={(username) => setAuth({ phase: "authed", username })}
          />
        } />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route element={<Layout username={auth.username} />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/servers" element={<ServersPage />} />
        <Route path="/servers/:serverId" element={<ServerDetailPage />} />
        <Route path="/repos" element={<ReposPage />} />
        <Route path="/repos/:repoId" element={<RepoDetailPage />} />
        <Route path="/browse" element={<BrowsePage />} />
        <Route path="/browse/:repoId" element={<BrowsePage />} />
        <Route path="/jobs" element={<JobsPage />} />
        <Route path="/discover" element={<DiscoverPage />} />
        <Route path="/jobs/runs/:runId" element={<RunDetailPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
