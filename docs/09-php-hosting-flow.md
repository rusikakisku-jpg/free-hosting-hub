# 09 — PHP website life cycle

All new websites are PHP hosting accounts on the hosting server (node1). (Old static websites on R2 still work, but
new static sites are switched off: `STATIC_NEW_SITES_ENABLED = false`.)

## 1. Create (`POST /api/php/create`)

Triggered by Dashboard → Websites & Domains → Create Website wizard.

1. Checks: signed in, captcha (if "Create website" captcha is on), rate limit 5/hour, name rules
   (`[a-z0-9-]`, reserved names like `www, mail, admin, api, cpanel, ftp, ns1, support, billing, blog, test …` are
   refused), free limit `PHP_MAX_SITES` (default **1** free site per user), paid plans only through checkout
   (`PAID_PLANS_ENABLED=false` → 402 for direct paid create).
2. **Pick a node** (`pickPhpNode`): nodes with status `open`, online and API connected, with free capacity; the
   least-used one wins.
3. **Reserve the row** in `php_sites` with status `creating` (an SQL insert that also enforces the per-user limit,
   so two parallel requests cannot exceed it). Linux/Hestia user = `fhb_` + 6 random characters (no look-alike
   characters such as 0/o or 1/l/i). Older accounts may be `u` + 9 characters.
4. **Node API `create_site`**: Hestia user with package `free` (or the paid package `fhh-<plan>`), web domain
   `<name>.sitelive365.com`, FTP user `fhb_xxxxxx_xx` (2-character random suffix) with a random strong password.
5. **Cloudflare DNS**: A record `<name>.sitelive365.com → node IP`, proxied (`cf_record_id` saved). If this fails,
   the hosting account is deleted again and the row removed.
6. Row → `active`, FTP password stored encrypted.
7. A **welcome page** (`siteWelcomeHtml`) is written to `public_html/index.html` (best effort).
8. **Welcome email** to the user: website address, FTP username, FTP host, plan, storage (no password, no port).

## 2. What the user gets on the server

| Item | Value |
|---|---|
| Website root | `/home/<user>/web/<host>/public_html` |
| Private folder | `/home/<user>/web/<host>/private` (allowed by `open_basedir`) |
| Temp folder | `/home/<user>/tmp` (uploads, sessions) |
| PHP | 8.4 (template `free-PHP-8_4`); older sites may be on 8.3 |
| FTP | host `node1.fhhubs.com`, port 21, **TLS required**, passive ports 12000–12100, chrooted to the site |
| Database | 1 (free); name/user `<user>_<name>`; phpMyAdmin at `https://<host>/phpmyadmin/` |
| Disk quota | 5 GB (`DISK_QUOTA=5120`) |
| SSL | Through Cloudflare (proxied) |

## 3. Manage

| Action | How |
|---|---|
| FTP login details | `POST /api/php/credentials` (decrypts stored password) |
| Change FTP password | `POST /api/php/ftp-password` — mode `generate` (20 chars) or `custom` (strength rules: length, upper/lower/number, no spaces/quotes, not common words, not the site name, no long repeats). Node API `set_ftp_password`. Security email sent (without the password) |
| Databases | `/api/php/databases*` → Node API `db_list`, `db_create`, `db_delete`, `set_db_password` |
| Files | File Manager Pro (see [12-file-manager.md](12-file-manager.md)) or FTP |
| Own domain | `/api/php/domains/*` → Cloudflare for SaaS + Node API `domain_alias` (1 per site) |
| Backups | `/api/php/backups/*` → Node API `backup_*` (see [14](14-backups-malware-inactivity-traffic.md)) |
| Usage | `/api/php/usage` → Node API `usage` |

## 4. Pause, suspend, delete

| State | Cause | Effect |
|---|---|---|
| `inactive` (paused) | Owner did not sign in for 37 days (free sites only) | Worker shows a "paused" page; files kept; signing in reactivates |
| `suspended` | Admin action, or a paid plan expired + grace days passed | Node API `suspend` (Hestia suspends the user); `unsuspend` to restore |
| Deleted | Owner deletes in dashboard, admin deletes, or 67 days inactive (free) | `deletePhpSiteCompletely`: Node API `delete` (Hestia user, files, databases, FTP, **backups**), Cloudflare DNS record removed, row removed; custom domains cleaned by the hourly job |

## 5. Paid sites

A paid purchase creates a `billing_subscriptions` row with N website slots (`sites_allowed`), disk and database
limits. Creating a site with a slot uses the Hestia package `fhh-<plan>` (created/updated by Node API
`ensure_package` as a copy of `free.pkg` with the plan's `DISK_QUOTA` and `DATABASES`). Paid sites get automatic daily
backups (7 kept + 3 manual) and are never paused for inactivity. See [13-plans-billing-payments.md](13-plans-billing-payments.md).

## 6. What is NOT available to users (by design)

- Sending email from PHP (`mail()` disabled, outgoing SMTP ports 25/465/587/2525 blocked for user processes).
- SSH/shell (`SHELL=nologin`), cron jobs (`CRON_JOBS=0`), Node.js/Python servers.
- PHP functions that run system commands (`exec`, `shell_exec`, `system`, `proc_open`, `popen`, … see [10](10-node1-server.md)).
- 1-click WordPress install (switched off; WordPress can be uploaded manually).
