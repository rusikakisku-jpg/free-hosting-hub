/**
 * Cloudflare Workers Assets Edge Router, Admin Auth & D1 Backend API
 * - Serves Admin Console strictly at https://setup.freehostinghub.com/
 * - Blocks /admin paths with 404 on ALL domains (including setup.freehostinghub.com)
 * - Verifies Admin credentials via Cloudflare env.ADMIN_EMAIL & env.ADMIN_PASSWORD
 *   with HMAC-SHA256 HttpOnly session cookies.
 * - Stores Settings, Plans, Blogs, Auth Users, Domains, Clusters & Tickets in Cloudflare D1 (env.DB).
 */
const ADMIN_HOST = 'setup.freehostinghub.com';
const ADMIN_COOKIE = 'fhh_admin_token';
const USER_COOKIE = 'fhh_user_token';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

let schemaReady = false;

function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function safeEqual(a, b) {
  const digestA = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(a)));
  const digestB = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(b)));
  let diff = 0;
  for (let i = 0; i < digestA.length; i += 1) {
    diff |= digestA[i] ^ digestB[i];
  }
  return diff === 0;
}

async function hashPasswordPBKDF2(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMat = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMat,
    256,
  );
  return `${toHex(salt)}$${toHex(new Uint8Array(derived))}`;
}

async function verifyPasswordPBKDF2(password, storedHash) {
  if (!storedHash || !storedHash.includes('$')) return false;
  const [saltHex, expectedHex] = storedHash.split('$');
  if (!saltHex || !expectedHex || saltHex.length % 2 !== 0) return false;
  const salt = new Uint8Array(saltHex.match(/.{1,2}/g).map((byte) => parseInt(byte, 16)));
  const keyMat = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMat,
    256,
  );
  return safeEqual(toHex(new Uint8Array(derived)), expectedHex);
}

async function getAdminSigningKey(env) {
  const seed = `${env.ADMIN_SESSION_SECRET || ''}:${env.ADMIN_EMAIL || ''}:${env.ADMIN_PASSWORD || ''}`;
  const rawHash = await crypto.subtle.digest('SHA-256', encoder.encode(seed));
  return crypto.subtle.importKey('raw', rawHash, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function getUserSigningKey(env) {
  // Never fall back to a hard-coded key (it is public in the repository and would allow forged sessions).
  let secret = String(env.ADMIN_SESSION_SECRET || env.USER_SESSION_SECRET || env.ADMIN_PASSWORD || '');
  if (!secret) secret = await getOrCreateStoredUserSecret(env.DB);
  if (!secret) {
    throw new Error('Session secret is not configured. Set USER_SESSION_SECRET in Cloudflare Variables & Secrets.');
  }
  const seed = `fhh-user:${secret}`;
  const rawHash = await crypto.subtle.digest('SHA-256', encoder.encode(seed));
  return crypto.subtle.importKey('raw', rawHash, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function signTokenWithKey(payload, key) {
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64)));
  return `${payloadB64}.${toBase64Url(sig)}`;
}

async function verifyTokenWithKey(token, key) {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  try {
    const valid = await crypto.subtle.verify('HMAC', key, fromBase64Url(parts[1]), encoder.encode(parts[0]));
    if (!valid) return null;
    const payload = JSON.parse(decoder.decode(fromBase64Url(parts[0])));
    if (!payload || !payload.exp || payload.exp <= Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

async function verifyAdminCookie(request, env) {
  const expectedEmail = String(env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (!expectedEmail || !env.ADMIN_PASSWORD) return null;
  const token = readCookie(request, ADMIN_COOKIE);
  const key = await getAdminSigningKey(env);
  const payload = await verifyTokenWithKey(token, key);
  if (!payload || String(payload.email || '').toLowerCase() !== expectedEmail) return null;
  return payload;
}

function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  const pairs = header.split(';');
  for (const part of pairs) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return '';
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex, nofollow',
      ...extraHeaders,
    },
  });
}

// ---------------------------------------------------------------------------
// Security helpers (rate limiting, HTML escaping, session versioning, captcha)
// ---------------------------------------------------------------------------

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_OTP_ATTEMPTS = 5;
const MAX_WORKSPACE_BYTES = 1536 * 1024; // keep below the ~2 MB D1 row size limit
const MAX_WORKSPACE_DOMAINS = 50;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getClientIp(request) {
  const direct = request.headers.get('cf-connecting-ip');
  if (direct) return direct.trim();
  const forwarded = request.headers.get('x-forwarded-for') || '';
  return forwarded.split(',')[0].trim() || 'unknown';
}

function newId(prefix) {
  return `${prefix}-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

/**
 * Fixed-window rate limiter stored in D1. Returns { ok, retryAfter }.
 * Fails open (allows the request) if the database is unavailable so the site never breaks.
 */
async function checkRateLimit(db, bucket, limit, windowSeconds) {
  if (!db) return { ok: true, retryAfter: 0 };
  try {
    await ensureD1Schema(db);
    const now = Math.floor(Date.now() / 1000);
    const windowStart = now - (now % windowSeconds);
    const key = `${bucket}:${windowStart}`;
    const row = await db
      .prepare(
        'INSERT INTO rate_limits (key, count, expires_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = count + 1 RETURNING count',
      )
      .bind(key, windowStart + windowSeconds)
      .first();
    if (Math.random() < 0.02) {
      await db.prepare('DELETE FROM rate_limits WHERE expires_at < ?').bind(now).run();
    }
    const count = Number(row?.count || 0);
    return { ok: count <= limit, retryAfter: Math.max(1, windowStart + windowSeconds - now) };
  } catch {
    return { ok: true, retryAfter: 0 };
  }
}

async function enforceRateLimits(db, rules) {
  for (const rule of rules) {
    const res = await checkRateLimit(db, rule.bucket, rule.limit, rule.windowSeconds);
    if (!res.ok) {
      return jsonResponse(
        { ok: false, rateLimited: true, error: 'Too many attempts. Please wait a few minutes and try again.' },
        429,
        { 'retry-after': String(res.retryAfter || 60) },
      );
    }
  }
  return null;
}

/** Short fingerprint of the password hash: changing/resetting the password invalidates old sessions. */
async function passwordVersion(passwordHash) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`pv:${String(passwordHash || '')}`));
  return toHex(new Uint8Array(digest)).slice(0, 16);
}

/** Verifies the user session cookie. Rejects special-purpose tokens (password reset, OAuth state). */
async function readUserSessionPayload(request, env) {
  const token = readCookie(request, USER_COOKIE);
  if (!token) return null;
  const key = await getUserSigningKey(env);
  const payload = await verifyTokenWithKey(token, key);
  if (!payload || !payload.email || payload.purpose) return null;
  return payload;
}

/** Sessions issued before a password change/reset carry an outdated pv and are rejected. */
async function sessionMatchesUser(payload, user) {
  if (!payload || !user) return false;
  if (payload.pv && payload.pv !== (await passwordVersion(user.password_hash))) return false;
  return true;
}

/** email_proven = 0 means nobody proved the account owner controls this email (registered while verification was off). */
async function markEmailUnproven(db, email) {
  try {
    await db.prepare('UPDATE auth_users SET email_proven = 0 WHERE email = ?').bind(email).run();
  } catch {
    // Column not migrated yet: ignore
  }
}

/** An emailed OTP or Google sign-in proved ownership of this email. */
async function markEmailProven(db, email) {
  try {
    await db.prepare('UPDATE auth_users SET email_proven = 1 WHERE email = ?').bind(email).run();
  } catch {
    // Column not migrated yet: ignore
  }
}

function turnstileRequired(env, settings) {
  return Boolean(
    String(env.TURNSTILE_SECRET_KEY || '').trim() &&
      settings?.enableTurnstileCaptcha === true &&
      String(settings?.turnstileSiteKey || '').trim(),
  );
}

/** Cloudflare Turnstile check. Only enforced when the secret, site key and admin toggle are all set. */
async function verifyTurnstile(env, settings, token, ip) {
  if (!turnstileRequired(env, settings)) return true;
  const responseToken = String(token || '').trim();
  if (!responseToken) return false;
  try {
    const form = new URLSearchParams();
    form.set('secret', String(env.TURNSTILE_SECRET_KEY).trim());
    form.set('response', responseToken);
    if (ip && ip !== 'unknown') form.set('remoteip', ip);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
    });
    const data = await res.json();
    return Boolean(data && data.success);
  } catch {
    return false;
  }
}

function captchaFailedResponse() {
  return jsonResponse(
    { ok: false, captchaRequired: true, error: 'Please complete the security check (captcha) and try again.' },
    400,
  );
}

let cachedStoredUserSecret = '';

/** Random per-deployment secret kept in D1, used only when no session secret env variable is configured. */
async function getOrCreateStoredUserSecret(db) {
  if (cachedStoredUserSecret) return cachedStoredUserSecret;
  if (!db) return '';
  await ensureD1Schema(db);
  const read = async () => {
    const row = await db.prepare("SELECT value FROM app_secrets WHERE name = 'user_session_secret'").first();
    return row && row.value ? String(row.value) : '';
  };
  let secret = await read();
  if (!secret) {
    const fresh = toHex(crypto.getRandomValues(new Uint8Array(32)));
    await db
      .prepare("INSERT OR IGNORE INTO app_secrets (name, value, created_at) VALUES ('user_session_secret', ?, ?)")
      .bind(fresh, new Date().toISOString())
      .run();
    secret = await read();
  }
  cachedStoredUserSecret = secret;
  return secret;
}

async function ensureD1Schema(db) {
  if (!db || schemaReady) return;
  // Cold-start fast path: when every step below has already run on this database, one read replaces ~7 sequential
  // database round trips. Bump SCHEMA_FAST_PATH_KEY whenever a new table or migration is added below.
  if (await schemaFastPathReady(db, SCHEMA_FAST_PATH_KEY)) {
    schemaReady = true;
    return;
  }
  await db.batch([
    db.prepare(
      'CREATE TABLE IF NOT EXISTS site_kv (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL)',
    ),
    db.prepare(
      "CREATE TABLE IF NOT EXISTS auth_users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, domain TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'Free Forever', provider TEXT NOT NULL DEFAULT 'email', status TEXT NOT NULL DEFAULT 'active', email_verified INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)",
    ),
    db.prepare(
      'CREATE TABLE IF NOT EXISTS email_tokens (id TEXT PRIMARY KEY, email TEXT NOT NULL, purpose TEXT NOT NULL, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)',
    ),
    db.prepare(
      'CREATE TABLE IF NOT EXISTS client_workspaces (email TEXT PRIMARY KEY, data_json TEXT NOT NULL, updated_at TEXT NOT NULL)',
    ),
    db.prepare(
      "CREATE TABLE IF NOT EXISTS blog_posts (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, category TEXT NOT NULL, read_time TEXT NOT NULL, author TEXT NOT NULL, published_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'published', views INTEGER NOT NULL DEFAULT 0, gradient TEXT NOT NULL, summary TEXT NOT NULL, content_html TEXT NOT NULL, steps_json TEXT, sort_order INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)",
    ),
    db.prepare(
      'CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL)',
    ),
    db.prepare(
      'CREATE TABLE IF NOT EXISTS app_secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL, created_at TEXT NOT NULL)',
    ),
    db.prepare(
      'CREATE TABLE IF NOT EXISTS domain_claims (domain TEXT PRIMARY KEY, email TEXT NOT NULL, created_at TEXT NOT NULL)',
    ),
  ]);
  // Safe idempotent migration for pre-existing auth_users tables
  try {
    await db.prepare('ALTER TABLE auth_users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1').run();
  } catch {
    // Column already exists
  }
  // Safe idempotent migration: Google profile photo URL for each user
  try {
    await db.prepare("ALTER TABLE auth_users ADD COLUMN avatar_url TEXT NOT NULL DEFAULT ''").run();
  } catch {
    // Column already exists
  }
  // Primary domains are no longer used: clear them once (domains stay safe inside each workspace)
  try {
    if (!(await getKvJson(db, 'migration_clear_primary_domain_v1'))) {
      await db.prepare("UPDATE auth_users SET domain = '' WHERE domain != ''").run();
      await setKvJson(db, 'migration_clear_primary_domain_v1', { doneAt: new Date().toISOString() });
    }
  } catch {
    // Ignore; retried on next cold start
  }
  // Safe idempotent migration: count wrong OTP guesses so codes cannot be brute-forced
  try {
    await db.prepare('ALTER TABLE email_tokens ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0').run();
  } catch {
    // Column already exists
  }
  // Safe idempotent migration: email_proven tracks whether email ownership was ever proven.
  // Existing accounts keep the default 1, so nothing changes for them.
  try {
    await db.prepare('ALTER TABLE auth_users ADD COLUMN email_proven INTEGER NOT NULL DEFAULT 1').run();
  } catch {
    // Column already exists
  }
  // The legacy demo/primary-domain cleanup below scans every workspace row, so it only runs once per database.
  let legacyCleanupDone = false;
  try {
    legacyCleanupDone = Boolean(await getKvJson(db, 'migration_legacy_cleanup_v1'));
  } catch {
    legacyCleanupDone = false;
  }
  if (legacyCleanupDone) {
    await markSchemaFastPath(db, SCHEMA_FAST_PATH_KEY);
    schemaReady = true;
    return;
  }
  // Remove any legacy demo user account and associated data safely from D1
  try {
    await db.batch([
      db.prepare("DELETE FROM auth_users WHERE id = 'usr-demo' OR LOWER(email) = 'demo@freehostinghub.com'"),
      db.prepare("DELETE FROM client_workspaces WHERE LOWER(email) = 'demo@freehostinghub.com'"),
      db.prepare("DELETE FROM email_tokens WHERE LOWER(email) = 'demo@freehostinghub.com'"),
      db.prepare("UPDATE auth_users SET domain = '' WHERE domain != '' AND email NOT IN (SELECT email FROM client_workspaces)"),
    ]);
    const wsRows = await db.prepare('SELECT email, data_json FROM client_workspaces').all();
    for (const wsRow of wsRows.results || []) {
      try {
        const parsed = JSON.parse(wsRow.data_json || '{}');
        if (parsed && Array.isArray(parsed.domains)) {
          const hadAutoPrimary = parsed.domains.some(
            (d) => d && (d.id === 'dom-primary' || d.type === 'primary'),
          );
          if (hadAutoPrimary) {
            const cleanedDomains = parsed.domains
              .filter((d) => d && d.id !== 'dom-primary')
              .map((d) => ({
                ...d,
                type: d.type === 'primary' ? 'subdomain' : d.type,
              }));
            const nextDomainStr = cleanedDomains[0]?.domain ? String(cleanedDomains[0].domain) : '';
            await db.batch([
              db
                .prepare('UPDATE client_workspaces SET data_json = ?, updated_at = ? WHERE email = ?')
                .bind(JSON.stringify({ ...parsed, domains: cleanedDomains }), new Date().toISOString(), wsRow.email),
              db.prepare('UPDATE auth_users SET domain = ? WHERE email = ?').bind('', wsRow.email),
            ]);
          }
        }
      } catch {
        // Ignore malformed workspace JSON
      }
    }
    for (const kvKey of ['admin_users', 'admin_tickets']) {
      const existingList = await getKvJson(db, kvKey);
      if (Array.isArray(existingList)) {
        const filtered = existingList.filter((item) => {
          const itemId = String(item?.id || '').toLowerCase();
          const itemEmail = String(item?.email || item?.userEmail || '').toLowerCase();
          return itemId !== 'usr-demo' && itemEmail !== 'demo@freehostinghub.com';
        });
        if (filtered.length !== existingList.length) {
          await setKvJson(db, kvKey, filtered);
        }
      }
    }
    await setKvJson(db, 'migration_legacy_cleanup_v1', { doneAt: new Date().toISOString() });
    await markSchemaFastPath(db, SCHEMA_FAST_PATH_KEY);
  } catch {
    // Ignore if optional cleanup rows do not exist
  }
  schemaReady = true;
}

// Database setup markers (site_kv). A marker is written only after a schema function has fully run, so later cold
// starts can skip the repeated CREATE TABLE / ALTER TABLE round trips. A new key (e.g. _v2) re-runs the full setup once.
const SCHEMA_FAST_PATH_KEY = 'schema_fast_path_v1';
const PHP_SCHEMA_FAST_PATH_KEY = 'php_schema_fast_path_v1';

async function schemaFastPathReady(db, key) {
  try {
    return Boolean(await getKvJson(db, key));
  } catch {
    return false; // site_kv does not exist yet: run the full setup
  }
}

async function markSchemaFastPath(db, key) {
  try {
    await setKvJson(db, key, { doneAt: new Date().toISOString() });
  } catch {
    // Not critical: the full setup simply runs again on the next cold start
  }
}

function hasEmailProvider(env) {
  return Boolean(
    (env.EMAIL && typeof env.EMAIL.send === 'function') ||
      (env.SEND_EMAIL && typeof env.SEND_EMAIL.send === 'function') ||
      String(env.RESEND_API_KEY || env.BREVO_API_KEY || '').trim(),
  );
}

function generateOtp6() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

async function hashOtp(email, purpose, code) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`${String(email).trim().toLowerCase()}:${purpose}:${String(code).trim()}`),
  );
  return toHex(new Uint8Array(digest));
}

async function issueEmailOtp(db, email, purpose) {
  const normEmail = String(email).trim().toLowerCase();
  const code = generateOtp6();
  const codeHash = await hashOtp(normEmail, purpose, code);
  const nowIso = new Date().toISOString();
  const expiresAt = Date.now() + 15 * 60 * 1000;

  await db.batch([
    db
      .prepare('UPDATE email_tokens SET used = 1 WHERE email = ? AND purpose = ? AND used = 0')
      .bind(normEmail, purpose),
    db
      .prepare(
        'INSERT INTO email_tokens (id, email, purpose, code_hash, expires_at, used, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
      )
      .bind(`tok-${crypto.randomUUID()}`, normEmail, purpose, codeHash, expiresAt, nowIso),
  ]);
  return code;
}

async function consumeEmailOtp(db, email, purpose, code) {
  const normEmail = String(email).trim().toLowerCase();
  const codeHash = await hashOtp(normEmail, purpose, code);
  // Only the newest active code is valid. Every wrong guess is counted and the code is
  // burned after MAX_OTP_ATTEMPTS failures, so the 6-digit space cannot be brute-forced.
  const row = await db
    .prepare(
      'SELECT id, code_hash, attempts FROM email_tokens WHERE email = ? AND purpose = ? AND used = 0 AND expires_at > ? ORDER BY created_at DESC LIMIT 1',
    )
    .bind(normEmail, purpose, Date.now())
    .first();
  if (!row || !row.id) return false;
  const attempts = Number(row.attempts || 0);
  if (attempts >= MAX_OTP_ATTEMPTS) {
    await db.prepare('UPDATE email_tokens SET used = 1 WHERE id = ?').bind(row.id).run();
    return false;
  }
  const matches = await safeEqual(String(row.code_hash || ''), codeHash);
  if (!matches) {
    const nextAttempts = attempts + 1;
    await db
      .prepare('UPDATE email_tokens SET attempts = ?, used = CASE WHEN ? >= ? THEN 1 ELSE used END WHERE id = ?')
      .bind(nextAttempts, nextAttempts, MAX_OTP_ATTEMPTS, row.id)
      .run();
    return false;
  }
  await db.prepare('UPDATE email_tokens SET used = 1 WHERE id = ?').bind(row.id).run();
  return true;
}

async function sendTransactionalEmail(env, settings, { to, toName, subject, html, text }) {
  const brand = String(settings?.brandName || 'Free Hosting Hub').trim() || 'Free Hosting Hub';
  const fromEmail = String(env.EMAIL_FROM || settings?.smtpFromEmail || 'noreply@freehostinghub.com').trim();
  const recipientEmail = String(to || '').trim();
  const recipientName = String(toName || recipientEmail.split('@')[0] || 'Member').trim() || 'Member';
  const cfEmail = env.EMAIL && typeof env.EMAIL.send === 'function' ? env.EMAIL : env.SEND_EMAIL;

  // Priority 1: Native Cloudflare Workers Email Service (zero 3rd party)
  if (cfEmail && typeof cfEmail.send === 'function') {
    const candidates = [
      {
        from: { email: fromEmail, name: brand },
        to: recipientEmail,
        subject,
        text,
        html,
      },
      {
        from: { email: fromEmail, name: brand },
        to: [{ email: recipientEmail, name: recipientName }],
        subject,
        text,
        html,
      },
      {
        from: { email: fromEmail, name: brand },
        to: [{ email: recipientEmail, name: recipientName }],
        subject,
        textBody: text,
        htmlBody: html,
      },
    ];

    let lastErr = null;
    for (const payload of candidates) {
      try {
        await cfEmail.send(payload);
        return { ok: true };
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || err || '');
        if (!/type|object|email|name|textBody|htmlBody|array|schema|invalid|required|expected/i.test(msg)) {
          return { ok: false, error: `Cloudflare Email Service error: ${msg}` };
        }
      }
    }
    return {
      ok: false,
      error: `Cloudflare Email Service error: ${String(lastErr?.message || lastErr || 'Send failed')}`,
    };
  }

  const resendKey = String(env.RESEND_API_KEY || '').trim();
  const brevoKey = String(env.BREVO_API_KEY || '').trim();

  if (resendKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${resendKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: `${brand} <${fromEmail}>`,
        to: [to],
        subject,
        html,
        text,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return { ok: false, error: `Email delivery failed (${res.status}): ${errBody.slice(0, 140)}` };
    }
    return { ok: true };
  }

  if (brevoKey) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': brevoKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: brand, email: fromEmail },
        to: [{ email: to }],
        subject,
        htmlContent: html,
        textContent: text,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return { ok: false, error: `Email delivery failed (${res.status}): ${errBody.slice(0, 140)}` };
    }
    return { ok: true };
  }

  return { ok: false, error: 'Cloudflare Email Service binding (EMAIL) is not active yet. Enable Email Service in Cloudflare Dashboard.' };
}

function buildAuthEmailTemplate({ brand, title, intro, otp, actionUrl, actionLabel }) {
  // Plain-text values for the text part; HTML-escaped copies for the HTML part (user names are untrusted input).
  const plain = { brand, title, intro, otp, actionUrl, actionLabel };
  brand = escapeHtml(brand);
  title = escapeHtml(title);
  intro = escapeHtml(intro);
  otp = escapeHtml(otp);
  actionLabel = escapeHtml(actionLabel);
  const linkBlock = actionUrl
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;"><tr><td align="center"><a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:13px 30px;background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:700;font-size:14px;">${actionLabel}</a></td></tr></table>`
    : '';
  return {
    html: `<div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:28px;background:#0f172a;color:#e2e8f0;border-radius:16px;border:1px solid #1e293b;">
      <p style="font-size:12px;letter-spacing:0.1em;text-transform:uppercase;color:#818cf8;font-weight:700;margin:0 0 8px;">${brand}</p>
      <h1 style="font-size:22px;color:#ffffff;margin:0 0 12px;">${title}</h1>
      <p style="font-size:14px;line-height:1.6;color:#cbd5e1;margin:0 0 20px;">${intro}</p>
      <div style="background:#020617;border:1px solid #1e293b;border-radius:12px;padding:18px;text-align:center;margin-bottom:16px;">
        <span style="display:block;font-size:11px;text-transform:uppercase;letter-spacing:0.12em;color:#94a3b8;margin-bottom:6px;">Your 6-Digit Security Code</span>
        <strong style="font-size:30px;letter-spacing:0.25em;color:#34d399;font-family:monospace;">${otp}</strong>
      </div>
      ${linkBlock}
      <p style="font-size:12px;color:#64748b;margin:20px 0 0;text-align:center;">This code expires in 15 minutes. If you did not request this, you can safely ignore this email.</p>
    </div>`,
    text: `${plain.brand} — ${plain.title}\n\n${plain.intro}\n\nYour 6-digit code: ${plain.otp}\n${plain.actionUrl ? `${plain.actionLabel}: ${plain.actionUrl}\n` : ''}\nExpires in 15 minutes.`,
  };
}

function buildAccountActiveEmailTemplate({ brand, name, email, plan, controlPanelHost, portalUrl }) {
  const plain = { brand, name, email, plan, controlPanelHost, portalUrl };
  brand = escapeHtml(brand);
  name = escapeHtml(name);
  email = escapeHtml(email);
  plan = escapeHtml(plan);
  controlPanelHost = escapeHtml(controlPanelHost);
  portalUrl = escapeHtml(portalUrl);
  return {
    html: `<div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:28px;background:#0f172a;color:#e2e8f0;border-radius:16px;border:1px solid #1e293b;">
      <p style="font-size:12px;letter-spacing:0.1em;text-transform:uppercase;color:#34d399;font-weight:700;margin:0 0 8px;">${brand} &bull; Account Active</p>
      <h1 style="font-size:22px;color:#ffffff;margin:0 0 12px;">Welcome Aboard, ${name}!</h1>
      <p style="font-size:14px;line-height:1.6;color:#cbd5e1;margin:0 0 20px;">Your email address has been verified and your free hosting account is now <strong>Active</strong>.</p>
      <div style="background:#020617;border:1px solid #1e293b;border-radius:12px;padding:16px;margin-bottom:20px;">
        <p style="margin:0 0 8px;font-size:13px;color:#cbd5e1;"><strong style="color:#94a3b8;">Account Email:</strong> ${email}</p>
        <p style="margin:0 0 8px;font-size:13px;color:#cbd5e1;"><strong style="color:#94a3b8;">Active Plan:</strong> ${plan}</p>
        <p style="margin:0;font-size:13px;color:#cbd5e1;"><strong style="color:#94a3b8;">Control Panel:</strong> <span style="font-family:monospace;">${controlPanelHost}</span></p>
      </div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;">
        <tr>
          <td align="center">
            <a href="${portalUrl}" style="display:inline-block;padding:13px 30px;background:#10b981;color:#022c22;text-decoration:none;border-radius:10px;font-weight:800;font-size:14px;">Open Client Portal</a>
          </td>
        </tr>
      </table>
      <p style="font-size:12px;color:#64748b;margin:20px 0 0;text-align:center;">Thank you for choosing ${brand}. Zero forced ads &bull; Free SSL included.</p>
    </div>`,
    text: `${plain.brand} — Account Active!\n\nHi ${plain.name},\nYour email has been verified and your hosting account is now Active.\n\nAccount Email: ${plain.email}\nActive Plan: ${plain.plan}\nControl Panel: ${plain.controlPanelHost}\n\nOpen Client Portal: ${plain.portalUrl}`,
  };
}

async function getKvJson(db, key) {
  const row = await db.prepare('SELECT value_json FROM site_kv WHERE key = ?').bind(key).first();
  if (!row || !row.value_json) return null;
  try {
    return JSON.parse(row.value_json);
  } catch {
    return null;
  }
}

async function setKvJson(db, key, value) {
  await db
    .prepare(
      'INSERT INTO site_kv (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
    )
    .bind(key, JSON.stringify(value), new Date().toISOString())
    .run();
}

function mapBlogRow(r) {
  let steps;
  if (r.steps_json) {
    try {
      steps = JSON.parse(r.steps_json);
    } catch {
      steps = undefined;
    }
  }
  return {
    id: r.id,
    slug: r.slug,
    category: r.category,
    title: r.title,
    readTime: r.read_time,
    author: r.author,
    publishedAt: r.published_at,
    status: r.status,
    views: Number(r.views || 0),
    gradient: r.gradient,
    summary: r.summary,
    contentHtml: r.content_html,
    steps,
  };
}

function buildUserSubdomain(email, freeSubdomainList) {
  const handle = email
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 18);
  const firstSub =
    String(freeSubdomainList || 'freehostinghub.org')
      .split(',')
      .map((s) => s.trim())
      .find(Boolean) || 'freehostinghub.org';
  return `${handle || 'site'}.${firstSub}`;
}

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'tempmail.com',
  '10minutemail.com',
  'guerrillamail.com',
  'yopmail.com',
  'trashmail.com',
  'throwawaymail.com',
  'temp-mail.org',
  'tempmailo.com',
  'sharklasers.com',
  'guerrillamail.net',
  'getnada.com',
  'dispostable.com',
  'maildrop.cc',
  'mailnesia.com',
  'fakeinbox.com',
  'emailondeck.com',
  'mohmal.com',
  'tempail.com',
  'mintemail.com',
  'mytemp.email',
]);

async function handlePublicStoreApi(request, env) {
  if (request.method !== 'GET') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  }
  if (!env.DB) {
    return jsonResponse({ dbConnected: false, settings: null, plans: null, blogs: null });
  }
  try {
    await ensureD1Schema(env.DB);
    const [settings, plans, blogsResult] = await Promise.all([
      getKvJson(env.DB, 'site_settings'),
      getKvJson(env.DB, 'site_plans'),
      env.DB.prepare('SELECT * FROM blog_posts ORDER BY sort_order ASC, updated_at DESC').all(),
    ]);
    const blogs = blogsResult.results && blogsResult.results.length > 0 ? blogsResult.results.map(mapBlogRow) : null;
    return jsonResponse({ dbConnected: true, settings, plans, blogs });
  } catch (err) {
    return jsonResponse({ dbConnected: false, error: err?.message || 'Database read error', settings: null, plans: null, blogs: null });
  }
}

async function handleContactApi(request, env) {
  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  }
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid request body' }, 400);
  }
  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const topic = String(body.topic || 'General Support').trim();
  const message = String(body.message || '').trim();
  if (name.length < 2 || !email.includes('@') || message.length < 5) {
    return jsonResponse({ ok: false, error: 'Please complete all required fields.' }, 400);
  }
  if (name.length > 100 || email.length > 254 || topic.length > 120 || message.length > 5000) {
    return jsonResponse({ ok: false, error: 'Message is too long. Please shorten it and try again.' }, 400);
  }

  if (!env.DB) {
    return jsonResponse({ ok: true, dbConnected: false });
  }

  const ip = getClientIp(request);
  const limited = await enforceRateLimits(env.DB, [{ bucket: `contact:ip:${ip}`, limit: 5, windowSeconds: 3600 }]);
  if (limited) return limited;

  // The contact form is public, so its sender email is NOT proven. Mark it as verified only when
  // the visitor is signed in as that same email; unverified messages never show up in that user's dashboard.
  let senderVerified = false;
  try {
    const sessionPayload = await readUserSessionPayload(request, env);
    senderVerified = Boolean(sessionPayload && String(sessionPayload.email).toLowerCase() === email);
  } catch {
    senderVerified = false;
  }

  try {
    await ensureD1Schema(env.DB);
    const contactSettings = (await getKvJson(env.DB, 'site_settings')) || {};
    if (!(await verifyTurnstile(env, contactSettings, body.turnstileToken, ip))) {
      return captchaFailedResponse();
    }
    const existing = (await getKvJson(env.DB, 'admin_tickets')) || [];
    const mappedCategory = topic.toLowerCase().includes('abuse')
      ? 'Abuse Report'
      : topic.toLowerCase().includes('bill')
      ? 'Billing & Upgrade'
      : topic.toLowerCase().includes('word') || topic.toLowerCase().includes('php')
      ? 'WordPress & PHP'
      : 'DNS & Domains';

    const newTicket = {
      id: newId('tkt'),
      subject: `${topic} — ${name}`,
      userEmail: email,
      category: mappedCategory,
      priority: 'medium',
      status: 'open',
      source: 'contact_form',
      senderVerified,
      createdAtMs: Date.now(),
      updatedAt: 'Just now',
      messages: [
        {
          sender: 'user',
          text: message,
          time: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
        },
      ],
    };

    await setKvJson(env.DB, 'admin_tickets', [newTicket, ...(Array.isArray(existing) ? existing : [])]);
    return jsonResponse({ ok: true, dbConnected: true, ticketId: newTicket.id });
  } catch {
    return jsonResponse({ ok: true, dbConnected: false });
  }
}

/** Only accept Google-hosted profile photo URLs. */
function safeGoogleAvatarUrl(value) {
  try {
    const u = new URL(String(value || ''));
    if (u.protocol !== 'https:') return '';
    if (!/(^|\.)googleusercontent\.com$/i.test(u.hostname)) return '';
    return u.toString().slice(0, 500);
  } catch {
    return '';
  }
}

async function upsertGoogleUserAndCreateCookie(db, env, secureFlag, verifiedEmail, verifiedName, _settings, avatarUrl = '') {
  const signedInAt = new Date().toISOString();
  const rawName = verifiedEmail.split('@')[0].replace(/[._-]/g, ' ');
  const displayName = verifiedName || rawName.charAt(0).toUpperCase() + rawName.slice(1);
  let userSession = {
    name: displayName,
    email: verifiedEmail,
    domain: '',
    plan: 'Free Forever',
    provider: 'google',
    signedInAt,
  };

  if (db) {
    await ensureD1Schema(db);
    let user = await db.prepare('SELECT * FROM auth_users WHERE email = ?').bind(verifiedEmail).first();
    if (!user) {
      const oauthHash = await hashPasswordPBKDF2(`oauth-${crypto.randomUUID()}`);
      await db
        .prepare(
          'INSERT INTO auth_users (id, name, email, password_hash, domain, plan, provider, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(
          newId('usr'),
          displayName,
          verifiedEmail,
          oauthHash,
          userSession.domain,
          'Free Forever',
          'google',
          'active',
          signedInAt,
        )
        .run();
      user = await db.prepare('SELECT * FROM auth_users WHERE email = ?').bind(verifiedEmail).first();
    }
    if (user?.status === 'suspended') {
      return { suspended: true };
    }
    const safeAvatar = safeGoogleAvatarUrl(avatarUrl);
    if (user && safeAvatar && user.avatar_url !== safeAvatar) {
      await db.prepare('UPDATE auth_users SET avatar_url = ? WHERE email = ?').bind(safeAvatar, verifiedEmail).run();
    }
    if (user && Number(user.email_verified) === 0) {
      // Google has proven ownership of this email. Someone else may have pre-registered it
      // with a password they control, so mark it verified and invalidate that unverified password.
      const freshHash = await hashPasswordPBKDF2(`oauth-${crypto.randomUUID()}`);
      await db
        .prepare("UPDATE auth_users SET email_verified = 1, password_hash = ?, provider = 'google' WHERE email = ?")
        .bind(freshHash, verifiedEmail)
        .run();
      user = await db.prepare('SELECT * FROM auth_users WHERE email = ?').bind(verifiedEmail).first();
    }
    if (user && Number(user.email_proven) === 0) {
      // The password on this account was set while email verification was off, so it may belong to
      // someone who pre-registered this email. Google has now proven ownership: replace that password
      // (this also signs out every session issued with it).
      const provenHash = await hashPasswordPBKDF2(`oauth-${crypto.randomUUID()}`);
      await db
        .prepare("UPDATE auth_users SET email_verified = 1, email_proven = 1, password_hash = ?, provider = 'google' WHERE email = ?")
        .bind(provenHash, verifiedEmail)
        .run();
      user = await db.prepare('SELECT * FROM auth_users WHERE email = ?').bind(verifiedEmail).first();
    }
    if (user) {
      userSession = {
        name: user.name,
        email: user.email,
        domain: user.domain,
        plan: user.plan,
        provider: 'google',
        signedInAt,
      };
    }
  }

  const key = await getUserSigningKey(env);
  let pv;
  if (db) {
    const pvRow = await db.prepare('SELECT password_hash FROM auth_users WHERE email = ?').bind(verifiedEmail).first();
    if (pvRow) pv = await passwordVersion(pvRow.password_hash);
  }
  const token = await signTokenWithKey(
    { ...userSession, pv, iat: signedInAt, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 },
    key,
  );
  const cookie = `${USER_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly;${secureFlag} SameSite=Lax; Max-Age=${7 * 24 * 60 * 60};`;
  return { suspended: false, userSession, cookie };
}

async function handleUserAuthApi(request, env, url) {
  const secureFlag = url.protocol === 'https:' ? ' Secure;' : '';
  const db = env.DB;

  if (url.pathname === '/api/auth/session' && request.method === 'GET') {
    let settings = {};
    if (db) {
      try {
        await ensureD1Schema(db);
        settings = (await getKvJson(db, 'site_settings')) || {};
      } catch {
        settings = {};
      }
    }
    const googleConfigured = Boolean(
      String(env.GOOGLE_CLIENT_ID || settings?.googleClientId || url.searchParams.get('clientId') || '').trim(),
    );
    const emailProviderReady = hasEmailProvider(env);

    try {
      const payload = await readUserSessionPayload(request, env);
      if (!payload || !payload.email) {
        return jsonResponse({ dbConnected: Boolean(db), googleConfigured, emailProviderReady, authenticated: false });
      }
      if (db) {
        const user = await db
          .prepare('SELECT id, name, email, domain, plan, provider, status, email_verified, created_at, password_hash FROM auth_users WHERE email = ?')
          .bind(String(payload.email).toLowerCase())
          .first();
        if (
          !user ||
          user.status === 'suspended' ||
          Number(user.email_verified) === 0 ||
          !(await sessionMatchesUser(payload, user))
        ) {
          return jsonResponse({ dbConnected: true, googleConfigured, emailProviderReady, authenticated: false });
        }
        return jsonResponse({
          dbConnected: true,
          googleConfigured,
          emailProviderReady,
          authenticated: true,
          user: {
            name: user.name,
            email: user.email,
            domain: user.domain,
            plan: user.plan,
            provider: user.provider,
            signedInAt: payload.iat || user.created_at,
          },
        });
      }
      return jsonResponse({
        dbConnected: false,
        googleConfigured,
        emailProviderReady,
        authenticated: true,
        user: {
          name: payload.name || 'Member',
          email: payload.email,
          domain: payload.domain || '',
          plan: payload.plan || 'Free Forever',
          provider: payload.provider || 'google',
          signedInAt: payload.iat || new Date().toISOString(),
        },
      });
    } catch {
      return jsonResponse({ dbConnected: Boolean(db), googleConfigured, emailProviderReady, authenticated: false });
    }
  }

  if (url.pathname === '/api/auth/google/start' && request.method === 'GET') {
    let settings = {};
    if (db) {
      try {
        await ensureD1Schema(db);
        settings = (await getKvJson(db, 'site_settings')) || {};
      } catch {
        settings = {};
      }
    }
    const clientId = String(env.GOOGLE_CLIENT_ID || settings?.googleClientId || url.searchParams.get('clientId') || '').trim();
    const clientSecret = String(env.GOOGLE_CLIENT_SECRET || '').trim();

    if (!clientId) {
      return Response.redirect(`${url.origin}/login/?oauth_error=missing_config`, 302);
    }

    if (clientSecret) {
      const key = await getUserSigningKey(env);
      const state = await signTokenWithKey(
        { nonce: crypto.randomUUID(), exp: Date.now() + 10 * 60 * 1000 },
        key,
      );
      const callbackUri = `${url.origin}/api/auth/google/callback`;
      const googleAuthUrl =
        `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(clientId)}` +
        `&redirect_uri=${encodeURIComponent(callbackUri)}` +
        `&response_type=code&scope=${encodeURIComponent('openid email profile')}` +
        `&state=${encodeURIComponent(state)}&prompt=select_account`;
      const stateCookie = `fhh_oauth_state=${encodeURIComponent(state)}; Path=/; HttpOnly;${secureFlag} SameSite=Lax; Max-Age=600`;
      return new Response(null, {
        status: 302,
        headers: {
          location: googleAuthUrl,
          'set-cookie': stateCookie,
          'cache-control': 'no-store',
        },
      });
    }

    const tokenRedirectUri = `${url.origin}/login/`;
    const googleImplicitUrl =
      `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(clientId)}` +
      `&redirect_uri=${encodeURIComponent(tokenRedirectUri)}` +
      `&response_type=token&scope=${encodeURIComponent('openid email profile')}&prompt=select_account`;
    return Response.redirect(googleImplicitUrl, 302);
  }

  if (url.pathname === '/api/auth/google/callback' && request.method === 'GET') {
    const oauthErr = url.searchParams.get('error');
    const code = url.searchParams.get('code');
    const stateParam = url.searchParams.get('state') || '';
    const clearStateCookie = `fhh_oauth_state=; Path=/; HttpOnly;${secureFlag} SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;

    if (oauthErr || !code) {
      return new Response(null, {
        status: 302,
        headers: {
          location: `${url.origin}/login/?oauth_error=canceled`,
          'set-cookie': clearStateCookie,
        },
      });
    }

    const stateCookie = readCookie(request, 'fhh_oauth_state');
    const key = await getUserSigningKey(env);
    const statePayload = await verifyTokenWithKey(stateParam, key);
    if (!stateCookie || stateCookie !== stateParam || !statePayload) {
      return new Response(null, {
        status: 302,
        headers: {
          location: `${url.origin}/login/?oauth_error=failed`,
          'set-cookie': clearStateCookie,
        },
      });
    }

    let settings = {};
    if (db) {
      try {
        await ensureD1Schema(db);
        settings = (await getKvJson(db, 'site_settings')) || {};
      } catch {
        settings = {};
      }
    }
    const clientId = String(env.GOOGLE_CLIENT_ID || settings?.googleClientId || '').trim();
    const clientSecret = String(env.GOOGLE_CLIENT_SECRET || '').trim();

    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: `${url.origin}/api/auth/google/callback`,
          grant_type: 'authorization_code',
        }).toString(),
      });
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData.access_token) {
        return new Response(null, {
          status: 302,
          headers: { location: `${url.origin}/login/?oauth_error=failed`, 'set-cookie': clearStateCookie },
        });
      }

      const gRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { authorization: `Bearer ${tokenData.access_token}` },
      });
      const profile = await gRes.json();
      const verifiedEmail = String(profile?.email || '').trim().toLowerCase();
      const googleEmailUnverified = profile?.email_verified === false || profile?.email_verified === 'false';
      if (!gRes.ok || googleEmailUnverified || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(verifiedEmail)) {
        return new Response(null, {
          status: 302,
          headers: { location: `${url.origin}/login/?oauth_error=failed`, 'set-cookie': clearStateCookie },
        });
      }

      const result = await upsertGoogleUserAndCreateCookie(
        db,
        env,
        secureFlag,
        verifiedEmail,
        String(profile?.name || '').trim(),
        settings,
        String(profile?.picture || ''),
      );
      if (result.suspended) {
        return new Response(null, {
          status: 302,
          headers: { location: `${url.origin}/login/?oauth_error=suspended`, 'set-cookie': clearStateCookie },
        });
      }

      const headers = new Headers();
      headers.set('location', `${url.origin}/dashboard/`);
      headers.append('set-cookie', clearStateCookie);
      headers.append('set-cookie', result.cookie);
      headers.set('cache-control', 'no-store');
      return new Response(null, { status: 302, headers });
    } catch {
      return new Response(null, {
        status: 302,
        headers: { location: `${url.origin}/login/?oauth_error=failed`, 'set-cookie': clearStateCookie },
      });
    }
  }

  if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
    const expired = `${USER_COOKIE}=; Path=/; HttpOnly;${secureFlag} SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
    return jsonResponse({ ok: true }, 200, { 'set-cookie': expired });
  }

  if (!db) {
    return jsonResponse({ ok: false, dbConnected: false, error: 'D1 database binding is not attached.' }, 503);
  }

  await ensureD1Schema(db);
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid request payload.' }, 400);
  }

  const email = String(body.email || '').trim().toLowerCase();
  const remember = body.remember !== false;
  const clientIp = getClientIp(request);

  // Brute-force & spam protection for every public auth endpoint (per IP and per target email).
  const authRateRules = {
    '/api/auth/register': [{ bucket: `register:ip:${clientIp}`, limit: 10, windowSeconds: 3600 }],
    '/api/auth/login': [
      { bucket: `login:ip:${clientIp}`, limit: 30, windowSeconds: 900 },
      { bucket: `login:email:${email}`, limit: 10, windowSeconds: 900 },
    ],
    '/api/auth/verify-email': [
      { bucket: `otp:ip:${clientIp}`, limit: 30, windowSeconds: 900 },
      { bucket: `otp:verify:${email}`, limit: 10, windowSeconds: 900 },
    ],
    '/api/auth/verify-reset-otp': [
      { bucket: `otp:ip:${clientIp}`, limit: 30, windowSeconds: 900 },
      { bucket: `otp:reset:${email}`, limit: 10, windowSeconds: 900 },
    ],
    '/api/auth/reset': [
      { bucket: `reset:ip:${clientIp}`, limit: 20, windowSeconds: 900 },
      { bucket: `reset:email:${email}`, limit: 10, windowSeconds: 900 },
    ],
    '/api/auth/resend-verification': [
      { bucket: `mail:ip:${clientIp}`, limit: 10, windowSeconds: 3600 },
      { bucket: `mail:verify:${email}`, limit: 3, windowSeconds: 900 },
    ],
    '/api/auth/forgot': [
      { bucket: `mail:ip:${clientIp}`, limit: 10, windowSeconds: 3600 },
      { bucket: `mail:forgot:${email}`, limit: 3, windowSeconds: 900 },
    ],
    '/api/auth/google': [{ bucket: `google:ip:${clientIp}`, limit: 30, windowSeconds: 900 }],
    '/api/auth/change-password': [{ bucket: `chpass:ip:${clientIp}`, limit: 10, windowSeconds: 900 }],
  };
  if (request.method === 'POST' && authRateRules[url.pathname]) {
    const limited = await enforceRateLimits(db, authRateRules[url.pathname]);
    if (limited) return limited;
  }

  if (url.pathname === '/api/auth/register' && request.method === 'POST') {
    const name = String(body.name || '').trim();
    const password = String(body.password || '');
    const settings = (await getKvJson(db, 'site_settings')) || {};

    if (settings.allowRegistrations === false) {
      return jsonResponse({ ok: false, error: 'New user registrations are temporarily paused.' }, 403);
    }
    if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 6) {
      return jsonResponse({ ok: false, error: 'Valid name, email, and 6+ char password are required.' }, 400);
    }
    if (name.length > 60 || email.length > 254 || password.length > 128) {
      return jsonResponse({ ok: false, error: 'Name (max 60), email or password (max 128 chars) is too long.' }, 400);
    }
    if (!(await verifyTurnstile(env, settings, body.turnstileToken, clientIp))) {
      return captchaFailedResponse();
    }
    const emailDomain = email.split('@')[1] || '';
    if (settings.blockDisposableEmails !== false && DISPOSABLE_DOMAINS.has(emailDomain)) {
      return jsonResponse({ ok: false, error: 'Disposable email addresses are blocked.' }, 400);
    }

    const existing = await db.prepare('SELECT id, email_verified FROM auth_users WHERE email = ?').bind(email).first();
    if (existing) {
      if (Number(existing.email_verified) === 0 && hasEmailProvider(env)) {
        return jsonResponse(
          {
            ok: false,
            requiresVerification: true,
            email,
            error: 'This email is already registered but awaiting verification. Enter your 6-digit code or click Resend Code.',
          },
          409,
        );
      }
      return jsonResponse({ ok: false, error: 'An account with this email already exists. Please sign in.' }, 409);
    }

    const emailProviderReady = hasEmailProvider(env);
    const shouldVerifyEmail = emailProviderReady && settings.requireEmailVerification !== false;
    const id = newId('usr');
    const domain = '';
    const passwordHash = await hashPasswordPBKDF2(password);
    const createdAt = new Date().toISOString();

    await db
      .prepare(
        'INSERT INTO auth_users (id, name, email, password_hash, domain, plan, provider, status, email_verified, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(id, name, email, passwordHash, domain, 'Free Forever', 'email', 'active', shouldVerifyEmail ? 0 : 1, createdAt)
      .run();
    if (!shouldVerifyEmail) {
      // No code was emailed, so this email address is not proven to belong to the registrant.
      await markEmailUnproven(db, email);
    }

    if (shouldVerifyEmail) {
      const otp = await issueEmailOtp(db, email, 'verify_email');
      const verifyUrl = `${url.origin}/login/?verify_email=${encodeURIComponent(email)}&code=${otp}`;
      const tpl = buildAuthEmailTemplate({
        brand: String(settings.brandName || 'Free Hosting Hub'),
        title: 'Verify Your Email Address',
        intro: `Welcome ${name}! Enter the 6-digit verification code below or click the verification button to activate your free hosting account.`,
        otp,
        actionUrl: verifyUrl,
        actionLabel: 'Verify Email',
      });
      const mailRes = await sendTransactionalEmail(env, settings, {
        to: email,
        toName: name,
        subject: `Verify your ${settings.brandName || 'Free Hosting Hub'} account`,
        ...tpl,
      });
      if (!mailRes.ok) {
        await db.prepare('DELETE FROM auth_users WHERE id = ?').bind(id).run();
        return jsonResponse({ ok: false, error: mailRes.error || 'Failed to send verification email.' }, 502);
      }
      return jsonResponse({
        ok: true,
        dbConnected: true,
        requiresVerification: true,
        email,
        message: 'Verification code sent! Check your inbox to activate your account.',
      });
    }

    const userSession = { name, email, domain, plan: 'Free Forever', provider: 'email', signedInAt: createdAt };
    const key = await getUserSigningKey(env);
    const ttlMs = remember ? 7 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
    const token = await signTokenWithKey(
      { email, pv: await passwordVersion(passwordHash), iat: createdAt, exp: Date.now() + ttlMs },
      key,
    );
    const maxAgeAttr = remember ? ` Max-Age=${7 * 24 * 60 * 60};` : '';
    const cookie = `${USER_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly;${secureFlag} SameSite=Lax;${maxAgeAttr}`;

    return jsonResponse({ ok: true, dbConnected: true, user: userSession }, 200, { 'set-cookie': cookie });
  }

  if (url.pathname === '/api/auth/verify-email' && request.method === 'POST') {
    const code = String(body.code || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || code.length < 4) {
      return jsonResponse({ ok: false, error: 'Please enter a valid email and 6-digit verification code.' }, 400);
    }
    const valid = await consumeEmailOtp(db, email, 'verify_email', code);
    if (!valid) {
      return jsonResponse({ ok: false, error: 'Invalid or expired verification code. Click Resend Code to get a fresh one.' }, 400);
    }
    const preUser = await db.prepare('SELECT email_verified FROM auth_users WHERE email = ?').bind(email).first();
    await db.prepare('UPDATE auth_users SET email_verified = 1 WHERE email = ?').bind(email).run();
    const user = await db.prepare('SELECT * FROM auth_users WHERE email = ?').bind(email).first();
    if (!user) {
      return jsonResponse({ ok: false, error: 'Account not found.' }, 404);
    }

    if (hasEmailProvider(env) && preUser && Number(preUser.email_verified) === 0) {
      try {
        const settings = (await getKvJson(db, 'site_settings')) || {};
        const brand = String(settings.brandName || 'Free Hosting Hub');
        const activeTpl = buildAccountActiveEmailTemplate({
          brand,
          name: user.name,
          email: user.email,
          domain: user.domain,
          plan: user.plan || 'Free Forever',
          controlPanelHost: String(settings.controlPanelHost || 'cpanel.freehostinghub.com'),
          portalUrl: `${url.origin}/login/`,
        });
        await sendTransactionalEmail(env, settings, {
          to: user.email,
          toName: user.name,
          subject: `Your ${brand} account is now active!`,
          ...activeTpl,
        });
      } catch {
        // Non-blocking activation confirmation
      }
    }

    const signedInAt = new Date().toISOString();
    const userSession = {
      name: user.name,
      email: user.email,
      domain: user.domain,
      plan: user.plan,
      provider: user.provider,
      signedInAt,
    };
    const key = await getUserSigningKey(env);
    const token = await signTokenWithKey(
      {
        email: user.email,
        pv: await passwordVersion(user.password_hash),
        iat: signedInAt,
        exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
      },
      key,
    );
    const cookie = `${USER_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly;${secureFlag} SameSite=Lax; Max-Age=${7 * 24 * 60 * 60};`;
    return jsonResponse({ ok: true, dbConnected: true, user: userSession }, 200, { 'set-cookie': cookie });
  }

  if (url.pathname === '/api/auth/resend-verification' && request.method === 'POST') {
    if (!hasEmailProvider(env)) {
      return jsonResponse({ ok: false, error: 'Email provider (RESEND_API_KEY / BREVO_API_KEY) is not configured in Cloudflare Secrets.' }, 503);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ ok: false, error: 'Valid email is required.' }, 400);
    }
    const user = await db.prepare('SELECT name, email_verified FROM auth_users WHERE email = ?').bind(email).first();
    if (!user) {
      return jsonResponse({ ok: false, error: 'No account found with this email.' }, 404);
    }
    if (Number(user.email_verified) === 1) {
      return jsonResponse({ ok: false, error: 'Email is already verified. You can sign in directly.' }, 400);
    }
    const settings = (await getKvJson(db, 'site_settings')) || {};
    const otp = await issueEmailOtp(db, email, 'verify_email');
    const verifyUrl = `${url.origin}/login/?verify_email=${encodeURIComponent(email)}&code=${otp}`;
    const tpl = buildAuthEmailTemplate({
      brand: String(settings.brandName || 'Free Hosting Hub'),
      title: 'Your New Verification Code',
      intro: `Hi ${user.name}, use the fresh 6-digit code below or click the button to verify your email address.`,
      otp,
      actionUrl: verifyUrl,
      actionLabel: 'Verify Email',
    });
    const mailRes = await sendTransactionalEmail(env, settings, {
      to: email,
      toName: user.name,
      subject: `Verification code for ${settings.brandName || 'Free Hosting Hub'}`,
      ...tpl,
    });
    if (!mailRes.ok) {
      return jsonResponse({ ok: false, error: mailRes.error || 'Unable to send verification email.' }, 502);
    }
    return jsonResponse({ ok: true, dbConnected: true, message: 'A new 6-digit verification code has been sent to your email.' });
  }

  if (url.pathname === '/api/auth/login' && request.method === 'POST') {
    const password = String(body.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 6 || password.length > 1024) {
      return jsonResponse({ ok: false, error: 'Please enter a valid email and password.' }, 400);
    }

    const settings = (await getKvJson(db, 'site_settings')) || {};
    const user = await db.prepare('SELECT * FROM auth_users WHERE email = ?').bind(email).first();

    if (!user) {
      return jsonResponse({ ok: false, error: 'No account found with this email. Please create a new account.' }, 401);
    }
    if (user.status === 'suspended') {
      return jsonResponse({ ok: false, error: 'This account has been suspended. Contact support.' }, 403);
    }

    const valid = await verifyPasswordPBKDF2(password, user.password_hash);
    if (!valid) {
      return jsonResponse({ ok: false, error: 'Incorrect password. Please try again or reset it.' }, 401);
    }

    if (hasEmailProvider(env) && settings.requireEmailVerification !== false && Number(user.email_verified) === 0) {
      return jsonResponse(
        {
          ok: false,
          requiresVerification: true,
          email: user.email,
          error: 'Email verification required before sign in. Enter your 6-digit code or click Resend Code.',
        },
        403,
      );
    }

    if (Number(user.email_verified) === 0) {
      // Verification is switched off (or no email provider), so this sign-in is allowed. Mark the account
      // verified so the dashboard and session checks accept it too, but remember the email was never proven.
      await db.prepare('UPDATE auth_users SET email_verified = 1 WHERE email = ?').bind(user.email).run();
      await markEmailUnproven(db, user.email);
    }

    const signedInAt = new Date().toISOString();
    const userSession = {
      name: user.name,
      email: user.email,
      domain: user.domain,
      plan: user.plan,
      provider: user.provider,
      signedInAt,
    };
    const key = await getUserSigningKey(env);
    const ttlMs = remember ? 7 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
    const token = await signTokenWithKey(
      { email: user.email, pv: await passwordVersion(user.password_hash), iat: signedInAt, exp: Date.now() + ttlMs },
      key,
    );
    const maxAgeAttr = remember ? ` Max-Age=${7 * 24 * 60 * 60};` : '';
    const cookie = `${USER_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly;${secureFlag} SameSite=Lax;${maxAgeAttr}`;

    return jsonResponse({ ok: true, dbConnected: true, user: userSession }, 200, { 'set-cookie': cookie });
  }

  if (url.pathname === '/api/auth/google' && request.method === 'POST') {
    const settings = (await getKvJson(db, 'site_settings')) || {};
    const accessToken = String(body.accessToken || '').trim();
    if (!accessToken) {
      return jsonResponse({ ok: false, error: 'Google OAuth access token is required.' }, 401);
    }

    // The access token must have been issued to OUR Google client. Without this check a token
    // obtained by any other website (for the same Google user) could be replayed here to log in.
    const expectedClientId = String(env.GOOGLE_CLIENT_ID || settings?.googleClientId || '').trim();
    if (!expectedClientId) {
      return jsonResponse({ ok: false, error: 'Google sign-in is not configured on the server.' }, 503);
    }

    let verifiedEmail = '';
    let verifiedName = '';
    let verifiedPicture = '';
    try {
      const infoRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`,
      );
      const tokenInfo = await infoRes.json().catch(() => ({}));
      if (!infoRes.ok || (tokenInfo.aud !== expectedClientId && tokenInfo.azp !== expectedClientId)) {
        return jsonResponse({ ok: false, error: 'Google OAuth token verification failed.' }, 401);
      }
      const gRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      if (!gRes.ok) {
        return jsonResponse({ ok: false, error: 'Google OAuth token verification failed.' }, 401);
      }
      const profile = await gRes.json();
      if (!profile || !profile.email) {
        return jsonResponse({ ok: false, error: 'Google account email not returned.' }, 401);
      }
      if (profile.email_verified === false || profile.email_verified === 'false') {
        return jsonResponse({ ok: false, error: 'Your Google account email is not verified.' }, 401);
      }
      verifiedEmail = String(profile.email).trim().toLowerCase();
      verifiedName = String(profile.name || '').trim();
      verifiedPicture = String(profile.picture || '');
    } catch {
      return jsonResponse({ ok: false, error: 'Unable to reach Google verification service.' }, 502);
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(verifiedEmail)) {
      return jsonResponse({ ok: false, error: 'Valid Google email is required.' }, 400);
    }

    const result = await upsertGoogleUserAndCreateCookie(db, env, secureFlag, verifiedEmail, verifiedName, settings, verifiedPicture);
    if (result.suspended) {
      return jsonResponse({ ok: false, error: 'This account has been suspended. Contact support.' }, 403);
    }
    return jsonResponse({ ok: true, dbConnected: true, user: result.userSession }, 200, { 'set-cookie': result.cookie });
  }

  if (url.pathname === '/api/auth/forgot' && request.method === 'POST') {
    if (!hasEmailProvider(env)) {
      return jsonResponse(
        {
          ok: false,
          emailConfigured: false,
          error: 'Password reset emails require Cloudflare Email Service (EMAIL binding) to be active.',
        },
        503,
      );
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({ ok: false, error: 'Please enter a valid account email address.' }, 400);
    }
    const forgotSettings = (await getKvJson(db, 'site_settings')) || {};
    if (!(await verifyTurnstile(env, forgotSettings, body.turnstileToken, clientIp))) {
      return captchaFailedResponse();
    }
    const existing = await db.prepare('SELECT name FROM auth_users WHERE email = ?').bind(email).first();
    if (existing) {
      const settings = (await getKvJson(db, 'site_settings')) || {};
      const otp = await issueEmailOtp(db, email, 'reset_password');
      const tpl = buildAuthEmailTemplate({
        brand: String(settings.brandName || 'Free Hosting Hub'),
        title: 'Password Reset Code',
        intro: `Hi ${existing.name || 'Member'}, enter this 6-digit security code on the Reset Password page to set a new password.`,
        otp,
      });
      const mailRes = await sendTransactionalEmail(env, settings, {
        to: email,
        toName: existing.name,
        subject: `Password reset code for ${settings.brandName || 'Free Hosting Hub'}`,
        ...tpl,
      });
      if (!mailRes.ok) {
        return jsonResponse({ ok: false, error: mailRes.error || 'Failed to send reset email.' }, 502);
      }
    }
    return jsonResponse({
      ok: true,
      dbConnected: true,
      emailSent: true,
      message: 'If an account matches that email, a 6-digit password reset code has been sent.',
    });
  }

  if (url.pathname === '/api/auth/verify-reset-otp' && request.method === 'POST') {
    if (!hasEmailProvider(env)) {
      return jsonResponse(
        {
          ok: false,
          emailConfigured: false,
          error: 'Password reset requires Cloudflare Email Service (EMAIL binding) for OTP verification.',
        },
        503,
      );
    }
    const code = String(body.code || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || code.length < 4) {
      return jsonResponse({ ok: false, error: 'Please enter a valid email and 6-digit reset code.' }, 400);
    }
    const otpValid = await consumeEmailOtp(db, email, 'reset_password', code);
    if (!otpValid) {
      return jsonResponse({ ok: false, error: 'Invalid or expired 6-digit reset code.' }, 400);
    }
    const resetUser = await db.prepare('SELECT password_hash FROM auth_users WHERE email = ?').bind(email).first();
    if (!resetUser) {
      return jsonResponse({ ok: false, error: 'Invalid or expired 6-digit reset code.' }, 400);
    }
    const key = await getUserSigningKey(env);
    // pv binds the token to the current password, so it stops working once the password is changed (single use).
    const resetToken = await signTokenWithKey(
      { purpose: 'reset_password', email, pv: await passwordVersion(resetUser.password_hash), exp: Date.now() + 10 * 60 * 1000 },
      key,
    );
    return jsonResponse({
      ok: true,
      dbConnected: true,
      verified: true,
      resetToken,
      message: 'Security code verified! Enter and confirm your new password.',
    });
  }

  if (url.pathname === '/api/auth/reset' && request.method === 'POST') {
    if (!hasEmailProvider(env)) {
      return jsonResponse(
        {
          ok: false,
          emailConfigured: false,
          error: 'Password reset requires Cloudflare Email Service (EMAIL binding) for OTP delivery.',
        },
        503,
      );
    }
    const code = String(body.code || '').trim();
    const resetToken = String(body.resetToken || '').trim();
    const newPassword = String(body.newPassword || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || newPassword.length < 6) {
      return jsonResponse({ ok: false, error: 'Valid email and 6+ character new password are required.' }, 400);
    }

    if (newPassword.length > 128) {
      return jsonResponse({ ok: false, error: 'New password must be 128 characters or fewer.' }, 400);
    }

    let authorized = false;
    if (resetToken) {
      const key = await getUserSigningKey(env);
      const tokenPayload = await verifyTokenWithKey(resetToken, key);
      const targetUser = await db.prepare('SELECT password_hash FROM auth_users WHERE email = ?').bind(email).first();
      if (
        tokenPayload &&
        targetUser &&
        tokenPayload.purpose === 'reset_password' &&
        String(tokenPayload.email || '').trim().toLowerCase() === email &&
        tokenPayload.pv === (await passwordVersion(targetUser.password_hash))
      ) {
        authorized = true;
      } else {
        return jsonResponse({ ok: false, error: 'Reset session expired. Please request a new code.' }, 400);
      }
    } else if (code.length >= 4) {
      authorized = await consumeEmailOtp(db, email, 'reset_password', code);
      if (!authorized) {
        return jsonResponse({ ok: false, error: 'Invalid or expired 6-digit reset code.' }, 400);
      }
    } else {
      return jsonResponse({ ok: false, error: 'Verified OTP reset token is required.' }, 400);
    }

    const newHash = await hashPasswordPBKDF2(newPassword);
    await db
      .prepare('UPDATE auth_users SET password_hash = ?, email_verified = 1 WHERE email = ?')
      .bind(newHash, email)
      .run();
    await markEmailProven(db, email);
    return jsonResponse({ ok: true, dbConnected: true });
  }

  if (url.pathname === '/api/auth/change-password' && request.method === 'POST') {
    const payload = await readUserSessionPayload(request, env);
    if (!payload || !payload.email) {
      return jsonResponse({ ok: false, error: 'Unauthorized. Please sign in first.' }, 401);
    }
    const authEmail = String(payload.email).trim().toLowerCase();
    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '');
    if (newPassword.length < 6) {
      return jsonResponse({ ok: false, error: 'New password must be at least 6 characters.' }, 400);
    }
    if (newPassword.length > 128) {
      return jsonResponse({ ok: false, error: 'New password must be 128 characters or fewer.' }, 400);
    }
    const user = await db.prepare('SELECT * FROM auth_users WHERE email = ?').bind(authEmail).first();
    if (!user) {
      return jsonResponse({ ok: false, error: 'Account not found.' }, 404);
    }
    if (user.status === 'suspended' || !(await sessionMatchesUser(payload, user))) {
      return jsonResponse({ ok: false, error: 'Unauthorized. Please sign in first.' }, 401);
    }
    if (user.provider === 'email') {
      const match = await verifyPasswordPBKDF2(currentPassword, user.password_hash);
      if (!match) {
        return jsonResponse({ ok: false, error: 'Current password is incorrect.' }, 401);
      }
    }
    const newHash = await hashPasswordPBKDF2(newPassword);
    await db.prepare('UPDATE auth_users SET password_hash = ? WHERE email = ?').bind(newHash, authEmail).run();
    // Other devices are signed out (their pv no longer matches); this device gets a fresh session.
    const key = await getUserSigningKey(env);
    const refreshedAt = new Date().toISOString();
    const freshToken = await signTokenWithKey(
      { email: authEmail, pv: await passwordVersion(newHash), iat: refreshedAt, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 },
      key,
    );
    const freshCookie = `${USER_COOKIE}=${encodeURIComponent(freshToken)}; Path=/; HttpOnly;${secureFlag} SameSite=Lax; Max-Age=${7 * 24 * 60 * 60};`;
    return jsonResponse(
      { ok: true, dbConnected: true, message: 'Password updated successfully.' },
      200,
      { 'set-cookie': freshCookie },
    );
  }

  if (url.pathname === '/api/auth/update-profile' && request.method === 'POST') {
    const payload = await readUserSessionPayload(request, env);
    if (!payload || !payload.email) {
      return jsonResponse({ ok: false, error: 'Unauthorized. Please sign in first.' }, 401);
    }
    const authEmail = String(payload.email).trim().toLowerCase();
    const profileUser = await db.prepare('SELECT status, password_hash FROM auth_users WHERE email = ?').bind(authEmail).first();
    if (!profileUser || profileUser.status === 'suspended' || !(await sessionMatchesUser(payload, profileUser))) {
      return jsonResponse({ ok: false, error: 'Unauthorized. Please sign in first.' }, 401);
    }
    const nextName = String(body.name || '').trim();
    if (nextName.length < 2 || nextName.length > 60) {
      return jsonResponse({ ok: false, error: 'Display name must be between 2 and 60 characters.' }, 400);
    }
    await db.prepare('UPDATE auth_users SET name = ? WHERE email = ?').bind(nextName, authEmail).run();
    return jsonResponse({ ok: true, dbConnected: true, name: nextName, message: 'Profile name updated successfully.' });
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

// ---------------------------------------------------------------------------
// MyOwnFreeHost (MOFH / iFastNet) hosting backend
// Secrets (Cloudflare Variables & Secrets):
//   MOFH_API_USERNAME, MOFH_API_PASSWORD  - from MOFH reseller panel → API → Setup WHM API
//   MOFH_PLAN                             - package name from MOFH → Quotas & Packages
//   MOFH_API_URL      (optional)          - proxy URL with a fixed IP (MOFH only accepts whitelisted IPs,
//                                           Cloudflare Workers do not have one). Default: https://panel.myownfreehost.net
//   MOFH_PROXY_SECRET (optional)          - shared secret sent to the proxy in the X-Proxy-Secret header
//   MOFH_CALLBACK_SECRET                  - secret token for the MOFH callback URL
// ---------------------------------------------------------------------------

const MOFH_MAX_ACCOUNTS_PER_PERSON = 3; // MOFH rule: max 3 free accounts per person

function mofhConfigured(env) {
  return Boolean(
    String(env.MOFH_API_USERNAME || '').trim() &&
      String(env.MOFH_API_PASSWORD || '').trim() &&
      String(env.MOFH_PLAN || '').trim(),
  );
}

function mofhBaseUrl(env) {
  const raw = String(env.MOFH_API_URL || 'https://panel.myownfreehost.net').trim().replace(/\/+$/, '');
  return raw.replace(/\/(xml|json)-api$/, '');
}

/** Calls an MOFH endpoint. MOFH always answers HTTP 200, so the body must be inspected by the caller. */
async function mofhRequest(env, path, params, method = 'POST') {
  const base = mofhBaseUrl(env);
  const apiUser = String(env.MOFH_API_USERNAME || '').trim();
  const apiKey = String(env.MOFH_API_PASSWORD || '').trim();
  const headers = {
    authorization: `Basic ${btoa(`${apiUser}:${apiKey}`)}`,
    'user-agent': 'FreeHostingHub/1.0',
  };
  const proxySecret = String(env.MOFH_PROXY_SECRET || '').trim();
  if (proxySecret) headers['x-proxy-secret'] = proxySecret;

  let res;
  if (method === 'GET') {
    const qs = new URLSearchParams({ api_user: apiUser, api_key: apiKey, ...params });
    res = await fetch(`${base}${path}?${qs.toString()}`, { method: 'GET', headers });
  } else {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    res = await fetch(`${base}${path}`, { method: 'POST', headers, body: new URLSearchParams(params).toString() });
  }
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Hosting API unreachable (HTTP ${res.status}).`);
  }
  if (/does not match the allowed ip address/i.test(text)) {
    throw new Error(
      'MOFH rejected the server IP. Add your proxy server IP in MOFH → API → Setup WHM API → Allowed IP, and set MOFH_API_URL to that proxy.',
    );
  }
  if (/api key you are using appears to be invalid/i.test(text)) {
    throw new Error('MOFH API username/password is invalid. Check MOFH_API_USERNAME and MOFH_API_PASSWORD.');
  }
  return text;
}

function xmlTag(text, tag) {
  const m = String(text).match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? m[1].trim() : '';
}

/** Parses an MOFH account response (XML or JSON) into { ok, message, vpUsername }. */
function parseMofhAccountResponse(text) {
  const raw = String(text || '').trim();
  if (raw.startsWith('{')) {
    try {
      const data = JSON.parse(raw);
      const result = Array.isArray(data?.result) ? data.result[0] : data?.result || data?.cpanelresult?.data || {};
      const status = Number(result?.status ?? result?.result ?? 0);
      return {
        ok: status === 1,
        message: String(result?.statusmsg || result?.reason || data?.cpanelresult?.error || ''),
        vpUsername: String(result?.options?.vpusername || ''),
      };
    } catch {
      // fall through to XML parsing
    }
  }
  const status = Number(xmlTag(raw, 'status') || 0);
  return {
    ok: status === 1,
    message: xmlTag(raw, 'statusmsg') || raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300),
    vpUsername: xmlTag(raw, 'vpusername'),
  };
}

function randomMofhUsername() {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let out = letters[bytes[0] % letters.length];
  for (let i = 1; i < 8; i += 1) out += chars[bytes[i] % chars.length];
  return out;
}

function randomHostingPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(14));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

async function getHostingCryptoKey(env) {
  let secret = String(env.ADMIN_SESSION_SECRET || env.USER_SESSION_SECRET || env.ADMIN_PASSWORD || '');
  if (!secret) secret = await getOrCreateStoredUserSecret(env.DB);
  const raw = await crypto.subtle.digest('SHA-256', encoder.encode(`fhh-hosting:${secret}`));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** Hosting passwords are stored AES-GCM encrypted (never in plain text). */
async function encryptSecretValue(env, value) {
  const key = await getHostingCryptoKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(value)));
  return `${toBase64Url(iv)}.${toBase64Url(cipher)}`;
}

async function decryptSecretValue(env, stored) {
  try {
    const [ivPart, dataPart] = String(stored || '').split('.');
    if (!ivPart || !dataPart) return '';
    const key = await getHostingCryptoKey(env);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64Url(ivPart) }, key, fromBase64Url(dataPart));
    return decoder.decode(plain);
  } catch {
    return '';
  }
}

async function ensureHostingSchema(db) {
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS hosting_accounts (id TEXT PRIMARY KEY, email TEXT NOT NULL, label TEXT NOT NULL DEFAULT '', mofh_username TEXT NOT NULL UNIQUE, vp_username TEXT NOT NULL DEFAULT '', domain TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', status_reason TEXT NOT NULL DEFAULT '', password_enc TEXT NOT NULL DEFAULT '', sql_cluster TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    )
    .run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_hosting_accounts_email ON hosting_accounts (email)').run();
}

// Same defaults as siteConfig.freeSubdomains (used until the admin saves Settings to D1).
// They must match the subdomain domains added in the MOFH reseller panel.
const DEFAULT_FREE_SUBDOMAINS = 'freehostinghub.org, fhhub.app, sitehub.me, cloudhub.is-great.org';

function getFreeSubdomainExtensions(settings) {
  return String(settings?.freeSubdomainList || DEFAULT_FREE_SUBDOMAINS)
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/^\.+/, ''))
    .filter((s) => /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(s));
}

/** Builds and validates the requested hosting domain (free subdomain or custom domain). */
function resolveRequestedHostingDomain(body, settings) {
  const mode = String(body?.mode || 'subdomain') === 'custom' ? 'custom' : 'subdomain';
  if (mode === 'subdomain') {
    const label = String(body?.subdomain || '').trim().toLowerCase();
    const extension = String(body?.extension || '').trim().toLowerCase();
    const allowed = getFreeSubdomainExtensions(settings);
    if (!/^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])?$/.test(label) || label.length < 3) {
      return { error: 'Subdomain must be 3–32 characters: letters, numbers and hyphens only.' };
    }
    if (!allowed.includes(extension)) {
      return { error: 'Please choose one of the available free subdomain extensions.' };
    }
    return { domain: `${label}.${extension}` };
  }
  const domain = String(body?.domain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/^www\./, '');
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/.test(domain)) {
    return { error: 'Please enter a valid domain name, e.g. mybrand.com' };
  }
  const own = getFreeSubdomainExtensions(settings);
  if (own.includes(domain)) {
    return { error: 'This domain cannot be used.' };
  }
  return { domain };
}

function publicHostingAccount(row, extra = {}) {
  return {
    id: row.id,
    label: row.label,
    domain: row.domain,
    username: row.vp_username || '',
    status: row.status,
    statusReason: row.status_reason || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...extra,
  };
}

async function handleClientHostingApi(request, env, url, userEmail, settings) {
  const db = env.DB;
  await ensureHostingSchema(db);
  const configured = mofhConfigured(env);
  const controlPanelHost = String(settings?.controlPanelHost || '').trim();
  const maxAccounts = Math.max(
    1,
    Math.min(Number(settings?.maxFreeAccountsPerUser) || MOFH_MAX_ACCOUNTS_PER_PERSON, MOFH_MAX_ACCOUNTS_PER_PERSON),
  );

  if (url.pathname === '/api/client/hosting' && request.method === 'GET') {
    const rows = await db
      .prepare("SELECT * FROM hosting_accounts WHERE email = ? AND status != 'deleted' ORDER BY created_at ASC")
      .bind(userEmail)
      .all();
    return jsonResponse({
      ok: true,
      configured,
      maxAccounts,
      controlPanelHost,
      extensions: getFreeSubdomainExtensions(settings),
      accounts: (rows.results || []).map((r) => publicHostingAccount(r)),
    });
  }

  let body = {};
  if (request.method === 'POST') {
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
    }
  }

  if (url.pathname === '/api/client/hosting/password' && request.method === 'POST') {
    const row = await db
      .prepare('SELECT * FROM hosting_accounts WHERE id = ? AND email = ?')
      .bind(String(body.id || ''), userEmail)
      .first();
    if (!row || row.status === 'deleted') return jsonResponse({ ok: false, error: 'Hosting account not found.' }, 404);
    if (body.action === 'reveal') {
      const revealLimited = await enforceRateLimits(db, [{ bucket: `hosting:reveal:${userEmail}`, limit: 30, windowSeconds: 3600 }]);
      if (revealLimited) return revealLimited;
      return jsonResponse({ ok: true, password: await decryptSecretValue(env, row.password_enc) });
    }
    if (!configured) return jsonResponse({ ok: false, configured: false, error: 'Hosting backend is not configured yet.' }, 503);
    if (row.status !== 'active') {
      return jsonResponse({ ok: false, error: 'Password can be changed only when the account is active.' }, 400);
    }
    const pwLimited = await enforceRateLimits(db, [{ bucket: `hosting:passwd:${userEmail}`, limit: 5, windowSeconds: 3600 }]);
    if (pwLimited) return pwLimited;
    const newPassword = String(body.newPassword || '');
    if (newPassword.length < 8 || newPassword.length > 32 || !/^[A-Za-z0-9!@#%^*_+=.-]+$/.test(newPassword)) {
      return jsonResponse(
        { ok: false, error: 'Password must be 8–32 characters (letters, numbers and !@#%^*_+=.- only).' },
        400,
      );
    }
    try {
      const text = await mofhRequest(env, '/xml-api/passwd.php', { user: row.mofh_username, pass: newPassword });
      const parsed = parseMofhAccountResponse(text);
      if (!parsed.ok && !/success|changed/i.test(text)) {
        return jsonResponse({ ok: false, error: parsed.message || 'Password change failed.' }, 502);
      }
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }
    await db
      .prepare('UPDATE hosting_accounts SET password_enc = ?, updated_at = ? WHERE id = ?')
      .bind(await encryptSecretValue(env, newPassword), new Date().toISOString(), row.id)
      .run();
    return jsonResponse({ ok: true, message: 'Hosting password updated.' });
  }

  if (!configured) {
    return jsonResponse({ ok: false, configured: false, error: 'Hosting backend is not configured yet.' }, 503);
  }

  if (url.pathname === '/api/client/hosting/check' && request.method === 'POST') {
    const checkLimited = await enforceRateLimits(db, [{ bucket: `hosting:check:${userEmail}`, limit: 60, windowSeconds: 3600 }]);
    if (checkLimited) return checkLimited;
    const resolved = resolveRequestedHostingDomain(body, settings);
    if (resolved.error) return jsonResponse({ ok: false, error: resolved.error }, 400);
    try {
      const text = (await mofhRequest(env, '/xml-api/checkavailable.php', { domain: resolved.domain }, 'GET')).trim();
      if (text !== '0' && text !== '1') {
        return jsonResponse({ ok: false, error: text.slice(0, 200) || 'Availability check failed.' }, 502);
      }
      return jsonResponse({ ok: true, domain: resolved.domain, available: text === '1' });
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }
  }

  if (url.pathname === '/api/client/hosting/create' && request.method === 'POST') {
    const createLimited = await enforceRateLimits(db, [
      { bucket: `hosting:create:${userEmail}`, limit: 5, windowSeconds: 3600 },
      { bucket: `hosting:create:ip:${getClientIp(request)}`, limit: 10, windowSeconds: 86400 },
    ]);
    if (createLimited) return createLimited;

    const countRow = await db
      .prepare("SELECT COUNT(*) AS n FROM hosting_accounts WHERE email = ? AND status NOT IN ('deleted', 'failed')")
      .bind(userEmail)
      .first();
    if (Number(countRow?.n || 0) >= maxAccounts) {
      return jsonResponse({ ok: false, error: `You can create up to ${maxAccounts} free hosting accounts.` }, 400);
    }
    const resolved = resolveRequestedHostingDomain(body, settings);
    if (resolved.error) return jsonResponse({ ok: false, error: resolved.error }, 400);
    const label = String(body.label || '').trim().slice(0, 40) || resolved.domain;

    const taken = await db
      .prepare("SELECT id FROM hosting_accounts WHERE domain = ? AND status NOT IN ('deleted', 'failed')")
      .bind(resolved.domain)
      .first();
    if (taken) return jsonResponse({ ok: false, error: 'This domain is already in use.' }, 409);

    let mofhUsername = randomMofhUsername();
    for (let i = 0; i < 5; i += 1) {
      const clash = await db.prepare('SELECT id FROM hosting_accounts WHERE mofh_username = ?').bind(mofhUsername).first();
      if (!clash) break;
      mofhUsername = randomMofhUsername();
    }
    const password = randomHostingPassword();
    const nowIso = new Date().toISOString();
    const id = newId('hst');

    // Reserve the row first so a duplicate click cannot create two accounts for the same domain.
    await db
      .prepare(
        "INSERT INTO hosting_accounts (id, email, label, mofh_username, vp_username, domain, status, status_reason, password_enc, sql_cluster, created_at, updated_at) VALUES (?, ?, ?, ?, '', ?, 'creating', '', ?, '', ?, ?)",
      )
      .bind(id, userEmail, label, mofhUsername, resolved.domain, await encryptSecretValue(env, password), nowIso, nowIso)
      .run();

    let parsed;
    try {
      const availability = (await mofhRequest(env, '/xml-api/checkavailable.php', { domain: resolved.domain }, 'GET')).trim();
      if (availability === '0') {
        await db.prepare("UPDATE hosting_accounts SET status = 'failed', status_reason = ? WHERE id = ?").bind('Domain not available', id).run();
        return jsonResponse({ ok: false, error: 'This domain is not available. Please choose another one.' }, 409);
      }
      const text = await mofhRequest(env, '/xml-api/createacct.php', {
        username: mofhUsername,
        password,
        contactemail: userEmail,
        domain: resolved.domain,
        plan: String(env.MOFH_PLAN).trim(),
      });
      parsed = parseMofhAccountResponse(text);
    } catch (err) {
      await db
        .prepare("UPDATE hosting_accounts SET status = 'failed', status_reason = ?, updated_at = ? WHERE id = ?")
        .bind(String(err?.message || err).slice(0, 300), new Date().toISOString(), id)
        .run();
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }

    if (!parsed.ok) {
      await db
        .prepare("UPDATE hosting_accounts SET status = 'failed', status_reason = ?, updated_at = ? WHERE id = ?")
        .bind(parsed.message.slice(0, 300), new Date().toISOString(), id)
        .run();
      return jsonResponse({ ok: false, error: parsed.message || 'Hosting account could not be created.' }, 502);
    }

    await db
      .prepare("UPDATE hosting_accounts SET status = 'pending', vp_username = ?, status_reason = ?, updated_at = ? WHERE id = ?")
      .bind(parsed.vpUsername, parsed.message.slice(0, 300), new Date().toISOString(), id)
      .run();
    const row = await db.prepare('SELECT * FROM hosting_accounts WHERE id = ?').bind(id).first();
    return jsonResponse({
      ok: true,
      message: 'Hosting account created! It usually becomes active within a few minutes.',
      account: publicHostingAccount(row, { password }),
    });
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

/** MOFH → our server status updates. Set the callback URL in MOFH to:
 *  https://<your-domain>/api/mofh/callback?token=<MOFH_CALLBACK_SECRET> */
async function handleMofhCallback(request, env, url) {
  const expected = String(env.MOFH_CALLBACK_SECRET || '').trim();
  if (!expected || !env.DB) return new Response('Not configured', { status: 503 });
  const given = url.searchParams.get('token') || '';
  if (!(await safeEqual(given, expected))) return new Response('Forbidden', { status: 403 });

  let fields = {};
  try {
    const ct = request.headers.get('content-type') || '';
    if (request.method === 'POST' && ct.includes('application/json')) {
      fields = await request.json();
    } else if (request.method === 'POST') {
      fields = Object.fromEntries(new URLSearchParams(await request.text()));
    } else {
      fields = Object.fromEntries(url.searchParams);
    }
  } catch {
    return new Response('Bad request', { status: 400 });
  }
  const vpUsername = String(fields.username || '').trim();
  const status = String(fields.status || '').trim();
  const comments = String(fields.comments || '').trim().slice(0, 300);
  if (!vpUsername || !status) return new Response('Missing fields', { status: 400 });

  await ensureD1Schema(env.DB);
  await ensureHostingSchema(env.DB);
  const nowIso = new Date().toISOString();
  const upper = status.toUpperCase();
  let sql = null;
  let binds = [];
  if (upper === 'ACTIVATED' || upper === 'REACTIVATE') {
    sql = "UPDATE hosting_accounts SET status = 'active', status_reason = ?, updated_at = ? WHERE vp_username = ?";
    binds = [comments, nowIso, vpUsername];
  } else if (upper === 'SUSPENDED') {
    sql = "UPDATE hosting_accounts SET status = 'suspended', status_reason = ?, updated_at = ? WHERE vp_username = ?";
    binds = [comments, nowIso, vpUsername];
  } else if (upper === 'DELETE') {
    sql = "UPDATE hosting_accounts SET status = 'deleted', status_reason = ?, updated_at = ? WHERE vp_username = ?";
    binds = [comments, nowIso, vpUsername];
  } else if (comments === 'SQL_SERVER') {
    sql = 'UPDATE hosting_accounts SET sql_cluster = ?, updated_at = ? WHERE vp_username = ?';
    binds = [status.slice(0, 40), nowIso, vpUsername];
  }
  if (sql) await env.DB.prepare(sql).bind(...binds).run();
  return new Response('OK', { status: 200, headers: { 'content-type': 'text/plain' } });
}

async function handleAdminHostingApi(request, env, url) {
  const db = env.DB;
  await ensureHostingSchema(db);
  if (url.pathname === '/api/admin/hosting' && request.method === 'GET') {
    const rows = await db.prepare('SELECT * FROM hosting_accounts ORDER BY created_at DESC LIMIT 1000').all();
    return jsonResponse({
      ok: true,
      configured: mofhConfigured(env),
      accounts: (rows.results || []).map((r) => publicHostingAccount(r, { email: r.email, mofhUsername: r.mofh_username, sqlCluster: r.sql_cluster })),
    });
  }
  if (url.pathname === '/api/admin/hosting/action' && request.method === 'POST') {
    if (!mofhConfigured(env)) return jsonResponse({ ok: false, error: 'Hosting backend is not configured yet.' }, 503);
    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
    }
    const row = await db.prepare('SELECT * FROM hosting_accounts WHERE id = ?').bind(String(body.id || '')).first();
    if (!row) return jsonResponse({ ok: false, error: 'Hosting account not found.' }, 404);
    const action = String(body.action || '');
    try {
      if (action === 'suspend') {
        const reason = String(body.reason || 'Suspended by administrator').slice(0, 200);
        const text = await mofhRequest(env, '/xml-api/suspendacct.php', { user: row.mofh_username, reason, linked: '0' });
        const parsed = parseMofhAccountResponse(text);
        if (!parsed.ok && !/suspend/i.test(text)) return jsonResponse({ ok: false, error: parsed.message || 'Suspend failed.' }, 502);
        await db
          .prepare("UPDATE hosting_accounts SET status = 'suspended', status_reason = ?, updated_at = ? WHERE id = ?")
          .bind(reason, new Date().toISOString(), row.id)
          .run();
      } else if (action === 'unsuspend') {
        const text = await mofhRequest(env, '/xml-api/unsuspendacct.php', { user: row.mofh_username });
        const parsed = parseMofhAccountResponse(text);
        if (!parsed.ok && !/unsuspend|reactivat/i.test(text)) return jsonResponse({ ok: false, error: parsed.message || 'Unsuspend failed.' }, 502);
        // MOFH reactivates asynchronously and confirms with a REACTIVATE callback.
        await db
          .prepare("UPDATE hosting_accounts SET status = 'pending', status_reason = 'Reactivation requested', updated_at = ? WHERE id = ?")
          .bind(new Date().toISOString(), row.id)
          .run();
      } else {
        return jsonResponse({ ok: false, error: 'Unknown action' }, 400);
      }
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }
    return jsonResponse({ ok: true });
  }
  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

async function handleClientWorkspaceApi(request, env, url) {
  const db = env.DB;
  if (!db) {
    return jsonResponse({ ok: false, dbConnected: false, error: 'Database unavailable.' }, 503);
  }
  await ensureD1Schema(db);

  const payload = await readUserSessionPayload(request, env);
  if (!payload || !payload.email) {
    return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  }

  const userEmail = String(payload.email).trim().toLowerCase();
  const authUser = await db
    .prepare('SELECT id, name, email, domain, plan, status, email_verified, password_hash FROM auth_users WHERE email = ?')
    .bind(userEmail)
    .first();
  if (
    !authUser ||
    authUser.status === 'suspended' ||
    Number(authUser.email_verified) === 0 ||
    !(await sessionMatchesUser(payload, authUser))
  ) {
    return jsonResponse({ ok: false, error: 'Unauthorized or account suspended.' }, 401);
  }

  if (url.pathname === '/api/client/hosting' || url.pathname.startsWith('/api/client/hosting/')) {
    const hostingSettings = (await getKvJson(db, 'site_settings')) || {};
    return handleClientHostingApi(request, env, url, userEmail, hostingSettings);
  }

  if (url.pathname === '/api/client/workspace' && request.method === 'GET') {
    const row = await db.prepare('SELECT data_json FROM client_workspaces WHERE email = ?').bind(userEmail).first();
    let workspace = null;
    if (row && row.data_json) {
      try {
        workspace = JSON.parse(row.data_json);
      } catch {
        workspace = null;
      }
    }
    const allTickets = (await getKvJson(db, 'admin_tickets')) || [];
    // Public contact-form messages with an unproven sender email are hidden from that user's dashboard.
    const userTickets = Array.isArray(allTickets)
      ? allTickets.filter(
          (t) =>
            String(t.userEmail || '').toLowerCase() === userEmail &&
            !(t.source === 'contact_form' && t.senderVerified !== true),
        )
      : [];
    return jsonResponse({ ok: true, dbConnected: true, workspace, tickets: userTickets });
  }

  if (url.pathname === '/api/client/workspace' && request.method === 'PUT') {
    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
    }
    const workspace = body.workspace;
    if (!workspace || typeof workspace !== 'object' || Array.isArray(workspace)) {
      return jsonResponse({ ok: false, error: 'Workspace object required' }, 400);
    }
    const serialized = JSON.stringify(workspace);
    if (serialized.length > MAX_WORKSPACE_BYTES) {
      return jsonResponse(
        { ok: false, error: 'Workspace is too large to save. Delete some large files in File Manager and try again.' },
        413,
      );
    }
    if (workspace.domains !== undefined && !Array.isArray(workspace.domains)) {
      return jsonResponse({ ok: false, error: 'Invalid domains list.' }, 400);
    }
    const nextDomains = Array.from(
      new Set(
        (Array.isArray(workspace.domains) ? workspace.domains : [])
          .map((d) => String(d?.domain || '').trim().toLowerCase())
          .filter(Boolean),
      ),
    );
    if (nextDomains.length > MAX_WORKSPACE_DOMAINS) {
      return jsonResponse({ ok: false, error: `You can add up to ${MAX_WORKSPACE_DOMAINS} domains per account.` }, 400);
    }

    // A domain/subdomain can belong to only one user. Domains this user already had are grandfathered.
    const prevRow = await db.prepare('SELECT data_json FROM client_workspaces WHERE email = ?').bind(userEmail).first();
    let previousDomains = new Set();
    try {
      const prevWs = prevRow && prevRow.data_json ? JSON.parse(prevRow.data_json) : null;
      previousDomains = new Set(
        (Array.isArray(prevWs?.domains) ? prevWs.domains : [])
          .map((d) => String(d?.domain || '').trim().toLowerCase())
          .filter(Boolean),
      );
    } catch {
      previousDomains = new Set();
    }
    const claimStatements = [];
    const nowClaimIso = new Date().toISOString();
    for (const dom of nextDomains) {
      if (!/^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/.test(dom)) {
        if (!previousDomains.has(dom)) {
          return jsonResponse({ ok: false, error: `"${dom}" is not a valid domain name.` }, 400);
        }
        continue;
      }
      const claim = await db.prepare('SELECT email FROM domain_claims WHERE domain = ?').bind(dom).first();
      if (claim && String(claim.email).toLowerCase() !== userEmail) {
        if (!previousDomains.has(dom)) {
          return jsonResponse({ ok: false, error: `"${dom}" is already in use by another account.` }, 409);
        }
        continue;
      }
      if (!claim) {
        claimStatements.push(
          db
            .prepare('INSERT OR IGNORE INTO domain_claims (domain, email, created_at) VALUES (?, ?, ?)')
            .bind(dom, userEmail, nowClaimIso),
        );
      }
    }
    // Release domains this user removed so others can use them.
    for (const dom of previousDomains) {
      if (!nextDomains.includes(dom)) {
        claimStatements.push(db.prepare('DELETE FROM domain_claims WHERE domain = ? AND email = ?').bind(dom, userEmail));
      }
    }
    if (claimStatements.length > 0) {
      await db.batch(claimStatements);
    }

    await db
      .prepare(
        'INSERT INTO client_workspaces (email, data_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at',
      )
      .bind(userEmail, serialized, new Date().toISOString())
      .run();
    const firstDomain = Array.isArray(workspace.domains)
      ? String(workspace.domains[0]?.domain || '').trim()
      : '';
    // Primary domains are no longer stored on the account (firstDomain is kept only for compatibility).
    void firstDomain;
    return jsonResponse({ ok: true, dbConnected: true });
  }

  if (url.pathname === '/api/client/tickets' && request.method === 'POST') {
    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
    }
    const subject = String(body.subject || '').trim();
    const category = String(body.category || 'WordPress & PHP').trim();
    const priority = ['high', 'medium', 'low'].includes(String(body.priority)) ? String(body.priority) : 'medium';
    const message = String(body.message || '').trim();
    if (subject.length < 3 || message.length < 5) {
      return jsonResponse({ ok: false, error: 'Subject and message are required.' }, 400);
    }
    if (subject.length > 200 || message.length > 5000) {
      return jsonResponse({ ok: false, error: 'Subject (max 200) or message (max 5000 chars) is too long.' }, 400);
    }
    const ticketLimited = await enforceRateLimits(db, [
      { bucket: `ticket:new:${userEmail}`, limit: 10, windowSeconds: 3600 },
    ]);
    if (ticketLimited) return ticketLimited;

    const existing = (await getKvJson(db, 'admin_tickets')) || [];
    const allowedCats = ['DNS & Domains', 'Billing & Upgrade', 'WordPress & PHP', 'Abuse Report'];
    const safeCategory = allowedCats.includes(category) ? category : 'WordPress & PHP';
    const newTicket = {
      id: newId('tkt'),
      subject,
      userEmail,
      createdAtMs: Date.now(),
      category: safeCategory,
      priority,
      status: 'open',
      updatedAt: 'Just now',
      messages: [
        {
          sender: 'user',
          text: message,
          time: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
        },
      ],
    };
    const nextList = [newTicket, ...(Array.isArray(existing) ? existing : [])];
    await setKvJson(db, 'admin_tickets', nextList);
    return jsonResponse({ ok: true, dbConnected: true, ticket: newTicket });
  }

  if (url.pathname === '/api/client/tickets/reply' && request.method === 'POST') {
    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
    }
    const ticketId = String(body.ticketId || '').trim();
    const text = String(body.text || '').trim();
    if (!ticketId || text.length < 2) {
      return jsonResponse({ ok: false, error: 'Ticket ID and reply message are required.' }, 400);
    }
    if (text.length > 5000) {
      return jsonResponse({ ok: false, error: 'Reply is too long (max 5000 characters).' }, 400);
    }
    const replyLimited = await enforceRateLimits(db, [
      { bucket: `ticket:reply:${userEmail}`, limit: 30, windowSeconds: 3600 },
    ]);
    if (replyLimited) return replyLimited;

    const existing = (await getKvJson(db, 'admin_tickets')) || [];
    let updatedTicket = null;
    const nextList = Array.isArray(existing)
      ? existing.map((t) => {
          if (
            t.id === ticketId &&
            String(t.userEmail || '').toLowerCase() === userEmail &&
            !(t.source === 'contact_form' && t.senderVerified !== true)
          ) {
            updatedTicket = {
              ...t,
              status: t.status === 'resolved' ? 'open' : t.status,
              updatedAt: 'Just now',
              messages: [
                ...(Array.isArray(t.messages) ? t.messages : []),
                {
                  sender: 'user',
                  text,
                  time: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
                },
              ],
            };
            return updatedTicket;
          }
          return t;
        })
      : [];

    if (!updatedTicket) {
      return jsonResponse({ ok: false, error: 'Ticket not found.' }, 404);
    }
    await setKvJson(db, 'admin_tickets', nextList);
    return jsonResponse({ ok: true, dbConnected: true, ticket: updatedTicket });
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

// ---------------------------------------------------------------------------
// Demo admin data cleanup. The admin console used to fall back to hard-coded demo
// records (src/components/admin/adminData.ts) and could save them into D1.
// Only records matching BOTH the demo id and the demo email/name are removed.
// ---------------------------------------------------------------------------

const DEMO_USER_EMAILS = new Set([
  'aarav.dev@gmail.com',
  'elena@nordicstudio.io',
  'marcus@vancecommerce.com',
  'priya.nair@outlook.com',
  'lucas@meyerlabs.de',
  'sophia@pixelcraft.sg',
]);
const DEMO_USER_IDS = new Set(['usr-101', 'usr-102', 'usr-103', 'usr-104', 'usr-105', 'usr-106']);
const DEMO_DOMAIN_IDS = new Set(['dom-1', 'dom-2', 'dom-3', 'dom-4', 'dom-5']);
const DEMO_TICKET_IDS = new Set(['TKT-4821', 'TKT-4819', 'TKT-4812', 'TKT-4798']);
const DEMO_CLUSTERS = new Map([
  ['cl-us', 'US-East Web Cluster'],
  ['cl-eu', 'EU-West Web Cluster'],
  ['cl-sg', 'Asia Pacific Cluster'],
  ['cl-db', 'MariaDB / MySQL Core'],
]);
const DEMO_AUDIT_LOGS = new Map([
  ['log-1', 'AutoSSL engine synced across 4 clusters'],
  ['log-2', 'Verified Cloudflare Full Strict TLS profile'],
  ['log-3', 'Published "How to launch your first free website"'],
]);

function isDemoAdminRecord(kind, item) {
  if (!item || typeof item !== 'object') return false;
  const id = String(item.id || '');
  const lower = (v) => String(v || '').trim().toLowerCase();
  if (kind === 'users') return DEMO_USER_IDS.has(id) && DEMO_USER_EMAILS.has(lower(item.email));
  if (kind === 'domains') return DEMO_DOMAIN_IDS.has(id) && DEMO_USER_EMAILS.has(lower(item.ownerEmail));
  if (kind === 'tickets') return DEMO_TICKET_IDS.has(id) && DEMO_USER_EMAILS.has(lower(item.userEmail));
  if (kind === 'clusters') return DEMO_CLUSTERS.get(id) === String(item.name || '');
  if (kind === 'auditLogs') return DEMO_AUDIT_LOGS.get(id) === String(item.action || '');
  return false;
}

function stripDemoAdminRecords(kind, list) {
  return Array.isArray(list) ? list.filter((item) => !isDemoAdminRecord(kind, item)) : list;
}

const DEMO_KV_KEYS = {
  users: 'admin_users',
  domains: 'admin_domains',
  tickets: 'admin_tickets',
  clusters: 'admin_clusters',
  auditLogs: 'admin_audit_logs',
};

/** One-time removal of demo records that were saved into D1 earlier. Real data is never touched. */
async function cleanupAdminDemoData(db) {
  try {
    if (await getKvJson(db, 'migration_admin_demo_cleanup_v1')) return;
    const removed = {};
    for (const [kind, kvKey] of Object.entries(DEMO_KV_KEYS)) {
      const list = await getKvJson(db, kvKey);
      if (!Array.isArray(list)) continue;
      const cleaned = stripDemoAdminRecords(kind, list);
      if (cleaned.length !== list.length) {
        await setKvJson(db, kvKey, cleaned);
        removed[kind] = list.length - cleaned.length;
      }
    }
    await setKvJson(db, 'migration_admin_demo_cleanup_v1', { doneAt: new Date().toISOString(), removed });
  } catch {
    // Never block the admin console because of cleanup
  }
}

/** Full read-only profile of one user for the admin console. Never returns passwords or file contents. */
async function handleAdminUserDetail(env, url) {
  const db = env.DB;
  const email = String(url.searchParams.get('email') || '').trim().toLowerCase();
  if (!EMAIL_REGEX.test(email)) return jsonResponse({ ok: false, error: 'Valid email is required.' }, 400);
  await ensureHostingSchema(db);

  const user = await db
    .prepare('SELECT id, name, email, plan, provider, status, email_verified, avatar_url, created_at FROM auth_users WHERE email = ?')
    .bind(email)
    .first();

  const hostingRows = await db
    .prepare('SELECT * FROM hosting_accounts WHERE email = ? ORDER BY created_at ASC')
    .bind(email)
    .all();
  const hostingAccounts = (hostingRows.results || []).map((r) =>
    publicHostingAccount(r, { mofhUsername: r.mofh_username, sqlCluster: r.sql_cluster }),
  );

  const wsRow = await db.prepare('SELECT data_json, updated_at FROM client_workspaces WHERE email = ?').bind(email).first();
  let ws = null;
  try {
    ws = wsRow && wsRow.data_json ? JSON.parse(wsRow.data_json) : null;
  } catch {
    ws = null;
  }
  const arr = (v) => (Array.isArray(v) ? v : []);
  const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o?.[k] ?? null]));
  const files = arr(ws?.files);
  const workspace = ws
    ? {
        updatedAt: wsRow.updated_at,
        domains: arr(ws.domains).map((d) => pick(d, ['id', 'domain', 'type', 'ssl', 'status', 'rootPath', 'createdAt'])),
        apps: arr(ws.apps).map((a) => pick(a, ['id', 'name', 'version', 'domain', 'path', 'status', 'installedAt'])),
        databases: arr(ws.databases).map((d) => pick(d, ['id', 'dbName', 'dbUser', 'host', 'sizeMb', 'createdAt'])),
        emails: arr(ws.emails).map((e) => pick(e, ['id', 'address', 'forwardTo', 'quotaMb', 'active', 'createdAt'])),
        cronJobs: arr(ws.cronJobs).map((c) => pick(c, ['id', 'label', 'schedule', 'command', 'enabled', 'lastRun'])),
        backups: arr(ws.backups).map((b) => pick(b, ['id', 'label', 'createdAt', 'sizeLabel'])),
        phpVersion: typeof ws.phpVersion === 'string' ? ws.phpVersion : '',
        ftpUsername: typeof ws.ftpUsername === 'string' ? ws.ftpUsername : '',
        filesCount: files.filter((f) => f && !f.isFolder).length,
        foldersCount: files.filter((f) => f && f.isFolder).length,
        filesBytes: files.reduce((sum, f) => sum + (Number(f?.sizeBytes) || 0), 0),
      }
    : null;

  const allTickets = (await getKvJson(db, 'admin_tickets')) || [];
  const tickets = (Array.isArray(allTickets) ? allTickets : [])
    .filter((t) => String(t?.userEmail || '').toLowerCase() === email)
    .map((t) => ({
      id: t.id,
      subject: t.subject,
      category: t.category,
      priority: t.priority,
      status: t.status,
      source: t.source || 'dashboard',
      messagesCount: Array.isArray(t.messages) ? t.messages.length : 0,
    }));

  return jsonResponse({
    ok: true,
    user: user
      ? {
          id: user.id,
          name: user.name,
          email: user.email,
          plan: user.plan,
          provider: user.provider,
          status: user.status,
          emailVerified: Number(user.email_verified) === 1,
          avatarUrl: String(user.provider || '') === 'google' ? safeGoogleAvatarUrl(user.avatar_url) : '',
          registeredAt: user.created_at,
        }
      : null,
    hostingAccounts,
    workspace,
    tickets,
  });
}

async function handleAdminApi(request, env, url) {
  const configuredEmail = String(env.ADMIN_EMAIL || '').trim().toLowerCase();
  const configuredPassword = String(env.ADMIN_PASSWORD || '');
  const isConfigured = Boolean(configuredEmail && configuredPassword);
  const secureFlag = url.protocol === 'https:' ? ' Secure;' : '';

  if (url.pathname === '/api/admin/session' && request.method === 'GET') {
    if (!isConfigured) {
      return jsonResponse({ authenticated: false, configured: false, dbConnected: Boolean(env.DB), emailProviderReady: hasEmailProvider(env) });
    }
    const payload = await verifyAdminCookie(request, env);
    if (!payload) {
      return jsonResponse({ authenticated: false, configured: true, dbConnected: Boolean(env.DB), emailProviderReady: hasEmailProvider(env) });
    }
    return jsonResponse({
      authenticated: true,
      configured: true,
      dbConnected: Boolean(env.DB),
      emailProviderReady: hasEmailProvider(env),
      admin: { email: payload.email, name: payload.name || 'Super Admin' },
    });
  }

  if (url.pathname === '/api/admin/login' && request.method === 'POST') {
    if (!isConfigured) {
      return jsonResponse(
        {
          ok: false,
          configured: false,
          error: 'Cloudflare Variables & Secrets (ADMIN_EMAIL / ADMIN_PASSWORD) are not configured yet.',
        },
        503,
      );
    }

    const adminLimited = await enforceRateLimits(env.DB, [
      { bucket: `admin-login:ip:${getClientIp(request)}`, limit: 10, windowSeconds: 900 },
      { bucket: 'admin-login:global', limit: 100, windowSeconds: 900 },
    ]);
    if (adminLimited) return adminLimited;

    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid request payload.' }, 400);
    }

    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const remember = Boolean(body.remember);

    const [emailOk, passOk] = await Promise.all([
      safeEqual(email, configuredEmail),
      safeEqual(password, configuredPassword),
    ]);

    if (!emailOk || !passOk) {
      return jsonResponse({ ok: false, error: 'Invalid administrator email or password.' }, 401);
    }

    const adminName = configuredEmail.split('@')[0] === 'admin' ? 'Super Admin' : configuredEmail.split('@')[0];
    const ttlMs = remember ? 7 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
    const key = await getAdminSigningKey(env);
    const token = await signTokenWithKey(
      { email: configuredEmail, name: adminName, exp: Date.now() + ttlMs },
      key,
    );
    const maxAgeAttr = remember ? ` Max-Age=${7 * 24 * 60 * 60};` : '';
    const cookieValue = `${ADMIN_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly;${secureFlag} SameSite=Lax;${maxAgeAttr}`;

    return jsonResponse(
      { ok: true, dbConnected: Boolean(env.DB), admin: { email: configuredEmail, name: adminName } },
      200,
      { 'set-cookie': cookieValue },
    );
  }

  if (url.pathname === '/api/admin/logout' && request.method === 'POST') {
    const expiredCookie = `${ADMIN_COOKIE}=; Path=/; HttpOnly;${secureFlag} SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
    return jsonResponse({ ok: true }, 200, { 'set-cookie': expiredCookie });
  }

  // Protected Admin Database endpoints
  const adminPayload = await verifyAdminCookie(request, env);
  if (!adminPayload) {
    return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  }

  if (!env.DB) {
    return jsonResponse({ ok: false, dbConnected: false, error: 'D1 database binding (DB) not attached yet.' }, 503);
  }

  await ensureD1Schema(env.DB);
  await cleanupAdminDemoData(env.DB);

  if (url.pathname === '/api/admin/hosting' || url.pathname.startsWith('/api/admin/hosting/')) {
    return handleAdminHostingApi(request, env, url);
  }

  if (url.pathname === '/api/admin/user-detail' && request.method === 'GET') {
    return handleAdminUserDetail(env, url);
  }

  if (url.pathname === '/api/admin/ops' && request.method === 'GET') {
    const [kvUsers, domains, clusters, tickets, auditLogs, authUsersResult] = await Promise.all([
      getKvJson(env.DB, 'admin_users'),
      getKvJson(env.DB, 'admin_domains'),
      getKvJson(env.DB, 'admin_clusters'),
      getKvJson(env.DB, 'admin_tickets'),
      getKvJson(env.DB, 'admin_audit_logs'),
      env.DB.prepare('SELECT id, name, email, domain, plan, status, provider, avatar_url, created_at FROM auth_users ORDER BY created_at DESC').all(),
    ]);

    const registeredSignups = (authUsersResult.results || []).map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      domain: '',
      plan: u.plan || 'Free Forever',
      status: u.status || 'active',
      diskUsedMb: 0,
      diskQuotaMb: 5120,
      bandwidthGb: 0,
      country: 'Global',
      joinedAt: String(u.created_at || '').slice(0, 10),
      registeredAt: String(u.created_at || ''),
      provider: String(u.provider || 'email'),
      avatarUrl: String(u.provider || '') === 'google' ? safeGoogleAvatarUrl(u.avatar_url) : '',
    }));

    // Real login status/plan (auth_users) always wins over the cached admin list.
    const authByEmail = new Map(registeredSignups.map((u) => [String(u.email || '').toLowerCase(), u]));
    const syncedKvUsers = Array.isArray(kvUsers)
      ? stripDemoAdminRecords('users', kvUsers).map((u) => {
          const auth = authByEmail.get(String(u?.email || '').toLowerCase());
          if (!auth) return u;
          const status = u?.status === 'pending' && auth.status === 'active' ? u.status : auth.status;
          return {
            ...u,
            status,
            plan: auth.plan,
            domain: '',
            registeredAt: auth.registeredAt,
            provider: auth.provider,
            avatarUrl: auth.avatarUrl,
          };
        })
      : kvUsers;

    return jsonResponse({
      dbConnected: true,
      users: syncedKvUsers,
      registeredSignups,
      domains: stripDemoAdminRecords('domains', domains),
      clusters: stripDemoAdminRecords('clusters', clusters),
      tickets: stripDemoAdminRecords('tickets', tickets),
      auditLogs: stripDemoAdminRecords('auditLogs', auditLogs),
    });
  }

  if (url.pathname === '/api/admin/store' && request.method === 'PUT') {
    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
    }

    const kind = String(body.kind || '');
    let payload = body.payload;

    if (kind === 'reset') {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM site_kv'),
        env.DB.prepare('DELETE FROM blog_posts'),
      ]);
      return jsonResponse({ ok: true, dbConnected: true });
    }

    const kvKeyMap = {
      settings: 'site_settings',
      plans: 'site_plans',
      users: 'admin_users',
      domains: 'admin_domains',
      clusters: 'admin_clusters',
      tickets: 'admin_tickets',
      auditLogs: 'admin_audit_logs',
    };

    if (['users', 'domains', 'clusters', 'tickets', 'auditLogs'].includes(kind) && !Array.isArray(payload)) {
      return jsonResponse({ ok: false, error: 'Expected a list payload.' }, 400);
    }
    if (['settings', 'plans'].includes(kind) && (!payload || typeof payload !== 'object')) {
      return jsonResponse({ ok: false, error: 'Invalid payload.' }, 400);
    }
    // Old browser tabs may still hold demo records; never write them back into the database.
    if (DEMO_KV_KEYS[kind]) {
      payload = stripDemoAdminRecords(kind, payload);
    }

    if (kind === 'tickets') {
      // Merge instead of blindly overwriting: tickets/replies created by users after the admin
      // page was loaded must not be wiped out when the admin saves.
      const current = (await getKvJson(env.DB, 'admin_tickets')) || [];
      const currentList = Array.isArray(current) ? current : [];
      const incomingIds = new Set(payload.map((t) => String(t?.id || '')));
      const currentById = new Map(currentList.map((t) => [String(t?.id || ''), t]));
      const msgKey = (m) => `${m?.sender || ''}|${m?.time || ''}|${m?.text || ''}`;
      const merged = payload.map((t) => {
        const stored = currentById.get(String(t?.id || ''));
        if (!stored || !Array.isArray(stored.messages)) return t;
        const incomingMsgs = Array.isArray(t.messages) ? t.messages : [];
        const seen = new Set(incomingMsgs.map(msgKey));
        const missing = stored.messages.filter((m) => !seen.has(msgKey(m)));
        if (missing.length === 0) return t;
        const userReplied = missing.some((m) => m?.sender === 'user');
        return {
          ...t,
          messages: [...incomingMsgs, ...missing],
          status: userReplied && t.status === 'resolved' ? 'open' : t.status,
        };
      });
      const newerUserTickets = currentList.filter((t) => !incomingIds.has(String(t?.id || '')));
      await setKvJson(env.DB, 'admin_tickets', [...newerUserTickets, ...merged]);
      return jsonResponse({ ok: true, dbConnected: true });
    }

    if (kind === 'users') {
      await setKvJson(env.DB, 'admin_users', payload);
      // Keep the real login table in sync, otherwise "Suspend" in the admin panel has no effect on sign-in.
      const statements = [];
      for (const u of payload) {
        const uEmail = String(u?.email || '').trim().toLowerCase();
        if (!uEmail) continue;
        const status = String(u?.status || '');
        if (status === 'active' || status === 'suspended') {
          statements.push(env.DB.prepare('UPDATE auth_users SET status = ? WHERE email = ?').bind(status, uEmail));
        }
        const plan = String(u?.plan || '').trim();
        if (plan && plan.length <= 60) {
          statements.push(env.DB.prepare('UPDATE auth_users SET plan = ? WHERE email = ?').bind(plan, uEmail));
        }
      }
      for (let i = 0; i < statements.length; i += 90) {
        await env.DB.batch(statements.slice(i, i + 90));
      }
      return jsonResponse({ ok: true, dbConnected: true });
    }

    if (kvKeyMap[kind]) {
      await setKvJson(env.DB, kvKeyMap[kind], payload);
      return jsonResponse({ ok: true, dbConnected: true });
    }

    if (kind === 'blogs' && Array.isArray(payload)) {
      const now = new Date().toISOString();
      const statements = [env.DB.prepare('DELETE FROM blog_posts')];
      payload.forEach((post, idx) => {
        statements.push(
          env.DB
            .prepare(
              'INSERT INTO blog_posts (id, slug, title, category, read_time, author, published_at, status, views, gradient, summary, content_html, steps_json, sort_order, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            )
            .bind(
              String(post.id || `post-${idx + 1}`),
              String(post.slug || `post-${idx + 1}`),
              String(post.title || 'Untitled'),
              String(post.category || 'Guides'),
              String(post.readTime || '4 min read'),
              String(post.author || 'Free Hosting Hub'),
              String(post.publishedAt || 'Dec 2026'),
              String(post.status || 'published'),
              Number(post.views || 0),
              String(post.gradient || 'from-indigo-600 via-blue-600 to-cyan-500'),
              String(post.summary || ''),
              String(post.contentHtml || ''),
              post.steps ? JSON.stringify(post.steps) : null,
              idx,
              now,
            ),
        );
      });
      await env.DB.batch(statements);
      return jsonResponse({ ok: true, dbConnected: true });
    }

    return jsonResponse({ ok: false, error: 'Unknown store kind' }, 400);
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

// ---------------------------------------------------------------------------
// Static website hosting (HTML/CSS/JS only — no PHP/MySQL), stored in Cloudflare R2.
// Needs (Cloudflare Variables & Secrets / bindings):
//   SITES_BUCKET            - R2 bucket binding where user files are stored (feature is off without it)
//   STATIC_SITE_DOMAINS     - free subdomain domains, e.g. "fhhubs.com" (must be on Cloudflare and routed
//                             to this Worker with a "*.fhhubs.com/*" route). Never use freehostinghub.com.
//   MAIN_SITE_URL           - optional, where the bare hosting domain redirects (default https://freehostinghub.com/)
//   Optional limits: STATIC_MAX_SITES (3), STATIC_MAX_MB (100 per user), STATIC_MAX_FILE_MB (10),
//                    STATIC_MAX_FILES_PER_SITE (2000), STATIC_MAX_CUSTOM_DOMAINS (3 per user)
//   Custom domains (Cloudflare for SaaS, optional):
//   CF_SAAS_ZONE_ID, CF_SAAS_API_TOKEN, STATIC_CNAME_TARGET (default "sites.<first static domain>")
// ---------------------------------------------------------------------------

const STATIC_MAIN_ROOT = ADMIN_HOST.split('.').slice(-2).join('.');
const STATIC_RESERVED_LABELS = new Set([
  'www', 'mail', 'email', 'smtp', 'imap', 'pop', 'ftp', 'sftp', 'admin', 'administrator', 'root', 'api', 'app',
  'cpanel', 'whm', 'webmail', 'panel', 'dashboard', 'login', 'signin', 'signup', 'register', 'account', 'accounts',
  'ns', 'ns1', 'ns2', 'ns3', 'ns4', 'dns', 'sites', 'site', 'static', 'cdn', 'assets', 'media', 'support', 'help',
  'billing', 'pay', 'payment', 'payments', 'secure', 'security', 'status', 'blog', 'docs', 'abuse', 'postmaster',
  'hostmaster', 'webmaster', 'test', 'dev', 'staging', 'localhost', 'freehostinghub', 'fhh', 'official', 'verify',
]);
const STATIC_BLOCKED_EXTENSIONS = new Set([
  'php', 'php3', 'php4', 'php5', 'php7', 'php8', 'phtml', 'phar', 'cgi', 'pl', 'py', 'asp', 'aspx', 'jsp',
  'exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'pif', 'apk', 'xapk', 'jar', 'dll', 'sys', 'sh', 'ps1', 'vbs', 'vbe',
  'wsf', 'dmg', 'pkg', 'iso', 'img', 'bin', 'deb', 'rpm', 'appimage',
]);
const STATIC_CONTENT_TYPES = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8',
  map: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8',
  xml: 'application/xml; charset=utf-8', csv: 'text/csv; charset=utf-8', webmanifest: 'application/manifest+json',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf',
  otf: 'font/otf', eot: 'application/vnd.ms-fontobject', mp4: 'video/mp4', webm: 'video/webm', ogg: 'audio/ogg',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', pdf: 'application/pdf', zip: 'application/zip',
  wasm: 'application/wasm', glb: 'model/gltf-binary', gltf: 'model/gltf+json',
};

let staticSchemaReady = false;

function staticNumberEnv(env, name, fallback) {
  const n = Number(env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function staticLimits(env) {
  return {
    maxSites: Math.floor(staticNumberEnv(env, 'STATIC_MAX_SITES', 3)),
    maxBytes: Math.floor(staticNumberEnv(env, 'STATIC_MAX_MB', 100) * 1024 * 1024),
    maxFileBytes: Math.floor(staticNumberEnv(env, 'STATIC_MAX_FILE_MB', 10) * 1024 * 1024),
    maxFilesPerSite: Math.floor(staticNumberEnv(env, 'STATIC_MAX_FILES_PER_SITE', 2000)),
    maxCustomDomains: Math.floor(staticNumberEnv(env, 'STATIC_MAX_CUSTOM_DOMAINS', 3)),
  };
}

/** Hosting domains for user sites. The main brand domain is never allowed (user JS must stay off our site). */
function staticSiteDomains(env) {
  return String(env.STATIC_SITE_DOMAINS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase().replace(/^\.+/, '').replace(/\.+$/, ''))
    .filter((s) => /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(s))
    .filter((s) => s !== STATIC_MAIN_ROOT && !s.endsWith(`.${STATIC_MAIN_ROOT}`));
}

function staticHostingEnabled(env) {
  return Boolean(env.DB && env.SITES_BUCKET && staticSiteDomains(env).length > 0);
}

function staticCustomDomainsEnabled(env) {
  return Boolean(String(env.CF_SAAS_ZONE_ID || '').trim() && String(env.CF_SAAS_API_TOKEN || '').trim());
}

function staticCnameTarget(env) {
  const explicit = String(env.STATIC_CNAME_TARGET || '').trim().toLowerCase();
  if (explicit) return explicit;
  const first = staticSiteDomains(env)[0];
  return first ? `sites.${first}` : '';
}

async function ensureStaticSchema(db) {
  if (staticSchemaReady) return;
  await db.batch([
    db.prepare(
      "CREATE TABLE IF NOT EXISTS static_sites (id TEXT PRIMARY KEY, email TEXT NOT NULL, host TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'active', status_reason TEXT NOT NULL DEFAULT '', bytes_used INTEGER NOT NULL DEFAULT 0, files_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    ),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_static_sites_email ON static_sites (email)'),
    db.prepare(
      "CREATE TABLE IF NOT EXISTS static_site_domains (hostname TEXT PRIMARY KEY, site_id TEXT NOT NULL, email TEXT NOT NULL, cf_id TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', verification_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    ),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_static_site_domains_site ON static_site_domains (site_id)'),
  ]);
  staticSchemaReady = true;
}

function staticFileExtension(path) {
  const last = String(path).split('/').pop() || '';
  const dot = last.lastIndexOf('.');
  return dot > 0 ? last.slice(dot + 1).toLowerCase() : '';
}

function staticContentType(path) {
  return STATIC_CONTENT_TYPES[staticFileExtension(path)] || 'application/octet-stream';
}

/** Validates an uploaded file path. Returns { path } or { error }. */
function normalizeStaticPath(raw) {
  let path = String(raw || '').replace(/\\/g, '/').trim();
  path = path.replace(/^\/+/, '');
  if (!path || path.length > 512) return { error: 'File path is empty or too long.' };
  if (/[\u0000-\u001f\u007f#?]/.test(path)) return { error: `"${path}" contains characters that are not allowed.` };
  const segments = path.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') return { error: `"${path}" is not a valid file path.` };
    if (seg.startsWith('.') && seg !== '.well-known') {
      return { error: `Hidden files like "${seg}" are not allowed.` };
    }
  }
  const ext = staticFileExtension(path);
  if (STATIC_BLOCKED_EXTENSIONS.has(ext)) {
    if (ext.startsWith('php') || ext === 'phtml' || ext === 'phar') {
      return { error: `"${path}": PHP is not supported on static hosting. Only HTML, CSS, JS, images and similar files.` };
    }
    return { error: `"${path}": .${ext} files are not allowed.` };
  }
  return { path };
}

function staticHtmlPage(title, message, status) {
  const body = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0f172a;color:#e2e8f0;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;text-align:center}h1{font-size:28px;margin:0 0 12px}p{color:#94a3b8;max-width:520px;line-height:1.6}</style></head><body><div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></div></body></html>`;
  return new Response(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex',
    },
  });
}

function staticWelcomeHtml(host) {
  const safe = escapeHtml(host);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safe}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0f172a;color:#e2e8f0;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;text-align:center}h1{font-size:30px;margin:0 0 12px}p{color:#94a3b8}</style>
</head>
<body>
<div>
<h1>${safe} is live!</h1>
<p>This is a placeholder page. Upload your own index.html from the dashboard to replace it.</p>
</div>
</body>
</html>
`;
}

/**
 * Premium one-screen (no scroll) welcome page placed as index.html in every NEW static site.
 * Self-contained: no external fonts, scripts or images. Marked noindex so placeholder pages never hurt SEO.
 */
function staticWelcomePremiumHtml(host, env) {
  const safe = escapeHtml(host);
  // Domain shown in the heading: line breaks only after dots (short labels never split in the middle).
  const hostHtml = String(host).split('.').map((part) => (part.length <= 20 ? `<span class="nw">${escapeHtml(part)}</span>` : escapeHtml(part))).join('.<wbr>');
  const dashboard = escapeHtml(`${String(env?.MAIN_SITE_URL || `https://${STATIC_MAIN_ROOT}/`).replace(/\/+$/, '')}/dashboard/`);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#070b1a">
<title>${safe} is live</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%;overflow:hidden}
body{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:#e2e8f0;background:#070b1a;display:flex;align-items:center;justify-content:center;height:100dvh;padding:clamp(10px,2.5vh,28px);-webkit-font-smoothing:antialiased}
.bg{position:fixed;inset:0;z-index:0;pointer-events:none;background:radial-gradient(60vw 45vh at 50% -5%,rgba(99,102,241,.38),transparent 70%),radial-gradient(40vw 40vh at 100% 100%,rgba(34,211,238,.18),transparent 70%),radial-gradient(35vw 35vh at 0% 90%,rgba(168,85,247,.14),transparent 70%)}
.grid{position:fixed;inset:0;z-index:0;pointer-events:none;opacity:.35;background-image:linear-gradient(rgba(148,163,184,.08) 1px,transparent 1px),linear-gradient(90deg,rgba(148,163,184,.08) 1px,transparent 1px);background-size:52px 52px;-webkit-mask-image:radial-gradient(ellipse 70% 60% at 50% 30%,#000,transparent);mask-image:radial-gradient(ellipse 70% 60% at 50% 30%,#000,transparent)}
.card{position:relative;z-index:1;width:min(920px,100%);max-height:100%;display:flex;flex-direction:column;gap:clamp(10px,2.2vh,22px);padding:clamp(16px,3.6vh,40px) clamp(16px,4vw,44px);border-radius:28px;background:linear-gradient(180deg,rgba(15,23,42,.78),rgba(15,23,42,.62));border:1px solid rgba(148,163,184,.16);box-shadow:0 30px 90px -30px rgba(79,70,229,.55),inset 0 1px 0 rgba(255,255,255,.05);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
.top{display:flex;align-items:center;justify-content:space-between;gap:10px}
.pill{display:inline-flex;align-items:center;gap:7px;padding:6px 12px;border-radius:999px;font-size:12px;font-weight:700;letter-spacing:.02em;border:1px solid rgba(52,211,153,.3);background:rgba(16,185,129,.1);color:#6ee7b7;white-space:nowrap}
.pill i{width:7px;height:7px;border-radius:50%;background:#34d399;box-shadow:0 0 0 0 rgba(52,211,153,.6);animation:ping 1.8s infinite}
.lock{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#94a3b8;white-space:nowrap}
.hero{display:flex;align-items:center;gap:clamp(12px,2.5vw,22px)}
.hero>div{min-width:0}
.check{flex:none;width:clamp(48px,8vh,72px);height:clamp(48px,8vh,72px);border-radius:22px;display:grid;place-items:center;background:linear-gradient(135deg,#6366f1,#22d3ee);box-shadow:0 12px 40px -8px rgba(99,102,241,.8);animation:pop .6s cubic-bezier(.2,1.4,.4,1) both}
.check svg{width:52%;height:52%}
.check path{stroke-dasharray:30;stroke-dashoffset:30;animation:draw .6s .35s ease-out forwards}
h1{font-size:clamp(20px,min(4.2vh,6.4vw),40px);line-height:1.1;font-weight:800;letter-spacing:-.02em;color:#fff}
h1 b{background:linear-gradient(90deg,#a5b4fc,#67e8f9);-webkit-background-clip:text;background-clip:text;color:transparent;display:block;overflow-wrap:anywhere;word-break:normal}
.sub{margin-top:6px;font-size:clamp(13px,1.9vh,16px);color:#94a3b8;line-height:1.5}
.label{font-size:11px;font-weight:800;letter-spacing:.16em;text-transform:uppercase;color:#818cf8}
.steps{display:grid;grid-template-columns:repeat(4,1fr);gap:clamp(8px,1.4vh,14px);list-style:none;counter-reset:s}
.steps li{counter-increment:s;position:relative;padding:clamp(10px,1.8vh,16px);border-radius:18px;background:rgba(2,6,23,.55);border:1px solid rgba(148,163,184,.14)}
.steps li:before{content:counter(s);display:grid;place-items:center;width:26px;height:26px;border-radius:9px;margin-bottom:clamp(6px,1.2vh,12px);font-size:13px;font-weight:800;color:#fff;background:linear-gradient(135deg,#6366f1,#8b5cf6)}
.steps b{display:block;font-size:clamp(13px,1.8vh,15px);color:#fff;margin-bottom:3px}
.steps span{font-size:clamp(11.5px,1.55vh,13px);color:#94a3b8;line-height:1.45}
.row{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chips span{font-size:11.5px;font-weight:600;padding:5px 10px;border-radius:10px;color:#cbd5e1;background:rgba(148,163,184,.08);border:1px solid rgba(148,163,184,.14)}
.btn{display:inline-flex;align-items:center;gap:8px;padding:12px 20px;border-radius:14px;background:#fff;color:#0f172a;font-weight:800;font-size:14px;text-decoration:none;white-space:nowrap;box-shadow:0 10px 30px -10px rgba(255,255,255,.45);transition:transform .2s}
.btn:hover{transform:translateY(-2px)}
.foot{font-size:11.5px;color:#64748b;text-align:center}
.nw{white-space:nowrap}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.95em;color:#c7d2fe}
@keyframes ping{0%{box-shadow:0 0 0 0 rgba(52,211,153,.55)}80%,100%{box-shadow:0 0 0 8px rgba(52,211,153,0)}}
@keyframes pop{from{transform:scale(.4);opacity:0}to{transform:scale(1);opacity:1}}
@keyframes draw{to{stroke-dashoffset:0}}
@media (max-width:820px){.steps{grid-template-columns:1fr 1fr}}
@media (max-width:560px){.card{border-radius:22px}h1 b{font-size:.86em}.foot{display:none}.sub{font-size:13px}.check{width:52px;height:52px;border-radius:16px}.hero{align-items:flex-start}.lock{display:none}.steps{grid-template-columns:1fr;gap:7px}.steps li{display:flex;align-items:flex-start;gap:10px;padding:10px 12px}.steps li:before{flex:none;margin:0}.chips{display:none}.btn{width:100%;justify-content:center}}
@media (max-height:640px){.sub{display:none}.chips{display:none}.foot{display:none}.steps span{font-size:11px}}
@media (max-height:560px){.steps span{display:none}.label{display:none}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}.check path{stroke-dashoffset:0}}
</style>
</head>
<body>
<div class="bg"></div><div class="grid"></div>
<main class="card" role="main">
  <div class="top">
    <span class="pill"><i></i>Website is live</span>
    <span class="lock"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#34d399" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>Free SSL active · HTTPS</span>
  </div>
  <section class="hero">
    <div class="check" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
    <div>
      <h1>Congratulations! <b>${hostHtml}</b> is ready.</h1>
      <p class="sub">Your free website was created successfully. This is a placeholder page — replace it with your own files in a few clicks.</p>
    </div>
  </section>
  <div>
    <p class="label" style="margin-bottom:clamp(8px,1.4vh,12px)">What to do next</p>
    <ol class="steps">
      <li><div><b>Open your dashboard</b><span>Sign in and go to <code>Hosting Accounts</code>.</span></div></li>
      <li><div><b>Click “Files”</b><span>Next to your website in <code>Static Websites</code>.</span></div></li>
      <li><div><b>Upload your site</b><span>Files, a folder or one ZIP. Home page must be <code>index.html</code>.</span></div></li>
      <li><div><b>Refresh this page</b><span>Your website appears here instantly, with HTTPS.</span></div></li>
    </ol>
  </div>
  <div class="row">
    <div class="chips"><span>HTML</span><span>CSS</span><span>JavaScript</span><span>React / Vue builds</span><span>Images &amp; PDFs</span></div>
    <a class="btn" href="${dashboard}" rel="nofollow noopener">Go to dashboard <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a>
  </div>
  <p class="foot">Only you can change this website. Visitors will see your content as soon as you upload it.</p>
</main>
</body>
</html>
`;
}

/** Finds the user site for a hostname, or null when this request is not for a user site. */
async function findStaticSiteForHost(env, host) {
  const domains = staticSiteDomains(env);
  const db = env.DB;
  for (const d of domains) {
    if (host === d || host === `www.${d}` || host === `sites.${d}`) return { redirectMain: true };
    if (host.endsWith(`.${d}`)) {
      await ensureStaticSchema(db);
      const site = await db.prepare('SELECT * FROM static_sites WHERE host = ?').bind(host).first();
      return site ? { site } : { notFound: true };
    }
  }
  await ensureStaticSchema(db);
  const custom = await db.prepare('SELECT site_id FROM static_site_domains WHERE hostname = ?').bind(host).first();
  if (!custom) return null;
  const site = await db.prepare('SELECT * FROM static_sites WHERE id = ?').bind(custom.site_id).first();
  return site ? { site } : { notFound: true };
}

/** Called first for every request. Returns a Response for user sites, otherwise null (normal site handling). */
async function maybeServeStaticSite(request, env, url, host) {
  if (!env.DB || !env.SITES_BUCKET) return null;
  if (
    host === STATIC_MAIN_ROOT ||
    host.endsWith(`.${STATIC_MAIN_ROOT}`) ||
    host.endsWith('.workers.dev') ||
    host.endsWith('.pages.dev') ||
    host === 'localhost' ||
    host.includes(':') ||
    /^[0-9.]+$/.test(host)
  ) {
    return null;
  }
  let found;
  try {
    found = await findStaticSiteForHost(env, host);
  } catch {
    return staticSiteDomains(env).some((d) => host === d || host.endsWith(`.${d}`))
      ? staticHtmlPage('Temporarily unavailable', 'Please try again in a minute.', 503)
      : null;
  }
  if (!found) return null;
  if (found.redirectMain) {
    return Response.redirect(String(env.MAIN_SITE_URL || `https://${STATIC_MAIN_ROOT}/`), 302);
  }
  if (found.notFound) {
    // Not a static site: it may be a PHP site hosted on a node.
    let phpResponse = null;
    try {
      phpResponse = await maybeServePhpSite(request, env, host);
    } catch {
      phpResponse = null;
    }
    if (phpResponse) return phpResponse;
  }
  if (found.notFound) {
    return staticHtmlPage('Site not found', 'There is no website at this address yet.', 404);
  }
  return serveStaticSiteFile(request, env, found.site, url);
}

async function serveStaticSiteFile(request, env, site, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  }
  if (site.status !== 'active') {
    return staticHtmlPage('Site suspended', 'This website has been suspended.', 403);
  }
  let path;
  try {
    path = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  } catch {
    return staticHtmlPage('Bad request', 'The address is not valid.', 400);
  }
  if (path.split('/').some((seg) => seg === '..' || seg === '.')) {
    return staticHtmlPage('Bad request', 'The address is not valid.', 400);
  }
  const candidates = [];
  if (!path || path.endsWith('/')) {
    candidates.push(`${path}index.html`);
  } else {
    candidates.push(path);
    if (!staticFileExtension(path)) candidates.push(`${path}/index.html`, `${path}.html`);
  }
  const prefix = `sites/${site.id}/`;
  for (const candidate of candidates) {
    const res = await staticObjectResponse(request, env, `${prefix}${candidate}`, candidate, 200);
    if (res) return res;
  }
  const custom404 = await staticObjectResponse(request, env, `${prefix}404.html`, '404.html', 404);
  if (custom404) return custom404;
  return staticHtmlPage('Page not found', 'The page you are looking for does not exist on this website.', 404);
}

async function staticObjectResponse(request, env, key, path, status) {
  const obj = await env.SITES_BUCKET.get(key, status === 200 ? { onlyIf: request.headers } : undefined);
  if (!obj) return null;
  const headers = new Headers();
  try {
    obj.writeHttpMetadata(headers);
  } catch {
    // ignore
  }
  if (!headers.get('content-type')) headers.set('content-type', staticContentType(path));
  headers.set('etag', obj.httpEtag);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  const isHtml = (headers.get('content-type') || '').includes('text/html');
  headers.set('cache-control', isHtml ? 'public, max-age=0, must-revalidate' : 'public, max-age=300');
  if (!('body' in obj) || !obj.body) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === 'HEAD' ? null : obj.body, { status, headers });
}

async function requireStaticSiteUser(request, env) {
  const payload = await readUserSessionPayload(request, env);
  if (!payload || !payload.email) return null;
  const email = String(payload.email).trim().toLowerCase();
  const user = await env.DB.prepare('SELECT email, status, email_verified, password_hash FROM auth_users WHERE email = ?')
    .bind(email)
    .first();
  if (!user || user.status === 'suspended' || Number(user.email_verified) === 0 || !(await sessionMatchesUser(payload, user))) {
    return null;
  }
  return email;
}

function publicStaticSite(row, domains = []) {
  return {
    id: row.id,
    host: row.host,
    url: `https://${row.host}/`,
    status: row.status,
    statusReason: row.status_reason || '',
    bytesUsed: Number(row.bytes_used || 0),
    filesCount: Number(row.files_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    domains,
  };
}

function publicStaticDomain(row) {
  let verification = {};
  try {
    verification = JSON.parse(row.verification_json || '{}') || {};
  } catch {
    verification = {};
  }
  return { hostname: row.hostname, siteId: row.site_id, status: row.status, verification, createdAt: row.created_at };
}

async function deleteStaticPrefix(env, prefix) {
  let cursor;
  let removedBytes = 0;
  let removedFiles = 0;
  for (let guard = 0; guard < 200; guard += 1) {
    const listed = await env.SITES_BUCKET.list({ prefix, cursor, limit: 1000 });
    const keys = listed.objects.map((o) => o.key);
    for (const o of listed.objects) {
      removedBytes += Number(o.size || 0);
      removedFiles += 1;
    }
    if (keys.length > 0) await env.SITES_BUCKET.delete(keys);
    if (!listed.truncated) break;
    cursor = listed.cursor;
  }
  return { removedBytes, removedFiles };
}

async function recalcStaticSiteUsage(env, siteId) {
  let cursor;
  let bytes = 0;
  let files = 0;
  for (let guard = 0; guard < 200; guard += 1) {
    const listed = await env.SITES_BUCKET.list({ prefix: `sites/${siteId}/`, cursor, limit: 1000 });
    for (const o of listed.objects) {
      bytes += Number(o.size || 0);
      files += 1;
    }
    if (!listed.truncated) break;
    cursor = listed.cursor;
  }
  await env.DB.prepare('UPDATE static_sites SET bytes_used = ?, files_count = ?, updated_at = ? WHERE id = ?')
    .bind(bytes, files, new Date().toISOString(), siteId)
    .run();
  return { bytes, files };
}

async function cfSaasRequest(env, method, path, body) {
  const zone = String(env.CF_SAAS_ZONE_ID || '').trim();
  const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zone)}/custom_hostnames${path}`, {
    method,
    headers: {
      authorization: `Bearer ${String(env.CF_SAAS_API_TOKEN || '').trim()}`,
      'content-type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    const msg = Array.isArray(data.errors) && data.errors[0] && data.errors[0].message;
    throw new Error(msg ? `Cloudflare: ${msg}` : `Cloudflare API error (HTTP ${res.status}).`);
  }
  return data.result || {};
}

function staticVerificationFromCf(result, env) {
  const ownership = result.ownership_verification || {};
  const ssl = result.ssl || {};
  const sslRecords = Array.isArray(ssl.validation_records) ? ssl.validation_records : [];
  return {
    cnameTarget: staticCnameTarget(env),
    hostnameStatus: String(result.status || ''),
    sslStatus: String(ssl.status || ''),
    ownershipTxtName: String(ownership.name || ''),
    ownershipTxtValue: String(ownership.value || ''),
    sslTxtName: String(sslRecords[0]?.txt_name || ''),
    sslTxtValue: String(sslRecords[0]?.txt_value || ''),
    errors: [
      ...(Array.isArray(result.verification_errors) ? result.verification_errors : []),
      ...(Array.isArray(ssl.validation_errors) ? ssl.validation_errors.map((e) => e?.message || '') : []),
    ]
      .map((e) => String(e || '').slice(0, 200))
      .filter(Boolean)
      .slice(0, 5),
  };
}

async function deleteStaticSiteCompletely(env, site) {
  const domainRows = await env.DB.prepare('SELECT * FROM static_site_domains WHERE site_id = ?').bind(site.id).all();
  for (const d of domainRows.results || []) {
    if (d.cf_id && staticCustomDomainsEnabled(env)) {
      try {
        await cfSaasRequest(env, 'DELETE', `/${encodeURIComponent(d.cf_id)}`);
      } catch {
        // Already gone on Cloudflare: ignore
      }
    }
  }
  await deleteStaticPrefix(env, `sites/${site.id}/`);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM static_site_domains WHERE site_id = ?').bind(site.id),
    env.DB.prepare('DELETE FROM static_sites WHERE id = ?').bind(site.id),
  ]);
}

async function handleStaticSitesApi(request, env, url) {
  if (!env.DB) return jsonResponse({ ok: false, error: 'Database unavailable.' }, 503);
  await ensureD1Schema(env.DB);
  const email = await requireStaticSiteUser(request, env);
  if (!email) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);

  const db = env.DB;
  const limits = staticLimits(env);
  const enabled = staticHostingEnabled(env);
  const customEnabled = enabled && staticCustomDomainsEnabled(env);

  if (url.pathname === '/api/sites' && request.method === 'GET') {
    if (!enabled) {
      return jsonResponse({ ok: true, enabled: false, customDomainsEnabled: false, domains: [], limits, usedBytes: 0, sites: [] });
    }
    await ensureStaticSchema(db);
    const [siteRows, domainRows] = await Promise.all([
      db.prepare('SELECT * FROM static_sites WHERE email = ? ORDER BY created_at ASC').bind(email).all(),
      db.prepare('SELECT * FROM static_site_domains WHERE email = ? ORDER BY created_at ASC').bind(email).all(),
    ]);
    const domainsBySite = new Map();
    for (const d of domainRows.results || []) {
      const list = domainsBySite.get(d.site_id) || [];
      list.push(publicStaticDomain(d));
      domainsBySite.set(d.site_id, list);
    }
    const sites = (siteRows.results || []).map((r) => publicStaticSite(r, domainsBySite.get(r.id) || []));
    return jsonResponse({
      ok: true,
      enabled: true,
      customDomainsEnabled: customEnabled,
      cnameTarget: staticCnameTarget(env),
      domains: staticSiteDomains(env),
      limits,
      usedBytes: sites.reduce((sum, s) => sum + s.bytesUsed, 0),
      sites,
    });
  }

  if (!enabled) {
    return jsonResponse({ ok: false, enabled: false, error: 'Static website hosting is being set up and will be available soon.' }, 503);
  }
  await ensureStaticSchema(db);

  const loadOwnSite = async (siteId) => {
    const row = await db.prepare('SELECT * FROM static_sites WHERE id = ? AND email = ?').bind(String(siteId || ''), email).first();
    return row || null;
  };

  // ---- File upload: raw request body = file contents ----
  if (url.pathname === '/api/sites/upload' && request.method === 'PUT') {
    const limited = await enforceRateLimits(db, [{ bucket: `sites:upload:${email}`, limit: 3000, windowSeconds: 3600 }]);
    if (limited) return limited;
    const site = await loadOwnSite(url.searchParams.get('siteId'));
    if (!site) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
    if (site.status !== 'active') return jsonResponse({ ok: false, error: 'This website is suspended.' }, 403);
    const normalized = normalizeStaticPath(url.searchParams.get('path'));
    if (normalized.error) return jsonResponse({ ok: false, error: normalized.error }, 400);
    const declared = Number(request.headers.get('content-length') || 0);
    if (declared > limits.maxFileBytes) {
      return jsonResponse({ ok: false, error: `File is too large. Max ${Math.round(limits.maxFileBytes / 1048576)} MB per file.` }, 413);
    }
    const data = await request.arrayBuffer();
    if (data.byteLength > limits.maxFileBytes) {
      return jsonResponse({ ok: false, error: `File is too large. Max ${Math.round(limits.maxFileBytes / 1048576)} MB per file.` }, 413);
    }
    const key = `sites/${site.id}/${normalized.path}`;
    const existing = await env.SITES_BUCKET.head(key);
    const oldSize = existing ? Number(existing.size || 0) : 0;
    if (!existing && Number(site.files_count || 0) >= limits.maxFilesPerSite) {
      return jsonResponse({ ok: false, error: `A website can have at most ${limits.maxFilesPerSite} files.` }, 400);
    }
    const usedRow = await db.prepare('SELECT COALESCE(SUM(bytes_used), 0) AS used FROM static_sites WHERE email = ?').bind(email).first();
    const used = Number(usedRow?.used || 0);
    if (used - oldSize + data.byteLength > limits.maxBytes) {
      return jsonResponse(
        { ok: false, quotaExceeded: true, error: `Storage limit reached (${Math.round(limits.maxBytes / 1048576)} MB). Delete some files first.` },
        413,
      );
    }
    await env.SITES_BUCKET.put(key, data, { httpMetadata: { contentType: staticContentType(normalized.path) } });
    await db
      .prepare('UPDATE static_sites SET bytes_used = MAX(0, bytes_used + ?), files_count = files_count + ?, updated_at = ? WHERE id = ?')
      .bind(data.byteLength - oldSize, existing ? 0 : 1, new Date().toISOString(), site.id)
      .run();
    return jsonResponse({ ok: true, path: normalized.path, size: data.byteLength });
  }

  if (url.pathname === '/api/sites/files' && request.method === 'GET') {
    const site = await loadOwnSite(url.searchParams.get('siteId'));
    if (!site) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
    const prefix = `sites/${site.id}/`;
    const listed = await env.SITES_BUCKET.list({
      prefix,
      cursor: url.searchParams.get('cursor') || undefined,
      limit: 1000,
    });
    return jsonResponse({
      ok: true,
      files: listed.objects.map((o) => ({
        path: o.key.slice(prefix.length),
        size: Number(o.size || 0),
        uploadedAt: o.uploaded ? new Date(o.uploaded).toISOString() : '',
      })),
      cursor: listed.truncated ? listed.cursor : '',
    });
  }

  let body = {};
  if (request.method === 'POST') {
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
    }
  } else {
    return jsonResponse({ ok: false, error: 'Not found' }, 404);
  }

  if (url.pathname === '/api/sites/create') {
    const limited = await enforceRateLimits(db, [{ bucket: `sites:create:${email}`, limit: 10, windowSeconds: 3600 }]);
    if (limited) return limited;
    const label = String(body.subdomain || '').trim().toLowerCase();
    const extension = String(body.extension || '').trim().toLowerCase();
    if (!/^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(label) || label.includes('--')) {
      return jsonResponse({ ok: false, error: 'Name must be 3–32 characters: letters, numbers and single hyphens.' }, 400);
    }
    if (STATIC_RESERVED_LABELS.has(label)) {
      return jsonResponse({ ok: false, error: 'This name is reserved. Please choose another one.' }, 400);
    }
    if (!staticSiteDomains(env).includes(extension)) {
      return jsonResponse({ ok: false, error: 'Please choose one of the available domains.' }, 400);
    }
    const host = `${label}.${extension}`;
    await ensurePhpSchema(db);
    if (await db.prepare('SELECT id FROM php_sites WHERE host = ?').bind(host).first()) {
      return jsonResponse({ ok: false, error: `${host} is already taken. Please choose another name.` }, 409);
    }
    const nowIso = new Date().toISOString();
    const id = newId('site');
    let result;
    try {
      // Count check and insert in ONE statement, so parallel clicks cannot exceed the limit.
      result = await db
        .prepare(
          "INSERT INTO static_sites (id, email, host, status, status_reason, bytes_used, files_count, created_at, updated_at) SELECT ?, ?, ?, 'active', '', 0, 0, ?, ? WHERE (SELECT COUNT(*) FROM static_sites WHERE email = ?) < ?",
        )
        .bind(id, email, host, nowIso, nowIso, email, limits.maxSites)
        .run();
    } catch (err) {
      if (/UNIQUE/i.test(String(err?.message || err))) {
        return jsonResponse({ ok: false, error: `${host} is already taken. Please choose another name.` }, 409);
      }
      throw err;
    }
    if (!result?.meta?.changes) {
      return jsonResponse({ ok: false, error: `You can create up to ${limits.maxSites} websites.` }, 400);
    }
    const welcome = encoder.encode(staticWelcomePremiumHtml(host, env));
    await env.SITES_BUCKET.put(`sites/${id}/index.html`, welcome, { httpMetadata: { contentType: STATIC_CONTENT_TYPES.html } });
    await db.prepare('UPDATE static_sites SET bytes_used = ?, files_count = 1 WHERE id = ?').bind(welcome.byteLength, id).run();
    const row = await db.prepare('SELECT * FROM static_sites WHERE id = ?').bind(id).first();
    return jsonResponse({ ok: true, message: `${host} is live!`, site: publicStaticSite(row) });
  }

  if (url.pathname === '/api/sites/delete') {
    const site = await loadOwnSite(body.siteId);
    if (!site) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
    await deleteStaticSiteCompletely(env, site);
    return jsonResponse({ ok: true, message: `${site.host} was deleted.` });
  }

  if (url.pathname === '/api/sites/delete-file') {
    const site = await loadOwnSite(body.siteId);
    if (!site) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
    const raw = String(body.path || '');
    const isFolder = raw.endsWith('/');
    const normalized = normalizeStaticPath(isFolder ? raw.slice(0, -1) : raw);
    if (normalized.error && !isFolder) return jsonResponse({ ok: false, error: normalized.error }, 400);
    if (isFolder) {
      const folder = String(raw).replace(/\\/g, '/').replace(/^\/+/, '');
      if (!folder || folder.split('/').some((s) => s === '..' || s === '.')) {
        return jsonResponse({ ok: false, error: 'Invalid folder.' }, 400);
      }
      await deleteStaticPrefix(env, `sites/${site.id}/${folder}`);
    } else {
      await env.SITES_BUCKET.delete(`sites/${site.id}/${normalized.path}`);
    }
    const usage = await recalcStaticSiteUsage(env, site.id);
    return jsonResponse({ ok: true, bytesUsed: usage.bytes, filesCount: usage.files });
  }

  if (url.pathname === '/api/sites/clear') {
    const site = await loadOwnSite(body.siteId);
    if (!site) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
    await deleteStaticPrefix(env, `sites/${site.id}/`);
    await recalcStaticSiteUsage(env, site.id);
    return jsonResponse({ ok: true });
  }

  if (url.pathname === '/api/sites/recalc') {
    const site = await loadOwnSite(body.siteId);
    if (!site) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
    const usage = await recalcStaticSiteUsage(env, site.id);
    return jsonResponse({ ok: true, bytesUsed: usage.bytes, filesCount: usage.files });
  }

  // ---- Custom domains (Cloudflare for SaaS) ----
  if (url.pathname === '/api/sites/domain/add') {
    if (!customEnabled) return jsonResponse({ ok: false, error: 'Custom domains are not available yet.' }, 503);
    const limited = await enforceRateLimits(db, [{ bucket: `sites:domain:${email}`, limit: 10, windowSeconds: 3600 }]);
    if (limited) return limited;
    const site = await loadOwnSite(body.siteId);
    if (!site) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
    const hostname = String(body.domain || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '')
      .replace(/\.$/, '');
    if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/.test(hostname)) {
      return jsonResponse({ ok: false, error: 'Please enter a valid domain, e.g. www.mybrand.com' }, 400);
    }
    const ownDomains = [STATIC_MAIN_ROOT, ...staticSiteDomains(env)];
    if (ownDomains.some((d) => hostname === d || hostname.endsWith(`.${d}`))) {
      return jsonResponse({ ok: false, error: 'This domain cannot be used.' }, 400);
    }
    const countRow = await db.prepare('SELECT COUNT(*) AS n FROM static_site_domains WHERE email = ?').bind(email).first();
    if (Number(countRow?.n || 0) >= limits.maxCustomDomains) {
      return jsonResponse({ ok: false, error: `You can connect up to ${limits.maxCustomDomains} custom domains.` }, 400);
    }
    const nowIso = new Date().toISOString();
    try {
      // Reserve the hostname first so two users cannot claim the same domain at the same time.
      await db
        .prepare(
          "INSERT INTO static_site_domains (hostname, site_id, email, cf_id, status, verification_json, created_at, updated_at) VALUES (?, ?, ?, '', 'pending', '{}', ?, ?)",
        )
        .bind(hostname, site.id, email, nowIso, nowIso)
        .run();
    } catch (err) {
      if (/UNIQUE/i.test(String(err?.message || err))) {
        return jsonResponse({ ok: false, error: 'This domain is already connected to a website.' }, 409);
      }
      throw err;
    }
    try {
      const result = await cfSaasRequest(env, 'POST', '', {
        hostname,
        ssl: { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } },
      });
      const verification = staticVerificationFromCf(result, env);
      const status = verification.hostnameStatus === 'active' && verification.sslStatus === 'active' ? 'active' : 'pending';
      await db
        .prepare('UPDATE static_site_domains SET cf_id = ?, status = ?, verification_json = ?, updated_at = ? WHERE hostname = ?')
        .bind(String(result.id || ''), status, JSON.stringify(verification), new Date().toISOString(), hostname)
        .run();
    } catch (err) {
      await db.prepare('DELETE FROM static_site_domains WHERE hostname = ?').bind(hostname).run();
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }
    const row = await db.prepare('SELECT * FROM static_site_domains WHERE hostname = ?').bind(hostname).first();
    return jsonResponse({ ok: true, domain: publicStaticDomain(row) });
  }

  if (url.pathname === '/api/sites/domain/check' || url.pathname === '/api/sites/domain/remove') {
    const hostname = String(body.hostname || '').trim().toLowerCase();
    const row = await db.prepare('SELECT * FROM static_site_domains WHERE hostname = ? AND email = ?').bind(hostname, email).first();
    if (!row) return jsonResponse({ ok: false, error: 'Domain not found.' }, 404);
    if (url.pathname === '/api/sites/domain/remove') {
      if (row.cf_id && staticCustomDomainsEnabled(env)) {
        try {
          await cfSaasRequest(env, 'DELETE', `/${encodeURIComponent(row.cf_id)}`);
        } catch {
          // Already gone on Cloudflare: ignore
        }
      }
      await db.prepare('DELETE FROM static_site_domains WHERE hostname = ?').bind(hostname).run();
      return jsonResponse({ ok: true });
    }
    if (!customEnabled) return jsonResponse({ ok: false, error: 'Custom domains are not available yet.' }, 503);
    const limited = await enforceRateLimits(db, [{ bucket: `sites:domaincheck:${email}`, limit: 120, windowSeconds: 3600 }]);
    if (limited) return limited;
    try {
      const result = await cfSaasRequest(env, 'GET', `/${encodeURIComponent(row.cf_id)}`);
      const verification = staticVerificationFromCf(result, env);
      const status = verification.hostnameStatus === 'active' && verification.sslStatus === 'active' ? 'active' : 'pending';
      await db
        .prepare('UPDATE static_site_domains SET status = ?, verification_json = ?, updated_at = ? WHERE hostname = ?')
        .bind(status, JSON.stringify(verification), new Date().toISOString(), hostname)
        .run();
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }
    const fresh = await db.prepare('SELECT * FROM static_site_domains WHERE hostname = ?').bind(hostname).first();
    return jsonResponse({ ok: true, domain: publicStaticDomain(fresh) });
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

async function handleAdminStaticSitesApi(request, env, url) {
  const adminPayload = await verifyAdminCookie(request, env);
  if (!adminPayload) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  if (!env.DB) return jsonResponse({ ok: false, error: 'D1 database binding (DB) not attached yet.' }, 503);
  const db = env.DB;
  await ensureStaticSchema(db);

  if (url.pathname === '/api/admin/static-sites' && request.method === 'GET') {
    const [siteRows, domainRows] = await Promise.all([
      db.prepare('SELECT * FROM static_sites ORDER BY created_at DESC LIMIT 2000').all(),
      db.prepare('SELECT * FROM static_site_domains ORDER BY created_at DESC LIMIT 5000').all(),
    ]);
    const domainsBySite = new Map();
    for (const d of domainRows.results || []) {
      const list = domainsBySite.get(d.site_id) || [];
      list.push(publicStaticDomain(d));
      domainsBySite.set(d.site_id, list);
    }
    return jsonResponse({
      ok: true,
      enabled: staticHostingEnabled(env),
      customDomainsEnabled: staticCustomDomainsEnabled(env),
      domains: staticSiteDomains(env),
      limits: staticLimits(env),
      sites: (siteRows.results || []).map((r) => ({ ...publicStaticSite(r, domainsBySite.get(r.id) || []), email: r.email })),
    });
  }

  if (url.pathname === '/api/admin/static-sites/action' && request.method === 'POST') {
    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
    }
    const site = await db.prepare('SELECT * FROM static_sites WHERE id = ?').bind(String(body.siteId || '')).first();
    if (!site) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
    const action = String(body.action || '');
    const nowIso = new Date().toISOString();
    if (action === 'suspend') {
      const reason = String(body.reason || 'Suspended by administrator').slice(0, 200);
      await db.prepare("UPDATE static_sites SET status = 'suspended', status_reason = ?, updated_at = ? WHERE id = ?").bind(reason, nowIso, site.id).run();
    } else if (action === 'unsuspend') {
      await db.prepare("UPDATE static_sites SET status = 'active', status_reason = '', updated_at = ? WHERE id = ?").bind(nowIso, site.id).run();
    } else if (action === 'delete') {
      if (!env.SITES_BUCKET) return jsonResponse({ ok: false, error: 'R2 bucket (SITES_BUCKET) is not attached.' }, 503);
      await deleteStaticSiteCompletely(env, site);
    } else {
      return jsonResponse({ ok: false, error: 'Unknown action' }, 400);
    }
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

// ---------------------------------------------------------------------------
// Hosting server (node) health monitoring.
// Each node runs a small agent that POSTs metrics to /api/node/report every ~2 minutes using its own
// token (only the SHA-256 hash is stored). The admin console (setup host) lists nodes, their health and
// 24h history. A cron trigger (every 5 min) marks silent nodes as DOWN and emails the admin.
// Optional: ALERT_EMAIL (defaults to ADMIN_EMAIL) for alert emails.
// ---------------------------------------------------------------------------

const NODE_DOWN_AFTER_MS = 5 * 60 * 1000;
const NODE_METRICS_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const NODE_STATUSES = ['open', 'draining', 'maintenance'];
let nodesSchemaReady = false;

async function ensureNodesSchema(db) {
  if (nodesSchemaReady) return;
  await db.batch([
    db.prepare(
      "CREATE TABLE IF NOT EXISTS nodes (id TEXT PRIMARY KEY, name TEXT NOT NULL, ip TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'hestia', plan_type TEXT NOT NULL DEFAULT 'free', status TEXT NOT NULL DEFAULT 'open', capacity INTEGER NOT NULL DEFAULT 300, token_hash TEXT NOT NULL, last_seen_at INTEGER NOT NULL DEFAULT 0, last_metrics_json TEXT NOT NULL DEFAULT '{}', alert_state_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    ),
    db.prepare(
      'CREATE TABLE IF NOT EXISTS node_metrics (node_id TEXT NOT NULL, ts INTEGER NOT NULL, cpu REAL, mem REAL, disk REAL, load1 REAL, users INTEGER, sites INTEGER)',
    ),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_node_metrics_node_ts ON node_metrics (node_id, ts)'),
  ]);
  nodesSchemaReady = true;
}

async function sha256Hex(value) {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(String(value)))));
}

function newNodeToken() {
  return `fhn_${toHex(crypto.getRandomValues(new Uint8Array(24)))}`;
}

function clampNumber(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, Math.round(n * 100) / 100));
}

/** Keeps only known, well-formed metric fields from an agent report. */
function sanitizeNodeMetrics(raw) {
  const m = raw && typeof raw === 'object' ? raw : {};
  const services = {};
  if (m.services && typeof m.services === 'object') {
    for (const [name, state] of Object.entries(m.services).slice(0, 25)) {
      if (/^[a-z0-9@._-]{1,40}$/i.test(name)) services[name] = String(state || '').slice(0, 16);
    }
  }
  const text = (v, n) => String(v ?? '').replace(/[^\x20-\x7e]/g, '').slice(0, n);
  return {
    cpu: clampNumber(m.cpu, 0, 100),
    mem: clampNumber(m.mem, 0, 100),
    memTotalMb: clampNumber(m.memTotalMb, 0, 10_000_000),
    swap: clampNumber(m.swap, 0, 100),
    disk: clampNumber(m.disk, 0, 100),
    diskTotalGb: clampNumber(m.diskTotalGb, 0, 1_000_000),
    load1: clampNumber(m.load1, 0, 10_000),
    load5: clampNumber(m.load5, 0, 10_000),
    load15: clampNumber(m.load15, 0, 10_000),
    cores: clampNumber(m.cores, 0, 4096),
    uptimeSec: clampNumber(m.uptimeSec, 0, 1e10),
    users: clampNumber(m.users, 0, 1e7),
    sites: clampNumber(m.sites, 0, 1e7),
    services,
    os: text(m.os, 60),
    kernel: text(m.kernel, 60),
    panel: text(m.panel, 40),
    php: text(m.php, 20),
    agentVersion: text(m.agentVersion, 20),
  };
}

/** Health summary used by both the admin API and the cron alerts. */
function nodeHealth(row, now = Date.now()) {
  let metrics = {};
  try {
    metrics = JSON.parse(row.last_metrics_json || '{}') || {};
  } catch {
    metrics = {};
  }
  const lastSeen = Number(row.last_seen_at || 0);
  const online = lastSeen > 0 && now - lastSeen <= NODE_DOWN_AFTER_MS;
  const warnings = [];
  if (online) {
    if (metrics.disk != null && metrics.disk >= 75) warnings.push(`Disk ${metrics.disk}% full`);
    if (metrics.mem != null && metrics.mem >= 90) warnings.push(`RAM ${metrics.mem}% used`);
    if (metrics.cpu != null && metrics.cpu >= 90) warnings.push(`CPU ${metrics.cpu}% busy`);
    for (const [name, state] of Object.entries(metrics.services || {})) {
      if (state !== 'active') warnings.push(`${name} is ${state || 'not running'}`);
    }
  }
  const health = lastSeen === 0 ? 'new' : !online ? 'down' : warnings.length ? 'warning' : 'healthy';
  return { metrics, online, lastSeen, warnings, health };
}

function publicNode(row, now = Date.now()) {
  const h = nodeHealth(row, now);
  return {
    id: row.id,
    name: row.name,
    ip: row.ip,
    kind: row.kind,
    planType: row.plan_type,
    status: row.status,
    capacity: Number(row.capacity || 0),
    lastSeenAt: h.lastSeen ? new Date(h.lastSeen).toISOString() : '',
    online: h.online,
    health: h.health,
    warnings: h.warnings,
    metrics: h.metrics,
    createdAt: row.created_at,
  };
}

/** POST /api/node/report — called by the agent on each hosting server. */
async function handleNodeReportApi(request, env) {
  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  if (!env.DB) return jsonResponse({ ok: false, error: 'Database unavailable' }, 503);
  const nodeId = String(request.headers.get('x-fhh-node') || '').trim();
  const auth = String(request.headers.get('authorization') || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!/^node-[a-z0-9]{6,32}$/.test(nodeId) || !/^fhn_[a-f0-9]{48}$/.test(token)) {
    return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  }
  if (Number(request.headers.get('content-length') || 0) > 16384) {
    return jsonResponse({ ok: false, error: 'Report too large' }, 413);
  }
  await ensureD1Schema(env.DB);
  await ensureNodesSchema(env.DB);
  const limited = await enforceRateLimits(env.DB, [{ bucket: `node:report:${nodeId}`, limit: 60, windowSeconds: 600 }]);
  if (limited) return limited;
  const row = await env.DB.prepare('SELECT * FROM nodes WHERE id = ?').bind(nodeId).first();
  if (!row || !(await safeEqual(await sha256Hex(token), String(row.token_hash || '')))) {
    return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  }
  let body = {};
  try {
    const text = await request.text();
    if (text.length > 16384) return jsonResponse({ ok: false, error: 'Report too large' }, 413);
    body = JSON.parse(text);
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON' }, 400);
  }
  const metrics = sanitizeNodeMetrics(body.metrics);
  const now = Date.now();
  await env.DB.batch([
    env.DB
      .prepare('UPDATE nodes SET last_seen_at = ?, last_metrics_json = ?, updated_at = ? WHERE id = ?')
      .bind(now, JSON.stringify(metrics), new Date(now).toISOString(), nodeId),
    env.DB
      .prepare('INSERT INTO node_metrics (node_id, ts, cpu, mem, disk, load1, users, sites) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(nodeId, now, metrics.cpu, metrics.mem, metrics.disk, metrics.load1, metrics.users, metrics.sites),
  ]);
  return jsonResponse({ ok: true, status: row.status });
}

/** Admin console: /api/admin/nodes* (setup host + admin cookie only). */
async function handleAdminNodesApi(request, env, url) {
  const adminPayload = await verifyAdminCookie(request, env);
  if (!adminPayload) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  if (!env.DB) return jsonResponse({ ok: false, error: 'D1 database binding (DB) not attached yet.' }, 503);
  const db = env.DB;
  await ensureD1Schema(db);
  await ensureNodesSchema(db);
  const now = Date.now();

  if (url.pathname === '/api/admin/nodes' && request.method === 'GET') {
    const rows = await db.prepare('SELECT * FROM nodes ORDER BY created_at ASC').all();
    return jsonResponse({ ok: true, nodes: (rows.results || []).map((r) => publicNode(r, now)), downAfterMinutes: NODE_DOWN_AFTER_MS / 60000 });
  }

  if (url.pathname === '/api/admin/nodes/metrics' && request.method === 'GET') {
    const id = String(url.searchParams.get('id') || '');
    const hours = Math.min(168, Math.max(1, Number(url.searchParams.get('hours')) || 24));
    const rows = await db
      .prepare('SELECT ts, cpu, mem, disk, load1, users, sites FROM node_metrics WHERE node_id = ? AND ts >= ? ORDER BY ts ASC LIMIT 6000')
      .bind(id, now - hours * 3600 * 1000)
      .all();
    return jsonResponse({ ok: true, points: rows.results || [] });
  }

  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Not found' }, 404);
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }
  const nowIso = new Date(now).toISOString();

  if (url.pathname === '/api/admin/nodes/create') {
    const name = String(body.name || '').trim();
    const ip = String(body.ip || '').trim();
    const planType = body.planType === 'paid' ? 'paid' : 'free';
    const capacity = Math.max(1, Math.min(100000, Math.floor(Number(body.capacity) || 300)));
    if (!/^[a-z0-9][a-z0-9-]{0,30}$/i.test(name)) {
      return jsonResponse({ ok: false, error: 'Name: letters, numbers and hyphens (max 31).' }, 400);
    }
    if (ip && !/^[0-9a-f:.]{3,45}$/i.test(ip)) return jsonResponse({ ok: false, error: 'Invalid IP address.' }, 400);
    const id = `node-${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const token = newNodeToken();
    await db
      .prepare(
        "INSERT INTO nodes (id, name, ip, kind, plan_type, status, capacity, token_hash, last_seen_at, last_metrics_json, alert_state_json, created_at, updated_at) VALUES (?, ?, ?, 'hestia', ?, 'open', ?, ?, 0, '{}', '{}', ?, ?)",
      )
      .bind(id, name, ip, planType, capacity, await sha256Hex(token), nowIso, nowIso)
      .run();
    return jsonResponse({ ok: true, node: { id, name }, token, reportUrl: `${url.origin.replace(/\/\/setup\./, '//')}/api/node/report` });
  }

  const row = await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(String(body.id || '')).first();
  if (!row) return jsonResponse({ ok: false, error: 'Server not found.' }, 404);

  if (url.pathname === '/api/admin/nodes/update') {
    const status = NODE_STATUSES.includes(body.status) ? body.status : row.status;
    const capacity = body.capacity != null ? Math.max(1, Math.min(100000, Math.floor(Number(body.capacity) || row.capacity))) : row.capacity;
    await db.prepare('UPDATE nodes SET status = ?, capacity = ?, updated_at = ? WHERE id = ?').bind(status, capacity, nowIso, row.id).run();
    return jsonResponse({ ok: true });
  }

  if (url.pathname === '/api/admin/nodes/rotate-token') {
    const token = newNodeToken();
    await db.prepare('UPDATE nodes SET token_hash = ?, updated_at = ? WHERE id = ?').bind(await sha256Hex(token), nowIso, row.id).run();
    return jsonResponse({ ok: true, token });
  }

  if (url.pathname === '/api/admin/nodes/delete') {
    await db.batch([
      db.prepare('DELETE FROM node_metrics WHERE node_id = ?').bind(row.id),
      db.prepare('DELETE FROM nodes WHERE id = ?').bind(row.id),
    ]);
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

/** Cron (every 5 min): email the admin when a node goes down/recovers or gets new warnings; trim old metrics. */
async function runNodeHealthChecks(env) {
  if (!env.DB) return;
  const db = env.DB;
  await ensureD1Schema(db);
  await ensureNodesSchema(db);
  const now = Date.now();
  const rows = await db.prepare('SELECT * FROM nodes').all();
  const alertTo = String(env.ALERT_EMAIL || env.ADMIN_EMAIL || '').trim();
  const settings = (await getKvJson(db, 'site_settings')) || {};
  const brand = String(settings.brandName || 'Free Hosting Hub');
  for (const row of rows.results || []) {
    const h = nodeHealth(row, now);
    let prev = {};
    try {
      prev = JSON.parse(row.alert_state_json || '{}') || {};
    } catch {
      prev = {};
    }
    const sig = h.health === 'warning' ? `warning:${h.warnings.slice().sort().join('|')}` : h.health;
    if (sig === prev.sig || h.health === 'new') continue;
    const wasBad = prev.sig && prev.sig !== 'healthy' && prev.sig !== 'new';
    let subject = '';
    if (h.health === 'down') subject = `🔴 Server ${row.name} is DOWN`;
    else if (h.health === 'warning') subject = `🟡 Server ${row.name}: ${h.warnings[0]}`;
    else if (h.health === 'healthy' && wasBad) subject = `🟢 Server ${row.name} is healthy again`;
    if (subject && alertTo && hasEmailProvider(env)) {
      const lines = [
        `Server: ${row.name} (${row.ip || 'no IP set'})`,
        `Status: ${h.health.toUpperCase()}`,
        h.lastSeen ? `Last report: ${new Date(h.lastSeen).toISOString()}` : 'No report yet',
        ...h.warnings.map((w) => `• ${w}`),
      ];
      try {
        await sendTransactionalEmail(env, settings, {
          to: alertTo,
          toName: 'Admin',
          subject: `[${brand}] ${subject}`,
          text: lines.join('\n'),
          html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6">${lines.map((l) => escapeHtml(l)).join('<br>')}</div>`,
        });
      } catch {
        // Alerts must never break the cron job
      }
    }
    await db
      .prepare('UPDATE nodes SET alert_state_json = ? WHERE id = ?')
      .bind(JSON.stringify({ sig, at: now }), row.id)
      .run();
  }
  await db.prepare('DELETE FROM node_metrics WHERE ts < ?').bind(now - NODE_METRICS_KEEP_MS).run();
}

// ---------------------------------------------------------------------------
// PHP & WordPress hosting on HestiaCP nodes (controller side).
// A node must have the Node API installed (public/agent/node-api-install.sh) and be "enabled" in the
// admin console (stores its API URL + shared secret, AES-GCM encrypted). Visitors of PHP sites reach the
// node through Cloudflare: the controller creates a proxied DNS record <name>.<domain> → node IP and the
// Worker passes those requests straight to the origin.
// Needs (Cloudflare Variables & Secrets):
//   CF_DNS_API_TOKEN  - API token with Zone → DNS → Edit for the user-sites zone (e.g. sitelive365.com)
//   CF_DNS_ZONE_ID    - Zone ID of that zone
//   PHP_MAX_SITES     - optional, PHP sites per user (default 1)
//   Zone SSL/TLS mode for the user-sites zone: "Full" (nodes use their own certificates).
// ---------------------------------------------------------------------------

let phpSchemaReady = false;
const PHP_PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const PHP_PASSWORD_SYMBOLS = '!@#%*_+=.-';

async function ensurePhpSchema(db) {
  if (phpSchemaReady) return;
  // Cold-start fast path (see SCHEMA_FAST_PATH_KEY). Bump PHP_SCHEMA_FAST_PATH_KEY when changing the setup below.
  if (await schemaFastPathReady(db, PHP_SCHEMA_FAST_PATH_KEY)) {
    phpSchemaReady = true;
    return;
  }
  await ensureNodesSchema(db);
  await db.batch([
    db.prepare(
      "CREATE TABLE IF NOT EXISTS php_sites (id TEXT PRIMARY KEY, email TEXT NOT NULL, node_id TEXT NOT NULL, hestia_user TEXT NOT NULL UNIQUE, host TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'creating', status_reason TEXT NOT NULL DEFAULT '', ftp_user TEXT NOT NULL DEFAULT '', ftp_pass_enc TEXT NOT NULL DEFAULT '', wp_installed INTEGER NOT NULL DEFAULT 0, wp_admin_user TEXT NOT NULL DEFAULT '', wp_admin_pass_enc TEXT NOT NULL DEFAULT '', db_name TEXT NOT NULL DEFAULT '', cf_record_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    ),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_php_sites_email ON php_sites (email)'),
  ]);
  for (const col of ["api_url TEXT NOT NULL DEFAULT ''", "api_secret_enc TEXT NOT NULL DEFAULT ''"]) {
    try {
      await db.prepare(`ALTER TABLE nodes ADD COLUMN ${col}`).run();
    } catch {
      // Column already exists
    }
  }
  await markSchemaFastPath(db, PHP_SCHEMA_FAST_PATH_KEY);
  phpSchemaReady = true;
}

function phpHostingConfigured(env) {
  return Boolean(
    env.DB &&
      staticSiteDomains(env).length > 0 &&
      String(env.CF_DNS_API_TOKEN || '').trim() &&
      String(env.CF_DNS_ZONE_ID || '').trim(),
  );
}

function phpMaxSites(env) {
  return Math.floor(staticNumberEnv(env, 'PHP_MAX_SITES', 1));
}

function randomPhpPassword(len = 18) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let out = '';
  for (let i = 0; i < len - 2; i += 1) out += PHP_PASSWORD_CHARS[bytes[i] % PHP_PASSWORD_CHARS.length];
  out += PHP_PASSWORD_SYMBOLS[bytes[len - 2] % PHP_PASSWORD_SYMBOLS.length];
  out += String(bytes[len - 1] % 10);
  return out;
}

function randomHestiaUser() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return `u${Array.from(bytes, (b) => chars[b % chars.length]).join('')}`;
}

/** Signed call to a node's API. Retries once if the connection drops before any response. */
async function nodeApiCall(env, node, op, args = {}) {
  const secret = await decryptSecretValue(env, node.api_secret_enc);
  if (!node.api_url || !secret) throw new Error('This server is not connected for PHP hosting yet.');
  const body = JSON.stringify({ op, args });
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const ts = String(Date.now());
    const nonce = toHex(crypto.getRandomValues(new Uint8Array(16)));
    const sig = toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`${ts}.${nonce}.${body}`))));
    let res;
    try {
      res = await fetch(node.api_url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-fhh-ts': ts, 'x-fhh-nonce': nonce, 'x-fhh-sig': sig },
        body,
      });
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 1500));
      continue;
    }
    const data = await res.json().catch(() => null);
    if (!data || typeof data.ok !== 'boolean') {
      // Not an answer from the Node API itself (dropped connection / proxy error page): retry once.
      lastError = new Error(`HTTP ${res.status}`);
      await new Promise((r) => setTimeout(r, 1500));
      continue;
    }
    if (!res.ok || !data.ok) throw new Error(String(data.error || `Server error (HTTP ${res.status})`).slice(0, 300));
    return data.result || {};
  }
  throw new Error(`Hosting server unreachable: ${String(lastError?.message || lastError || 'network error').slice(0, 120)}`);
}

async function cfDnsRequest(env, method, path, body) {
  const zone = encodeURIComponent(String(env.CF_DNS_ZONE_ID || '').trim());
  const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${zone}/dns_records${path}`, {
    method,
    headers: { authorization: `Bearer ${String(env.CF_DNS_API_TOKEN || '').trim()}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    const msg = Array.isArray(data.errors) && data.errors[0] && data.errors[0].message;
    throw new Error(msg ? `Cloudflare DNS: ${msg}` : `Cloudflare DNS error (HTTP ${res.status}).`);
  }
  return data.result || {};
}

/** Picks the open, online, API-enabled free node with the most free room. */
async function pickPhpNode(env) {
  const rows = await env.DB
    .prepare(
      "SELECT n.*, (SELECT COUNT(*) FROM php_sites p WHERE p.node_id = n.id AND p.status != 'failed') AS used FROM nodes n WHERE n.status = 'open' AND n.plan_type = 'free' AND n.api_url != '' AND n.api_secret_enc != '' AND n.ip != '' AND n.last_seen_at > ?",
    )
    .bind(Date.now() - NODE_DOWN_AFTER_MS)
    .all();
  const candidates = (rows.results || [])
    .filter((n) => Number(n.used || 0) < Number(n.capacity || 0))
    .sort((a, b) => Number(a.used) / Number(a.capacity) - Number(b.used) / Number(b.capacity));
  return candidates[0] || null;
}

function phpFtpHost(node) {
  try {
    return new URL(node.api_url).hostname;
  } catch {
    return node.ip || '';
  }
}

function publicPhpSite(row, node) {
  return {
    id: row.id,
    host: row.host,
    url: `https://${row.host}/`,
    status: row.status,
    statusReason: row.status_reason || '',
    wpInstalled: Number(row.wp_installed) === 1,
    wpAdminUser: row.wp_admin_user || '',
    ftpUser: row.ftp_user || '',
    ftpHost: node ? phpFtpHost(node) : '',
    server: node ? node.name : '',
    createdAt: row.created_at,
  };
}

/** Visitors of a PHP site are passed straight to the node (DNS record → node IP, proxied). */
async function maybeServePhpSite(request, env, host) {
  await ensurePhpSchema(env.DB);
  const row = await env.DB.prepare('SELECT status FROM php_sites WHERE host = ?').bind(host).first();
  if (!row) return null;
  if (row.status === 'active') return fetch(request);
  if (row.status === 'suspended') return staticHtmlPage('Site suspended', 'This website has been suspended.', 403);
  if (row.status === 'creating') return staticHtmlPage('Setting up…', 'This website is being created. Please try again in a minute.', 503);
  return null;
}

async function deletePhpSiteCompletely(env, row) {
  const node = await env.DB.prepare('SELECT * FROM nodes WHERE id = ?').bind(row.node_id).first();
  if (node && row.hestia_user) {
    await nodeApiCall(env, node, 'delete', { user: row.hestia_user });
  }
  if (row.cf_record_id && phpHostingConfigured(env)) {
    try {
      await cfDnsRequest(env, 'DELETE', `/${encodeURIComponent(row.cf_record_id)}`);
    } catch {
      // Already removed: ignore
    }
  }
  await env.DB.prepare('DELETE FROM php_sites WHERE id = ?').bind(row.id).run();
}

async function handlePhpSitesApi(request, env, url) {
  if (!env.DB) return jsonResponse({ ok: false, error: 'Database unavailable.' }, 503);
  await ensureD1Schema(env.DB);
  const email = await requireStaticSiteUser(request, env);
  if (!email) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  const db = env.DB;
  await ensurePhpSchema(db);
  const enabled = phpHostingConfigured(env);
  const maxSites = phpMaxSites(env);

  const loadOwn = async (id) => db.prepare('SELECT * FROM php_sites WHERE id = ? AND email = ?').bind(String(id || ''), email).first();
  const loadNode = async (id) => db.prepare('SELECT * FROM nodes WHERE id = ?').bind(String(id || '')).first();

  if (url.pathname === '/api/php' && request.method === 'GET') {
    const rows = await db.prepare("SELECT * FROM php_sites WHERE email = ? AND status != 'failed' ORDER BY created_at ASC").bind(email).all();
    const sites = [];
    for (const r of rows.results || []) sites.push(publicPhpSite(r, await loadNode(r.node_id)));
    return jsonResponse({ ok: true, enabled, domains: enabled ? staticSiteDomains(env) : [], limits: { maxSites }, sites });
  }

  if (url.pathname === '/api/php/usage' && request.method === 'GET') {
    const row = await loadOwn(url.searchParams.get('siteId'));
    if (!row || row.status === 'failed') return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
    const node = await loadNode(row.node_id);
    try {
      const usage = await nodeApiCall(env, node, 'usage', { user: row.hestia_user });
      return jsonResponse({ ok: true, usage: { diskUsedMb: Number(usage.diskUsedMb || 0), diskQuotaMb: Number(usage.diskQuotaMb || 0), databases: usage.databases || [] } });
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }
  }

  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Not found' }, 404);
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }
  if (!enabled) return jsonResponse({ ok: false, error: 'PHP hosting is being set up and will be available soon.' }, 503);
  const nowIso = () => new Date().toISOString();

  if (url.pathname === '/api/php/create') {
    const limited = await enforceRateLimits(db, [{ bucket: `php:create:${email}`, limit: 5, windowSeconds: 3600 }]);
    if (limited) return limited;
    const label = String(body.subdomain || '').trim().toLowerCase();
    const extension = String(body.extension || '').trim().toLowerCase();
    if (!/^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(label) || label.includes('--')) {
      return jsonResponse({ ok: false, error: 'Name must be 3–32 characters: letters, numbers and single hyphens.' }, 400);
    }
    if (STATIC_RESERVED_LABELS.has(label)) return jsonResponse({ ok: false, error: 'This name is reserved. Please choose another one.' }, 400);
    if (!staticSiteDomains(env).includes(extension)) return jsonResponse({ ok: false, error: 'Please choose one of the available domains.' }, 400);
    const host = `${label}.${extension}`;
    await ensureStaticSchema(db);
    if (await db.prepare('SELECT id FROM static_sites WHERE host = ?').bind(host).first()) {
      return jsonResponse({ ok: false, error: `${host} is already taken. Please choose another name.` }, 409);
    }
    const node = await pickPhpNode(env);
    if (!node) return jsonResponse({ ok: false, error: 'No hosting server has free space right now. Please try again later.' }, 503);

    const id = newId('php');
    let hestiaUser = randomHestiaUser();
    let reserved;
    for (let i = 0; i < 3; i += 1) {
      try {
        reserved = await db
          .prepare(
            "INSERT INTO php_sites (id, email, node_id, hestia_user, host, status, created_at, updated_at) SELECT ?, ?, ?, ?, ?, 'creating', ?, ? WHERE (SELECT COUNT(*) FROM php_sites WHERE email = ? AND status != 'failed') < ?",
          )
          .bind(id, email, node.id, hestiaUser, host, nowIso(), nowIso(), email, maxSites)
          .run();
        break;
      } catch (err) {
        const msg = String(err?.message || err);
        if (/php_sites\.host|UNIQUE constraint failed: php_sites.host/i.test(msg)) {
          return jsonResponse({ ok: false, error: `${host} is already taken. Please choose another name.` }, 409);
        }
        if (/hestia_user/i.test(msg)) {
          hestiaUser = randomHestiaUser();
          continue;
        }
        throw err;
      }
    }
    if (!reserved?.meta?.changes) {
      return jsonResponse({ ok: false, error: `You can create up to ${maxSites} PHP website${maxSites > 1 ? 's' : ''} on the free plan.` }, 400);
    }

    const ftpPassword = randomPhpPassword();
    let created;
    try {
      created = await nodeApiCall(env, node, 'create_site', {
        user: hestiaUser,
        password: randomPhpPassword(24),
        ftpPassword,
        domain: host,
        package: 'free',
      });
    } catch (err) {
      await db.prepare('DELETE FROM php_sites WHERE id = ?').bind(id).run();
      return jsonResponse({ ok: false, error: `Could not create the website: ${String(err?.message || err)}` }, 502);
    }
    let record;
    try {
      record = await cfDnsRequest(env, 'POST', '', { type: 'A', name: host, content: node.ip, proxied: true, ttl: 1, comment: 'fhh php site' });
    } catch (err) {
      try {
        await nodeApiCall(env, node, 'delete', { user: hestiaUser });
      } catch {
        // best effort
      }
      await db.prepare('DELETE FROM php_sites WHERE id = ?').bind(id).run();
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }
    await db
      .prepare("UPDATE php_sites SET status = 'active', ftp_user = ?, ftp_pass_enc = ?, cf_record_id = ?, updated_at = ? WHERE id = ?")
      .bind(String(created.ftpUser || `${hestiaUser}_ftp`), await encryptSecretValue(env, ftpPassword), String(record.id || ''), nowIso(), id)
      .run();
    const row = await db.prepare('SELECT * FROM php_sites WHERE id = ?').bind(id).first();
    return jsonResponse({ ok: true, message: `${host} is ready! Install WordPress or upload your PHP files by FTP.`, site: publicPhpSite(row, node), ftpPassword });
  }

  const row = await loadOwn(body.siteId);
  if (!row || row.status === 'failed') return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
  const node = await loadNode(row.node_id);
  if (!node) return jsonResponse({ ok: false, error: 'Hosting server not found.' }, 503);

  if (url.pathname === '/api/php/delete') {
    try {
      await deletePhpSiteCompletely(env, row);
    } catch (err) {
      return jsonResponse({ ok: false, error: `Could not delete: ${String(err?.message || err)}` }, 502);
    }
    return jsonResponse({ ok: true, message: `${row.host} was deleted.` });
  }

  if (row.status !== 'active') return jsonResponse({ ok: false, error: 'This website is not active.' }, 403);

  if (url.pathname === '/api/php/wordpress') {
    const limited = await enforceRateLimits(db, [{ bucket: `php:wp:${email}`, limit: 5, windowSeconds: 3600 }]);
    if (limited) return limited;
    if (Number(row.wp_installed) === 1) return jsonResponse({ ok: false, error: 'WordPress is already installed on this website.' }, 400);
    const title = String(body.title || '').trim();
    const adminUser = String(body.adminUser || '').trim().toLowerCase();
    const adminEmail = String(body.adminEmail || '').trim();
    if (!/^[A-Za-z0-9 .,!?&()_+-]{1,80}$/.test(title)) return jsonResponse({ ok: false, error: 'Site title: up to 80 letters, numbers and simple punctuation.' }, 400);
    if (!/^[a-z][a-z0-9_]{2,30}$/.test(adminUser) || adminUser === 'admin') {
      return jsonResponse({ ok: false, error: 'Admin username: 3–31 lowercase letters, numbers or _ (not "admin").' }, 400);
    }
    if (!/^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/.test(adminEmail)) {
      return jsonResponse({ ok: false, error: 'Please enter a valid admin email.' }, 400);
    }
    const adminPassword = randomPhpPassword(20);
    let result;
    try {
      result = await nodeApiCall(env, node, 'install_wordpress', { user: row.hestia_user, domain: row.host, title, adminUser, adminPassword, adminEmail });
    } catch (err) {
      return jsonResponse({ ok: false, error: `WordPress install failed: ${String(err?.message || err)}` }, 502);
    }
    await db
      .prepare('UPDATE php_sites SET wp_installed = 1, wp_admin_user = ?, wp_admin_pass_enc = ?, db_name = ?, updated_at = ? WHERE id = ?')
      .bind(adminUser, await encryptSecretValue(env, adminPassword), String((result.databases || [])[0] || ''), nowIso(), row.id)
      .run();
    return jsonResponse({ ok: true, message: 'WordPress is installed!', adminUser, adminPassword, adminUrl: `https://${row.host}/wp-admin/` });
  }

  if (url.pathname === '/api/php/credentials') {
    const limited = await enforceRateLimits(db, [{ bucket: `php:cred:${email}`, limit: 30, windowSeconds: 3600 }]);
    if (limited) return limited;
    return jsonResponse({
      ok: true,
      ftp: { host: phpFtpHost(node), port: 21, encryption: 'Explicit FTP over TLS (required)', user: row.ftp_user, password: await decryptSecretValue(env, row.ftp_pass_enc), path: `/home/${row.hestia_user}/web/${row.host}/public_html` },
      wordpress: Number(row.wp_installed) === 1
        ? { adminUrl: `https://${row.host}/wp-admin/`, user: row.wp_admin_user, password: await decryptSecretValue(env, row.wp_admin_pass_enc) }
        : null,
      database: row.db_name ? { name: row.db_name, phpMyAdmin: `https://${row.host}/phpmyadmin/` } : null,
    });
  }

  if (url.pathname === '/api/php/reset-ftp') {
    const limited = await enforceRateLimits(db, [{ bucket: `php:ftpreset:${email}`, limit: 5, windowSeconds: 3600 }]);
    if (limited) return limited;
    const ftpPassword = randomPhpPassword();
    try {
      await nodeApiCall(env, node, 'set_ftp_password', { user: row.hestia_user, domain: row.host, password: ftpPassword });
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }
    await db.prepare('UPDATE php_sites SET ftp_pass_enc = ?, updated_at = ? WHERE id = ?').bind(await encryptSecretValue(env, ftpPassword), nowIso(), row.id).run();
    return jsonResponse({ ok: true, ftpPassword });
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

/** Admin console: PHP sites and node API connection (setup host + admin cookie only). */
async function handleAdminPhpApi(request, env, url) {
  const adminPayload = await verifyAdminCookie(request, env);
  if (!adminPayload) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  if (!env.DB) return jsonResponse({ ok: false, error: 'D1 database binding (DB) not attached yet.' }, 503);
  const db = env.DB;
  await ensureD1Schema(db);
  await ensurePhpSchema(db);

  if (url.pathname === '/api/admin/php' && request.method === 'GET') {
    const rows = await db
      .prepare('SELECT p.*, n.name AS node_name FROM php_sites p LEFT JOIN nodes n ON n.id = p.node_id ORDER BY p.created_at DESC LIMIT 2000')
      .all();
    const nodes = await db.prepare("SELECT id, name, api_url, CASE WHEN api_secret_enc != '' THEN 1 ELSE 0 END AS has_secret FROM nodes").all();
    return jsonResponse({
      ok: true,
      configured: phpHostingConfigured(env),
      nodes: (nodes.results || []).map((n) => ({ id: n.id, name: n.name, apiUrl: n.api_url, connected: Boolean(n.api_url && n.has_secret) })),
      sites: (rows.results || []).map((r) => ({
        id: r.id,
        email: r.email,
        host: r.host,
        url: `https://${r.host}/`,
        status: r.status,
        statusReason: r.status_reason || '',
        server: r.node_name || '',
        wpInstalled: Number(r.wp_installed) === 1,
        createdAt: r.created_at,
      })),
    });
  }

  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Not found' }, 404);
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  if (url.pathname === '/api/admin/php/node-api') {
    const node = await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(String(body.id || '')).first();
    if (!node) return jsonResponse({ ok: false, error: 'Server not found.' }, 404);
    const apiUrl = String(body.apiUrl || '').trim();
    if (!/^https:\/\/[a-z0-9.-]+(:\d{2,5})?\/_fhh\/api$/i.test(apiUrl)) {
      return jsonResponse({ ok: false, error: 'API URL must look like https://node1.example.com:8443/_fhh/api' }, 400);
    }
    const secret = toHex(crypto.getRandomValues(new Uint8Array(32)));
    await db
      .prepare('UPDATE nodes SET api_url = ?, api_secret_enc = ?, updated_at = ? WHERE id = ?')
      .bind(apiUrl, await encryptSecretValue(env, secret), new Date().toISOString(), node.id)
      .run();
    return jsonResponse({ ok: true, secret, apiUrl });
  }

  if (url.pathname === '/api/admin/php/node-test') {
    const node = await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(String(body.id || '')).first();
    if (!node) return jsonResponse({ ok: false, error: 'Server not found.' }, 404);
    try {
      const pong = await nodeApiCall(env, node, 'ping');
      return jsonResponse({ ok: true, hostname: pong.hostname, version: pong.version });
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }
  }

  if (url.pathname === '/api/admin/php/action') {
    const row = await db.prepare('SELECT * FROM php_sites WHERE id = ?').bind(String(body.siteId || '')).first();
    if (!row) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
    const node = await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(row.node_id).first();
    const action = String(body.action || '');
    const nowIso = new Date().toISOString();
    try {
      if (action === 'suspend') {
        if (node) await nodeApiCall(env, node, 'suspend', { user: row.hestia_user });
        await db
          .prepare("UPDATE php_sites SET status = 'suspended', status_reason = ?, updated_at = ? WHERE id = ?")
          .bind(String(body.reason || 'Suspended by administrator').slice(0, 200), nowIso, row.id)
          .run();
      } else if (action === 'unsuspend') {
        if (node) await nodeApiCall(env, node, 'unsuspend', { user: row.hestia_user });
        await db.prepare("UPDATE php_sites SET status = 'active', status_reason = '', updated_at = ? WHERE id = ?").bind(nowIso, row.id).run();
      } else if (action === 'delete') {
        await deletePhpSiteCompletely(env, row);
      } else {
        return jsonResponse({ ok: false, error: 'Unknown action' }, 400);
      }
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

// Clean section URLs: setup host /users, /servers, ... → admin console page;
// /dashboard/<section>/ → client dashboard page. Only these fixed section names are accepted.
const ADMIN_CLEAN_SECTIONS = new Set(['users', 'hosting-accounts', 'static-websites', 'servers', 'php-websites', 'domains', 'plans', 'support', 'blogs', 'settings']);
const DASHBOARD_CLEAN_SECTIONS = new Set(['hosting', 'domains', 'apps', 'databases', 'file-manager', 'email', 'cron-jobs', 'backups', 'support', 'plans', 'profile', 'security']);

async function serveCleanSectionPage(request, env, url, host) {
  let target = '';
  const adminMatch = url.pathname.match(/^\/([a-z-]+)\/?$/);
  if (host === ADMIN_HOST && adminMatch && ADMIN_CLEAN_SECTIONS.has(adminMatch[1])) target = '/admin/';
  const dashMatch = url.pathname.match(/^\/dashboard\/([a-z-]+)\/?$/);
  const isMainSiteHost = host === STATIC_MAIN_ROOT || host === `www.${STATIC_MAIN_ROOT}` || host.endsWith('.workers.dev') || host === 'localhost';
  if (isMainSiteHost && dashMatch && DASHBOARD_CLEAN_SECTIONS.has(dashMatch[1])) target = '/dashboard/';
  if (!target || (request.method !== 'GET' && request.method !== 'HEAD')) return null;
  const page = await env.ASSETS.fetch(new Request(new URL(target, url.origin).toString(), request));
  const res = new Response(page.body, page);
  res.headers.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
  res.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
  if (target === '/admin/') res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return res;
}

// ---------------------------------------------------------------------------
// Dashboard tools for real hosting: MySQL databases (with phpMyAdmin) and the File Manager.
//   /api/php/databases[...]  MySQL databases of the user's PHP websites (Node API db_* operations)
//   /api/php/files[...]      Files of a PHP website (Node API "fs" operation, runs as the site's own user)
//   /api/static-files/read   Read one file of a static website (R2) for editing / download
// Every request needs the signed-in user's session; a website is only reachable by its owner.
// ---------------------------------------------------------------------------

let phpToolsSchemaReady = false;
const PHP_FREE_DATABASES_PER_SITE = 1; // matches the Hestia "free" package (DATABASES=1)
const PHP_FILE_MAX_BYTES = 10 * 1024 * 1024;

function fmBase64Encode(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function fmBase64Decode(str) {
  const bin = atob(String(str || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function phpToolPath(raw, { allowRoot = false } = {}) {
  const path = String(raw ?? '').replace(/^\/+|\/+$/g, '');
  if (!path && allowRoot) return { path: '' };
  if (!path || path.length > 1024 || /[\u0000\\]/.test(path) || path.split('/').some((s) => !s || s === '.' || s === '..')) {
    return { error: 'Invalid file path.' };
  }
  return { path };
}

function wpConfigDbPassword(text) {
  const m = String(text).match(/define\(\s*['"]DB_PASSWORD['"]\s*,\s*'((?:[^'\\]|\\.)*)'\s*\)/);
  return m ? m[1].replace(/\\(['\\])/g, '$1') : null;
}

async function handlePhpToolsApi(request, env, url) {
  if (!env.DB) return jsonResponse({ ok: false, error: 'Database unavailable.' }, 503);
  await ensureD1Schema(env.DB);
  const email = await requireStaticSiteUser(request, env);
  if (!email) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  const db = env.DB;
  await ensurePhpSchema(db);
  if (!phpToolsSchemaReady) await db
    .prepare(
      'CREATE TABLE IF NOT EXISTS php_db_passwords (site_id TEXT NOT NULL, database_name TEXT NOT NULL, pass_enc TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (site_id, database_name))',
    )
    .run();
  phpToolsSchemaReady = true;

  const loadOwn = async (id) => db.prepare("SELECT * FROM php_sites WHERE id = ? AND email = ? AND status != 'failed'").bind(String(id || ''), email).first();
  const loadNode = async (id) => db.prepare('SELECT * FROM nodes WHERE id = ?').bind(String(id || '')).first();
  const fail = (err, status = 502) => jsonResponse({ ok: false, error: String(err?.message || err).slice(0, 300) }, status);
  const fs = (node, row, action, args) => nodeApiCall(env, node, 'fs', { user: row.hestia_user, domain: row.host, action, args });
  const isWpDb = (row, name) => Number(row.wp_installed) === 1 && row.db_name && row.db_name === name;
  const savePassword = async (siteId, name, password) =>
    db
      .prepare(
        'INSERT INTO php_db_passwords (site_id, database_name, pass_enc, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(site_id, database_name) DO UPDATE SET pass_enc = excluded.pass_enc, updated_at = excluded.updated_at',
      )
      .bind(siteId, name, await encryptSecretValue(env, password), new Date().toISOString())
      .run();

  // ---------------- MySQL databases ----------------
  if (url.pathname === '/api/php/databases' && request.method === 'GET') {
    const rows = await db.prepare("SELECT * FROM php_sites WHERE email = ? AND status != 'failed' ORDER BY created_at ASC").bind(email).all();
    const sites = [];
    for (const row of rows.results || []) {
      const entry = {
        siteId: row.id,
        host: row.host,
        status: row.status,
        phpMyAdmin: `https://${row.host}/phpmyadmin/`,
        prefix: `${row.hestia_user}_`,
        maxDatabases: PHP_FREE_DATABASES_PER_SITE,
        databases: [],
        error: '',
      };
      if (row.status === 'active') {
        try {
          const node = await loadNode(row.node_id);
          const listed = await nodeApiCall(env, node, 'db_list', { user: row.hestia_user });
          entry.databases = (listed.databases || []).map((d) => ({
            name: d.name,
            user: d.dbUser || d.name,
            host: 'localhost',
            sizeMb: Number(d.sizeMb || 0),
            createdAt: d.date || '',
            wordpress: isWpDb(row, d.name),
          }));
        } catch (err) {
          entry.error = String(err?.message || err).slice(0, 200);
        }
      }
      sites.push(entry);
    }
    return jsonResponse({ ok: true, sites });
  }

  // ---------------- PHP website files ----------------
  if (url.pathname.startsWith('/api/php/files') && request.method === 'GET') {
    const limited = await enforceRateLimits(db, [{ bucket: `php:files:read:${email}`, limit: 2000, windowSeconds: 3600 }]);
    if (limited) return limited;
    const row = await loadOwn(url.searchParams.get('siteId'));
    if (!row) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
    if (row.status !== 'active') return jsonResponse({ ok: false, error: 'This website is not active.' }, 403);
    const node = await loadNode(row.node_id);
    if (url.pathname === '/api/php/files') {
      const p = phpToolPath(url.searchParams.get('path'), { allowRoot: true });
      if (p.error) return jsonResponse({ ok: false, error: p.error }, 400);
      try {
        const listed = await fs(node, row, 'list', { path: p.path });
        return jsonResponse({ ok: true, path: p.path, entries: listed.entries || [], truncated: Boolean(listed.truncated) });
      } catch (err) {
        return fail(err);
      }
    }
    if (url.pathname === '/api/php/files/read') {
      const p = phpToolPath(url.searchParams.get('path'));
      if (p.error) return jsonResponse({ ok: false, error: p.error }, 400);
      try {
        const file = await fs(node, row, 'read', { path: p.path });
        return jsonResponse({ ok: true, path: p.path, size: Number(file.size || 0), content: file.content || '' });
      } catch (err) {
        return fail(err);
      }
    }
    return jsonResponse({ ok: false, error: 'Not found' }, 404);
  }

  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Not found' }, 404);
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }
  const row = await loadOwn(body.siteId);
  if (!row) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
  if (row.status !== 'active') return jsonResponse({ ok: false, error: 'This website is not active.' }, 403);
  const node = await loadNode(row.node_id);
  if (!node) return jsonResponse({ ok: false, error: 'Hosting server not found.' }, 502);

  if (url.pathname.startsWith('/api/php/files/')) {
    const limited = await enforceRateLimits(db, [{ bucket: `php:files:write:${email}`, limit: 1000, windowSeconds: 3600 }]);
    if (limited) return limited;
    try {
      if (url.pathname === '/api/php/files/write') {
        const p = phpToolPath(body.path);
        if (p.error) return jsonResponse({ ok: false, error: p.error }, 400);
        const content = String(body.content || '');
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(content) || content.length > Math.ceil(PHP_FILE_MAX_BYTES / 3) * 4) {
          return jsonResponse({ ok: false, error: 'File is too large (max 10 MB). Use FTP for bigger files.' }, 413);
        }
        const saved = await fs(node, row, 'write', { path: p.path, content });
        return jsonResponse({ ok: true, path: p.path, size: Number(saved.size || 0) });
      }
      if (url.pathname === '/api/php/files/mkdir' || url.pathname === '/api/php/files/delete') {
        const p = phpToolPath(body.path);
        if (p.error) return jsonResponse({ ok: false, error: p.error }, 400);
        await fs(node, row, url.pathname.endsWith('mkdir') ? 'mkdir' : 'delete', { path: p.path });
        return jsonResponse({ ok: true });
      }
      if (url.pathname === '/api/php/files/rename') {
        const from = phpToolPath(body.from);
        const to = phpToolPath(body.to);
        if (from.error || to.error) return jsonResponse({ ok: false, error: 'Invalid file path.' }, 400);
        await fs(node, row, 'rename', { from: from.path, to: to.path });
        return jsonResponse({ ok: true });
      }
    } catch (err) {
      return fail(err);
    }
    return jsonResponse({ ok: false, error: 'Not found' }, 404);
  }

  const listDbs = async () => ((await nodeApiCall(env, node, 'db_list', { user: row.hestia_user })).databases || []).map((d) => d.name);
  const readWpConfig = async () => {
    const file = await fs(node, row, 'read', { path: 'wp-config.php' });
    return new TextDecoder().decode(fmBase64Decode(file.content || ''));
  };

  if (url.pathname === '/api/php/databases/create') {
    const limited = await enforceRateLimits(db, [{ bucket: `php:db:create:${email}`, limit: 10, windowSeconds: 3600 }]);
    if (limited) return limited;
    const name = String(body.name || '').trim().toLowerCase();
    if (!/^[a-z0-9]{1,16}$/.test(name)) {
      return jsonResponse({ ok: false, error: 'Database name: 1–16 lowercase letters or numbers.' }, 400);
    }
    try {
      if ((await listDbs()).length >= PHP_FREE_DATABASES_PER_SITE) {
        return jsonResponse(
          { ok: false, error: `The free plan includes ${PHP_FREE_DATABASES_PER_SITE} MySQL database per website. Delete the existing one to create a new one.` },
          400,
        );
      }
      const password = randomPhpPassword(20);
      const created = await nodeApiCall(env, node, 'db_create', { user: row.hestia_user, name, password });
      await savePassword(row.id, created.database, password);
      return jsonResponse({
        ok: true,
        database: { name: created.database, user: created.dbUser, password, host: 'localhost', port: 3306, phpMyAdmin: `https://${row.host}/phpmyadmin/` },
      });
    } catch (err) {
      return fail(err);
    }
  }

  const dbName = String(body.database || '');
  if (!dbName.startsWith(`${row.hestia_user}_`)) return jsonResponse({ ok: false, error: 'Database not found.' }, 404);
  try {
    if (!(await listDbs()).includes(dbName)) return jsonResponse({ ok: false, error: 'Database not found.' }, 404);
  } catch (err) {
    return fail(err);
  }

  if (url.pathname === '/api/php/databases/credentials') {
    const limited = await enforceRateLimits(db, [{ bucket: `php:db:cred:${email}`, limit: 60, windowSeconds: 3600 }]);
    if (limited) return limited;
    const stored = await db.prepare('SELECT pass_enc FROM php_db_passwords WHERE site_id = ? AND database_name = ?').bind(row.id, dbName).first();
    let password = stored ? await decryptSecretValue(env, stored.pass_enc) : null;
    if (!password && isWpDb(row, dbName)) {
      try {
        password = wpConfigDbPassword(await readWpConfig());
      } catch {
        password = null;
      }
    }
    return jsonResponse({
      ok: true,
      database: { name: dbName, user: dbName, password: password || null, host: 'localhost', port: 3306, phpMyAdmin: `https://${row.host}/phpmyadmin/` },
    });
  }

  if (url.pathname === '/api/php/databases/password') {
    const limited = await enforceRateLimits(db, [{ bucket: `php:db:pass:${email}`, limit: 10, windowSeconds: 3600 }]);
    if (limited) return limited;
    const password = randomPhpPassword(20);
    try {
      if (isWpDb(row, dbName)) {
        // WordPress keeps the database password in wp-config.php: update both together.
        const config = await readWpConfig();
        const oldPassword = wpConfigDbPassword(config);
        if (oldPassword === null) {
          return jsonResponse({ ok: false, error: 'Could not find the database password in wp-config.php. Nothing was changed.' }, 409);
        }
        const updated = config.replace(
          /(define\(\s*['"]DB_PASSWORD['"]\s*,\s*')((?:[^'\\]|\\.)*)('\s*\))/,
          (_m, a, _old, c) => `${a}${password}${c}`,
        );
        await nodeApiCall(env, node, 'set_db_password', { user: row.hestia_user, database: dbName, password });
        try {
          await fs(node, row, 'write', { path: 'wp-config.php', content: fmBase64Encode(encoder.encode(updated)) });
        } catch (err) {
          await nodeApiCall(env, node, 'set_db_password', { user: row.hestia_user, database: dbName, password: oldPassword }).catch(() => null);
          throw err;
        }
      } else {
        await nodeApiCall(env, node, 'set_db_password', { user: row.hestia_user, database: dbName, password });
      }
      await savePassword(row.id, dbName, password);
      return jsonResponse({ ok: true, password });
    } catch (err) {
      return fail(err);
    }
  }

  if (url.pathname === '/api/php/databases/delete') {
    const limited = await enforceRateLimits(db, [{ bucket: `php:db:delete:${email}`, limit: 10, windowSeconds: 3600 }]);
    if (limited) return limited;
    if (isWpDb(row, dbName) && body.confirmWordPress !== true) {
      return jsonResponse({ ok: false, needsConfirm: true, error: 'This database is used by WordPress. Deleting it will break your WordPress website.' }, 409);
    }
    try {
      await nodeApiCall(env, node, 'db_delete', { user: row.hestia_user, database: dbName });
    } catch (err) {
      return fail(err);
    }
    await db.prepare('DELETE FROM php_db_passwords WHERE site_id = ? AND database_name = ?').bind(row.id, dbName).run();
    if (row.db_name === dbName) await db.prepare("UPDATE php_sites SET db_name = '', updated_at = ? WHERE id = ?").bind(new Date().toISOString(), row.id).run();
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

/** GET /api/static-files/read?siteId=&path= : one file of the user's own static website (max 10 MB). */
async function handleStaticFileReadApi(request, env, url) {
  if (request.method !== 'GET') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  if (!env.DB || !env.SITES_BUCKET) return jsonResponse({ ok: false, error: 'Static hosting is not configured.' }, 503);
  await ensureD1Schema(env.DB);
  await ensureStaticSchema(env.DB);
  const email = await requireStaticSiteUser(request, env);
  if (!email) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  const site = await env.DB.prepare('SELECT id FROM static_sites WHERE id = ? AND email = ?').bind(String(url.searchParams.get('siteId') || ''), email).first();
  if (!site) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
  const normalized = normalizeStaticPath(url.searchParams.get('path'));
  if (normalized.error) return jsonResponse({ ok: false, error: normalized.error }, 400);
  const object = await env.SITES_BUCKET.get(`sites/${site.id}/${normalized.path}`);
  if (!object) return jsonResponse({ ok: false, error: 'File not found.' }, 404);
  if (Number(object.size || 0) > PHP_FILE_MAX_BYTES) {
    return jsonResponse({ ok: false, error: 'File is too large to open here (max 10 MB).' }, 413);
  }
  return new Response(object.body, {
    headers: {
      'content-type': 'application/octet-stream',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-disposition': 'attachment',
    },
  });
}

const worker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();
    // Static website hosting: user sites on STATIC_SITE_DOMAINS and their connected custom domains.
    const staticSiteResponse = await maybeServeStaticSite(request, env, url, host);
    if (staticSiteResponse) return staticSiteResponse;
    const isAdminPath =
      url.pathname === '/admin' ||
      url.pathname.startsWith('/admin/') ||
      url.pathname === '/admin.txt';

    // Block direct /admin access on ALL domains, including setup.freehostinghub.com
    if (isAdminPath) {
      const notFoundUrl = new URL('/404.html', url.origin);
      const notFoundRes = await env.ASSETS.fetch(new Request(notFoundUrl.toString(), request));
      return new Response(notFoundRes.body, {
        status: 404,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'x-robots-tag': 'noindex, nofollow',
        },
      });
    }

    if (url.pathname === '/api/site/store') {
      return handlePublicStoreApi(request, env);
    }

    if (url.pathname === '/api/contact') {
      return handleContactApi(request, env);
    }

    if (url.pathname === '/api/mofh/callback') {
      return handleMofhCallback(request, env, url);
    }

    if (url.pathname.startsWith('/api/auth/')) {
      return handleUserAuthApi(request, env, url);
    }

    if (url.pathname.startsWith('/api/client/')) {
      return handleClientWorkspaceApi(request, env, url);
    }

    if (url.pathname === '/api/sites' || url.pathname.startsWith('/api/sites/')) {
      return handleStaticSitesApi(request, env, url);
    }

    if (url.pathname === '/api/admin/static-sites' || url.pathname.startsWith('/api/admin/static-sites/')) {
      if (host !== ADMIN_HOST) {
        return jsonResponse({ ok: false, error: 'Not found' }, 404);
      }
      return handleAdminStaticSitesApi(request, env, url);
    }

    if (url.pathname === '/api/node/report') {
      return handleNodeReportApi(request, env);
    }

    if (url.pathname === '/api/admin/nodes' || url.pathname.startsWith('/api/admin/nodes/')) {
      if (host !== ADMIN_HOST) {
        return jsonResponse({ ok: false, error: 'Not found' }, 404);
      }
      return handleAdminNodesApi(request, env, url);
    }

    // Dashboard tools: MySQL databases and File Manager (PHP websites), static file read.
    if (url.pathname === '/api/php/databases' || url.pathname.startsWith('/api/php/databases/') || url.pathname === '/api/php/files' || url.pathname.startsWith('/api/php/files/')) {
      return handlePhpToolsApi(request, env, url);
    }
    if (url.pathname === '/api/static-files/read') {
      return handleStaticFileReadApi(request, env, url);
    }

    if (url.pathname === '/api/php' || url.pathname.startsWith('/api/php/')) {
      return handlePhpSitesApi(request, env, url);
    }

    if (url.pathname === '/api/admin/php' || url.pathname.startsWith('/api/admin/php/')) {
      if (host !== ADMIN_HOST) {
        return jsonResponse({ ok: false, error: 'Not found' }, 404);
      }
      return handleAdminPhpApi(request, env, url);
    }

    if (url.pathname.startsWith('/api/admin/')) {
      if (host !== ADMIN_HOST) {
        return jsonResponse({ ok: false, error: 'Not found' }, 404);
      }
      return handleAdminApi(request, env, url);
    }

    const cleanSectionPage = await serveCleanSectionPage(request, env, url, host);
    if (cleanSectionPage) return cleanSectionPage;

    if (host === ADMIN_HOST) {
      const isStaticAsset =
        url.pathname.startsWith('/_next/') ||
        url.pathname.startsWith('/tinymce/') ||
        /\.[a-zA-Z0-9]+$/.test(url.pathname);

      if (isStaticAsset) {
        return env.ASSETS.fetch(request);
      }

      if (url.pathname === '/' || url.pathname === '') {
        const adminUrl = new URL('/admin/', url.origin);
        const adminResponse = await env.ASSETS.fetch(new Request(adminUrl.toString(), request));
        const res = new Response(adminResponse.body, adminResponse);
        res.headers.set('X-Robots-Tag', 'noindex, nofollow');
        res.headers.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
        res.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
        return res;
      }

      const assetResponse = await env.ASSETS.fetch(request);
      const res = new Response(assetResponse.body, assetResponse);
      res.headers.set('X-Robots-Tag', 'noindex, nofollow');
      if ((res.headers.get('content-type') || '').includes('text/html')) {
        res.headers.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
        res.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
      }
      return res;
    }

    const assetResponse = await env.ASSETS.fetch(request);
    const contentType = assetResponse.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      const res = new Response(assetResponse.body, assetResponse);
      res.headers.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
      res.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
      return res;
    }
    return assetResponse;
  },
  // Cron trigger (wrangler.jsonc "triggers.crons"): server health alerts.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runNodeHealthChecks(env).catch(() => undefined));
  },
};

export default worker;
