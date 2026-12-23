# 13 — Plans, prices and payments

## One source for plans and prices

**Admin → Payment Methods → "Paid plans & prices"** (`site_kv billing_settings`) is the only place where paid plans
are defined. Every page reads it:

| Page | How |
|---|---|
| Home pricing, Pricing page | `src/components/plans/PlanCards.tsx` → `usePublicPlans()` → `GET /api/public/plans` |
| Dashboard → Plans | `PlansPanel.tsx` (same hook + `/api/billing/config`) |
| Create Website wizard | `CreateWebsiteWizard.tsx` (same hook; when payments are on it uses `/api/billing/config`) |
| Checkout (server) | `billingPrice(settings, plan, months, currency)` — prices are **never** taken from the browser |

Shared texts: `src/lib/publicPlans.ts` (`freePlanFeatures`, `paidPlanFeatures`, `formatMoney`, `displayCurrencies`,
`priceInAll`, defaults equal to the server defaults). Old fixed cards are kept behind `USE_LIVE_PLANS` flags.

### Free plan (fixed by the server package)
1 website (`PHP_MAX_SITES`), 5 GB SSD, PHP 8.4 + 1 MySQL database, Free SSL, File Manager & FTP, no forced ads.

### Paid plans (defaults in `BILLING_DEFAULTS`, editable in admin)

| Plan | Websites per purchase | Storage per website | Databases per website | INR 1 month / 12 months | USD 1 / 12 |
|---|---|---|---|---|---|
| Starter | 3 | 10 GB | 5 | ₹49 / ₹499 | $1.99 / $19.99 |
| Pro | 10 | 30 GB | 20 | ₹99 / ₹999 | $3.99 / $39.99 |

Paid features shown everywhere: N websites per plan, storage per website, databases per website, automatic daily
backups (7 kept), never paused for inactivity, Free SSL. Unticking **Available** hides a plan everywhere.

### Currency display (`site_kv price_display`)
Admin → Payment Methods → **Prices on the website**: `INR and USD` (default, INR first; visitors can switch with
the ₹ INR / $ USD buttons), `INR only`, or `USD only`, plus "show first". API: `GET/POST /api/admin/price-display`.
At checkout the gateway's currency is charged: INR for Cashfree, Razorpay and UPI; USD for PayPal.

## Payment model

- Each purchase = a **subscription** with N website slots for **1 or 12 months**. **No automatic renewal or debit.**
- Renewing extends from the current expiry (or now, if already expired) and unsuspends the sites.
- When a subscription expires, its sites keep running for the **grace period** (default 7 days, admin setting), then
  the subscription and its sites are suspended (`runBillingMaintenance`, every 5 minutes).
- Unpaid orders expire after 24 h.
- Payments switch: Admin → Payment Methods → Payments on **and** at least one gateway ready. Otherwise paid plans
  show "Coming soon" (with the admin's prices). Code switches: `PAYMENTS_ENABLED` (`src/config/features.ts`) and
  `PAID_PLANS_ENABLED` (Worker) only block the old direct paid create; checkout is the real path.

## Gateways

| Gateway | Currency | Setup in admin | Confirmation |
|---|---|---|---|
| Cashfree | INR (UPI, cards, net banking, wallets) | App ID + Secret, mode sandbox/production, Test button | Server checks the order with Cashfree API + signed webhook `/api/billing/webhook/cashfree` |
| Razorpay | INR | Key ID + Key secret (+ webhook secret), Test button | Signature check on return + webhook `/api/billing/webhook/razorpay` |
| UPI (direct) | INR | UPI ID (VPA), payee name, note | User pays by QR/UPI app and submits the reference; **admin confirms** in Orders (`awaiting_approval`) |
| PayPal | USD | Client ID + Secret, mode sandbox/live, Test button | Server-side capture of the PayPal order (no webhook needed) |

Secrets are stored encrypted and never sent to the browser. A payment counts only after the server confirms it with
the gateway and the amount + currency match the order.

### PayPal note (India)
Live PayPal credentials need a **Business** account (a personal account can be upgraded for free as
Individual/Sole proprietor with PAN + bank account). Indian PayPal accounts receive only **international** payments,
which is why PayPal is used for USD. Steps: developer.paypal.com → Apps & Credentials → Create App (Sandbox, then
Live) → paste Client ID + Secret in admin → Test.

## Orders and subscriptions

Order flow (`/api/billing/checkout` → gateway → `/api/billing/verify` or webhook → `billingFulfill`):

| Order status | Meaning |
|---|---|
| `created` | Waiting for payment (expires after 24 h) |
| `awaiting_approval` | UPI reference submitted, admin must confirm |
| `paid` | Gateway confirmed |
| `fulfilled` | Subscription created/extended and the website created |
| `needs_attention` | Paid but creating the website failed — admin must check (Orders) |
| `failed`, `expired` | Not paid |

Order kinds: `new` (creates a subscription + first website on the chosen host) and `renew` (extends a subscription).
Extra websites on an existing subscription use a free slot: `/api/billing/use-slot` (wizard shows "Your <plan> plan
— Included").

Creating a paid site: Node API `ensure_package` (`fhh-<plan>` with the plan's disk and databases) → `create_site`
with that package.

Admin → **Orders & Subscriptions**: list, confirm/reject UPI, extend or cancel subscriptions.

## Refunds
Policy page `/refund-policy/`: full refund for activation failure on our side (not fixed within 7 days), double
charge or technical error; otherwise no refunds for started periods unless required by law; request within 30 days
to the billing email; refunds via the original gateway.
