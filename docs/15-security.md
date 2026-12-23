# 15 — Security

## Website and accounts

| Measure | Details |
|---|---|
| Passwords | PBKDF2-SHA256, 100 000 iterations, random 16-byte salt per user |
| Sessions | Signed cookies `fhh_user_token` (HttpOnly, Secure, SameSite=Lax, 7 days) and `fhh_admin_token`. Password change/reset invalidates old sessions (password version `pv` in the token) |
| Session signing key | From `ADMIN_SESSION_SECRET` / `USER_SESSION_SECRET` / `ADMIN_PASSWORD`, else a random secret in D1 — never a hard-coded key (the repo is public) |
| Email verification | OTP codes hashed in `email_tokens`, max 5 attempts, expiry; `email_proven` blocks the "pre-register someone else's email" hijack |
| Google sign-in | OAuth with a `fhh_oauth_state` cookie (10 min) against forged callbacks |
| Rate limits | Per IP / email / user buckets in `rate_limits` (login, OTP, forgot password, contact, create site, credentials, file manager, billing, node reports, …) → HTTP 429 |
| Captcha | Cloudflare Turnstile on sign up, password reset, contact; optional on sign in and create website; checkout. Keys in Admin → Security & Bots (secret encrypted). **Not active until keys are saved** |
| Admin | Separate host `setup.freehostinghub.com`; all admin APIs 404 on other hosts; admin cookie required; `AdminHostGuard` allows only known section paths |
| Secrets at rest | AES-GCM (`encryptSecretValue`) for gateway secrets, captcha secret, node API secrets, FTP/DB passwords |
| Payments | Prices from server settings only; payment counted only after gateway confirmation with matching amount/currency; orders fulfilled once (state machine in single SQL updates); webhook signatures checked |
| Headers | HSTS (1 year; `includeSubDomains` on freehostinghub.com) when enabled; `x-content-type-options: nosniff`; `referrer-policy: strict-origin-when-cross-origin` on site responses; `no-store` on APIs |
| AI crawlers | Optional 403 for AI crawler user agents (GPTBot, ChatGPT-User, CCBot, ClaudeBot, PerplexityBot, Bytespider, Amazonbot, …) on user websites (Admin → Security & Bots) |
| Abuse prevention | Reserved subdomain names, 1 free site per person, malware scanning, inactivity deletion, SMTP blocked |
| Contact form | Captcha + rate limit; sender email marked unverified unless signed in |
| Blog HTML | Sanitised before saving/serving (regex sanitizer — a known weak point, see pending list) |

## Hosting server (node1)

| Measure | Details |
|---|---|
| SSH | Key only, no passwords, root by key only, `MaxAuthTries 3`, fail2ban `ssh-iptables` + `recidive` |
| Firewall | Default DROP; open 22, 80/443, 21 + 12000–12100, 8443; Hestia 8083 only from 127.0.0.1; MySQL closed |
| Hestia API | `API_ALLOWED_IP=127.0.0.1` |
| Node API | HMAC-SHA256 + timestamp ±120 s + one-time nonce; fixed operations; strict input regexes; never touches system users; no shell |
| Site isolation | One Linux user per site; PHP-FPM pool per site running as that user; `open_basedir` limited to the site, private and tmp folders; dangerous functions disabled (`exec`, `shell_exec`, `system`, `proc_open`, `popen`, `pcntl_*`, `posix_*`, `dl`, `show_source`, `mail`); `nologin` shell |
| Resource limits | Per pool: `max_children=3`, 128 MB, 30 s; per PHP version: CPU 400 %, RAM 6–7 GB caps; disk quota 5 GB |
| Email abuse | Outgoing SMTP (25/465/587/2525) rejected for UID ≥ 1000 (nftables `inet fhh_egress`); `mail()` disabled |
| FTP | TLS required, chroot, no writable chroot |
| File manager | Runs as the site user (`setpriv`), `O_NOFOLLOW` path walking, no symlink following, archive extraction skips `..`/absolute/links, size and entry limits |
| Malware | ClamAV + maldet real-time + weekly; quarantine |
| Updates | `unattended-upgrades` daily; Hestia updated through its package (1.10.11) |
| Brand protection | No server DNS/certificates on `freehostinghub.com`; servers on `fhhubs.com` |

## Known open items (from the security review of 2026-12-03)

- Support tickets are one JSON value in `site_kv` (race / size limit).
- Encryption and session keys depend on `ADMIN_SESSION_SECRET` / `ADMIN_PASSWORD` (rotate carefully).
- Admin login uses a global rate limit (possible lock-out by others).
- Blog HTML sanitizer is regex-based.
- Draft blog posts are readable through `/api/site/store` (noindex).
- The repository is public (planned to be made private); never commit secrets.
- A GitHub token was shared in chat several times — it should be revoked and replaced.
