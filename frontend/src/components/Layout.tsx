import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { api } from "../api";

const NAV = [
  { to: "/", label: "Dashboard", icon: "◈" },
  { to: "/servers", label: "Servers", icon: "🖥" },
  { to: "/repos", label: "Repositories", icon: "🗄" },
  { to: "/jobs", label: "Backups", icon: "📦" },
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
              Related:{" "}
              <a href="https://joshuagoth.com" className="hover:text-accent-500" title="Infrastructure dashboard">RIOT</a>{" · "}
              <a href="https://joshuagoth.com" className="hover:text-accent-500">Centienc</a>
            </div>
            <div>
              <a href="https://github.com/JoshuaMGoth/myborg" className="hover:text-accent-500">GitHub</a>{" · "}
              <a href="https://myborg.joshuagoth.com" className="hover:text-accent-500">Website</a>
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
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden>
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#22d3ee" />
          <stop offset="100%" stopColor="#0891b2" />
        </linearGradient>
      </defs>
      <circle cx="60" cy="60" r="52" fill="none" stroke="#1a2332" strokeWidth="10" />
      <circle cx="60" cy="60" r="52" fill="none" stroke="url(#lg)" strokeWidth="10"
        strokeLinecap="round" strokeDasharray="245 82" transform="rotate(-90 60 60)" />
      <g fill="#0f141d" stroke="url(#lg)" strokeWidth="4" strokeLinejoin="round">
        <rect x="38" y="36" width="44" height="16" rx="3" />
        <rect x="38" y="56" width="44" height="16" rx="3" />
        <rect x="38" y="76" width="44" height="16" rx="3" />
      </g>
      <circle cx="60" cy="63" r="3.2" fill="#22d3ee" />
      <rect x="58.6" y="63" width="2.8" height="5.5" rx="1.2" fill="#22d3ee" />
    </svg>
  );
}
