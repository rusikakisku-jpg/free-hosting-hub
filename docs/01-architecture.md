# 01 — Architecture

## Components

```
                         ┌──────────────────────────────── Cloudflare ────────────────────────────────┐
 Visitor / user          │                                                                            │
 browser  ──HTTPS──▶  freehostinghub.com ─┐                                                          │
                     setup.freehostinghub.com ─┤                                                      │
                     *.sitelive365.com  ───┤──▶  Worker "free-hosting-hub" (worker.js)               │
                     custom domains (SaaS) ─┘        │  ├─ static assets: Next.js export (out/)     │
                                                     │  ├─ APIs /api/*                              │
                                                     │  ├─ D1 database (DB)                         │
                                                     │  ├─ R2 bucket (SITES_BUCKET) old static sites│
                                                     │  └─ cron every 5 min (scheduled jobs)        │
                                                     │                                              │
                                                     └───────────────┬──────────────────────────────┘
                                                                     │ HTTPS + HMAC-signed requests
                                                                     ▼  https://node1.fhhubs.com:8443/_fhh/api
                                   ┌──────────── node1 (Contabo VPS, Ubuntu 24.04) ────────────┐
   PHP site visitors ──(proxied)──▶│ nginx → PHP-FPM 8.4 (per-site pool) → MariaDB            │
   FTP clients  ───(TLS, port 21)─▶│ vsftpd (chroot, TLS forced)                              │
                                   │ HestiaCP 1.10.11 (panel only on 127.0.0.1:8083)          │
                                   │ fhh-node-api (Python, :8443) → Hestia CLI (v-* commands) │
                                   │ fhh-agent (health report every 2 min → Worker)          │
                                   │ ClamAV + Linux Malware Detect, backups, fail2ban         │
                                   └──────────────────────────────────────────────────────────┘
 Third parties: Google (Sign in with Google, AdSense), email delivery (Cloudflare Email binding / Resend / Brevo),
 payments (Cashfree, Razorpay, PayPal, direct UPI), Contabo (server), Hostinger (domain registrar).
```

## Request flow

1. **All web traffic** for the three domains goes through Cloudflare to one Worker (`worker.js`).
2. The Worker decides by host and path (see the order in [07-backend-api.md](07-backend-api.md)):
   - `setup.freehostinghub.com` → admin panel page + `/api/admin/*`.
   - `freehostinghub.com` → public website, dashboard, `/api/*`.
   - `<name>.sitelive365.com`:
     - an **old static site** stored in R2 → served from R2;
     - a **PHP site** → passed through to node1 (DNS A record per site, proxied by Cloudflare) with traffic counting,
       pause page for inactive sites, AI-bot blocking and HSTS added by the Worker.
   - **Custom domains** of PHP sites → Cloudflare for SaaS custom hostname, origin = the site's sitelive365 host.
3. The Next.js site is a **static export** (`next build` → `out/`), served by the Worker through the `ASSETS`
   binding (`run_worker_first: true`, so the Worker can add headers, AdSense, SSR blog pages, clean URLs).
4. The **dashboard and admin panel** are client-side React apps that call `/api/*` with a session cookie.
5. Anything that has to happen on the hosting server (create account, FTP password, databases, files, backups,
   malware actions, domain aliases, usage) is done by the Worker calling the **Node API** on node1 with an
   HMAC-signed request. The Node API only runs a fixed list of operations; it never runs a shell.

## Two copies of the backend

`worker.js` (Workers deploy, the one in production) and `functions/_middleware.js` (Pages Functions variant) contain
the same code. Every backend change must be applied to both. Worker-only parts: `scheduled()` cron handler, some
wrappers around `fetch`, and the 50 blog drafts seed (`BLOG_DRAFTS_V1`).

## Main data stores

| Store | What is kept |
|---|---|
| D1 `free-hosting-hub-db` | users, sessions data, PHP sites, nodes, orders, subscriptions, login history, traffic stats, malware detections, blog, settings (`site_kv`) — see [08-database.md](08-database.md) |
| R2 `freehostinghub-sites` | files of the old static websites (new static sites are switched off) |
| node1 `/home/<user>/web/<host>/public_html` | files of PHP websites |
| node1 MariaDB | databases of PHP websites |
| node1 `/backup/fhh/<user>/` | website backups (same server!) |

## Code layout

```
worker.js                     Cloudflare Worker (backend, production)
functions/_middleware.js      same backend for Pages Functions
wrangler.jsonc                Worker config: D1, R2, ASSETS, EMAIL binding, cron */5
src/app/                      Next.js pages (static export)
src/components/               React components (home, pages, client dashboard, admin, legal, plans, fm …)
src/config/                   site.ts, legal.ts, websitePlans.ts, features.ts, staticHosting.ts
src/lib/                      siteStore.ts, fastData.ts, dashboardNav.ts, publicPlans.ts
public/agent/                 server installers: install.sh (health agent), node-api-install.sh, malware-scanner-install.sh
public/sitemap.xml            static sitemap (blog posts are added by the Worker)
mofh-proxy/                   proxy for the MOFH reseller API (built, not used now)
db/schema.sql                 early schema (tables are created by the Worker automatically)
docs/                         this documentation
```
