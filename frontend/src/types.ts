/** Shared API types mirroring the backend serializers. */

export interface ServerInfo {
  id: number;
  name: string;
  host: string;
  port: number;
  username: string;
  status: "online" | "offline" | "unknown";
  borg_version: string | null;
  os_info: string | null;
  setup_complete: boolean;
  host_key_fingerprint: string | null;
  last_seen_at: string | null;
  repo_count: number;
}

export interface TestResult extends ServerInfo {
  borg_installed: boolean;
  package_manager: string | null;
  install_command: string | null;
}

export interface RepoInfo {
  id: number;
  server_id: number;
  server_name: string | null;
  name: string;
  path: string;
  encryption: string;
  compression: string;
  has_passphrase: boolean;
  stats: {
    total_size?: number;
    unique_csize?: number;
    total_csize?: number;
    last_modified?: string;
    encryption_mode?: string;
  } | null;
  job_count: number;
  created_at: string | null;
}

export interface RunProgress {
  original_size?: number;
  compressed_size?: number;
  deduplicated_size?: number;
  nfiles?: number;
  current_path?: string;
  percent?: number | null;
  estimated?: boolean;
}

export interface RunInfo {
  id: number;
  job_id: number | null;
  repository_id: number | null;
  kind: string;
  status: string;
  trigger?: string;
  started_at: string | null;
  finished_at: string | null;
  progress: RunProgress | null;
  options?: Record<string, unknown> | null;
  stats: Record<string, unknown> | null;
  archive_name: string | null;
  log?: string;
}

export interface JobInfo {
  id: number;
  repository_id: number;
  repository_name: string | null;
  server_name: string | null;
  name: string;
  source_paths: string[];
  excludes: string[];
  schedule_cron: string | null;
  retention: Record<string, number> | null;
  prune_after_backup: boolean;
  enabled: boolean;
  last_run: RunInfo | null;
}

export interface ArchiveInfo {
  name: string;
  time: string;
  id: string;
  index: IndexState["state"];
}

/** Whether a backup's file list has been read yet. */
export interface IndexState {
  state: "none" | "waiting" | "indexing" | "ready" | "failed";
  entries?: number;
  expected?: number | null;
  error?: string;
}

export interface FileEntry {
  path: string;
  name: string;
  /** "d" folder, "l" link, "-" file; anything else is a special file. */
  type: string;
  size: number | null;
  files: number;
  mtime: string | null;
  link: string | null;
}

export interface DashboardSummary {
  servers: { total: number; online: number; offline: number; needs_setup: number };
  repositories: number;
  jobs: number;
  runs_30d: Record<string, number>;
  active_runs: RunInfo[];
  recent_runs: RunInfo[];
}

export interface SmtpSettings {
  host: string;
  port: number;
  username: string;
  from_addr: string;
  to_addrs: string;
  use_tls: boolean;
  notify_on_success: boolean;
  notify_on_failure: boolean;
  has_password?: boolean;
}

export interface AuditEntry {
  id: number;
  user: string | null;
  action: string;
  detail: string;
  created_at: string | null;
}
