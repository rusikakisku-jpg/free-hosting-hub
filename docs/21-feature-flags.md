# 21 — Feature flags (on/off switches in code)

Changing a flag = edit the value, build, push. Old code behind a `false` flag is kept on purpose (owner rule: never
delete existing code).

## Backend (`worker.js` + `functions/_middleware.js`)

| Flag | Value | Effect |
|---|---|---|
| `BLOG_SSR_ENABLED` | `true` | Worker serves server-rendered blog pages, RSS and blog sitemap |
| `PHP_WORDPRESS_INSTALL_ENABLED` | `false` | `/api/php/wordpress` returns 403 (1-click WordPress off) |
| `STATIC_NEW_SITES_ENABLED` | `false` | `/api/sites/create` returns 403 (new static R2 sites off; all new sites are PHP) |
| `PAID_PLANS_ENABLED` | `false` | Direct `/api/php/create` with a paid plan returns 402 (paid sites are created through checkout) |
| Env `PHP_MAX_SITES` | 1 | Free PHP sites per user |

## Frontend config (`src/config/features.ts`)

| Flag | Value | Effect |
|---|---|---|
| `WORDPRESS_INSTALL_ENABLED` | `false` | Hides the 1-click WordPress install button |
| `PAYMENTS_ENABLED` | `false` | Old switch; paid plans are enabled at runtime by Admin → Payments (on + gateway ready) |

## Frontend components

| File | Flag | Value | Effect |
|---|---|---|---|
| `components/Footer.tsx` | `SHOW_FOOTER_BADGES` | false | Hides Free SSL / Zero Forced Ads / support email badges |
| `components/legal/LegalLayout.tsx` | `SHOW_SIDE_NAV` | false | Hides "On this page" + "All policies" boxes |
| `components/home/HostingHomePage.tsx` | `USE_LIVE_PLANS` | true | Pricing cards from admin (false = old fixed cards) |
| `components/pages/HostingPlansPage.tsx` | `USE_LIVE_PLANS` | true | Same on the Pricing page |
| `components/client/PlansPanel.tsx` | `USE_LIVE_PLANS` | true | Same in Dashboard → Plans |
| `components/client/CreateWebsiteWizard.tsx` | `USE_LIVE_PLANS` | true | Same in Create Website |
| `components/client/CreateWebsiteWizard.tsx` | `SHOW_LIMIT_SCREEN_FIRST` | false | Old "limit reached" first screen |
| `components/client/ClientDashboard.tsx` | `USE_FILE_MANAGER_PRO` | true | File Manager Pro (false = old FileManagerPanel) |
| `components/client/ClientDashboard.tsx` | `SHOW_LEGACY_DOMAINS_UI`, `SHOW_LEGACY_DATABASES_UI`, `SHOW_LEGACY_FILE_MANAGER_UI`, `SHOW_LEGACY_PLANS_UI`, `SHOW_ACCOUNT_PLAN_CHIP`, `SHOW_LEGACY_OVERVIEW`, `SHOW_LEGACY_BACKUPS_UI` | false | Old demo sections hidden |
| `components/client/HostingCenterPanel.tsx` | `USE_LEGACY_SITE_PANELS` | false | Old separate static/PHP panels |
| `components/client/DomainsManagerPanel.tsx` | `USE_CREATE_WIZARD` | true | Create Website wizard |
| `components/client/DomainsManagerPanel.tsx` | `SHOW_SITE_LIST` | false | Site list on the Domains page (list lives in Hosting Accounts) |
| `components/admin/AdminDashboard.tsx` | `SHOW_LEGACY_ADMIN_OVERVIEW` | false | Old admin overview |
| `app/blogs/page.tsx` | `SHOW_READ_TIME`, `SHOW_READ_COUNTS`, `SHOW_CATEGORY_COUNTS`, `SHOW_BACK_BUTTON`, `SHOW_COPY_LINK` | false | Blog list display options |
| `lib/siteStore.ts` | `INCLUDE_DEMO_BLOG_POSTS` | false | Old demo blog posts |

## Runtime switches (admin panel, no code change)

| Switch | Where |
|---|---|
| Payments on/off, gateways, grace days | Admin → Payment Methods |
| Paid plan available / prices / limits | Admin → Payment Methods → Paid plans & prices |
| Price currency INR / USD / both | Admin → Payment Methods → Prices on the website |
| Captcha per form, HSTS, block AI crawlers | Admin → Security & Bots |
| Inactivity policy on/off and days | Admin → User Activity |
| AdSense on/off + publisher id | Admin → Blogs CMS |
| Brand name, tagline, support email | Admin → Settings |
