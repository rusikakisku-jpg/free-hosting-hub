# Free Hosting Hub

A modern, responsive, production-ready web hosting platform website (inspired by InfinityFree) built with **Next.js 14 (Static Export)**, **TypeScript**, and **Tailwind CSS** — engineered for seamless deployment on **Cloudflare Pages** or **Cloudflare Workers Static Assets** directly from GitHub.

---

## Included Pages & Features

- **Home (`/`)**: Hero with interactive control panel preview, live Subdomain & Custom Domain Checker, trust stats, features grid, plan cards and FAQ accordion.
- **Free Hosting (`/free-hosting/`)** and **Premium Hosting (`/premium-hosting/`)**: plan details, billing toggle and comparison matrix.
- **Domain Checker (`/domain-checker/`)**: free subdomain availability checker & custom domain nameserver guide.
- **Blog (`/blogs/`)**: articles managed from the Admin Console (TinyMCE editor, stored in Cloudflare D1).
- **Auth (`/login/`)**: email + password sign up / sign in, email OTP verification, 3-step OTP password reset and Google sign-in.
- **Client Dashboard (`/dashboard/`)**: domains, apps, databases, File Manager, emails, cron jobs, backups, support tickets, plans and profile.
- **Admin Console (`https://setup.freehostinghub.com/`)**: users, domains, plans, support desk, blog CMS, settings and audit log.
- **Company & Legal (`/about/`, `/contact/`, `/terms/`, `/privacy/`, `/abuse/`)**.

> **Real hosting accounts** are created on **MyOwnFreeHost (MOFH)** from Dashboard → *Hosting Accounts*
> (max 3 per user, admin can suspend/unsuspend from Admin Console → *Hosting Accounts*).
> MOFH only accepts API calls from a whitelisted IP, so a small proxy on a fixed-IP server is required —
> see [`mofh-proxy/README.md`](mofh-proxy/README.md) for the full setup.
> The other dashboard tabs (domains, databases, files, cron jobs…) are still stored in Cloudflare D1 only.

### Cloudflare Variables & Secrets

| Name | Required | Purpose |
|---|---|---|
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Yes | Admin Console login |
| `USER_SESSION_SECRET` (or `ADMIN_SESSION_SECRET`) | Recommended | Signs user sessions. If none is set, a random secret is generated once and stored in D1 (`app_secrets` table). |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional | Google sign-in |
| `EMAIL` binding / `RESEND_API_KEY` / `BREVO_API_KEY`, `EMAIL_FROM` | Optional | Verification & password reset emails |
| `MOFH_API_USERNAME`, `MOFH_API_PASSWORD`, `MOFH_PLAN` | For hosting | MyOwnFreeHost API credentials and package name |
| `MOFH_API_URL`, `MOFH_PROXY_SECRET` | For hosting | Fixed-IP proxy URL and its shared secret (`mofh-proxy/`) |
| `MOFH_CALLBACK_SECRET` | For hosting | Token for the MOFH callback URL `/api/mofh/callback?token=…` |
| `TURNSTILE_SECRET_KEY` | Optional | Cloudflare Turnstile captcha. Also save the **site key** in Admin → Settings and enable the Turnstile toggle. |

### Built-in protections

- Rate limiting (stored in D1 `rate_limits`) on login, sign up, OTP, password reset, resend emails, contact form, tickets and admin login.
- OTP codes are burned after 5 wrong attempts.
- Changing or resetting a password signs out other sessions; password reset tokens are single-use.
- Google access tokens are only accepted if they were issued to this site's Google client ID.
- A domain/subdomain can be claimed by only one account (D1 `domain_claims`).
- Contact-form messages with an unverified sender never appear inside that user's dashboard.

---

## Local Development

```bash
npm install
npm run dev
```

Build the static production bundle (`out/` directory):

```bash
npm run build
```

---

## Deploying to Cloudflare via GitHub

### Option A: Cloudflare Pages (Recommended — Automatic GitHub CI/CD)

1. Push this repository to GitHub:
   ```bash
   git init
   git add .
   git commit -m "Initial Free Hosting Hub website"
   git branch -M main
   git remote add origin https://github.com/<your-username>/free-hosting-hub.git
   git push -u origin main
   ```
2. Log in to **Cloudflare Dashboard** → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
3. Select your `free-hosting-hub` repository and configure:
   - **Framework preset**: `Next.js (Static HTML Export)`
   - **Build command**: `npm run build`
   - **Build output directory**: `out`
   - **Environment variables**: `NODE_VERSION = 20`
4. Click **Save and Deploy**. Security headers in `public/_headers` are automatically applied by Cloudflare Pages!
5. **Connect Admin Subdomain (`setup.freehostinghub.com`)**:
   - Inside your Cloudflare Pages project, open **Custom domains** → **Set up a custom domain**.
   - Add `freehostinghub.com` (for the main website) and **`setup.freehostinghub.com`** (for the Admin Panel).
   - `functions/_middleware.js` automatically serves the Admin Console at `https://setup.freehostinghub.com/` with `X-Robots-Tag: noindex, nofollow`.

### Option B: Cloudflare Workers Static Assets (`wrangler.jsonc` included)

```bash
npm run build
npx wrangler deploy
```

---

## Customizing Your Brand & Live Control Panel

Edit [`src/config/site.ts`](src/config/site.ts) and [`src/data/hosting.ts`](src/data/hosting.ts) to update:
- Brand emails (`support@`, `abuse@`, `billing@`)
- Official nameservers (`ns1.freehostinghub.com`, `ns2.freehostinghub.com`)
- Free subdomain extensions
- Hosting plan pricing & limits
- External VistaPanel / MyOwnFreeHost (MOFH) / WHMCS API endpoints

## Documentation

Complete documentation of the website, dashboard, admin panel, backend, database, hosting server (node1), Node API, payments, security and operations is in [`docs/`](docs/README.md).
