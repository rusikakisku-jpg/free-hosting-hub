# 23 — Pending work, owner actions, known issues and ideas

Status as of 23 Dec 2026.

## Owner actions needed

| # | Action | Where |
|---|---|---|
| 1 | Create a Cloudflare **Turnstile** widget (hostnames `freehostinghub.com`, `setup.freehostinghub.com`) and save site key + secret, turn captcha on, Test | Admin → Security & Bots |
| 2 | Fill legal facts: legal name, postal address, courts city, Grievance Officer name | `src/config/legal.ts` |
| 3 | Make sure `support@`, `abuse@`, `billing@freehostinghub.com` mailboxes receive mail | Email provider / Cloudflare Email Routing |
| 4 | Payment gateway keys (Cashfree / Razorpay / PayPal Business) → Test → switch Payments on | Admin → Payment Methods |
| 5 | AdSense publisher id (if AdSense is approved) | Admin → Blogs CMS |
| 6 | Publish remaining 30 blog drafts gradually (with cover images) | Admin → Blogs CMS |
| 7 | **Revoke the GitHub token** that was shared in chat; create a new one only when needed | GitHub → Settings → Developer settings |
| 8 | Make this repository **private** | GitHub → repo Settings → Danger zone |
| 9 | Test custom domain flow end-to-end with a real domain | Dashboard → Hosting Accounts → Domains |
| 10 | Decide whether the 2 older sites move from PHP 8.3 to 8.4 | Hestia (backend template) |

## Still demo / not implemented

- Dashboard: **1-Click Apps** (WordPress install switched off), **Email & Forwarders**, **Cron Jobs**.
- Public: **Domain Checker** custom-domain lookup (subdomain check is real).
- Admin: **Domains & SSL**, **Hosting Accounts (MOFH)**, **Plans & Quotas** (old, not used on the site), several
  toggles in Settings (CageFS, auto-suspend, disposable emails …).
- Self-service account deletion (done on request).
- Off-site backups (backups are on node1 only).

## Known limits / risks

| Item | Details / idea |
|---|---|
| DNS record limit | `sitelive365.com` free zone allows 200 records → ~195 PHP sites. Fix: wildcard `*` A record to node1 (proxied) and stop creating one record per site (the Worker already routes by host) |
| Custom hostnames cost | 100 free in Cloudflare for SaaS, then ~$0.10/month each; consider custom domains only for paid plans |
| Single server | All sites and backups on node1; add off-site backups (R2) and a second node for growth; NVMe node for paid plans |
| Backups same server | A server failure can lose both site and backup |
| Security review leftovers | Tickets stored as one KV JSON (race/size), admin login global rate limit (lock-out), regex blog sanitizer, drafts readable via `/api/site/store`, keys derived from `ADMIN_SESSION_SECRET`/`ADMIN_PASSWORD` |
| PHP 8.2 | Security support ends 31 Dec 2026 — no site uses it; can be removed from node1 later |
| PHP 8.6 | Very new (8.6.0); offer to users only after a few patch releases |
| Static R2 hosting | Old sites still served; creation off |
| Repository public | Contains code and these docs (no secret values) |

## Ideas discussed (not started)

- Users choose PHP version (8.3 / 8.4 / 8.5) from the dashboard.
- Wildcard DNS + fallback (see above).
- "Use my own domain" option directly in Create Website.
- New plans (e.g. Mini ₹29, Business ₹299), free storage 1–2 GB for new users, custom domain only on paid plans.
- Re-enable 1-click WordPress, website builder, domain reselling.
- WordPress login protection (fail2ban rules), Cloudflare WAF rules.
- Real Domain Checker lookups.
- Email, cron and PHP-version settings inside our dashboard (instead of exposing the Hestia panel).
