/**
 * The public demo: the real interface with made-up computers and files.
 *
 * Replaces fetch and EventSource before the app starts, so nothing leaves the
 * visitor's browser. Changes last until the page is reloaded. Only included
 * when built with `npm run build:demo`.
 */
import type { ArchiveInfo, FileEntry, JobInfo, RepoInfo, RunInfo, ServerInfo } from "../types";

const DAY = 86_400_000;
const now = Date.now();
const pad = (n: number) => String(n).padStart(2, "0");
/** Local wall-clock time without a zone, as Borg reports it. */
const local = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const iso = (ms: number) => new Date(ms).toISOString();
/** `days` ago at a fixed hour. */
const at = (days: number, hour: number, minute = 0) => {
  const d = new Date(now - days * DAY);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
};
const GB = 1024 ** 3;
const MB = 1024 ** 2;

// -- made-up files -----------------------------------------------------------

/** `age`: days since that version was saved. `gone`: days since the file was deleted. */
type Item = { path: string; versions: { age: number; size: number }[]; gone?: number };

function files(repo: number): Item[] {
  const list: Item[] = [];
  const add = (path: string, size: number, ages: number[], gone?: number) =>
    list.push({ path, gone, versions: ages.map((age, i) => ({ age, size: Math.round(size * (1 - 0.06 * i)) })) });
  if (repo === 1) {
    const home = "home/alex";
    add(`${home}/Documents/Household budget.xlsx`, 48_200, [1, 6, 19, 41, 70]);
    add(`${home}/Documents/Wedding speech.docx`, 31_400, [23, 25, 28], 2);
    add(`${home}/Documents/Recipes/Grandma's apple pie.pdf`, 812_000, [300]);
    add(`${home}/Documents/Recipes/Sourdough notes.txt`, 3_900, [4, 12, 33]);
    add(`${home}/Documents/Taxes/2025 return.pdf`, 2_430_000, [250]);
    add(`${home}/Documents/Taxes/2025 receipts.zip`, 18_900_000, [251]);
    add(`${home}/Documents/Insurance/Home policy.pdf`, 1_120_000, [120]);
    add(`${home}/Desktop/To do.txt`, 900, [0, 1, 2, 3, 5, 8]);
    add(`${home}/Projects/bird-feeder-cam/main.py`, 7_400, [3, 9, 15]);
    add(`${home}/Projects/bird-feeder-cam/README.md`, 2_100, [15]);
    add(`${home}/Music/Demo tape.flac`, 96 * MB, [400]);
    for (let i = 1; i <= 2640; i++) {
      add(`${home}/Pictures/Lake trip/IMG_${String(i).padStart(4, "0")}.jpg`, 2_400_000 + ((i * 7919) % 2_900_000), [140]);
    }
    for (let i = 1; i <= 180; i++) {
      add(`${home}/Pictures/Garden/DSC_${1000 + i}.jpg`, 3_100_000 + ((i * 104_729) % 1_900_000), [60 + (i % 40)]);
    }
  } else if (repo === 2) {
    add("srv/website/index.html", 14_200, [2, 11, 30]);
    add("srv/website/css/site.css", 22_800, [11, 45]);
    add("srv/website/images/hero.webp", 240_000, [45]);
    add("srv/databases/shop.sql.gz", 61 * MB, [0, 1, 2, 3, 4, 5, 6, 7]);
    add("etc/nginx/nginx.conf", 1_500, [90]);
    add("etc/nginx/sites-enabled/shop.conf", 2_300, [17, 90]);
  } else {
    for (const year of [2023, 2024, 2025]) {
      for (let i = 1; i <= 320; i++) add(`tank/photos/${year}/P${year}${String(i).padStart(4, "0")}.raw`, 24 * MB + ((i * 7907) % (9 * MB)), [200]);
    }
    add("tank/videos/First steps.mp4", 1.9 * GB, [500]);
  }
  return list;
}

const fileCache = new Map<number, Item[]>();
const filesOf = (repo: number) => fileCache.get(repo) ?? (fileCache.set(repo, files(repo)), fileCache.get(repo)!);

const savedAt = (item: Item, age: number) => at(age, 10 + (item.path.length % 9), item.path.length % 60);

/** The newest version that existed when the backup was taken. */
function versionAt(item: Item, backupTime: number) {
  if (item.gone !== undefined && at(item.gone, 12) <= backupTime) return undefined;
  return item.versions.find((v) => savedAt(item, v.age) <= backupTime);
}

/** Every entry of one backup, folders included. */
const treeCache = new Map<string, Map<string, FileEntry>>();
function tree(repo: number, archive: ArchiveInfo): Map<string, FileEntry> {
  const key = `${repo}/${archive.name}`;
  const known = treeCache.get(key);
  if (known) return known;
  const taken = new Date(archive.time).getTime();
  const entries = new Map<string, FileEntry>();
  for (const item of filesOf(repo)) {
    const version = versionAt(item, taken);
    if (!version) continue;
    const mtime = local(savedAt(item, version.age));
    const parts = item.path.split("/");
    entries.set(item.path, { path: item.path, name: parts[parts.length - 1], type: "-", size: version.size, files: 1, mtime, link: null });
    for (let i = 1; i < parts.length; i++) {
      const path = parts.slice(0, i).join("/");
      const folder = entries.get(path) ?? { path, name: parts[i - 1], type: "d", size: 0, files: 0, mtime, link: null };
      folder.size! += version.size;
      folder.files += 1;
      if (mtime > folder.mtime!) folder.mtime = mtime;
      entries.set(path, folder);
    }
  }
  treeCache.set(key, entries);
  return entries;
}

// -- made-up state -----------------------------------------------------------

const servers: ServerInfo[] = [
  { id: 1, name: "Alex's laptop", host: "192.0.2.21", port: 22, username: "alex", os_info: "Fedora Linux 43", borg_version: "1.4.1" },
  { id: 2, name: "web-server", host: "192.0.2.40", port: 22, username: "backup", os_info: "Debian GNU/Linux 12", borg_version: "1.2.4" },
  { id: 3, name: "photo-nas", host: "192.0.2.50", port: 22, username: "root", os_info: "Debian GNU/Linux 12", borg_version: "1.2.4" },
].map((s) => ({
  ...s, status: "online", setup_complete: true, repo_count: 1, last_seen_at: iso(now - 40_000),
  host_key_fingerprint: "SHA256:demo-only-not-a-real-fingerprint",
}));

const repos: RepoInfo[] = [
  { id: 1, server_id: 1, name: "Laptop", path: "/mnt/backup/laptop", total: 2_300 * GB, unique: 11.2 * GB },
  { id: 2, server_id: 2, name: "Web server", path: "/backups/web", total: 96 * GB, unique: 1.6 * GB },
  { id: 3, server_id: 3, name: "Family photos", path: "/tank/borg/photos", total: 610 * GB, unique: 28.4 * GB },
].map(({ total, unique, ...r }) => ({
  ...r, server_name: servers[r.server_id - 1].name, encryption: "repokey-blake2", compression: "zstd,3", has_passphrase: true,
  stats: { total_size: total, total_csize: total * 0.82, unique_csize: unique, encryption_mode: "repokey BLAKE2b" },
  job_count: 1, created_at: iso(now - 200 * DAY),
}));

const names = ["laptop-home", "web-nightly", "photos-weekly"];
const archives: Record<number, ArchiveInfo[]> = { 1: [], 2: [], 3: [] };
const keep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 20, 27, 34, 41, 62, 93, 124];
for (const age of [...keep].reverse()) {
  for (const repo of [1, 2, 3]) {
    if (repo === 3 && age % 7 !== 6 && age < 14) continue;
    const time = local(at(age + 1, [19, 2, 4][repo - 1], 30));
    archives[repo].push({ id: `${repo}${age}`, name: `${names[repo - 1]}-${time.slice(0, 10)}`, time, index: "ready" });
  }
}

let nextRun = 412;
const runs: RunInfo[] = [];
for (const [i, archive] of archives[1].slice(-9).entries()) {
  for (const repo of [2, 1]) {
    const other = archives[repo][archives[repo].length - 9 + i] ?? archive;
    const start = new Date(other.time).getTime();
    runs.unshift({
      id: nextRun++, job_id: repo, repository_id: repo, kind: "backup", status: repo === 2 && i === 4 ? "warning" : "success",
      trigger: "schedule", started_at: iso(start), finished_at: iso(start + 95_000), archive_name: other.name, progress: { percent: 100 },
      stats: { original_size: repo === 1 ? 14.1 * GB : 4.6 * GB, compressed_size: repo === 1 ? 12.9 * GB : 1.3 * GB, deduplicated_size: 18 * MB + i * 3 * MB, nfiles: repo === 1 ? 2_834 : 6, duration: 95 },
      log: repo === 2 && i === 4 ? "[WARNING] /srv/website/tmp/session: file changed while it was being read" : "",
    });
  }
}

const jobs: JobInfo[] = repos.map((r) => ({
  id: r.id, repository_id: r.id, repository_name: r.name, server_name: r.server_name, name: names[r.id - 1],
  source_paths: [["/home/alex"], ["/srv", "/etc"], ["/tank/photos", "/tank/videos"]][r.id - 1],
  excludes: r.id === 1 ? ["*/.cache", "*.tmp"] : [], schedule_cron: ["30 19 * * *", "30 2 * * *", "30 4 * * 0"][r.id - 1],
  retention: { keep_daily: 14, keep_weekly: 4, keep_monthly: 6 }, prune_after_backup: true, enabled: true, last_run: null,
}));
const tokens = [{ id: 1, name: "Phone", created_at: iso(now - 9 * DAY), last_used_at: iso(now - 3_600_000), revoked: false }];
const audit = [
  { id: 3, user: "demo", action: "files_downloaded", detail: "Laptop::laptop-home (Sourdough notes.txt)", created_at: iso(now - 5 * 3_600_000) },
  { id: 2, user: "demo", action: "restore_started", detail: "Laptop -> /home/alex/Desktop/My Borg restore", created_at: iso(now - 2 * DAY) },
  { id: 1, user: "demo", action: "login", detail: "", created_at: iso(now - 9 * DAY) },
];
let smtp = { host: "smtp.example.com", port: 587, username: "alerts", from_addr: "backups@example.com", to_addrs: "alex@example.com", use_tls: true, notify_on_success: false, notify_on_failure: true, has_password: true };

// -- simulated runs ----------------------------------------------------------

const listeners = new Set<DemoEvents>();
class DemoEvents {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() { listeners.add(this); setTimeout(() => this.onopen?.(), 0); }
  close() { listeners.delete(this); }
}

function publish(run: RunInfo) {
  const data = JSON.stringify({ type: "run_update", run_id: run.id, ...run });
  for (const l of listeners) l.onmessage?.({ data });
}

function startRun(repo: number, kind: string, extra: Partial<RunInfo>, seconds: number, totals: { bytes: number; files: number }, done?: () => void) {
  const run: RunInfo = {
    id: nextRun++, job_id: kind === "backup" ? repo : null, repository_id: repo, kind, status: "running", trigger: "manual",
    started_at: iso(Date.now()), finished_at: null, archive_name: null, progress: { percent: 0 }, stats: null, log: "", ...extra,
  };
  runs.unshift(run);
  const began = Date.now();
  const sample = filesOf(repo);
  const timer = setInterval(() => {
    if (run.status !== "running") { clearInterval(timer); return; }
    const part = Math.min(1, (Date.now() - began) / 1000 / seconds);
    run.progress = {
      percent: part * 100, estimated: kind === "backup", original_size: totals.bytes * part, compressed_size: totals.bytes * part * 0.8,
      deduplicated_size: 21 * MB * part, nfiles: Math.round(totals.files * part), current_path: sample[Math.floor(part * (sample.length - 1))].path,
    };
    if (part >= 1) {
      run.status = "success";
      run.finished_at = iso(Date.now());
      if (kind === "backup") run.stats = { original_size: totals.bytes, compressed_size: totals.bytes * 0.8, deduplicated_size: 21 * MB, nfiles: totals.files, duration: seconds };
      done?.();
      clearInterval(timer);
    }
    publish(run);
  }, 250);
  publish(run);
  return run;
}

// -- the pretend server ------------------------------------------------------

class DemoError extends Error { constructor(public status: number, message: string) { super(message); } }
const OFF = "This is a demo, so that is switched off here. Everything else is yours to try.";
const live = "0.4.0";

function route(method: string, url: URL, body: any): unknown {
  const path = url.pathname.replace(/^.*?\/api\//, "/");
  const query = url.searchParams;
  const is = (pattern: RegExp, verb = "GET") => (method === verb ? path.match(pattern) : null);
  const find = <T extends { id: number }>(list: T[], id: string) => {
    const item = list.find((x) => x.id === Number(id));
    if (!item) throw new DemoError(404, "Not found");
    return item;
  };
  const archiveOf = (repo: string, name: string) => {
    const archive = archives[Number(repo)]?.find((a) => a.name === decodeURIComponent(name));
    if (!archive) throw new DemoError(404, "Backup not found.");
    return archive;
  };
  let m: RegExpMatchArray | null;

  if (is(/^\/auth\/status$/)) return { needs_setup: false };
  if (is(/^\/auth\/logout$/, "POST")) return { ok: true };
  if (is(/^\/auth\/me$/)) return { username: "demo" };
  if (is(/^\/dashboard\/summary$/)) {
    const active = runs.filter((r) => r.status === "running");
    return {
      servers: { total: 3, online: 3, offline: 0, needs_setup: 0 }, repositories: repos.length, jobs: jobs.length,
      runs_30d: { success: 71, warning: 2 }, active_runs: active, recent_runs: runs.slice(0, 10),
    };
  }
  if (is(/^\/servers$/)) return servers;
  if ((m = is(/^\/servers\/(\d+)$/))) return find(servers, m[1]);
  if ((m = is(/^\/servers\/(\d+)\/test$/, "POST"))) return { ...find(servers, m[1]), borg_installed: true, package_manager: "apt", install_command: null };
  if ((m = is(/^\/servers\/(\d+)\/browse$/))) {
    const at = query.get("path") ?? "/";
    const folders: Record<string, string[]> = { "/": ["/home", "/mnt", "/srv", "/tmp"], "/home": ["/home/alex"], "/home/alex": ["/home/alex/Desktop", "/home/alex/Documents", "/home/alex/Pictures"] };
    return { path: at, directories: folders[at] ?? [] };
  }
  if (is(/^\/repos$/)) return repos;
  if (is(/^\/repos\/options$/)) return { encryption_modes: ["repokey-blake2", "repokey", "none"], compression_presets: ["zstd,3", "lz4"] };
  if ((m = is(/^\/repos\/(\d+)$/))) return find(repos, m[1]);
  if (is(/^\/repos\/\d+\/refresh$/, "POST")) return { ok: true };
  if ((m = is(/^\/repos\/(\d+)\/maintenance$/, "POST"))) {
    if (body.action === "break_lock") return { ok: true };
    return { run_id: startRun(Number(m[1]), body.action === "compact" ? "compact" : "check", {}, 6, { bytes: 0, files: 0 }).id };
  }
  if ((m = is(/^\/repos\/(\d+)\/prune-preview$/, "POST"))) {
    const all = [...archives[Number(m[1])]].reverse().map((a) => a.name);
    const count = Object.values(body.retention as Record<string, number>).reduce((a, b) => a + b, 0);
    return { keep: all.slice(0, count), prune: all.slice(count) };
  }
  if (is(/^\/jobs$/)) return jobs.map((j) => ({ ...j, last_run: runs.find((r) => r.job_id === j.id) ?? null }));
  if (is(/^\/jobs\/runs$/)) return runs.slice(0, 25);
  if ((m = is(/^\/jobs\/runs\/(\d+)$/))) return find(runs, m[1]);
  if ((m = is(/^\/jobs\/runs\/(\d+)\/cancel$/, "POST"))) {
    const run = find(runs, m[1]);
    run.status = "cancelled";
    publish(run);
    return { ok: true };
  }
  if ((m = is(/^\/jobs\/(\d+)\/run$/, "POST"))) {
    const repo = Number(m[1]);
    const time = local(Date.now());
    const name = `${names[repo - 1]}-${time.slice(0, 10)}_${time.slice(11).replace(/:/g, "-")}`;
    const totals = { bytes: 14.1 * GB, files: filesOf(repo).length };
    const run = startRun(repo, "backup", { archive_name: name }, 14, totals, () => archives[repo].push({ id: name, name, time, index: "ready" }));
    return { ok: true, run_id: run.id };
  }

  if ((m = is(/^\/archives\/(\d+)$/))) return { archives: archives[Number(m[1])] ?? [], offline: null, fetched_at: Date.now() / 1000 };
  if ((m = is(/^\/archives\/(\d+)\/versions$/))) {
    const wanted = query.get("path") ?? "";
    let previous = "";
    const repo = Number(m[1]);
    return {
      not_ready: [],
      versions: archives[repo].map((a) => {
        const entry = tree(repo, a).get(wanted) ?? null;
        const state = entry ? `${entry.size}/${entry.mtime}` : "";
        const changed = !!entry && state !== previous;
        previous = state;
        return { archive: a.name, time: a.time, changed, entry };
      }),
    };
  }
  if ((m = is(/^\/archives\/(\d+)\/restore-places$/))) {
    const home = ["/home/alex", "/root", "/root"][Number(m[1]) - 1];
    const places = m[1] === "1" ? ["Desktop", "Documents", "Downloads"].map((kind) => ({ kind, path: `${home}/${kind}` })) : [];
    return { os: "Linux", server: repos[Number(m[1]) - 1].server_name, places: [...places, { kind: "home", path: home }, { kind: "temp", path: "/tmp" }] };
  }
  if ((m = is(/^\/archives\/(\d+)\/([^/]+)\/files$/))) {
    const archive = archiveOf(m[1], m[2]);
    const folder = (query.get("path") ?? "").replace(/^\/+|\/+$/g, "");
    const all = tree(Number(m[1]), archive);
    if (folder && all.get(folder)?.type !== "d") throw new DemoError(404, "This folder does not exist in the chosen backup.");
    const q = (query.get("q") ?? "").toLowerCase();
    const sort = (query.get("sort") ?? "name") as "name" | "size" | "mtime";
    const turn = query.get("desc") === "true" ? -1 : 1;
    const entries = [...all.values()]
      .filter((e) => e.path === (folder ? `${folder}/${e.name}` : e.name) && e.name.toLowerCase().includes(q))
      .sort((a, b) => Number(b.type === "d") - Number(a.type === "d")
        || turn * (sort === "size" ? a.size! - b.size! : a[sort]!.localeCompare(b[sort]!)));
    const offset = Number(query.get("offset") ?? 0);
    return { path: folder, total: entries.length, entries: entries.slice(offset, offset + Number(query.get("limit") ?? 500)), index: { state: "ready" } };
  }
  if ((m = is(/^\/archives\/(\d+)\/([^/]+)\/search$/))) {
    const text = (query.get("q") ?? "").toLowerCase();
    const escaped = text.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    const pattern = new RegExp(/[*?]/.test(text) ? `^${escaped}$` : escaped);
    const found = [...tree(Number(m[1]), archiveOf(m[1], m[2])).values()].filter((e) => pattern.test(e.name.toLowerCase()));
    return { entries: found.slice(0, 500), more: found.length > 500, index: { state: "ready" } };
  }
  if ((m = is(/^\/archives\/(\d+)\/([^/]+)\/download$/, "POST"))) {
    const names = (body.paths as string[]).map((p) => p.split("/").pop());
    const text = `This is the My Borg demo, so there is no real file here.\n\nWith your own backups, this download would contain:\n${names.map((n) => `  ${n}`).join("\n")}\n\nhttps://myborg.joshuagoth.com\n`;
    return { url: URL.createObjectURL(new Blob([text], { type: "text/plain" })), filename: "My Borg demo.txt" };
  }
  if ((m = is(/^\/archives\/(\d+)\/([^/]+)\/restore$/, "POST"))) {
    const archive = archiveOf(m[1], m[2]);
    const dest = `${body.dest_dir}/${body.new_folder}`;
    return { ok: true, run_id: startRun(Number(m[1]), "restore", { archive_name: archive.name, options: { ...body, final_dest: dest } }, 3, { bytes: 0, files: 1 }).id };
  }

  if (is(/^\/discover\/servers\/\d+\/scan$/)) {
    const server = servers[Number(path.split("/")[3]) - 1];
    return { server_id: server.id, server_name: server.name, jobs: [], repos: [{ path: repos[server.id - 1].path, archive_count: String(archives[server.id].length), registered: true, name: repos[server.id - 1].name }] };
  }
  if (is(/^\/settings\/smtp$/)) return smtp;
  if (is(/^\/settings\/smtp$/, "PUT")) return (smtp = { ...smtp, ...body, password: undefined });
  if (is(/^\/settings\/ssh-key$/)) return { public_key: "ssh-ed25519 AAAA…demo-only myborg", authorize_command: "echo 'ssh-ed25519 AAAA…demo-only myborg' >> ~/.ssh/authorized_keys" };
  if (is(/^\/settings\/audit$/)) return audit;
  if (is(/^\/tokens$/)) return tokens;
  if (is(/^\/system\/info$/)) return { version: live, install: { method: "button", command: null }, update: route("POST", new URL("/api/system/update/check", location.origin), null), branding: {} };
  if (is(/^\/system\/update\/check$/, "POST")) return { current: live, latest: live, update_available: false, source: "github", checked_at: iso(Date.now()), release: null };
  if (is(/^\/system\/update\/status$/)) return { state: "none", running_version: live, log: "" };
  if (is(/^\/system\/update-feed$/)) return { url: null };
  throw new DemoError(403, OFF);
}

export function installDemo() {
  window.EventSource = DemoEvents as unknown as typeof EventSource;
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (!url.pathname.includes("/api/")) return real(input, init);
    await new Promise((r) => setTimeout(r, 90));
    const answer = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
    try {
      return answer(200, route(init?.method ?? "GET", url, init?.body ? JSON.parse(String(init.body)) : null));
    } catch (error) {
      if (error instanceof DemoError) return answer(error.status, { detail: error.message });
      throw error;
    }
  };
}
