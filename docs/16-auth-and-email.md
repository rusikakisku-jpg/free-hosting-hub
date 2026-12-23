# 16 — Sign in, accounts and emails

## Flows (`/login/` page + `/api/auth/*`)

| Flow | Steps |
|---|---|
| Sign up (email) | Name, email, password (+ captcha) → `/api/auth/register` → verification code email → `/api/auth/verify-email` → account active ("Your account is now active!" email) |
| Sign in (email) | `/api/auth/login` (+ captcha if "Sign in" captcha is on) → session cookie. Unverified email → asked to verify (resend code `/api/auth/resend-verification`) |
| Google | `/api/auth/google/start` → Google → `/api/auth/google/callback` (state cookie check) → account created/linked, email counted as verified. Needs `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` |
| Forgot password | `/api/auth/forgot` → reset code email → `/api/auth/verify-reset-otp` → `/api/auth/reset` (old sessions invalidated) |
| Change password | Dashboard → Account & Security → `/api/auth/change-password` |
| Profile | `/api/auth/update-profile` (name, avatar) |
| Session | `/api/auth/session` (dashboard checks it), `/api/auth/logout` |

Every attempt (success or failure, method, reason, IP, location, device) is written to `login_history` and shown to
the user (Dashboard → Login History) and admin (Admin → Login History).

## Emails sent by the system

Sender: `sendTransactionalEmail` — uses the first available of: Cloudflare `EMAIL` binding → Resend
(`RESEND_API_KEY`) → Brevo (`BREVO_API_KEY`). From address `EMAIL_FROM`.

| Email | When |
|---|---|
| Verify your account / Verification code | Sign up, resend |
| Your account is now active! | After verification |
| Password reset code | Forgot password |
| Your hosting account is ready: `<host>` | New website (address, FTP user, FTP host, plan, storage — no password, no port) |
| Security: hosting password changed for `<host>` | FTP password changed (no password inside) |
| Inactivity warning / websites paused / final notice / websites deleted | Inactivity job |
| Security notice: a harmful file was removed from your website | Malware quarantine (owner) |
| Security: N harmful files quarantined | Malware summary (admin) |
| 🔴 Server is DOWN / 🟡 warning / 🟢 healthy again | Server monitoring (admin) |
| `<topic> — <name>` | Contact form copy to admin |
| Payment / order emails | Billing events |

Email design: premium HTML template with inline styles (colours work in Gmail/Outlook), plain-text version included.

## Account data

`auth_users` (id, name, email, password hash, avatar, `email_verified`, `email_proven`, plan, created_at …),
`user_activity` (last login / last seen / inactivity state), `client_workspaces` (old dashboard JSON).

Deleting an account and all personal data is done on request (Privacy Policy) — there is no self-service account
deletion yet. Deleting a website is self-service.
