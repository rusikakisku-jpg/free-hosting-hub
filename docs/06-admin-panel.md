# 06 — Admin panel

URL: `https://setup.freehostinghub.com/<section>` (admin only). Entry: `src/app/admin/page.tsx` → `AdminHostGuard`
(allows only the fixed section paths on the setup host) → `AdminLoginScreen` → `AdminDashboard.tsx`.

**Login:** email + password = Worker secrets `ADMIN_EMAIL` / `ADMIN_PASSWORD`. Session cookie `fhh_admin_token`.
All `/api/admin/*` routes check the admin cookie **and** answer only on `setup.freehostinghub.com` (404 on the main host).

## Sections (menu order)

| Menu | URL | Component | Real / demo | What it does |
|---|---|---|---|---|
| Overview | `/` | `AdminOverviewPanel.tsx` | Real | Real totals: users, websites, servers, storage, traffic, malware, backups, payments (`/api/admin/overview`). Old overview hidden (`SHOW_LEGACY_ADMIN_OVERVIEW=false`) |
| Users & Accounts | `/users` | inside AdminDashboard + `AdminUserDetailPanel.tsx` | Mostly real | List merges real sign-ups (`auth_users`) with the older admin list (`site_kv admin_users`); user detail shows real websites, activity, logins, orders (`/api/admin/user-detail`) |
| Login History | `/login-history` | `AdminLoginHistoryPanel.tsx` | Real | All sign-in attempts of all users with IP/location/device (`/api/admin/login-history`) |
| User Activity | `/user-activity` | `AdminActivityPanel.tsx` | Real | Inactivity status of each user, settings for the inactivity policy (days), run the job now (`/api/admin/activity*`) |
| Website Traffic | `/website-traffic` | `AdminTrafficPanel.tsx` | Real | Visitors/page views per website, live visitors, bots (`/api/admin/traffic`) |
| Hosting Accounts | `/hosting-accounts` | `AdminHostingPanel.tsx` | Not used | MOFH reseller accounts (integration built, switched off) |
| Static Websites | `/static-websites` | `AdminStaticSitesPanel.tsx` | Real | Old R2 static sites: list, suspend, delete (`/api/admin/static-sites*`) |
| Servers | `/servers` | `AdminServersPanel.tsx` | Real | Nodes: add/edit/delete, health (CPU, RAM, disk, load, users, sites, last report), metrics charts, rotate health token, **Connect Node API** (generates the HMAC secret), test connection (`/api/admin/nodes*`, `/api/admin/php/node-api`, `/api/admin/php/node-test`) |
| Malware Scanner | `/malware-scanner` | `AdminMalwarePanel.tsx` | Real | Detections from all nodes, scan now, restore/delete/ignore quarantined files (`/api/admin/malware*`) |
| Backups | `/backups` | `AdminBackupsPanel.tsx` | Real | Backups of every website, create/restore/download/delete for any site (`/api/admin/backups/*`) |
| Security & Bots | `/security-bots` | `AdminSecurityPanel.tsx` | Real | Captcha (Turnstile site key + secret, on/off, which forms), HSTS, block AI crawlers on user sites, test secret (`/api/admin/security`, `/api/admin/security/test`) |
| PHP Websites | `/php-websites` | `AdminPhpSitesPanel.tsx` | Real | All PHP sites: owner, node, status, plan, usage; suspend/unsuspend/delete (`/api/admin/php*`) |
| Payment Methods | `/payments` | `AdminPaymentsPanel.tsx` (`section="methods"`) + `PriceDisplaySettings.tsx` | Real | Payments on/off, grace days, gateways (Cashfree, Razorpay, UPI, PayPal: keys, mode, test), **Prices on the website** (INR/USD/both), **Paid plans & prices** (name, available, websites per purchase, storage, databases, INR and USD prices for 1 and 12 months) (`/api/admin/billing*`, `/api/admin/price-display`) |
| Orders & Subscriptions | `/orders` | `AdminPaymentsPanel.tsx` (`section="orders"`) | Real | All orders and paid plans; confirm/reject manual UPI payments; extend/cancel subscriptions (`/api/admin/billing/order`, `/api/admin/billing/subscription`) |
| Domains & SSL | `/domains` | `DomainsSslPanel.tsx` | **Demo** | Old list stored in `site_kv admin_domains` |
| Plans & Quotas | `/plans` | inside AdminDashboard | **Not used on the site** | Old plan editor ($ prices). A yellow note says prices now come from Payments → Paid plans & prices |
| Support Desk | `/support` | `SupportDeskPanel.tsx` | Real | Tickets from the contact form and the dashboard; reply, close (`site_kv admin_tickets`) |
| Blogs CMS | `/blogs` | inside AdminDashboard + `AdminBlogSeoPanel.tsx` + `TinyMceEditor.tsx` | Real | Write/edit posts (TinyMCE), draft/publish, SEO fields, views, AdSense settings (`/api/admin/store`, `/api/admin/blog-seo`, `/api/admin/adsense`) |
| Settings | `/settings` | `AdminSettingsPanel.tsx` | Partly real | Brand name, tagline, support email, announcement, captcha site key (legacy), Google client id; many toggles (CageFS, auto-suspend, disposable emails…) are legacy UI only |

## How admin data is saved

- Real features use their own D1 tables and `site_kv` keys (see [08-database.md](08-database.md)).
- The old admin "store" (`/api/admin/store`, `/api/site/store`) saves settings, legacy plans and blog posts.
- Some old admin tables (`admin_users`, `admin_domains`, `admin_clusters`, `admin_audit_logs`) come from the original
  demo; real data lives in `auth_users`, `php_sites`, `nodes`, etc.

## Common admin tasks

| Task | Where |
|---|---|
| Change a plan price / limits / hide a plan | Payment Methods → Paid plans & prices |
| Show prices in INR, USD or both | Payment Methods → Prices on the website |
| Turn on payments | Payment Methods → configure a gateway, test it, then switch Payments on |
| Turn on captcha | Security & Bots → paste Turnstile site key + secret → Captcha on → Save → Test |
| Change inactivity days | User Activity → settings |
| See why a user cannot log in | Login History (filter by email) |
| Suspend a bad website | PHP Websites → Suspend (and Malware Scanner for the files) |
| Server problem | Servers (last report time, metrics) — alerts are also emailed |
| Restore a user's website | Backups → choose site → Restore (files, databases or all) |
