# 04 — Public website pages

The public site is a Next.js 14 app (`src/app/`) exported as static HTML (`next build` → `out/`). The Worker serves
it and adds headers, AdSense code, server-rendered blog pages and clean URLs.

## Live pages

| URL | Rendered by | Notes |
|---|---|---|
| `/` | `src/components/home/HostingHomePage.tsx` | Home: hero, features, how it works, pricing (`PlanCards`, live from admin), FAQ |
| `/free-hosting/` | `src/components/pages/FreePhpHostingPage.tsx` | Free plan facts (1 website, 5 GB, PHP 8.4 + 1 DB, subdomain, own domain, SSL, no ads), what is allowed/blocked |
| `/premium-hosting/` | `src/components/pages/HostingPlansPage.tsx` | Pricing page: `PlanCards` (Free + paid plans from admin, ₹/$ switch) |
| `/domain-checker/` | `src/components/DomainCheckerWidget.tsx` | Subdomain checker (real check for `*.sitelive365.com`); custom-domain lookup is a demo |
| `/blogs/` | `src/app/blogs/page.tsx` + Worker SSR | Blog list; when D1 has published posts the Worker serves server-rendered `/blogs/`, `/blogs/<slug>/`, categories, RSS |
| `/about/` | `src/components/legal/AboutContent.tsx` | Honest about page (no tech/provider names) |
| `/contact/` | `src/app/contact/page.tsx` | Contact form → `/api/contact` → admin Support tickets; shows an error if sending fails |
| `/login/` | `src/app/login/page.tsx` | Sign in / sign up / Google / OTP verification / password reset, captcha when enabled |
| `/dashboard/…` | `src/app/dashboard/page.tsx` → `ClientDashboard.tsx` | Client dashboard (see [05-client-dashboard.md](05-client-dashboard.md)) |
| `/terms/`, `/privacy/`, `/refund-policy/`, `/cookie-policy/`, `/abuse/`, `/copyright/` | `src/components/legal/*Content.tsx` | Legal pages (see [18-legal-pages.md](18-legal-pages.md)) |
| `setup.freehostinghub.com/…` | `src/app/admin/page.tsx` → `AdminHostGuard` → `AdminDashboard` | Admin panel (see [06-admin-panel.md](06-admin-panel.md)) |

## Kept for rollback (not shown)

Each page file keeps its previous versions as functions marked with `void X;` so nothing was deleted:

| File | Old versions kept |
|---|---|
| `src/app/page.tsx` | `LegacyHomePage`, `StaticHomePage`, `PremiumHomePage` (contain old claims like 99.9% uptime, 400+ apps — not live) |
| `src/app/premium-hosting/page.tsx` | `LegacyPremiumHostingPage`, `PremiumComingSoonPage` |
| `src/app/free-hosting/page.tsx` | `LegacyFreeHostingPage`, `FreeStaticHostingPage` |
| `src/app/terms|privacy|abuse|about/page.tsx` | `LegacyTermsPage`, `LegacyPrivacyPage`, `LegacyAbusePage`, `LegacyAboutPage` |
| Components | `GlobalEdgeSection`, `HeroPanelPreview`, `HostingerGraphicShowcase`, `PlansGrid` (only used by legacy pages) |

To bring one back, change the `export default` at the end of the page file.

## Shared parts

| Component | Role |
|---|---|
| `Navbar.tsx` | Top menu: Pricing, Blogs, About, Login / Dashboard; theme switch |
| `Footer.tsx` | Brand text, Hosting / Resources / Legal & Trust columns (incl. Refund, Cookie, Copyright). Badges (Free SSL, Zero Forced Ads, support email) hidden by `SHOW_FOOTER_BADGES = false` |
| `ThemeProvider.tsx` | Light/dark mode (`fhh-theme` in local storage) |
| `PageHeader.tsx` | Header block with breadcrumb |
| `TurnstileWidget.tsx` | Captcha widget used on login, contact, create website, checkout |
| `plans/PlanCards.tsx` | Pricing cards used on Home and Pricing (data from `/api/public/plans`) |
| `legal/LegalLayout.tsx` | Layout of legal pages (side menu hidden by `SHOW_SIDE_NAV = false`) |
| `src/config/site.ts` | Brand name, description, support/abuse/billing emails, nav links |
| `src/config/legal.ts` | Facts used by legal pages (legal name, address, court city, grievance officer — to be filled) |
| `src/lib/siteStore.ts` | Loads `/api/site/store` (admin settings, legacy plans, blog posts) for public pages |

## SEO

- Page titles/descriptions in each `page.tsx` `metadata` (and `layout.tsx` defaults).
- `public/sitemap.xml` lists all public pages; the Worker serves `/sitemap.xml` with published blog posts added.
- `robots.txt`, `ads.txt` (from AdSense settings) served by the Worker.
- Blog SEO fields per post (meta title/description/keywords) in `blog_seo` — see [17-blog-seo-adsense.md](17-blog-seo-adsense.md).

## Content rules (owner decisions)

- Only true statements (no uptime %, no "unlimited", no fake plans or reviews).
- No technology or provider names on public pages (Cloudflare, HestiaCP, D1, Contabo…). Privacy/Cookie policy describe
  providers by role; Google and payment companies stay named (users see them anyway; AdSense requires it).
- Prices and plan features must come from Admin → Payments (never hard-coded) — see
  [13-plans-billing-payments.md](13-plans-billing-payments.md).
- PHP version shown on the site: **8.4** (new websites).
