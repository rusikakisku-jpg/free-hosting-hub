# 18 — Legal pages

| URL | Content component | Main points |
|---|---|---|
| `/terms/` | `src/components/legal/TermsContent.tsx` | Who we are, service, account rules (age 18+, one account), free plan fair use, inactivity rules (30/37/60/67), paid plans (1/12 months, no auto-renewal, grace 7 days, gateways), user content, malware & backups (backups on same server — keep your own copy), no uptime guarantee, suspension, liability cap (3 months' payments or ₹1,000), Indian law, Grievance Officer, changes |
| `/privacy/` | `PrivacyContent.tsx` | Data collected (account, sign-in history with IP/location/device, hosting data, activity, hashed visitor stats, payments, support, logs), purposes, providers by role (network & security, EU server, email delivery, Google, payment companies), storage location, retention (sign-in history 180 days, visitor hashes ~95 days …), security, rights under DPDP Act 2023, children, Grievance Officer |
| `/refund-policy/` | `RefundContent.tsx` | Prepaid 1/12 months, no auto-renewal, cancel = don't renew, full refund only for our activation failure / double charge / technical error, request within 30 days to billing email, 5–10 working days, chargebacks |
| `/cookie-policy/` | `CookieContent.tsx` | Table of cookies/storage: `fhh_user_token`, `fhh_oauth_state`, `fhh_admin_token`, `fhh-theme`, `fhh_auth_session`, network-provider security cookies, Google AdSense; how to control; hosted sites are their owners' responsibility |
| `/abuse/` | `AcceptableUseContent.tsx` | Illegal content, phishing/malware, spam, copyright, resource abuse, enforcement, how to report |
| `/copyright/` | `CopyrightContent.tsx` | Takedown notice requirements, what we do, counter-notice, court orders (IT Act 2000, Copyright Act 1957), Grievance Officer |
| `/about/` | `AboutContent.tsx` | Own server, global delivery, safety, how free is funded, "what we do not promise", contact & policies |

Shared: `src/components/legal/LegalLayout.tsx` (header with effective date, sections, contact box; side menu hidden
by `SHOW_SIDE_NAV = false`), `OperatorDetails`, `GrievanceOfficer`.

## Facts file — `src/config/legal.ts` (OWNER MUST FILL)

| Field | Current | Needed for |
|---|---|---|
| `legalName` | empty | Legal name of the person/business running the service (payment gateways ask for it) |
| `postalAddress` | empty | Address for legal notices |
| `courtsCity` | empty (shows "courts having jurisdiction in India") | e.g. "Bhubaneswar, Odisha" |
| `grievanceOfficerName` | empty (shows the role) | IT Rules 2021 Grievance Officer name |
| `country` | India | Governing law |
| `minimumAge` | 18 | Account age |
| `effectiveDate` | 6 December 2026 | Update when policies change |
| `grievanceAcknowledgeHours` / `grievanceResolveDays` | 24 / 15 | Response aims |

Empty fields are simply not shown (nothing invented). Contact emails come from `src/config/site.ts`
(`support@`, `abuse@`, `billing@freehostinghub.com`) — make sure these mailboxes receive mail.

Old page versions are kept in the page files (`LegacyTermsPage`, `LegacyPrivacyPage`, `LegacyAbusePage`,
`LegacyAboutPage`) — they contained inaccurate claims and must not be re-enabled without review.

## Rules for editing legal text

- Only describe what the system really does (check the code/server first).
- If a fact changes (inactivity days, backup retention, grace days, PHP version, providers), update the legal pages
  and this documentation together.
- No provider names except Google and the payment companies (owner's choice).
