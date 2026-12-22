import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { api } from "../api";

const NAV = [
  { to: "/", label: "Dashboard", icon: "◈" },
  { to: "/servers", label: "Servers", icon: "🖥" },
  { to: "/repos", label: "Repositories", icon: "🗄" },
  { to: "/jobs", label: "Backups", icon: "📦" },
  { to: "/discover", label: "Discover", icon: "🔍" },
  { to: "/settings", label: "Settings", icon: "⚙" },
];

export function Layout({ username }: { username: string }) {
  const navigate = useNavigate();

  async function logout() {
    await api.post("/api/auth/logout");
    navigate("/login");
    window.location.reload();
  }

  return (
    <div className="flex min-h-full">
      <aside className="flex w-56 shrink-0 flex-col border-r border-ink-800 bg-ink-900">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <Logo size={30} />
          <span className="text-lg font-extrabold tracking-tight text-white">My Borg</span>
        </div>
        <nav className="flex-1 space-y-1 px-3" aria-label="Main navigation">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                  isActive
                    ? "bg-accent-600/15 text-accent-500"
                    : "text-ink-300 hover:bg-ink-800 hover:text-white"
                }`
              }
            >
              <span aria-hidden className="w-5 text-center">{item.icon}</span>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-ink-800 p-4">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-semibold text-ink-300">{username}</span>
            <button onClick={logout} className="text-ink-400 hover:text-rose-400">Sign out</button>
          </div>
          <footer className="space-y-1 text-[11px] text-ink-400">
            <div>
              <a href="https://github.com/JoshuaMGoth/myborg/issues" className="hover:text-accent-500">Report a bug / request</a>{" · "}
              <a href="mailto:me@joshuagoth.com" className="hover:text-accent-500">Email support</a>
            </div>
            <div>
              Related:{" "}
              <a href="https://joshuagoth.com" className="hover:text-accent-500" title="Infrastructure dashboard">RIOT</a>{" · "}
              <a href="https://joshuagoth.com" className="hover:text-accent-500">Centienc</a>
            </div>
            <div>
              <a href="https://github.com/JoshuaMGoth/myborg" className="hover:text-accent-500">GitHub</a>{" · "}
              <a href="https://myborg.joshuagoth.com" className="hover:text-accent-500">Website</a>
            </div>
            <div className="pt-1 text-ink-500">
              © Joshua Goth Software · <a href="https://joshuagoth.com" className="hover:text-accent-500">joshuagoth.com</a> · MIT
            </div>
          </footer>
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl p-6 lg:p-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

export function Logo({ size = 32 }: { size?: number }) {
  return <img src="/logo.png" width={size} height={size} alt="My Borg logo" />;
}
