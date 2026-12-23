# 05 — Client dashboard

URL: `https://freehostinghub.com/dashboard/<section>/` (clean URLs; old `?tab=` links are redirected).
Main file: `src/components/client/ClientDashboard.tsx`. Each section uses a panel component and real APIs, except
the sections marked **demo** (they only store data in the user's "workspace" JSON in D1 and do nothing on a server).

## Sections

| Menu | URL slug | Component | Real or demo | What it does / API |
|---|---|---|---|---|
| Overview | `/dashboard/` | `client/OverviewPanel.tsx` | Real | Websites, storage used, databases, visitors, inactivity status, recent sign-ins (`/api/php`, `/api/sites`, `/api/admin/overview`-style user APIs, `/api/account/activity`, `/api/account/traffic`) |
| Hosting Accounts | `hosting` | `HostingCenterPanel` → `HostingAccountsList.tsx` | Real | List of all websites (PHP + old static) with Visit, File Manager, FTP Login (host/user/password), Change password (`FtpPasswordChanger`), Database, Domains (`PhpDomainsPanel`), Backups, Delete. Empty state "Create your first website" |
| Statistics | `statistics` | `StatisticsPanel.tsx` + `stats/TrafficCharts.tsx` | Real | Visitors, page views, top pages, countries, live visitors per website (`/api/account/traffic`) |
| Websites & Domains | `domains` | `DomainsManagerPanel.tsx` → `CreateWebsiteWizard.tsx` | Real | Create Website wizard: 1) choose `<name>.sitelive365.com` (live availability `/api/php/check`), 2) choose plan (Free / paid from admin / already-paid slot), 3) captcha, create (`/api/php/create`) or pay (`/api/billing/checkout`) |
| 1-Click Apps | `apps` | inside ClientDashboard | **Demo** | WordPress/Laravel/etc. cards; WordPress install is switched off (`WORDPRESS_INSTALL_ENABLED=false`, API returns 403) |
| MySQL Databases | `databases` | `MySQLDatabasesPanel.tsx` | Real | List/create/delete databases, show/reset passwords, phpMyAdmin link `https://<site>/phpmyadmin/` (`/api/php/databases*`). Free: 1 database per site |
| File Manager | `file-manager` | `fm/FileManagerPro.tsx` (+ `FileManagerPanel` for old static sites) | Real | Full file manager — see [12-file-manager.md](12-file-manager.md) |
| Email & Forwarders | `email` | inside ClientDashboard | **Demo** | Mail is not offered (SMTP is blocked for users) |
| Cron Jobs | `cron-jobs` | inside ClientDashboard | **Demo** | Cron is not offered (`CRON_JOBS=0` in the free package) |
| Backups & Logs | `backups` | `BackupsPanel.tsx` → `backups/BackupsManager.tsx` | Real | Create / restore (files, databases or all) / download (.tar) / delete backups (`/api/php/backups/*`) |
| Support Tickets | `support` | inside ClientDashboard | Real | Tickets stored in `site_kv admin_tickets`, answered from Admin → Support (`/api/client/tickets`, `/api/client/tickets/reply`) |
| Plans | `plans` | `PlansPanel.tsx` | Real | Same plans/prices as the public site (`/api/public/plans` + `/api/billing/config`); free usage counter; buttons open the wizard |
| Profile | `profile` | inside ClientDashboard | Real | Name / avatar (`/api/auth/update-profile`) |
| Account & Security | `security` | inside ClientDashboard | Real | Change password (`/api/auth/change-password`) |
| Login History | `login-history` | `LoginHistoryPanel.tsx` + `account/LoginHistoryList.tsx` | Real | Last sign-ins: time, method, result, IP, location, device (`/api/account/login-history`) |

## Behaviour details

- **Fast loading:** `src/lib/fastData.ts` caches GET answers per user in memory and shows them instantly while fresh
  data loads; spinners only after 400 ms (`useSlowFlag`).
- **Navigation without reload:** `src/lib/dashboardNav.ts` (`goToDashboardSection`) + `popstate`.
- **Session:** cookie `fhh_user_token` (7 days); the saved session in browser storage only speeds up the UI.
- **Inactive (paused) site:** shown as paused; signing in reactivates paused free sites automatically.
- **Hidden legacy UI** (flags in `ClientDashboard.tsx`): `SHOW_LEGACY_DOMAINS_UI`, `SHOW_LEGACY_DATABASES_UI`,
  `SHOW_LEGACY_FILE_MANAGER_UI`, `SHOW_LEGACY_PLANS_UI`, `SHOW_ACCOUNT_PLAN_CHIP`, `SHOW_LEGACY_OVERVIEW`,
  `SHOW_LEGACY_BACKUPS_UI` — all `false`. `USE_FILE_MANAGER_PRO = true`.
- `HostingCenterPanel`: `USE_LEGACY_SITE_PANELS = false`. `DomainsManagerPanel`: `USE_CREATE_WIZARD = true`,
  `SHOW_SITE_LIST = false`.

## Free plan limits as the user sees them

1 website, 5 GB SSD, PHP 8.4 + 1 MySQL database, free subdomain, 1 own domain, free SSL, File Manager + FTP, manual
backups (newest 2 kept), no email sending, no cron, no SSH, paused after inactivity (see
[14-backups-malware-inactivity-traffic.md](14-backups-malware-inactivity-traffic.md)).
