# 02 — Domains, DNS and Cloudflare

All three domains are registered at **Hostinger** and use **Cloudflare DNS** on the same Cloudflare account.

## 1. `freehostinghub.com` — brand, website, dashboard, admin

| Host | Purpose |
|---|---|
| `freehostinghub.com` | Public website + client dashboard + all `/api/*` (Worker) |
| `setup.freehostinghub.com` | Admin panel (Worker custom domain). Admin APIs answer only on this host. |

Decision (2026-12-04): **no DNS records or certificates for servers on this domain** (to protect the brand and
AdSense account from hosting abuse). Servers use `fhhubs.com`.

## 2. `sitelive365.com` — user websites

| Record | Value | Notes |
|---|---|---|
| `AAAA @`, `AAAA *`, `AAAA sites` | `100::` proxied | Placeholder so Cloudflare routes requests to the Worker (old static sites) |
| `A <name>` (one per PHP site) | `77.216.192.43`, proxied | Created automatically by the Worker when a PHP site is made, deleted when it is deleted (uses `CF_DNS_API_TOKEN` + `CF_DNS_ZONE_ID`) |
| `fallback.sitelive365.com` | proxied | Fallback origin for Cloudflare for SaaS custom hostnames |

- `sitelive365.com` and `www.sitelive365.com` redirect (302) to the main website.
- Unknown `random.sitelive365.com` → "Site not found" page.
- Worker routes on this zone: `*.sitelive365.com/*` and `sitelive365.com/*`.
- Variable `STATIC_SITE_DOMAINS = sitelive365.com`.

**DNS record limit:** a free Cloudflare zone created after Sept 2024 allows **200 DNS records**. Because each PHP site
gets its own A record, the zone fills up at roughly **195 PHP sites**. Planned fix (not done yet): one wildcard
`* A 77.216.192.43 (proxied)` + let the Worker/nginx route by host, instead of one record per site. See
[23-pending-and-known-issues.md](23-pending-and-known-issues.md).

## 3. `fhhubs.com` — servers and FTP

| Record | Value | Notes |
|---|---|---|
| `A node1` | `77.216.192.43`, **DNS only** (not proxied) | FTP, SSH, Node API (:8443) and the Let's Encrypt certificate need the real IP |

node1's hostname is `node1.fhhubs.com` and it has a Let's Encrypt certificate (valid until March 2027, renews
automatically through Hestia). `/etc/hosts` on node1 maps `node1.fhhubs.com` to `127.0.0.1`, so to test from the
server itself use the public IP.

## 4. Custom domains of users (Cloudflare for SaaS)

- A PHP website can connect **one** own domain (`PHP_MAX_CUSTOM_DOMAINS_PER_SITE = 1`, Hestia package `WEB_ALIASES=1`).
- Flow: Dashboard → Hosting Accounts → **Domains** → add domain → Worker creates a **custom hostname** in the
  Cloudflare for SaaS zone (`CF_SAAS_ZONE_ID`, `CF_SAAS_API_TOKEN`) with `custom_origin_server` = the site's
  `<name>.sitelive365.com` host, and adds a web **alias** on node1 (Node API `domain_alias`).
- The user points a CNAME (or the records shown in the dashboard) to the SaaS target; Cloudflare issues SSL.
- A cleanup job (`runPhpDomainsCleanup`, hourly) removes custom domains whose website no longer exists (Cloudflare +
  database) and refreshes the status of pending domains so they turn active without the user clicking "Check".
- Cost: the first **100** custom hostnames are free; after that about **$0.10 per hostname per month**.
- Old static sites had their own custom-domain system (`static_site_domains`, max 3 per account).

## 5. Cloudflare services used

| Service | Use |
|---|---|
| Workers | The whole backend (`worker.js`), cron trigger `*/5 * * * *` |
| Workers static assets | Next.js export (`ASSETS` binding) |
| D1 | Main database |
| R2 | Old static site files |
| Cloudflare for SaaS | Custom domains of user websites |
| DNS API | Automatic A records for PHP sites |
| Turnstile | Captcha (keys saved in Admin → Security & Bots) |
| Email Routing / Email Workers binding `EMAIL` | One of the email delivery options |
| Proxy / CDN / DDoS protection | All user sites and the website |
