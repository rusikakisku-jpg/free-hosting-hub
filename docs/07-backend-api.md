# 07 — Backend (Cloudflare Worker) and API

File: `worker.js` (~10 000 lines). Same code in `functions/_middleware.js`.

## Request order

The exported `worker.fetch` is wrapped in layers (outermost first):

1. **`fetchWithSecurity`** — captcha gates on protected forms (sign up, password reset, contact, sign in, create
   website, checkout — as switched on in Security & Bots), HSTS header, AI-crawler blocking (403) on user sites,
   injects the Turnstile secret from `site_kv turnstile_secret` when `TURNSTILE_SECRET_KEY` is not set.
2. **`fetchWithCustomDomains`** — `maybeServePhpCustomDomain`: requests for a user's own domain go to the PHP site.
3. **`fetchWithTrafficAndActivity`** — paused-site page for inactive sites, visitor counting (buffered, flushed
   every 3 s via `ctx.waitUntil`), and "last seen" of signed-in users (`user_activity`).
4. **Original `fetch`**, in this order:
   1. `maybeServeStaticSite` — `*.sitelive365.com` old static sites (R2) and PHP sites (proxied to node1 by
      `maybeServePhpSite`), unknown host → "Site not found".
   2. `maybeServeBlog` — SSR blog, `/sitemap.xml`, `/ads.txt`, AdSense code on public pages, admin blog SEO API.
   3. Billing APIs (`/api/billing*`, `/api/admin/billing*` setup host only).
   4. Switches: `/api/sites/create` 403 (`STATIC_NEW_SITES_ENABLED=false`), `/api/php/create` paid plan 402
      (`PAID_PLANS_ENABLED=false` → only checkout can create paid sites), `/api/php/wordpress` 403.
   5. Admin host guard, auth, client, PHP, nodes, security, traffic, backups, malware, file manager, plans APIs.
   6. `serveCleanSectionPage` — `/dashboard/<section>/` and setup-host section URLs serve the right HTML.
   7. Static assets (`ASSETS`) with security headers.

## Scheduled jobs (cron `*/5 * * * *`)

| Job | Frequency inside | What it does |
|---|---|---|
| `runNodeHealthChecks` | every run | Marks nodes down if no report for 5 min, emails down/warning/recovered alerts, keeps 7 days of metrics |
| `runBillingMaintenance` | every run | Expires subscriptions, suspends sites after the grace period, cleans old unpaid orders |
| `runMalwareSync` | every 10 min | Pulls malware detections from each node into `malware_detections` |
| `runInactivityJob` | hourly | Warn / pause / final notice / delete free sites by inactivity; prunes old traffic data |
| `runPhpDomainsCleanup` | hourly | Removes custom domains of deleted websites; refreshes pending domains' status |
| `runBlogDraftsSeed` | once per version | Inserts/upgrades the 50 prepared blog posts (v1 drafts; v2 on 16 Dec adds images/links and publishes 20 flagged posts if none was published) — markers `blog_drafts_v1`, `blog_drafts_v2` |

## API routes

Methods in brackets. "User" = signed-in user cookie. "Admin" = admin cookie + setup host.

### Public (no sign-in)
| Route | Purpose |
|---|---|
| `/api/site/store` [GET] | Public settings, legacy plans, published blog posts (drafts filtered for public use) |
| `/api/public/plans` [GET] | Plans + prices (from Admin → Payments) + price display setting + free limits |
| `/api/php/check` [GET] | Is `<name>.sitelive365.com` available |
| `/api/contact` [POST] | Contact form → admin tickets (captcha if enabled) |
| `/api/blog/view` [POST] | Count a blog view (1 per visitor per post per 6 h) |
| `/api/node/report` [POST] | Health report from a node (`fhh-agent`, Bearer token) |
| `/api/billing/webhook/cashfree`, `/api/billing/webhook/razorpay` [POST] | Signed payment webhooks |
| `/api/mofh/callback` | MOFH callback (not used) |

### Auth
`/api/auth/register`, `/login`, `/logout`, `/session`, `/verify-email`, `/resend-verification`, `/forgot`,
`/verify-reset-otp`, `/reset`, `/change-password`, `/update-profile`, `/google/start`, `/google/callback`
(see [16-auth-and-email.md](16-auth-and-email.md)).

### Account (user)
| Route | Purpose |
|---|---|
| `/api/account/login-history` | Own sign-in history |
| `/api/account/activity` | Own inactivity status and policy |
| `/api/account/traffic` | Statistics of own websites |
| `/api/client/workspace` | Old dashboard JSON (demo sections) |
| `/api/client/tickets`, `/api/client/tickets/reply` | Support tickets |
| `/api/client/hosting*` | MOFH accounts (not used) |

### PHP hosting (user, own sites only)
| Route | Purpose |
|---|---|
| `/api/php` [GET] | Own PHP sites + limits |
| `/api/php/create` [POST] | Create free site (captcha) |
| `/api/php/credentials` [POST] | FTP host/user/password, database info |
| `/api/php/ftp-password` [POST] | Change FTP password (generate or custom, strength rules, email notice) |
| `/api/php/reset-ftp` [POST] | Old reset (kept) |
| `/api/php/delete` [POST] | Delete website (files, DBs, FTP, backups, DNS record, custom domain) |
| `/api/php/usage` [GET] | Disk/DB usage |
| `/api/php/wordpress` | Switched off (403) |
| `/api/php/databases`, `/create`, `/delete`, `/password`, `/credentials` | MySQL databases |
| `/api/php/files`, `/read`, `/write`, `/mkdir`, `/delete`, `/rename` | Basic file operations (10 MB) |
| `/api/php/fm/list|search|size|download` [GET], `/upload` [PUT], `/new-file|copy|move|delete|chmod|compress|extract` [POST] | File Manager Pro |
| `/api/php/backups/list|create|restore|delete|download` | Backups |
| `/api/php/domains/list|add|check|remove` | Own domain (Cloudflare for SaaS + Hestia alias) |
| `/api/static-files/read` | Read a file of an old static site |

### Old static sites (user)
`/api/sites`, `/api/sites/files`, `/upload`, `/delete-file`, `/clear`, `/recalc`, `/delete`, `/domain/add|check|remove`
(`/api/sites/create` is switched off).

### Billing (user)
`/api/billing/config` (gateways, plans, own subscriptions), `/api/billing/checkout`, `/api/billing/verify`,
`/api/billing/upi-submit`, `/api/billing/use-slot` — see [13-plans-billing-payments.md](13-plans-billing-payments.md).

### Admin (setup host only)
| Route | Purpose |
|---|---|
| `/api/admin/login`, `/logout`, `/session` | Admin sign-in |
| `/api/admin/overview` | Real dashboard totals |
| `/api/admin/ops`, `/api/admin/store` | Old admin data + site settings / blog posts |
| `/api/admin/user-detail` | One user's full picture |
| `/api/admin/login-history` | All sign-ins |
| `/api/admin/activity`, `/settings`, `/run`, `/user` | Inactivity policy |
| `/api/admin/traffic` | Traffic of all sites |
| `/api/admin/nodes`, `/create`, `/update`, `/delete`, `/metrics`, `/rotate-token` | Servers |
| `/api/admin/php`, `/action`, `/node-api`, `/node-test` | PHP sites, connect/test Node API |
| `/api/admin/static-sites`, `/action` | Old static sites |
| `/api/admin/malware`, `/scan`, `/action` | Malware |
| `/api/admin/backups/list|create|restore|delete|download` | Backups of any site |
| `/api/admin/security`, `/test` | Captcha, HSTS, AI bots |
| `/api/admin/billing`, `/settings`, `/test`, `/order`, `/subscription` | Payments |
| `/api/admin/price-display` | INR / USD / both |
| `/api/admin/blog-seo`, `/api/admin/adsense` | Blog SEO, AdSense |
| `/api/admin/hosting`, `/action` | MOFH (not used) |

## Helpers worth knowing

| Function | Role |
|---|---|
| `jsonResponse` | JSON reply with `no-store` |
| `enforceRateLimits` / `checkRateLimit` | Per-bucket limits stored in `rate_limits` |
| `ensureD1Schema`, `ensurePhpSchema`, `ensureBillingSchema` | Create tables / columns on first use (fast-path markers `schema_fast_path_v1`, `php_schema_fast_path_v1` in `site_kv` — bump the key when adding migrations) |
| `requireStaticSiteUser` | Returns the signed-in user's email or null |
| `verifyAdminCookie` | Admin check |
| `nodeApiCall(env, node, op, args)` | Signed call to the Node API (retries once on network errors) |
| `encryptSecretValue` / `decryptSecretValue` | AES-GCM for stored secrets |
| `getKvJson` / `setKvJson` | Read/write `site_kv` settings |
| `sendTransactionalEmail` | Email via Cloudflare `EMAIL` binding → Resend → Brevo (first available) |
| `loadBillingSettings`, `loadPriceDisplay` | Payments settings with defaults |
