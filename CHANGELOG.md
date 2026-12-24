# Changelog

## 0.4.0 - 2026-12-23

### Upgrading

The update button in 0.3.0 and older doesn't work on most systems. Run this once
on the My Borg server; after that, the button works:

```bash
curl -fsSL https://raw.githubusercontent.com/JoshuaMGoth/myborg/main/install.sh | sudo bash
```

With Docker, run `git pull && docker compose -f docker/docker-compose.yml up -d --build`.

### New

- **Files page.** Pick a backup by date, open folders, sort, filter, and search a
  whole backup. The 2,000-item limit is gone.
- **Older versions.** Click a file to see how it changed across backups.
- **Download** a file, or a folder as a ZIP, to any computer or phone. Names that
  Windows can't use are adjusted when you download on Windows.
- **Restore to a new folder** on the backed-up computer's Desktop, Documents,
  Downloads or any other folder. My Borg creates it and never overwrites files.
- Browsing and restoring work while a backup is running. Backups that have been
  opened before can be browsed while the computer is off.
- The menu and Files page fit phone screens.

### Fixed

- **The update button.** It needed `rsync`, which was often missing, and restarting
  the service stopped the update itself. It now checks the download, saves the
  database, shows its progress, and goes back to the old version if the new one
  doesn't start.
- Running `install.sh` again updates any existing installation and keeps its port
  and data folder. Before, it didn't restart the service.
- A crash in Borg now shows its reason in the run's log, and a run can no longer
  stay "queued" after an unexpected error.

### Security

- Repository passphrases are no longer part of the command line on the backed-up
  server, where its other users could have seen them. If people you don't trust
  have accounts on such a server, change the passphrase with
  `borg key change-passphrase`.

### For integrations

- `GET /api/archives/{repo}/{archive}/contents` still works but is deprecated. Use
  `/files`, which has paging, sorting and folder sizes.
