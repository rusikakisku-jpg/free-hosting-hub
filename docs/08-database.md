# 08 — Database (Cloudflare D1 `free-hosting-hub-db`)

Tables are created automatically by the Worker on first use (`CREATE TABLE IF NOT EXISTS`, plus `ALTER TABLE … ADD
COLUMN` migrations). `db/schema.sql` is only an early reference. To look at live data use Cloudflare dashboard →
D1 → `free-hosting-hub-db` → Console (SQL).

## Tables by area

| Area | Tables |
|---|---|
| Users & auth | `auth_users`, `email_tokens`, `app_secrets`, `rate_limits`, `login_history`, `user_activity`, `client_workspaces` |
| PHP hosting | `php_sites`, `php_db_passwords`, `php_site_domains`, `nodes`, `node_metrics`, `malware_detections` |
| Old static hosting | `static_sites`, `static_site_domains`, `domain_claims` |
| MOFH (not used) | `hosting_accounts` |
| Billing | `billing_orders`, `billing_subscriptions` |
| Traffic | `site_traffic_daily`, `site_traffic_visitors`, `site_traffic_minute`, `site_traffic_live`, `site_traffic_country`, `site_traffic_page` |
| Blog | `blog_posts`, `blog_seo`, `blog_meta`, `blog_views` |
| Settings | `site_kv` (JSON values by key, see below) |

## Important columns explained

- `php_sites.status`: `creating` → `active`; `inactive` (paused for inactivity), `suspended` (admin / unpaid plan),
  `failed` (creation failed). Deleted sites are removed from the table. `hestia_user` = Linux/Hestia user on the node (`fhb_` + 6 chars). `host` = `<name>.sitelive365.com`.
  `plan` = `free` or a paid plan id; `subscription_id` links a paid site to its subscription. FTP password stored
  encrypted (`ftp_pass_enc`).
- `nodes.api_url` = `https://node1.fhhubs.com:8443/_fhh/api`, `api_secret_enc` = encrypted HMAC secret, health token
  stored as SHA-256 hash.
- `auth_users.email_verified` (OTP done), `email_proven` (email ownership proven; blocks pre-registration hijack).
- `login_history` keeps 180 days. `site_traffic_visitors` / `site_traffic_country` keep ~95 days; minute data 2 days;
  live data 1 hour.
- `billing_orders.status`: `created` → `paid` → `fulfilled` (single SQL updates so an order is fulfilled once);
  manual UPI orders wait for admin confirmation.

## All tables and columns

### app_secrets
- `name TEXT PRIMARY KEY`
- `value TEXT NOT NULL`
- `created_at TEXT NOT NULL`

### auth_users
- `id TEXT PRIMARY KEY`
- `name TEXT NOT NULL`
- `email TEXT NOT NULL UNIQUE`
- `password_hash TEXT NOT NULL`
- `domain TEXT NOT NULL`
- `plan TEXT NOT NULL DEFAULT 'Free Forever'`
- `provider TEXT NOT NULL DEFAULT 'email'`
- `status TEXT NOT NULL DEFAULT 'active'`
- `email_verified INTEGER NOT NULL DEFAULT 1`
- `created_at TEXT NOT NULL`
- added later: `avatar_url TEXT NOT NULL DEFAULT`, `email_proven INTEGER NOT NULL DEFAULT 1`, `email_verified INTEGER NOT NULL DEFAULT 1`

### billing_orders
- `id TEXT PRIMARY KEY`
- `email TEXT NOT NULL`
- `kind TEXT NOT NULL`
- `plan TEXT NOT NULL`
- `months INTEGER NOT NULL`
- `gateway TEXT NOT NULL`
- `currency TEXT NOT NULL`
- `amount TEXT NOT NULL`
- `host TEXT NOT NULL DEFAULT ''`
- `subscription_id TEXT NOT NULL DEFAULT ''`
- `status TEXT NOT NULL DEFAULT 'created'`
- `gateway_order_id TEXT NOT NULL DEFAULT ''`
- `payment_ref TEXT NOT NULL DEFAULT ''`
- `error TEXT NOT NULL DEFAULT ''`
- `created_at TEXT NOT NULL`
- `updated_at TEXT NOT NULL`
- `paid_at TEXT NOT NULL DEFAULT ''`
- added later: `gateway_payment_id TEXT NOT NULL DEFAULT`

### billing_subscriptions
- `id TEXT PRIMARY KEY`
- `email TEXT NOT NULL`
- `plan TEXT NOT NULL`
- `sites_allowed INTEGER NOT NULL`
- `disk_mb INTEGER NOT NULL`
- `databases INTEGER NOT NULL`
- `starts_at TEXT NOT NULL`
- `expires_at TEXT NOT NULL`
- `status TEXT NOT NULL DEFAULT 'active'`
- `order_id TEXT NOT NULL DEFAULT ''`
- `created_at TEXT NOT NULL`
- `updated_at TEXT NOT NULL`

### blog_meta
- `post_id TEXT PRIMARY KEY`
- `content_hash TEXT NOT NULL`
- `first_published_at TEXT NOT NULL`
- `modified_at TEXT NOT NULL`

### blog_posts
- `id TEXT PRIMARY KEY`
- `slug TEXT NOT NULL UNIQUE`
- `title TEXT NOT NULL`
- `category TEXT NOT NULL`
- `read_time TEXT NOT NULL`
- `author TEXT NOT NULL`
- `published_at TEXT NOT NULL`
- `status TEXT NOT NULL DEFAULT 'published'`
- `views INTEGER NOT NULL DEFAULT 0`
- `gradient TEXT NOT NULL`
- `summary TEXT NOT NULL`
- `content_html TEXT NOT NULL`
- `steps_json TEXT`
- `sort_order INTEGER NOT NULL DEFAULT 0`
- `updated_at TEXT NOT NULL`

### blog_seo
- `post_id TEXT PRIMARY KEY`
- `meta_title TEXT NOT NULL DEFAULT ''`
- `meta_description TEXT NOT NULL DEFAULT ''`
- `keywords TEXT NOT NULL DEFAULT ''`
- `cover_image TEXT NOT NULL DEFAULT ''`
- `cover_alt TEXT NOT NULL DEFAULT ''`
- `noindex INTEGER NOT NULL DEFAULT 0`
- `updated_at TEXT NOT NULL`

### blog_views
- `slug TEXT PRIMARY KEY`
- `views INTEGER NOT NULL DEFAULT 0`
- `updated_at TEXT NOT NULL`

### client_workspaces
- `email TEXT PRIMARY KEY`
- `data_json TEXT NOT NULL`
- `updated_at TEXT NOT NULL`

### domain_claims
- `domain TEXT PRIMARY KEY`
- `email TEXT NOT NULL`
- `created_at TEXT NOT NULL`

### email_tokens
- `id TEXT PRIMARY KEY`
- `email TEXT NOT NULL`
- `purpose TEXT NOT NULL`
- `code_hash TEXT NOT NULL`
- `expires_at INTEGER NOT NULL`
- `used INTEGER NOT NULL DEFAULT 0`
- `created_at TEXT NOT NULL`
- added later: `attempts INTEGER NOT NULL DEFAULT 0`

### hosting_accounts
- `id TEXT PRIMARY KEY`
- `email TEXT NOT NULL`
- `label TEXT NOT NULL DEFAULT ''`
- `mofh_username TEXT NOT NULL UNIQUE`
- `vp_username TEXT NOT NULL DEFAULT ''`
- `domain TEXT NOT NULL`
- `status TEXT NOT NULL DEFAULT 'pending'`
- `status_reason TEXT NOT NULL DEFAULT ''`
- `password_enc TEXT NOT NULL DEFAULT ''`
- `sql_cluster TEXT NOT NULL DEFAULT ''`
- `created_at TEXT NOT NULL`
- `updated_at TEXT NOT NULL`

### login_history
- `id TEXT PRIMARY KEY`
- `email TEXT NOT NULL`
- `result TEXT NOT NULL`
- `method TEXT NOT NULL`
- `reason TEXT NOT NULL DEFAULT ''`
- `ip TEXT NOT NULL DEFAULT ''`
- `country TEXT NOT NULL DEFAULT ''`
- `region TEXT NOT NULL DEFAULT ''`
- `city TEXT NOT NULL DEFAULT ''`
- `user_agent TEXT NOT NULL DEFAULT ''`
- `session_ref TEXT NOT NULL DEFAULT ''`
- `created_at TEXT NOT NULL`

### malware_detections
- `id TEXT PRIMARY KEY`
- `node_id TEXT NOT NULL`
- `quarantine_id TEXT NOT NULL`
- `hestia_user TEXT NOT NULL DEFAULT ''`
- `host TEXT NOT NULL DEFAULT ''`
- `owner_email TEXT NOT NULL DEFAULT ''`
- `path TEXT NOT NULL`
- `signature TEXT NOT NULL`
- `size INTEGER NOT NULL DEFAULT 0`
- `status TEXT NOT NULL`
- `detected_at TEXT NOT NULL`
- `action_at TEXT NOT NULL DEFAULT ''`
- `notified INTEGER NOT NULL DEFAULT 0`
- `updated_at TEXT NOT NULL`

### node_metrics
- `node_id TEXT NOT NULL`
- `ts INTEGER NOT NULL`
- `cpu REAL`
- `mem REAL`
- `disk REAL`
- `load1 REAL`
- `users INTEGER`
- `sites INTEGER`

### nodes
- added later: `api_url TEXT NOT NULL DEFAULT ''`, `api_secret_enc TEXT NOT NULL DEFAULT ''`
- `id TEXT PRIMARY KEY`
- `name TEXT NOT NULL`
- `ip TEXT NOT NULL DEFAULT ''`
- `kind TEXT NOT NULL DEFAULT 'hestia'`
- `plan_type TEXT NOT NULL DEFAULT 'free'`
- `status TEXT NOT NULL DEFAULT 'open'`
- `capacity INTEGER NOT NULL DEFAULT 300`
- `token_hash TEXT NOT NULL`
- `last_seen_at INTEGER NOT NULL DEFAULT 0`
- `last_metrics_json TEXT NOT NULL DEFAULT '{}'`
- `alert_state_json TEXT NOT NULL DEFAULT '{}'`
- `created_at TEXT NOT NULL`
- `updated_at TEXT NOT NULL`

### php_db_passwords
- `site_id TEXT NOT NULL`
- `database_name TEXT NOT NULL`
- `pass_enc TEXT NOT NULL`
- `updated_at TEXT NOT NULL`
- `PRIMARY KEY (site_id, database_name)`

### php_site_domains
- `hostname TEXT PRIMARY KEY`
- `site_id TEXT NOT NULL`
- `site_host TEXT NOT NULL`
- `email TEXT NOT NULL`
- `cf_id TEXT NOT NULL DEFAULT ''`
- `status TEXT NOT NULL DEFAULT 'pending'`
- `verification_json TEXT NOT NULL DEFAULT '{}'`
- `created_at TEXT NOT NULL`
- `updated_at TEXT NOT NULL`

### php_sites
- added later: `plan TEXT NOT NULL DEFAULT 'free'`, `subscription_id TEXT NOT NULL DEFAULT ''`
- `id TEXT PRIMARY KEY`
- `email TEXT NOT NULL`
- `node_id TEXT NOT NULL`
- `hestia_user TEXT NOT NULL UNIQUE`
- `host TEXT NOT NULL UNIQUE`
- `status TEXT NOT NULL DEFAULT 'creating'`
- `status_reason TEXT NOT NULL DEFAULT ''`
- `ftp_user TEXT NOT NULL DEFAULT ''`
- `ftp_pass_enc TEXT NOT NULL DEFAULT ''`
- `wp_installed INTEGER NOT NULL DEFAULT 0`
- `wp_admin_user TEXT NOT NULL DEFAULT ''`
- `wp_admin_pass_enc TEXT NOT NULL DEFAULT ''`
- `db_name TEXT NOT NULL DEFAULT ''`
- `cf_record_id TEXT NOT NULL DEFAULT ''`
- `created_at TEXT NOT NULL`
- `updated_at TEXT NOT NULL`

### rate_limits
- `key TEXT PRIMARY KEY`
- `count INTEGER NOT NULL DEFAULT 0`
- `expires_at INTEGER NOT NULL`

### site_kv
- `key TEXT PRIMARY KEY`
- `value_json TEXT NOT NULL`
- `updated_at TEXT NOT NULL`

### site_traffic_country
- `host TEXT NOT NULL`
- `day TEXT NOT NULL`
- `country TEXT NOT NULL`
- `page_views INTEGER NOT NULL DEFAULT 0`
- `PRIMARY KEY (host, day, country)`

### site_traffic_daily
- `host TEXT NOT NULL`
- `day TEXT NOT NULL`
- `requests INTEGER NOT NULL DEFAULT 0`
- `page_views INTEGER NOT NULL DEFAULT 0`
- `visitors INTEGER NOT NULL DEFAULT 0`
- `bot_requests INTEGER NOT NULL DEFAULT 0`
- `bytes INTEGER NOT NULL DEFAULT 0`
- `PRIMARY KEY (host, day)`

### site_traffic_live
- `host TEXT NOT NULL`
- `vh TEXT NOT NULL`
- `last_seen INTEGER NOT NULL`
- `PRIMARY KEY (host, vh)`

### site_traffic_minute
- `host TEXT NOT NULL`
- `minute TEXT NOT NULL`
- `page_views INTEGER NOT NULL DEFAULT 0`
- `requests INTEGER NOT NULL DEFAULT 0`
- `PRIMARY KEY (host, minute)`

### site_traffic_page
- `host TEXT NOT NULL`
- `day TEXT NOT NULL`
- `path TEXT NOT NULL`
- `page_views INTEGER NOT NULL DEFAULT 0`
- `PRIMARY KEY (host, day, path)`

### site_traffic_visitors
- `host TEXT NOT NULL`
- `day TEXT NOT NULL`
- `vh TEXT NOT NULL`
- `PRIMARY KEY (host, day, vh)`

### static_site_domains
- `hostname TEXT PRIMARY KEY`
- `site_id TEXT NOT NULL`
- `email TEXT NOT NULL`
- `cf_id TEXT NOT NULL DEFAULT ''`
- `status TEXT NOT NULL DEFAULT 'pending'`
- `verification_json TEXT NOT NULL DEFAULT '{}'`
- `created_at TEXT NOT NULL`
- `updated_at TEXT NOT NULL`

### static_sites
- `id TEXT PRIMARY KEY`
- `email TEXT NOT NULL`
- `host TEXT NOT NULL UNIQUE`
- `status TEXT NOT NULL DEFAULT 'active'`
- `status_reason TEXT NOT NULL DEFAULT ''`
- `bytes_used INTEGER NOT NULL DEFAULT 0`
- `files_count INTEGER NOT NULL DEFAULT 0`
- `created_at TEXT NOT NULL`
- `updated_at TEXT NOT NULL`

### user_activity
- `email TEXT PRIMARY KEY`
- `last_login_at TEXT NOT NULL DEFAULT ''`
- `last_seen_at TEXT NOT NULL DEFAULT ''`
- `warned_at TEXT NOT NULL DEFAULT ''`
- `suspended_at TEXT NOT NULL DEFAULT ''`
- `final_warned_at TEXT NOT NULL DEFAULT ''`
- `deleted_at TEXT NOT NULL DEFAULT ''`
- `updated_at TEXT NOT NULL`


## `site_kv` settings keys

| Key | Content |
|---|---|
| `site_settings` | Brand name, tagline, support email, announcement, captcha site key (legacy), Google client id … (Admin → Settings) |
| `site_plans` | Legacy plans of the old "Plans & Quotas" page (not shown on the site) |
| `billing_settings` | Payments on/off, grace days, paid plans (name, enabled, sites, diskMb, databases, INR/USD prices), gateways (keys, mode; secrets encrypted) |
| `price_display` | `{ mode: both | INR | USD, primary: INR | USD }` — currency shown on the website |
| `security_settings` | Captcha on/off per form, HSTS, block AI crawlers on user sites |
| `turnstile_secret` | Encrypted Turnstile secret saved in Security & Bots |
| `inactivity_settings` | Days: warn 30 / pause 37 / final 60 / delete 67, enabled |
| `inactivity_job_at` | Last run time of the inactivity job |
| `malware_sync_at`, `malware_nodes_status` | Malware sync state |
| `php_domains_cleanup_at` | Last custom-domain cleanup |
| `adsense_settings` | AdSense publisher id, on/off, pages |
| `blog_drafts_v1` | Marker: the 50 draft posts were inserted |
| `admin_tickets` | Support tickets (contact form + dashboard) |
| `admin_users`, `admin_domains`, `admin_clusters`, `admin_audit_logs`, `admin_usage_cache` | Older admin data (partly demo) |
| `schema_fast_path_v1`, `php_schema_fast_path_v1` | Schema-ready markers (speed). Change the key name to force migrations to run again |
| `migration_admin_demo_cleanup_v1`, `migration_clear_primary_domain_v1`, `migration_legacy_cleanup_v1` | One-time cleanup markers |

## Useful SQL (D1 console)

```sql
-- users
SELECT email, name, email_verified, created_at FROM auth_users ORDER BY created_at DESC LIMIT 50;
-- PHP sites
SELECT host, email, hestia_user, status, plan, created_at FROM php_sites ORDER BY created_at DESC;
-- paid orders
SELECT id, email, plan, months, gateway, currency, amount, status, created_at FROM billing_orders ORDER BY created_at DESC;
-- a setting
SELECT value_json FROM site_kv WHERE key = 'billing_settings';
```
Be careful with `UPDATE`/`DELETE` on production data: there is no undo (D1 has Time Travel restore in the Cloudflare
dashboard for emergencies).
