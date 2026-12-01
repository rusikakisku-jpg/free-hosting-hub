# Free Hosting Hub

A modern, responsive, production-ready web hosting platform website (inspired by InfinityFree) built with **Next.js 14 (Static Export)**, **TypeScript**, and **Tailwind CSS** — engineered for seamless deployment on **Cloudflare Pages** or **Cloudflare Workers Static Assets** directly from GitHub.

---

## Included Pages & Features

- **Home (`/`)**: Hero with interactive control panel preview, live Subdomain & Custom Domain Checker, trust stats, features bento grid, 3-step setup flow, plan cards, Softaculous 400+ apps showcase, testimonials, and FAQ accordion.
- **Free Hosting (`/free-hosting/`)**: Full technical specifications (5 GB SSD, unlimited bandwidth, 400 MySQL databases, PHP 7.4–8.3, 50,000 daily hits, zero forced ads).
- **Premium Hosting (`/premium-hosting/`)**: Monthly/Yearly billing toggle, Super Cloud & Business Turbo upgrade tiers, and detailed comparison matrix.
- **Features (`/features/`)**: Deep-dive into PHP/Apache stack, MySQL/phpMyAdmin, File Manager/FTP, Cloudflare compatibility, and Softaculous apps.
- **Domain Checker (`/domain-checker/`)**: Interactive free subdomain availability checker & custom domain nameserver guide.
- **Free SSL Certificates (`/ssl-certificates/`)**: Interactive ACME `_acme-challenge` CNAME generator preview & Let's Encrypt / ZeroSSL instructions.
- **Knowledge Base (`/knowledge-base/`)**: Searchable, category-filtered documentation hub with step-by-step tutorials.
- **System Status (`/status/`)**: Live-style infrastructure health across global clusters, DNS, MySQL, and SSL engines.
- **Auth & Interactive Client Area (`/register/`, `/login/`, `/client-area/`)**: Account registration with password strength meter, login flow, and interactive Client Area dashboard (create up to 3 accounts, copy FTP/MySQL credentials, manage Free SSL, view resource quotas).
- **Company & Legal (`/about/`, `/contact/`, `/terms/`, `/privacy/`, `/abuse/`)**: Complete trust, support, and compliance pages.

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
