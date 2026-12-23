# Free Hosting Hub — Complete Project Documentation

This folder describes **everything** that makes up Free Hosting Hub: the website, the client dashboard, the admin
panel, the Cloudflare backend, the database, the hosting server (node1), the Node API that connects them, payments,
security, operations and history. It was written from the real code and the real server state (December 2026) so
that anyone (the owner, a developer or an AI assistant) can understand the system and change it safely later.

> **No secret values are written anywhere in these docs.** Passwords, API keys, tokens, private SSH keys and HMAC
> secrets are only referred to by *name* and *where they are stored*. Never add a secret value to this repository.
>
> **This repository is currently public.** The owner plans to make it private. Until then, everything here (and in
> the code) can be read by anyone.

## Quick facts

| Item | Value |
|---|---|
| Main website | https://freehostinghub.com |
| Admin panel | https://setup.freehostinghub.com (admin only) |
| Client dashboard | https://freehostinghub.com/dashboard/ |
| User websites | `<name>.sitelive365.com` (+ optional own domain) |
| Hosting server | node1 — `node1.fhhubs.com` / `77.216.192.43` (Contabo Cloud VPS, EU) |
| Code repository | `rusikakisku-jpg/free-hosting-hub` (branch `main`) |
| Frontend | Next.js 14 (static export to `out/`) |
| Backend | Cloudflare Worker (`worker.js`, mirrored in `functions/_middleware.js`) |
| Database | Cloudflare D1 `free-hosting-hub-db` (binding `DB`) |
| File storage | Cloudflare R2 `freehostinghub-sites` (binding `SITES_BUCKET`, old static sites) |
| Hosting panel on server | HestiaCP 1.10.11 (nginx + PHP-FPM 8.2–8.6, MariaDB, vsftpd) |
| Default PHP for new sites | **8.4** (template `free-PHP-8_4`) |
| Deploy | Push to GitHub `main` → Cloudflare builds and deploys automatically (~2 min) |

## Documents

| # | File | What it covers |
|---|---|---|
| 01 | [01-architecture.md](01-architecture.md) | Big picture: how browser, Worker, D1, R2, node1 and third parties fit together |
| 02 | [02-domains-dns-cloudflare.md](02-domains-dns-cloudflare.md) | The three domains, DNS records, Worker routes, Cloudflare for SaaS |
| 03 | [03-environment-and-secrets.md](03-environment-and-secrets.md) | Every binding, variable and secret (names only) and where each is stored |
| 04 | [04-website-pages.md](04-website-pages.md) | Public pages, components, SEO, what is live and what is legacy |
| 05 | [05-client-dashboard.md](05-client-dashboard.md) | Every dashboard section and what it really does |
| 06 | [06-admin-panel.md](06-admin-panel.md) | Every admin section, what it controls, which API it uses |
| 07 | [07-backend-api.md](07-backend-api.md) | All Worker API routes grouped by area, request routing order, scheduled jobs |
| 08 | [08-database.md](08-database.md) | All D1 tables with columns, and all `site_kv` settings keys |
| 09 | [09-php-hosting-flow.md](09-php-hosting-flow.md) | Website life cycle: create, FTP, databases, domains, delete, limits |
| 10 | [10-node1-server.md](10-node1-server.md) | Full server setup: OS, Hestia, packages, templates, PHP, firewall, isolation, cron, services |
| 11 | [11-node-api.md](11-node-api.md) | The signed Node API on the server: protocol, operations, helpers, install/upgrade |
| 12 | [12-file-manager.md](12-file-manager.md) | File Manager Pro (dashboard) and its server helper |
| 13 | [13-plans-billing-payments.md](13-plans-billing-payments.md) | Plans, prices (INR/USD), payment gateways, orders, subscriptions |
| 14 | [14-backups-malware-inactivity-traffic.md](14-backups-malware-inactivity-traffic.md) | Backups, malware scanning, inactivity policy, visitor statistics, server monitoring |
| 15 | [15-security.md](15-security.md) | All security measures: auth, captcha, HSTS, bots, isolation, rate limits, hardening |
| 16 | [16-auth-and-email.md](16-auth-and-email.md) | Sign up / sign in / Google / OTP / password reset, sessions, emails sent |
| 17 | [17-blog-seo-adsense.md](17-blog-seo-adsense.md) | Blog system, drafts, SEO, sitemap, AdSense |
| 18 | [18-legal-pages.md](18-legal-pages.md) | Terms, Privacy, Refund, Cookie, AUP, Copyright, About; what to fill in |
| 19 | [19-deploy-and-operations.md](19-deploy-and-operations.md) | Deploying, server access, routine checks, emergencies, how to make changes safely |
| 20 | [20-testing.md](20-testing.md) | How features were tested and how to test changes |
| 21 | [21-feature-flags.md](21-feature-flags.md) | Every on/off switch in the code and what it does |
| 22 | [22-changelog.md](22-changelog.md) | Full commit history with dates |
| 23 | [23-pending-and-known-issues.md](23-pending-and-known-issues.md) | What is still demo, pending owner actions, known limits and ideas |

## Working rules used in this project

These rules were set by the owner and were followed for every change. Keep following them:

1. **Do not remove or change existing code** unless the change is the request itself. Add new code next to it; hide
   old UI behind a `false` flag (`SHOW_LEGACY_*`, `USE_*`) instead of deleting it.
2. **Every backend change goes into both `worker.js` and `functions/_middleware.js`** (they are kept identical,
   except a few Worker-only parts listed in [07-backend-api.md](07-backend-api.md)).
3. **Push only when the owner says so.**
4. **No fake claims.** Website text must match what the system really does (no "99.9% uptime", "unlimited", etc.).
5. **Do not show the technology or providers** behind the service on public pages (owner's choice, Dec 2026).
6. Before changing the server: take a Contabo snapshot or make a backup copy of every file that is changed
   (existing backups live in `/root/fhh/` on node1).
