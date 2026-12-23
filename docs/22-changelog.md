# 22 — Changelog (all commits, oldest first)

Generated from `git log` on 23 Dec 2026. Use `git show <hash>` to see any change in detail.

## Timeline summary

| Date (2026) | Milestone |
|---|---|
| 1–2 Dec | Website created (Next.js + Worker + D1); security hardening; MOFH reseller integration built (later dropped) |
| 3 Dec | Static hosting on Cloudflare R2 (`sitelive365.com`); premium home page |
| 4 Dec | Contabo VPS node1 bought; Ubuntu hardened; HestiaCP installed; free package + isolation (PHP limits, SMTP block); server monitoring; Node API; PHP hosting live; clean dashboard/admin URLs; real MySQL + File Manager |
| 5 Dec | Blog SSR + SEO + AdSense support; Hosting Accounts list; Create Website wizard; all new sites on the VPS; plans model; payments (Cashfree, Razorpay, UPI, PayPal) |
| 6 Dec | Welcome email redesign, `fhb_` usernames; login history; malware scanning; inactivity policy + real-time traffic; backups; custom domains (Cloudflare for SaaS); FTP password change; captcha/HSTS/AI-bot protection; 50 blog drafts; File Manager Pro (+ responsive); plans from admin everywhere; legal pages; honest About/contact; INR + USD prices |
| 7 Dec | PHP 8.4 for new sites; provider/technology names removed from public pages |
| 15 Dec | Owner SSH key `fhh-owner` added to node1; access guide PDF |
| 16 Dec | Blog upgrade: 100 cover/diagram images, internal links, 20 posts published automatically by the v2 seed; homepage responsive fixes (pushed from another session) |
| 23 Dec | This documentation (`docs/`) |

## All commits

- `97afa4d` 2026-12-01 — Initial commit: Free Hosting Hub website
- `44f4899` 2026-12-01 — Upgrade enterprise mega-menu header, footer, and page polish
- `dc016fd` 2026-12-01 — Add interactive hero panel tabs, global edge architecture showcase, and premium UI polish
- `d6ac633` 2026-12-01 — Remove top utility bar, Client Area/Start Free pages, footer nameservers/guarantees, and domain info cards
- `04b6531` 2026-12-01 — Replace Knowledge Base with Blogs, add Google Sign-In to Login, and remove requested CTA/status/features/SSL pages
- `0870370` 2026-12-01 — Fit login card cleanly within single viewport without scrolling
- `06d244c` 2026-12-01 — Add responsive Admin Console (/admin) without altering existing code
- `3a53030` 2026-12-01 — Redesign Blogs page with editorial feed on left and Categories/Recent/Popular sidebar on right
- `a6be833` 2026-12-01 — Upgrade Admin Panel with full-height collapsible sidebar, dedicated topbar, and mobile-responsive cards
- `f626ec8` 2026-12-01 — Integrate TinyMCE Blog CMS, graphic Overview charts, advanced Users manager, and live Admin-to-site sync
- `b273111` 2026-12-01 — Add Blog URL slug support, enterprise Support Desk UI, Domains & SSL control center, and Audit Activity Log
- `2b8b0ce` 2026-12-01 — Add complete Free Hosting Service Settings Center (MOFH/cPanel, Quotas, SSL/Cloudflare, Auth/Billing, SMTP & Banners)
- `f797436` 2026-12-01 — Route setup.freehostinghub.com directly to Admin Console via Cloudflare Pages middleware and static fallback
- `a3ea3e6` 2026-12-01 — Add Cloudflare Worker edge router in wrangler.jsonc for setup.freehostinghub.com
- `db99f86` 2026-12-01 — Restrict Admin Console strictly to setup.freehostinghub.com and return 404 on other domains
- `7effb02` 2026-12-01 — Return 404 on /admin/ path even on setup.freehostinghub.com
- `97d8f50` 2026-12-01 — Fix Platform Growth & Telemetry hover layout shift fluctuation
- `77583ad` 2026-12-01 — Upgrade hero panel UI, user login auth flow, and premium admin login screen
- `32e66e8` 2026-12-01 — Authenticate Admin Console via Cloudflare edge variables and secrets
- `7d018b4` 2026-12-01 — Add smooth graphic animations and motion polish to homepage
- `b0a8139` 2026-12-01 — Remove Hosting and Tools & Guides from header; add Hostinger-style animated graphics
- `4110d32` 2026-12-01 — Add Cloudflare D1 backend database, auto-schema, and full admin/user API sync
- `99cbbda` 2026-12-01 — Verify Google OAuth tokens against Google APIs and sync cluster state to D1
- `a130605` 2026-12-01 — Harden client runtime, prevent stale HTML chunks, and add ChunkLoadError recovery
- `c7782ea` 2026-12-01 — Remove Google modal dialog, add direct Google OAuth edge routes, and enable keep_vars
- `f9df1ce` 2026-12-01 — Bind Cloudflare D1 database (free-hosting-hub-db) permanently in wrangler.jsonc
- `9d49cea` 2026-12-01 — Add OTP email verification, magic link verify, and 2-step forgot password via Resend/Brevo
- `5c0dea7` 2026-12-01 — Enable native Cloudflare Workers send_email (EMAIL) binding without 3rd-party services
- `f8b73c6` 2026-12-01 — Fix Cloudflare EmailAddress name field requirement on send_email
- `112465f` 2026-12-01 — Center Verify Email CTA, rename button to Verify Email, and send Account Active confirmation email
- `6dedb32` 2026-12-01 — Add professional D1-backed client hosting dashboard
- `4348302` 2026-12-01 — Remove duplicate handleClientWorkspaceApi declaration in edge workers
- `81e022c` 2026-12-01 — Refine client dashboard: remove hero & sidebar badge, add Plans menu, disable auto subdomain, upgrade File Manager & Support UI
- `0c1cd2b` 2026-12-01 — Safely remove demo user account, seeding, and D1/localStorage demo data
- `b6f8dc9` 2026-12-02 — Add 3-step OTP password reset with locked email, /dashboard redirect route, and auth-aware Header
- `e82cace` 2026-12-02 — Add mobile-responsive Footer, User Profile, enhanced Security Center, Emails, Cron Jobs, and Backups in dashboard
- `1ea7878` 2026-12-02 — Fix dark footer logo contrast with inverted prop and replace mobile Client Login with Login and Sign Up buttons
- `57f1ed6` 2026-12-02 — Add Terms & Privacy checkbox on signup and conditional Add New Domain / Subdomain view in dashboard
- `fdebb2d` 2026-12-02 — Remove Primary Domain display from Profile and clean legacy primary domains for old and new users
- `7405e1a` 2026-12-02 — Security hardening and bug fixes for auth, workspace, tickets and admin
- `e500549` 2026-12-02 — Add MyOwnFreeHost (MOFH) hosting account provisioning
- `d2b08e3` 2026-12-02 — Remove demo data from admin console and database
- `2a4ee80` 2026-12-02 — Admin users: registration date/time, Google avatars, no primary domain
- `02de22c` 2026-12-02 — Admin: full user details popup
- `7f840b7` 2026-12-03 — Fix pre-registration account hijack and verification-off login mismatch
- `43d3494` 2026-12-03 — Add static website hosting on Cloudflare R2 (HTML/CSS/JS)
- `2ed8893` 2026-12-03 — Homepage: describe the free static website hosting offer
- `aaed8fa` 2026-12-03 — Footer, Free Hosting and Pricing pages: match the static hosting offer
- `e64e7b8` 2026-12-04 — Homepage: premium responsive redesign
- `06e1d29` 2026-12-04 — Add hosting server health monitoring (admin Servers tab + agent)
- `24c9a21` 2026-12-04 — Static hosting: attach R2 bucket and use sitelive365.com
- `b99d762` 2026-12-04 — Client dashboard: merge Static Websites into Hosting Accounts
- `40ce34b` 2026-12-04 — Static hosting: premium one-screen welcome page for new sites
- `0375082` 2026-12-04 — Add PHP & WordPress hosting on HestiaCP nodes
- `dbe1483` 2026-12-04 — Client dashboard: show the open section in the URL
- `a422794` 2026-12-04 — Admin console: show the open section in the URL
- `7efaf7e` 2026-12-04 — Clean section URLs for admin console and client dashboard
- `59af7dd` 2026-12-04 — Dashboard: create websites in Websites & Domains, manage in Hosting
- `6860beb` 2026-12-04 — Hosting Accounts: show all websites in one list
- `4809a08` 2026-12-04 — Add FHH Panel customer control panel at panel.freehostinghub.com
- `e74b252` 2026-12-04 — Remove FHH Panel (revert 4809a08)
- `a246f3a` 2026-12-04 — Dashboard: real MySQL Databases (phpMyAdmin) and File Manager
- `08a1953` 2026-12-04 — Speed: faster cold starts and no loading spinners on normal networks
- `33b4c06` 2026-12-05 — Blog: server-rendered pages, SEO fields and AdSense setup
- `416303b` 2026-12-05 — Blog: hide read time and counts, thumbnails, real view counting
- `5308883` 2026-12-05 — Blog: remove demo posts and Copy Post Link; homepage tech logos
- `1cdb20f` 2026-12-05 — Hosting Accounts: centred welcome card when the user has no website
- `2da1917` 2026-12-05 — Dashboard: real website count badge; simpler welcome card
- `db48c19` 2026-12-05 — New websites: "Your website is ready!" welcome page
- `abfae27` 2026-12-05 — Hosting Accounts: premium list, FTP login only, WordPress install off
- `b53a927` 2026-12-05 — Create Website wizard: address -> plan -> create, all on the hosting server
- `41d4c18` 2026-12-05 — Plans per website; Domains page create-only; no account plan
- `2db3e7d` 2026-12-05 — Payments: paid plans with Cashfree (India) and PayPal (international)
- `7b93938` 2026-12-05 — Admin: "Payment Methods" and separate "Orders & Subscriptions"
- `97e2a44` 2026-12-05 — Payments: Razorpay, direct UPI, and clear readiness in the admin
- `ac0dcbe` 2026-12-05 — Hosting accounts: welcome email, unique readable usernames
- `2d2c416` 2026-12-05 — Premium welcome email, fhb_ hosting usernames without "ftp" at the end
- `61b7f6f` 2026-12-05 — Welcome email: readable colours in Gmail, Outlook and dark mode
- `97f2b83` 2026-12-05 — Login history for users and admin
- `157e9ca` 2026-12-05 — Malware scanner, Node API v5 (TLS handshake fix)
- `86eded0` 2026-12-05 — Real-time website traffic, account activity and inactivity policy
- `9fb265b` 2026-12-06 — Real backups, custom domains for PHP websites, real overviews, honest pages
- `02c28ce` 2026-12-06 — Homepage meta title and description: PHP & MySQL hosting
- `9d1c3f4` 2026-12-06 — Change the hosting (= FTP) password: generate or choose your own
- `cac1e8e` 2026-12-06 — Security & bots: captcha from the admin panel, captcha on sign-in and website creation, HSTS, AI crawlers blocked on hosted websites
- `84b1376` 2026-12-06 — Blog: 50 original guides added once as drafts
- `4991baa` 2026-12-06 — File Manager Pro: full web file manager for PHP websites
- `3bb227a` 2026-12-06 — File Manager Pro: responsive layout on every screen size
- `81cb815` 2026-12-06 — Plans: same prices and features everywhere, from Admin → Payments
- `3e076c3` 2026-12-06 — Legal pages: full Terms, Privacy, Refund, Cookie, Acceptable Use and Copyright policies
- `195e38e` 2026-12-06 — Honest About page, contact form errors and wording
- `4f3e91e` 2026-12-06 — Hide footer badges and the side menu of legal pages
- `086f5ea` 2026-12-06 — Prices in INR and USD, set from the admin panel
- `f664d7c` 2026-12-07 — Website text: new websites run PHP 8.4
- `7781841` 2026-12-07 — PHP 8.4 text on the blogs page, welcome message of new websites and the Laravel app badge
- `8c07ea2` 2026-12-07 — Do not show the technology and providers behind the service
- `41db66e` 2026-12-16 — Blog: add 100 custom cover & diagram images, upgrade 50 guides with internal links, E-E-A-T and safe publishing
- `642356c` 2026-12-16 — Blog: render cover image previews in admin SEO panel, client blog router, and fix SSR cover aspect ratio
- `8dd8277` 2026-12-16 — Blog: upgrade all 50 cover images to text-free 3D glassmorphic editorial artwork
- `e20af3f` 2026-12-16 — Blog: replace 43 generic covers with custom topic-specific UI mockup covers
- `0fc3c47` 2026-12-16 — UI: fix homepage responsive edge cases across mobile, tablet, and laptop
