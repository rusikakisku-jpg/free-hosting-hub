# Static Website Hosting — Setup Guide

Users can host **HTML, CSS, JavaScript, images** (no PHP / MySQL) for free.
Files are stored in **Cloudflare R2** and served by the existing Worker (`worker.js`).

The feature stays **OFF** (dashboard shows "being set up") until steps 1–4 are done.
Nothing else on the website changes.

> Use the **Workers** deployment (`wrangler.jsonc`). Cloudflare Pages cannot serve wildcard subdomains,
> so `functions/_middleware.js` only mirrors the code.

---

## 1. Hosting domain (separate from freehostinghub.com)

User sites live on a separate domain, e.g. `fhhubs.com` → `rahul.fhhubs.com`.
**Never** use `freehostinghub.com` (the code refuses it): user JavaScript must not run on the main site,
and abuse on a user site must not get the main brand blacklisted.

1. Buy the domain and add it to your Cloudflare account (nameservers → Cloudflare).
2. In **DNS** for `fhhubs.com` add (all **Proxied / orange cloud**):

| Type | Name | Content |
|---|---|---|
| AAAA | `*` | `100::` |
| AAAA | `@` | `100::` |
| AAAA | `sites` | `100::` |

## 2. R2 bucket

1. Cloudflare dashboard → **R2** → enable R2 (may ask for a payment card; the free tier has ~10 GB).
2. **Create bucket** → name it `fhh-sites`.
3. Add this to `wrangler.jsonc` (after the `d1_databases` block) — or ask Claude to add it:

```jsonc
  "r2_buckets": [
    {
      "binding": "SITES_BUCKET",
      "bucket_name": "fhh-sites"
    }
  ],
```

> Add it **only after** the bucket exists, otherwise the deploy fails.

## 3. Worker routes

Workers & Pages → `free-hosting-hub` → **Settings → Domains & Routes → Add route**
(zone `fhhubs.com`):

- `*.fhhubs.com/*`
- `fhhubs.com/*`

## 4. Variables (Workers → Settings → Variables and Secrets)

| Name | Value | Required |
|---|---|---|
| `STATIC_SITE_DOMAINS` | `fhhubs.com` (comma-separated for more) | yes |
| `MAIN_SITE_URL` | `https://freehostinghub.com/` (where `fhhubs.com` itself redirects) | optional |
| `STATIC_MAX_SITES` | websites per user (default `3`) | optional |
| `STATIC_MAX_MB` | storage per user in MB (default `100`) | optional |
| `STATIC_MAX_FILE_MB` | max size of one file in MB (default `10`) | optional |
| `STATIC_MAX_FILES_PER_SITE` | default `2000` | optional |
| `STATIC_MAX_CUSTOM_DOMAINS` | custom domains per user (default `3`) | optional |

Deploy, then open the dashboard → **Static Websites** → create a site → upload `index.html`.

---

## 5. (Optional) Users' own domains — Cloudflare for SaaS

Lets a user connect `www.theirbrand.com` with automatic SSL.
(The first custom hostnames are free; check current pricing in the Cloudflare dashboard.)

1. Zone `fhhubs.com` → **SSL/TLS → Custom Hostnames** → enable Cloudflare for SaaS.
2. **Fallback Origin** → `sites.fhhubs.com` (the AAAA record from step 1).
3. Worker route on zone `fhhubs.com`: `*/*` (catches traffic for all connected custom domains).
4. Create an API token: My Profile → API Tokens → Create → permission
   **Zone → SSL and Certificates → Edit**, zone `fhhubs.com`.
5. Secrets:

| Name | Value |
|---|---|
| `CF_SAAS_ZONE_ID` | Zone ID of `fhhubs.com` (Overview page, right side) |
| `CF_SAAS_API_TOKEN` | the token from step 4 (add as **Secret**) |
| `STATIC_CNAME_TARGET` | optional, default `sites.fhhubs.com` |

The dashboard then shows a **Custom Domain** button. The user adds a CNAME (`www` → `sites.fhhubs.com`)
and a TXT record shown in the dashboard, then clicks **Check Now**.

---

## Abuse handling

Admin console → **Static Websites**: search by site, email or domain → **Suspend** (visitors see
"Site suspended") / **Unsuspend** / **Delete**. Act quickly on reports — phishing pages are static HTML too.

Blocked uploads: PHP and server scripts, executables (`.exe`, `.apk`, `.bat`, …), hidden files (`.env`, `.htaccess`).
