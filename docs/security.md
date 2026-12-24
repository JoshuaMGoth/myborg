# My Borg security model

My Borg is a backup *control plane*: it deliberately holds credentials powerful
enough to read every server it manages. This document is honest about what that
means.

## What My Borg stores, and how

| Secret | Storage | Protection |
|---|---|---|
| Admin password | database | bcrypt hash (per-password salt) |
| Session tokens | database | random 256-bit, HTTP-only SameSite cookies, expiring |
| Repository passphrases | database | Fernet (AES-128-CBC + HMAC) encrypted |
| SMTP password | database | Fernet encrypted |
| App SSH private key | `data/ssh/id_ed25519` | file mode 0600 |
| Fernet key | `data/secret.key` | file mode 0600, outside the DB |

The Fernet key living *beside* the database means a leaked database dump alone
does not expose passphrases. It does **not** protect against an attacker with
full filesystem access to the data directory — see "Threat model" below.

## SSH design

- My Borg generates a **dedicated ed25519 keypair** on first run. You authorize
  it explicitly on each server. Revoking access is one line in
  `authorized_keys` — no shared or personal keys involved.
- **Host keys are pinned trust-on-first-use (TOFU).** The first successful
  connection records the server's host key fingerprint; every subsequent
  connection must present the same key or the connection is refused with a
  clear error. Re-trusting after a legitimate reinstall is an explicit,
  audited action in the UI.
- Commands run over SSH are built with strict shell quoting. Passphrases are
  sent over SSH's standard input into the environment, never on command lines
  (visible in `ps`) and never written to logs. Before 0.4.0 the passphrase was
  part of the remote command line, so other users on that server could have
  seen it while Borg was running.

## What the file browser keeps

To open backups quickly, My Borg stores their file names, sizes and dates in
`data/index/`, unencrypted. File contents are never stored; downloads are
streamed. Download links work once, for the signed-in user, for five minutes.
Deleting the folder is safe, and removing a repository deletes its lists.

## Updates

Releases are downloaded from GitHub over HTTPS. Releases from a private feed are
also checked against the feed's `sha256`, when it has one.

## Hardening recommendations

1. **Don't expose port 8420 raw to the internet.** Use Cloudflare Access, a
   VPN, or at minimum a Cloudflare Tunnel with a strong admin password.
2. Consider a dedicated `backup` SSH user on managed servers instead of root,
   with read access to the data you back up (plus write access to repository
   and restore paths).
3. Protect the My Borg host (LXC/VM) like a password manager: minimal other
   services, regular updates, restricted shell access.
4. Back up the data directory — and protect those backups equally.
5. Use `borg check --verify-data` from the Maintenance panel periodically.

## Threat model (summary)

| Attacker capability | Outcome |
|---|---|
| Steals a database dump | Passphrases stay encrypted (Fernet key not included) |
| Sniffs network to servers | SSH encryption + pinned host keys prevent MITM |
| Compromises a managed server | Can read that server's data; cannot reach My Borg or other servers |
| Full access to My Borg data dir | **Game over** — holds SSH key + Fernet key. Protect the host. |
| Steals an admin session cookie | Full dashboard control until expiry — use HTTPS via your tunnel/proxy |

## Reporting vulnerabilities

Please report security issues privately via GitHub security advisories:
https://github.com/JoshuaMGoth/myborg/security/advisories
