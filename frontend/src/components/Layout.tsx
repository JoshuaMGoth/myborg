import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { api } from "../api";

const NAV = [
  { to: "/", label: "Dashboard", icon: "◈" },
  { to: "/browse", label: "Files", icon: "📁" },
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
    <div className="flex min-h-full flex-col md:flex-row">
      <aside className="flex shrink-0 flex-col border-b border-ink-800 bg-ink-900 md:w-56 md:border-b-0 md:border-r">
        <div className="flex items-center gap-2.5 px-4 pt-3 md:px-5 md:py-5">
          <Logo size={30} />
          <span className="text-lg font-extrabold tracking-tight text-white">My Borg</span>
          <button onClick={logout} className="ml-auto text-xs text-ink-400 hover:text-rose-400 md:hidden">Sign out</button>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 py-2 md:block md:flex-1 md:space-y-1 md:py-0" aria-label="Main navigation">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) =>
                `flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition md:gap-3 ${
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
        <div className="hidden border-t border-ink-800 p-4 md:block">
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
        <div className="mx-auto max-w-6xl p-4 md:p-6 lg:p-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

export function Logo({ size = 32 }: { size?: number }) {
  return <img src={`${import.meta.env.BASE_URL}logo.png`} width={size} height={size} alt="My Borg logo" />;
}
