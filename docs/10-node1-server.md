# 10 — Hosting server node1 (full setup)

State described as of **23 Dec 2026**. Everything here was set up step by step in Dec 2026; backups of changed
files are kept in `/root/fhh/` on the server.

## 1. Machine

| Item | Value |
|---|---|
| Provider | Contabo — Cloud VPS 6 (EU data centre) |
| Resources | 6 vCPU, 12 GB RAM, 200 GB SSD, 4 GB swap file (`/swapfile`) |
| OS | Ubuntu 24.04.5 LTS, kernel 6.8 |
| IP | `77.216.192.43` |
| Hostname | `node1.fhhubs.com` (Let's Encrypt cert in `/usr/local/hestia/ssl/`, auto-renew, valid to Mar 2027) |
| SSH host key fingerprint | `SHA256:394QHssnddU8QbnsUZ0LIZNppppsFtdAXxp1VQ8QIis` |
| Time zone | Asia/Kolkata (IST) |
| Automatic security updates | `unattended-upgrades` on (daily) |
| Decision | Free users on SSD; NVMe planned only for paid plans (future node) |

## 2. Access

| Way | Details |
|---|---|
| SSH | `ssh root@77.216.192.43`, **key only** (`/etc/ssh/sshd_config.d/00-fhh-hardening.conf`: `PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `PermitRootLogin prohibit-password`, `MaxAuthTries 3`, `LoginGraceTime 30`). Keys in `/root/.ssh/authorized_keys`: `fhh-owner` (owner), `fhh-admin` (assistant). Backup before the owner key: `/root/fhh/authorized_keys.before-owner-key` |
| HestiaCP panel | Port 8083 allowed **only from 127.0.0.1** → open with an SSH tunnel: `ssh -L 8083:127.0.0.1:8083 root@77.216.192.43` then https://localhost:8083, user `fhhadmin` (password in `/root/fhh/hestia-admin.txt`) |
| Emergency console | Contabo customer panel → VPS → VNC (own VNC password) + root password at the login prompt |
| Snapshots | Contabo panel → Snapshots (first snapshot "hestia-installed" was taken after Hestia install) |

## 3. HestiaCP

- Version **1.10.11** (installed 2026-12-04 with nginx + PHP-FPM, MariaDB, vsftpd, fail2ban, quotas, API; no mail,
  no DNS server, no Apache). `ufw` had to be purged before the installer.
- Key `hestia.conf` values: `WEB_SYSTEM=nginx`, `WEB_BACKEND=php-fpm`, `DB_SYSTEM=mysql` (MariaDB 12.3),
  `FTP_SYSTEM=vsftpd`, `FIREWALL_SYSTEM=iptables`, `DISK_QUOTA=yes`, `RESOURCES_LIMIT=yes`, `BACKUP_SYSTEM=local`
  (Hestia's own backups are not used; `BACKUPS=0` in the package), `API=yes`, `API_ALLOWED_IP=127.0.0.1`,
  `BACKEND_PORT=8083`, `POLICY_SYSTEM_PROTECTED_ADMIN=yes`.
- Hostname renamed to `node1.fhhubs.com`; the old self-signed certificate (CN node1.freehostinghub.com) was replaced
  (old one in `/root/fhh/ssl-backup`). Package NS fields set to `ns*.example.invalid` (no DNS service).
- Admin web domain for the hostname removed from the brand domain.

## 4. Packages (`/usr/local/hestia/data/packages/`)

`free.pkg` (current):

```
WEB_TEMPLATE='default'        PROXY_TEMPLATE='default'      BACKEND_TEMPLATE='free-PHP-8_4'
WEB_DOMAINS='1'               WEB_ALIASES='1'               DNS_DOMAINS='0'   DNS_RECORDS='0'
MAIL_DOMAINS='0'              MAIL_ACCOUNTS='0'             DATABASES='1'     CRON_JOBS='0'
DISK_QUOTA='5120'             BANDWIDTH='unlimited'         RATE_LIMIT='200'
CPU_QUOTA='100%'              CPU_QUOTA_PERIOD='100ms'      MEMORY_LIMIT='512M'   SWAP_LIMIT='256M'
SHELL='nologin'               BACKUPS='0'                   NS='ns1.example.invalid,ns2.example.invalid'
```

- Backup of the package before the PHP 8.4 switch: `/root/fhh/pkg-backup/free.pkg.before-php84`; older backups in
  `/root/fhh/pkg-backup` and `/root/fhh/pkg`.
- Paid packages `fhh-<plan>` are created on demand by the Node API (`ensure_package`): copy of `free.pkg` with the
  plan's `DISK_QUOTA` and `DATABASES`.
- `default.pkg` / `system.pkg` are Hestia's own (admin only).
- Note: Hestia's per-user cgroup limits (CPU_QUOTA, MEMORY_LIMIT) do **not** cover PHP-FPM workers (they run in the
  PHP service's cgroup), so PHP limits are set per pool and per PHP service (below).

## 5. PHP

| Item | Value |
|---|---|
| Installed versions | 8.2.36, 8.3.37, 8.4.28, 8.5.13, 8.6.0 (PHP 5.6–8.1 removed). CLI default 8.3 |
| Templates (`/usr/local/hestia/data/templates/web/php-fpm/`) | `free.tpl` (custom, uses system default PHP = 8.3), **`free-PHP-8_4.tpl`** (copy of free.tpl; the name ending `PHP-8_4` makes Hestia use PHP 8.4) + Hestia's `PHP-8_x.tpl`, `default.tpl`, `socket.tpl`, `no-php.tpl` |
| Default for new sites | **PHP 8.4** (free package uses `free-PHP-8_4`, since 2026-12-07) |
| Existing sites | 2 older sites still on PHP 8.3 (`free` template); 7 on 8.4 (as of 23 Dec 2026) |
| How Hestia picks the version | `func/domain.sh prepare_web_backend`: template name `*PHP-X_Y` → that version, otherwise the system default |

Per-site pool settings (`free-PHP-8_4.tpl`, same as `free.tpl`):

```
pm = ondemand, pm.max_children = 3, pm.max_requests = 500, pm.process_idle_timeout = 10s
request_terminate_timeout = 60s
open_basedir = /home/%user%/web/%domain%/public_html:/home/%user%/web/%domain%/private:/home/%user%/tmp:/usr/share/php:/usr/share/zoneinfo
upload_tmp_dir / session.save_path / sys_temp_dir = /home/%user%/tmp
disable_functions = exec,passthru,shell_exec,system,proc_open,popen,pcntl_exec,pcntl_fork,pcntl_signal,posix_kill,
                    posix_setuid,posix_setgid,posix_setsid,posix_mkfifo,dl,show_source,mail
memory_limit = 128M, max_execution_time = 30, max_input_time = 60
upload_max_filesize = 10M, post_max_size = 12M, allow_url_include = off, expose_php = off
```

Total caps per PHP version (all sites on that version together) — systemd drop-ins
`/etc/systemd/system/phpX.Y-fpm.service.d/fhh-limits.conf`: `CPUQuota=400%`, `MemoryHigh=6G`, `MemoryMax=7G`.

To move an existing site to another PHP version: Hestia panel → Web → edit domain → Backend template
(`free-PHP-8_4`, …) or `v-change-web-domain-backend-tpl <user> <domain> free-PHP-8_4`. Test the site afterwards.

## 6. Web server

- nginx 1.31 (Hestia templates `default`), PHP via per-site socket `/run/php/php<ver>-fpm-<domain>.sock`.
- nginx listens on the public IP (testing from the server: `curl --resolve host:443:77.216.192.43 https://host/`).
- All user sites are reached through Cloudflare (proxied A records); visitors never see the IP.
- phpMyAdmin available at `https://<site>/phpmyadmin/` (Hestia's phpMyAdmin, fail2ban jail `phpmyadmin-auth`).

## 7. FTP (vsftpd)

`chroot_local_user=YES`, `allow_writeable_chroot=NO`, passive mode ports **12000–12100**, TLS **required** for login
and data (`force_local_logins_ssl=YES`, `force_local_data_ssl=YES`, TLS 1.2+ only), certificate = server certificate.
FTP users are created per site (`<user>_<suffix>`), home = the site folder.

## 8. Firewall (Hestia iptables, policy DROP)

| Port | From | Purpose |
|---|---|---|
| ICMP | anywhere | ping |
| 22 | anywhere | SSH (key only) |
| 80, 443 | anywhere | web (Cloudflare) |
| 21, 12000–12100 | anywhere | FTP + passive data |
| 8443 | anywhere | Node API (every request HMAC-signed) |
| 8083 | 127.0.0.1 only | Hestia panel/API |

MySQL 3306 is not reachable from outside (verified). **fail2ban** jails: `ssh-iptables`, `hestia-iptables`,
`vsftpd-iptables`, `phpmyadmin-auth`, `recidive`.

**Outgoing SMTP blocked** for user processes: nftables table `inet fhh_egress`
(`/etc/fhh/egress.nft`, applied by `fhh-egress.service` → `/usr/local/sbin/fhh-egress-apply`):
`meta skuid >= 1000 tcp dport {25,465,587,2525} reject`.

## 9. FHH components on the server

| Path | What |
|---|---|
| `/usr/local/sbin/fhh-node-api.py` + `fhh-node-api.service` | Node API v7 on port 8443 (own TLS with the server cert) — see [11-node-api.md](11-node-api.md) |
| `fhh-node-api-cert.path` / `.service` | Restarts the Node API when the certificate renews |
| `/usr/local/sbin/fhh-fs-helper.py` | Basic file operations, runs as the site user |
| `/usr/local/sbin/fhh-fsx-helper.py` | File Manager Pro operations, runs as the site user |
| `/usr/local/sbin/fhh-backup.py` | Backups (create/restore/auto) |
| `/usr/local/sbin/fhh-agent` + `fhh-agent.timer` (every 2 min) | Health report (CPU, RAM, disk, load, users, sites) to `/api/node/report` (`/etc/fhh/agent.env`) |
| `/usr/local/sbin/fhh-egress-apply`, `/etc/fhh/egress.nft` | SMTP block |
| `/etc/fhh/node-api.secret` | HMAC secret (root only) |
| `/etc/fhh/origin/<zone>/` | Optional Cloudflare Origin certificate per zone used for new site SSL (otherwise a self-signed certificate is created; Cloudflare in front provides the public SSL) |
| `/backup/fhh/<user>/` | Website backups |
| `/root/fhh/` | Install logs, script copies, Node API backups `fhh-node-api.py.v1…v6.bak`, package/SSL/key backups, malware state, Hestia admin password |

Installers in this repo: `public/agent/install.sh` (health agent), `public/agent/node-api-install.sh` (Node API +
helpers + backup cron + services + firewall rule), `public/agent/malware-scanner-install.sh` (ClamAV + maldet).

## 10. Malware scanning

ClamAV 1.5 (`clamav-daemon`, `clamav-freshclam`) + Linux Malware Detect (`maldet`, real-time monitor on user web and
tmp folders, `inotify_minuid=1000`, `scan_clamscan=1`, `quarantine_hits=1`, `quarantine_clean=0`, `email_alert=0`).
Weekly full scan: `/etc/cron.d/fhh-malware` (Sunday 03:30). Original config: `/root/fhh/conf.maldet.orig`.
Details: [14-backups-malware-inactivity-traffic.md](14-backups-malware-inactivity-traffic.md).

## 11. Cron jobs

| File | Schedule | Command |
|---|---|---|
| `/etc/cron.d/fhh-backups` | daily 02:40 | `fhh-backup.py auto` — automatic backups of paid accounts |
| `/etc/cron.d/fhh-malware` | Sunday 03:30 | `maldet -b -a /home/?/web/?/public_html/,/home/?/tmp/` |
| Hestia's own | various | `hestia-proc`, `hestia-sftp`, `php` (session cleanup), `sysstat`, `e2scrub_all` |

## 12. Running services

`nginx`, `php8.2…8.6-fpm`, `mariadb`, `vsftpd`, `hestia`, `fail2ban`, `fhh-node-api`, `clamav-daemon`,
`clamav-freshclam`, `maldet`, `unattended-upgrades`, timer `fhh-agent.timer`, `fhh-egress` (oneshot).

## 13. Users on the server

`v-list-users` shows `fhhadmin` (Hestia admin) and one Hestia user per website (`fhb_xxxxxx`). As of 23 Dec 2026
there are 9 website accounts. Never delete or rename these users by hand — the website database expects them.

## 14. Health checks to run

```bash
uptime; free -h; df -h /
systemctl --failed
systemctl is-active nginx mariadb vsftpd hestia fhh-node-api php8.4-fpm fail2ban clamav-daemon maldet
v-list-users
fail2ban-client status
tail -n 50 /var/log/nginx/error.log
journalctl -u fhh-node-api -n 50 --no-pager
```
