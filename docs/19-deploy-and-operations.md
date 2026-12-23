# 19 — Deploy, operations and safe changes

## Deploy

1. Code is in GitHub `rusikakisku-jpg/free-hosting-hub`, branch `main`.
2. Cloudflare is connected to the repository: every push to `main` builds (`npm run build` → `out/`) and deploys the
   Worker `free-hosting-hub` automatically. It takes about **2 minutes**. (Version IDs in Cloudflare are Worker
   version IDs, not git hashes.)
3. Check after deploy: open the changed page; for APIs check with `curl`, e.g.
   `curl -s https://freehostinghub.com/api/public/plans`.
4. Rollback: revert the commit and push, or in Cloudflare → Workers → free-hosting-hub → Deployments → roll back.

Local build: `npm install` then `npm run build` (Next.js 14, Node 20+). `npx tsc --noEmit -p .` and `npx next lint`
must pass. Worker syntax check: `node --check worker.js`.

Pushing needs GitHub access (a personal access token with Contents read/write on this repo, used once and then
revoked). Commits are authored as `rusikakisku-jpg <rusikakisku-jpg@users.noreply.github.com>`.

## Changing things safely

| Change | Where | Remember |
|---|---|---|
| Backend logic | `worker.js` **and** `functions/_middleware.js` | Keep both identical; add new code, wrap old UI behind flags |
| New D1 column/table | `ensure*Schema` functions | Bump the fast-path key (`schema_fast_path_v1` → `_v2`) so migrations run |
| Prices / plans | Admin → Payment Methods (not code) | Everything updates automatically |
| Text on pages | `src/components/...` | Only true statements; no provider names; update docs + legal pages if a fact changes |
| Free plan limits | node1 `free.pkg` + `free-PHP-8_4.tpl` + Worker constants (`PUBLIC_FREE_DISK_MB`, `PHP_FREE_DATABASES_PER_SITE`, `PHP_MAX_SITES`) + website text | Back up files first; existing sites keep old limits until changed |
| PHP version for new sites | node1 `free.pkg` `BACKEND_TEMPLATE` | Create a `free-PHP-X_Y.tpl` copy of `free.tpl`; test with a temporary site |
| Node API | `public/agent/node-api-install.sh` + deploy to node1 | Bump `VERSION`, back up the running file, test (see [11-node-api.md](11-node-api.md)) |
| Captcha / HSTS / AI bots | Admin → Security & Bots | — |
| Inactivity days | Admin → User Activity | Also update Terms + docs |

## Server access (node1)

- SSH with the owner key `fhh-owner`: `ssh -i <key> root@77.216.192.43` (guide PDF given to the owner).
- Hestia panel via tunnel: `ssh -L 8083:127.0.0.1:8083 root@77.216.192.43` → https://localhost:8083 (`fhhadmin`).
- Emergency: Contabo panel → VNC console; Contabo snapshots.

## Routine checks (weekly)

- Admin → Overview (totals), Servers (node healthy, last report < 5 min, disk < 75 %), Malware Scanner (new
  detections), Orders (needs_attention / awaiting UPI), Support Desk (open tickets).
- On node1: `systemctl --failed`, `df -h /`, `fail2ban-client status`, Hestia updates (`v-list-sys-hestia-updates`).
- Cloudflare: Worker errors (Workers → free-hosting-hub → Logs), DNS record count of `sitelive365.com` (limit 200).

## Emergencies

| Problem | What to do |
|---|---|
| All user sites down | Admin → Servers (is node1 reporting?), Contabo panel (is the VPS running?), SSH: `systemctl status nginx php8.4-fpm mariadb` |
| Website creation fails | Admin → Servers → Test Node API; node1 `journalctl -u fhh-node-api -n 100`; Cloudflare DNS token/zone; DNS record limit |
| Node API not responding | `systemctl restart fhh-node-api`; check certificate (`fhh-node-api-cert.path`); firewall rule 8443 |
| SSH locked out | Contabo VNC console → root password → fix `/root/.ssh/authorized_keys` or sshd config |
| Disk full | `du -sh /home/* /backup/fhh/* | sort -h`; remove old backups; check logs |
| Malware outbreak | Admin → Malware Scanner; suspend site in Admin → PHP Websites |
| Owner key leaked | Remove the `fhh-owner` line from `/root/.ssh/authorized_keys`, add a new key |
| Secret leaked | Rotate it (Cloudflare secret / admin panel / node secret via Admin → Servers → Connect Node API, then reinstall the Node API with the new secret) |

## Backups of configuration

- Code: GitHub (this repo).
- D1: Cloudflare D1 Time Travel (point-in-time restore in the dashboard).
- node1: Contabo snapshots; changed files backed up in `/root/fhh/`.
- Website backups: `/backup/fhh/` on node1 (same server — consider off-site backups).
