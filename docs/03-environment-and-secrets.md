# 03 — Environment, bindings and secrets

**Only names are listed. Values live in Cloudflare (Workers → free-hosting-hub → Settings → Variables and
Secrets), in the admin panel (stored encrypted in D1), or on node1 (files readable only by root).**

## Cloudflare bindings (`wrangler.jsonc`)

| Binding | Type | Value |
|---|---|---|
| `DB` | D1 database | `free-hosting-hub-db` |
| `SITES_BUCKET` | R2 bucket | `freehostinghub-sites` |
| `ASSETS` | Static assets | `./out` (Next.js export), `run_worker_first: true`, 404 page handling |
| `EMAIL` | send_email | Cloudflare email sending binding |
| Cron | trigger | `*/5 * * * *` |

`keep_vars: true` keeps dashboard-set variables on deploy.

## Worker variables and secrets

| Name | Required | Purpose |
|---|---|---|
| `ADMIN_EMAIL` | yes | Admin panel login email; also default alert address |
| `ADMIN_PASSWORD` | yes | Admin panel login password |
| `ADMIN_SESSION_SECRET` | yes | Signs admin sessions; part of keys for encryption and visitor hashing |
| `USER_SESSION_SECRET` | optional | User sessions are signed with the first set of `ADMIN_SESSION_SECRET`, `USER_SESSION_SECRET`, `ADMIN_PASSWORD`; if none is set, a random secret stored in D1 (`app_secrets`) is used |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | for Google login | Sign in with Google (OAuth) |
| `RESEND_API_KEY` | one email option | Email delivery through Resend |
| `BREVO_API_KEY` | alt. email option | Email delivery through Brevo |
| `EMAIL_FROM` | optional | Sender address for emails |
| `ALERT_EMAIL` | optional | Where server-down and security alerts go (else `ADMIN_EMAIL`) |
| `MAIN_SITE_URL` | optional | Main site URL used in emails / links |
| `TURNSTILE_SECRET_KEY` | optional | Captcha secret; if not set, the secret saved in Admin → Security & Bots is used |
| `CF_DNS_API_TOKEN`, `CF_DNS_ZONE_ID` | for PHP sites | Create/delete the A record of each PHP site in `sitelive365.com` |
| `CF_SAAS_API_TOKEN`, `CF_SAAS_ZONE_ID` | for custom domains | Cloudflare for SaaS custom hostnames |
| `STATIC_SITE_DOMAINS` | yes | `sitelive365.com` (domain(s) for user sites) |
| `STATIC_CNAME_TARGET` | optional | CNAME target shown for old static custom domains |
| `PHP_MAX_SITES` | optional (default 1) | Free PHP websites per user |
| `STATIC_MAX_SITES` (3), `STATIC_MAX_MB` (100), `STATIC_MAX_FILE_MB` (10), `STATIC_MAX_FILES_PER_SITE` (2000), `STATIC_MAX_CUSTOM_DOMAINS` (3) | optional | Limits of old static hosting |
| `MOFH_API_URL`, `MOFH_API_USERNAME`, `MOFH_API_PASSWORD`, `MOFH_PLAN`, `MOFH_PROXY_SECRET`, `MOFH_CALLBACK_SECRET` | not used now | MyOwnFreeHost reseller integration (built, switched off) |
| `SEND_EMAIL` | optional | Alternative name for the email binding |

## Secrets saved through the admin panel (encrypted in D1)

| Where in admin | Stored as |
|---|---|
| Payments → Cashfree secret, Razorpay key secret + webhook secret, PayPal secret | `site_kv billing_settings` (`secretEnc` fields, encrypted) |
| Security & Bots → Turnstile secret | `site_kv turnstile_secret` (encrypted) |
| Servers → Node API secret (per node) | `nodes.api_secret_enc` (encrypted) |
| Node health token | `nodes` (SHA-256 hash only) |
| FTP / database passwords of user sites | `php_sites.ftp_pass_enc`, `php_db_passwords.pass_enc` (encrypted) |

Encryption is AES-GCM with a key derived from the first set of `ADMIN_SESSION_SECRET`, `USER_SESSION_SECRET`,
`ADMIN_PASSWORD` (or the stored random secret). **Changing that secret makes all encrypted values unreadable** (payment
secrets, captcha secret, node API secrets, FTP/database passwords would have to be entered or reset again), and signs
out every user and admin.

## Secrets on node1 (root only)

| File | Content |
|---|---|
| `/etc/fhh/node-api.secret` | HMAC secret shared with the Worker (same value as the node's API secret in admin) |
| `/etc/fhh/agent.env` | Node id, report URL and health token of the `fhh-agent` |
| `/root/fhh/hestia-admin.txt` | HestiaCP admin (`fhhadmin`) password |
| `/root/.ssh/authorized_keys` | SSH public keys: `fhh-owner` (owner) and `fhh-admin` (assistant) |
| `/usr/local/hestia/ssl/` | Server certificate + key (Let's Encrypt) |

## Where SSH private keys live

- `fhh-owner` — given to the owner as a password-protected PDF (Dec 2026). Not stored in the repo.
- `fhh-admin` — on the assistant's workspace (`~/.ssh/fhh_node1_ed25519`), used to set up and maintain the server.
