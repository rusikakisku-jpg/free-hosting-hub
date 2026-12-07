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

    const fhhUsage = await adminUsersUsageMaps(env);
    const registeredSignups = (authUsersResult.results || []).map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      domain: '',
      plan: u.plan || 'Free Forever',
      status: u.status || 'active',
      diskUsedMb: Math.round(fhhUsage.disk.get(String(u.email || '').toLowerCase()) || 0),
      diskQuotaMb: 5120,
      bandwidthGb: Math.round(((fhhUsage.traffic.get(String(u.email || '').toLowerCase()) || 0) / 1e9) * 100) / 100,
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
    const welcome = encoder.encode(siteWelcomeHtml(host, 'static'));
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
  // Hosting usernames are read out in support chats: no look-alike characters (0/o, 1/l/i).
  // New accounts: fhb_ + 6 characters (older accounts keep their u + 9 characters name).
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `fhb_${Array.from(bytes, (b) => chars[b % chars.length]).join('')}`;
}

/** Last part of the hosting (= FTP) username, e.g. fhb_k3m9q2_x7: two characters, never "ftp" at the end. */
function randomFtpSuffix() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(2));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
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
    plan: row.plan || 'free',
    subscriptionId: row.subscription_id || '',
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
            "INSERT INTO php_sites (id, email, node_id, hestia_user, host, status, created_at, updated_at) SELECT ?, ?, ?, ?, ?, 'creating', ?, ? WHERE (SELECT COUNT(*) FROM php_sites WHERE email = ? AND status != 'failed' AND plan = 'free') < ?",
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
        ftpSuffix: randomFtpSuffix(),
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
    // Our welcome page replaces the server's plain default index.html (best effort: the site works without it).
    try {
      await nodeApiCall(env, node, 'fs', {
        user: hestiaUser,
        domain: host,
        action: 'write',
        args: { path: 'index.html', content: fmBase64Encode(encoder.encode(siteWelcomeHtml(host, 'php'))) },
      });
    } catch {
      // Keep the default page
    }
    const row = await db.prepare('SELECT * FROM php_sites WHERE id = ?').bind(id).first();
    await sendHostingWelcomeEmail(env, email, { host, username: row?.ftp_user || `${hestiaUser}_ftp`, ftpHost: phpFtpHost(node), planName: 'Free', storage: '5 GB' });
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
      await nodeApiCall(env, node, 'set_ftp_password', { user: row.hestia_user, domain: row.host, password: ftpPassword, ...(row.ftp_user ? { ftpUser: row.ftp_user } : {}) });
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
        username: r.ftp_user || (r.hestia_user ? `${r.hestia_user}_ftp` : ''),
        plan: r.plan || 'free',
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
const ADMIN_CLEAN_SECTIONS = new Set(['users', 'hosting-accounts', 'static-websites', 'servers', 'php-websites', 'payments', 'orders', 'domains', 'plans', 'support', 'blogs', 'settings']);
ADMIN_CLEAN_SECTIONS.add('login-history');
ADMIN_CLEAN_SECTIONS.add('malware-scanner');
ADMIN_CLEAN_SECTIONS.add('website-traffic');
ADMIN_CLEAN_SECTIONS.add('user-activity');
ADMIN_CLEAN_SECTIONS.add('backups');
ADMIN_CLEAN_SECTIONS.add('security-bots');
const DASHBOARD_CLEAN_SECTIONS = new Set(['hosting', 'domains', 'apps', 'databases', 'file-manager', 'email', 'cron-jobs', 'backups', 'support', 'plans', 'profile', 'security']);
DASHBOARD_CLEAN_SECTIONS.add('login-history');
DASHBOARD_CLEAN_SECTIONS.add('statistics');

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

// ---------------------------------------------------------------------------
// Blog: server-rendered pages for search engines and AdSense (main site only).
//   /blogs/                      all posts (search ?q=, pages ?page=)
//   /blogs/<slug>/               one post (old links /blogs/?post=<slug> redirect here)
//   /blogs/category/<category>/  posts of one category
//   /blogs/rss.xml               RSS feed
//   /sitemap.xml                 the site's sitemap plus every published post
//   /ads.txt                     from the AdSense publisher ID set in the admin console
// Posts are written in the admin console (Blogs CMS, saved in blog_posts). SEO fields (meta title, description,
// keywords, cover image) live in blog_seo, keyed by post id, so saving posts never erases them.
// While no post is published in the database, /blogs/ keeps showing the original page.
// ---------------------------------------------------------------------------

const BLOG_SSR_ENABLED = true;
const BLOG_SITE_NAME = 'Free Hosting Hub';
const BLOG_PER_PAGE = 12;
const BLOG_CACHE_MS = 30 * 1000;
// Public pages that get the AdSense code (never login, dashboard or admin pages).
const ADSENSE_PAGES = new Set(['/', '/free-hosting/', '/premium-hosting/', '/domain-checker/', '/about/', '/contact/', '/privacy/', '/terms/']);
let blogSchemaReady = false;
let blogCache = { at: 0, data: null };
let adsenseCache = { at: 0, data: null };

const BLOG_TW_COLORS = {
  'indigo-500': '#6366f1', 'indigo-600': '#4f46e5', 'indigo-700': '#4338ca', 'blue-500': '#3b82f6', 'blue-600': '#2563eb', 'blue-700': '#1d4ed8',
  'cyan-400': '#22d3ee', 'cyan-500': '#06b6d4', 'cyan-600': '#0891b2', 'sky-500': '#0ea5e9', 'sky-600': '#0284c7', 'teal-500': '#14b8a6',
  'teal-600': '#0d9488', 'emerald-500': '#10b981', 'emerald-600': '#059669', 'green-500': '#22c55e', 'green-600': '#16a34a', 'lime-500': '#84cc16',
  'yellow-500': '#eab308', 'amber-500': '#f59e0b', 'amber-600': '#d97706', 'orange-500': '#f97316', 'orange-600': '#ea580c', 'red-500': '#ef4444',
  'red-600': '#dc2626', 'rose-500': '#f43f5e', 'rose-600': '#e11d48', 'pink-500': '#ec4899', 'pink-600': '#db2777', 'fuchsia-500': '#d946ef',
  'fuchsia-600': '#c026d3', 'purple-500': '#a855f7', 'purple-600': '#9333ea', 'violet-500': '#8b5cf6', 'violet-600': '#7c3aed', 'slate-700': '#334155',
  'slate-800': '#1e293b', 'slate-900': '#0f172a',
};

async function ensureBlogSeoSchema(db) {
  if (blogSchemaReady) return;
  await db.batch([
    db.prepare(
      "CREATE TABLE IF NOT EXISTS blog_seo (post_id TEXT PRIMARY KEY, meta_title TEXT NOT NULL DEFAULT '', meta_description TEXT NOT NULL DEFAULT '', keywords TEXT NOT NULL DEFAULT '', cover_image TEXT NOT NULL DEFAULT '', cover_alt TEXT NOT NULL DEFAULT '', noindex INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)",
    ),
    db.prepare(
      'CREATE TABLE IF NOT EXISTS blog_meta (post_id TEXT PRIMARY KEY, content_hash TEXT NOT NULL, first_published_at TEXT NOT NULL, modified_at TEXT NOT NULL)',
    ),
    // Real read counts (kept separate from blog_posts, which the admin rewrites on every save). Shown to the admin only.
    db.prepare('CREATE TABLE IF NOT EXISTS blog_views (slug TEXT PRIMARY KEY, views INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)'),
  ]);
  blogSchemaReady = true;
}

function blogIsMainHost(host) {
  return host === STATIC_MAIN_ROOT || host === `www.${STATIC_MAIN_ROOT}` || host.endsWith('.workers.dev') || host === 'localhost';
}

function blogSlugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function blogPlainText(html) {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function blogTrim(text, max) {
  const t = String(text || '').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20))}…`;
}

function blogGradientCss(gradient) {
  const tokens = String(gradient || '').split(/\s+/);
  const pick = (prefix) => {
    const t = tokens.find((x) => x.startsWith(prefix));
    return t ? BLOG_TW_COLORS[t.slice(prefix.length)] : undefined;
  };
  const from = pick('from-') || '#4f46e5';
  const via = pick('via-') || '#2563eb';
  const to = pick('to-') || '#06b6d4';
  return `linear-gradient(135deg, ${from}, ${via}, ${to})`;
}

function blogDisplayDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function blogSafeUrl(url) {
  const u = String(url || '').trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(u) ? u : '';
}

async function blogHash(text) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return toHex(new Uint8Array(digest));
}

/** Published posts with SEO fields and real dates (cached for a few seconds per isolate). */
async function loadBlogData(env) {
  if (blogCache.data && Date.now() - blogCache.at < BLOG_CACHE_MS) return blogCache.data;
  const db = env.DB;
  await ensureD1Schema(db);
  await ensureBlogSeoSchema(db);
  const [rows, seoRows, metaRows] = await Promise.all([
    db.prepare("SELECT * FROM blog_posts WHERE status = 'published' ORDER BY sort_order ASC, updated_at DESC").all(),
    db.prepare('SELECT * FROM blog_seo').all(),
    db.prepare('SELECT * FROM blog_meta').all(),
  ]);
  const seoById = new Map((seoRows.results || []).map((r) => [r.post_id, r]));
  const metaById = new Map((metaRows.results || []).map((r) => [r.post_id, r]));
  const now = new Date().toISOString();
  const writes = [];
  const posts = [];
  const seenSlugs = new Set();
  for (const r of rows.results || []) {
    const slug = blogSlugify(r.slug) || blogSlugify(r.title);
    if (!slug || seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);
    const hash = await blogHash(`${r.title}\n${r.summary}\n${r.content_html}`);
    let meta = metaById.get(r.id);
    const parsed = Date.parse(String(r.published_at || ''));
    const firstPublished = Number.isNaN(parsed) ? now : new Date(parsed).toISOString();
    if (!meta) {
      meta = { post_id: r.id, content_hash: hash, first_published_at: firstPublished, modified_at: firstPublished };
      writes.push(db.prepare('INSERT OR IGNORE INTO blog_meta (post_id, content_hash, first_published_at, modified_at) VALUES (?, ?, ?, ?)').bind(r.id, hash, firstPublished, firstPublished));
    } else if (meta.content_hash !== hash) {
      meta = { ...meta, content_hash: hash, modified_at: now };
      writes.push(db.prepare('UPDATE blog_meta SET content_hash = ?, modified_at = ? WHERE post_id = ?').bind(hash, now, r.id));
    }
    const seo = seoById.get(r.id) || {};
    let steps = [];
    try {
      steps = r.steps_json ? JSON.parse(r.steps_json) : [];
    } catch {
      steps = [];
    }
    const text = blogPlainText(r.content_html);
    const words = text ? text.split(' ').length : 0;
    posts.push({
      id: r.id,
      slug,
      title: String(r.title || 'Untitled'),
      category: String(r.category || 'Guides'),
      categorySlug: blogSlugify(r.category || 'Guides') || 'guides',
      author: String(r.author || BLOG_SITE_NAME),
      summary: String(r.summary || ''),
      contentHtml: String(r.content_html || ''),
      steps: Array.isArray(steps) ? steps.map(String) : [],
      gradient: blogGradientCss(r.gradient),
      words,
      readTime: `${Math.max(1, Math.round(words / 200))} min read`,
      publishedIso: meta.first_published_at,
      modifiedIso: meta.modified_at,
      metaTitle: String(seo.meta_title || ''),
      metaDescription: String(seo.meta_description || ''),
      keywords: String(seo.keywords || ''),
      coverImage: blogSafeUrl(seo.cover_image),
      coverAlt: String(seo.cover_alt || ''),
      noindex: Number(seo.noindex || 0) === 1,
    });
  }
  if (writes.length) {
    try {
      await db.batch(writes);
    } catch {
      // Dates are refreshed on the next load
    }
  }
  posts.sort((a, b) => String(b.publishedIso).localeCompare(String(a.publishedIso)));
  const data = { posts, bySlug: new Map(posts.map((p) => [p.slug, p])) };
  blogCache = { at: Date.now(), data };
  return data;
}

async function loadAdsenseSettings(env) {
  if (adsenseCache.data && Date.now() - adsenseCache.at < BLOG_CACHE_MS) return adsenseCache.data;
  let data = { publisherId: '', enabled: false };
  try {
    await ensureD1Schema(env.DB);
    const saved = (await getKvJson(env.DB, 'adsense_settings')) || {};
    const id = String(saved.publisherId || '').trim();
    data = { publisherId: /^pub-\d{10,20}$/.test(id) ? id : '', enabled: Boolean(saved.enabled) };
  } catch {
    // No settings yet
  }
  adsenseCache = { at: Date.now(), data };
  return data;
}

function adsenseScriptTag(adsense) {
  if (!adsense || !adsense.enabled || !adsense.publisherId) return '';
  return `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-${adsense.publisherId}" crossorigin="anonymous"></script>`;
}

/** Adds ids to h2/h3 headings (for the table of contents) and returns the list of headings. */
function blogPrepareContent(html) {
  const toc = [];
  const used = new Set();
  const out = String(html || '').replace(/<(h2|h3)(\s[^>]*)?>([\s\S]*?)<\/\1>/gi, (match, tag, attrs = '', inner) => {
    const text = blogPlainText(inner);
    if (!text) return match;
    let id = blogSlugify(text) || `section-${toc.length + 1}`;
    while (used.has(id)) id = `${id}-${toc.length + 1}`;
    used.add(id);
    toc.push({ id, text, level: tag.toLowerCase() === 'h2' ? 2 : 3 });
    const cleanAttrs = String(attrs).replace(/\sid\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return `<${tag}${cleanAttrs} id="${id}">${inner}</${tag}>`;
  });
  return { html: out, toc };
}

function blogJsonLd(obj) {
  return `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
}

const BLOG_CSS = `
:root{--bg:#f8fafc;--card:#fff;--text:#0f172a;--muted:#64748b;--line:#e2e8f0;--brand:#4f46e5;--brand2:#2563eb;--accent:#10b981;--soft:#eef2ff;--code:#0f172a}
html.dark{--bg:#020617;--card:#0f172a;--text:#e2e8f0;--muted:#94a3b8;--line:#1e293b;--brand:#818cf8;--brand2:#60a5fa;--soft:#1e1b4b;--code:#020617}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--text);font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.6;-webkit-font-smoothing:antialiased}
a{color:var(--brand);text-decoration:none}a:hover{text-decoration:underline}
img{max-width:100%;height:auto}
.wrap{max-width:1180px;margin:0 auto;padding:0 20px}
.skip{position:absolute;left:-999px}.skip:focus{left:12px;top:12px;background:#fff;padding:8px;z-index:9}
header.site{position:sticky;top:0;z-index:20;background:color-mix(in srgb,var(--card) 88%,transparent);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
header.site .wrap{display:flex;align-items:center;gap:16px;height:64px}
.logo{display:flex;align-items:center;gap:10px;color:var(--text);font-weight:800;font-size:18px;letter-spacing:-.02em}.logo:hover{text-decoration:none}
.logo small{display:block;font-size:10px;font-weight:700;letter-spacing:.12em;color:var(--accent);text-transform:uppercase}
nav.main{display:flex;gap:4px;margin-left:auto;align-items:center}
nav.main a{color:var(--muted);font-weight:600;font-size:14px;padding:8px 12px;border-radius:10px}nav.main a:hover,nav.main a.on{color:var(--text);background:var(--soft);text-decoration:none}
.btn{display:inline-flex;align-items:center;gap:8px;white-space:nowrap;background:linear-gradient(135deg,var(--brand),var(--brand2));color:#fff!important;font-weight:700;font-size:14px;padding:10px 16px;border-radius:12px;border:0;cursor:pointer}.btn:hover{text-decoration:none;filter:brightness(1.08)}
.ghost{background:transparent;border:1px solid var(--line);color:var(--text)!important}
.theme{background:transparent;border:1px solid var(--line);color:var(--text);border-radius:10px;width:38px;height:38px;cursor:pointer;font-size:16px}
@media(max-width:860px){nav.main a:not(.keep){display:none}}
.logo span{white-space:nowrap}
@media(max-width:520px){header.site .wrap{gap:8px}.logo{font-size:16px}.logo small{display:none}.logo svg{width:30px;height:30px}nav.main{gap:6px}nav.main a.on{display:none}.btn.keep{padding:8px 12px;font-size:13px}}
.hero{background:radial-gradient(1200px 400px at 10% -10%,rgba(79,70,229,.18),transparent),radial-gradient(900px 300px at 90% 0,rgba(6,182,212,.16),transparent);border-bottom:1px solid var(--line)}
.hero .wrap{padding:56px 20px 36px}
.eyebrow{display:inline-flex;gap:8px;align-items:center;font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--accent)}
h1.title{font-size:clamp(30px,4.6vw,50px);line-height:1.1;letter-spacing:-.03em;margin:12px 0 12px;font-weight:850}
.lead{font-size:18px;color:var(--muted);max-width:720px;margin:0}
.search{display:flex;gap:8px;margin-top:24px;max-width:560px}
.search input{flex:1;min-width:0;border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:12px;padding:12px 14px;font-size:15px;outline:none}.search input:focus{border-color:var(--brand)}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:18px}
.chip{border:1px solid var(--line);background:var(--card);color:var(--muted);font-size:13px;font-weight:700;padding:7px 12px;border-radius:999px}.chip:hover,.chip.on{color:#fff;background:var(--brand);border-color:var(--brand);text-decoration:none}
main{padding:36px 0 64px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:22px}@media(max-width:980px){.grid{grid-template-columns:repeat(2,1fr)}}@media(max-width:640px){.grid{grid-template-columns:1fr}}
.card{background:var(--card);border:1px solid var(--line);border-radius:20px;overflow:hidden;display:flex;flex-direction:column;transition:transform .18s,box-shadow .18s}
.card:hover{transform:translateY(-3px);box-shadow:0 18px 40px -22px rgba(15,23,42,.35)}
.cover{aspect-ratio:16/9;display:flex;align-items:flex-end;padding:16px;color:#fff;position:relative;background-size:cover;background-position:center}
.cover .cat{background:rgba(15,23,42,.55);backdrop-filter:blur(6px);font-size:12px;font-weight:800;padding:5px 10px;border-radius:999px;position:relative}
.cover .thumb{position:absolute;inset:0;display:flex;align-items:flex-end;padding:20px 22px;font-size:clamp(22px,2.4vw,30px);font-weight:850;line-height:1.1;letter-spacing:-.02em;text-shadow:0 2px 12px rgba(0,0,0,.18)}
.cover .thumb small{display:block;margin-top:6px;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;opacity:.85}
.cover .thumb:before{content:'';position:absolute;right:-40px;top:-40px;width:180px;height:180px;border-radius:50%;background:rgba(255,255,255,.12)}
.featured .cover .thumb{font-size:clamp(28px,3.4vw,42px);padding:30px 32px}
.cover:hover{text-decoration:none}
.card .body{padding:18px 18px 20px;display:flex;flex-direction:column;gap:8px;flex:1}
.card h2,.card h3{font-size:19px;line-height:1.3;margin:0;letter-spacing:-.01em}.card h2 a,.card h3 a{color:var(--text)}
.card p{margin:0;color:var(--muted);font-size:15px}
.meta{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:13px;color:var(--muted);margin-top:auto}
.featured{display:grid;grid-template-columns:1.1fr 1fr;margin-bottom:28px}.featured .cover{aspect-ratio:auto;min-height:280px}
.featured h2{font-size:clamp(22px,3vw,30px)}@media(max-width:820px){.featured{grid-template-columns:1fr}.featured .cover{min-height:200px}}
.section-title{font-size:22px;margin:0 0 16px;letter-spacing:-.02em}
.pager{display:flex;justify-content:center;gap:10px;margin-top:34px}
.empty{background:var(--card);border:1px dashed var(--line);border-radius:20px;padding:40px;text-align:center;color:var(--muted)}
.crumbs{font-size:14px;color:var(--muted);display:flex;flex-wrap:wrap;gap:6px}.crumbs a{color:var(--muted)}
.post-head{max-width:820px}
.post-cover{border-radius:24px;overflow:hidden;margin:26px 0 0;aspect-ratio:21/9;background-size:cover;background-position:center}
.layout{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:40px;align-items:start}@media(max-width:1000px){.layout{grid-template-columns:1fr}}
.aside{position:sticky;top:84px;display:flex;flex-direction:column;gap:18px}@media(max-width:1000px){.aside{position:static}}
.box{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:18px}
.box h2,.box h3{font-size:15px;margin:0 0 10px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.toc ol{list-style:none;margin:0;padding:0;font-size:14px}.toc li{margin:6px 0}.toc li.l3{padding-left:14px}.toc a{color:var(--text)}
.prose{background:var(--card);border:1px solid var(--line);border-radius:24px;padding:clamp(20px,4vw,44px);font-size:18px;line-height:1.8}
.prose>:first-child{margin-top:0}
.prose h2{font-size:28px;line-height:1.25;margin:2em 0 .6em;letter-spacing:-.02em;scroll-margin-top:90px}
.prose h3{font-size:22px;margin:1.6em 0 .5em;scroll-margin-top:90px}
.prose p{margin:0 0 1.15em}.prose ul,.prose ol{padding-left:1.4em;margin:0 0 1.2em}.prose li{margin:.35em 0}
.prose blockquote{margin:1.4em 0;padding:14px 20px;border-left:4px solid var(--brand);background:var(--soft);border-radius:0 14px 14px 0}
.prose code{background:var(--soft);padding:2px 6px;border-radius:6px;font-size:.9em}
.prose pre{background:var(--code);color:#e2e8f0;padding:18px;border-radius:14px;overflow:auto;font-size:14px;line-height:1.6}.prose pre code{background:none;padding:0;color:inherit}
.prose table{width:100%;border-collapse:collapse;margin:1.2em 0;font-size:16px;display:block;overflow:auto}.prose th,.prose td{border:1px solid var(--line);padding:10px 12px;text-align:left}.prose th{background:var(--soft)}
.prose img{border-radius:14px}.prose iframe{width:100%;aspect-ratio:16/9;border:0;border-radius:14px}
.steps{margin-top:28px}.steps ol{counter-reset:s;list-style:none;padding:0}.steps li{counter-increment:s;position:relative;padding:12px 14px 12px 54px;border:1px solid var(--line);border-radius:14px;margin:10px 0;background:var(--bg)}
.steps li:before{content:counter(s);position:absolute;left:14px;top:11px;width:28px;height:28px;border-radius:50%;background:var(--brand);color:#fff;font-weight:800;display:flex;align-items:center;justify-content:center;font-size:14px}
.share{display:flex;flex-wrap:wrap;gap:8px}.share a,.share button{font-size:13px;font-weight:700;padding:8px 12px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--text);cursor:pointer}
.cta{margin-top:30px;border-radius:24px;padding:28px;color:#fff;background:linear-gradient(135deg,#4f46e5,#2563eb 55%,#06b6d4)}
.cta h2{margin:0 0 8px;font-size:24px}.cta p{margin:0 0 16px;opacity:.92}.cta .btn{background:#fff;color:#1e1b4b!important}
.author{display:flex;gap:14px;align-items:center}.avatar{width:46px;height:46px;border-radius:50%;background:linear-gradient(135deg,#4f46e5,#06b6d4);color:#fff;font-weight:800;display:flex;align-items:center;justify-content:center;flex-shrink:0}
.navpn{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:26px}@media(max-width:640px){.navpn{grid-template-columns:1fr}}
.navpn a{display:block;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;color:var(--text)}.navpn small{display:block;color:var(--muted);font-weight:700}
footer.site{border-top:1px solid var(--line);background:var(--card);padding:36px 0;color:var(--muted);font-size:14px}
footer.site .cols{display:flex;flex-wrap:wrap;gap:16px 28px;justify-content:space-between;align-items:center}footer.site nav{display:flex;flex-wrap:wrap;gap:10px 18px}footer.site a{color:var(--muted)}
`;

const BLOG_LOGO_SVG =
  '<svg width="36" height="36" viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#4F46E5"/><stop offset="55%" stop-color="#2563EB"/><stop offset="100%" stop-color="#06B6D4"/></linearGradient></defs><rect width="64" height="64" rx="16" fill="url(#lg)"/><path d="M20 22C20 18.7 22.7 16 26 16H44C45.7 16 47 17.3 47 19C47 20.7 45.7 22 44 22H26V29H40C41.7 29 43 30.3 43 32C43 33.7 41.7 35 40 35H26V45C26 46.7 24.7 48 23 48C21.3 48 20 46.7 20 45V22Z" fill="#fff"/><circle cx="44" cy="43" r="5" fill="#10B981" stroke="#fff" stroke-width="2.5"/></svg>';

function blogPage({ origin, title, description, keywords = '', canonical, robots = 'index, follow, max-image-preview:large', ogType = 'website', image = '', jsonLd = [], body, adsense, extraHead = '' }) {
  const fullTitle = escapeHtml(title);
  const desc = escapeHtml(description);
  const ogImage = image ? `<meta property="og:image" content="${escapeHtml(image)}"><meta name="twitter:image" content="${escapeHtml(image)}">` : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${fullTitle}</title>
<meta name="description" content="${desc}">
${keywords ? `<meta name="keywords" content="${escapeHtml(keywords)}">` : ''}
<meta name="robots" content="${escapeHtml(robots)}">
<link rel="canonical" href="${escapeHtml(canonical)}">
<link rel="alternate" type="application/rss+xml" title="${BLOG_SITE_NAME} Blog" href="${origin}/blogs/rss.xml">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<meta property="og:site_name" content="${BLOG_SITE_NAME}">
<meta property="og:type" content="${ogType}">
<meta property="og:title" content="${fullTitle}">
<meta property="og:description" content="${desc}">
<meta property="og:url" content="${escapeHtml(canonical)}">
<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${fullTitle}">
<meta name="twitter:description" content="${desc}">
${ogImage}
${extraHead}
<script>try{var t=localStorage.getItem('fhh-theme');if(t==='dark'||(!t&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}</script>
<style>${BLOG_CSS}</style>
${jsonLd.map(blogJsonLd).join('\n')}
${adsenseScriptTag(adsense)}
</head>
<body>
<a class="skip" href="#content">Skip to content</a>
<header class="site"><div class="wrap">
<a class="logo" href="/" aria-label="${BLOG_SITE_NAME} home">${BLOG_LOGO_SVG}<span>${BLOG_SITE_NAME}<small>Free Web Hosting</small></span></a>
<nav class="main" aria-label="Main">
<a href="/">Home</a><a href="/free-hosting/">Free Hosting</a><a href="/premium-hosting/">Premium</a><a class="on keep" href="/blogs/">Blog</a><a href="/about/">About</a><a href="/contact/">Contact</a>
<button class="theme" type="button" aria-label="Switch light or dark mode" onclick="var d=document.documentElement.classList.toggle('dark');try{localStorage.setItem('fhh-theme',d?'dark':'light')}catch(e){}">◐</button>
<a class="btn keep" href="/login/">Get Started</a>
</nav>
</div></header>
${body}
<footer class="site"><div class="wrap cols">
<div>© ${new Date().getUTCFullYear()} ${BLOG_SITE_NAME}. Free hosting for everyone.</div>
<nav aria-label="Footer"><a href="/about/">About Us</a><a href="/contact/">Contact</a><a href="/privacy/">Privacy Policy</a><a href="/terms/">Terms of Service</a><a href="/abuse/">Report Abuse</a><a href="/blogs/rss.xml">RSS</a></nav>
</div></footer>
</body>
</html>`;
}

function blogHtmlResponse(html, status = 200, { noStore = false } = {}) {
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': noStore ? 'no-store' : 'public, max-age=60',
      'x-content-type-options': 'nosniff',
    },
  });
}

/** Removes anything unsafe from the post content (admin-written HTML) while the page is sent. */
function blogSanitizeResponse(response) {
  const scope = '[data-fhh-user-content]';
  const dropAttr = (el) => {
    for (const [name, value] of [...el.attributes]) {
      const n = name.toLowerCase();
      const v = String(value || '').trim().toLowerCase();
      if (n.startsWith('on') || n === 'srcdoc' || n === 'formaction') el.removeAttribute(name);
      else if ((n === 'href' || n === 'src' || n === 'xlink:href' || n === 'action') && (v.startsWith('javascript:') || v.startsWith('vbscript:') || (v.startsWith('data:') && !v.startsWith('data:image/')))) {
        el.removeAttribute(name);
      }
    }
  };
  return new HTMLRewriter()
    .on(`${scope} script, ${scope} style, ${scope} object, ${scope} embed, ${scope} form, ${scope} input, ${scope} button, ${scope} textarea, ${scope} select, ${scope} link, ${scope} meta, ${scope} base, ${scope} frame, ${scope} frameset, ${scope} svg`, {
      element(el) {
        el.remove();
      },
    })
    .on(`${scope} iframe`, {
      element(el) {
        const src = String(el.getAttribute('src') || '');
        if (!/^https:\/\/(www\.)?(youtube\.com|youtube-nocookie\.com)\/embed\/[\w-]+/i.test(src)) {
          el.remove();
          return;
        }
        el.setAttribute('loading', 'lazy');
        el.setAttribute('allowfullscreen', '');
        el.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      },
    })
    .on(`${scope} *`, { element: dropAttr })
    .on(`${scope} a`, {
      element(el) {
        const href = String(el.getAttribute('href') || '');
        if (/^https?:\/\//i.test(href) && !href.includes(STATIC_MAIN_ROOT)) el.setAttribute('rel', 'noopener noreferrer nofollow');
      },
    })
    .on(`${scope} img`, {
      element(el) {
        if (!el.getAttribute('loading')) el.setAttribute('loading', 'lazy');
        if (!el.getAttribute('alt')) el.setAttribute('alt', '');
      },
    })
    .transform(response);
}

function blogCard(p, { headingTag = 'h3', featured = false } = {}) {
  const cover = p.coverImage
    ? `background-image:linear-gradient(180deg,transparent 40%,rgba(2,6,23,.55)),url('${escapeHtml(p.coverImage)}')`
    : `background:${p.gradient}`;
  return `<article class="card${featured ? ' featured' : ''}">
<a class="cover" href="/blogs/${p.slug}/" style="${cover}" aria-label="${escapeHtml(p.title)}" tabindex="-1">${p.coverImage ? `<span class="cat">${escapeHtml(p.category)}</span>` : `<span class="thumb" aria-hidden="true"><span>${escapeHtml(p.category)}<small>${BLOG_SITE_NAME} Guide</small></span></span>`}</a>
<div class="body">
<${headingTag}><a href="/blogs/${p.slug}/">${escapeHtml(p.title)}</a></${headingTag}>
<p>${escapeHtml(blogTrim(p.metaDescription || p.summary || blogPlainText(p.contentHtml), featured ? 220 : 140))}</p>
<div class="meta"><span>${escapeHtml(p.author)}</span><span>${escapeHtml(blogDisplayDate(p.publishedIso))}</span></div>
</div></article>`;
}

function renderBlogIndex({ origin, posts, allPosts, page, query, category, adsense }) {
  const categories = [...new Map(allPosts.map((p) => [p.categorySlug, p.category])).entries()];
  const totalPages = Math.max(1, Math.ceil(posts.length / BLOG_PER_PAGE));
  const current = Math.min(Math.max(1, page), totalPages);
  const slice = posts.slice((current - 1) * BLOG_PER_PAGE, current * BLOG_PER_PAGE);
  const showFeatured = current === 1 && !query && slice.length > 0;
  const featured = showFeatured ? slice[0] : null;
  const rest = showFeatured ? slice.slice(1) : slice;
  const base = category ? `/blogs/category/${category.slug}/` : '/blogs/';
  const canonical = `${origin}${base}${current > 1 ? `?page=${current}` : ''}`;
  const title = query
    ? `Search results for "${query}" | ${BLOG_SITE_NAME} Blog`
    : category
      ? `${category.name} Articles & Guides | ${BLOG_SITE_NAME} Blog`
      : `Web Hosting Guides, Tutorials & Tips | ${BLOG_SITE_NAME} Blog`;
  const description = category
    ? `Read ${category.name} guides and tutorials from ${BLOG_SITE_NAME}: practical, step-by-step help for building and hosting your website.`
    : `Free web hosting guides, WordPress tutorials, domain and SSL help, and website tips from ${BLOG_SITE_NAME}. Learn to build and host your website for free.`;
  const pageLink = (n) => `${base}?page=${n}${query ? `&q=${encodeURIComponent(query)}` : ''}`;
  const body = `<section class="hero"><div class="wrap">
<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span>${category ? `<a href="/blogs/">Blog</a><span>›</span><span>${escapeHtml(category.name)}</span>` : '<span>Blog</span>'}</nav>
<span class="eyebrow">● ${BLOG_SITE_NAME} Blog</span>
<h1 class="title">${escapeHtml(query ? `Search: ${query}` : category ? category.name : 'Guides to build & host your website')}</h1>
<p class="lead">${escapeHtml(category ? `All ${category.name} articles, newest first.` : 'Step-by-step tutorials on free hosting, WordPress, domains, SSL, speed and security. Written for beginners, useful for pros.')}</p>
<form class="search" action="/blogs/" method="get" role="search"><input type="search" name="q" value="${escapeHtml(query)}" placeholder="Search articles…" aria-label="Search articles"><button class="btn" type="submit">Search</button></form>
<div class="chips"><a class="chip${!category && !query ? ' on' : ''}" href="/blogs/">All</a>${categories
    .map(([slug, name]) => `<a class="chip${category && category.slug === slug ? ' on' : ''}" href="/blogs/category/${slug}/">${escapeHtml(name)}</a>`)
    .join('')}</div>
</div></section>
<main id="content"><div class="wrap">
${posts.length === 0 ? `<div class="empty"><h2>No articles found</h2><p>Try another search or <a href="/blogs/">see all articles</a>.</p></div>` : ''}
${featured ? blogCard(featured, { headingTag: 'h2', featured: true }) : ''}
${rest.length ? `${featured ? '<h2 class="section-title">Latest articles</h2>' : ''}<div class="grid">${rest.map((p) => blogCard(p)).join('')}</div>` : ''}
${totalPages > 1 ? `<nav class="pager" aria-label="Pages">${current > 1 ? `<a class="btn ghost" rel="prev" href="${pageLink(current - 1)}">← Newer</a>` : ''}<span class="chip">Page ${current} of ${totalPages}</span>${current < totalPages ? `<a class="btn ghost" rel="next" href="${pageLink(current + 1)}">Older →</a>` : ''}</nav>` : ''}
</div></main>`;
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Blog',
      name: `${BLOG_SITE_NAME} Blog`,
      url: `${origin}/blogs/`,
      description,
      publisher: { '@type': 'Organization', name: BLOG_SITE_NAME, url: `${origin}/`, logo: { '@type': 'ImageObject', url: `${origin}/favicon.svg` } },
      blogPost: slice.map((p) => ({ '@type': 'BlogPosting', headline: p.title, url: `${origin}/blogs/${p.slug}/`, datePublished: p.publishedIso, dateModified: p.modifiedIso })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
        { '@type': 'ListItem', position: 2, name: 'Blog', item: `${origin}/blogs/` },
        ...(category ? [{ '@type': 'ListItem', position: 3, name: category.name, item: `${origin}/blogs/category/${category.slug}/` }] : []),
      ],
    },
  ];
  return blogPage({
    origin,
    title,
    description,
    keywords: category ? `${category.name}, web hosting, free hosting, ${BLOG_SITE_NAME}` : 'free web hosting, wordpress hosting, free website, domain, ssl, hosting tutorials',
    canonical,
    robots: query ? 'noindex, follow' : 'index, follow, max-image-preview:large',
    jsonLd,
    body,
    adsense,
  });
}

function renderBlogPost({ origin, post, allPosts, adsense }) {
  const { html: contentHtml, toc } = blogPrepareContent(post.contentHtml);
  const url = `${origin}/blogs/${post.slug}/`;
  const title = post.metaTitle || `${post.title} | ${BLOG_SITE_NAME}`;
  const description = blogTrim(post.metaDescription || post.summary || blogPlainText(post.contentHtml), 160);
  const plainContent = blogPlainText(post.contentHtml);
  const showSteps = post.steps.length > 0 && !plainContent.includes(blogPlainText(post.steps[0]).slice(0, 40));
  const idx = allPosts.findIndex((p) => p.slug === post.slug);
  const newer = idx > 0 ? allPosts[idx - 1] : null;
  const older = idx >= 0 && idx < allPosts.length - 1 ? allPosts[idx + 1] : null;
  const related = [
    ...allPosts.filter((p) => p.slug !== post.slug && p.categorySlug === post.categorySlug),
    ...allPosts.filter((p) => p.slug !== post.slug && p.categorySlug !== post.categorySlug),
  ].slice(0, 3);
  const shareText = encodeURIComponent(post.title);
  const shareUrl = encodeURIComponent(url);
  const initials = post.author.split(/\s+/).map((w) => w[0] || '').join('').slice(0, 2).toUpperCase() || 'FH';
  const coverStyle = post.coverImage ? `background-image:url('${escapeHtml(post.coverImage)}')` : `background:${post.gradient}`;
  const body = `<section class="hero"><div class="wrap"><div class="post-head">
<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/blogs/">Blog</a><span>›</span><a href="/blogs/category/${post.categorySlug}/">${escapeHtml(post.category)}</a></nav>
<span class="eyebrow" style="margin-top:14px">● ${escapeHtml(post.category)}</span>
<h1 class="title">${escapeHtml(post.title)}</h1>
${post.summary ? `<p class="lead">${escapeHtml(post.summary)}</p>` : ''}
<div class="meta" style="margin-top:18px"><span>By <strong>${escapeHtml(post.author)}</strong></span><span>Published <time datetime="${escapeHtml(post.publishedIso)}">${escapeHtml(blogDisplayDate(post.publishedIso))}</time></span>${
    post.modifiedIso && blogDisplayDate(post.modifiedIso) !== blogDisplayDate(post.publishedIso)
      ? `<span>Updated <time datetime="${escapeHtml(post.modifiedIso)}">${escapeHtml(blogDisplayDate(post.modifiedIso))}</time></span>`
      : ''
  }</div>
</div>
${post.coverImage ? `<div class="post-cover" style="${coverStyle}" role="img" aria-label="${escapeHtml(post.coverAlt || post.title)}"></div>` : ''}
</div></section>
<main id="content"><div class="wrap layout">
<article>
<div class="prose" data-fhh-user-content>${contentHtml}${
    showSteps ? `<div class="steps"><h2 id="steps">Step-by-step</h2><ol>${post.steps.map((s) => `<li>${escapeHtml(blogPlainText(s))}</li>`).join('')}</ol></div>` : ''
  }</div>
<section class="cta" aria-label="Start hosting"><h2>Host your website free on ${BLOG_SITE_NAME}</h2><p>Free subdomain, free SSL, 1-click WordPress and a fast global network. No credit card needed.</p><a class="btn" href="/login/">Create your free website →</a></section>
<div class="box" style="margin-top:26px"><div class="author"><span class="avatar" aria-hidden="true">${escapeHtml(initials)}</span><div><strong>${escapeHtml(post.author)}</strong><div style="color:var(--muted);font-size:14px">Writes guides for ${BLOG_SITE_NAME} on hosting, WordPress and building websites.</div></div></div></div>
${newer || older ? `<nav class="navpn" aria-label="More articles">${older ? `<a href="/blogs/${older.slug}/" rel="prev"><small>← Previous</small>${escapeHtml(older.title)}</a>` : '<span></span>'}${newer ? `<a href="/blogs/${newer.slug}/" rel="next" style="text-align:right"><small>Next →</small>${escapeHtml(newer.title)}</a>` : ''}</nav>` : ''}
</article>
<aside class="aside">
${toc.length >= 2 ? `<nav class="box toc" aria-label="Table of contents"><h2>On this page</h2><ol>${toc.map((t) => `<li class="l${t.level}"><a href="#${t.id}">${escapeHtml(t.text)}</a></li>`).join('')}</ol></nav>` : ''}
<div class="box"><h2>Share</h2><div class="share">
<a href="https://wa.me/?text=${shareText}%20${shareUrl}" target="_blank" rel="noopener nofollow">WhatsApp</a>
<a href="https://twitter.com/intent/tweet?text=${shareText}&url=${shareUrl}" target="_blank" rel="noopener nofollow">X</a>
<a href="https://www.facebook.com/sharer/sharer.php?u=${shareUrl}" target="_blank" rel="noopener nofollow">Facebook</a>
<a href="https://www.linkedin.com/sharing/share-offsite/?url=${shareUrl}" target="_blank" rel="noopener nofollow">LinkedIn</a>
<button type="button" onclick="navigator.clipboard&&navigator.clipboard.writeText(location.href);this.textContent='Copied!'">Copy link</button>
</div></div>
${related.length ? `<div class="box"><h2>Related articles</h2>${related.map((p) => `<p style="margin:0 0 12px"><a href="/blogs/${p.slug}/" style="color:var(--text);font-weight:700">${escapeHtml(p.title)}</a><br><span style="font-size:13px;color:var(--muted)">${escapeHtml(p.category)}</span></p>`).join('')}</div>` : ''}
</aside>
</div></main>`;
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      mainEntityOfPage: { '@type': 'WebPage', '@id': url },
      headline: blogTrim(post.title, 110),
      description,
      ...(post.coverImage ? { image: [post.coverImage] } : {}),
      datePublished: post.publishedIso,
      dateModified: post.modifiedIso || post.publishedIso,
      author: { '@type': 'Person', name: post.author },
      publisher: { '@type': 'Organization', name: BLOG_SITE_NAME, url: `${origin}/`, logo: { '@type': 'ImageObject', url: `${origin}/favicon.svg` } },
      articleSection: post.category,
      ...(post.keywords ? { keywords: post.keywords } : {}),
      wordCount: post.words,
      url,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
        { '@type': 'ListItem', position: 2, name: 'Blog', item: `${origin}/blogs/` },
        { '@type': 'ListItem', position: 3, name: post.category, item: `${origin}/blogs/category/${post.categorySlug}/` },
        { '@type': 'ListItem', position: 4, name: post.title, item: url },
      ],
    },
  ];
  const extraHead = `<meta property="article:published_time" content="${escapeHtml(post.publishedIso)}"><meta property="article:modified_time" content="${escapeHtml(post.modifiedIso || post.publishedIso)}"><meta property="article:section" content="${escapeHtml(post.category)}"><meta name="author" content="${escapeHtml(post.author)}">`;
  return blogPage({
    origin,
    title,
    description,
    keywords: post.keywords,
    canonical: url,
    robots: post.noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large',
    ogType: 'article',
    image: post.coverImage,
    jsonLd,
    body: `${body}<script>try{navigator.sendBeacon('/api/blog/view',${JSON.stringify(JSON.stringify({ slug: post.slug })).replace(/</g, '\\u003c')})}catch(e){}</script>`,
    adsense,
    extraHead,
  });
}

function renderBlogNotFound(origin, adsense) {
  return blogPage({
    origin,
    title: `Article not found | ${BLOG_SITE_NAME} Blog`,
    description: 'This article does not exist or was moved.',
    canonical: `${origin}/blogs/`,
    robots: 'noindex, follow',
    body: `<main id="content"><div class="wrap"><div class="empty" style="margin-top:40px"><h1>Article not found</h1><p>This article does not exist or was moved.</p><p><a class="btn" href="/blogs/">See all articles</a></p></div></div></main>`,
    adsense,
  });
}

function blogXmlEscape(value) {
  return escapeHtml(value);
}

async function serveBlogSitemap(request, env, url) {
  const base = await env.ASSETS.fetch(new Request(new URL('/sitemap.xml', url.origin).toString(), request));
  let xml = base.ok ? await base.text() : '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>';
  try {
    const { posts } = await loadBlogData(env);
    const visible = posts.filter((p) => !p.noindex);
    if (visible.length) {
      const origin = `https://${STATIC_MAIN_ROOT}`;
      const cats = [...new Set(visible.map((p) => p.categorySlug))];
      const extra = [
        ...visible.map((p) => `  <url><loc>${origin}/blogs/${p.slug}/</loc><lastmod>${blogXmlEscape((p.modifiedIso || p.publishedIso).slice(0, 10))}</lastmod><priority>0.7</priority></url>`),
        ...cats.map((c) => `  <url><loc>${origin}/blogs/category/${c}/</loc><priority>0.5</priority></url>`),
      ].join('\n');
      xml = xml.replace('</urlset>', `${extra}\n</urlset>`);
    }
  } catch {
    // Database not ready: the static sitemap is still served
  }
  return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}

async function serveBlogRss(env, origin) {
  const { posts } = await loadBlogData(env);
  const items = posts
    .filter((p) => !p.noindex)
    .slice(0, 30)
    .map(
      (p) => `<item><title>${blogXmlEscape(p.title)}</title><link>${origin}/blogs/${p.slug}/</link><guid isPermaLink="true">${origin}/blogs/${p.slug}/</guid><pubDate>${new Date(p.publishedIso).toUTCString()}</pubDate><category>${blogXmlEscape(p.category)}</category><description>${blogXmlEscape(blogTrim(p.metaDescription || p.summary || blogPlainText(p.contentHtml), 300))}</description></item>`,
    )
    .join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${BLOG_SITE_NAME} Blog</title><link>${origin}/blogs/</link><description>Free web hosting guides and tutorials.</description><language>en</language>${items}</channel></rss>`;
  return new Response(xml, { headers: { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}

/** Admin console: SEO fields per post and AdSense settings (setup host + admin cookie only). */
async function handleAdminBlogSeoApi(request, env, url) {
  const adminPayload = await verifyAdminCookie(request, env);
  if (!adminPayload) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  if (!env.DB) return jsonResponse({ ok: false, error: 'D1 database binding (DB) not attached yet.' }, 503);
  const db = env.DB;
  await ensureD1Schema(db);
  await ensureBlogSeoSchema(db);

  if (request.method === 'GET' && url.pathname === '/api/admin/blog-seo') {
    const [rows, seoRows, adsense] = await Promise.all([
      db.prepare('SELECT id, slug, title, status, summary, category, content_html FROM blog_posts ORDER BY sort_order ASC').all(),
      db.prepare('SELECT * FROM blog_seo').all(),
      getKvJson(db, 'adsense_settings').catch(() => null),
    ]);
    const seoById = new Map((seoRows.results || []).map((r) => [r.post_id, r]));
    const viewRows = await db.prepare('SELECT slug, views FROM blog_views').all();
    const viewsBySlug = new Map((viewRows.results || []).map((r) => [r.slug, Number(r.views || 0)]));
    const posts = (rows.results || []).map((r) => {
      const text = blogPlainText(r.content_html);
      const s = seoById.get(r.id) || {};
      return {
        id: r.id,
        slug: blogSlugify(r.slug),
        title: r.title,
        status: r.status,
        category: r.category,
        summary: r.summary,
        words: text ? text.split(' ').length : 0,
        headings: (String(r.content_html || '').match(/<h2[\s>]/gi) || []).length,
        images: (String(r.content_html || '').match(/<img[\s>]/gi) || []).length,
        url: `https://${STATIC_MAIN_ROOT}/blogs/${blogSlugify(r.slug)}/`,
        views: viewsBySlug.get(blogSlugify(r.slug)) || 0,
        seo: {
          metaTitle: s.meta_title || '',
          metaDescription: s.meta_description || '',
          keywords: s.keywords || '',
          coverImage: s.cover_image || '',
          coverAlt: s.cover_alt || '',
          noindex: Number(s.noindex || 0) === 1,
        },
      };
    });
    return jsonResponse({
      ok: true,
      posts,
      adsense: { publisherId: String(adsense?.publisherId || ''), enabled: Boolean(adsense?.enabled) },
      site: `https://${STATIC_MAIN_ROOT}`,
    });
  }

  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Not found' }, 404);
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  if (url.pathname === '/api/admin/blog-seo') {
    const postId = String(body.postId || '');
    const exists = await db.prepare('SELECT id FROM blog_posts WHERE id = ?').bind(postId).first();
    if (!exists) return jsonResponse({ ok: false, error: 'Save the post first, then add its SEO details.' }, 404);
    const metaTitle = String(body.metaTitle || '').trim().slice(0, 120);
    const metaDescription = String(body.metaDescription || '').trim().slice(0, 320);
    const keywords = String(body.keywords || '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean)
      .slice(0, 15)
      .join(', ')
      .slice(0, 400);
    const coverImage = String(body.coverImage || '').trim();
    if (coverImage && !blogSafeUrl(coverImage)) return jsonResponse({ ok: false, error: 'Cover image must be an https:// link.' }, 400);
    const coverAlt = String(body.coverAlt || '').trim().slice(0, 200);
    await db
      .prepare(
        'INSERT INTO blog_seo (post_id, meta_title, meta_description, keywords, cover_image, cover_alt, noindex, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(post_id) DO UPDATE SET meta_title = excluded.meta_title, meta_description = excluded.meta_description, keywords = excluded.keywords, cover_image = excluded.cover_image, cover_alt = excluded.cover_alt, noindex = excluded.noindex, updated_at = excluded.updated_at',
      )
      .bind(postId, metaTitle, metaDescription, keywords, coverImage, coverAlt, body.noindex ? 1 : 0, new Date().toISOString())
      .run();
    blogCache = { at: 0, data: null };
    return jsonResponse({ ok: true });
  }

  if (url.pathname === '/api/admin/adsense') {
    const raw = String(body.publisherId || '').trim().replace(/^ca-/, '');
    if (raw && !/^pub-\d{10,20}$/.test(raw)) {
      return jsonResponse({ ok: false, error: 'Publisher ID looks like pub-1234567890123456 (from AdSense → Account → Settings).' }, 400);
    }
    await setKvJson(db, 'adsense_settings', { publisherId: raw, enabled: Boolean(body.enabled && raw), updatedAt: new Date().toISOString() });
    adsenseCache = { at: 0, data: null };
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

/** POST /api/blog/view {slug}: counts one read per visitor per post every 6 hours (stored, shown to the admin only). */
async function handleBlogViewApi(request, env) {
  let slug = '';
  try {
    slug = blogSlugify(JSON.parse((await request.text()).slice(0, 500)).slug);
  } catch {
    slug = '';
  }
  if (!slug) return jsonResponse({ ok: false }, 400);
  const db = env.DB;
  await ensureD1Schema(db);
  await ensureBlogSeoSchema(db);
  const known = await db.prepare("SELECT 1 AS ok FROM blog_posts WHERE slug = ? AND status = 'published'").bind(slug).first();
  if (!known) return jsonResponse({ ok: false }, 404);
  const ip = getClientIp(request) || 'unknown';
  const seen = await enforceRateLimits(db, [{ bucket: `blogview:${ip}:${slug}`, limit: 1, windowSeconds: 6 * 3600 }]);
  if (!seen) {
    await db
      .prepare('INSERT INTO blog_views (slug, views, updated_at) VALUES (?, 1, ?) ON CONFLICT(slug) DO UPDATE SET views = views + 1, updated_at = excluded.updated_at')
      .bind(slug, new Date().toISOString())
      .run();
  }
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}

/** Blog pages, sitemap, ads.txt and the AdSense code on public pages. Returns null when not handled. */
async function maybeServeBlog(request, env, url, host) {
  if (!BLOG_SSR_ENABLED) return null;
  if (url.pathname === '/api/admin/blog-seo' || url.pathname === '/api/admin/adsense') {
    if (host !== ADMIN_HOST) return jsonResponse({ ok: false, error: 'Not found' }, 404);
    return handleAdminBlogSeoApi(request, env, url);
  }
  if (url.pathname === '/api/blog/view') {
    if (!blogIsMainHost(host) || request.method !== 'POST' || !env.DB) return jsonResponse({ ok: false, error: 'Not found' }, 404);
    return handleBlogViewApi(request, env);
  }
  if (!blogIsMainHost(host) || !env.DB || (request.method !== 'GET' && request.method !== 'HEAD')) return null;
  const origin = `https://${host === 'localhost' || host.endsWith('.workers.dev') ? host : STATIC_MAIN_ROOT}`;
  const path = url.pathname;

  if (path === '/ads.txt') {
    const adsense = await loadAdsenseSettings(env);
    if (!adsense.publisherId) return null;
    return new Response(`google.com, ${adsense.publisherId}, DIRECT, f08c47fec0942fa0\n`, {
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' },
    });
  }
  if (path === '/sitemap.xml') return serveBlogSitemap(request, env, url);

  // AdSense code on the public marketing pages (only when switched on in the admin console).
  const pagePath = path.endsWith('/') ? path : `${path}/`;
  if (ADSENSE_PAGES.has(pagePath) && !/\.[a-z0-9]+$/i.test(path)) {
    const adsense = await loadAdsenseSettings(env);
    if (!adsense.enabled || !adsense.publisherId) return null;
    const page = await env.ASSETS.fetch(request);
    if (!page.ok || !String(page.headers.get('content-type') || '').includes('text/html')) return page;
    const tag = adsenseScriptTag(adsense);
    return new HTMLRewriter()
      .on('head', {
        element(el) {
          el.append(tag, { html: true });
        },
      })
      .transform(new Response(page.body, page));
  }

  if (path !== '/blogs' && !path.startsWith('/blogs/')) return null;
  if (path === '/blogs/rss.xml') {
    const { posts } = await loadBlogData(env);
    if (!posts.length) return null;
    return serveBlogRss(env, origin);
  }
  if (/\.[a-z0-9]+$/i.test(path)) return null; // build files of the original page

  let data;
  try {
    data = await loadBlogData(env);
  } catch {
    return null; // database problem: keep the original page
  }
  if (!data.posts.length) return null; // nothing published in the database yet: original page
  const adsense = await loadAdsenseSettings(env);

  if (path === '/blogs' || path === '/blogs/') {
    const legacy = blogSlugify(url.searchParams.get('post'));
    if (legacy) {
      const target = data.bySlug.has(legacy) ? `/blogs/${legacy}/` : '/blogs/';
      return Response.redirect(`${url.origin}${target}`, 301);
    }
    if (path === '/blogs') return Response.redirect(`${url.origin}/blogs/${url.search}`, 301);
    const query = String(url.searchParams.get('q') || '').trim().slice(0, 80);
    const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
    const needle = query.toLowerCase();
    const posts = needle
      ? data.posts.filter((p) => `${p.title} ${p.summary} ${p.category} ${p.keywords} ${blogPlainText(p.contentHtml)}`.toLowerCase().includes(needle))
      : data.posts;
    return blogHtmlResponse(renderBlogIndex({ origin, posts, allPosts: data.posts, page, query, category: null, adsense }), 200, { noStore: Boolean(query) });
  }

  const catMatch = path.match(/^\/blogs\/category\/([a-z0-9-]+)\/?$/);
  if (catMatch) {
    if (!path.endsWith('/')) return Response.redirect(`${url.origin}${path}/${url.search}`, 301);
    const posts = data.posts.filter((p) => p.categorySlug === catMatch[1]);
    if (!posts.length) return blogHtmlResponse(renderBlogNotFound(origin, adsense), 404);
    const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
    return blogHtmlResponse(
      renderBlogIndex({ origin, posts, allPosts: data.posts, page, query: '', category: { slug: catMatch[1], name: posts[0].category }, adsense }),
    );
  }

  const postMatch = path.match(/^\/blogs\/([a-z0-9-]+)\/?$/);
  if (postMatch) {
    const post = data.bySlug.get(postMatch[1]);
    if (!post) return blogHtmlResponse(renderBlogNotFound(origin, adsense), 404);
    if (!path.endsWith('/')) return Response.redirect(`${url.origin}${path}/`, 301);
    return blogSanitizeResponse(blogHtmlResponse(renderBlogPost({ origin, post, allPosts: data.posts, adsense })));
  }

  return blogHtmlResponse(renderBlogNotFound(origin, adsense), 404);
}

// ---------------------------------------------------------------------------
// Default welcome page for new websites ("Your website is ready!").
// Written as index.html when a website is created: static sites (R2) and PHP sites (public_html on the node).
// Own design and text; no external fonts, images or scripts. noindex so placeholder pages never compete in search.
// For PHP sites the server serves index.php before index.html, so uploading index.php replaces this page at once;
// the 1-click WordPress install also removes it.
// ---------------------------------------------------------------------------

/**
 * "Your hosting account is ready" email, sent after a website is created (free or paid). Best effort: a missing
 * email provider or a send error never affects the website. Passwords are never emailed (shown in the dashboard).
 * Responsive, table-based layout with inline styles (works in Gmail, Outlook, Apple Mail and on phones).
 */
async function sendHostingWelcomeEmail(env, email, details) {
  try {
    if (!env.DB || !hasEmailProvider(env)) return;
    const settings = (await getKvJson(env.DB, 'site_settings').catch(() => null)) || {};
    const user = await env.DB.prepare('SELECT name FROM auth_users WHERE email = ?').bind(email).first();
    const name = String(user?.name || email.split('@')[0] || 'there').trim();
    const firstName = name.split(/\s+/)[0] || name;
    const main = `https://${STATIC_MAIN_ROOT}`;
    const site = `https://${details.host}`;
    const e = escapeHtml;
    const rows = [
      ['Website', site],
      ['Plan', details.planName || 'Free'],
      ['Hosting username', details.username],
      ['Password', 'In your dashboard → Hosting Accounts → FTP Login'],
      ['FTP / server', details.ftpHost || ''],
      ['Website folder', '/public_html'],
      ['Storage', details.storage || '5 GB'],
      ...(details.expiresAt ? [['Renews on', new Date(details.expiresAt).toUTCString().slice(5, 16)]] : []),
    ];
    const detailRows = rows
      .map(
        ([k, v], i) => `<tr>
<td class="fhh-k" style="padding:13px 18px;${i ? 'border-top:1px solid #e2e8f0;' : ''}color:#475569;font-size:13px;line-height:18px;width:38%;vertical-align:top">${e(k)}</td>
<td class="fhh-v" style="padding:13px 18px;${i ? 'border-top:1px solid #e2e8f0;' : ''}color:#0f172a;font-size:14px;line-height:20px;font-weight:700;vertical-align:top;overflow-wrap:anywhere">${
          k === 'Hosting username'
            ? `<span style="font-family:Consolas,Menlo,monospace;background:#eef2ff;color:#3730a3;padding:3px 8px;border-radius:6px">${e(v)}</span>`
            : k === 'Website'
              ? `<a href="${e(v)}" style="color:#4338ca;text-decoration:underline">${e(v.replace('https://', ''))}</a>`
              : e(v)
        }</td></tr>`,
      )
      .join('');
    const step = (n, title, text) => `<tr><td style="padding:0 0 14px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
<td width="40" valign="top"><div style="width:30px;height:30px;line-height:30px;border-radius:10px;background:#4338ca;color:#ffffff;font-weight:800;font-size:14px;text-align:center">${n}</div></td>
<td valign="top" style="font-size:14px;line-height:21px;color:#334155"><b style="color:#0f172a">${title}</b><br>${text}</td>
</tr></table></td></tr>`;
    const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only">
<title>Your hosting account is ready</title>
<style>
:root{color-scheme:light only;supported-color-schemes:light only}
body,table,td{color-scheme:light only}
@media only screen and (max-width:620px){
  .fhh-wrap{padding:12px 8px !important}
  .fhh-pad{padding-left:20px !important;padding-right:20px !important}
  .fhh-title{font-size:24px !important;line-height:30px !important}
  .fhh-k,.fhh-v{display:block !important;width:auto !important}
  .fhh-k{padding-bottom:2px !important}
  .fhh-v{padding-top:0 !important;border-top:0 !important}
  .fhh-btn{display:block !important;width:100% !important;box-sizing:border-box;text-align:center !important;margin:0 0 10px !important}
}
</style>
</head>
<body bgcolor="#eef2f7" style="margin:0;padding:0;background:#eef2f7;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">Your website ${e(details.host)} is live. Here are your hosting account details.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#eef2f7" style="background:#eef2f7"><tr><td class="fhh-wrap" align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif">
<tr><td style="padding:0 6px 14px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
<td style="font-size:17px;font-weight:800;color:#0f172a"><span style="display:inline-block;width:28px;height:28px;line-height:28px;border-radius:8px;background:#4338ca;color:#ffffff;text-align:center;font-size:15px;margin-right:8px">F</span>Free Hosting Hub</td>
<td align="right" style="font-size:12px;color:#475569">Account confirmation</td>
</tr></table></td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;border-radius:20px;overflow:hidden;border:1px solid #e2e8f0">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr><td class="fhh-pad" bgcolor="#3730a3" style="background-color:#3730a3;background-image:linear-gradient(135deg,#3730a3 0%,#4338ca 50%,#1e40af 100%);padding:34px 32px 30px;color:#ffffff">
<div style="display:inline-block;background:#10b981;color:#ffffff;border-radius:999px;padding:6px 12px;font-size:12px;font-weight:700;letter-spacing:.04em">&#10003;&nbsp; LIVE WITH FREE SSL</div>
<div class="fhh-title" style="font-size:28px;line-height:34px;font-weight:800;margin:14px 0 8px;color:#ffffff">Your hosting account is ready</div>
<div style="font-size:15px;line-height:22px;color:#e0e7ff">Hi ${e(firstName)}, your website <a href="${e(site)}/" style="color:#ffffff;font-weight:700;text-decoration:underline">${e(details.host)}</a> has been created and is online.</div>
</td></tr>
<tr><td class="fhh-pad" style="padding:26px 32px 6px">
<div style="font-size:12px;font-weight:800;letter-spacing:.12em;color:#4338ca;text-transform:uppercase;margin-bottom:10px">Account details</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="border:1px solid #cbd5e1;border-radius:14px;border-collapse:separate;background:#ffffff">${detailRows}</table>
<p style="margin:14px 0 0;font-size:13px;line-height:20px;color:#475569">Use the same <b>username and password</b> for your hosting account and FTP. For your security we never send passwords by email.</p>
</td></tr>
<tr><td class="fhh-pad" style="padding:22px 32px 8px">
<a class="fhh-btn" href="${main}/dashboard/hosting/" style="display:inline-block;background:#4338ca;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:13px 22px;border-radius:12px;margin:0 8px 10px 0;border:1px solid #4338ca">Open dashboard</a>
<a class="fhh-btn" href="${e(site)}/" style="display:inline-block;background:#ffffff;color:#3730a3;text-decoration:none;font-weight:700;font-size:15px;padding:12px 21px;border-radius:12px;border:2px solid #4338ca;margin:0 0 10px">Visit website</a>
</td></tr>
<tr><td class="fhh-pad" style="padding:22px 32px 8px">
<div style="font-size:12px;font-weight:800;letter-spacing:.12em;color:#4338ca;text-transform:uppercase;margin-bottom:14px">Quick start</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
${step(1, 'Upload your website', 'Open <b>File Manager</b> in your dashboard, or connect with an FTP app (FileZilla) using your username.')}
${step(2, 'Put files in /public_html', 'Your home page is <b>index.php</b> or <b>index.html</b>. It replaces the welcome page.')}
${step(3, 'Add a database (optional)', 'Create one in <b>MySQL Databases</b> and manage it with phpMyAdmin.')}
</table>
</td></tr>
<tr><td class="fhh-pad" style="padding:6px 32px 28px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#eef2ff" style="background:#eef2ff;border-radius:14px;border:1px solid #c7d2fe"><tr><td style="padding:14px 16px;font-size:13px;line-height:20px;color:#1e293b">
<b style="color:#0f172a">Need help?</b> <a href="${main}/contact/" style="color:#4338ca;font-weight:700;text-decoration:underline">Contact support</a> and share your hosting username <b>${e(details.username)}</b> so we can find your account quickly.
</td></tr></table>
</td></tr>
</table>
</td></tr>
<tr><td align="center" style="padding:18px 16px 6px;font-size:12px;line-height:18px;color:#64748b">
<a href="${main}/" style="color:#475569;text-decoration:underline">freehostinghub.com</a> &nbsp;·&nbsp; <a href="${main}/privacy/" style="color:#475569;text-decoration:underline">Privacy</a> &nbsp;·&nbsp; <a href="${main}/terms/" style="color:#475569;text-decoration:underline">Terms</a><br>
You received this email because a website was created in your Free Hosting Hub account (${e(email)}).
</td></tr>
</table>
</td></tr></table>
</body></html>`;
    const text = [
      `Hi ${firstName},`,
      '',
      `Your website ${details.host} has been created and is live with free SSL.`,
      '',
      'ACCOUNT DETAILS',
      ...rows.map(([k, v]) => `${k}: ${v}`),
      '',
      'Use the same username and password for your hosting account and FTP. We never send passwords by email.',
      '',
      `Open dashboard: ${main}/dashboard/hosting/`,
      `Visit website: ${site}/`,
      '',
      `Need help? ${main}/contact/ (share your hosting username ${details.username})`,
    ].join('\n');
    await sendTransactionalEmail(env, settings, { to: email, toName: name, subject: `Your hosting account is ready: ${details.host}`, html, text });
  } catch {
    // Email is optional
  }
}

// ===================== Login history =====================
// Every sign-in to a user account is recorded (time, method, IP, approximate location, device). Users see their own
// history in the dashboard; the admin sees it per user and across all users. Recording never changes or delays a
// sign-in result: it runs after the existing auth handler and every error is ignored.
const LOGIN_HISTORY_PATHS = new Map([
  ['/api/auth/login', 'password'],
  ['/api/auth/google', 'google'],
  ['/api/auth/google/callback', 'google'],
  ['/api/auth/register', 'signup'],
  ['/api/auth/verify-email', 'email-code'],
]);
const LOGIN_HISTORY_KEEP_DAYS = 180;
let loginHistoryReady = false;

async function ensureLoginHistoryTable(db) {
  if (loginHistoryReady) return;
  await db.batch([
    db.prepare(
      "CREATE TABLE IF NOT EXISTS login_history (id TEXT PRIMARY KEY, email TEXT NOT NULL, result TEXT NOT NULL, method TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '', region TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', session_ref TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)",
    ),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_login_history_email ON login_history (email, created_at)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_login_history_created ON login_history (created_at)'),
  ]);
  loginHistoryReady = true;
}

/** One-way reference of a session token (the token itself is never stored), used to mark "this device". */
async function loginSessionRef(token) {
  if (!token) return '';
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`login-ref:${token}`));
  return toHex(new Uint8Array(digest)).slice(0, 24);
}

/** The user session token a response sets (empty when the response does not sign anyone in). */
function loginTokenFromResponse(response) {
  const list =
    typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [response.headers.get('set-cookie') || ''];
  for (const cookie of list) {
    const match = String(cookie).match(new RegExp(`(?:^|[,;]\\s*)${USER_COOKIE}=([^;,]+)`));
    if (match && !/max-age=0/i.test(cookie)) {
      try {
        return decodeURIComponent(match[1]);
      } catch {
        return '';
      }
    }
  }
  return '';
}

function loginClean(value, max) {
  return String(value || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .slice(0, max);
}

async function recordLoginEvent(env, request, { email, result, method, reason = '', sessionRef = '' }) {
  try {
    const db = env.DB;
    if (!db || !email) return;
    await ensureLoginHistoryTable(db);
    const cf = request.cf || {};
    await db
      .prepare(
        'INSERT INTO login_history (id, email, result, method, reason, ip, country, region, city, user_agent, session_ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        newId('lgn'),
        loginClean(email, 190),
        result,
        method,
        reason,
        loginClean(getClientIp(request), 64),
        loginClean(cf.country || request.headers.get('cf-ipcountry') || '', 8),
        loginClean(cf.region, 80),
        loginClean(cf.city, 80),
        loginClean(request.headers.get('user-agent'), 400),
        sessionRef,
        new Date().toISOString(),
      )
      .run();
    if (Math.random() < 0.02) {
      const cutoff = new Date(Date.now() - LOGIN_HISTORY_KEEP_DAYS * 86400000).toISOString();
      await db.prepare('DELETE FROM login_history WHERE created_at < ?').bind(cutoff).run();
    }
  } catch {
    // Login history is best effort
  }
}

/** Runs the existing auth handler unchanged, then records the sign-in (or the failed password attempt). */
async function handleUserAuthApiWithLoginHistory(request, env, url) {
  const method = LOGIN_HISTORY_PATHS.get(url.pathname) || 'password';
  let attemptedEmail = '';
  if (url.pathname === '/api/auth/login' && request.method === 'POST') {
    try {
      attemptedEmail = String((await request.clone().json())?.email || '')
        .trim()
        .toLowerCase();
    } catch {
      attemptedEmail = '';
    }
  }
  const response = await handleUserAuthApi(request, env, url);
  try {
    const token = loginTokenFromResponse(response);
    if (token) {
      const payload = await verifyTokenWithKey(token, await getUserSigningKey(env));
      if (payload?.email && !payload.purpose) {
        await recordLoginEvent(env, request, { email: String(payload.email).toLowerCase(), result: 'success', method, sessionRef: await loginSessionRef(token) });
      }
    } else if (
      attemptedEmail &&
      attemptedEmail.length <= 190 &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(attemptedEmail) &&
      (response.status === 401 || response.status === 403) &&
      env.DB
    ) {
      // Failed attempts are stored only for real accounts (emails typed by bots for unknown accounts are not kept).
      // Repeated attempts are already limited by the sign-in rate limits (429 answers are not stored).
      const exists = await env.DB.prepare('SELECT status FROM auth_users WHERE email = ?').bind(attemptedEmail).first();
      if (exists) {
        let reason = 'wrong-password';
        if (response.status === 403) {
          const data = await response
            .clone()
            .json()
            .catch(() => ({}));
          reason = data?.requiresVerification ? 'email-not-verified' : 'account-suspended';
        }
        await recordLoginEvent(env, request, { email: attemptedEmail, result: 'failed', method, reason });
      }
    }
  } catch {
    // Never affects the sign-in
  }
  return response;
}

function describeLoginDevice(ua) {
  const s = String(ua || '');
  const browser = /Edg(e|A|iOS)?\//.test(s)
    ? 'Edge'
    : /OPR\/|Opera/.test(s)
      ? 'Opera'
      : /SamsungBrowser\//.test(s)
        ? 'Samsung Internet'
        : /Firefox\/|FxiOS\//.test(s)
          ? 'Firefox'
          : /Chrome\/|CriOS\//.test(s)
            ? 'Chrome'
            : /Safari\//.test(s)
              ? 'Safari'
              : s
                ? 'Other browser'
                : 'Unknown';
  const os = /Android/.test(s)
    ? 'Android'
    : /iPhone|iPod/.test(s)
      ? 'iPhone (iOS)'
      : /iPad/.test(s)
        ? 'iPad (iPadOS)'
        : /Windows/.test(s)
          ? 'Windows'
          : /CrOS/.test(s)
            ? 'ChromeOS'
            : /Mac OS X|Macintosh/.test(s)
              ? 'macOS'
              : /Linux/.test(s)
                ? 'Linux'
                : 'Unknown';
  const device = /iPad|Tablet/.test(s) || (/Android/.test(s) && !/Mobile/.test(s)) ? 'tablet' : /Mobi|iPhone|iPod/.test(s) ? 'mobile' : 'desktop';
  return { browser, os, device };
}

function formatLoginEvent(row, currentRef, admin) {
  const event = {
    id: row.id,
    at: row.created_at,
    result: row.result,
    method: row.method,
    reason: row.reason || '',
    ip: row.ip || '',
    country: row.country || '',
    region: row.region || '',
    city: row.city || '',
    ...describeLoginDevice(row.user_agent),
    current: Boolean(currentRef && row.session_ref && row.session_ref === currentRef),
  };
  if (admin) {
    event.email = row.email;
    event.userAgent = row.user_agent || '';
  }
  return event;
}

function loginHistorySummary(rows) {
  const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString();
  const ok = rows.filter((r) => r.result === 'success');
  return {
    total: rows.length,
    lastSuccessAt: ok[0]?.created_at || '',
    failed30d: rows.filter((r) => r.result === 'failed' && r.created_at >= monthAgo).length,
    devices: new Set(ok.map((r) => { const d = describeLoginDevice(r.user_agent); return `${d.browser}|${d.os}`; })).size,
    countries: new Set(ok.map((r) => r.country).filter(Boolean)).size,
  };
}

/** GET /api/account/login-history: the signed-in user's own sign-ins (last 100). */
async function handleAccountLoginHistoryApi(request, env) {
  if (request.method !== 'GET') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  const db = env.DB;
  if (!db) return jsonResponse({ ok: false, error: 'Database is not connected.' }, 503);
  const payload = await readUserSessionPayload(request, env);
  if (!payload) return jsonResponse({ ok: false, error: 'Please sign in again.' }, 401);
  await ensureD1Schema(db);
  const user = await db.prepare('SELECT password_hash, status FROM auth_users WHERE email = ?').bind(String(payload.email).toLowerCase()).first();
  if (!user || user.status === 'suspended' || !(await sessionMatchesUser(payload, user))) {
    return jsonResponse({ ok: false, error: 'Please sign in again.' }, 401);
  }
  const limited = await enforceRateLimits(db, [{ bucket: `loginhist:${payload.email}`, limit: 60, windowSeconds: 300 }]);
  if (limited) return limited;
  await ensureLoginHistoryTable(db);
  const { results } = await db
    .prepare('SELECT * FROM login_history WHERE email = ? ORDER BY created_at DESC LIMIT 100')
    .bind(String(payload.email).toLowerCase())
    .all();
  const rows = results || [];
  const currentRef = await loginSessionRef(readCookie(request, USER_COOKIE));
  return jsonResponse({ ok: true, events: rows.map((r) => formatLoginEvent(r, currentRef, false)), summary: loginHistorySummary(rows) });
}

/** GET /api/admin/login-history (setup host, admin only): one user (?email=) or all users, with filters. */
async function handleAdminLoginHistoryApi(request, env, url) {
  if (request.method !== 'GET') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  if (!(await verifyAdminCookie(request, env))) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  const db = env.DB;
  if (!db) return jsonResponse({ ok: false, error: 'Database is not connected.' }, 503);
  await ensureLoginHistoryTable(db);
  const email = String(url.searchParams.get('email') || '').trim().toLowerCase().slice(0, 190);
  const result = url.searchParams.get('result');
  const q = String(url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 100);
  const where = [];
  const binds = [];
  if (email) {
    where.push('email = ?');
    binds.push(email);
  }
  if (result === 'success' || result === 'failed') {
    where.push('result = ?');
    binds.push(result);
  }
  if (q) {
    where.push("(email LIKE ? ESCAPE '\\' OR ip LIKE ? ESCAPE '\\' OR city LIKE ? ESCAPE '\\')");
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    binds.push(like, like, like);
  }
  const sql = `SELECT * FROM login_history${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT ${email ? 200 : 300}`;
  const { results } = await db.prepare(sql).bind(...binds).all();
  const rows = results || [];
  const dayAgo = new Date(Date.now() - 86400000).toISOString();
  const stats = await db
    .prepare(
      "SELECT SUM(CASE WHEN result = 'success' THEN 1 ELSE 0 END) AS ok24, SUM(CASE WHEN result = 'failed' THEN 1 ELSE 0 END) AS failed24, COUNT(DISTINCT CASE WHEN result = 'success' THEN email END) AS users24 FROM login_history WHERE created_at >= ?" +
        (email ? ' AND email = ?' : ''),
    )
    .bind(...(email ? [dayAgo, email] : [dayAgo]))
    .first();
  return jsonResponse({
    ok: true,
    events: rows.map((r) => formatLoginEvent(r, '', true)),
    summary: email ? loginHistorySummary(rows) : undefined,
    stats: { success24h: Number(stats?.ok24 || 0), failed24h: Number(stats?.failed24 || 0), users24h: Number(stats?.users24 || 0) },
  });
}

// ===================== Malware scanner =====================
// Hosting nodes run ClamAV + Linux Malware Detect (public/agent/malware-scanner-install.sh): new and changed files are
// scanned in real time, every website weekly, and harmful files are moved to quarantine on the node. The controller
// copies the detections into D1 (cron, every ~10 minutes, or "Refresh" in the admin panel), emails the admin and the
// website owner once per new detection, and lets the admin start scans and restore (mark safe) or delete files.
let malwareTableReady = false;
const MALWARE_SYNC_MINUTES = 10;

async function ensureMalwareTable(db) {
  if (malwareTableReady) return;
  await db.batch([
    db.prepare(
      "CREATE TABLE IF NOT EXISTS malware_detections (id TEXT PRIMARY KEY, node_id TEXT NOT NULL, quarantine_id TEXT NOT NULL, hestia_user TEXT NOT NULL DEFAULT '', host TEXT NOT NULL DEFAULT '', owner_email TEXT NOT NULL DEFAULT '', path TEXT NOT NULL, signature TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, detected_at TEXT NOT NULL, action_at TEXT NOT NULL DEFAULT '', notified INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)",
    ),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_malware_detected ON malware_detections (detected_at)'),
  ]);
  malwareTableReady = true;
}

function malwareRelativePath(path) {
  const p = String(path || '');
  const site = p.match(/^\/home\/[^/]+\/web\/[^/]+\/public_html(\/.*)$/);
  if (site) return site[1];
  const other = p.match(/^\/home\/[^/]+\/(.*)$/);
  return other ? `~/${other[1]}` : p;
}

function publicMalwareRow(r) {
  return {
    id: r.id,
    nodeId: r.node_id,
    host: r.host,
    user: r.hestia_user,
    ownerEmail: r.owner_email,
    path: r.path,
    file: malwareRelativePath(r.path),
    signature: r.signature,
    size: Number(r.size || 0),
    status: r.status,
    detectedAt: r.detected_at,
    actionAt: r.action_at,
  };
}

async function sendMalwareEmails(env, db, fresh) {
  if (!fresh.length || !hasEmailProvider(env)) return;
  const settings = (await getKvJson(db, 'site_settings').catch(() => null)) || {};
  const e = escapeHtml;
  const main = `https://${STATIC_MAIN_ROOT}`;
  const shell = (title, color, body) => `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"></head>
<body bgcolor="#eef2f7" style="margin:0;background:#eef2f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#eef2f7"><tr><td align="center" style="padding:24px 10px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px">
<tr><td style="padding:0 6px 12px;font-size:16px;font-weight:800;color:#0f172a">Free Hosting Hub</td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;overflow:hidden">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td bgcolor="${color}" style="background:${color};padding:24px 26px;color:#ffffff;font-size:22px;line-height:28px;font-weight:800">${title}</td></tr>
<tr><td style="padding:22px 26px;font-size:14px;line-height:22px;color:#1e293b">${body}</td></tr></table>
</td></tr></table></td></tr></table></body></html>`;
  const fileRows = (rows) =>
    rows
      .slice(0, 20)
      .map(
        (r) =>
          `<tr><td style="padding:10px 12px;border-top:1px solid #e2e8f0;font-size:13px;color:#0f172a;overflow-wrap:anywhere"><b>${e(r.host || r.hestia_user)}</b><br><span style="font-family:Consolas,Menlo,monospace;color:#334155">${e(malwareRelativePath(r.path))}</span><br><span style="color:#b91c1c">${e(r.signature)}</span></td></tr>`,
      )
      .join('');
  // Admin: one summary email per sync.
  const adminTo = String(env.ALERT_EMAIL || env.ADMIN_EMAIL || '').trim();
  if (adminTo) {
    const html = shell(
      `${fresh.length} harmful file${fresh.length > 1 ? 's' : ''} quarantined`,
      '#b91c1c',
      `<p style="margin:0 0 12px">The malware scanner found and quarantined these files. The websites keep running; the files were moved away, not deleted.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:12px;border-collapse:separate">${fileRows(fresh)}</table>
<p style="margin:16px 0 0"><a href="https://${ADMIN_HOST}/malware-scanner" style="display:inline-block;background:#4338ca;color:#ffffff;text-decoration:none;font-weight:700;padding:11px 18px;border-radius:10px">Open Malware Scanner</a></p>
<p style="margin:12px 0 0;color:#475569;font-size:13px">If a file is safe (false alarm), restore it from the admin panel.</p>`,
    );
    const text = [`${fresh.length} harmful file(s) quarantined:`, ...fresh.slice(0, 20).map((r) => `- ${r.host || r.hestia_user}: ${malwareRelativePath(r.path)} (${r.signature})`), `Admin: https://${ADMIN_HOST}/malware-scanner`].join('\n');
    await sendTransactionalEmail(env, settings, { to: adminTo, toName: 'Admin', subject: `Security: ${fresh.length} harmful file${fresh.length > 1 ? 's' : ''} quarantined`, html, text }).catch(() => undefined);
  }
  // Website owners: one email per owner per sync.
  const byOwner = new Map();
  for (const r of fresh) {
    if (!r.owner_email) continue;
    byOwner.set(r.owner_email, [...(byOwner.get(r.owner_email) || []), r]);
  }
  for (const [owner, rows] of byOwner) {
    const html = shell(
      'Security notice for your website',
      '#b45309',
      `<p style="margin:0 0 12px">Our automatic security scan found ${rows.length > 1 ? 'files' : 'a file'} that look harmful (malware, a web shell or a virus) on your website and moved ${rows.length > 1 ? 'them' : 'it'} to quarantine to keep your visitors safe. Your website is still online.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:12px;border-collapse:separate">${fileRows(rows)}</table>
<p style="margin:16px 0 6px;font-weight:700">What to do now</p>
<ol style="margin:0;padding-left:18px">
<li>Change your account and FTP passwords.</li>
<li>Update WordPress, its plugins and themes, and remove ones you do not use.</li>
<li>If you uploaded this file yourself and it is safe, contact support and we will check it.</li>
</ol>
<p style="margin:16px 0 0"><a href="${main}/dashboard/hosting/" style="display:inline-block;background:#4338ca;color:#ffffff;text-decoration:none;font-weight:700;padding:11px 18px;border-radius:10px">Open dashboard</a> &nbsp; <a href="${main}/contact/" style="color:#4338ca;font-weight:700">Contact support</a></p>`,
    );
    const text = [
      'Our automatic security scan found harmful file(s) on your website and moved them to quarantine. Your website is still online.',
      ...rows.slice(0, 20).map((r) => `- ${r.host}: ${malwareRelativePath(r.path)} (${r.signature})`),
      '',
      'What to do: change your account and FTP passwords; update WordPress, plugins and themes; contact support if the file is safe.',
      `${main}/contact/`,
    ].join('\n');
    await sendTransactionalEmail(env, settings, { to: owner, toName: owner.split('@')[0], subject: 'Security notice: a harmful file was removed from your website', html, text }).catch(() => undefined);
  }
}

/** Copies every node's scanner status and detections into D1. Returns the node statuses. */
async function syncMalwareFromNodes(env, { notify = true } = {}) {
  const db = env.DB;
  await ensureD1Schema(db);
  await ensureNodesSchema(db);
  await ensurePhpSchema(db);
  await ensureMalwareTable(db);
  const nodes = (await db.prepare("SELECT * FROM nodes WHERE api_url != '' AND api_secret_enc != ''").all()).results || [];
  const statuses = [];
  const fresh = [];
  const now = new Date().toISOString();
  for (const node of nodes) {
    let st;
    try {
      st = await nodeApiCall(env, node, 'malware_status', {});
    } catch (err) {
      statuses.push({ nodeId: node.id, name: node.name, ok: false, error: String(err?.message || err).slice(0, 200) });
      continue;
    }
    statuses.push({
      nodeId: node.id,
      name: node.name,
      ok: true,
      installed: Boolean(st.installed),
      clamav: Boolean(st.clamav),
      freshclam: Boolean(st.freshclam),
      monitor: Boolean(st.monitor),
      maldetSignatures: String(st.maldetSignatures || ''),
      clamavUpdatedAt: String(st.clamavUpdatedAt || ''),
      scanRunning: Boolean(st.scanRunning),
      lastScanFinishedAt: String(st.lastScanFinishedAt || ''),
      lastScans: Array.isArray(st.lastScans) ? st.lastScans.slice(-5) : [],
    });
    for (const d of Array.isArray(st.detections) ? st.detections : []) {
      const qid = String(d.id || '');
      if (!qid) continue;
      const id = `${node.id}:${qid}`.slice(0, 260);
      const site = d.user ? await db.prepare('SELECT host, email FROM php_sites WHERE hestia_user = ? AND node_id = ?').bind(String(d.user), node.id).first() : null;
      const ins = await db
        .prepare(
          'INSERT OR IGNORE INTO malware_detections (id, node_id, quarantine_id, hestia_user, host, owner_email, path, signature, size, status, detected_at, action_at, notified, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)',
        )
        .bind(
          id,
          node.id,
          qid.slice(0, 200),
          String(d.user || '').slice(0, 40),
          String(site?.host || d.domain || '').slice(0, 200),
          String(site?.email || '').slice(0, 190),
          String(d.path || '').slice(0, 600),
          String(d.signature || '').slice(0, 200),
          Number(d.size || 0),
          String(d.status || 'quarantined').slice(0, 20),
          String(d.detectedAt || now),
          String(d.actionAt || ''),
          now,
        )
        .run();
      if (ins?.meta?.changes) {
        fresh.push({ id, host: site?.host || d.domain || '', hestia_user: d.user || '', owner_email: site?.email || '', path: d.path || '', signature: d.signature || '', status: d.status });
      } else {
        await db
          .prepare('UPDATE malware_detections SET status = ?, action_at = ?, updated_at = ? WHERE id = ? AND (status != ? OR action_at != ?)')
          .bind(String(d.status || 'quarantined'), String(d.actionAt || ''), now, id, String(d.status || 'quarantined'), String(d.actionAt || ''))
          .run();
      }
    }
  }
  await setKvJson(db, 'malware_nodes_status', { at: now, nodes: statuses }).catch(() => undefined);
  const toNotify = fresh.filter((r) => r.status === 'quarantined');
  if (notify && toNotify.length) {
    await sendMalwareEmails(env, db, toNotify);
  }
  if (fresh.length) {
    await db.prepare(`UPDATE malware_detections SET notified = 1 WHERE id IN (${fresh.map(() => '?').join(',')})`).bind(...fresh.map((r) => r.id)).run().catch(() => undefined);
  }
  return statuses;
}

/** Cron: sync at most every MALWARE_SYNC_MINUTES. */
async function runMalwareSync(env) {
  if (!env.DB) return;
  await ensureD1Schema(env.DB);
  const last = await getKvJson(env.DB, 'malware_sync_at').catch(() => null);
  if (last?.at && Date.now() - new Date(last.at).getTime() < MALWARE_SYNC_MINUTES * 60000 - 30000) return;
  await setKvJson(env.DB, 'malware_sync_at', { at: new Date().toISOString() });
  await syncMalwareFromNodes(env, { notify: true });
}

/** Admin API (setup host): GET /api/admin/malware, POST /api/admin/malware/scan, POST /api/admin/malware/action */
async function handleAdminMalwareApi(request, env, url) {
  if (!(await verifyAdminCookie(request, env))) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  const db = env.DB;
  if (!db) return jsonResponse({ ok: false, error: 'Database is not connected.' }, 503);
  await ensureD1Schema(db);
  await ensureNodesSchema(db);
  await ensurePhpSchema(db);
  await ensureMalwareTable(db);

  if (url.pathname === '/api/admin/malware' && request.method === 'GET') {
    let nodes;
    if (url.searchParams.get('refresh') === '1') {
      nodes = await syncMalwareFromNodes(env, { notify: true });
      await setKvJson(db, 'malware_sync_at', { at: new Date().toISOString() }).catch(() => undefined);
    } else {
      nodes = (await getKvJson(db, 'malware_nodes_status').catch(() => null))?.nodes || [];
    }
    const synced = (await getKvJson(db, 'malware_nodes_status').catch(() => null))?.at || '';
    const status = url.searchParams.get('status');
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 100);
    const where = [];
    const binds = [];
    if (['quarantined', 'restored', 'deleted', 'removed'].includes(String(status))) {
      where.push('status = ?');
      binds.push(status);
    }
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push("(host LIKE ? ESCAPE '\\' OR owner_email LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\' OR signature LIKE ? ESCAPE '\\' OR hestia_user LIKE ? ESCAPE '\\')");
      binds.push(like, like, like, like, like);
    }
    const rows = (await db.prepare(`SELECT * FROM malware_detections${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY detected_at DESC LIMIT 300`).bind(...binds).all()).results || [];
    const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString();
    const stats = await db
      .prepare("SELECT SUM(CASE WHEN status = 'quarantined' THEN 1 ELSE 0 END) AS quarantined, SUM(CASE WHEN detected_at >= ? THEN 1 ELSE 0 END) AS last30, COUNT(DISTINCT CASE WHEN detected_at >= ? THEN host END) AS sites30, COUNT(*) AS total FROM malware_detections")
      .bind(monthAgo, monthAgo)
      .first();
    const sites = (await db.prepare("SELECT id, host, email FROM php_sites WHERE status = 'active' ORDER BY host LIMIT 1000").all()).results || [];
    return jsonResponse({
      ok: true,
      syncedAt: synced,
      nodes,
      detections: rows.map(publicMalwareRow),
      stats: { quarantined: Number(stats?.quarantined || 0), last30: Number(stats?.last30 || 0), sites30: Number(stats?.sites30 || 0), total: Number(stats?.total || 0) },
      sites: sites.map((s) => ({ id: s.id, host: s.host, email: s.email })),
    });
  }

  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid request payload.' }, 400);
  }

  if (url.pathname === '/api/admin/malware/scan') {
    const siteId = String(body.siteId || '');
    if (siteId) {
      const site = await db.prepare('SELECT * FROM php_sites WHERE id = ?').bind(siteId).first();
      if (!site || !site.hestia_user) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
      const node = await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(site.node_id).first();
      if (!node) return jsonResponse({ ok: false, error: 'Server not found.' }, 404);
      try {
        await nodeApiCall(env, node, 'malware_scan', { user: site.hestia_user });
      } catch (err) {
        return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
      }
      return jsonResponse({ ok: true, message: `Scan started for ${site.host}. Results appear here in a few minutes.` });
    }
    const nodes = (await db.prepare("SELECT * FROM nodes WHERE api_url != '' AND api_secret_enc != ''").all()).results || [];
    const errors = [];
    for (const node of nodes) {
      try {
        await nodeApiCall(env, node, 'malware_scan', {});
      } catch (err) {
        errors.push(`${node.name}: ${String(err?.message || err)}`);
      }
    }
    if (errors.length === nodes.length) return jsonResponse({ ok: false, error: errors.join('; ') || 'No connected servers.' }, 502);
    return jsonResponse({ ok: true, message: `Full scan of every website started${errors.length ? ` (failed: ${errors.join('; ')})` : ''}. Results appear here when it finishes.` });
  }

  if (url.pathname === '/api/admin/malware/action') {
    const action = String(body.action || '');
    if (action !== 'restore' && action !== 'delete') return jsonResponse({ ok: false, error: 'Invalid action.' }, 400);
    const row = await db.prepare('SELECT * FROM malware_detections WHERE id = ?').bind(String(body.id || '')).first();
    if (!row) return jsonResponse({ ok: false, error: 'Detection not found.' }, 404);
    if (row.status !== 'quarantined') return jsonResponse({ ok: false, error: `This file is already ${row.status}.` }, 400);
    const node = await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(row.node_id).first();
    if (!node) return jsonResponse({ ok: false, error: 'Server not found.' }, 404);
    let result;
    try {
      result = await nodeApiCall(env, node, 'malware_action', { id: row.quarantine_id, action });
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }
    const now = new Date().toISOString();
    await db.prepare('UPDATE malware_detections SET status = ?, action_at = ?, updated_at = ? WHERE id = ?').bind(String(result?.status || (action === 'restore' ? 'restored' : 'deleted')), now, now, row.id).run();
    return jsonResponse({
      ok: true,
      message: action === 'restore' ? 'File restored to the website and marked as safe.' : 'File deleted for good.',
      detection: publicMalwareRow({ ...row, status: result?.status || (action === 'restore' ? 'restored' : 'deleted'), action_at: now }),
    });
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

// ===================== Website traffic (real time) & account activity =====================
// Every request to a hosted website passes this Worker, so visits are counted here as they happen: requests, page
// views, unique visitors (hashed, never the raw IP), approximate data sent, countries and top pages. Counts are
// buffered for at most ~3 seconds per isolate and written to D1 in one batch (ctx.waitUntil), so a website never
// waits for the statistics. Account activity (last sign-in, last dashboard visit) drives the inactivity policy for
// free websites: warning email → suspension (signing in reactivates) → final warning → deletion. Paid websites and
// users with an active paid plan are never touched.
const TRAFFIC_FLUSH_MS = 3000;
const TRAFFIC_BOT_RE = /bot|crawl|spider|slurp|curl|wget|python|httpclient|okhttp|go-http|java\/|headless|lighthouse|pingdom|uptime|monitor|preview|facebookexternalhit|scan/i;
const ACTIVITY_DEFAULTS = { enabled: true, warnDays: 30, suspendDays: 37, finalWarnDays: 60, deleteDays: 67 };
let trafficTablesReady = false;
let trafficBuffer = new Map();
let trafficFlushScheduled = false;
const trafficSeenVisitors = new Map();

async function ensureTrafficTables(db) {
  if (trafficTablesReady) return;
  await db.batch([
    db.prepare(
      'CREATE TABLE IF NOT EXISTS site_traffic_daily (host TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0, page_views INTEGER NOT NULL DEFAULT 0, visitors INTEGER NOT NULL DEFAULT 0, bot_requests INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (host, day))',
    ),
    db.prepare('CREATE TABLE IF NOT EXISTS site_traffic_visitors (host TEXT NOT NULL, day TEXT NOT NULL, vh TEXT NOT NULL, PRIMARY KEY (host, day, vh))'),
    db.prepare('CREATE TABLE IF NOT EXISTS site_traffic_minute (host TEXT NOT NULL, minute TEXT NOT NULL, page_views INTEGER NOT NULL DEFAULT 0, requests INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (host, minute))'),
    db.prepare('CREATE TABLE IF NOT EXISTS site_traffic_live (host TEXT NOT NULL, vh TEXT NOT NULL, last_seen INTEGER NOT NULL, PRIMARY KEY (host, vh))'),
    db.prepare('CREATE TABLE IF NOT EXISTS site_traffic_country (host TEXT NOT NULL, day TEXT NOT NULL, country TEXT NOT NULL, page_views INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (host, day, country))'),
    db.prepare('CREATE TABLE IF NOT EXISTS site_traffic_page (host TEXT NOT NULL, day TEXT NOT NULL, path TEXT NOT NULL, page_views INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (host, day, path))'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_site_traffic_daily_day ON site_traffic_daily (day)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_site_traffic_live_seen ON site_traffic_live (last_seen)'),
    db.prepare(
      "CREATE TABLE IF NOT EXISTS user_activity (email TEXT PRIMARY KEY, last_login_at TEXT NOT NULL DEFAULT '', last_seen_at TEXT NOT NULL DEFAULT '', warned_at TEXT NOT NULL DEFAULT '', suspended_at TEXT NOT NULL DEFAULT '', final_warned_at TEXT NOT NULL DEFAULT '', deleted_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL)",
    ),
  ]);
  trafficTablesReady = true;
}

/** Hosted website hosts (e.g. shop.sitelive365.com); the main domain, www and our own hosts are not websites. */
function isHostedSiteHost(env, host) {
  if (!host || host === ADMIN_HOST || host === STATIC_MAIN_ROOT || host === `www.${STATIC_MAIN_ROOT}`) return false;
  return staticSiteDomains(env).some((d) => host !== d && host !== `www.${d}` && host.endsWith(`.${d}`));
}

async function trafficVisitorHash(env, day, ip, ua) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`fhh-visit|${String(env.ADMIN_SESSION_SECRET || '').slice(0, 16)}|${day}|${ip}|${ua}`));
  return toHex(new Uint8Array(digest)).slice(0, 20);
}

/** Adds one request to the in-memory buffer (never throws, never delays the response). */
async function recordSiteTraffic(env, ctx, request, response, host) {
  try {
    if (!env.DB || !ctx || typeof ctx.waitUntil !== 'function') return;
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    const minute = now.toISOString().slice(0, 16);
    const ua = String(request.headers.get('user-agent') || '');
    const bot = !ua || TRAFFIC_BOT_RE.test(ua);
    const type = String(response.headers.get('content-type') || '');
    const purpose = String(request.headers.get('sec-purpose') || request.headers.get('purpose') || '');
    const pageView = !bot && request.method === 'GET' && response.status >= 200 && response.status < 300 && /text\/html/i.test(type) && !/prefetch/i.test(purpose);
    const key = `${host}|${day}|${minute}`;
    let b = trafficBuffer.get(key);
    if (!b) {
      b = { host, day, minute, requests: 0, pageViews: 0, botRequests: 0, bytes: 0, visitors: new Set(), live: new Set(), countries: new Map(), pages: new Map() };
      trafficBuffer.set(key, b);
    }
    b.requests += 1;
    if (bot) b.botRequests += 1;
    b.bytes += Math.max(0, Number(response.headers.get('content-length') || 0) || 0);
    if (pageView) {
      b.pageViews += 1;
      const vh = await trafficVisitorHash(env, day, getClientIp(request), ua);
      b.live.add(vh);
      const seenKey = `${host}|${day}`;
      let seen = trafficSeenVisitors.get(seenKey);
      if (!seen) {
        seen = new Set();
        trafficSeenVisitors.set(seenKey, seen);
        if (trafficSeenVisitors.size > 500) trafficSeenVisitors.delete(trafficSeenVisitors.keys().next().value);
      }
      if (!seen.has(vh)) {
        if (seen.size < 20000) seen.add(vh);
        b.visitors.add(vh);
      }
      const country = String(request.cf?.country || request.headers.get('cf-ipcountry') || 'XX').slice(0, 2).toUpperCase();
      b.countries.set(country, (b.countries.get(country) || 0) + 1);
      let path = '/';
      try {
        path = new URL(request.url).pathname.slice(0, 200) || '/';
      } catch {
        path = '/';
      }
      b.pages.set(path, (b.pages.get(path) || 0) + 1);
    }
    if (!trafficFlushScheduled) {
      trafficFlushScheduled = true;
      ctx.waitUntil(
        new Promise((resolve) => setTimeout(resolve, TRAFFIC_FLUSH_MS))
          .then(() => flushSiteTraffic(env))
          .catch(() => undefined)
          .finally(() => {
            trafficFlushScheduled = false;
          }),
      );
    }
  } catch {
    // Statistics never affect a website
  }
}

/** Writes the buffered counts to D1 (only for hosts that are real websites). */
async function flushSiteTraffic(env) {
  const entries = [...trafficBuffer.values()];
  trafficBuffer = new Map();
  if (!entries.length) return;
  const db = env.DB;
  await ensureTrafficTables(db);
  await ensurePhpSchema(db);
  const hosts = [...new Set(entries.map((e) => e.host))];
  const known = new Set();
  const marks = hosts.map(() => '?').join(',');
  for (const r of (await db.prepare(`SELECT host FROM php_sites WHERE host IN (${marks})`).bind(...hosts).all()).results || []) known.add(r.host);
  try {
    for (const r of (await db.prepare(`SELECT host FROM static_sites WHERE host IN (${marks})`).bind(...hosts).all()).results || []) known.add(r.host);
  } catch {
    // No static websites table yet
  }
  const list = entries.filter((e) => known.has(e.host));
  if (!list.length) return;
  // 1) unique visitors of the day: INSERT OR IGNORE tells which ones are new across all isolates
  const visitorStmts = [];
  const visitorOwner = [];
  for (const e of list) {
    for (const vh of e.visitors) {
      visitorStmts.push(db.prepare('INSERT OR IGNORE INTO site_traffic_visitors (host, day, vh) VALUES (?, ?, ?)').bind(e.host, e.day, vh));
      visitorOwner.push(e);
    }
  }
  const newVisitors = new Map();
  for (let i = 0; i < visitorStmts.length; i += 50) {
    const res = await db.batch(visitorStmts.slice(i, i + 50));
    res.forEach((r, j) => {
      if (r?.meta?.changes) {
        const e = visitorOwner[i + j];
        const k = `${e.host}|${e.day}|${e.minute}`;
        newVisitors.set(k, (newVisitors.get(k) || 0) + 1);
      }
    });
  }
  // 2) counters
  const nowMs = Date.now();
  const stmts = [];
  for (const e of list) {
    const nv = newVisitors.get(`${e.host}|${e.day}|${e.minute}`) || 0;
    stmts.push(
      db
        .prepare(
          'INSERT INTO site_traffic_daily (host, day, requests, page_views, visitors, bot_requests, bytes) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(host, day) DO UPDATE SET requests = requests + excluded.requests, page_views = page_views + excluded.page_views, visitors = visitors + excluded.visitors, bot_requests = bot_requests + excluded.bot_requests, bytes = bytes + excluded.bytes',
        )
        .bind(e.host, e.day, e.requests, e.pageViews, nv, e.botRequests, e.bytes),
      db
        .prepare(
          'INSERT INTO site_traffic_minute (host, minute, page_views, requests) VALUES (?, ?, ?, ?) ON CONFLICT(host, minute) DO UPDATE SET page_views = page_views + excluded.page_views, requests = requests + excluded.requests',
        )
        .bind(e.host, e.minute, e.pageViews, e.requests),
    );
    for (const vh of e.live) {
      stmts.push(db.prepare('INSERT INTO site_traffic_live (host, vh, last_seen) VALUES (?, ?, ?) ON CONFLICT(host, vh) DO UPDATE SET last_seen = excluded.last_seen').bind(e.host, vh, nowMs));
    }
    for (const [country, n] of e.countries) {
      stmts.push(
        db
          .prepare('INSERT INTO site_traffic_country (host, day, country, page_views) VALUES (?, ?, ?, ?) ON CONFLICT(host, day, country) DO UPDATE SET page_views = page_views + excluded.page_views')
          .bind(e.host, e.day, country, n),
      );
    }
    for (const [path, n] of e.pages) {
      stmts.push(
        db
          .prepare('INSERT INTO site_traffic_page (host, day, path, page_views) VALUES (?, ?, ?, ?) ON CONFLICT(host, day, path) DO UPDATE SET page_views = page_views + excluded.page_views')
          .bind(e.host, e.day, path, n),
      );
    }
  }
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
}

/** Detailed statistics of one website (shared by the user and admin APIs). */
async function siteTrafficDetail(db, host, days) {
  const since = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const hourAgoMinute = new Date(Date.now() - 59 * 60000).toISOString().slice(0, 16);
  const [daily, minutes, live, countries, pages] = await Promise.all([
    db.prepare('SELECT day, requests, page_views, visitors, bot_requests, bytes FROM site_traffic_daily WHERE host = ? AND day >= ? ORDER BY day').bind(host, since).all(),
    db.prepare('SELECT minute, page_views, requests FROM site_traffic_minute WHERE host = ? AND minute >= ? ORDER BY minute').bind(host, hourAgoMinute).all(),
    db.prepare('SELECT COUNT(*) AS n FROM site_traffic_live WHERE host = ? AND last_seen > ?').bind(host, Date.now() - 5 * 60000).first(),
    db.prepare('SELECT country, SUM(page_views) AS views FROM site_traffic_country WHERE host = ? AND day >= ? GROUP BY country ORDER BY views DESC LIMIT 10').bind(host, since).all(),
    db.prepare('SELECT path, SUM(page_views) AS views FROM site_traffic_page WHERE host = ? AND day >= ? GROUP BY path ORDER BY views DESC LIMIT 10').bind(host, since).all(),
  ]);
  const byDay = new Map((daily.results || []).map((r) => [r.day, r]));
  const series = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    const r = byDay.get(d) || {};
    series.push({ day: d, pageViews: Number(r.page_views || 0), visitors: Number(r.visitors || 0), requests: Number(r.requests || 0), botRequests: Number(r.bot_requests || 0), bytes: Number(r.bytes || 0) });
  }
  const byMinute = new Map((minutes.results || []).map((r) => [r.minute, r]));
  const lastHour = [];
  for (let i = 59; i >= 0; i -= 1) {
    const m = new Date(Date.now() - i * 60000).toISOString().slice(0, 16);
    lastHour.push({ minute: m, pageViews: Number(byMinute.get(m)?.page_views || 0) });
  }
  const sum = (k) => series.reduce((a, s) => a + s[k], 0);
  const t = series.find((s) => s.day === today) || { pageViews: 0, visitors: 0, requests: 0, bytes: 0 };
  return {
    host,
    days,
    onlineNow: Number(live?.n || 0),
    today: { pageViews: t.pageViews, visitors: t.visitors, requests: t.requests, bytes: t.bytes },
    totals: { pageViews: sum('pageViews'), visitors: sum('visitors'), requests: sum('requests'), bytes: sum('bytes'), botRequests: sum('botRequests') },
    series,
    lastHour,
    topCountries: (countries.results || []).map((r) => ({ country: r.country, pageViews: Number(r.views || 0) })),
    topPages: (pages.results || []).map((r) => ({ path: r.path, pageViews: Number(r.views || 0) })),
    updatedAt: new Date().toISOString(),
  };
}

function clampDays(v) {
  const n = Number(v);
  return [7, 30, 90].includes(n) ? n : 30;
}

// ---------- account activity & inactivity policy ----------
async function getActivitySettings(db) {
  const s = (await getKvJson(db, 'inactivity_settings').catch(() => null)) || {};
  const out = { ...ACTIVITY_DEFAULTS };
  if (typeof s.enabled === 'boolean') out.enabled = s.enabled;
  for (const k of ['warnDays', 'suspendDays', 'finalWarnDays', 'deleteDays']) {
    const n = Math.round(Number(s[k]));
    if (Number.isFinite(n) && n >= 7 && n <= 730) out[k] = n;
  }
  if (!(out.warnDays < out.suspendDays && out.suspendDays < out.finalWarnDays && out.finalWarnDays < out.deleteDays)) {
    return { ...ACTIVITY_DEFAULTS, enabled: out.enabled };
  }
  return out;
}

/** Marks the user active (sign-in or dashboard visit). Reactivates websites paused for inactivity. */
async function touchUserActivity(env, email, kind) {
  try {
    const db = env.DB;
    if (!db || !email) return;
    await ensureTrafficTables(db);
    const now = new Date().toISOString();
    const hourAgo = new Date(Date.now() - 3600000).toISOString();
    const row = await db.prepare('SELECT * FROM user_activity WHERE email = ?').bind(email).first();
    const pending = row && (row.warned_at || row.suspended_at || row.final_warned_at);
    if (kind === 'seen' && row && !pending && row.last_seen_at > hourAgo) return; // at most one write per hour
    await db
      .prepare(
        `INSERT INTO user_activity (email, last_login_at, last_seen_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET ${kind === 'login' ? 'last_login_at = excluded.last_login_at,' : ''} last_seen_at = excluded.last_seen_at, warned_at = '', suspended_at = '', final_warned_at = '', updated_at = excluded.updated_at`,
      )
      .bind(email, kind === 'login' ? now : '', now, now)
      .run();
    if (row?.suspended_at || pending) {
      await ensurePhpSchema(db);
      await db.prepare("UPDATE php_sites SET status = 'active', status_reason = '', updated_at = ? WHERE email = ? AND status = 'inactive'").bind(now, email).run();
    }
  } catch {
    // Activity tracking never affects the request
  }
}

function activityEmailHtml(title, color, body, cta) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"></head>
<body bgcolor="#eef2f7" style="margin:0;background:#eef2f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#eef2f7"><tr><td align="center" style="padding:24px 10px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px">
<tr><td style="padding:0 6px 12px;font-size:16px;font-weight:800;color:#0f172a">Free Hosting Hub</td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;overflow:hidden">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td bgcolor="${color}" style="background:${color};padding:24px 26px;color:#ffffff;font-size:22px;line-height:28px;font-weight:800">${title}</td></tr>
<tr><td style="padding:22px 26px;font-size:15px;line-height:23px;color:#1e293b">${body}
<p style="margin:20px 0 0"><a href="${cta}" style="display:inline-block;background:#4338ca;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:10px">Sign in to your dashboard</a></p>
<p style="margin:16px 0 0;font-size:13px;color:#475569">Free websites stay active as long as you sign in at least once every few weeks. Paid plans are never paused for inactivity.</p>
</td></tr></table></td></tr></table></td></tr></table></body></html>`;
}

async function sendActivityEmail(env, db, email, kind, sites, dates) {
  if (!hasEmailProvider(env)) return;
  const settings = (await getKvJson(db, 'site_settings').catch(() => null)) || {};
  const e = escapeHtml;
  const list = `<ul style="margin:10px 0 0;padding-left:18px">${sites.slice(0, 20).map((s) => `<li><b>${e(s)}</b></li>`).join('')}</ul>`;
  const cta = `https://${STATIC_MAIN_ROOT}/login/`;
  const fmtDay = (iso) => new Date(iso).toUTCString().slice(5, 16);
  const map = {
    warn: [
      'Your free website will be paused soon',
      '#b45309',
      `<p style="margin:0">We have not seen you in your dashboard for a while. To keep free hosting fair, inactive free websites are paused. Sign in before <b>${e(fmtDay(dates.suspendOn))}</b> to keep these websites online:</p>${list}`,
      'Action needed: sign in to keep your free website online',
    ],
    suspend: [
      'Your free website is paused',
      '#b91c1c',
      `<p style="margin:0">Because your account was inactive, these free websites are paused. Your files and databases are safe. <b>Sign in to reactivate them instantly.</b> If you do not sign in before <b>${e(fmtDay(dates.deleteOn))}</b>, they will be deleted.</p>${list}`,
      'Your free website is paused: sign in to reactivate',
    ],
    final: [
      'Final notice: your free website will be deleted',
      '#7f1d1d',
      `<p style="margin:0">These paused free websites, with all their files and databases, will be <b>deleted on ${e(fmtDay(dates.deleteOn))}</b>. Sign in now to reactivate them and keep everything.</p>${list}`,
      'Final notice: sign in to keep your website',
    ],
    deleted: [
      'Your inactive free website was deleted',
      '#334155',
      `<p style="margin:0">After a long period of inactivity these free websites and their files and databases were deleted:</p>${list}<p style="margin:12px 0 0">You can create a new website at any time from your dashboard.</p>`,
      'Your inactive free website was deleted',
    ],
  };
  const [title, color, body, subject] = map[kind];
  const text = `${title}\n\n${sites.join('\n')}\n\nSign in: ${cta}`;
  await sendTransactionalEmail(env, settings, { to: email, toName: email.split('@')[0], subject, html: activityEmailHtml(title, color, body, cta), text }).catch(() => undefined);
}

/** Cron (at most hourly): applies the inactivity policy to free websites. */
async function runInactivityJob(env, { force = false } = {}) {
  const db = env.DB;
  if (!db) return { checked: 0 };
  await ensureD1Schema(db);
  await ensurePhpSchema(db);
  await ensureBillingSchema(db);
  await ensureTrafficTables(db);
  if (!force) {
    const last = await getKvJson(db, 'inactivity_job_at').catch(() => null);
    if (last?.at && Date.now() - new Date(last.at).getTime() < 55 * 60000) return { skipped: true };
  }
  await setKvJson(db, 'inactivity_job_at', { at: new Date().toISOString() });
  const cfg = await getActivitySettings(db);
  // Old data: live visitors > 1 h, minutes > 2 days, visitors / countries / pages > 95 days, daily totals > 400 days.
  const dayAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  await db
    .batch([
      db.prepare('DELETE FROM site_traffic_live WHERE last_seen < ?').bind(Date.now() - 3600000),
      db.prepare('DELETE FROM site_traffic_minute WHERE minute < ?').bind(new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 16)),
      db.prepare('DELETE FROM site_traffic_visitors WHERE day < ?').bind(dayAgo(95)),
      db.prepare('DELETE FROM site_traffic_country WHERE day < ?').bind(dayAgo(95)),
      db.prepare('DELETE FROM site_traffic_page WHERE day < ?').bind(dayAgo(95)),
      db.prepare('DELETE FROM site_traffic_daily WHERE day < ?').bind(dayAgo(400)),
    ])
    .catch(() => undefined);
  if (!cfg.enabled) return { checked: 0, disabled: true };
  const nowIso = new Date().toISOString();
  const owners = (await db.prepare("SELECT DISTINCT email FROM php_sites WHERE plan = 'free' AND status IN ('active', 'inactive')").all()).results || [];
  const result = { checked: 0, warned: 0, suspended: 0, finalWarned: 0, deleted: 0 };
  for (const { email } of owners) {
    result.checked += 1;
    const paid = await db.prepare("SELECT id FROM billing_subscriptions WHERE email = ? AND status = 'active' AND expires_at > ? LIMIT 1").bind(email, nowIso).first();
    if (paid) continue;
    let act = await db.prepare('SELECT * FROM user_activity WHERE email = ?').bind(email).first();
    if (!act) {
      // Clock starts now for accounts without any recorded activity (no surprise suspensions).
      await db.prepare('INSERT OR IGNORE INTO user_activity (email, last_seen_at, updated_at) VALUES (?, ?, ?)').bind(email, nowIso, nowIso).run();
      continue;
    }
    const lastActive = [act.last_login_at, act.last_seen_at].filter(Boolean).sort().pop() || act.updated_at;
    const idleDays = (Date.now() - new Date(lastActive).getTime()) / 86400000;
    const sites = (await db.prepare("SELECT * FROM php_sites WHERE email = ? AND plan = 'free' AND status IN ('active', 'inactive')").bind(email).all()).results || [];
    if (!sites.length) continue;
    const hosts = sites.map((s) => s.host);
    const suspendOn = new Date(new Date(lastActive).getTime() + cfg.suspendDays * 86400000).toISOString();
    const deleteOn = new Date(new Date(lastActive).getTime() + cfg.deleteDays * 86400000).toISOString();
    const sinceIso = (iso) => (iso ? (Date.now() - new Date(iso).getTime()) / 86400000 : 0);
    if (idleDays >= cfg.deleteDays && act.suspended_at && act.final_warned_at && sinceIso(act.final_warned_at) >= 6) {
      const removed = [];
      for (const s of sites) {
        try {
          await deletePhpSiteCompletely(env, s);
          removed.push(s.host);
        } catch {
          // Retried on the next run
        }
      }
      if (removed.length) {
        await db.prepare("UPDATE user_activity SET deleted_at = ?, warned_at = '', suspended_at = '', final_warned_at = '', updated_at = ? WHERE email = ?").bind(nowIso, nowIso, email).run();
        await sendActivityEmail(env, db, email, 'deleted', removed, { suspendOn, deleteOn });
        result.deleted += removed.length;
      }
    } else if (idleDays >= cfg.finalWarnDays && act.suspended_at && !act.final_warned_at) {
      const del = new Date(Math.max(new Date(deleteOn).getTime(), Date.now() + 7 * 86400000)).toISOString();
      await db.prepare('UPDATE user_activity SET final_warned_at = ?, updated_at = ? WHERE email = ?').bind(nowIso, nowIso, email).run();
      await sendActivityEmail(env, db, email, 'final', hosts, { suspendOn, deleteOn: del });
      result.finalWarned += 1;
    } else if (idleDays >= cfg.suspendDays && act.warned_at && !act.suspended_at && sinceIso(act.warned_at) >= 6) {
      await db.prepare("UPDATE php_sites SET status = 'inactive', status_reason = 'Paused for inactivity', updated_at = ? WHERE email = ? AND plan = 'free' AND status = 'active'").bind(nowIso, email).run();
      await db.prepare('UPDATE user_activity SET suspended_at = ?, updated_at = ? WHERE email = ?').bind(nowIso, nowIso, email).run();
      const del = new Date(Math.max(new Date(deleteOn).getTime(), Date.now() + (cfg.deleteDays - cfg.suspendDays) * 86400000)).toISOString();
      await sendActivityEmail(env, db, email, 'suspend', hosts, { suspendOn, deleteOn: del });
      result.suspended += 1;
    } else if (idleDays >= cfg.warnDays && !act.warned_at) {
      const sus = new Date(Math.max(new Date(suspendOn).getTime(), Date.now() + 7 * 86400000)).toISOString();
      await db.prepare('UPDATE user_activity SET warned_at = ?, updated_at = ? WHERE email = ?').bind(nowIso, nowIso, email).run();
      await sendActivityEmail(env, db, email, 'warn', hosts, { suspendOn: sus, deleteOn });
      result.warned += 1;
    }
  }
  return result;
}

/** One user's activity summary (dashboard + admin). */
async function userActivitySummary(db, email, cfg) {
  const act = await db.prepare('SELECT * FROM user_activity WHERE email = ?').bind(email).first();
  const nowIso = new Date().toISOString();
  const paid = await db.prepare("SELECT id FROM billing_subscriptions WHERE email = ? AND status = 'active' AND expires_at > ? LIMIT 1").bind(email, nowIso).first().catch(() => null);
  const freeSites = (await db.prepare("SELECT host, status FROM php_sites WHERE email = ? AND plan = 'free' AND status IN ('active', 'inactive')").bind(email).all()).results || [];
  const lastActive = act ? [act.last_login_at, act.last_seen_at].filter(Boolean).sort().pop() || act.updated_at : '';
  const base = lastActive ? new Date(lastActive).getTime() : Date.now();
  let state = 'active';
  if (paid) state = 'exempt';
  else if (!freeSites.length) state = 'no-free-sites';
  else if (act?.suspended_at) state = 'paused';
  else if (act?.warned_at) state = 'warned';
  return {
    email,
    lastLoginAt: act?.last_login_at || '',
    lastSeenAt: act?.last_seen_at || '',
    lastActiveAt: lastActive,
    idleDays: lastActive ? Math.floor((Date.now() - base) / 86400000) : 0,
    state,
    warnedAt: act?.warned_at || '',
    pausedAt: act?.suspended_at || '',
    finalWarnedAt: act?.final_warned_at || '',
    deletedAt: act?.deleted_at || '',
    warnOn: new Date(base + cfg.warnDays * 86400000).toISOString(),
    pauseOn: new Date(base + cfg.suspendDays * 86400000).toISOString(),
    deleteOn: new Date(base + cfg.deleteDays * 86400000).toISOString(),
    freeSites: freeSites.map((s) => ({ host: s.host, status: s.status })),
    paidPlan: Boolean(paid),
  };
}

/** Signed-in user from the session cookie (same checks as the other user APIs). */
async function trafficSessionUser(request, env) {
  const payload = await readUserSessionPayload(request, env);
  if (!payload) return null;
  await ensureD1Schema(env.DB);
  const user = await env.DB.prepare('SELECT email, password_hash, status FROM auth_users WHERE email = ?').bind(String(payload.email).toLowerCase()).first();
  if (!user || user.status === 'suspended' || !(await sessionMatchesUser(payload, user))) return null;
  return user.email;
}

/** GET /api/account/traffic?host=&days=  ·  GET /api/account/activity */
async function handleAccountTrafficApi(request, env, url) {
  if (request.method !== 'GET') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  if (!env.DB) return jsonResponse({ ok: false, error: 'Database is not connected.' }, 503);
  const email = await trafficSessionUser(request, env);
  if (!email) return jsonResponse({ ok: false, error: 'Please sign in again.' }, 401);
  const db = env.DB;
  await ensurePhpSchema(db);
  await ensureBillingSchema(db);
  await ensureTrafficTables(db);
  const limited = await enforceRateLimits(db, [{ bucket: `traffic:${email}`, limit: 240, windowSeconds: 600 }]);
  if (limited) return limited;
  if (url.pathname === '/api/account/activity') {
    const cfg = await getActivitySettings(db);
    return jsonResponse({ ok: true, policy: cfg, activity: await userActivitySummary(db, email, cfg) });
  }
  const sites = (await db.prepare("SELECT id, host, status, plan FROM php_sites WHERE email = ? AND status != 'failed' ORDER BY created_at").bind(email).all()).results || [];
  let statics = [];
  try {
    statics = (await db.prepare("SELECT id, host, status FROM static_sites WHERE email = ? ORDER BY created_at").bind(email).all()).results || [];
  } catch {
    statics = [];
  }
  const all = [...sites.map((s) => ({ id: s.id, host: s.host, status: s.status, plan: s.plan || 'free' })), ...statics.map((s) => ({ id: s.id, host: s.host, status: s.status, plan: 'static' }))];
  const want = String(url.searchParams.get('host') || '').toLowerCase();
  const pick = all.find((s) => s.host === want) || all[0];
  if (!pick) return jsonResponse({ ok: true, sites: [], detail: null });
  const days = clampDays(url.searchParams.get('days'));
  // Overview of every website of this user (today + 30 days + online now).
  const hosts = all.map((s) => s.host);
  const marks = hosts.map(() => '?').join(',');
  const since30 = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const agg = new Map(((await db.prepare(`SELECT host, SUM(page_views) AS pv, SUM(visitors) AS uv, SUM(CASE WHEN day = ? THEN page_views ELSE 0 END) AS pv_today, SUM(CASE WHEN day = ? THEN visitors ELSE 0 END) AS uv_today FROM site_traffic_daily WHERE host IN (${marks}) AND day >= ? GROUP BY host`).bind(today, today, ...hosts, since30).all()).results || []).map((r) => [r.host, r]));
  const online = new Map(((await db.prepare(`SELECT host, COUNT(*) AS n FROM site_traffic_live WHERE host IN (${marks}) AND last_seen > ? GROUP BY host`).bind(...hosts, Date.now() - 5 * 60000).all()).results || []).map((r) => [r.host, Number(r.n || 0)]));
  return jsonResponse({
    ok: true,
    sites: all.map((s) => {
      const a = agg.get(s.host) || {};
      return { ...s, pageViews30: Number(a.pv || 0), visitors30: Number(a.uv || 0), pageViewsToday: Number(a.pv_today || 0), visitorsToday: Number(a.uv_today || 0), onlineNow: online.get(s.host) || 0 };
    }),
    detail: await siteTrafficDetail(db, pick.host, days),
  });
}

/** Admin (setup host): GET /api/admin/traffic, GET /api/admin/activity, POST /api/admin/activity/settings|user|run */
async function handleAdminTrafficApi(request, env, url) {
  if (!(await verifyAdminCookie(request, env))) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  const db = env.DB;
  if (!db) return jsonResponse({ ok: false, error: 'Database is not connected.' }, 503);
  await ensureD1Schema(db);
  await ensurePhpSchema(db);
  await ensureBillingSchema(db);
  await ensureTrafficTables(db);

  if (url.pathname === '/api/admin/traffic' && request.method === 'GET') {
    const days = clampDays(url.searchParams.get('days'));
    const host = String(url.searchParams.get('host') || '').toLowerCase();
    if (host) return jsonResponse({ ok: true, detail: await siteTrafficDetail(db, host, days) });
    const email = String(url.searchParams.get('email') || '').toLowerCase();
    const since = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    const sites = (await db.prepare(`SELECT id, host, email, status, plan, created_at FROM php_sites WHERE status != 'failed'${email ? ' AND email = ?' : ''}`).bind(...(email ? [email] : [])).all()).results || [];
    const agg = new Map(((await db.prepare("SELECT host, SUM(page_views) AS pv, SUM(visitors) AS uv, SUM(requests) AS rq, SUM(bytes) AS bt, SUM(bot_requests) AS bots, SUM(CASE WHEN day = ? THEN page_views ELSE 0 END) AS pv_today, SUM(CASE WHEN day = ? THEN visitors ELSE 0 END) AS uv_today FROM site_traffic_daily WHERE day >= ? GROUP BY host").bind(today, today, since).all()).results || []).map((r) => [r.host, r]));
    const online = new Map(((await db.prepare('SELECT host, COUNT(*) AS n FROM site_traffic_live WHERE last_seen > ? GROUP BY host').bind(Date.now() - 5 * 60000).all()).results || []).map((r) => [r.host, Number(r.n || 0)]));
    const series = new Map(((await db.prepare('SELECT day, SUM(page_views) AS pv, SUM(visitors) AS uv, SUM(requests) AS rq FROM site_traffic_daily WHERE day >= ? GROUP BY day').bind(since).all()).results || []).map((r) => [r.day, r]));
    const hourAgoMinute = new Date(Date.now() - 59 * 60000).toISOString().slice(0, 16);
    const minutes = new Map(((await db.prepare('SELECT minute, SUM(page_views) AS pv FROM site_traffic_minute WHERE minute >= ? GROUP BY minute').bind(hourAgoMinute).all()).results || []).map((r) => [r.minute, Number(r.pv || 0)]));
    const rows = sites
      .map((s) => {
        const a = agg.get(s.host) || {};
        return { id: s.id, host: s.host, email: s.email, status: s.status, plan: s.plan || 'free', createdAt: s.created_at, pageViews: Number(a.pv || 0), visitors: Number(a.uv || 0), requests: Number(a.rq || 0), bytes: Number(a.bt || 0), botRequests: Number(a.bots || 0), pageViewsToday: Number(a.pv_today || 0), visitorsToday: Number(a.uv_today || 0), onlineNow: online.get(s.host) || 0 };
      })
      .sort((a, b) => b.onlineNow - a.onlineNow || b.pageViewsToday - a.pageViewsToday || b.pageViews - a.pageViews);
    const daySeries = [];
    for (let i = days - 1; i >= 0; i -= 1) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      const r = series.get(d) || {};
      daySeries.push({ day: d, pageViews: Number(r.pv || 0), visitors: Number(r.uv || 0), requests: Number(r.rq || 0) });
    }
    const lastHour = [];
    for (let i = 59; i >= 0; i -= 1) {
      const m = new Date(Date.now() - i * 60000).toISOString().slice(0, 16);
      lastHour.push({ minute: m, pageViews: minutes.get(m) || 0 });
    }
    const totals = rows.reduce((t, r) => ({ pageViews: t.pageViews + r.pageViews, visitors: t.visitors + r.visitors, requests: t.requests + r.requests, bytes: t.bytes + r.bytes, pageViewsToday: t.pageViewsToday + r.pageViewsToday, visitorsToday: t.visitorsToday + r.visitorsToday, onlineNow: t.onlineNow + r.onlineNow }), { pageViews: 0, visitors: 0, requests: 0, bytes: 0, pageViewsToday: 0, visitorsToday: 0, onlineNow: 0 });
    return jsonResponse({ ok: true, days, totals, series: email ? undefined : daySeries, lastHour: email ? undefined : lastHour, sites: rows, updatedAt: new Date().toISOString() });
  }

  if (url.pathname === '/api/admin/activity' && request.method === 'GET') {
    const cfg = await getActivitySettings(db);
    const email = String(url.searchParams.get('email') || '').toLowerCase();
    if (email) return jsonResponse({ ok: true, policy: cfg, activity: await userActivitySummary(db, email, cfg) });
    const owners = (await db.prepare("SELECT email, COUNT(*) AS sites, SUM(CASE WHEN plan = 'free' THEN 1 ELSE 0 END) AS free_sites, SUM(CASE WHEN status = 'inactive' THEN 1 ELSE 0 END) AS paused FROM php_sites WHERE status != 'failed' GROUP BY email").all()).results || [];
    const users = (await db.prepare('SELECT email, name, created_at FROM auth_users').all()).results || [];
    const acts = new Map(((await db.prepare('SELECT * FROM user_activity').all()).results || []).map((a) => [a.email, a]));
    const paid = new Set(((await db.prepare("SELECT DISTINCT email FROM billing_subscriptions WHERE status = 'active' AND expires_at > ?").bind(new Date().toISOString()).all()).results || []).map((r) => r.email));
    const siteMap = new Map(owners.map((o) => [o.email, o]));
    const emails = new Set([...users.map((u) => u.email), ...owners.map((o) => o.email)]);
    const nameOf = new Map(users.map((u) => [u.email, u]));
    const list = [...emails].map((em) => {
      const a = acts.get(em);
      const o = siteMap.get(em) || {};
      const lastActive = a ? [a.last_login_at, a.last_seen_at].filter(Boolean).sort().pop() || a.updated_at : '';
      const idle = lastActive ? Math.floor((Date.now() - new Date(lastActive).getTime()) / 86400000) : null;
      let state = 'active';
      if (paid.has(em)) state = 'exempt';
      else if (!Number(o.free_sites || 0)) state = 'no-free-sites';
      else if (a?.suspended_at) state = 'paused';
      else if (a?.warned_at) state = 'warned';
      const base = lastActive ? new Date(lastActive).getTime() : Date.now();
      return {
        email: em,
        name: nameOf.get(em)?.name || '',
        registeredAt: nameOf.get(em)?.created_at || '',
        lastLoginAt: a?.last_login_at || '',
        lastSeenAt: a?.last_seen_at || '',
        lastActiveAt: lastActive,
        idleDays: idle,
        state,
        sites: Number(o.sites || 0),
        freeSites: Number(o.free_sites || 0),
        pausedSites: Number(o.paused || 0),
        pauseOn: state === 'active' || state === 'warned' ? new Date(base + cfg.suspendDays * 86400000).toISOString() : '',
        deleteOn: state === 'paused' ? new Date(base + cfg.deleteDays * 86400000).toISOString() : '',
      };
    });
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const filter = String(url.searchParams.get('state') || '');
    const filtered = list
      .filter((u) => (!q || u.email.includes(q) || u.name.toLowerCase().includes(q)) && (!filter || u.state === filter))
      .sort((a, b) => (b.idleDays ?? -1) - (a.idleDays ?? -1));
    const counts = list.reduce((c, u) => ({ ...c, [u.state]: (c[u.state] || 0) + 1 }), {});
    const dayAgo = new Date(Date.now() - 86400000).toISOString();
    const active24h = list.filter((u) => u.lastActiveAt && u.lastActiveAt >= dayAgo).length;
    const lastJob = (await getKvJson(db, 'inactivity_job_at').catch(() => null))?.at || '';
    return jsonResponse({ ok: true, policy: cfg, counts: { ...counts, total: list.length, active24h }, lastJobAt: lastJob, users: filtered.slice(0, 500) });
  }

  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid request payload.' }, 400);
  }
  if (url.pathname === '/api/admin/activity/settings') {
    const next = {
      enabled: Boolean(body.enabled),
      warnDays: Math.round(Number(body.warnDays)),
      suspendDays: Math.round(Number(body.suspendDays)),
      finalWarnDays: Math.round(Number(body.finalWarnDays)),
      deleteDays: Math.round(Number(body.deleteDays)),
    };
    const vals = [next.warnDays, next.suspendDays, next.finalWarnDays, next.deleteDays];
    if (vals.some((n) => !Number.isFinite(n) || n < 7 || n > 730) || !(next.warnDays < next.suspendDays && next.suspendDays < next.finalWarnDays && next.finalWarnDays < next.deleteDays)) {
      return jsonResponse({ ok: false, error: 'Days must be 7–730 and in order: warning < pause < final warning < delete.' }, 400);
    }
    if (next.suspendDays - next.warnDays < 3 || next.deleteDays - next.finalWarnDays < 3) {
      return jsonResponse({ ok: false, error: 'Give users at least 3 days between each warning and the next step.' }, 400);
    }
    await setKvJson(db, 'inactivity_settings', next);
    return jsonResponse({ ok: true, policy: next, message: 'Inactivity policy saved.' });
  }
  if (url.pathname === '/api/admin/activity/user') {
    const email = String(body.email || '').trim().toLowerCase();
    if (!email || email.length > 190) return jsonResponse({ ok: false, error: 'Email is required.' }, 400);
    if (body.action !== 'mark-active') return jsonResponse({ ok: false, error: 'Unknown action.' }, 400);
    const now = new Date().toISOString();
    await db
      .prepare("INSERT INTO user_activity (email, last_seen_at, updated_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET last_seen_at = excluded.last_seen_at, warned_at = '', suspended_at = '', final_warned_at = '', updated_at = excluded.updated_at")
      .bind(email, now, now)
      .run();
    await db.prepare("UPDATE php_sites SET status = 'active', status_reason = '', updated_at = ? WHERE email = ? AND status = 'inactive'").bind(now, email).run();
    return jsonResponse({ ok: true, message: `${email} marked active. Paused websites are online again.` });
  }
  if (url.pathname === '/api/admin/activity/run') {
    const res = await runInactivityJob(env, { force: true });
    return jsonResponse({ ok: true, result: res, message: `Checked ${res.checked || 0} users: ${res.warned || 0} warned, ${res.suspended || 0} paused, ${res.finalWarned || 0} final notices, ${res.deleted || 0} websites deleted.` });
  }
  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

/** Page shown for a free website paused for inactivity. */
function inactiveSitePage(host) {
  return new Response(
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Website paused</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#eef2ff,#f8fafc);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;padding:20px;box-sizing:border-box}
.c{max-width:520px;width:100%;background:#fff;border:1px solid #e2e8f0;border-radius:22px;padding:34px 28px;text-align:center;box-shadow:0 20px 50px -20px rgba(15,23,42,.25)}
.i{width:58px;height:58px;border-radius:18px;background:#fef3c7;color:#b45309;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;font-size:28px}
h1{font-size:24px;margin:0 0 8px}p{color:#475569;line-height:1.6;margin:0 0 18px}a{display:inline-block;background:#4338ca;color:#fff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:12px}small{display:block;margin-top:18px;color:#94a3b8}</style></head>
<body><div class="c"><div class="i">⏸</div><h1>This website is paused</h1><p><b>${escapeHtml(host)}</b> was paused because its owner has not signed in for a while. The owner can reactivate it instantly by signing in.</p><a href="https://${STATIC_MAIN_ROOT}/login/" rel="nofollow">Owner? Sign in to reactivate</a><small>Hosted on Free Hosting Hub</small></div></body></html>`,
    { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '3600', 'x-robots-tag': 'noindex' } },
  );
}

/** Wraps the Worker's fetch: paused-site page, traffic counting and account activity (all additive). */
async function fetchWithTrafficAndActivity(originalFetch, self, request, env, ctx) {
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  const siteHost = isHostedSiteHost(env, host);
  if (siteHost && env.DB) {
    try {
      await ensurePhpSchema(env.DB);
      const row = await env.DB.prepare('SELECT status FROM php_sites WHERE host = ?').bind(host).first();
      if (row?.status === 'inactive') {
        const page = inactiveSitePage(host);
        await recordSiteTraffic(env, ctx, request, page, host);
        return page;
      }
    } catch {
      // Fall through to the normal handler
    }
  }
  const response = await originalFetch.call(self, request, env, ctx);
  try {
    if (siteHost) {
      await recordSiteTraffic(env, ctx, request, response, host);
    } else if (url.pathname === '/api/auth/session' && request.method === 'GET' && response.ok && ctx?.waitUntil) {
      const data = await response.clone().json().catch(() => null);
      const email = data?.authenticated && data?.user?.email ? String(data.user.email).toLowerCase() : '';
      if (email) ctx.waitUntil(touchUserActivity(env, email, 'seen'));
    } else if (LOGIN_HISTORY_PATHS.has(url.pathname) && ctx?.waitUntil) {
      const token = loginTokenFromResponse(response);
      if (token) {
        const payload = await verifyTokenWithKey(token, await getUserSigningKey(env));
        if (payload?.email && !payload.purpose) ctx.waitUntil(touchUserActivity(env, String(payload.email).toLowerCase(), 'login'));
      }
    }
  } catch {
    // Never affects the response
  }
  return response;
}

// ===================== Website backups, custom domains for PHP websites, real overview data =====================
// Backups: the hosting node keeps them (/backup/fhh/<user>, helper fhh-backup.py): files of public_html + every MySQL
// database. Free accounts: manual backups, newest 2 kept. Paid accounts: automatic daily backups (7 kept) + 3 manual.
// Downloads use a link signed with the node's API secret (valid 10 minutes) and go straight from the node.
// Custom domains: Cloudflare for SaaS custom hostname (custom origin = the website's own *.sitelive365.com host) +
// the domain as a web alias on the node. Only with CF_SAAS_ZONE_ID + CF_SAAS_API_TOKEN configured.
const PHP_MAX_CUSTOM_DOMAINS_PER_SITE = 1; // Hestia package WEB_ALIASES = 1
let phpDomainsReady = false;

async function ensurePhpDomainsTable(db) {
  if (phpDomainsReady) return;
  await db.batch([
    db.prepare(
      "CREATE TABLE IF NOT EXISTS php_site_domains (hostname TEXT PRIMARY KEY, site_id TEXT NOT NULL, site_host TEXT NOT NULL, email TEXT NOT NULL, cf_id TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', verification_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    ),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_php_site_domains_site ON php_site_domains (site_id)'),
  ]);
  phpDomainsReady = true;
}

function publicPhpDomain(row) {
  let v = {};
  try {
    v = JSON.parse(row.verification_json || '{}') || {};
  } catch {
    v = {};
  }
  return {
    hostname: row.hostname,
    siteId: row.site_id,
    siteHost: row.site_host,
    status: row.status,
    cnameName: row.hostname,
    cnameTarget: row.site_host,
    ownershipTxtName: v.ownershipTxtName || '',
    ownershipTxtValue: v.ownershipTxtValue || '',
    sslStatus: v.sslStatus || '',
    hostnameStatus: v.hostnameStatus || '',
    errors: Array.isArray(v.errors) ? v.errors : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Signed one-time-ish download link (10 minutes) served directly by the node. */
async function backupDownloadUrl(env, node, user, id) {
  const secret = await decryptSecretValue(env, node.api_secret_enc);
  if (!node.api_url || !secret) throw new Error('This server is not connected.');
  const exp = String(Math.floor(Date.now() / 1000) + 600);
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`dl|${user}|${id}|${exp}`))));
  const origin = new URL(node.api_url).origin;
  return `${origin}/_fhh/dl?u=${encodeURIComponent(user)}&id=${encodeURIComponent(id)}&exp=${exp}&sig=${sig}`;
}

/** Shared backup actions for one website row (used by the user API and the admin API). */
async function backupAction(env, site, node, action, body) {
  if (action === 'list') {
    const r = await nodeApiCall(env, node, 'backup_list', { user: site.hestia_user });
    return { ok: true, site: { id: site.id, host: site.host, plan: site.plan || 'free' }, ...r };
  }
  if (action === 'create') {
    await nodeApiCall(env, node, 'backup_create', { user: site.hestia_user });
    return { ok: true, message: 'Backup started. It appears in the list in a minute.' };
  }
  const id = String(body.id || '');
  if (!/^[0-9]{8}-[0-9]{6}$/.test(id)) return { ok: false, status: 400, error: 'Invalid backup.' };
  if (action === 'restore') {
    const what = String(body.what || '');
    if (!['files', 'databases', 'all'].includes(what)) return { ok: false, status: 400, error: 'Choose what to restore.' };
    await nodeApiCall(env, node, 'backup_restore', { user: site.hestia_user, id, what });
    return { ok: true, message: 'Restore started. Your website is put back to this backup in a minute.' };
  }
  if (action === 'delete') {
    await nodeApiCall(env, node, 'backup_delete', { user: site.hestia_user, id });
    return { ok: true, message: 'Backup deleted.' };
  }
  if (action === 'download') {
    return { ok: true, url: await backupDownloadUrl(env, node, site.hestia_user, id) };
  }
  return { ok: false, status: 404, error: 'Not found' };
}

/** User: /api/php/backups/{list,create,restore,delete,download}  ·  /api/php/domains/{list,add,check,remove} */
async function handlePhpBackupsDomainsApi(request, env, url) {
  if (!env.DB) return jsonResponse({ ok: false, error: 'Database unavailable.' }, 503);
  await ensureD1Schema(env.DB);
  const email = await requireStaticSiteUser(request, env);
  if (!email) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  const db = env.DB;
  await ensurePhpSchema(db);
  await ensureBillingSchema(db);
  await ensurePhpDomainsTable(db);
  let body = {};
  if (request.method === 'POST') {
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid request payload.' }, 400);
    }
  } else if (request.method !== 'GET') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  }
  const siteId = String(body.siteId || url.searchParams.get('siteId') || '');
  const [, , , group, action] = url.pathname.split('/'); // '', 'api', 'php', <group>, <action>
  const writeAction = action !== 'list';
  if (writeAction && request.method !== 'POST') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);

  if (group === 'domains' && (action === 'check' || action === 'remove')) {
    const hostname = String(body.hostname || '').trim().toLowerCase();
    const row = await db.prepare('SELECT * FROM php_site_domains WHERE hostname = ? AND email = ?').bind(hostname, email).first();
    if (!row) return jsonResponse({ ok: false, error: 'Domain not found.' }, 404);
    const site = await db.prepare('SELECT * FROM php_sites WHERE id = ?').bind(row.site_id).first();
    const node = site ? await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(site.node_id).first() : null;
    if (action === 'remove') {
      if (row.cf_id && staticCustomDomainsEnabled(env)) {
        await cfSaasRequest(env, 'DELETE', `/${encodeURIComponent(row.cf_id)}`).catch(() => undefined);
      }
      if (site && node) await nodeApiCall(env, node, 'domain_alias', { user: site.hestia_user, domain: site.host, alias: hostname, action: 'remove' }).catch(() => undefined);
      await db.prepare('DELETE FROM php_site_domains WHERE hostname = ?').bind(hostname).run();
      return jsonResponse({ ok: true, message: `${hostname} was removed.` });
    }
    if (!staticCustomDomainsEnabled(env)) return jsonResponse({ ok: false, error: 'Custom domains are not available yet.' }, 503);
    const limited = await enforceRateLimits(db, [{ bucket: `php:domaincheck:${email}`, limit: 120, windowSeconds: 3600 }]);
    if (limited) return limited;
    try {
      const result = await cfSaasRequest(env, 'GET', `/${encodeURIComponent(row.cf_id)}`);
      const verification = staticVerificationFromCf(result, env);
      const status = verification.hostnameStatus === 'active' && verification.sslStatus === 'active' ? 'active' : 'pending';
      await db.prepare('UPDATE php_site_domains SET status = ?, verification_json = ?, updated_at = ? WHERE hostname = ?').bind(status, JSON.stringify(verification), new Date().toISOString(), hostname).run();
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }
    return jsonResponse({ ok: true, domain: publicPhpDomain(await db.prepare('SELECT * FROM php_site_domains WHERE hostname = ?').bind(hostname).first()) });
  }

  const site = await db.prepare("SELECT * FROM php_sites WHERE id = ? AND email = ? AND status != 'failed'").bind(siteId, email).first();
  if (!site) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
  const node = await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(site.node_id).first();
  if (!node) return jsonResponse({ ok: false, error: 'Hosting server not found.' }, 404);

  if (group === 'backups') {
    if (writeAction) {
      const rules = { create: [{ bucket: `php:backup:${email}`, limit: 6, windowSeconds: 86400 }], restore: [{ bucket: `php:restore:${email}`, limit: 10, windowSeconds: 86400 }] };
      const limited = await enforceRateLimits(db, rules[action] || [{ bucket: `php:backupact:${email}`, limit: 60, windowSeconds: 3600 }]);
      if (limited) return limited;
    }
    try {
      const out = await backupAction(env, site, node, action, body);
      return jsonResponse(out, out.status || (out.ok ? 200 : 400));
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }
  }

  if (group === 'domains') {
    const enabled = staticCustomDomainsEnabled(env);
    if (action === 'list') {
      const rows = (await db.prepare('SELECT * FROM php_site_domains WHERE site_id = ? ORDER BY created_at').bind(site.id).all()).results || [];
      return jsonResponse({ ok: true, enabled, maxPerSite: PHP_MAX_CUSTOM_DOMAINS_PER_SITE, siteHost: site.host, domains: rows.map(publicPhpDomain) });
    }
    if (action === 'add') {
      if (!enabled) return jsonResponse({ ok: false, error: 'Custom domains are not available yet.' }, 503);
      if (site.status !== 'active') return jsonResponse({ ok: false, error: 'The website must be active to connect a domain.' }, 400);
      const limited = await enforceRateLimits(db, [{ bucket: `php:domainadd:${email}`, limit: 20, windowSeconds: 86400 }]);
      if (limited) return limited;
      const hostname = String(body.domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');
      if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/.test(hostname)) {
        return jsonResponse({ ok: false, error: 'Please enter a valid domain, e.g. www.mybrand.com' }, 400);
      }
      const ownDomains = [STATIC_MAIN_ROOT, ...staticSiteDomains(env)];
      if (ownDomains.some((d) => hostname === d || hostname.endsWith(`.${d}`)) || hostname.endsWith('.fhhubs.com')) {
        return jsonResponse({ ok: false, error: 'This domain cannot be used.' }, 400);
      }
      const count = await db.prepare('SELECT COUNT(*) AS n FROM php_site_domains WHERE site_id = ?').bind(site.id).first();
      if (Number(count?.n || 0) >= PHP_MAX_CUSTOM_DOMAINS_PER_SITE) {
        return jsonResponse({ ok: false, error: `You can connect up to ${PHP_MAX_CUSTOM_DOMAINS_PER_SITE} domains to one website.` }, 400);
      }
      try {
        await ensureStaticSchema(db);
        if (await db.prepare('SELECT hostname FROM static_site_domains WHERE hostname = ?').bind(hostname).first()) {
          return jsonResponse({ ok: false, error: 'This domain is already connected to a website.' }, 409);
        }
      } catch {
        // No static websites table
      }
      const nowIso = new Date().toISOString();
      try {
        await db
          .prepare("INSERT INTO php_site_domains (hostname, site_id, site_host, email, cf_id, status, verification_json, created_at, updated_at) VALUES (?, ?, ?, ?, '', 'pending', '{}', ?, ?)")
          .bind(hostname, site.id, site.host, email, nowIso, nowIso)
          .run();
      } catch (err) {
        if (/UNIQUE/i.test(String(err?.message || err))) return jsonResponse({ ok: false, error: 'This domain is already connected to a website.' }, 409);
        throw err;
      }
      let cfId = '';
      try {
        await nodeApiCall(env, node, 'domain_alias', { user: site.hestia_user, domain: site.host, alias: hostname, action: 'add' });
        const result = await cfSaasRequest(env, 'POST', '', {
          hostname,
          custom_origin_server: site.host,
          ssl: { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } },
        });
        cfId = String(result.id || '');
        const verification = staticVerificationFromCf(result, env);
        const status = verification.hostnameStatus === 'active' && verification.sslStatus === 'active' ? 'active' : 'pending';
        await db.prepare('UPDATE php_site_domains SET cf_id = ?, status = ?, verification_json = ?, updated_at = ? WHERE hostname = ?').bind(cfId, status, JSON.stringify(verification), new Date().toISOString(), hostname).run();
      } catch (err) {
        if (cfId) await cfSaasRequest(env, 'DELETE', `/${encodeURIComponent(cfId)}`).catch(() => undefined);
        await nodeApiCall(env, node, 'domain_alias', { user: site.hestia_user, domain: site.host, alias: hostname, action: 'remove' }).catch(() => undefined);
        await db.prepare('DELETE FROM php_site_domains WHERE hostname = ?').bind(hostname).run();
        return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
      }
      return jsonResponse({ ok: true, domain: publicPhpDomain(await db.prepare('SELECT * FROM php_site_domains WHERE hostname = ?').bind(hostname).first()) });
    }
  }
  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

/** Admin: GET /api/admin/backups (all websites), /api/admin/backups/{list,create,restore,delete,download}, GET /api/admin/overview */
async function handleAdminBackupsOverviewApi(request, env, url) {
  if (!(await verifyAdminCookie(request, env))) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  const db = env.DB;
  if (!db) return jsonResponse({ ok: false, error: 'Database is not connected.' }, 503);
  await ensureD1Schema(db);
  await ensureNodesSchema(db);
  await ensurePhpSchema(db);
  await ensureBillingSchema(db);
  await ensurePhpDomainsTable(db);

  if (url.pathname === '/api/admin/overview' && request.method === 'GET') {
    return jsonResponse(await adminOverviewData(env, db));
  }

  if (url.pathname === '/api/admin/backups' && request.method === 'GET') {
    const sites = (await db.prepare("SELECT id, host, email, hestia_user, node_id, plan, status FROM php_sites WHERE status != 'failed' ORDER BY host").all()).results || [];
    const nodes = (await db.prepare("SELECT * FROM nodes WHERE api_url != '' AND api_secret_enc != ''").all()).results || [];
    const byUser = new Map();
    const errors = [];
    for (const node of nodes) {
      try {
        const r = await nodeApiCall(env, node, 'backup_overview', {});
        for (const [u, v] of Object.entries(r.accounts || {})) byUser.set(`${node.id}:${u}`, v);
      } catch (err) {
        errors.push(`${node.name}: ${String(err?.message || err)}`);
      }
    }
    return jsonResponse({
      ok: true,
      errors,
      sites: sites.map((s) => {
        const b = byUser.get(`${s.node_id}:${s.hestia_user}`) || {};
        return { id: s.id, host: s.host, email: s.email, plan: s.plan || 'free', status: s.status, automatic: (s.plan || 'free') !== 'free', count: Number(b.count || 0), lastAt: b.lastAt || '', totalSize: Number(b.totalSize || 0), running: Boolean(b.running), lastFailed: Boolean(b.lastFailed) };
      }),
    });
  }

  const m = url.pathname.match(/^\/api\/admin\/backups\/(list|create|restore|delete|download)$/);
  if (m) {
    let body = {};
    if (request.method === 'POST') {
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: 'Invalid request payload.' }, 400);
      }
    } else if (m[1] !== 'list') {
      return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
    }
    const site = await db.prepare('SELECT * FROM php_sites WHERE id = ?').bind(String(body.siteId || url.searchParams.get('siteId') || '')).first();
    if (!site) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
    const node = await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(site.node_id).first();
    if (!node) return jsonResponse({ ok: false, error: 'Hosting server not found.' }, 404);
    try {
      const out = await backupAction(env, site, node, m[1], body);
      return jsonResponse(out, out.status || (out.ok ? 200 : 400));
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
    }
  }
  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

/** Real numbers for the admin overview (replaces the old sample charts). */
async function adminOverviewData(env, db) {
  const nowIso = new Date().toISOString();
  const days = 30;
  const since = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
  const dayKeys = [];
  for (let i = days - 1; i >= 0; i -= 1) dayKeys.push(new Date(Date.now() - i * 86400000).toISOString().slice(0, 10));
  const q = async (sql, ...binds) => {
    try {
      return (await db.prepare(sql).bind(...binds).all()).results || [];
    } catch {
      return [];
    }
  };
  const one = async (sql, ...binds) => (await q(sql, ...binds))[0] || {};
  const [users, signups, sites, orders, revenue, nodes, traffic, online, tickets, malware, logins] = await Promise.all([
    one("SELECT COUNT(*) AS total, SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS d7, SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS d30, SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) AS suspended FROM auth_users", new Date(Date.now() - 7 * 86400000).toISOString(), new Date(Date.now() - 30 * 86400000).toISOString()),
    q('SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM auth_users WHERE created_at >= ? GROUP BY day', since),
    one("SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active, SUM(CASE WHEN status = 'inactive' THEN 1 ELSE 0 END) AS paused, SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) AS suspended, SUM(CASE WHEN plan = 'free' THEN 1 ELSE 0 END) AS free, SUM(CASE WHEN plan != 'free' THEN 1 ELSE 0 END) AS paid FROM php_sites WHERE status != 'failed'"),
    one("SELECT COUNT(*) AS total, SUM(CASE WHEN status IN ('paid', 'fulfilled') THEN 1 ELSE 0 END) AS paid, SUM(CASE WHEN status = 'created' THEN 1 ELSE 0 END) AS pending, SUM(CASE WHEN status = 'awaiting_approval' THEN 1 ELSE 0 END) AS approval FROM billing_orders"),
    q("SELECT substr(created_at, 1, 10) AS day, currency, SUM(CAST(amount AS REAL)) AS amount FROM billing_orders WHERE status IN ('paid', 'fulfilled') AND created_at >= ? GROUP BY day, currency", since),
    q('SELECT id, name, last_seen_at, status FROM nodes'),
    one('SELECT SUM(page_views) AS pv, SUM(visitors) AS uv FROM site_traffic_daily WHERE day = ?', nowIso.slice(0, 10)),
    one('SELECT COUNT(*) AS n FROM site_traffic_live WHERE last_seen > ?', Date.now() - 5 * 60000),
    getKvJson(db, 'admin_tickets')
      .then((list) => ({ open: (Array.isArray(list) ? list : []).filter((t) => t && (t.status === 'open' || t.status === 'in_progress')).length }))
      .catch(() => ({ open: 0 })),
    one("SELECT COUNT(*) AS n FROM malware_detections WHERE status = 'quarantined'"),
    one("SELECT SUM(CASE WHEN result = 'success' THEN 1 ELSE 0 END) AS ok, SUM(CASE WHEN result = 'failed' THEN 1 ELSE 0 END) AS failed FROM login_history WHERE created_at >= ?", new Date(Date.now() - 86400000).toISOString()),
  ]);
  const signupMap = new Map(signups.map((r) => [r.day, Number(r.n || 0)]));
  const revMap = new Map();
  const revTotals = {};
  for (const r of revenue) {
    const cur = String(r.currency || 'INR');
    revMap.set(`${r.day}|${cur}`, Number(r.amount || 0));
    revTotals[cur] = (revTotals[cur] || 0) + Number(r.amount || 0);
  }
  const currencies = Object.keys(revTotals).length ? Object.keys(revTotals) : ['INR'];
  const fiveMin = Date.now() - 10 * 60000;
  return {
    ok: true,
    updatedAt: nowIso,
    users: { total: Number(users.total || 0), new7d: Number(users.d7 || 0), new30d: Number(users.d30 || 0), suspended: Number(users.suspended || 0) },
    signups: dayKeys.map((d) => ({ day: d, count: signupMap.get(d) || 0 })),
    websites: { total: Number(sites.total || 0), active: Number(sites.active || 0), paused: Number(sites.paused || 0), suspended: Number(sites.suspended || 0), free: Number(sites.free || 0), paid: Number(sites.paid || 0) },
    orders: { total: Number(orders.total || 0), paid: Number(orders.paid || 0), pending: Number(orders.pending || 0), awaitingApproval: Number(orders.approval || 0) },
    revenue: { currencies, totals30d: revTotals, series: Object.fromEntries(currencies.map((c) => [c, dayKeys.map((d) => ({ day: d, amount: revMap.get(`${d}|${c}`) || 0 }))])) },
    servers: nodes.map((n) => ({ id: n.id, name: n.name, online: Boolean(n.last_seen_at && new Date(n.last_seen_at).getTime() > fiveMin), status: n.status })),
    traffic: { pageViewsToday: Number(traffic.pv || 0), visitorsToday: Number(traffic.uv || 0), onlineNow: Number(online.n || 0) },
    support: { open: Number(tickets.open || 0) },
    security: { quarantined: Number(malware.n || 0), logins24h: Number(logins.ok || 0), failedLogins24h: Number(logins.failed || 0) },
  };
}

/** Admin users table: real disk use (from the nodes, cached 10 minutes) and traffic of the last 30 days per email. */
async function adminUsersUsageMaps(env) {
  const disk = new Map();
  const traffic = new Map();
  try {
    const db = env.DB;
    await ensurePhpSchema(db);
    const cached = await getKvJson(db, 'admin_usage_cache').catch(() => null);
    let usage = cached?.at && Date.now() - new Date(cached.at).getTime() < 10 * 60000 ? cached.usage : null;
    if (!usage) {
      usage = {};
      const nodes = (await db.prepare("SELECT * FROM nodes WHERE api_url != '' AND api_secret_enc != ''").all()).results || [];
      for (const node of nodes) {
        try {
          const r = await nodeApiCall(env, node, 'accounts_usage', {});
          for (const [u, v] of Object.entries(r.accounts || {})) usage[`${node.id}:${u}`] = Number(v.diskUsedMb || 0);
        } catch {
          // Node offline: no disk numbers for it
        }
      }
      await setKvJson(db, 'admin_usage_cache', { at: new Date().toISOString(), usage }).catch(() => undefined);
    }
    const sites = (await db.prepare("SELECT email, host, hestia_user, node_id FROM php_sites WHERE status != 'failed'").all()).results || [];
    for (const s of sites) {
      const k = String(s.email || '').toLowerCase();
      disk.set(k, (disk.get(k) || 0) + Number(usage[`${s.node_id}:${s.hestia_user}`] || 0));
    }
    try {
      const since = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
      const rows = (await db.prepare('SELECT p.email AS email, SUM(t.bytes) AS bytes FROM site_traffic_daily t JOIN php_sites p ON p.host = t.host WHERE t.day >= ? GROUP BY p.email').bind(since).all()).results || [];
      for (const r of rows) traffic.set(String(r.email || '').toLowerCase(), Number(r.bytes || 0));
    } catch {
      // No traffic table yet
    }
  } catch {
    // Usage numbers are optional
  }
  return { disk, traffic };
}

/** Requests for a customer's own domain connected to a PHP website (paused page, traffic, pass to the origin). */
async function maybeServePhpCustomDomain(env, ctx, request, host) {
  if (!env.DB || !host || host === ADMIN_HOST || host === STATIC_MAIN_ROOT || host === `www.${STATIC_MAIN_ROOT}`) return null;
  if (staticSiteDomains(env).some((d) => host === d || host.endsWith(`.${d}`)) || host.endsWith(`.${STATIC_MAIN_ROOT}`) || host.endsWith('.fhhubs.com') || host.endsWith('.workers.dev') || host === 'localhost') return null;
  try {
    await ensurePhpDomainsTable(env.DB);
    const row = await env.DB.prepare("SELECT d.status AS dstatus, p.status AS pstatus, p.host AS site_host FROM php_site_domains d JOIN php_sites p ON p.id = d.site_id WHERE d.hostname = ?").bind(host).first();
    if (!row) return null;
    let response;
    if (row.pstatus === 'inactive') response = inactiveSitePage(host);
    else if (row.pstatus === 'suspended') response = staticHtmlPage('Site suspended', 'This website has been suspended.', 403);
    else if (row.pstatus !== 'active') response = staticHtmlPage('Setting up…', 'This website is being set up. Please try again in a minute.', 503);
    else response = await fetch(request); // custom hostname origin = the website's own host (Cloudflare for SaaS)
    await recordSiteTraffic(env, ctx, request, response, row.site_host);
    return response;
  } catch {
    return null;
  }
}

/** Hourly: remove custom domains whose website no longer exists (Cloudflare + database). */
async function runPhpDomainsCleanup(env) {
  const db = env.DB;
  if (!db) return;
  await ensurePhpSchema(db);
  await ensurePhpDomainsTable(db);
  const last = await getKvJson(db, 'php_domains_cleanup_at').catch(() => null);
  if (last?.at && Date.now() - new Date(last.at).getTime() < 55 * 60000) return;
  await setKvJson(db, 'php_domains_cleanup_at', { at: new Date().toISOString() });
  const orphans = (await db.prepare("SELECT d.* FROM php_site_domains d LEFT JOIN php_sites p ON p.id = d.site_id WHERE p.id IS NULL OR p.status = 'failed'").all()).results || [];
  for (const d of orphans) {
    if (d.cf_id && staticCustomDomainsEnabled(env)) {
      try {
        await cfSaasRequest(env, 'DELETE', `/${encodeURIComponent(d.cf_id)}`);
      } catch {
        continue; // retried next hour
      }
    }
    await db.prepare('DELETE FROM php_site_domains WHERE hostname = ?').bind(d.hostname).run();
  }
  // Pending domains: refresh their status every hour so they turn active without the user clicking "Check".
  if (staticCustomDomainsEnabled(env)) {
    const pending = (await db.prepare("SELECT * FROM php_site_domains WHERE status != 'active' AND cf_id != '' LIMIT 50").all()).results || [];
    for (const row of pending) {
      try {
        const result = await cfSaasRequest(env, 'GET', `/${encodeURIComponent(row.cf_id)}`);
        const verification = staticVerificationFromCf(result, env);
        const status = verification.hostnameStatus === 'active' && verification.sslStatus === 'active' ? 'active' : 'pending';
        await db.prepare('UPDATE php_site_domains SET status = ?, verification_json = ?, updated_at = ? WHERE hostname = ?').bind(status, JSON.stringify(verification), new Date().toISOString(), row.hostname).run();
      } catch {
        // try again later
      }
    }
  }
}

// ===================== Change the hosting (= FTP) password =====================
// POST /api/php/ftp-password {siteId, mode: 'generate' | 'custom', password?}
// The hosting login and the FTP login are the same, so this changes both. The user either gets a new strong random
// password or sets their own (checked here and again on the node). A security email (without the password) is sent.
const FTP_PASSWORD_RE = /^[A-Za-z0-9!@#%^*_+=.-]{12,64}$/;
const FTP_WEAK_PARTS = ['password', 'qwerty', '123456', 'abcdef', 'admin', 'welcome', 'letmein', 'iloveyou', 'freehosting', 'sitelive'];

/** Returns an error message, or '' when the password is strong enough. */
function ftpPasswordProblem(pw, site) {
  if (typeof pw !== 'string' || pw.length < 12) return 'Use at least 12 characters.';
  if (pw.length > 64) return 'Use at most 64 characters.';
  if (!FTP_PASSWORD_RE.test(pw)) return 'Use only letters, numbers and these symbols: ! @ # % ^ * _ + = . -';
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/[0-9]/.test(pw)) return 'Use upper case and lower case letters and at least one number.';
  const lower = pw.toLowerCase();
  if (FTP_WEAK_PARTS.some((w) => lower.includes(w))) return 'This password is too easy to guess.';
  if (/(.)\1{3,}/.test(pw)) return 'Do not repeat the same character 4 times.';
  const label = String(site.host || '').split('.')[0].toLowerCase();
  const user = String(site.hestia_user || '').toLowerCase();
  if ((label.length >= 4 && lower.includes(label)) || (user && lower.includes(user))) return 'Do not use your website name or username in the password.';
  return '';
}

async function handlePhpFtpPasswordApi(request, env) {
  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  if (!env.DB) return jsonResponse({ ok: false, error: 'Database unavailable.' }, 503);
  await ensureD1Schema(env.DB);
  const email = await requireStaticSiteUser(request, env);
  if (!email) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  const db = env.DB;
  await ensurePhpSchema(db);
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid request payload.' }, 400);
  }
  const site = await db.prepare("SELECT * FROM php_sites WHERE id = ? AND email = ? AND status != 'failed'").bind(String(body.siteId || ''), email).first();
  if (!site) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
  if (site.status !== 'active') return jsonResponse({ ok: false, error: 'The website must be active to change its password.' }, 400);
  const mode = body.mode === 'custom' ? 'custom' : 'generate';
  let password;
  if (mode === 'custom') {
    password = String(body.password ?? '');
    const problem = ftpPasswordProblem(password, site);
    if (problem) return jsonResponse({ ok: false, error: problem }, 400);
    try {
      if (site.ftp_pass_enc && (await decryptSecretValue(env, site.ftp_pass_enc)) === password) {
        return jsonResponse({ ok: false, error: 'This is already your current password. Choose a new one.' }, 400);
      }
    } catch {
      // Old password not readable: fine
    }
  } else {
    password = randomPhpPassword(20);
  }
  // Rules are checked first (no server work); only real changes count towards the limits.
  const limited = await enforceRateLimits(db, [
    { bucket: `php:ftppw:${email}`, limit: 10, windowSeconds: 3600 },
    { bucket: `php:ftppw:site:${site.id}`, limit: 20, windowSeconds: 86400 },
  ]);
  if (limited) return limited;
  const node = await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(site.node_id).first();
  if (!node) return jsonResponse({ ok: false, error: 'Hosting server not found.' }, 404);
  try {
    await nodeApiCall(env, node, 'set_ftp_password', { user: site.hestia_user, domain: site.host, password, ...(site.ftp_user ? { ftpUser: site.ftp_user } : {}) });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err?.message || err) }, 502);
  }
  const now = new Date().toISOString();
  await db.prepare('UPDATE php_sites SET ftp_pass_enc = ?, updated_at = ? WHERE id = ?').bind(await encryptSecretValue(env, password), now, site.id).run();
  // Security notice (never contains the password).
  if (hasEmailProvider(env)) {
    try {
      const settings = (await getKvJson(db, 'site_settings').catch(() => null)) || {};
      const cf = request.cf || {};
      const where = [cf.city, cf.country].filter(Boolean).join(', ') || 'unknown location';
      const ip = getClientIp(request);
      const e = escapeHtml;
      const username = site.ftp_user || `${site.hestia_user}_ftp`;
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"></head>
<body bgcolor="#eef2f7" style="margin:0;background:#eef2f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#eef2f7"><tr><td align="center" style="padding:24px 10px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px">
<tr><td style="padding:0 6px 12px;font-size:16px;font-weight:800">Free Hosting Hub</td></tr>
<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;overflow:hidden">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td bgcolor="#3730a3" style="background:#3730a3;padding:22px 26px;color:#ffffff;font-size:21px;line-height:27px;font-weight:800">Your hosting password was changed</td></tr>
<tr><td style="padding:22px 26px;font-size:15px;line-height:23px;color:#1e293b">
<p style="margin:0 0 12px">The hosting / FTP password of <b>${e(site.host)}</b> (username <b style="font-family:Consolas,Menlo,monospace">${e(username)}</b>) was just changed${mode === 'generate' ? ' to a new random password' : ''}.</p>
<p style="margin:0 0 12px;color:#475569;font-size:13px">Time: ${e(new Date().toUTCString())} · From: ${e(where)} (IP ${e(ip)})</p>
<p style="margin:0 0 12px">Update the password in your FTP app (for example FileZilla). The new password is shown in your dashboard → Hosting Accounts → FTP Login.</p>
<p style="margin:0;padding:12px 14px;background:#fef2f2;border:1px solid #fecaca;border-radius:12px;color:#7f1d1d;font-size:14px"><b>Was this not you?</b> Sign in now, change your account password and generate a new hosting password.</p>
<p style="margin:18px 0 0"><a href="https://${STATIC_MAIN_ROOT}/dashboard/hosting/" style="display:inline-block;background:#4338ca;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:10px">Open dashboard</a></p>
</td></tr></table></td></tr></table></td></tr></table></body></html>`;
      const text = `The hosting / FTP password of ${site.host} (username ${username}) was changed on ${new Date().toUTCString()} from ${where} (IP ${ip}). If this was not you, sign in and change your passwords: https://${STATIC_MAIN_ROOT}/dashboard/hosting/`;
      await sendTransactionalEmail(env, settings, { to: email, toName: email.split('@')[0], subject: `Security: hosting password changed for ${site.host}`, html, text });
    } catch {
      // Email is optional
    }
  }
  return jsonResponse({ ok: true, ftpPassword: password, message: 'Password changed. The old password no longer works.' });
}

// ===================== Security & bots: captcha secret, captcha on login / website create, HSTS, AI crawlers =====================
// Admin → Security & Bots. The Turnstile secret can be saved there (AES-GCM encrypted, write-only); the TURNSTILE_SECRET_KEY
// Worker secret still works and wins when set. Captcha is also required on email sign-in and on free website creation
// (sign-up, password reset and contact already use it). HSTS is sent on our domains and on hosted websites, and known AI
// crawlers are refused on hosted websites (*.sitelive365.com). Everything is switchable in the admin panel.
const SECURITY_DEFAULTS = { hsts: true, hstsMaxAge: 31536000, blockAiOnSites: true, captchaLogin: true, captchaCreate: true };
const AI_CRAWLER_RE = /GPTBot|ChatGPT-User|OAI-SearchBot|CCBot|ClaudeBot|Claude-Web|Claude-SearchBot|Claude-User|anthropic-ai|Bytespider|PerplexityBot|Perplexity-User|Amazonbot|Applebot-Extended|meta-externalagent|meta-externalfetcher|FacebookBot|cohere-ai|cohere-training-data-crawler|Diffbot|ImagesiftBot|Omgilibot|omgili|YouBot|Timpibot|AI2Bot|Ai2Bot-Dolma|DuckAssistBot|Kangaroo Bot|PanguBot|Scrapy|img2dataset|Webzio-Extended|MistralAI-User|Novellum/i;
let securityCache = { at: 0, settings: null, secret: '' };

async function getSecuritySettings(env) {
  if (securityCache.settings && Date.now() - securityCache.at < 60000) return securityCache;
  const out = { at: Date.now(), settings: { ...SECURITY_DEFAULTS }, secret: '' };
  try {
    if (env.DB) {
      const s = (await getKvJson(env.DB, 'security_settings').catch(() => null)) || {};
      for (const k of ['hsts', 'blockAiOnSites', 'captchaLogin', 'captchaCreate']) if (typeof s[k] === 'boolean') out.settings[k] = s[k];
      const age = Math.round(Number(s.hstsMaxAge));
      if ([86400, 2592000, 15552000, 31536000, 63072000].includes(age)) out.settings.hstsMaxAge = age;
      const enc = await getKvJson(env.DB, 'turnstile_secret').catch(() => null);
      if (enc?.value) out.secret = String((await decryptSecretValue(env, enc.value).catch(() => '')) || '');
    }
  } catch {
    // Defaults
  }
  securityCache = out;
  return out;
}

/** The Worker env, plus the Turnstile secret saved in the admin panel (only when the Worker secret is not set). */
function envWithTurnstileSecret(env, sec) {
  if (String(env.TURNSTILE_SECRET_KEY || '').trim() || !sec.secret) return env;
  return { ...env, TURNSTILE_SECRET_KEY: sec.secret };
}

function isOwnDomainHost(env, host) {
  return host === STATIC_MAIN_ROOT || host.endsWith(`.${STATIC_MAIN_ROOT}`) || staticSiteDomains(env).some((d) => host === d || host.endsWith(`.${d}`));
}

function withSecurityHeaders(response, sec, host) {
  if (!sec.settings.hsts || response.status === 101 || !response.headers || response.headers.has('strict-transport-security')) return response;
  const value = `max-age=${sec.settings.hstsMaxAge}${host === STATIC_MAIN_ROOT || host.endsWith(`.${STATIC_MAIN_ROOT}`) ? '; includeSubDomains' : ''}`;
  try {
    response.headers.set('strict-transport-security', value);
    return response;
  } catch {
    // Immutable headers (passed-through responses): copy
    const copy = new Response(response.body, response);
    copy.headers.set('strict-transport-security', value);
    return copy;
  }
}

async function fetchWithSecurity(inner, request, env, ctx) {
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  const sec = await getSecuritySettings(env);
  const env2 = envWithTurnstileSecret(env, sec);
  const own = url.protocol === 'https:' && isOwnDomainHost(env, host);
  // AI crawlers on hosted websites
  if (sec.settings.blockAiOnSites && isHostedSiteHost(env, host) && AI_CRAWLER_RE.test(String(request.headers.get('user-agent') || ''))) {
    const blocked = new Response('AI crawlers are not allowed on this website.', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noai, noimageai' } });
    await recordSiteTraffic(env2, ctx, request, blocked, host).catch(() => undefined);
    return own ? withSecurityHeaders(blocked, sec, host) : blocked;
  }
  // Captcha on email sign-in and free website creation (only when Turnstile is fully configured)
  if (request.method === 'POST' && ((url.pathname === '/api/auth/login' && sec.settings.captchaLogin) || (url.pathname === '/api/php/create' && sec.settings.captchaCreate)) && env2.DB) {
    try {
      const settings = (await getKvJson(env2.DB, 'site_settings').catch(() => null)) || {};
      if (turnstileRequired(env2, settings)) {
        const body = await request.clone().json().catch(() => ({}));
        if (!(await verifyTurnstile(env2, settings, body?.turnstileToken, getClientIp(request)))) {
          const failed = captchaFailedResponse();
          return own ? withSecurityHeaders(failed, sec, host) : failed;
        }
      }
    } catch {
      // Fall through: the normal handler (and its rate limits) still apply
    }
  }
  const response = await inner(request, env2, ctx);
  return own ? withSecurityHeaders(response, sec, host) : response;
}

/** Admin (setup host): GET/POST /api/admin/security, POST /api/admin/security/test */
async function handleAdminSecurityApi(request, env, url) {
  if (!(await verifyAdminCookie(request, env))) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  const db = env.DB;
  if (!db) return jsonResponse({ ok: false, error: 'Database is not connected.' }, 503);
  await ensureD1Schema(db);
  const describe = async () => {
    securityCache = { at: 0, settings: null, secret: '' };
    const sec = await getSecuritySettings(env);
    const site = (await getKvJson(db, 'site_settings').catch(() => null)) || {};
    const envSecret = Boolean(String(env.TURNSTILE_SECRET_KEY || '').trim());
    const effectiveSecret = envSecret ? String(env.TURNSTILE_SECRET_KEY).trim() : sec.secret;
    return {
      ok: true,
      settings: sec.settings,
      captcha: {
        enabled: site.enableTurnstileCaptcha === true,
        siteKey: String(site.turnstileSiteKey || ''),
        secretSource: envSecret ? 'worker' : sec.secret ? 'admin' : 'none',
        secretMasked: effectiveSecret ? `•••• ${effectiveSecret.slice(-4)}` : '',
        active: turnstileRequired({ ...env, TURNSTILE_SECRET_KEY: effectiveSecret }, site),
        forms: ['Sign up', 'Password reset', 'Contact form', ...(sec.settings.captchaLogin ? ['Sign in (email)'] : []), ...(sec.settings.captchaCreate ? ['Create free website'] : []), 'Paid checkout'],
      },
    };
  };
  if (url.pathname === '/api/admin/security' && request.method === 'GET') return jsonResponse(await describe());
  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid request payload.' }, 400);
  }
  if (url.pathname === '/api/admin/security/test') {
    const secret = String(body.secret || '').trim() || String(env.TURNSTILE_SECRET_KEY || '').trim() || (await getSecuritySettings(env)).secret;
    if (!secret) return jsonResponse({ ok: false, error: 'No secret key saved yet.' }, 400);
    try {
      const form = new FormData();
      form.set('secret', secret);
      form.set('response', 'fhh-key-test');
      const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      const codes = Array.isArray(data['error-codes']) ? data['error-codes'] : [];
      if (codes.includes('invalid-input-secret') || codes.includes('missing-input-secret')) return jsonResponse({ ok: false, error: 'Cloudflare says this secret key is not valid.' }, 400);
      return jsonResponse({ ok: true, message: 'The secret key is valid.' });
    } catch {
      return jsonResponse({ ok: false, error: 'Could not reach Cloudflare. Try again.' }, 502);
    }
  }
  if (url.pathname === '/api/admin/security') {
    const cur = (await getKvJson(db, 'security_settings').catch(() => null)) || {};
    const next = { ...SECURITY_DEFAULTS, ...cur };
    for (const k of ['hsts', 'blockAiOnSites', 'captchaLogin', 'captchaCreate']) if (typeof body[k] === 'boolean') next[k] = body[k];
    if (body.hstsMaxAge !== undefined) {
      const age = Math.round(Number(body.hstsMaxAge));
      if (![86400, 2592000, 15552000, 31536000, 63072000].includes(age)) return jsonResponse({ ok: false, error: 'Invalid HSTS duration.' }, 400);
      next.hstsMaxAge = age;
    }
    await setKvJson(db, 'security_settings', next);
    // Captcha keys / switch (site_settings is shared with the existing Settings page; only these fields change)
    if (body.captcha && typeof body.captcha === 'object') {
      const site = (await getKvJson(db, 'site_settings').catch(() => null)) || {};
      if (typeof body.captcha.siteKey === 'string') {
        const key = body.captcha.siteKey.trim();
        if (key && !/^[0-9A-Za-z_-]{10,100}$/.test(key)) return jsonResponse({ ok: false, error: 'The site key does not look right.' }, 400);
        site.turnstileSiteKey = key;
      }
      if (typeof body.captcha.enabled === 'boolean') site.enableTurnstileCaptcha = body.captcha.enabled;
      await setKvJson(db, 'site_settings', site);
      if (typeof body.captcha.secret === 'string' && body.captcha.secret.trim()) {
        const secret = body.captcha.secret.trim();
        if (!/^[0-9A-Za-z_.-]{10,200}$/.test(secret)) return jsonResponse({ ok: false, error: 'The secret key does not look right.' }, 400);
        await setKvJson(db, 'turnstile_secret', { value: await encryptSecretValue(env, secret), at: new Date().toISOString() });
      }
      if (body.captcha.removeSecret === true) await setKvJson(db, 'turnstile_secret', {});
    }
    const out = await describe();
    return jsonResponse({ ...out, message: 'Security settings saved.' });
  }
  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

// ===================== Blog drafts (50 guides, added once as drafts) =====================
// Original beginner guides about hosting, domains, security, SEO and web development, written for this blog.
// The cron job adds them ONCE to Blogs CMS with status "draft" (never published automatically) and fills their
// SEO title, description and keywords. Posts whose slug already exists are skipped. Review, add images and
// publish from the admin panel.
const BLOG_DRAFTS_V1 = [{"s":"what-is-web-hosting-beginners-guide","t":"What Is Web Hosting? A Plain-English Guide for First-Time Website Owners","c":"Hosting Basics","m":"Web hosting is the rented space where your website lives so people can open it any time. Here is how it works, what the different types mean, and how to pick one without getting lost in jargon.","mt":"What Is Web Hosting? A Plain-English Beginner Guide","md":"Learn what web hosting is, how it works behind the scenes, the main hosting types, and how to choose the right plan for your first website.","k":"what is web hosting, web hosting for beginners, how hosting works, shared hosting, types of web hosting","w":1469,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>When people decide to build their first website, they usually think about the design, the name and the words they want to write. Hosting is often the part that feels confusing. You hear terms like server, bandwidth, SSL and DNS, and it is easy to give up before you start. The good news is that the idea behind hosting is simple once someone explains it without the jargon. That is what this guide is for.</p>\n\n<h2>Hosting in one sentence</h2>\n<p>Web hosting is a computer that stays switched on all day and night, connected to the internet, and keeps the files of your website ready to send to anyone who asks for them. That computer is called a server. When you rent space on it, you are buying web hosting.</p>\n<p>Think of your website as a shop. The domain name is the address on the signboard, and the hosting is the actual shop space where the shelves and products are kept. A signboard without a shop is useless, and a shop without an address is hard to find. You need both.</p>\n\n<h2>What happens when someone opens your website</h2>\n<p>It helps to walk through what happens in the few seconds after a visitor types your address:</p>\n<ol>\n<li>The visitor types <strong>yourname.com</strong> into the browser.</li>\n<li>The browser asks the Domain Name System (DNS) which server holds that website. DNS replies with the server's address, a number called an IP address.</li>\n<li>The browser contacts that server and asks for the home page.</li>\n<li>The server finds the right files. If your site uses PHP, the server runs that code first, maybe reads some data from a database, and builds the page.</li>\n<li>The finished page, along with its images, styles and scripts, travels back to the visitor's browser, which puts everything together on the screen.</li>\n</ol>\n<p>All of that usually takes less than a second. Your hosting provider's job is to make sure the server is always on, fast, secure and connected to a good network.</p>\n\n<h2>What you actually get with a hosting plan</h2>\n<p>Different companies use different words, but most plans include the same basic pieces:</p>\n<ul>\n<li><strong>Storage:</strong> space for your files, images and database. A small business site rarely needs more than one or two gigabytes.</li>\n<li><strong>Bandwidth or traffic:</strong> how much data can be sent to visitors each month. For a new site, this almost never becomes a problem.</li>\n<li><strong>Databases:</strong> places to store structured information like blog posts, users or orders. MySQL is the most common one.</li>\n<li><strong>A control panel or dashboard:</strong> where you upload files, create databases and manage settings.</li>\n<li><strong>File access:</strong> a file manager in the browser and usually FTP, which lets you upload files from your computer.</li>\n<li><strong>SSL certificate:</strong> the security that puts the padlock in the browser bar and turns http into https.</li>\n</ul>\n\n<h2>The main types of hosting</h2>\n<h3>Shared hosting</h3>\n<p>Many websites live on the same powerful server and share its resources. It is cheap, easy to manage and perfect for personal sites, blogs, portfolios and small business pages. The provider takes care of the server itself. The downside is that a very busy neighbour can occasionally affect performance, although good providers limit how much any single account can use.</p>\n<h3>VPS hosting</h3>\n<p>A virtual private server gives you your own slice of a server with guaranteed memory and processor power. You get more control and steadier performance, but you are often responsible for updates and security yourself. It suits developers and growing projects.</p>\n<h3>Dedicated servers</h3>\n<p>You rent an entire physical machine. This is for large websites with heavy traffic, and it costs much more. Most beginners will never need it.</p>\n<h3>Cloud and static hosting</h3>\n<p>Some platforms spread your site across many machines or serve plain HTML files from data centres around the world. They are very fast for simple sites but may not run PHP or databases.</p>\n\n<h2>Free hosting versus paid hosting</h2>\n<p>Free hosting is a great way to learn, test an idea or run a small personal project. You can build a real website, connect a database and see how everything works without spending money. The usual trade-offs are smaller limits, fewer extras and rules about staying active. Paid plans add more storage, more websites, automatic backups and priority help. A sensible path for many people is to start free, learn the basics, and upgrade only when the site actually needs more.</p>\n\n<h2>How to choose a hosting plan</h2>\n<p>Ignore the long feature tables for a moment and answer these questions instead:</p>\n<ul>\n<li><strong>What will the site run?</strong> A plain HTML site needs almost nothing. WordPress or a custom PHP app needs PHP and MySQL.</li>\n<li><strong>How many sites will you build?</strong> Some plans allow one site, others allow several.</li>\n<li><strong>Do you get backups?</strong> Find out whether backups are automatic or manual, and how you restore them.</li>\n<li><strong>Is SSL included?</strong> It should be free and automatic today.</li>\n<li><strong>Can you connect your own domain?</strong> Check before you buy a domain somewhere else.</li>\n<li><strong>Is support reachable?</strong> A clear contact page and a helpful knowledge base matter more than big promises.</li>\n</ul>\n\n<h2>Words you will see often</h2>\n<ul>\n<li><strong>Server:</strong> the computer that stores and serves your website.</li>\n<li><strong>Uptime:</strong> the share of time your site is online. 99.9% uptime still allows about 43 minutes of downtime a month.</li>\n<li><strong>public_html:</strong> the folder on many servers where your website files go.</li>\n<li><strong>PHP:</strong> a programming language that builds pages on the server before they reach the visitor.</li>\n<li><strong>MySQL:</strong> a database system that stores and organises your site's data.</li>\n<li><strong>FTP:</strong> a way to transfer files between your computer and the server.</li>\n</ul>\n\n<h2>A simple first project</h2>\n<p>If you want to understand hosting quickly, build something small. Create a free account, pick a subdomain, upload a single <code>index.html</code> file with your name and a short paragraph, and open the address on your phone. Then try editing the file and refreshing the page. In ten minutes you will understand more than an hour of reading could teach you.</p>\n\n<h2>How much hosting does a small website really need?</h2>\n<p>New website owners often buy far more than they need because the numbers on pricing pages look important. Here is a realistic picture. A simple five-page business website with photos usually takes between 20 and 100 megabytes. A WordPress blog with a few hundred posts and images might use one or two gigabytes. A small online shop with product photos can fit in three to five gigabytes for a long time.</p>\n<p>Traffic follows the same pattern. If a page weighs about two megabytes and 300 people open it each day, that is roughly 18 gigabytes of data a month. Most plans handle that easily. The things that really slow a small site down are heavy images and badly written plugins, not the size of the hosting plan.</p>\n\n<h2>Signs your hosting is doing a good job</h2>\n<ul>\n<li>Pages open in two or three seconds on an ordinary mobile connection.</li>\n<li>The padlock appears in the browser without you doing anything.</li>\n<li>You can find your files, databases and backups without hunting through menus.</li>\n<li>When something breaks, the help pages actually answer your question.</li>\n<li>The site stays online during busy hours, like evenings and weekends.</li>\n</ul>\n<p>If you notice the opposite, such as frequent errors or very slow loading even on a simple page, it is worth investigating. Sometimes the cause is your own site, and sometimes it is the server.</p>\n\n<h2>Your responsibilities versus the host's</h2>\n<p>It helps to know who looks after what. The hosting provider keeps the server running, applies operating system updates, protects the network and makes sure the hardware does not fail. You look after everything inside your account: your files, your passwords, your WordPress plugins and your content. If a plugin you installed has a security hole, the host cannot fix that for you, although good providers scan for malware and warn you.</p>\n<p>A simple habit covers most risks: keep your software updated, use a strong unique password, and download a backup before making big changes. Those three steps prevent the majority of problems small sites run into.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Do I need hosting if I already bought a domain?</h3>\n<p>Yes. The domain is only the address. You still need a place to keep the website's files, which is what hosting provides.</p>\n<h3>Can I change my hosting later?</h3>\n<p>Yes. You can copy your files and database to a new provider and point your domain to the new server. It takes some care, but it is a normal thing to do.</p>\n<h3>Is hosting hard to manage?</h3>\n<p>Not on shared hosting. The provider handles the server, and you only manage your own files, which you can do from a browser.</p>\n\n<p>Hosting stops being mysterious once you see it as rented space for your files with an address pointing to it. Start small, keep a backup of your work, and grow into bigger plans only when your website gives you a reason to.</p>\n</div>"},{"s":"free-vs-paid-web-hosting-differences","t":"Free vs Paid Web Hosting: What You Really Get and What You Give Up","c":"Hosting Basics","m":"Free hosting can be a smart starting point, but it comes with limits. This guide compares free and paid hosting honestly so you know when free is enough and when it is time to upgrade.","mt":"Free vs Paid Web Hosting: An Honest Comparison","md":"Compare free and paid web hosting side by side: limits, backups, support, custom domains and performance, plus clear signs it is time to upgrade.","k":"free vs paid hosting, free web hosting, is free hosting good, paid hosting benefits, when to upgrade hosting","w":1237,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>\"Should I start with free hosting or pay from day one?\" is one of the most common questions new website owners ask. The honest answer is that it depends on what the website is for. Free hosting is not a trap, and paid hosting is not always necessary. Each one fits a different stage of a project. Let's look at what really changes between the two.</p>\n\n<h2>Why free hosting exists at all</h2>\n<p>Running servers costs money, so it is fair to ask how anyone can offer hosting for free. Most providers treat the free plan as a doorway. A share of free users eventually needs more websites, more storage or extra features, and they upgrade. To keep costs under control, free plans come with sensible limits and rules, such as keeping your account active. Knowing this helps you understand why those rules exist.</p>\n\n<h2>What you usually get for free</h2>\n<ul>\n<li>One website, often on a subdomain like <strong>yourname.provider.com</strong>.</li>\n<li>A fixed amount of storage, enough for a blog, portfolio or small business site.</li>\n<li>PHP and a MySQL database on many providers, so tools like WordPress can work.</li>\n<li>A free SSL certificate for HTTPS.</li>\n<li>A file manager and FTP access to upload your files.</li>\n</ul>\n<p>For learning, school projects, a personal portfolio or testing a business idea, this is often everything you need.</p>\n\n<h2>What you usually give up</h2>\n<h3>Limits on resources</h3>\n<p>Free accounts have caps on storage, databases and sometimes processing power. A small site will never notice them. A site that suddenly gets thousands of visitors a day might.</p>\n<h3>Activity rules</h3>\n<p>Because inactive free accounts take up space that could serve active users, many providers pause or remove free sites when the owner does not log in for a long time. If you plan to leave a site untouched for months, check this rule carefully.</p>\n<h3>Fewer automatic extras</h3>\n<p>Automatic daily backups, priority support and higher limits are usually reserved for paid plans. On a free plan, you are expected to make your own backups and look after the basics.</p>\n<h3>Custom domain options</h3>\n<p>Some free plans only allow a subdomain. Others let you connect your own domain. If your brand name matters, check this before you build.</p>\n\n<h2>What paid hosting adds</h2>\n<ul>\n<li><strong>More room:</strong> extra websites, storage and databases.</li>\n<li><strong>Automatic backups:</strong> your files and databases are saved every day without you lifting a finger.</li>\n<li><strong>No inactivity pauses:</strong> the site stays online whether you log in or not.</li>\n<li><strong>Better support:</strong> faster answers when something breaks.</li>\n<li><strong>Room to grow:</strong> resources that can handle more visitors and heavier applications.</li>\n</ul>\n\n<h2>A side-by-side view</h2>\n<div style=\"overflow-x:auto;contain:inline-size;-webkit-overflow-scrolling:touch\"><table style=\"overflow-wrap:normal;word-break:normal\">\n<thead><tr><th>Feature</th><th>Typical free plan</th><th>Typical paid plan</th></tr></thead>\n<tbody>\n<tr><td>Websites</td><td>1</td><td>3 or more</td></tr>\n<tr><td>Storage</td><td>Small to moderate</td><td>Larger</td></tr>\n<tr><td>Backups</td><td>Manual</td><td>Automatic, daily</td></tr>\n<tr><td>Inactivity rules</td><td>Often yes</td><td>Usually none</td></tr>\n<tr><td>Support</td><td>Standard</td><td>Priority</td></tr>\n<tr><td>Cost</td><td>Nothing</td><td>Monthly or yearly fee</td></tr>\n</tbody>\n</table></div>\n\n<h2>When free hosting is the right choice</h2>\n<ul>\n<li>You are learning HTML, PHP or WordPress and want a real server to practise on.</li>\n<li>You need a simple portfolio or resume site.</li>\n<li>You want to test a business idea before spending money.</li>\n<li>You are building a college or hobby project with modest traffic.</li>\n</ul>\n\n<h2>Clear signs it is time to upgrade</h2>\n<ul>\n<li>The site earns money or brings you customers, so downtime now costs you something.</li>\n<li>You are close to the storage or database limits.</li>\n<li>You want daily backups without having to remember them.</li>\n<li>You need more than one website.</li>\n<li>You cannot log in regularly and do not want the site paused.</li>\n</ul>\n\n<h2>Questions to ask any provider, free or paid</h2>\n<ol>\n<li>What exactly happens if I do not log in for a while?</li>\n<li>How do I make and restore backups?</li>\n<li>Can I export my files and database if I want to leave?</li>\n<li>Are ads placed on my website? Good providers do not do this.</li>\n<li>Is SSL included and renewed automatically?</li>\n</ol>\n<p>The answer to the third question is especially important. As long as you can take your files and database with you, you are never locked in, and starting free carries very little risk.</p>\n\n<h2>A practical plan</h2>\n<p>Start on a free plan and build the first version of your site. Keep a copy of your files on your computer and download a backup of your database from time to time. Watch how the site grows. When it starts to matter to your income or reputation, move to a paid plan on the same provider so you do not have to migrate anything. This way you only pay when the website has proved it is worth paying for.</p>\n\n<h2>The hidden costs people forget to compare</h2>\n<p>The price on a pricing page is only part of the story. When comparing hosting, it helps to think about the total cost of running the website for a year, including your own time.</p>\n<ul>\n<li><strong>Renewal prices:</strong> some paid plans are very cheap for the first year and much more expensive afterwards. Always check the renewal rate.</li>\n<li><strong>Domain renewals:</strong> a domain is a separate yearly cost on most providers.</li>\n<li><strong>Your time:</strong> if a free plan means you must make backups yourself every week, that is time you spend. For a hobby site this is fine. For a busy business owner it may not be.</li>\n<li><strong>Downtime:</strong> if your site makes money, an hour offline has a real cost, even if the hosting itself was free.</li>\n<li><strong>Add-ons:</strong> backups, extra databases, email and priority support are sometimes sold separately on cheap paid plans.</li>\n</ul>\n\n<h2>How to make free hosting work well</h2>\n<p>If you decide to start on a free plan, a few habits make a big difference:</p>\n<ol>\n<li><strong>Log in regularly.</strong> If your provider has an inactivity rule, a quick login once a month keeps everything online.</li>\n<li><strong>Keep a local copy.</strong> Save your files on your computer or in cloud storage. If something goes wrong, you can upload them again in minutes.</li>\n<li><strong>Export your database monthly.</strong> Use phpMyAdmin or the provider's backup tool to download a copy.</li>\n<li><strong>Keep images light.</strong> Compress photos before uploading so you stay well inside the storage limit.</li>\n<li><strong>Read the rules once.</strong> Ten minutes with the terms page tells you what is allowed and what is not.</li>\n</ol>\n\n<h2>A story we see often</h2>\n<p>A tuition teacher builds a simple website on a free plan to share class timings and notes. It works well for a year. Then a few parents ask whether they can pay fees online, and more students start visiting. At that point the site has become part of the business. The teacher upgrades to a paid plan so backups happen automatically and the site is never paused. Nothing needs to be rebuilt, and the cost is small compared to the value the site now brings. This is the path most successful small sites follow.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Is free hosting safe?</h3>\n<p>It can be, as long as the provider offers HTTPS, isolates accounts from each other and lets you keep backups. Your own habits, like strong passwords, matter just as much.</p>\n<h3>Will free hosting hurt my Google ranking?</h3>\n<p>Search engines care about speed, useful content and a good experience, not about how much you pay. A well-made site on free hosting can rank fine.</p>\n<h3>Can I upgrade without rebuilding my site?</h3>\n<p>On most providers, yes. Upgrading on the same platform usually keeps your files and settings in place.</p>\n\n<p>Free and paid hosting are not rivals. They are two steps on the same path. Use free hosting to learn and launch, and switch to paid when your website starts paying you back in visitors, customers or peace of mind.</p>\n</div>"},{"s":"how-to-choose-a-domain-name","t":"How to Choose a Domain Name That People Remember","c":"Domains & DNS","m":"A good domain name is short, easy to say and hard to misspell. These practical rules and examples will help you pick a name you will still be happy with years from now.","mt":"How to Choose a Domain Name People Remember","md":"Practical tips for choosing a domain name: keep it short, easy to spell and brandable, pick the right extension, and avoid common legal and spelling traps.","k":"how to choose a domain name, domain name tips, best domain extension, brandable domain, domain name ideas","w":1225,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Your domain name is the first thing many people learn about your website. It appears on business cards, in WhatsApp messages and in search results. Changing it later is possible, but it is a headache, so it pays to choose carefully at the start. Here is a practical way to do it.</p>\n\n<h2>Start with what the website is about</h2>\n<p>Before brainstorming names, write down three things in one line each: who the website is for, what it offers, and the feeling you want people to have. A bakery for office workers who want quick, healthy snacks might write \"office workers\", \"healthy snacks\", \"fresh and friendly\". These lines give you raw material for ideas and help you reject names that send the wrong message.</p>\n\n<h2>The rules that matter most</h2>\n<h3>1. Keep it short</h3>\n<p>Shorter names are easier to type, remember and fit on a logo. Aim for fewer than 15 characters if you can. Every extra word is another chance for someone to forget it.</p>\n<h3>2. Make it easy to say</h3>\n<p>Try the \"radio test\". Say the name out loud to a friend and ask them to type it. If they hesitate or ask \"how do you spell that?\", keep looking. Names that need to be explained lose visitors.</p>\n<h3>3. Avoid hyphens and numbers</h3>\n<p>People forget hyphens, and numbers raise the question of whether to write \"4\" or \"four\". Both create mistakes that send visitors to the wrong place.</p>\n<h3>4. Avoid confusing letter combinations</h3>\n<p>When two words join, they can create accidental words or double letters. \"Pen Island\" becomes penisland, which reads very differently. Write your name in lowercase without spaces and read it slowly before buying.</p>\n<h3>5. Leave room to grow</h3>\n<p>A name like <strong>delhicakes</strong> works until you open a shop in Pune or start selling cookies. A broader name, such as <strong>sweetcrumb</strong>, can grow with your business.</p>\n\n<h2>Brandable names versus keyword names</h2>\n<p>A keyword name describes what you do, like <strong>cheapflightsindia</strong>. A brandable name is a unique word or phrase, like <strong>zomato</strong> or <strong>swiggy</strong>. Keyword names explain themselves but can sound generic and are often taken. Brandable names stand out and are easier to protect, but you need to teach people what they mean.</p>\n<p>Search engines no longer give a big advantage to exact-match keyword domains. What matters more is the quality of your content. That makes a clean, memorable brand name the safer long-term choice for most projects.</p>\n\n<h2>Choosing the right extension</h2>\n<ul>\n<li><strong>.com</strong> is still the most familiar worldwide. If it is available at a fair price, it is a strong default.</li>\n<li><strong>.in</strong> tells visitors you serve India, which can build trust with local customers.</li>\n<li><strong>.org</strong> suits non-profits, communities and educational projects.</li>\n<li><strong>.dev, .io, .app</strong> are popular with technology projects.</li>\n<li>Newer extensions like <strong>.shop</strong> or <strong>.blog</strong> can be catchy, but some people still type .com out of habit.</li>\n</ul>\n<p>If your ideal .com is taken, look at what is actually on that site. If it belongs to a big company in your field, choosing the same name with another extension can confuse customers and even cause legal trouble.</p>\n\n<h2>Check for trademarks and social handles</h2>\n<p>Search the name on Google, in your country's trademark database and on the social platforms you plan to use. Matching handles on Instagram, YouTube and X make your brand easier to find. More importantly, you do not want to build a business on a name someone else has already registered as a trademark.</p>\n\n<h2>A simple brainstorming method</h2>\n<ol>\n<li>Write 20 words related to your audience, product and feeling.</li>\n<li>Combine pairs of them and say each pair out loud.</li>\n<li>Try small changes: add \"get\", \"my\", \"hq\" or \"studio\", or shorten a word.</li>\n<li>Cross out anything longer than three syllables per word or hard to spell.</li>\n<li>Check availability for your top ten in one go.</li>\n<li>Sleep on your favourite three and ask a few people from your audience which one they remember the next day.</li>\n</ol>\n\n<h2>Mistakes to avoid</h2>\n<ul>\n<li>Choosing a name only because it was cheap or available that minute.</li>\n<li>Copying the style of a famous brand too closely.</li>\n<li>Using trendy spellings that drop vowels, which people will type incorrectly.</li>\n<li>Forgetting to set the domain to auto-renew and losing it after a year.</li>\n<li>Registering the domain under someone else's account, such as a freelancer's. Always keep ownership in your own name and email.</li>\n</ul>\n\n<h2>Start without a domain if you need to</h2>\n<p>You do not have to buy a domain on day one. Many hosts give you a free subdomain such as <strong>yourname.sitelive365.com</strong>. You can build and test your site there, and connect a domain you buy later. This lets you choose the name once you are sure what the project will become.</p>\n\n<h2>Examples of good and weak names</h2>\n<p>Seeing names side by side often makes the rules click. Imagine a home tutor who teaches maths to school students.</p>\n<div style=\"overflow-x:auto;contain:inline-size;-webkit-overflow-scrolling:touch\"><table style=\"overflow-wrap:normal;word-break:normal\">\n<thead><tr><th>Name</th><th>Verdict</th><th>Why</th></tr></thead>\n<tbody>\n<tr><td>mathsmitra.in</td><td>Good</td><td>Short, easy to say, friendly, clearly about maths.</td></tr>\n<tr><td>best-maths-tuition-4u.com</td><td>Weak</td><td>Hyphens, a number and too many words.</td></tr>\n<tr><td>mthsclss.com</td><td>Weak</td><td>Missing vowels make it hard to spell after hearing it.</td></tr>\n<tr><td>numberhouse.com</td><td>Good</td><td>Brandable and leaves room to teach other subjects.</td></tr>\n<tr><td>sharmamathsclassesnoida.com</td><td>Weak</td><td>Very long and tied to one city.</td></tr>\n</tbody>\n</table></div>\n\n<h2>What to do when your perfect name is taken</h2>\n<p>It happens to almost everyone. Before settling for something awkward, try these approaches:</p>\n<ul>\n<li><strong>Add a short action word:</strong> getsweetcrumb, trysweetcrumb, joinsweetcrumb.</li>\n<li><strong>Add what you are:</strong> sweetcrumbbakery, sweetcrumbstudio.</li>\n<li><strong>Use a different extension</strong> if the existing site is unrelated and inactive.</li>\n<li><strong>Change one word</strong> for a synonym and say it out loud again.</li>\n<li><strong>Combine two meaningful words</strong> into a new one, the way many popular brands do.</li>\n</ul>\n<p>Avoid buying a name that is only available because someone is \"parking\" it for resale at a huge price, unless the name is truly central to your business. A slightly different name you can afford is usually the better deal.</p>\n\n<h2>Protecting the name once you have it</h2>\n<p>After registering, take three small steps. First, turn on auto-renew and make sure the payment method will still be valid next year. Second, turn on the registrar's privacy protection, if offered, so your personal phone number and address are not published. Third, enable two-step login on the registrar account. Domains are sometimes stolen through hacked email or registrar accounts, and recovering one is slow and stressful. These steps take ten minutes and protect something that may become very valuable.</p>\n<p>Finally, write the renewal date in your calendar a month before it is due, even with auto-renew on. Cards expire and banks block payments more often than people expect, and a reminder gives you time to fix it calmly.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Should my domain include my city?</h3>\n<p>Only if you will always serve that city. Local names can help local trust, but they limit growth.</p>\n<h3>Is it worth buying several extensions?</h3>\n<p>For a serious business, buying the .com and your country extension and pointing both to one site is a cheap way to protect the name.</p>\n<h3>Can I change my domain later?</h3>\n<p>Yes, but you will need to set up redirects so old links still work, and it can take time for search engines to update.</p>\n\n<p>A good domain name is easy to hear, easy to type and leaves room for your plans. Spend an evening on it, test it on real people, and you will have an address you can be proud to share for years.</p>\n</div>"},{"s":"subdomain-vs-custom-domain","t":"Subdomain vs Custom Domain: Which One Should You Use?","c":"Domains & DNS","m":"A free subdomain gets you online in minutes, while a custom domain builds a brand. Learn the real differences, the costs, and when it makes sense to switch.","mt":"Subdomain vs Custom Domain: Which Should You Use?","md":"Free subdomain or your own custom domain? Compare branding, SEO, cost and portability, and learn how to switch later without losing visitors.","k":"subdomain vs custom domain, free subdomain, custom domain benefits, connect custom domain, domain for website","w":1220,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>When you create a website on most hosting platforms, you get an address straight away, something like <strong>myshop.sitelive365.com</strong>. That is a subdomain. You can also connect a domain you own, such as <strong>myshop.in</strong>. Both point to the same website, so what is the real difference, and which should you use? Let's break it down.</p>\n\n<h2>What a subdomain actually is</h2>\n<p>A domain is read from right to left. In <strong>myshop.sitelive365.com</strong>, \"com\" is the extension, \"sitelive365\" is the main domain owned by the hosting provider, and \"myshop\" is a subdomain that the provider has given to you. It is a bit like having a room in a large building. The address works, but the building belongs to someone else.</p>\n<p>A custom domain is one you register and own yourself, like <strong>myshop.in</strong>. It is your own building with your own name on the gate.</p>\n\n<h2>Why subdomains are great for starting</h2>\n<ul>\n<li><strong>They are free.</strong> No registration or renewal costs.</li>\n<li><strong>They work instantly.</strong> There is no DNS to configure and no waiting.</li>\n<li><strong>They include SSL.</strong> Your site loads over HTTPS from the first minute.</li>\n<li><strong>They are perfect for testing.</strong> You can build, break and rebuild without anyone important watching.</li>\n</ul>\n<p>Students, developers trying out an idea and people building a first portfolio often never need more than a subdomain.</p>\n\n<h2>Why custom domains matter for serious projects</h2>\n<h3>Trust and branding</h3>\n<p>Customers are more comfortable paying or sharing details on <strong>myshop.in</strong> than on a long provider address. A custom domain looks established and is easier to print on packaging, visiting cards and social profiles.</p>\n<h3>Professional email</h3>\n<p>With your own domain, you can use an address like <strong>hello@myshop.in</strong> through an email service. That looks far more professional than a free webmail address.</p>\n<h3>Portability</h3>\n<p>This is the biggest reason. If you ever move to another host, your custom domain comes with you. Your links, search rankings and printed material keep working. A subdomain belongs to the provider, so moving means changing your address.</p>\n\n<h2>Does a subdomain hurt SEO?</h2>\n<p>Search engines can rank subdomains well. A helpful article on a subdomain can appear in results just like one on a custom domain. The real SEO cost appears later: if you move from a subdomain to a custom domain, you need redirects so search engines and visitors find the new address. If you know the site will become a business, connecting a custom domain early saves that work.</p>\n\n<h2>The cost of a custom domain</h2>\n<p>Common extensions like .com or .in usually cost a few hundred to around a thousand rupees a year, depending on the registrar and offers. Watch the renewal price, not just the first-year discount, and turn on auto-renew so the name never expires by accident.</p>\n\n<h2>How connecting a custom domain usually works</h2>\n<ol>\n<li>Register the domain with any registrar you trust.</li>\n<li>In your hosting dashboard, open your website and choose to connect a domain. Enter <strong>www.yourdomain.com</strong>.</li>\n<li>The dashboard shows a DNS record to add, usually a CNAME that points www to your site's address.</li>\n<li>Log in to your registrar, open DNS settings and add that record exactly as shown.</li>\n<li>Wait from a few minutes to a few hours. Once the record is found, the host issues an SSL certificate and your site opens on the new name.</li>\n</ol>\n<p>Your free subdomain usually keeps working too, which is handy during the switch.</p>\n\n<h2>The root domain question</h2>\n<p>Many registrars do not allow a CNAME record on the bare domain (<strong>yourdomain.com</strong> without www). The common solution is to connect <strong>www.yourdomain.com</strong> and set up a forward or redirect from the bare domain to the www version in your registrar's panel. Some DNS providers support a feature called CNAME flattening or ALIAS records that solves this directly.</p>\n\n<h2>Which one should you choose?</h2>\n<div style=\"overflow-x:auto;contain:inline-size;-webkit-overflow-scrolling:touch\"><table style=\"overflow-wrap:normal;word-break:normal\">\n<thead><tr><th>Situation</th><th>Best choice</th></tr></thead>\n<tbody>\n<tr><td>Learning or practising</td><td>Subdomain</td></tr>\n<tr><td>Personal portfolio for job applications</td><td>Either; a custom domain looks sharper</td></tr>\n<tr><td>Testing a business idea</td><td>Subdomain first, custom domain once it works</td></tr>\n<tr><td>Online shop or service taking payments</td><td>Custom domain</td></tr>\n<tr><td>Brand you plan to print and advertise</td><td>Custom domain from the start</td></tr>\n</tbody>\n</table></div>\n\n<h2>Switching later without losing visitors</h2>\n<ul>\n<li>Connect the custom domain and confirm it loads with HTTPS.</li>\n<li>Update links on your social profiles and business listings.</li>\n<li>Add the new domain to Google Search Console and submit your sitemap.</li>\n<li>If possible, redirect the old address to the new one so old links still land in the right place.</li>\n</ul>\n\n<h2>What visitors notice first</h2>\n<p>Most visitors decide whether to trust a website within a few seconds, and the address bar is part of that judgement. A short custom domain feels like a real business. A long address with a provider's name feels like a personal or test project. Neither is wrong, but you should choose deliberately.</p>\n<p>The same applies when you share a link. On WhatsApp or Instagram, a clean link like <strong>sweetcrumb.in/menu</strong> is easier to read, remember and type than a long subdomain path. If people will hear your address on a phone call or see it on a printed banner, short and simple wins every time.</p>\n\n<h2>A sensible way to move from subdomain to custom domain</h2>\n<ol>\n<li><strong>Finish the site on the subdomain.</strong> Use it as your workshop. Test every page on a phone and a laptop.</li>\n<li><strong>Buy the domain</strong> once you are happy with the name, and keep the account in your own name.</li>\n<li><strong>Connect it</strong> through your hosting dashboard and add the DNS record it shows.</li>\n<li><strong>Check HTTPS</strong> on both the www and bare versions.</li>\n<li><strong>Update every place</strong> your old link appears: social bios, Google Business Profile, email signature and printed material.</li>\n<li><strong>Tell search engines</strong> by adding the new domain in Search Console and submitting a sitemap.</li>\n</ol>\n<p>Doing it in this order means visitors never see a half-finished site on your shiny new domain, and you avoid broken links.</p>\n\n<h2>Common worries, answered</h2>\n<p><strong>\"Will I have to pay for SSL on my custom domain?\"</strong> On modern hosting, SSL for connected domains is usually issued automatically and free.</p>\n<p><strong>\"What if I let the domain expire?\"</strong> Your website files remain on the host, but visitors using the domain will not reach it, and someone else could register the name. Auto-renew prevents this.</p>\n<p><strong>\"Can I point one domain to two websites?\"</strong> Not the same name, but you can use different subdomains, such as <strong>shop.yourdomain.com</strong> for one site and <strong>blog.yourdomain.com</strong> for another.</p>\n<p><strong>\"Is a subdomain on my own domain the same as a free subdomain?\"</strong> No. <strong>blog.yourdomain.com</strong> belongs to you because the main domain is yours, so it moves with you to any host. A free subdomain on a provider's domain stays with that provider.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Can I use both at the same time?</h3>\n<p>Yes. Usually both addresses open the same site. For search engines, it is best to promote one main address consistently.</p>\n<h3>Do I lose my files when I add a domain?</h3>\n<p>No. Connecting a domain only changes how people reach the site. Your files and database stay exactly where they are.</p>\n<h3>What if my DNS change does not work?</h3>\n<p>Double-check the record type, name and value for typos, and give it time. DNS changes can take a few hours to spread.</p>\n\n<p>Use a subdomain to start fast and learn without spending money. Move to a custom domain when the website starts to represent you or your business. The switch is a small task, and the trust it brings is worth it.</p>\n</div>"},{"s":"how-dns-works-simple-explanation","t":"How DNS Works: A Simple Explanation With Everyday Examples","c":"Domains & DNS","m":"DNS turns names like example.com into the numeric addresses computers use. This guide explains records, propagation and common problems using everyday examples instead of jargon.","mt":"How DNS Works: A Simple Guide With Everyday Examples","md":"A clear, beginner-friendly explanation of DNS: what A, CNAME, TXT and MX records do, why changes take time, and how to fix common DNS mistakes.","k":"how dns works, dns records explained, a record, cname record, dns propagation, txt record","w":1294,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>DNS is one of those things that works so smoothly that most people never think about it, until they connect a domain to a website and something does not load. Then suddenly words like A record, CNAME and propagation appear. This guide explains DNS with everyday comparisons so the next time you edit a record, you know exactly what you are doing.</p>\n\n<h2>The phone contacts comparison</h2>\n<p>Your phone does not dial names. It dials numbers. You save \"Mum\" in your contacts so you never have to remember her number. When you tap her name, the phone looks up the number and calls it.</p>\n<p>The internet works the same way. Computers connect using numbers called IP addresses, like <strong>192.0.2.10</strong>. People prefer names like <strong>example.com</strong>. The Domain Name System, or DNS, is the giant contact list that turns names into numbers.</p>\n\n<h2>What happens when you type a website address</h2>\n<ol>\n<li>Your browser checks whether it already knows the number for that name from a recent visit.</li>\n<li>If not, it asks a DNS resolver, usually run by your internet provider or a public service.</li>\n<li>The resolver asks a chain of servers: first who handles \".com\", then who handles \"example.com\".</li>\n<li>The server responsible for example.com, called the authoritative name server, replies with the answer.</li>\n<li>The resolver passes the number back to your browser and remembers it for a while.</li>\n</ol>\n<p>This normally takes a few milliseconds. The \"remembering\" part, called caching, is what makes the internet fast, and it is also why DNS changes are not instant.</p>\n\n<h2>The records you will actually use</h2>\n<h3>A record</h3>\n<p>Points a name directly to an IPv4 address. Example: <strong>example.com → 192.0.2.10</strong>. Use it when your host gives you a server IP.</p>\n<h3>AAAA record</h3>\n<p>The same as an A record, but for the newer, longer IPv6 addresses.</p>\n<h3>CNAME record</h3>\n<p>Points one name to another name instead of a number. Example: <strong>www.example.com → mysite.sitelive365.com</strong>. It is like saving a contact as \"same number as Office\". If the office number changes, everyone pointing to it follows automatically. Hosting platforms often ask for a CNAME because they can move your site between servers without you changing anything.</p>\n<h3>MX record</h3>\n<p>Tells the world which servers receive email for your domain. If you use an email service for <strong>you@example.com</strong>, it will give you MX records to add.</p>\n<h3>TXT record</h3>\n<p>Holds a piece of text. It is used to prove you own a domain and to set up email security. When a service asks you to \"verify your domain\", it usually gives you a TXT record.</p>\n<h3>NS record</h3>\n<p>Says which name servers are in charge of your domain. Changing these hands control of all your DNS to another provider, so change them only on purpose.</p>\n\n<h2>What \"propagation\" really means</h2>\n<p>When you change a record, the change is saved immediately on your DNS provider. But resolvers around the world may still remember the old answer until its time-to-live, or TTL, runs out. The TTL is a number of seconds attached to each record. If it was set to one hour, some visitors may see the old site for up to an hour.</p>\n<p>That is why people say \"DNS can take up to 24 or 48 hours\". In practice, most changes are visible within minutes to a few hours. If you plan a big move, lowering the TTL a day before helps the switch happen faster.</p>\n\n<h2>Common mistakes and how to fix them</h2>\n<ul>\n<li><strong>Typing the full domain in the name field.</strong> Many panels add your domain automatically. Entering \"www.example.com\" may create \"www.example.com.example.com\". Usually you type just \"www\".</li>\n<li><strong>Adding a CNAME on the bare domain.</strong> Most providers do not allow a CNAME at the root. Use www for the CNAME and forward the bare domain, or use your provider's ALIAS or flattening feature.</li>\n<li><strong>Leaving an old record in place.</strong> Two conflicting records for the same name can make visitors land on different servers at random. Remove the old one.</li>\n<li><strong>Editing DNS at the wrong place.</strong> If your domain uses another company's name servers, changes at your registrar will do nothing. Check the NS records to see where DNS is really managed.</li>\n<li><strong>Extra spaces or missing dots.</strong> Copy values exactly as given and paste carefully.</li>\n</ul>\n\n<h2>How to check your DNS yourself</h2>\n<p>You do not need special skills to see what the world sees. Free online DNS lookup tools let you type a name and record type and show the answer from different countries. On a computer, the command <code>nslookup www.example.com</code> in a terminal shows the current answer. If the answer matches what your host asked for, you are done and just waiting for caches to update.</p>\n\n<h2>A worked example</h2>\n<p>Say you built a site at <strong>bakery.sitelive365.com</strong> and bought <strong>sweetcrumb.in</strong>. Your host asks you to add a CNAME record: name <strong>www</strong>, value <strong>bakery.sitelive365.com</strong>. You log in to your registrar, open DNS management, add the record and save. You then set a forward from <strong>sweetcrumb.in</strong> to <strong>https://www.sweetcrumb.in</strong>. An hour later, both addresses open your bakery site with a padlock in the browser.</p>\n\n<h2>Where your DNS is actually managed</h2>\n<p>A common source of confusion is that three different companies can be involved in one website: the registrar where you bought the domain, the DNS provider that answers questions about it, and the host that runs the site. Sometimes one company does all three, and sometimes they are separate.</p>\n<p>To find out who manages your DNS, look at the name servers listed for your domain at your registrar. If they belong to the registrar, you edit records there. If they point to another service, such as Cloudflare, you must edit records in that service. Editing in the wrong place is the most common reason a \"correct\" record seems to do nothing.</p>\n\n<h2>A short checklist before you change any record</h2>\n<ul>\n<li>Take a screenshot of the existing records so you can undo a mistake.</li>\n<li>Read the instructions from your host twice and note the record type, name and value.</li>\n<li>Check whether a record with the same name already exists and whether it should be replaced.</li>\n<li>Leave MX and TXT records for email alone unless you are changing email.</li>\n<li>After saving, test with an online lookup tool rather than only refreshing your browser.</li>\n</ul>\n\n<h2>DNS and email: a quick warning</h2>\n<p>If your domain already sends and receives email, be careful when changing name servers or deleting records. Email depends on MX records and on TXT records named SPF, DKIM and DMARC. Removing them can stop your email silently, and you might not notice until customers complain. When moving DNS to a new provider, copy every existing record first, including the email ones, so nothing is lost.</p>\n\n<h2>Why DNS also matters for security</h2>\n<p>Because DNS decides where visitors are sent, anyone who gains control of your registrar or DNS account can redirect your domain to a fake website. Protect these accounts with a strong password and two-step login, and keep the recovery email up to date. Some registrars also offer a \"registrar lock\" that blocks unauthorised transfers. It is free on many registrars and worth turning on.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Is DNS the same as hosting?</h3>\n<p>No. DNS only points names to servers. Hosting is the server that holds your site.</p>\n<h3>Why does my site work on my phone but not my laptop?</h3>\n<p>Each device and network may have cached a different answer. Wait a little, or clear your browser and DNS cache.</p>\n<h3>Can a DNS mistake delete my website?</h3>\n<p>No. It only affects where people are sent. Fix the record and the site appears again.</p>\n\n<p>Once you see DNS as a contact list with a short memory, most of the confusion disappears. Add the record your host asks for, double-check it, give it a little time, and your domain will find its way home.</p>\n</div>"},{"s":"what-is-ssl-certificate-https","t":"What Is an SSL Certificate and Why Every Website Needs HTTPS","c":"Security","m":"The padlock in the address bar is more than decoration. Learn what SSL certificates do, how HTTPS protects your visitors, and how to fix the most common certificate warnings.","mt":"What Is an SSL Certificate? Why Your Site Needs HTTPS","md":"Understand SSL certificates and HTTPS in simple words: what they protect, the types of certificates, how to fix mixed content and common SSL errors.","k":"what is ssl certificate, https, ssl for website, mixed content, free ssl, padlock in browser","w":1325,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>A few years ago, only shopping and banking websites bothered with HTTPS. Today, browsers warn visitors when any page is not secure, and search engines quietly prefer secure sites. If you run a website of any kind, you need an SSL certificate. The good news is that it is now usually free and automatic. This guide explains what it does and how to avoid the problems people commonly run into.</p>\n\n<h2>What SSL actually does</h2>\n<p>When someone visits your website, information travels between their device and your server through many networks: their Wi-Fi router, their internet provider, and several other machines along the way. Without encryption, anyone sitting on one of those networks could read the data or even change it. That includes passwords, contact form messages and payment details.</p>\n<p>An SSL certificate allows the browser and the server to set up an encrypted connection. The data still travels the same route, but it is scrambled so that only the browser and the server can read it. The technical name for the modern version is TLS, but almost everyone still says SSL.</p>\n<p>The certificate also proves identity. It tells the browser, \"this server really is example.com\". A trusted organisation, called a certificate authority, checks that the person requesting the certificate controls the domain before issuing it.</p>\n\n<h2>How to tell whether a site uses HTTPS</h2>\n<ul>\n<li>The address starts with <strong>https://</strong> instead of <strong>http://</strong>.</li>\n<li>Most browsers show a padlock or a settings icon next to the address.</li>\n<li>Clicking that icon shows the certificate details, including who issued it and when it expires.</li>\n</ul>\n<p>If a browser shows \"Not secure\", the page is either using plain HTTP or something is wrong with the certificate.</p>\n\n<h2>Why HTTPS matters even for a small blog</h2>\n<h3>Visitor trust</h3>\n<p>A \"Not secure\" label is enough to make many people leave, especially on pages with a form. Even if you never ask for a password, the warning makes the whole site look careless.</p>\n<h3>Privacy</h3>\n<p>HTTPS hides which pages on your site a visitor reads from people on the same network. That matters for health, finance and personal topics.</p>\n<h3>Protection from tampering</h3>\n<p>Some networks inject advertisements or scripts into unencrypted pages. HTTPS prevents that, so your visitors see exactly what you published.</p>\n<h3>Search and browser features</h3>\n<p>Search engines use HTTPS as a small ranking signal, and many modern browser features, such as location access and some payment tools, only work on secure pages.</p>\n\n<h2>Types of certificates</h2>\n<div style=\"overflow-x:auto;contain:inline-size;-webkit-overflow-scrolling:touch\"><table style=\"overflow-wrap:normal;word-break:normal\">\n<thead><tr><th>Type</th><th>What is checked</th><th>Who uses it</th></tr></thead>\n<tbody>\n<tr><td>Domain Validated (DV)</td><td>That you control the domain</td><td>Almost all websites, blogs and small businesses</td></tr>\n<tr><td>Organisation Validated (OV)</td><td>Domain plus basic company details</td><td>Companies that want their name in the certificate</td></tr>\n<tr><td>Extended Validation (EV)</td><td>Strict legal checks on the company</td><td>Some banks and large enterprises</td></tr>\n</tbody>\n</table></div>\n<p>For nearly every website, a free DV certificate gives exactly the same encryption strength as an expensive one. The difference is only in how much identity checking is done, and modern browsers no longer show a green company name for EV certificates.</p>\n\n<h2>Free certificates and automatic renewal</h2>\n<p>Organisations such as Let's Encrypt issue free certificates, and many hosts and networks like Cloudflare set them up automatically. These certificates usually last 90 days and renew themselves before they expire. On a modern host you rarely need to touch anything: create the site, and the padlock appears within minutes.</p>\n<p>If you connect your own domain, the certificate is issued once the domain's DNS points to your host. That is why HTTPS sometimes takes a little while to start working after you add a domain.</p>\n\n<h2>The most common SSL problems and how to fix them</h2>\n<h3>Mixed content</h3>\n<p>Your page loads over HTTPS, but an image, script or font is still loaded from an <strong>http://</strong> address. Browsers may block it or remove the padlock. Fix it by changing those links to <strong>https://</strong> or to relative paths like <code>/images/logo.png</code>. In WordPress, update the site address in Settings to start with https, and search your content for old http links.</p>\n<h3>Certificate name mismatch</h3>\n<p>The certificate was issued for <strong>www.example.com</strong> but someone visited <strong>example.com</strong>, or the other way around. Make sure both versions are covered, or redirect one to the other.</p>\n<h3>Expired certificate</h3>\n<p>Automatic renewal failed, often because the domain's DNS changed. Check that the domain still points to your host, and ask the host to reissue the certificate.</p>\n<h3>Redirect loops</h3>\n<p>If you force HTTPS on your server and a proxy in front of it also forces HTTPS in a different way, pages can bounce back and forth forever. Use one consistent setting and test after each change.</p>\n\n<h2>Forcing HTTPS for every visitor</h2>\n<p>Once your certificate works, send everyone to the secure version automatically. Many dashboards have a \"force HTTPS\" option. On Apache servers you can also add a redirect rule to the <code>.htaccess</code> file in your website folder:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>RewriteEngine On\nRewriteCond %{HTTPS} off\nRewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]</code></pre>\n<p>Test a few pages afterwards, including forms, to make sure nothing broke.</p>\n\n<h2>What HTTPS does not do</h2>\n<p>It is worth being clear about the limits. HTTPS protects data while it travels. It does not make a website safe if the site itself is hacked, if passwords are weak, or if outdated plugins let attackers in. Scammers can also get valid certificates for fake websites, so a padlock alone does not prove a site is honest. HTTPS is one layer of security, not the whole house.</p>\n\n<h2>A quick SSL checklist</h2>\n<ul>\n<li>Your home page and every inner page load with https.</li>\n<li>Both the www and non-www addresses work, or one redirects to the other.</li>\n<li>No mixed content warnings appear in the browser's developer console.</li>\n<li>Forms submit to https addresses.</li>\n<li>The certificate's expiry date is weeks away, and renewal is automatic.</li>\n</ul>\n\n<h2>How the secure connection is set up, step by step</h2>\n<p>You do not need to know the mathematics to understand the idea. When a browser connects to an HTTPS website, a short conversation called a handshake happens first:</p>\n<ol>\n<li>The browser says hello and lists the encryption methods it supports.</li>\n<li>The server replies with its choice and sends its certificate.</li>\n<li>The browser checks that the certificate is valid, has not expired, matches the domain and was issued by an authority it trusts.</li>\n<li>Both sides agree on a secret key that only they know, without ever sending that key in a form someone could read.</li>\n<li>From then on, every piece of data is encrypted with that key.</li>\n</ol>\n<p>This all happens in a fraction of a second, and modern protocols have made it even faster by reducing the number of round trips. Your visitors never notice it, which is exactly how good security should feel.</p>\n\n<h2>Moving an existing site from HTTP to HTTPS</h2>\n<p>If you have an older site that still runs on plain HTTP, the move is straightforward but deserves a little planning. First, make sure the certificate is active and the site loads correctly at the https address. Next, update internal links, image paths and your site settings to use https. Then add a permanent 301 redirect from http to https so old links and bookmarks still work. Finally, update the address in Google Search Console and any analytics tools, and check a handful of important pages for mixed content warnings. Done in this order, visitors and search engines move over smoothly without broken pages.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Do I need to pay for SSL?</h3>\n<p>Not for a normal website. Free certificates provide the same encryption as paid ones.</p>\n<h3>Will HTTPS make my site slower?</h3>\n<p>Modern servers handle encryption with very little overhead, and newer protocols that require HTTPS often make sites faster overall.</p>\n<h3>My padlock disappeared on one page. Why?</h3>\n<p>Almost always mixed content. Open the browser console and look for warnings about resources loaded over http.</p>\n\n<p>HTTPS used to be a premium feature. Now it is the baseline that visitors and browsers expect. Make sure it is on, keep an eye out for mixed content, and your visitors will see the padlock every time they arrive.</p>\n</div>"},{"s":"how-to-upload-website-ftp-filezilla","t":"How to Upload a Website Using FTP and FileZilla, Step by Step","c":"Tutorials","m":"FTP is the fastest way to move a whole website from your computer to your server. This step-by-step FileZilla guide covers connecting securely, uploading, permissions and fixing common errors.","mt":"Upload a Website With FTP and FileZilla: Step by Step","md":"A clear FileZilla tutorial: connect to your host with secure FTP, upload files to public_html, set permissions and fix common FTP connection errors.","k":"filezilla tutorial, how to upload website ftp, ftp upload, explicit ftp over tls, public_html","w":1244,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>A browser-based file manager is perfect for editing a single file or uploading a few images. When you need to move a whole website, with hundreds of files and folders, FTP is faster and more reliable. FileZilla is a free program that makes FTP easy, and you only need to set it up once. This guide walks through the whole process.</p>\n\n<h2>What FTP is</h2>\n<p>FTP stands for File Transfer Protocol. It is a standard way for your computer to talk to a server and copy files back and forth. Plain FTP sends everything, including your password, without encryption. That is why most good hosts require <strong>FTP over TLS</strong>, sometimes called FTPS, which encrypts the connection. FileZilla supports it out of the box.</p>\n\n<h2>What you need before starting</h2>\n<ul>\n<li>FileZilla Client, downloaded from the official FileZilla website. Make sure you pick the client, not the server.</li>\n<li>Your FTP details from your hosting dashboard: the <strong>host</strong> (server name), your <strong>username</strong> and your <strong>password</strong>.</li>\n<li>The website files on your computer, ideally in one folder.</li>\n</ul>\n<p>On many hosts, the FTP username and the hosting username are the same. Copy them exactly, because FTP usernames are case sensitive and often include underscores.</p>\n\n<h2>Step 1: Open the Site Manager</h2>\n<p>You could type your details into the quick connect bar at the top of FileZilla, but the Site Manager is better because it saves your settings and lets you choose encryption properly. Click <strong>File → Site Manager → New site</strong> and give it a name, such as \"My website\".</p>\n\n<h2>Step 2: Enter the connection settings</h2>\n<ul>\n<li><strong>Protocol:</strong> FTP - File Transfer Protocol</li>\n<li><strong>Host:</strong> the server name from your dashboard</li>\n<li><strong>Port:</strong> leave empty or use 21</li>\n<li><strong>Encryption:</strong> Require explicit FTP over TLS</li>\n<li><strong>Logon Type:</strong> Normal (or \"Ask for password\" if you share the computer)</li>\n<li><strong>User</strong> and <strong>Password:</strong> your FTP login</li>\n</ul>\n<p>Click <strong>Connect</strong>. The first time, FileZilla shows the server's certificate and asks whether you trust it. Check that the host name matches your server and tick \"Always trust this certificate\" before clicking OK.</p>\n\n<h2>Step 3: Understand the two panels</h2>\n<p>FileZilla shows your computer on the left and the server on the right. Each side has a folder tree at the top and the contents of the selected folder below. At the bottom, a queue shows transfers in progress and any that failed.</p>\n<p>On the server side, open the folder where your website lives. On many hosts it is called <strong>public_html</strong>. Files placed there are visible to visitors. Files outside it, such as a \"private\" folder, are not reachable from a browser, which is useful for configuration files and backups.</p>\n\n<h2>Step 4: Upload your files</h2>\n<ol>\n<li>On the left, open the folder that contains your website files.</li>\n<li>On the right, open <strong>public_html</strong>.</li>\n<li>Select the files and folders on the left, including <code>index.html</code> or <code>index.php</code>.</li>\n<li>Drag them to the right panel, or right-click and choose <strong>Upload</strong>.</li>\n<li>Watch the queue at the bottom until it finishes.</li>\n</ol>\n<p>A common mistake is uploading the folder itself instead of its contents. If your files end up in <strong>public_html/my-website/index.html</strong>, the home page will be at <strong>yoursite.com/my-website/</strong> instead of the main address. Upload the contents directly into public_html.</p>\n\n<h2>Step 5: Check the website</h2>\n<p>Open your website address in a browser. If you still see an old page or the host's default welcome page, refresh with Ctrl+F5, or check that your home page file is named <code>index.html</code> or <code>index.php</code> in lowercase. Delete any default placeholder file that might be taking priority.</p>\n\n<h2>Overwriting and syncing changes</h2>\n<p>When you upload a file that already exists, FileZilla asks what to do. \"Overwrite if source newer\" is a sensible choice when you are updating a site, because it only replaces files you have changed. For large sites, you can also use <strong>View → Directory comparison</strong> to highlight files that differ between your computer and the server.</p>\n\n<h2>File permissions in plain words</h2>\n<p>Every file on a Linux server has permissions that decide who can read, write or run it. You can see them in FileZilla's server panel and change them with right-click → File permissions. For most websites:</p>\n<ul>\n<li>Folders: <strong>755</strong></li>\n<li>Files: <strong>644</strong></li>\n<li>Sensitive configuration files: <strong>600</strong> or <strong>640</strong> if your host recommends it</li>\n</ul>\n<p>Never set files to 777. It allows anyone on the server to change them and is a common way websites get infected.</p>\n\n<h2>Fixing common errors</h2>\n<h3>\"530 Login incorrect\"</h3>\n<p>The username or password is wrong. Copy both again from the dashboard, check for spaces, and remember that passwords are case sensitive. If you recently reset the password, use the new one.</p>\n<h3>\"Connection timed out\"</h3>\n<p>Your network may be blocking FTP, or you may be using the wrong host name. Try another network, such as your phone's hotspot, and double-check the host.</p>\n<h3>\"Failed to retrieve directory listing\"</h3>\n<p>Usually a passive mode or firewall issue. In FileZilla, open <strong>Edit → Settings → Connection → FTP</strong> and make sure the transfer mode is <strong>Passive</strong>.</p>\n<h3>\"The server does not allow unencrypted FTP\"</h3>\n<p>Change Encryption in the Site Manager to \"Require explicit FTP over TLS\".</p>\n<h3>Uploads stop halfway</h3>\n<p>Very large files or unstable connections can fail. Retry from the \"Failed transfers\" tab, or upload a ZIP and extract it with your host's file manager if it supports that.</p>\n\n<h2>Security tips</h2>\n<ul>\n<li>Always use FTP over TLS, never plain FTP.</li>\n<li>Do not save your password in FileZilla on a shared or office computer.</li>\n<li>Change your FTP password if you shared it with a freelancer whose work is finished.</li>\n<li>Keep a copy of your files on your computer. FTP makes restoring them very quick.</li>\n</ul>\n\n<h2>A workflow that saves time on every update</h2>\n<p>Once you have uploaded a site the first time, updates become much quicker if you follow the same routine each time:</p>\n<ol>\n<li>Edit files on your computer, never directly on the server, so your computer always has the latest version.</li>\n<li>Test the change locally or on a staging copy if you have one.</li>\n<li>Connect with the Site Manager entry you saved.</li>\n<li>Upload only the files you changed. FileZilla's \"Overwrite if source newer\" option makes this automatic.</li>\n<li>Open the page in a private browser window to avoid seeing an old cached copy.</li>\n<li>Disconnect when you finish.</li>\n</ol>\n<p>Working this way means your computer holds a complete, up-to-date copy of the website at all times. If the server is ever damaged, you can upload everything again in minutes.</p>\n\n<h2>Downloading a backup with FTP</h2>\n<p>FTP works in both directions. To back up your files, create a folder on your computer named with today's date, select everything in <strong>public_html</strong> on the right panel and drag it to that folder on the left. For a WordPress site, remember that the database is separate, so export it as well, either from phpMyAdmin or your host's backup tool. Files plus database together make a complete backup.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Is FTP better than the file manager?</h3>\n<p>For many files or big uploads, yes. For quick edits, the browser file manager is simpler.</p>\n<h3>Can I use FTP on my phone?</h3>\n<p>Yes, there are FTP apps for Android and iOS, but a computer is far more comfortable for website work.</p>\n<h3>What is SFTP?</h3>\n<p>It is a different protocol that runs over SSH. Some hosts offer it, others only offer FTP over TLS. Both encrypt your connection.</p>\n\n<p>Once FileZilla is set up, publishing an update becomes a two-minute job: open the Site Manager, connect, drag your changed files across and refresh your browser. It is one of the most useful skills a website owner can learn.</p>\n</div>"},{"s":"phpmyadmin-beginners-guide-mysql","t":"Getting Started With phpMyAdmin: Manage Your MySQL Database Without Fear","c":"Tutorials","m":"phpMyAdmin looks intimidating at first, but you only need a handful of features to manage a website database. Learn to browse tables, edit rows, run safe queries, and import or export backups.","mt":"phpMyAdmin for Beginners: Manage MySQL Safely","md":"A friendly phpMyAdmin guide: understand databases and tables, edit data safely, export and import backups, and avoid mistakes that can break your website.","k":"phpmyadmin tutorial, mysql database beginners, export database phpmyadmin, import sql file, manage mysql","w":1243,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>If your website runs WordPress or any PHP application, most of its important content lives in a MySQL database, not in files. Posts, pages, users, settings and orders are all stored there. phpMyAdmin is a web tool that lets you look inside that database and change it. It has dozens of buttons, which can feel scary. In practice, you will use only a few of them. This guide focuses on those.</p>\n\n<h2>Databases, tables, rows and columns</h2>\n<p>Picture a database as a spreadsheet file with several sheets. Each sheet is a <strong>table</strong>. A WordPress database, for example, has tables for posts, users, comments and options. Each table has <strong>columns</strong>, like \"title\" or \"email\", and each entry is a <strong>row</strong>. A blog post is one row in the posts table.</p>\n<p>Every database also has a <strong>database user</strong> with a password. Your website uses this user to connect. phpMyAdmin logs in with the same kind of credentials.</p>\n\n<h2>Opening phpMyAdmin</h2>\n<p>Most hosting dashboards have a link to phpMyAdmin next to your database. You log in with the database username and password shown in your dashboard, not your hosting account password. After logging in, the left side lists your databases. Click one to see its tables.</p>\n\n<h2>Before you change anything: make a backup</h2>\n<p>This is the most important rule. A single wrong click in phpMyAdmin can delete data instantly, and there is no undo button. Before editing anything, export a backup:</p>\n<ol>\n<li>Select your database on the left.</li>\n<li>Click the <strong>Export</strong> tab.</li>\n<li>Keep the export method as <strong>Quick</strong> and the format as <strong>SQL</strong>.</li>\n<li>Click <strong>Export</strong> (or Go). A <code>.sql</code> file downloads to your computer.</li>\n</ol>\n<p>Keep this file somewhere safe with the date in its name. If something goes wrong, you can import it to restore everything.</p>\n\n<h2>Browsing a table</h2>\n<p>Click a table name to open the <strong>Browse</strong> tab. You will see its rows, 25 at a time. You can sort by clicking column headings and use the search tab to find specific rows. This is a safe way to explore, because browsing never changes anything.</p>\n\n<h2>Editing a single row</h2>\n<p>Next to each row there are <strong>Edit</strong>, <strong>Copy</strong> and <strong>Delete</strong> links. Click Edit to open a form with every column. Change the value you need and click Go. Common real-world examples:</p>\n<ul>\n<li>Fixing a typo in a setting that the website's admin panel does not show.</li>\n<li>Changing the site address in WordPress's <strong>options</strong> table (the <code>siteurl</code> and <code>home</code> rows) after moving to a new domain.</li>\n<li>Updating a user's email address when they cannot log in.</li>\n</ul>\n<p>Only change values you understand. Some columns contain serialized data, which looks like <code>a:2:{s:4:\"name\";...}</code>. Editing those by hand often breaks them, because the numbers describe the length of each text. Use the application's own settings or a proper search-and-replace tool for those.</p>\n\n<h2>Running SQL queries carefully</h2>\n<p>The <strong>SQL</strong> tab lets you type commands directly. Reading queries are safe:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>SELECT * FROM wp_users;\nSELECT COUNT(*) FROM wp_posts WHERE post_status = 'publish';</code></pre>\n<p>Queries that change data need care:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>UPDATE wp_options SET option_value = 'https://www.example.com' WHERE option_name = 'siteurl';</code></pre>\n<p>Notice the <code>WHERE</code> part. An <code>UPDATE</code> or <code>DELETE</code> without <code>WHERE</code> changes every row in the table. Before running one, write the same condition as a <code>SELECT</code> and check that it returns only the rows you expect. Then change SELECT to UPDATE or DELETE.</p>\n\n<h2>Importing a database</h2>\n<p>You import when you move a website to a new host or restore a backup:</p>\n<ol>\n<li>Create an empty database and user in your hosting dashboard, or select the existing database you want to restore.</li>\n<li>Open it in phpMyAdmin and click the <strong>Import</strong> tab.</li>\n<li>Choose your <code>.sql</code> or <code>.sql.gz</code> file and click Import.</li>\n</ol>\n<p>If the file is too large for the upload limit, compress it as <code>.sql.gz</code>, split it, or ask your host whether they offer a restore tool. Many hosting dashboards can restore backups with one click, which avoids the size limit completely.</p>\n\n<h2>Common errors and what they mean</h2>\n<h3>\"Access denied for user\"</h3>\n<p>The database username or password is wrong, or the user does not have rights to that database. Check the credentials in your dashboard.</p>\n<h3>\"Table already exists\" during import</h3>\n<p>You are importing into a database that already has the same tables. Either import into an empty database or tick the option to drop tables first, after you have a backup.</p>\n<h3>\"#1064 - You have an error in your SQL syntax\"</h3>\n<p>There is a typo in a query, often a missing quote or comma. Read the part of the query shown in the message.</p>\n<h3>Website shows \"Error establishing a database connection\"</h3>\n<p>This is a website problem rather than a phpMyAdmin one. The database details in your site's configuration file, such as <code>wp-config.php</code>, do not match the database name, user, password or host.</p>\n\n<h2>Good habits for database safety</h2>\n<ul>\n<li>Export a backup before every change, and regularly even when you are not changing anything.</li>\n<li>Use a strong, unique database password. You never need to type it often, so make it long.</li>\n<li>Do not share phpMyAdmin access. Give developers their own credentials if possible, and change them after the job.</li>\n<li>Log out when you finish, especially on shared computers.</li>\n<li>Delete test databases you no longer use, so there is less to protect.</li>\n</ul>\n\n<h2>A real example: resetting a forgotten WordPress password</h2>\n<p>Sometimes the email-based password reset does not work, perhaps because the site cannot send email. phpMyAdmin offers a safe way back in:</p>\n<ol>\n<li>Export a backup of the database first.</li>\n<li>Open the <strong>users</strong> table (it may be called <code>wp_users</code> or have a different prefix).</li>\n<li>Find your username and click <strong>Edit</strong>.</li>\n<li>In the <code>user_pass</code> row, choose <strong>MD5</strong> from the Function drop-down and type a new temporary password in the value box.</li>\n<li>Click Go, then log in to WordPress with the temporary password.</li>\n<li>Immediately change the password from your WordPress profile. WordPress will store it with its own stronger hashing.</li>\n</ol>\n<p>This shows the general pattern for working in phpMyAdmin: back up, change one thing, test, and tidy up afterwards.</p>\n\n<h2>Keeping the database tidy</h2>\n<p>Over time, databases collect clutter: old post revisions, spam comments, expired temporary data. A tidy database is quicker to back up and restore. Use your application's own cleanup tools where possible, such as emptying spam comments in WordPress, rather than deleting rows by hand. phpMyAdmin's <strong>Optimize table</strong> option, found in the table operations menu, can reclaim space after large deletions.</p>\n<p>It also helps to check the size of each table once in a while. The Structure view of a database lists every table with its size. If one table is unexpectedly huge, such as a log or session table, it is often a sign that a plugin is storing more data than it should, and worth investigating before it slows the site down.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Can I break my website with phpMyAdmin?</h3>\n<p>Yes, if you delete or change the wrong data. That is why backups come first. With a backup, any mistake is fixable.</p>\n<h3>Do I need to learn SQL?</h3>\n<p>Not to get started. Browsing, editing rows, exporting and importing cover most needs. Learning simple SELECT queries is a useful next step.</p>\n<h3>What is the difference between a database user and my login?</h3>\n<p>Your hosting login opens the dashboard. The database user is a separate account that only opens the database.</p>\n\n<p>phpMyAdmin rewards patience. Back up first, explore by browsing, change one thing at a time and check the website after each change. With those habits, it becomes one of the most useful tools you have.</p>\n</div>"},{"s":"php-for-beginners-how-it-works","t":"PHP for Beginners: How a PHP Page Turns Into the Website You See","c":"Web Development","m":"PHP still powers a huge part of the web, including WordPress. This beginner guide explains what happens on the server, shows simple examples, and covers the mistakes new PHP developers make.","mt":"PHP for Beginners: How PHP Pages Really Work","md":"Learn how PHP works on the server, write your first PHP page, handle a form safely and avoid common beginner mistakes, with simple examples.","k":"php for beginners, how php works, first php page, php form handling, learn php","w":1241,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>PHP has been around since the mid-1990s, and people have been predicting its decline for almost as long. Yet it still runs a large share of the web, including WordPress, many online shops and countless small business sites. It is easy to start with, it is supported on almost every hosting plan, and modern versions are fast. If you want to understand how dynamic websites work, PHP is a friendly place to begin.</p>\n\n<h2>Static pages versus PHP pages</h2>\n<p>An HTML file is static. The server sends it exactly as it is, and every visitor sees the same content. A PHP file is a small program. When someone requests it, the server runs the code first and sends only the result, which is normal HTML. The visitor never sees the PHP code itself.</p>\n<p>That means a PHP page can change for each visitor. It can show the current date, greet a logged-in user by name, list the latest posts from a database or process a form.</p>\n\n<h2>What happens on the server</h2>\n<ol>\n<li>A visitor requests <strong>yoursite.com/products.php</strong>.</li>\n<li>The web server sees the .php extension and passes the file to the PHP engine.</li>\n<li>PHP runs the code from top to bottom. It might read a database, check a cookie or do calculations.</li>\n<li>Whatever the code prints becomes the HTML page.</li>\n<li>The web server sends that HTML to the visitor's browser.</li>\n</ol>\n\n<h2>Your first PHP page</h2>\n<p>Create a file called <code>hello.php</code> in your website folder with this content:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>&lt;!DOCTYPE html&gt;\n&lt;html&gt;\n&lt;body&gt;\n  &lt;h1&gt;Hello!&lt;/h1&gt;\n  &lt;p&gt;Today is &lt;?php echo date('l, j F Y'); ?&gt;.&lt;/p&gt;\n&lt;/body&gt;\n&lt;/html&gt;</code></pre>\n<p>Open <strong>yoursite.com/hello.php</strong>. You will see today's date written out in words. If you view the page source in your browser, you will see only the finished HTML, not the <code>&lt;?php ?&gt;</code> part. That is PHP in a nutshell: code inside <code>&lt;?php ... ?&gt;</code> runs on the server, everything else is sent as it is.</p>\n\n<h2>Variables, conditions and loops</h2>\n<p>PHP variables start with a dollar sign. Conditions and loops work much like in other languages:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>&lt;?php\n$name = 'Asha';\n$hour = (int) date('G');\n\nif ($hour &lt; 12) {\n    echo \"Good morning, $name!\";\n} else {\n    echo \"Good evening, $name!\";\n}\n\n$fruits = ['mango', 'banana', 'guava'];\nforeach ($fruits as $fruit) {\n    echo \"&lt;li&gt;$fruit&lt;/li&gt;\";\n}\n?&gt;</code></pre>\n<p>Small building blocks like these are how bigger features are made. A product list is just a loop over rows from a database. A members area is a condition that checks whether someone is logged in.</p>\n\n<h2>Reusing parts with include</h2>\n<p>Most websites repeat the same header and footer on every page. With PHP you write them once and include them:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>&lt;?php include 'header.php'; ?&gt;\n&lt;h1&gt;About us&lt;/h1&gt;\n&lt;p&gt;We bake fresh bread every morning.&lt;/p&gt;\n&lt;?php include 'footer.php'; ?&gt;</code></pre>\n<p>Change the menu in <code>header.php</code> and every page updates. This alone is a good reason for many small sites to use PHP.</p>\n\n<h2>Handling a form safely</h2>\n<p>Forms are where beginners most often make security mistakes. Here is a simple, safer pattern for showing what someone typed:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>&lt;?php\n$message = '';\nif ($_SERVER['REQUEST_METHOD'] === 'POST') {\n    $name = trim($_POST['name'] ?? '');\n    if ($name === '' || strlen($name) &gt; 50) {\n        $message = 'Please enter a name up to 50 characters.';\n    } else {\n        $message = 'Thank you, ' . htmlspecialchars($name) . '!';\n    }\n}\n?&gt;\n&lt;form method=\"post\"&gt;\n  &lt;input name=\"name\" maxlength=\"50\"&gt;\n  &lt;button&gt;Send&lt;/button&gt;\n&lt;/form&gt;\n&lt;p&gt;&lt;?php echo $message; ?&gt;&lt;/p&gt;</code></pre>\n<p>Three habits are at work here. The input is checked for length and emptiness. <code>htmlspecialchars</code> stops someone from injecting HTML or scripts into your page. And the code uses <code>?? ''</code> so it does not throw a warning when the field is missing.</p>\n\n<h2>Talking to a database</h2>\n<p>Real applications store data in MySQL. In modern PHP, use PDO with prepared statements:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>&lt;?php\n$pdo = new PDO('mysql:host=localhost;dbname=shop;charset=utf8mb4', 'shop_user', 'secret');\n$stmt = $pdo-&gt;prepare('SELECT name, price FROM products WHERE category = ?');\n$stmt-&gt;execute([$_GET['category'] ?? 'bread']);\nforeach ($stmt as $row) {\n    echo htmlspecialchars($row['name']) . ' - Rs ' . (int) $row['price'] . '&lt;br&gt;';\n}\n?&gt;</code></pre>\n<p>The question mark is a placeholder. PHP sends the value separately from the query, so a visitor cannot trick your database by typing SQL into the address bar. This protects against SQL injection, one of the oldest and most damaging attacks on websites.</p>\n\n<h2>Common beginner mistakes</h2>\n<ul>\n<li><strong>Printing user input directly.</strong> Always escape output with <code>htmlspecialchars</code>.</li>\n<li><strong>Building SQL with string concatenation.</strong> Use prepared statements every time.</li>\n<li><strong>Showing errors on a live site.</strong> Error messages can reveal file paths and passwords. Show them while developing, log them in production.</li>\n<li><strong>Storing passwords in plain text.</strong> Use <code>password_hash</code> and <code>password_verify</code>.</li>\n<li><strong>Keeping secrets in public folders.</strong> Put configuration files outside the web folder when your host allows it.</li>\n<li><strong>Using very old PHP versions.</strong> Modern PHP is faster and safer. Choose the newest version your code supports.</li>\n</ul>\n\n<h2>Where to go next</h2>\n<p>Once you are comfortable with variables, loops, includes, forms and PDO, you can build a surprising amount: a contact form that saves messages, a simple blog, a small catalogue. After that, look at a framework such as Laravel, or learn how WordPress themes and plugins work. Both build on exactly the basics shown here.</p>\n\n<h2>Understanding PHP errors without panic</h2>\n<p>Every PHP developer sees error messages daily, so learning to read them is a skill in itself. A typical message looks like this: <em>Parse error: syntax error, unexpected '}' in /home/site/public_html/index.php on line 14</em>. It tells you three things: the kind of problem, the file and the line number. The mistake is usually on that line or the one just before it, often a missing semicolon or bracket.</p>\n<p>Other common ones include \"Undefined variable\", which means you used a variable before giving it a value, and \"Call to undefined function\", which usually means a typo in a function name or a missing extension. Read the message slowly, go to the line it mentions, and fix one error at a time. When developing, turn on error display; on a live website, keep it off and check the error log instead.</p>\n\n<h2>A small project to practise</h2>\n<p>Try building a one-page \"quote of the day\" site. Store ten quotes in a PHP array, pick one based on the day of the month, and show it with the date. Then add a simple form where visitors can suggest a quote, and save suggestions to a text file or a database table. This tiny project uses variables, arrays, conditions, forms, escaping and storage, which covers most of what beginners need.</p>\n<p>When it works, share the link with a friend and ask them to try to break it: submit empty forms, very long text or strange characters. Watching how your code handles bad input is one of the fastest ways to learn to write safer PHP.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Do I need special software to write PHP?</h3>\n<p>No. Any text editor works. A free editor like Visual Studio Code makes it more comfortable with colour highlighting.</p>\n<h3>Can I run PHP on my own computer?</h3>\n<p>Yes, with tools such as XAMPP or the built-in server (<code>php -S localhost:8000</code>). Many people still find it easier to practise directly on a hosting account.</p>\n<h3>Is PHP still worth learning?</h3>\n<p>Yes. It is widely used, jobs exist, and it teaches you how the server side of the web works.</p>\n\n<p>PHP turns plain pages into pages that react: to the time, to the visitor, to data in a database. Start with one small file, add one feature at a time, and keep security habits from the very first line.</p>\n</div>"},{"s":"install-wordpress-manually-shared-hosting","t":"How to Install WordPress Manually on Shared Hosting","c":"WordPress","m":"Installing WordPress by hand takes about fifteen minutes and teaches you how it really works. Follow this guide to create the database, upload the files and finish the setup securely.","mt":"How to Install WordPress Manually on Shared Hosting","md":"Install WordPress by hand in about fifteen minutes: create a MySQL database, upload files by FTP or file manager, run the installer and secure it.","k":"install wordpress manually, wordpress installation guide, wp-config.php, wordpress mysql database, wordpress shared hosting","w":1226,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Many hosts offer a one-click WordPress installer, and it is convenient. Still, knowing how to install WordPress by hand is valuable. It works on any host with PHP and MySQL, you understand exactly what was created, and you know where to look when something goes wrong later. The whole process takes about fifteen minutes.</p>\n\n<h2>What you need</h2>\n<ul>\n<li>A hosting account with PHP (version 7.4 or newer, ideally 8.x) and MySQL or MariaDB.</li>\n<li>Access to a file manager or FTP.</li>\n<li>Access to your hosting dashboard to create a database.</li>\n<li>The latest WordPress package, downloaded from the official wordpress.org website.</li>\n</ul>\n\n<h2>Step 1: Create a database and user</h2>\n<p>WordPress stores posts, pages, users and settings in a database. In your hosting dashboard, open the databases section and create a new MySQL database. Most dashboards create a database user at the same time. Write down three things exactly:</p>\n<ul>\n<li>Database name</li>\n<li>Database username</li>\n<li>Database password</li>\n</ul>\n<p>Also note the database host. On most shared hosting it is simply <strong>localhost</strong>. Use a long, random password; you will paste it once and never need to type it again.</p>\n\n<h2>Step 2: Upload the WordPress files</h2>\n<p>Unzip the WordPress package on your computer. You will get a folder called <strong>wordpress</strong>. What matters is what is inside it: folders like <code>wp-admin</code>, <code>wp-content</code>, <code>wp-includes</code> and files such as <code>index.php</code> and <code>wp-config-sample.php</code>.</p>\n<p>Upload the <em>contents</em> of that folder into your website's root folder, usually <strong>public_html</strong>. You can use FTP with a program like FileZilla, or upload the ZIP through your host's file manager and extract it there if that is supported. If you upload the folder itself, WordPress will end up at <strong>yoursite.com/wordpress/</strong> instead of the main address.</p>\n<p>If there is an old <code>index.html</code> welcome page in public_html, delete it, because the server may show it instead of WordPress.</p>\n\n<h2>Step 3: Run the installer</h2>\n<p>Open your website address in a browser. WordPress detects that it is not configured and starts the setup wizard.</p>\n<ol>\n<li>Choose your language.</li>\n<li>Enter the database name, username, password and host from step 1.</li>\n<li>Change the <strong>table prefix</strong> from <code>wp_</code> to something short and unique, such as <code>ks7_</code>. This is a small extra layer against automated attacks and lets you run more than one site in one database if you ever need to.</li>\n<li>Click <strong>Submit</strong>, then <strong>Run the installation</strong>.</li>\n</ol>\n<p>If WordPress cannot write its configuration file, it shows the text of <code>wp-config.php</code> for you to copy. Create a file with that name in public_html, paste the text in, save it and continue.</p>\n\n<h2>Step 4: Create your admin account</h2>\n<p>The last screen asks for the site title and your administrator account:</p>\n<ul>\n<li><strong>Username:</strong> avoid \"admin\" or your domain name, which attackers try first.</li>\n<li><strong>Password:</strong> use the strong password WordPress suggests, and save it in a password manager.</li>\n<li><strong>Email:</strong> use an address you check, because password resets go there.</li>\n<li><strong>Search engine visibility:</strong> tick \"Discourage search engines\" while you build the site, and untick it when you are ready to launch.</li>\n</ul>\n<p>Click <strong>Install WordPress</strong>, log in, and you will see the dashboard.</p>\n\n<h2>Step 5: First settings worth changing</h2>\n<ol>\n<li><strong>Settings → General:</strong> check that both addresses start with <code>https://</code>. Set your time zone so scheduled posts publish at the right time.</li>\n<li><strong>Settings → Permalinks:</strong> choose \"Post name\" so links look like <code>/how-to-bake-bread/</code> instead of <code>/?p=123</code>.</li>\n<li><strong>Users → Profile:</strong> set a display name so posts do not show your login username.</li>\n<li><strong>Plugins:</strong> delete the sample plugins you do not need. Fewer plugins means fewer things to update.</li>\n<li><strong>Pages and posts:</strong> delete the \"Sample Page\" and \"Hello world!\" post.</li>\n</ol>\n\n<h2>Securing your fresh installation</h2>\n<ul>\n<li>Keep WordPress, themes and plugins updated. Most hacked WordPress sites ran outdated plugins.</li>\n<li>Install only plugins you need, from the official directory or well-known developers, and remove ones you stop using.</li>\n<li>Check that <code>wp-config.php</code> is not readable by others. Permissions of 640 or 600 are common recommendations.</li>\n<li>Add this line to <code>wp-config.php</code> to stop people editing theme and plugin files from the dashboard if your account is ever compromised: <code>define('DISALLOW_FILE_EDIT', true);</code></li>\n<li>Make a backup of files and database once the site looks right, and regularly after that.</li>\n</ul>\n\n<h2>Troubleshooting</h2>\n<h3>\"Error establishing a database connection\"</h3>\n<p>The database details in <code>wp-config.php</code> do not match. Open the file and check <code>DB_NAME</code>, <code>DB_USER</code>, <code>DB_PASSWORD</code> and <code>DB_HOST</code> carefully, including capital letters.</p>\n<h3>A blank white page</h3>\n<p>Usually a PHP error. Make sure your PHP version is supported, and temporarily enable debugging in <code>wp-config.php</code> to see the message. Turn it off again afterwards.</p>\n<h3>The site redirects in a loop</h3>\n<p>The site address and the actual address do not match, for example http versus https. Correct the <code>siteurl</code> and <code>home</code> values in the database's options table, or in Settings if you can still log in.</p>\n<h3>Uploads fail</h3>\n<p>Check that the <code>wp-content/uploads</code> folder exists and is writable by the website.</p>\n\n<h2>Manual install or one-click installer?</h2>\n<p>A one-click installer is faster and fine for most people. A manual install gives you full control over the database name, table prefix and admin details, and teaches you how WordPress is put together. If you plan to manage WordPress sites for clients, doing it by hand a few times is time well spent.</p>\n\n<h2>Understanding wp-config.php</h2>\n<p>The <code>wp-config.php</code> file is the bridge between WordPress files and its database. Besides the four database settings, it contains a set of security keys and salts, long random strings that protect login cookies. If you ever suspect someone has access to your site, generating new keys with the official WordPress key generator and pasting them into this file logs everyone out immediately.</p>\n<p>The file also controls useful options. <code>WP_DEBUG</code> turns error display on or off. <code>WP_MEMORY_LIMIT</code> can give WordPress more memory if your host allows it. Always download a copy before editing, because a single missing quote in this file takes the whole site offline.</p>\n\n<h2>What to install first</h2>\n<p>A fresh WordPress site needs very little to be useful. A lightweight theme, an SEO plugin to manage titles and descriptions, a caching plugin if your host does not provide caching, and a form plugin if you need a contact form are usually enough. Resist the temptation to install dozens of plugins in the first week. Each one adds code to update and a possible point of failure, and many features can be done with the block editor alone.</p>\n<p>Before adding any plugin, check three things on its page: when it was last updated, how many active installations it has, and whether it supports your WordPress version. A plugin that has not been updated for years is a security risk, no matter how useful it looks. Write down every plugin you add, so you always know what is running on your site.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Can I install WordPress on a free hosting plan?</h3>\n<p>Yes, if the plan includes PHP and MySQL. Keep an eye on storage, because images add up quickly.</p>\n<h3>Can I install WordPress in a subfolder?</h3>\n<p>Yes. Upload the files into a folder such as <code>public_html/blog</code> and the site will live at <code>yoursite.com/blog/</code>.</p>\n<h3>How do I remove WordPress later?</h3>\n<p>Delete its files and the database. Take a backup first in case you change your mind.</p>\n\n<p>Installing WordPress yourself demystifies it. You now know where the files live, which database holds your content and which file connects the two. That knowledge pays off every time you update, move or fix a WordPress site.</p>\n</div>"},{"s":"static-vs-dynamic-websites","t":"Static vs Dynamic Websites: Which One Fits Your Project?","c":"Web Development","m":"Static sites are fast, simple and cheap. Dynamic sites can log users in, take orders and update themselves. Learn the real differences and how to choose the right approach for your project.","mt":"Static vs Dynamic Websites: Which One Should You Build?","md":"Compare static and dynamic websites in plain words: speed, cost, security, editing and features, with examples to help you pick the right approach.","k":"static vs dynamic website, static website, dynamic website, php website, static site generator","w":1253,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Before you choose a hosting plan, a theme or a tool, it helps to answer one question: does your website need to be static or dynamic? The answer affects how fast the site is, how much it costs, how you edit it and how secure it is. The terms sound technical, but the difference is easy to understand.</p>\n\n<h2>The simple difference</h2>\n<p>A <strong>static website</strong> is a set of ready-made files: HTML, CSS, JavaScript and images. The server sends the files exactly as they are. Every visitor gets the same page until you change the files yourself.</p>\n<p>A <strong>dynamic website</strong> builds pages at the moment someone asks for them. A program on the server, written in a language such as PHP, collects information from a database, adds anything specific to that visitor, and produces the page. WordPress, online shops and forums are dynamic.</p>\n<p>A helpful comparison is a printed menu card versus a waiter. The printed menu is the same for everyone and costs nothing to hand out. The waiter can answer questions, take your order and tell you today's specials, but needs more effort to run.</p>\n\n<h2>What static websites do well</h2>\n<h3>Speed</h3>\n<p>There is no code to run and no database to ask, so pages are sent almost instantly. Static files are also easy to copy to servers around the world, which makes them fast for visitors everywhere.</p>\n<h3>Security</h3>\n<p>With no login page, no database and no server code, there is very little for an attacker to break. Most website hacks target dynamic features, outdated plugins or weak admin passwords.</p>\n<h3>Low cost and low maintenance</h3>\n<p>Static sites need very little server power and almost no updates. Once published, they can run for years without attention.</p>\n<h3>Good fits</h3>\n<ul>\n<li>Portfolios and resume sites</li>\n<li>Landing pages for a product or event</li>\n<li>Documentation and small information sites</li>\n<li>Business brochure sites that change a few times a year</li>\n</ul>\n\n<h2>Where static websites struggle</h2>\n<ul>\n<li><strong>Editing:</strong> changing text usually means editing HTML files, which non-technical team members may find hard.</li>\n<li><strong>Interactive features:</strong> logins, member areas, comments and shopping carts need a server or an outside service.</li>\n<li><strong>Frequent updates:</strong> a news site with ten posts a day would be painful to manage by hand.</li>\n</ul>\n<p>Some of these gaps can be filled with outside services, such as a form service for contact forms or an embedded comment system. That works well up to a point, but it adds more accounts to manage.</p>\n\n<h2>What dynamic websites do well</h2>\n<h3>Easy editing</h3>\n<p>With a content management system like WordPress, anyone can log in and publish a post, change a price or upload a photo without touching code.</p>\n<h3>Personalised content</h3>\n<p>Dynamic sites can greet a user by name, remember a shopping cart, show order history and display different content to different people.</p>\n<h3>Features that need a server</h3>\n<ul>\n<li>User accounts and member-only content</li>\n<li>Online shops with stock, orders and payments</li>\n<li>Booking systems and appointment calendars</li>\n<li>Forums, comments and community features</li>\n<li>Search across thousands of items</li>\n</ul>\n\n<h2>The costs of going dynamic</h2>\n<ul>\n<li><strong>Updates:</strong> the core software, themes and plugins need regular updates to stay secure.</li>\n<li><strong>Performance:</strong> each page takes a little work to build, so caching becomes important as traffic grows.</li>\n<li><strong>Backups:</strong> you must back up both files and the database, not just files.</li>\n<li><strong>Hosting needs:</strong> you need PHP, a database and enough server resources.</li>\n</ul>\n\n<h2>A side-by-side comparison</h2>\n<div style=\"overflow-x:auto;contain:inline-size;-webkit-overflow-scrolling:touch\"><table style=\"overflow-wrap:normal;word-break:normal\">\n<thead><tr><th></th><th>Static</th><th>Dynamic</th></tr></thead>\n<tbody>\n<tr><td>Speed</td><td>Very fast by default</td><td>Fast with caching</td></tr>\n<tr><td>Security</td><td>Very small attack surface</td><td>Needs updates and care</td></tr>\n<tr><td>Editing</td><td>Edit files</td><td>Log in and use an editor</td></tr>\n<tr><td>User accounts, shops</td><td>Only via outside services</td><td>Built in</td></tr>\n<tr><td>Hosting needs</td><td>Minimal</td><td>PHP and database</td></tr>\n<tr><td>Maintenance</td><td>Very low</td><td>Regular</td></tr>\n</tbody>\n</table></div>\n\n<h2>The middle ground: static site generators and hybrids</h2>\n<p>Tools such as Hugo, Jekyll, Astro and Eleventy let you write content in simple text files and automatically produce a static website from templates. You get the speed and safety of static files with some of the convenience of a content system. Developers often use them for blogs and documentation.</p>\n<p>Modern JavaScript frameworks like React, Vue and Angular can also produce a static \"build\" that runs in the browser and talks to outside services for data. These sites feel dynamic to visitors but can still be hosted as static files.</p>\n<p>On the other side, dynamic platforms can behave more like static sites through caching. A caching plugin saves finished pages and serves them like static files until something changes, giving you the editing comfort of WordPress with much of the speed of static pages.</p>\n\n<h2>How to decide in five questions</h2>\n<ol>\n<li><strong>Will people log in or buy things on the site?</strong> If yes, choose dynamic.</li>\n<li><strong>Who will edit the content?</strong> If non-technical people will update it weekly, dynamic is easier for them.</li>\n<li><strong>How often will it change?</strong> Rarely changing content suits static well.</li>\n<li><strong>How much time can you spend on maintenance?</strong> If almost none, static is safer.</li>\n<li><strong>What are your skills?</strong> If you know HTML and CSS, static is quick. If not, a dynamic platform with an editor is friendlier.</li>\n</ol>\n\n<h2>Real examples</h2>\n<p><strong>A wedding photographer</strong> wants a gallery, an about page and a contact form. A static site with a form service is fast and almost maintenance-free.</p>\n<p><strong>A coaching institute</strong> wants to publish notices weekly, list batches and let students download notes. A dynamic site with WordPress lets staff update it themselves.</p>\n<p><strong>A small clothing shop</strong> wants online orders with stock and payments. That needs a dynamic platform or a dedicated e-commerce service.</p>\n<p><strong>A developer's portfolio</strong> built with React and deployed as a static build gets the best of both: modern design and simple hosting.</p>\n\n<h2>You can change later</h2>\n<p>Choosing static today does not lock you in. Many sites start as a simple static page to test an idea, then move to a dynamic platform when the business grows. Likewise, some dynamic blogs later move to a static generator to reduce maintenance. A host that supports both plain files and PHP with MySQL gives you the freedom to switch without moving providers.</p>\n\n<h2>What each choice costs over a year</h2>\n<p>Money is often the deciding factor, so it is worth thinking in terms of a full year rather than the first month. A static site on free or cheap hosting may cost nothing beyond the domain name. Your main cost is time: every content change is a small editing job.</p>\n<p>A dynamic site has more moving parts. Hosting with PHP and a database, a premium theme if you choose one, perhaps a backup or security plugin, and the time spent on monthly updates all add up. In return, you save time on content changes, and other people can update the site without your help. For a business that changes its website every week, that saved time usually outweighs the extra cost.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Is WordPress static or dynamic?</h3>\n<p>Dynamic. It uses PHP and a MySQL database to build pages, although caching plugins can make it behave like a static site for visitors.</p>\n<h3>Can a static site have a contact form?</h3>\n<p>Yes, through an outside form service, or by adding a small PHP script if your host supports PHP.</p>\n<h3>Which is better for SEO?</h3>\n<p>Neither has an automatic advantage. Search engines reward useful content, good structure and speed. Static sites are fast by default; dynamic sites need caching to match.</p>\n\n<p>Choose static when you want speed, safety and simplicity. Choose dynamic when people need to log in, buy, book or edit content easily. Many successful websites use a bit of both, and the best choice is the one that fits the work you actually want the site to do.</p>\n</div>"},{"s":"how-to-back-up-your-website","t":"How to Back Up Your Website, and How Often You Should","c":"Security","m":"A backup is the cheapest insurance a website owner can buy. Learn what to back up, how often, where to store copies, and how to test that your backups actually restore.","mt":"How to Back Up Your Website and How Often You Should","md":"A practical website backup guide: what to include, how often to back up, the 3-2-1 rule, storing copies safely and testing that a restore really works.","k":"website backup, how to backup website, backup wordpress, database backup, restore website, 3-2-1 backup rule","w":1211,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Most people only think about backups after something goes wrong: a plugin update breaks the site, a file gets deleted by mistake, or a hacked page appears overnight. At that moment, a recent backup turns a disaster into a twenty-minute fix. Without one, you may lose months of work. Backups are not exciting, but they are the single most valuable habit a website owner can build.</p>\n\n<h2>What exactly needs backing up</h2>\n<p>A website usually has two separate parts, and you need both:</p>\n<ul>\n<li><strong>Files:</strong> everything in your website folder, such as HTML, PHP, CSS, JavaScript, images, uploaded documents, themes and plugins.</li>\n<li><strong>Database:</strong> for dynamic sites like WordPress, the posts, pages, users, settings, comments and orders.</li>\n</ul>\n<p>A common mistake is backing up only the files. For a WordPress site, the files without the database give you an empty shell with no content. The database without the files loses your images and theme. Always keep them together, ideally with the same date.</p>\n<p>It also helps to save a few small things that are easy to forget: your DNS records, a list of plugins and their settings, and any configuration you entered in your hosting dashboard.</p>\n\n<h2>How often should you back up?</h2>\n<p>The honest answer is: as often as you can afford to lose work. Ask yourself, \"If the site disappeared right now, how much would I be willing to redo?\"</p>\n<div style=\"overflow-x:auto;contain:inline-size;-webkit-overflow-scrolling:touch\"><table style=\"overflow-wrap:normal;word-break:normal\">\n<thead><tr><th>Type of site</th><th>Suggested frequency</th></tr></thead>\n<tbody>\n<tr><td>Portfolio or brochure site that rarely changes</td><td>After every change, plus monthly</td></tr>\n<tr><td>Blog posting weekly</td><td>Weekly, and before every update</td></tr>\n<tr><td>Busy blog or community site</td><td>Daily</td></tr>\n<tr><td>Online shop with orders</td><td>Daily at minimum, more often for busy stores</td></tr>\n</tbody>\n</table></div>\n<p>No matter the schedule, always take a fresh backup before you update WordPress, change themes, install plugins or edit code. Most broken sites break during exactly those moments.</p>\n\n<h2>Ways to make a backup</h2>\n<h3>Your hosting dashboard</h3>\n<p>Many hosts include a backup tool that saves files and databases together and lets you download or restore them with one click. Paid plans often run these automatically every night. Check how many copies are kept and how far back you can go.</p>\n<h3>Manual backup</h3>\n<p>You can always do it yourself:</p>\n<ol>\n<li>Download your website folder with FTP or the file manager.</li>\n<li>Export your database from phpMyAdmin as an SQL file.</li>\n<li>Put both into one folder named with the date, such as <strong>mysite-2026-12-06</strong>, and compress it.</li>\n</ol>\n<h3>Plugins and scripts</h3>\n<p>WordPress backup plugins can schedule backups and send them to cloud storage. Developers may write a small script that compresses files and dumps the database. Whatever you use, make sure the backup includes both parts.</p>\n\n<h2>Where to keep your backups: the 3-2-1 rule</h2>\n<p>A backup stored only on the same server as your website is not much protection. If the server fails or your account is compromised, the backup may disappear with it. Professionals follow a simple rule:</p>\n<ul>\n<li><strong>3</strong> copies of your data (the live site plus two backups)</li>\n<li><strong>2</strong> different types of storage (for example, the host's backup system and your computer)</li>\n<li><strong>1</strong> copy in a different location (such as a cloud drive)</li>\n</ul>\n<p>For a small website, this can be as simple as keeping the host's automatic backups, downloading a copy to your laptop each month, and uploading that copy to a cloud drive.</p>\n\n<h2>How long to keep old backups</h2>\n<p>Keeping only the most recent backup is risky. Some problems, like a hidden malware infection or a slowly corrupted table, are only noticed weeks later, and by then the latest backup may contain the same problem. A good pattern is to keep daily backups for a week, weekly backups for a month and monthly backups for several months. Delete older ones so they do not fill your storage.</p>\n\n<h2>Test your restore, not just your backup</h2>\n<p>A backup you have never restored is a hope, not a plan. Files can be incomplete, databases can export with errors, and passwords to cloud storage can be forgotten. Every few months, try a restore:</p>\n<ul>\n<li>Restore into a test folder or a separate test site, not over your live site.</li>\n<li>Check that pages load, images appear and you can log in.</li>\n<li>Time how long it takes, so you know what to expect in a real emergency.</li>\n</ul>\n\n<h2>Restoring after a problem</h2>\n<ol>\n<li><strong>Stay calm and stop changes.</strong> Do not keep installing plugins or editing files, which can make things worse.</li>\n<li><strong>Find the right backup.</strong> Choose the most recent one from before the problem started.</li>\n<li><strong>Save the broken state.</strong> If possible, take a copy of the current site before restoring, in case you need something from it.</li>\n<li><strong>Restore files and database together</strong> from the same date.</li>\n<li><strong>Check the site thoroughly</strong>, then fix the cause, such as removing the faulty plugin or changing passwords after a hack.</li>\n</ol>\n\n<h2>Common backup mistakes</h2>\n<ul>\n<li>Backing up files but forgetting the database.</li>\n<li>Keeping the only backup on the same server.</li>\n<li>Never checking whether backups are actually running.</li>\n<li>Overwriting the same backup file every time, leaving only one copy.</li>\n<li>Storing backups in a public folder where anyone could download them, including passwords in configuration files.</li>\n</ul>\n\n<h2>A simple backup routine you can follow</h2>\n<p>If backups feel overwhelming, start with this routine and adjust it later:</p>\n<ul>\n<li><strong>Every day:</strong> let your host's automatic backups run, if your plan includes them.</li>\n<li><strong>Before every update:</strong> create a manual backup from your dashboard. It takes a minute.</li>\n<li><strong>First Sunday of each month:</strong> download a full backup to your computer and copy it to a cloud drive. Name it with the date.</li>\n<li><strong>Every three months:</strong> restore one backup into a test folder to make sure it works.</li>\n</ul>\n<p>Put the monthly and quarterly tasks in your phone's calendar as repeating reminders. Most backup failures happen because people simply forget, not because the tools are hard.</p>\n\n<h2>Keeping backups private</h2>\n<p>Backups contain everything about your website, including configuration files with database passwords and sometimes customer information. Treat them like any other sensitive document. Do not leave backup archives inside your public website folder, where anyone who guesses the file name could download them. Store them in a private folder, on your own computer or in a cloud drive protected by a strong password and two-step login.</p>\n\n<h2>What a good hosting backup tool should offer</h2>\n<p>When comparing hosts, look for backups that include both files and databases in one archive, a clear list of available restore points with dates, one-click restore for files, databases or both, and a download option so you can keep your own copy. If any of these are missing, plan to fill the gap with your own manual backups.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Does my host back up my site automatically?</h3>\n<p>Some do on every plan, some only on paid plans, and some not at all. Check your dashboard and read the backup section of the help pages.</p>\n<h3>How much space do backups need?</h3>\n<p>Roughly the size of your website files plus the database, compressed. A small site's backup is often just a few megabytes.</p>\n<h3>Can I restore only one file?</h3>\n<p>Yes. Open the backup on your computer, find the file and upload it with FTP or the file manager.</p>\n\n<p>Set up a schedule today, keep a copy off the server, and test a restore once in a while. It takes an hour to set up properly, and one day it will save you days of rebuilding.</p>\n</div>"},{"s":"make-your-website-load-faster","t":"Twelve Simple Ways to Make Your Website Load Faster","c":"Performance","m":"Slow pages lose visitors and sales. These twelve practical fixes, from image compression to caching, can make a big difference without needing to be a developer.","mt":"12 Simple Ways to Make Your Website Load Faster","md":"Speed up your website with twelve practical fixes: compress images, enable caching, reduce plugins, use lazy loading and measure results the right way.","k":"speed up website, website speed, page speed tips, compress images, caching, core web vitals","w":1222,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Visitors are impatient. If a page takes too long to appear, many of them press back before it finishes loading, especially on mobile data. Speed also affects how search engines judge your site. The good news is that most slow websites are slow for a handful of common reasons, and you can fix many of them without writing code.</p>\n\n<h2>First, measure</h2>\n<p>Before changing anything, measure where you stand. Free tools such as Google PageSpeed Insights or your browser's built-in Lighthouse report test a page and list what slows it down. Test your home page and one or two important inner pages, on mobile settings, and note the results. Measure again after each change so you know what actually helped.</p>\n<p>Pay attention to two numbers in particular: how long it takes for the main content to appear, and how much the layout jumps around while loading. Visitors feel both.</p>\n\n<h2>1. Compress and resize images</h2>\n<p>Images are the most common cause of slow pages. A photo straight from a phone can be four or five megabytes and 4,000 pixels wide, while it may only be shown 800 pixels wide on your page. Resize images to the largest size they will actually display, then compress them with a tool like Squoosh or TinyPNG. A 4 MB photo often becomes 150 KB with no visible difference.</p>\n\n<h2>2. Use modern image formats</h2>\n<p>WebP and AVIF images are usually much smaller than JPEG or PNG at the same quality. Most browsers support them today. Many image tools and WordPress plugins can convert your images automatically.</p>\n\n<h2>3. Lazy-load images below the fold</h2>\n<p>There is no reason to load images at the bottom of a long page before the visitor scrolls there. Adding <code>loading=\"lazy\"</code> to image tags tells the browser to wait. WordPress does this automatically for most images. Do not lazy-load the main image at the top of the page, because that one should appear immediately.</p>\n\n<h2>4. Turn on caching</h2>\n<p>For dynamic sites, building every page from scratch for every visitor wastes time. Caching saves the finished page and reuses it. On WordPress, a caching plugin can make pages load several times faster. Browser caching also lets returning visitors reuse files like your logo and stylesheet instead of downloading them again.</p>\n\n<h2>5. Remove plugins and scripts you do not need</h2>\n<p>Every plugin, chat widget, slider and tracking script adds code. Go through your list and remove anything you no longer use. You will often find two plugins doing the same job, or a feature added for a campaign years ago that nobody needs.</p>\n\n<h2>6. Be careful with third-party embeds</h2>\n<p>Embedded videos, social media feeds and maps load a lot of code from other companies. Use them where they add real value. For videos, consider showing a thumbnail image that loads the player only when clicked.</p>\n\n<h2>7. Choose a lightweight theme</h2>\n<p>Some themes come packed with sliders, animations and dozens of features you will never use, all of which load on every page. A simple, well-coded theme is often the biggest single speed improvement for a WordPress site.</p>\n\n<h2>8. Limit web fonts</h2>\n<p>Each font family and weight is a separate download. Two font families with two or three weights each is plenty for most sites. Using system fonts, which are already on the visitor's device, costs nothing at all.</p>\n\n<h2>9. Use a CDN or a network like Cloudflare</h2>\n<p>A content delivery network keeps copies of your static files on servers around the world, so visitors download them from somewhere nearby. Many hosts already route sites through such a network. If yours does, you get this benefit automatically.</p>\n\n<h2>10. Keep PHP and software up to date</h2>\n<p>Newer PHP versions run code noticeably faster than older ones. Updating WordPress, themes and plugins also brings performance fixes. Check your PHP version in your hosting dashboard and use the newest one your site supports.</p>\n\n<h2>11. Clean up your database</h2>\n<p>Over time, a WordPress database collects thousands of old revisions, spam comments and leftover data from removed plugins. Cleaning these up makes queries quicker and backups smaller. Take a backup before cleaning.</p>\n\n<h2>12. Reduce redirects and broken links</h2>\n<p>Each redirect adds a delay before the page even starts loading. Link directly to the final address of your pages, and fix links that point to missing pages, which waste time and frustrate visitors.</p>\n\n<h2>Prevent the layout from jumping</h2>\n<p>Few things are more annoying than tapping a button just as the page shifts and hitting something else. Layout shifts usually happen when images load without a reserved space, or when ads and banners push content down. Always set a width and height on images, or use CSS that reserves space. Keep banners and notices from appearing suddenly above the content.</p>\n\n<h2>Think mobile first</h2>\n<p>Most visitors in India and many other countries browse on phones, often on mobile data that can be slow or patchy. Test your site on a real phone, not only on your office Wi-Fi. A page that feels instant on a laptop can feel sluggish on a mid-range phone with a weaker processor.</p>\n\n<h2>What not to worry about too much</h2>\n<p>Speed scores are useful guides, but chasing a perfect 100 can waste time. If your page loads its main content in about two seconds on mobile and does not jump around, you are in good shape. Focus on the changes that visitors actually feel rather than tiny gains on a test report.</p>\n\n<h2>A quick speed checklist</h2>\n<ul>\n<li>Images resized, compressed and in WebP where possible</li>\n<li>Lazy loading for images below the fold</li>\n<li>Caching enabled</li>\n<li>Unused plugins and scripts removed</li>\n<li>Lightweight theme and limited fonts</li>\n<li>Latest PHP version supported by your site</li>\n<li>Width and height set on images</li>\n<li>Results measured before and after changes</li>\n</ul>\n\n<h2>A real-world example</h2>\n<p>Consider a small bakery website with a home page showing twelve product photos. The photos came straight from a phone, each about three megabytes, so the page weighed nearly 40 megabytes. On a mobile connection, it took more than fifteen seconds to load fully. After resizing the photos to 800 pixels wide and converting them to WebP, each image dropped to about 90 kilobytes. The whole page fell to just over one megabyte and loaded in under two seconds. No new hosting plan or developer was needed, only ten minutes with an image tool. Most slow small sites can see a similar jump from images alone.</p>\n<p>The same bakery then removed a slider plugin that loaded on every page but was only used on the home page, and switched from three custom fonts to one. Each change was small, but together they made the site feel instant on a basic phone.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Will more expensive hosting make my site faster?</h3>\n<p>Sometimes, but for most small sites the bigger gains come from images, caching and plugins. Fix those first.</p>\n<h3>How fast should my site be?</h3>\n<p>Aim for the main content to appear within about two and a half seconds on a typical mobile connection.</p>\n<h3>Does speed affect SEO?</h3>\n<p>Yes, as one factor among many. More importantly, it affects whether visitors stay long enough to read your content.</p>\n\n<p>Speed is not a one-time job. Each new plugin, image or widget can slow a site down again. Make measuring part of your routine, keep images light, and your visitors will notice the difference even if they never think about why.</p>\n</div>"},{"s":"website-security-checklist-small-sites","t":"Website Security Basics: A Checklist for Small Site Owners","c":"Security","m":"Most small websites are not hacked by experts, but by automated bots looking for easy targets. This practical checklist covers the habits that stop the vast majority of attacks.","mt":"Website Security Checklist for Small Site Owners","md":"Protect your small website with this security checklist: strong logins, updates, backups, safe plugins, file permissions and what to do if hacked.","k":"website security checklist, secure website, small business website security, wordpress security, prevent website hacking","w":1233,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>\"Why would anyone hack my small website?\" is a common thought. The uncomfortable truth is that most attacks are not personal. Automated programs scan millions of websites every day, looking for weak passwords, outdated software and forgotten files. When they find one, they use it to send spam, host phishing pages or spread malware. Your website does not need to be important to be useful to them. Fortunately, the habits that stop these attacks are simple.</p>\n\n<h2>1. Use strong, unique passwords everywhere</h2>\n<p>Your website has several doors: the hosting account, the website admin login, FTP, the database and your domain registrar. Each needs a long, unique password. A password used on another site that was breached can be tried on yours within hours. A password manager makes this easy because you only need to remember one master password.</p>\n\n<h2>2. Turn on two-step login</h2>\n<p>Two-step login asks for a code from your phone or an app in addition to your password. Even if someone steals the password, they cannot get in without the code. Enable it on your hosting account, email account and domain registrar first, because these control everything else. For WordPress, a reputable plugin can add it to the admin login.</p>\n\n<h2>3. Protect your email account</h2>\n<p>Password resets for your hosting, domain and website usually go to your email. If someone controls your email, they can reset everything else. Give your email the strongest password you have and turn on two-step login there before anywhere else.</p>\n\n<h2>4. Keep software updated</h2>\n<p>Outdated software is the number one way small sites are hacked. When a security hole is found in a popular plugin, attackers start scanning for sites that have not updated, sometimes within a day. Update WordPress core, themes and plugins promptly. Take a backup before major updates so you can roll back if something breaks.</p>\n\n<h2>5. Remove what you do not use</h2>\n<p>Inactive plugins and themes still contain code that can be attacked, even when switched off. Delete them. Remove old test folders, abandoned installations and files like <code>backup.zip</code> left in your public folder. Every forgotten file is a possible entry point or a leak of private data.</p>\n\n<h2>6. Install software only from trusted sources</h2>\n<p>\"Nulled\" or pirated premium themes and plugins are a very common source of infections. They often contain hidden code that gives attackers access. Use free versions from official directories, or pay for the real thing. The cost of cleaning a hacked site is far higher than a licence.</p>\n\n<h2>7. Keep backups that you can restore</h2>\n<p>Security is not only about preventing attacks but also recovering from them. Keep regular backups of files and databases, store at least one copy away from the server, and test a restore once in a while. With a clean backup, even a serious hack can be undone quickly.</p>\n\n<h2>8. Set sensible file permissions</h2>\n<p>On most Linux hosts, folders should be 755 and files 644. Configuration files with passwords can be stricter, such as 640 or 600. Never use 777, which lets anyone on the server modify the file. If a plugin or tutorial tells you to set 777, look for another solution.</p>\n\n<h2>9. Use HTTPS everywhere</h2>\n<p>An SSL certificate encrypts logins and form submissions so they cannot be read on public Wi-Fi. Make sure every page, including the admin area, loads over HTTPS.</p>\n\n<h2>10. Limit login attempts and admin access</h2>\n<ul>\n<li>Do not use \"admin\" as a username.</li>\n<li>Limit how many times someone can try a wrong password.</li>\n<li>Give each person who works on the site their own account, with only the permissions they need.</li>\n<li>Remove accounts of people who no longer work on the site, such as former freelancers.</li>\n</ul>\n\n<h2>11. Validate and escape everything in your own code</h2>\n<p>If you write PHP, treat all input from visitors as untrusted. Check it, escape it before showing it, and use prepared statements for database queries. These three habits prevent the most common code-level attacks, such as cross-site scripting and SQL injection.</p>\n\n<h2>12. Watch for warning signs</h2>\n<p>Hacked sites often show subtle signs before anything dramatic happens:</p>\n<ul>\n<li>Unknown admin users or files you did not upload</li>\n<li>Pages redirecting to strange websites, sometimes only on mobile</li>\n<li>Search results showing spammy titles for your domain</li>\n<li>Warnings from your host, your browser or Google Search Console</li>\n<li>A sudden jump in traffic or outgoing email</li>\n</ul>\n<p>Hosts that scan files for malware can catch infections early and quarantine harmful files. Read any security notice from your host carefully and act on it the same day.</p>\n\n<h2>If your site is hacked</h2>\n<ol>\n<li>Take the site offline or put up a maintenance page if it is harming visitors.</li>\n<li>Change every password: hosting, FTP, database, admin accounts and email.</li>\n<li>Restore a clean backup from before the infection, or remove the infected files with help from your host.</li>\n<li>Update all software and remove the plugin or theme that let the attacker in.</li>\n<li>Check Google Search Console for security issues and request a review once the site is clean.</li>\n</ol>\n\n<h2>A ten-minute monthly routine</h2>\n<ul>\n<li>Log in and apply pending updates.</li>\n<li>Check the list of users and remove anyone who should not be there.</li>\n<li>Download a backup and store it off the server.</li>\n<li>Look at your login history if your host shows it, and check for unknown locations.</li>\n<li>Visit the site on your phone to make sure nothing looks odd.</li>\n</ul>\n\n<h2>Security for teams and freelancers</h2>\n<p>Many small websites are built by a freelancer or a friend, and access details get shared in chats and emails. This is one of the most common weak points. When someone helps with your site, create a separate account for them with only the access they need, rather than sharing your own login. When the work is finished, remove their account and change any shared passwords, including FTP and database passwords. Keep a short list of who has access to what. It takes a few minutes and closes doors that are otherwise left open for years.</p>\n\n<h2>How hosting providers help, and where they stop</h2>\n<p>A good host protects the parts you cannot reach: the server's operating system, the network, isolation between customer accounts, firewalls and often automatic malware scanning. Some block repeated failed logins and send alerts when a harmful file is found. These protections are valuable, but they cannot choose your passwords, update your plugins or decide who gets access to your admin area. Think of it as a shared responsibility. The host secures the building; you lock your own door and decide who gets a key.</p>\n<p>When you choose a host, look for clear information about backups, malware scanning, login protection and how they notify you about problems. A host that explains these openly is usually one that takes them seriously.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Is a security plugin enough?</h3>\n<p>It helps, but no plugin can protect a site with weak passwords or outdated software. Habits matter more than tools.</p>\n<h3>Are static websites safer?</h3>\n<p>Yes, because they have no admin login or database to attack. You still need to protect your hosting and domain accounts.</p>\n<h3>How do I know whether my site is already infected?</h3>\n<p>Watch for the warning signs above, check your host's malware alerts, and use Google Search Console's security report.</p>\n\n<p>Security is not about being perfect. It is about not being the easiest target. Strong unique passwords, two-step login, prompt updates and good backups put your website ahead of the vast majority of sites that bots are looking for.</p>\n</div>"},{"s":"create-strong-passwords-you-can-remember","t":"How to Create Strong Passwords You Can Actually Remember","c":"Security","m":"Strong passwords do not have to be impossible to remember. Learn why length matters more than symbols, how passphrases work, and how a password manager makes good security effortless.","mt":"How to Create Strong Passwords You Can Remember","md":"Make strong passwords you can remember: why length beats complexity, how to build passphrases, why reuse is dangerous and how password managers help.","k":"strong password, how to create strong password, passphrase, password manager, password security tips","w":1201,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Most people know they should use strong passwords, yet many still use the same short one everywhere, maybe with a number added at the end. That is understandable. We are asked to remember dozens of passwords, and the rules about symbols and capital letters make them hard to recall. The good news is that strong passwords can be easier to remember than weak ones, if you build them the right way.</p>\n\n<h2>How passwords really get cracked</h2>\n<p>It helps to know what you are defending against. Attackers rarely sit and guess your password by hand. Instead, they use:</p>\n<ul>\n<li><strong>Leaked password lists:</strong> when a website is breached, millions of passwords end up in lists that attackers try on other sites. This is called credential stuffing.</li>\n<li><strong>Dictionary attacks:</strong> programs try common words, names, dates and popular patterns like <code>Password@123</code>.</li>\n<li><strong>Brute force:</strong> trying every possible combination, which works quickly against short passwords.</li>\n<li><strong>Phishing:</strong> fake login pages that trick you into typing your password.</li>\n</ul>\n<p>Strong passwords defeat the first three. Good habits, which we will also cover, defeat the fourth.</p>\n\n<h2>Length beats complexity</h2>\n<p>A short password full of symbols, like <code>P@s5w0rd!</code>, looks strong but follows a pattern that cracking programs know very well. Each extra character, on the other hand, multiplies the number of possible combinations. A long password made of ordinary words is usually far harder to crack than a short complicated one, and far easier to remember.</p>\n<p>As a rule of thumb, aim for at least 14 to 16 characters for important accounts. Longer is better.</p>\n\n<h2>The passphrase method</h2>\n<p>A passphrase is a series of random words. For example: <strong>mango-river-pencil-cloud</strong>. It is long, easy to picture and easy to type. To make one:</p>\n<ol>\n<li>Pick four or five unrelated words. Unrelated is important; \"i-love-my-dog\" is a common phrase and easier to guess.</li>\n<li>Join them with a separator such as a hyphen or full stop.</li>\n<li>If a site requires it, add a number or capital letter somewhere unexpected: <strong>mango-River-pencil-7cloud</strong>.</li>\n</ol>\n<p>Imagine a little scene with the words, such as a mango floating down a river past a pencil under a cloud. Silly mental pictures are surprisingly memorable.</p>\n\n<h2>Why you must never reuse passwords</h2>\n<p>Reuse is the biggest risk for ordinary people. If you use the same password on a shopping site and your email, and the shopping site is breached, attackers can walk straight into your email. From there, they can reset passwords for your bank, social media and website. A strong password used everywhere is only as safe as the weakest website that stores it.</p>\n<p>Every important account needs its own password. That is where most people give up, because nobody can remember thirty passphrases. The answer is a password manager.</p>\n\n<h2>Password managers: the real solution</h2>\n<p>A password manager is an app that stores your passwords in an encrypted vault. You remember one strong master passphrase, and the manager remembers everything else. Most can:</p>\n<ul>\n<li>Generate long random passwords with one click.</li>\n<li>Fill in logins automatically on websites and apps.</li>\n<li>Warn you about reused or weak passwords.</li>\n<li>Sync across your phone and computer.</li>\n</ul>\n<p>Built-in options in modern browsers and phones are a good start, and dedicated password managers offer more features. Whichever you choose, protect the master passphrase carefully and turn on two-step login for the manager itself.</p>\n<p>A password manager also protects you from phishing. It fills your password only on the real website address. If it refuses to fill on a page that looks like your bank, that is a warning sign.</p>\n\n<h2>Which passwords you should memorise</h2>\n<p>Even with a manager, a few passwords should live in your head:</p>\n<ul>\n<li>The password manager's master passphrase</li>\n<li>Your main email account</li>\n<li>Your phone or computer login</li>\n</ul>\n<p>Use strong passphrases for these. Everything else can be random and stored in the manager.</p>\n\n<h2>Two-step login: your safety net</h2>\n<p>Even the best password can be stolen through phishing or malware. Two-step login, also called two-factor authentication, adds a second check, such as a code from an authenticator app. Turn it on for email, banking, your hosting account, your domain registrar and social media. Authenticator apps are safer than text messages, but any second step is far better than none.</p>\n<p>Save the backup codes the service gives you when you set up two-step login. Print them or store them in your password manager. If you lose your phone, those codes are your way back in.</p>\n\n<h2>Passwords for your website and hosting</h2>\n<p>Website owners have extra passwords to look after: hosting, website admin, FTP, databases and the domain registrar. Treat each one as important.</p>\n<ul>\n<li>Use the hosting provider's \"generate password\" option for FTP and databases. You rarely type these, so they can be long and random.</li>\n<li>Change passwords after a freelancer or agency finishes working on your site.</li>\n<li>Never send passwords in plain chat messages or email. If you must share access, create a separate account for that person.</li>\n<li>Store website passwords in your password manager, labelled clearly.</li>\n</ul>\n\n<h2>Common myths</h2>\n<h3>\"Changing passwords every month makes me safer.\"</h3>\n<p>Forced frequent changes often lead to weak patterns like Summer2026, Autumn2026. Change a password when there is a reason, such as a breach or someone leaving, and otherwise keep a strong unique one.</p>\n<h3>\"Nobody would target me.\"</h3>\n<p>Automated attacks do not care who you are. They try leaked passwords on every account they can find.</p>\n<h3>\"Writing passwords down is always bad.\"</h3>\n<p>A paper note kept safely at home is safer than reusing one password online. A password manager is better still.</p>\n\n<h2>A five-step action plan</h2>\n<ol>\n<li>Install a password manager and create a strong master passphrase.</li>\n<li>Change your email password to a new passphrase and turn on two-step login.</li>\n<li>Do the same for banking, hosting and your domain registrar.</li>\n<li>Over the next few weeks, replace reused passwords as you log in to each site.</li>\n<li>Check whether your email appears in known breaches using a reputable breach-checking service, and change any affected passwords.</li>\n</ol>\n\n<h2>Teaching good password habits to family and staff</h2>\n<p>Your own accounts are only part of the picture. A shop employee who reuses a weak password on the website's admin login, or a family member who shares the email account, can undo all your good habits. Explain the two key rules simply: never reuse passwords, and turn on two-step login. Help them set up a password manager on their phone. People follow security advice much more readily when someone sits with them for ten minutes and shows them how, rather than sending a long list of rules.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Are password managers safe?</h3>\n<p>Reputable ones encrypt your vault so that even the company cannot read it. The risk of reusing passwords is far greater than the risk of a good manager.</p>\n<h3>Is a long sentence a good password?</h3>\n<p>Random words are better than famous quotes or song lyrics, which appear in cracking lists.</p>\n<h3>What if I forget my master password?</h3>\n<p>Many managers cannot recover it, by design. Write it down once and keep it somewhere safe at home until it becomes habit.</p>\n\n<p>Good password security is less about clever tricks and more about two decisions: use a password manager, and never reuse passwords. Add two-step login on your most important accounts, and you will be far safer than most people online.</p>\n</div>"},{"s":"what-is-a-cdn-small-website","t":"What Is a CDN, and Does a Small Website Need One?","c":"Performance","m":"A content delivery network keeps copies of your files close to your visitors. Learn how a CDN works, what it can and cannot speed up, and whether your small site really needs one.","mt":"What Is a CDN? Does a Small Website Need One?","md":"Learn how a CDN works, what it speeds up, how it protects against traffic spikes and attacks, and whether a small website really benefits from one.","k":"what is a cdn, content delivery network, cdn for small website, cloudflare cdn, caching","w":1229,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>If you have read anything about website speed, you have probably seen the advice \"use a CDN\". It sounds like something only big companies need. In reality, many small websites already use one without knowing it, and setting one up is often free. Let's look at what a CDN is, what it does well and where its limits are.</p>\n\n<h2>The basic idea</h2>\n<p>Your website lives on a server in one place, say a data centre in Germany. A visitor in Mumbai has to wait while every file travels thousands of kilometres. Each trip adds a small delay, and a page may need dozens of files.</p>\n<p>A content delivery network, or CDN, is a group of servers spread across many cities. It keeps copies of your static files, such as images, stylesheets and scripts, in those cities. When the visitor in Mumbai opens your page, the files come from a server nearby instead of from Germany. Shorter distance means less waiting.</p>\n<p>Think of it like a popular book that a publisher sends to bookshops in every city. Readers do not have to order it from the printing press; they pick it up from the nearest shop.</p>\n\n<h2>What a CDN speeds up</h2>\n<ul>\n<li><strong>Images, CSS, JavaScript and fonts:</strong> these rarely change, so they are perfect for copying to many locations.</li>\n<li><strong>Whole static pages:</strong> for static sites, the entire page can be served from the nearest location.</li>\n<li><strong>Videos and downloads:</strong> large files benefit greatly from being nearby.</li>\n</ul>\n\n<h2>What a CDN does not fix by itself</h2>\n<p>For dynamic pages, such as a WordPress page that is built fresh for each visitor, the CDN still has to ask your server for the page unless caching is set up for it. If your server is slow because of a heavy theme or too many plugins, a CDN will make the images arrive faster but the page itself may still take time. A CDN is a helper, not a replacement for a well-built site.</p>\n<p>A CDN also cannot shrink oversized images. A five-megabyte photo is still five megabytes, just delivered from a closer city. Compress your images first.</p>\n\n<h2>Benefits beyond speed</h2>\n<h3>Handling traffic spikes</h3>\n<p>If a post goes viral, thousands of visitors may arrive at once. Because the CDN serves most files from its own servers, your origin server handles far fewer requests and is less likely to slow down or crash.</p>\n<h3>Protection from attacks</h3>\n<p>Many CDNs filter malicious traffic and absorb denial-of-service attacks, where attackers flood a site with requests. Your real server sits behind the network, which hides its address and filters bad traffic before it arrives.</p>\n<h3>Free HTTPS and modern protocols</h3>\n<p>CDNs often provide free SSL certificates and newer, faster connection protocols automatically.</p>\n<h3>Lower bandwidth use on your hosting</h3>\n<p>Since many files are delivered from the CDN, your hosting account sends less data, which matters if your plan has limits.</p>\n\n<h2>How caching works on a CDN</h2>\n<p>When a visitor in one city requests a file for the first time, the CDN server there does not have it yet. It fetches it from your server, sends it to the visitor and keeps a copy. The next visitor in that city gets the stored copy instantly. This stored copy has an expiry time. When it expires, the CDN checks your server for a newer version.</p>\n<p>This is why, after you update a file, some visitors may still see the old version for a while. Most CDNs let you \"purge\" the cache to remove old copies immediately. Another common trick is to change the file name when you update it, such as <code>style.v2.css</code>, so the CDN treats it as a new file.</p>\n\n<h2>Does a small website need a CDN?</h2>\n<p>It depends on where your visitors are and how your site is built.</p>\n<ul>\n<li><strong>Your visitors are spread across countries or regions:</strong> a CDN helps noticeably.</li>\n<li><strong>Your site has many images or videos:</strong> a CDN helps.</li>\n<li><strong>Your visitors are all in one city close to your server:</strong> the speed gain is smaller, but security and spike protection still help.</li>\n<li><strong>You already use a host that routes sites through a global network:</strong> you have most of the benefits already.</li>\n</ul>\n<p>Because good CDN plans are often free for small sites, there is rarely a reason not to use one, as long as it is set up correctly.</p>\n\n<h2>Common ways to use a CDN</h2>\n<h3>A network in front of your whole site</h3>\n<p>Services like Cloudflare sit in front of your entire domain. You point your domain's name servers or DNS records to them, and all traffic passes through their network. This gives caching, HTTPS and protection in one step.</p>\n<h3>A CDN only for files</h3>\n<p>Some setups keep the website on your server but load images and files from a separate CDN address, such as <code>cdn.example.com</code>. WordPress plugins can rewrite image links automatically.</p>\n<h3>Built into your host</h3>\n<p>Some hosting platforms route every website through a global network by default. In that case, you do not need to configure anything extra.</p>\n\n<h2>Pitfalls to avoid</h2>\n<ul>\n<li><strong>Caching private pages:</strong> pages with personal information, like a cart or account page, should never be cached for everyone. Good default settings avoid this, but be careful with custom rules.</li>\n<li><strong>Forgetting to purge after updates:</strong> if visitors report seeing an old design, purge the cache.</li>\n<li><strong>SSL mode mismatches:</strong> if the CDN and your server disagree about HTTPS, you can get redirect loops or security warnings. Use the setting your host recommends.</li>\n<li><strong>Blocking real visitors:</strong> very strict security settings can challenge or block normal users. Review the settings if people report trouble reaching the site.</li>\n</ul>\n\n<h2>How to check whether your site uses a CDN</h2>\n<p>Open your browser's developer tools, go to the Network tab and reload the page. Click on an image and look at the response headers. Headers mentioning a CDN provider or a cache status such as \"HIT\" indicate the file came from a CDN. Online lookup tools can also show which network serves your domain.</p>\n\n<h2>Setting up a CDN without breaking anything</h2>\n<p>If you decide to add a CDN yourself, a careful order of steps avoids surprises. First, take a backup and note your current DNS records. Second, add your site to the CDN provider and let it import your existing records, then compare them with your notes so nothing is missing, especially email records. Third, switch on HTTPS and choose the SSL mode your host recommends. Only then change your name servers or DNS records to point traffic through the CDN. Test your home page, a few inner pages, forms and the admin login. If anything looks wrong, you can switch the records back while you investigate.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Is a CDN the same as hosting?</h3>\n<p>No. Your website still lives on your hosting server. The CDN stores copies and delivers them faster.</p>\n<h3>Will a CDN affect SEO?</h3>\n<p>Indirectly and positively, by making pages faster. It does not change your content or rankings by itself.</p>\n<h3>Can a CDN make my site slower?</h3>\n<p>Rarely, if it is badly configured or if most of your content cannot be cached. In that case, review the settings or ask your host for advice.</p>\n\n<p>A CDN brings your files closer to your visitors, takes pressure off your server and adds a layer of protection. For most sites it is a cheap or free improvement, as long as you remember that it works best alongside light pages and sensible caching.</p>\n</div>"},{"s":"bandwidth-storage-traffic-limits-explained","t":"Understanding Bandwidth, Storage and Traffic Limits","c":"Hosting Basics","m":"Hosting plans are full of numbers like storage, bandwidth and inodes. This guide explains what each one means, how much a typical site really uses, and how to stay comfortably within your limits.","mt":"Bandwidth, Storage and Traffic Limits Explained","md":"What do storage, bandwidth, inodes and database limits on hosting plans mean? Learn how much your site really uses and how to stay within limits.","k":"bandwidth vs storage, hosting limits explained, website bandwidth, disk space hosting, inode limit","w":1200,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Pricing pages for hosting are full of numbers: 5 GB storage, unmetered bandwidth, 1 database, 50,000 daily hits. It is easy to buy more than you need, or to choose a plan that quietly limits you in a way you did not expect. This guide explains each common limit in plain words and shows how much a typical website actually uses.</p>\n\n<h2>Storage (disk space)</h2>\n<p>Storage is the amount of space your website's files and databases can take up on the server, much like the storage on your phone. It includes HTML and PHP files, images, videos, uploaded documents, themes, plugins and the database.</p>\n<p>How much do real sites use?</p>\n<ul>\n<li>A five-page static site with optimised images: often under 20 MB.</li>\n<li>A WordPress blog with a hundred posts and images: around 300 MB to 1 GB.</li>\n<li>A small online shop with a few hundred products: a few gigabytes, mostly product photos.</li>\n</ul>\n<p>Storage usually fills up because of large images, videos, old backups stored inside the account and log files that grow over time. Videos are best hosted on a video platform and embedded, rather than uploaded directly.</p>\n\n<h2>Bandwidth (data transfer)</h2>\n<p>Bandwidth, or data transfer, is the amount of data sent from your server to visitors each month. Every time someone opens a page, the server sends the page and its images, styles and scripts.</p>\n<p>A quick estimate: if your average page weighs 1.5 MB and you get 10,000 page views a month, that is about 15 GB of data transfer. If your images are heavy and each page weighs 5 MB, the same visitors use more than three times as much.</p>\n<p>Many plans describe bandwidth as \"unmetered\" or \"unlimited\". This usually means there is no fixed monthly number, but there is still a fair-use policy. If a site uses unusually high amounts, for example by serving large downloads to thousands of people, the host may ask you to upgrade.</p>\n\n<h2>Bandwidth versus speed</h2>\n<p>People often confuse bandwidth with speed. A plan with more monthly data transfer does not make your pages load faster. Speed depends on the server's performance, the network, caching and how heavy your pages are. A small, well-optimised site on a modest plan can be much faster than a heavy site on a big plan.</p>\n\n<h2>Databases</h2>\n<p>Many plans limit how many MySQL databases you can create. One database per website is the usual pattern, so a plan with one database is fine for a single WordPress site. If you want to run several applications, check this limit before buying. Database size also counts towards your storage.</p>\n\n<h2>Inodes (number of files)</h2>\n<p>Some hosts limit the number of files and folders in your account, called inodes. Each file, image, email and folder counts as one. A typical WordPress site has tens of thousands of files once plugins and image sizes are added. Problems arise when caching plugins create huge numbers of small files, or when old backups and email accumulate. Clearing caches and deleting unused files keeps this under control.</p>\n\n<h2>Processing limits: CPU, memory and processes</h2>\n<p>On shared hosting, each account has limits on how much processor time and memory it can use at once. These protect everyone on the server from one busy site. You might notice them as slow pages or errors during traffic peaks. Caching, fewer plugins and efficient code reduce how much processing each visit needs.</p>\n\n<h2>Hits and visits</h2>\n<p>Some plans mention a number of daily \"hits\". A hit is any request to the server, not just a page view. One page view can create 20 or more hits, because each image, stylesheet and script is a separate request. So 50,000 hits a day might be around 2,000 to 5,000 page views, depending on how many files each page loads.</p>\n\n<h2>A quick comparison</h2>\n<div style=\"overflow-x:auto;contain:inline-size;-webkit-overflow-scrolling:touch\"><table style=\"overflow-wrap:normal;word-break:normal\">\n<thead><tr><th>Limit</th><th>What it measures</th><th>What usually uses it up</th></tr></thead>\n<tbody>\n<tr><td>Storage</td><td>Space on the server</td><td>Images, videos, backups, logs</td></tr>\n<tr><td>Bandwidth</td><td>Data sent to visitors per month</td><td>Heavy pages, downloads, traffic spikes</td></tr>\n<tr><td>Databases</td><td>Number of MySQL databases</td><td>Multiple applications</td></tr>\n<tr><td>Inodes</td><td>Number of files and folders</td><td>Cache files, email, old backups</td></tr>\n<tr><td>CPU and memory</td><td>Processing power at one time</td><td>Uncached dynamic pages, heavy plugins</td></tr>\n</tbody>\n</table></div>\n\n<h2>How to check your usage</h2>\n<p>Your hosting dashboard usually shows storage used and the limit, often with a progress bar. Some dashboards also show databases, monthly traffic and visitor statistics. Check these once a month. If you are above about 80 percent of any limit, it is time to clean up or upgrade.</p>\n\n<h2>Ways to stay well within your limits</h2>\n<ul>\n<li>Resize and compress images before uploading, and convert them to WebP.</li>\n<li>Host videos on a video platform and embed them.</li>\n<li>Delete old backups from inside your account after downloading them.</li>\n<li>Clear cache folders and remove plugins you no longer use.</li>\n<li>Use caching so dynamic pages need less processing.</li>\n<li>Delete test sites and unused databases.</li>\n</ul>\n\n<h2>When to upgrade instead of cleaning up</h2>\n<p>Cleaning helps up to a point. If your site has grown because of real content, such as hundreds of product photos or many articles, and you are still close to the limits after tidying, an upgrade is the right move. The same goes for steady traffic growth. Growth is a good problem to have, and upgrading usually takes only a few minutes on the same host.</p>\n\n<h2>Estimating what your site will need</h2>\n<p>If you are planning a new site, a rough estimate helps you pick the right plan. Start with storage: count the pages and photos you expect in the first year and multiply photos by about 200 kilobytes each after compression. Add one gigabyte of breathing room for the software, database and growth. Then estimate traffic: expected monthly visitors multiplied by an average of three pages each, multiplied by your average page weight. For a site with 3,000 monthly visitors and pages of about 1.5 megabytes, that is around 13 gigabytes of data transfer, which any reasonable plan handles easily.</p>\n<p>These numbers are only guides, but they stop you from paying for far more than you need or picking a plan that is too tight from the start.</p>\n\n<h2>Signs you are hitting a limit</h2>\n<ul>\n<li>Uploads fail with \"disk quota exceeded\" or similar messages.</li>\n<li>Pages become slow or show errors only during busy times.</li>\n<li>Your host sends an email about high resource usage.</li>\n<li>You cannot create a new database or email account.</li>\n</ul>\n<p>Any of these is a cue to check your dashboard and decide whether to clean up or upgrade.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>What happens if I go over my storage limit?</h3>\n<p>Usually you cannot upload new files or the site may show errors when it tries to write data. Free up space or upgrade.</p>\n<h3>Is \"unlimited\" really unlimited?</h3>\n<p>Not in an absolute sense. It means there is no fixed number, but fair-use rules apply. Normal websites rarely come close.</p>\n<h3>Do emails count towards storage?</h3>\n<p>On hosts that include email in the same account, yes. If your email is hosted elsewhere, it does not affect your website storage.</p>\n\n<p>Hosting limits are easier to live with once you know what they measure. Keep images light, avoid storing videos and old backups in your account, and check your usage monthly. Most small websites will never come close to the limits of a sensible plan.</p>\n</div>"},{"s":"point-domain-to-hosting-cname-record","t":"How to Point Your Domain to Your Hosting With a CNAME Record","c":"Domains & DNS","m":"Connecting a domain you own to your website usually means adding one DNS record. This walkthrough explains CNAME records, shows the steps at common registrars and fixes the usual mistakes.","mt":"Point Your Domain to Hosting With a CNAME Record","md":"Step-by-step guide to connecting your domain with a CNAME record: where to add it, how long it takes, root domain options and fixing common errors.","k":"cname record, point domain to hosting, connect domain to website, www cname, dns settings registrar","w":1225,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>You have built a website on your host and bought a domain name somewhere else. Now you need to connect the two. For many modern hosting platforms, this means adding a single CNAME record in your domain's DNS settings. It sounds technical, but it is a short task once you know where to click and what each field means.</p>\n\n<h2>What a CNAME record does</h2>\n<p>A CNAME, or canonical name record, says \"this name is another name for that name\". For example:</p>\n<p><strong>www.sweetcrumb.in → bakery.sitelive365.com</strong></p>\n<p>When someone visits www.sweetcrumb.in, DNS sees the CNAME, looks up bakery.sitelive365.com and sends the visitor to the same server. The big advantage is flexibility. If your host moves your site to a different server, they update their own address and your domain follows automatically. You never have to change your record.</p>\n\n<h2>Before you start</h2>\n<ul>\n<li>Your website should already work on the address your host gave you.</li>\n<li>In your hosting dashboard, add the domain you want to connect. The dashboard will show the exact record to create.</li>\n<li>Log in to the account where your domain's DNS is managed. This is usually your registrar, unless you moved DNS to another service.</li>\n</ul>\n<p>Write down what the dashboard tells you. It will look something like this:</p>\n<div style=\"overflow-x:auto;contain:inline-size;-webkit-overflow-scrolling:touch\"><table style=\"overflow-wrap:normal;word-break:normal\">\n<thead><tr><th>Type</th><th>Name / Host</th><th>Value / Points to</th></tr></thead>\n<tbody><tr><td>CNAME</td><td>www</td><td>bakery.sitelive365.com</td></tr></tbody>\n</table></div>\n<p>Some hosts also ask for a TXT record to prove you own the domain. Add it exactly as shown.</p>\n\n<h2>Step-by-step: adding the record</h2>\n<ol>\n<li>Log in to your registrar and open the list of your domains.</li>\n<li>Find the DNS, DNS management, or zone editor section for your domain.</li>\n<li>Look for an existing record with the name <strong>www</strong>. If there is an A record or another CNAME for www, edit or delete it, because two records with the same name will conflict.</li>\n<li>Click \"Add record\" and choose <strong>CNAME</strong> as the type.</li>\n<li>In the name or host field, type <strong>www</strong>. Most registrars add your domain automatically, so do not type the full domain.</li>\n<li>In the value, target or points-to field, paste the address from your hosting dashboard.</li>\n<li>Leave TTL at the default or choose a short value such as one hour.</li>\n<li>Save the record.</li>\n</ol>\n<p>Some registrars show a trailing dot after the target, like <code>bakery.sitelive365.com.</code>. That dot is normal and simply means \"this is a complete name\".</p>\n\n<h2>How long does it take?</h2>\n<p>Often only a few minutes, sometimes a few hours. Different internet providers remember old DNS answers for different amounts of time. Once your host detects the record, it usually issues an SSL certificate automatically, and your site starts opening on the new domain with HTTPS. Many dashboards have a \"Check\" button to trigger this immediately.</p>\n\n<h2>What about the root domain?</h2>\n<p>The root, or apex, domain is the bare name without www, such as <strong>sweetcrumb.in</strong>. The DNS rules do not allow a normal CNAME at the root because the root also holds other records, such as email settings. You have a few options:</p>\n<ul>\n<li><strong>Forward the root to www:</strong> most registrars offer \"domain forwarding\" or \"redirect\". Forward <strong>sweetcrumb.in</strong> to <strong>https://www.sweetcrumb.in</strong> with a permanent (301) redirect. This is the simplest and works everywhere.</li>\n<li><strong>Use CNAME flattening or ALIAS records:</strong> some DNS providers support a special record type that acts like a CNAME at the root. If yours does, you can point the root directly.</li>\n<li><strong>Use an A record:</strong> if your host gives you a fixed IP address, you can add an A record for the root. Check with your host first, because some platforms prefer CNAMEs so they can change servers.</li>\n</ul>\n\n<h2>Checking that it works</h2>\n<p>Use an online DNS lookup tool and search for the CNAME of <strong>www.yourdomain.com</strong>. If it shows the value your host asked for, the record is correct. On a computer, you can run <code>nslookup www.yourdomain.com</code> in a terminal. Then open the domain in a private browser window to avoid old cached results.</p>\n\n<h2>Common mistakes and fixes</h2>\n<h3>The name field contains the full domain</h3>\n<p>If you type <strong>www.sweetcrumb.in</strong> in the name field, some registrars create <strong>www.sweetcrumb.in.sweetcrumb.in</strong>. Edit it to just <strong>www</strong>.</p>\n<h3>An old A record still exists for www</h3>\n<p>Delete it. A name can have either a CNAME or other records, not both.</p>\n<h3>The record was added at the wrong place</h3>\n<p>If your domain uses another company's name servers, changes at the registrar have no effect. Check which name servers are listed and edit DNS there.</p>\n<h3>The site shows an SSL warning</h3>\n<p>The certificate may not be issued yet. Wait a little, then use your host's check button. If the warning continues, confirm the record is correct and that no proxy setting at your DNS provider is interfering.</p>\n<h3>The site opens but shows the wrong website</h3>\n<p>The domain might be connected to a different site in your host's dashboard, or a parked page from your registrar may still be active. Remove registrar parking and confirm the connection in your hosting dashboard.</p>\n\n<h2>Keep your email working</h2>\n<p>Adding a CNAME for www does not affect email, which uses MX records. However, if you change name servers or delete records while tidying up, you can accidentally break email. Leave MX and TXT records alone unless you know exactly what they do.</p>\n\n<h2>Where to find DNS settings at common registrars</h2>\n<p>Every registrar arranges its menus a little differently, but the pattern is similar. Look for your list of domains, click the domain, and then find an option named DNS, DNS management, manage zone, or advanced DNS. If you only see options to change name servers, look for a link to \"manage DNS records\" on the same page. If your registrar offers a \"use our default name servers\" setting, make sure it is enabled, otherwise the records you add there will not be used.</p>\n<p>If you cannot find the right page, the registrar's help centre usually has a short guide titled \"How to add a CNAME record\". Searching for that phrase with your registrar's name almost always finds it.</p>\n\n<h2>Planning a domain switch on a live site</h2>\n<p>If your website already has visitors on another address, plan the switch for a quiet time of day. Lower the TTL on the existing record a day before, if your provider allows it, so the change spreads faster. Make the change, check it from a couple of networks, and keep the old address working until you are sure the new one loads correctly everywhere. Then update links on your social profiles and in Search Console.</p>\n<p>Keep a note of every DNS change you make, with the date and what you changed. If something stops working weeks later, that note tells you exactly what to check first, and it makes life much easier for anyone who helps you in future.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Can I connect a subdomain like shop.mybrand.com?</h3>\n<p>Yes. Use <strong>shop</strong> as the name of the CNAME record instead of www.</p>\n<h3>Will my old address stop working?</h3>\n<p>Usually not. The host's address keeps working alongside your domain, which is useful during the switch.</p>\n<h3>Do I need to buy SSL for my domain?</h3>\n<p>Not on modern hosts. A free certificate is issued automatically once the record is in place.</p>\n\n<p>Connecting a domain is one of those tasks that feels intimidating only the first time. Add one record, leave the email records alone, give it a little time and press check. Your website will soon open on the name you chose.</p>\n</div>"},{"s":"google-search-console-beginners-guide","t":"A Beginner's Guide to Google Search Console","c":"SEO","m":"Google Search Console shows how Google sees your website: which searches bring visitors, which pages are indexed and what problems need fixing. This guide covers setup and the reports that matter most.","mt":"Google Search Console: A Beginner Guide","md":"Set up Google Search Console, verify your site, submit a sitemap and understand the reports that matter: performance, page indexing and security issues.","k":"google search console, search console beginners, submit sitemap, page indexing report, verify website google","w":1219,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Google Search Console is a free tool that shows how your website performs in Google Search. It tells you which searches bring people to your site, which pages Google has indexed, and whether anything is stopping your pages from appearing. If you care about visitors from search, setting it up should be one of your first tasks after launching a site.</p>\n\n<h2>What Search Console is, and what it is not</h2>\n<p>Search Console is not an analytics tool that tracks every visitor. It focuses on Google Search: impressions, clicks, positions and technical health. It also does not let you pay for better rankings. Think of it as a direct line from Google about your site's health and visibility.</p>\n\n<h2>Step 1: Add your website</h2>\n<p>Go to Google Search Console and sign in with a Google account you will keep long term. You can add a property in two ways:</p>\n<ul>\n<li><strong>Domain property:</strong> covers every version of your domain (http, https, www and any subdomains). It needs DNS verification.</li>\n<li><strong>URL-prefix property:</strong> covers one exact address, such as https://www.example.com. It offers more verification methods.</li>\n</ul>\n<p>If you can edit your domain's DNS, the domain property is the most complete choice.</p>\n\n<h2>Step 2: Verify ownership</h2>\n<p>Google needs to know you control the site. Common methods:</p>\n<ul>\n<li><strong>DNS TXT record:</strong> Search Console gives you a TXT record to add in your DNS settings. This works for domain properties.</li>\n<li><strong>HTML file upload:</strong> download a small file and upload it to your website's root folder.</li>\n<li><strong>HTML tag:</strong> add a meta tag to your home page's head section. Many SEO plugins have a field for this.</li>\n</ul>\n<p>Keep the verification in place. If you remove the record or file, you may lose access later.</p>\n\n<h2>Step 3: Submit a sitemap</h2>\n<p>A sitemap is a file that lists the pages on your site, usually at <code>/sitemap.xml</code>. It helps Google discover new and updated pages. WordPress and many SEO plugins create one automatically. In Search Console, open <strong>Sitemaps</strong>, enter the sitemap address and submit it. The report then shows how many pages Google found from it.</p>\n\n<h2>The performance report</h2>\n<p>This is the report most people look at first. It shows four main numbers for a chosen period:</p>\n<ul>\n<li><strong>Clicks:</strong> how many times people clicked your site in search results.</li>\n<li><strong>Impressions:</strong> how many times your site appeared in results.</li>\n<li><strong>Average CTR:</strong> the percentage of impressions that became clicks.</li>\n<li><strong>Average position:</strong> roughly where your pages appeared in results.</li>\n</ul>\n<p>Below the chart, tabs show the actual search queries, the pages that appeared, countries and devices. This is a gold mine for content ideas. If a page appears for a query you never targeted, consider adding a section that answers that query directly.</p>\n<h3>A practical way to use it</h3>\n<p>Sort queries by impressions and look for ones with many impressions but few clicks. Often the page appears on the second page of results, or the title does not match what people want. Improving the title and description, or adding a clear section that answers the query, can raise clicks without any new pages.</p>\n\n<h2>The page indexing report</h2>\n<p>This report shows which pages are in Google's index and which are not, with reasons. Common reasons include:</p>\n<ul>\n<li><strong>Crawled, currently not indexed:</strong> Google saw the page but chose not to index it yet, often because it is thin or similar to other pages.</li>\n<li><strong>Discovered, currently not indexed:</strong> Google knows the address but has not crawled it yet.</li>\n<li><strong>Excluded by noindex tag:</strong> the page asks not to be indexed. Make sure that is intentional.</li>\n<li><strong>Page with redirect:</strong> the address redirects elsewhere, which is normal for old addresses.</li>\n<li><strong>Not found (404):</strong> the page does not exist. Fix internal links pointing to it.</li>\n</ul>\n<p>Not every page needs to be indexed. Tag archives, login pages and thank-you pages are often better left out. Focus on making sure your important pages are indexed.</p>\n\n<h2>The URL inspection tool</h2>\n<p>Paste any address from your site into the search bar at the top. Search Console shows whether that page is indexed, when it was last crawled, and how Google sees it. After publishing or updating an important page, you can click <strong>Request indexing</strong> to ask Google to crawl it sooner. Use this for important pages rather than every small change.</p>\n\n<h2>Experience and security reports</h2>\n<p>Search Console also highlights page experience problems such as poor mobile usability or slow loading measured from real visitors. The <strong>Security issues</strong> section warns you if Google detects hacked content or malware. If you ever see a warning there, act immediately, clean the site and request a review.</p>\n\n<h2>Links</h2>\n<p>The links report lists sites that link to yours and your most linked pages. It is useful for understanding which content people find valuable enough to reference. Do not panic about strange links from unknown sites; Google ignores most low-quality links automatically.</p>\n\n<h2>A simple monthly routine</h2>\n<ol>\n<li>Check the performance report for the last 28 days and compare it with the previous period.</li>\n<li>Look at the top queries and pages for ideas to improve or expand content.</li>\n<li>Open the page indexing report and fix any new errors.</li>\n<li>Glance at security and experience reports.</li>\n<li>Inspect and request indexing for any important new pages.</li>\n</ol>\n\n<h2>Mistakes beginners often make with Search Console</h2>\n<ul>\n<li><strong>Verifying only one version of the site.</strong> If you use a URL-prefix property for http but your site runs on https, the data will look empty. Use a domain property or add the correct version.</li>\n<li><strong>Requesting indexing for every small edit.</strong> It does not speed things up and there is a daily limit. Save it for important new or changed pages.</li>\n<li><strong>Panicking about every excluded page.</strong> Many exclusions are normal and intentional.</li>\n<li><strong>Ignoring security emails.</strong> Search Console sends alerts to the account owner. Make sure that email address is one you check.</li>\n<li><strong>Comparing days instead of periods.</strong> Search traffic varies by weekday. Compare full weeks or months to see real trends.</li>\n</ul>\n\n<h2>Connecting Search Console with your other tools</h2>\n<p>Search Console data becomes even more useful next to your analytics. Analytics shows what visitors do after they arrive; Search Console shows how they found you in Google. Looking at both, you might discover that a page brings many visitors from search but most leave immediately. That is a sign the page does not match what searchers expected, and a clear opportunity to improve it.</p>\n<p>You can also link Search Console to Google Analytics so search queries appear alongside visitor behaviour. Even without that link, opening both reports side by side once a month gives you a clear picture of what is working and where effort will pay off. Over a few months, those small monthly reviews add up to a site that grows steadily instead of by luck.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>How long until data appears?</h3>\n<p>Usually a few days after verification. New sites may show very little data until Google starts showing their pages.</p>\n<h3>Does Search Console improve rankings by itself?</h3>\n<p>No. It gives information. Rankings improve when you act on it by improving content and fixing problems.</p>\n<h3>Can I add several people?</h3>\n<p>Yes. Under settings, you can add users with full or restricted access, which is better than sharing your Google password.</p>\n\n<p>Search Console turns guesswork into information. Set it up once, submit your sitemap, and spend twenty minutes a month with it. You will understand your audience better and catch problems before they cost you visitors.</p>\n</div>"},{"s":"on-page-seo-basics-titles-headings-meta","t":"On-Page SEO Basics: Titles, Headings and Meta Descriptions","c":"SEO","m":"On-page SEO is about helping both people and search engines understand each page. Learn how to write titles, meta descriptions, headings and URLs that are clear, useful and search friendly.","mt":"On-Page SEO Basics: Titles, Headings and Meta Descriptions","md":"Learn on-page SEO basics: write clear titles and meta descriptions, structure headings, create clean URLs, add alt text and link pages naturally.","k":"on-page seo, seo title tips, meta description, heading structure seo, seo friendly url, alt text","w":1213,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Search engine optimisation can feel like a mysterious world of tricks and algorithms. On-page SEO, though, is mostly common sense. It means making each page clear about what it covers, both for the people reading it and for the search engines trying to understand it. If you get these basics right, you are already ahead of a large share of websites.</p>\n\n<h2>Start with what the reader wants</h2>\n<p>Before thinking about titles or keywords, ask what someone searching for this topic actually needs. A person searching \"how to reset WordPress password\" wants clear steps, not a history of WordPress. Pages that answer the real question quickly and completely tend to do well, because search engines are designed to find exactly those pages.</p>\n<p>A simple exercise: type your topic into Google and look at the first results. What kind of pages appear? Guides, lists, product pages, videos? This tells you what format searchers expect.</p>\n\n<h2>Page titles</h2>\n<p>The title tag is the clickable headline shown in search results and on the browser tab. It is one of the strongest signals of what a page is about.</p>\n<ul>\n<li>Put the main topic near the beginning.</li>\n<li>Keep it around 50 to 60 characters so it is not cut off.</li>\n<li>Make it specific and honest. \"How to Reset a WordPress Password in 3 Ways\" is better than \"WordPress Help\".</li>\n<li>Give every page a unique title.</li>\n<li>Add your brand at the end only if there is room.</li>\n</ul>\n<p>Avoid stuffing keywords, such as \"Cheap Hosting, Best Hosting, Hosting India\". It looks spammy to readers and does not help.</p>\n\n<h2>Meta descriptions</h2>\n<p>The meta description is the short summary that often appears under the title in search results. It does not directly change rankings, but a good one persuades people to click.</p>\n<ul>\n<li>Aim for about 140 to 155 characters.</li>\n<li>Summarise what the reader will get from the page.</li>\n<li>Use natural language and include the main topic once.</li>\n<li>Write a unique description for each important page.</li>\n</ul>\n<p>Search engines sometimes replace your description with text from the page that better matches a particular search. That is normal.</p>\n\n<h2>Headings that create a clear outline</h2>\n<p>Headings organise your content for scanning readers and for search engines.</p>\n<ul>\n<li>Use one <strong>H1</strong> per page for the main title.</li>\n<li>Use <strong>H2</strong> headings for main sections and <strong>H3</strong> for subsections inside them.</li>\n<li>Write headings that describe the section, such as \"Step 2: Create a database\", not just \"Step 2\".</li>\n<li>Do not skip levels for styling reasons. Use CSS to change appearance instead.</li>\n</ul>\n<p>Read only your headings from top to bottom. If they make sense as a table of contents, your structure is good.</p>\n\n<h2>Clean URLs</h2>\n<p>A page address should be short and readable. <code>/how-to-reset-wordpress-password/</code> is far better than <code>/index.php?p=4821</code>. Use lowercase words separated by hyphens and leave out filler words when they add nothing. Once a page is published and has links, avoid changing its URL; if you must, set up a redirect.</p>\n\n<h2>Writing the content itself</h2>\n<ul>\n<li><strong>Answer early:</strong> give the short answer near the top, then explain in detail.</li>\n<li><strong>Use the words people use:</strong> if your audience says \"website builder\", do not only say \"site creation platform\".</li>\n<li><strong>Cover related questions:</strong> think about what the reader will ask next and answer it.</li>\n<li><strong>Keep paragraphs short:</strong> two to four sentences make pages easier to read on phones.</li>\n<li><strong>Add examples, steps and tables</strong> where they genuinely help.</li>\n</ul>\n<p>There is no magic word count. Write as much as the topic needs and no more.</p>\n\n<h2>Images and alt text</h2>\n<p>Alt text describes an image for people using screen readers and for search engines. Write a short, accurate description of what the image shows, such as \"phpMyAdmin export tab with SQL format selected\". Do not stuff keywords. Name image files sensibly too, for example <code>phpmyadmin-export.webp</code> instead of <code>IMG_4521.jpg</code>, and compress them so they load fast.</p>\n\n<h2>Internal links</h2>\n<p>Linking between your own pages helps readers find related information and helps search engines understand which pages are important. When you mention a topic you have covered elsewhere, link to it with descriptive text like \"our guide to backing up WordPress\" rather than \"click here\". Make sure important pages are reachable within a few clicks from the home page.</p>\n\n<h2>Technical basics that support on-page SEO</h2>\n<ul>\n<li>The page loads quickly and works well on mobile.</li>\n<li>The page uses HTTPS.</li>\n<li>Important pages are not accidentally marked \"noindex\".</li>\n<li>Your sitemap lists your important pages.</li>\n<li>There are no broken links on the page.</li>\n</ul>\n\n<h2>A worked example</h2>\n<p>Suppose you write about backing up a WordPress site.</p>\n<ul>\n<li><strong>Title:</strong> How to Back Up a WordPress Site (Files and Database)</li>\n<li><strong>Meta description:</strong> A step-by-step guide to backing up your WordPress files and database, storing copies safely and restoring them when something goes wrong.</li>\n<li><strong>URL:</strong> /backup-wordpress-site/</li>\n<li><strong>H2 headings:</strong> What to back up, Backing up files, Exporting the database, Where to store backups, How to restore</li>\n</ul>\n<p>Every element tells the reader and the search engine the same clear story.</p>\n\n<h2>Mistakes to avoid</h2>\n<ul>\n<li>Several pages targeting the exact same topic and competing with each other.</li>\n<li>Copying text from other websites, which adds no value and may not be indexed.</li>\n<li>Hiding text or keywords, which search engines treat as spam.</li>\n<li>Writing for algorithms instead of people.</li>\n</ul>\n\n<h2>Updating old content</h2>\n<p>On-page SEO is not only for new pages. Older posts often have outdated information, weak titles or missing sections. Every few months, look at your pages that get impressions in Search Console but few clicks, or that used to perform well and have slipped. Refresh the facts, improve the title and description, add a section answering questions people now ask, and fix any broken links. Updating a page that already has some visibility is often faster than creating a brand new one, and it keeps your site trustworthy for readers who arrive months or years after you first published.</p>\n\n<h2>A short on-page checklist before you publish</h2>\n<ul>\n<li>Does the title clearly say what the page covers, in under 60 characters?</li>\n<li>Does the meta description give a reason to click?</li>\n<li>Is there one H1 and a logical set of H2 headings?</li>\n<li>Is the URL short and readable?</li>\n<li>Does the first paragraph answer the main question?</li>\n<li>Do images have alt text and sensible file sizes?</li>\n<li>Are there links to related pages on your site?</li>\n<li>Have you read it once on a phone screen?</li>\n</ul>\n<p>Printing this checklist or keeping it next to your editor turns good habits into routine. After a few weeks you will run through it automatically, and every page you publish will start from a stronger position. Good on-page work is rarely dramatic; it is the steady habit that separates sites people trust from sites they forget.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>How many keywords should a page target?</h3>\n<p>One main topic with a few closely related phrases. Write naturally and the related terms will appear on their own.</p>\n<h3>How long until changes show in search?</h3>\n<p>Anywhere from a few days to several weeks, depending on how often search engines visit your site.</p>\n<h3>Do I need an SEO plugin?</h3>\n<p>For WordPress, a reputable SEO plugin makes it easy to edit titles, descriptions and sitemaps. It does not replace good content.</p>\n\n<p>On-page SEO is simply good communication. Tell readers and search engines clearly what each page offers, organise it well, and make it genuinely useful. The rankings tend to follow the pages that do this best.</p>\n</div>"},{"s":"how-to-write-your-first-blog-post","t":"How to Write Your First Blog Post That People Actually Read","c":"Blogging","m":"A good first blog post is not about perfect writing. It is about choosing a clear topic, helping one kind of reader and making the post easy to scan. Here is a practical process from idea to publish.","mt":"How to Write Your First Blog Post People Read","md":"Write your first blog post the practical way: choose a focused topic, plan an outline, write a strong opening, edit for clarity and publish.","k":"how to write a blog post, first blog post, blog writing tips, blog post structure, beginner blogging","w":1259,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>The blank page is the hardest part of blogging. You have set up your website, picked a theme, and now the editor is waiting. Many people spend weeks polishing their design to avoid this moment. The truth is that your first post does not need to be brilliant. It needs to be useful to someone. This guide walks through a simple process that works for beginners and experienced writers alike.</p>\n\n<h2>Step 1: Pick one reader and one problem</h2>\n<p>The biggest mistake new bloggers make is writing for everyone. A post titled \"Everything About Healthy Eating\" is too broad to be useful. A post titled \"Five Quick Breakfasts for Students Who Wake Up Late\" speaks to a specific person with a specific problem.</p>\n<p>Write one sentence before you start: \"This post helps [who] to [do what].\" For example, \"This post helps first-time home cooks make soft chapatis.\" If you cannot fill in that sentence, the topic is not ready yet.</p>\n\n<h2>Step 2: Find out what that reader is asking</h2>\n<p>You do not need expensive tools for this. Try these free methods:</p>\n<ul>\n<li>Type your topic into Google and look at the suggestions that appear as you type, and at the \"People also ask\" box.</li>\n<li>Read questions on forums and communities where your readers spend time.</li>\n<li>Think about questions friends, customers or students have asked you directly.</li>\n</ul>\n<p>Write down every question. Many of them will become sections of your post.</p>\n\n<h2>Step 3: Choose a format that fits</h2>\n<p>Different topics suit different formats:</p>\n<ul>\n<li><strong>How-to guide:</strong> step-by-step instructions to complete a task.</li>\n<li><strong>List post:</strong> a set of tips, ideas or tools, each explained briefly.</li>\n<li><strong>Explainer:</strong> a clear answer to \"what is\" or \"why does\" questions.</li>\n<li><strong>Comparison:</strong> the pros and cons of two or three options.</li>\n<li><strong>Personal story with lessons:</strong> what you did, what happened and what others can learn.</li>\n</ul>\n<p>For a first post, a how-to guide or a list is often easiest, because the structure is already clear.</p>\n\n<h2>Step 4: Make an outline</h2>\n<p>An outline is just your headings in order. For a how-to post on chapatis, it might be:</p>\n<ol>\n<li>What makes a chapati soft</li>\n<li>Ingredients and tools</li>\n<li>Making the dough</li>\n<li>Resting the dough and why it matters</li>\n<li>Rolling evenly</li>\n<li>Cooking on the tawa</li>\n<li>Common problems and fixes</li>\n<li>Storing chapatis</li>\n</ol>\n<p>With an outline, you never face a blank page again. You only ever write one small section at a time.</p>\n\n<h2>Step 5: Write an opening that earns attention</h2>\n<p>Readers decide within a few seconds whether to stay. A good opening does three things: shows you understand their problem, promises a solution, and gets to the point. For example:</p>\n<p><em>\"If your chapatis turn hard ten minutes after cooking, you are not alone. The fix usually comes down to three small changes in how you knead, rest and cook the dough. Here is exactly what to do.\"</em></p>\n<p>Avoid long introductions about the history of the topic or about yourself. Readers came for an answer.</p>\n\n<h2>Step 6: Write the first draft quickly</h2>\n<p>Write the way you would explain the topic to a friend sitting next to you. Do not stop to fix every sentence. Getting the ideas down is the goal; editing comes later. If you get stuck on one section, skip it and come back. Many writers find the middle sections easier than the introduction, so they write the introduction last.</p>\n<p>Use simple words. \"Use\" is better than \"utilise\", and \"help\" is better than \"facilitate\". Short sentences are easier to read on a phone.</p>\n\n<h2>Step 7: Make it easy to scan</h2>\n<p>Most readers skim before they read. Help them:</p>\n<ul>\n<li>Use clear headings that describe each section.</li>\n<li>Keep paragraphs to two to four sentences.</li>\n<li>Use numbered lists for steps and bullet points for options.</li>\n<li>Bold a few key phrases, not whole paragraphs.</li>\n<li>Add images, screenshots or a table where they explain something better than words.</li>\n</ul>\n\n<h2>Step 8: Edit with fresh eyes</h2>\n<p>Leave the draft for a few hours, or until the next day, then read it again. You will notice things you missed. Some useful editing questions:</p>\n<ul>\n<li>Does each section help the reader I chose?</li>\n<li>Can any sentence be shorter or clearer?</li>\n<li>Have I explained any jargon I used?</li>\n<li>Are the steps in the right order, and is anything missing?</li>\n</ul>\n<p>Reading the post out loud is the fastest way to find awkward sentences. Free grammar tools can catch typos, but do not let them flatten your natural voice.</p>\n\n<h2>Step 9: Write a clear title and description</h2>\n<p>Your title should tell people exactly what they get. \"How to Make Soft Chapatis That Stay Soft for Hours\" is clearer than \"My Chapati Journey\". Keep it under about 60 characters so it is not cut off in search results. Write a short description, around 150 characters, that summarises the post for search results and social sharing.</p>\n\n<h2>Step 10: Publish, then improve</h2>\n<p>No post is ever perfect. Publish when it is helpful, clear and accurate. Share it with a few people who match your reader and ask what was confusing. Update the post with their feedback. Many successful bloggers say their best posts are ones they updated several times over months.</p>\n\n<h2>Mistakes to avoid in your first posts</h2>\n<ul>\n<li>Writing about too many things at once.</li>\n<li>Copying sections from other blogs. It harms trust and adds nothing new.</li>\n<li>Promising something in the title that the post does not deliver.</li>\n<li>Ignoring mobile readers with huge paragraphs and tiny text.</li>\n<li>Publishing once and then disappearing for months.</li>\n</ul>\n\n<h2>How often should you post?</h2>\n<p>Consistency matters more than frequency. One genuinely helpful post every week or two is better than a burst of ten rushed posts followed by silence. Choose a pace you can keep for a year.</p>\n\n<h2>Adding your own experience</h2>\n<p>The most valuable thing you can add to any topic is your own experience. Anyone can list generic tips, but only you know what happened when you tried them: which recipe failed, which tool confused you, which shortcut actually saved time. Short personal notes like \"When I first tried this, I forgot to rest the dough and the chapatis tore\" make a post feel real and trustworthy. Readers remember these details, and they are exactly what makes your blog different from every other page on the same topic.</p>\n\n<h2>A simple template you can reuse</h2>\n<p>When you are starting out, a repeatable structure removes a lot of guesswork. For most how-to posts, this order works well: a short opening that names the problem, a quick answer or summary, the detailed steps with headings, a section on common mistakes, a few questions and answers, and a closing paragraph that tells the reader what to do next. Save this as a draft template in your editor and duplicate it for each new post. Over time you will adjust it to your own style, but having a starting shape makes writing much faster.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>How long should my first post be?</h3>\n<p>As long as it takes to fully answer the question. For many how-to topics, that is somewhere between 800 and 1,500 words.</p>\n<h3>Do I need to be an expert?</h3>\n<p>No. You need to know a little more than your reader, or be honest about learning alongside them. Sharing your real experience is valuable.</p>\n<h3>Should I worry about SEO in my first post?</h3>\n<p>A little. Choose a clear topic, use descriptive headings and a good title. Focus mostly on being helpful.</p>\n\n<p>Your first post is a beginning, not a final exam. Pick one reader, solve one problem, organise it clearly and press publish. The next post will be easier, and the one after that easier still.</p>\n</div>"},{"s":"student-portfolio-website-guide","t":"How to Make a Portfolio Website as a Student","c":"Website Tips","m":"A simple portfolio website can help students stand out for internships and jobs. Learn what to include, how to present projects, and how to build and host it for free.","mt":"How to Make a Student Portfolio Website","md":"Build a student portfolio website that impresses recruiters: what pages to include, how to present projects, simple design tips and free hosting options.","k":"student portfolio website, how to make portfolio website, portfolio for internship, free portfolio hosting, developer portfolio","w":1242,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>When recruiters and internship managers receive hundreds of applications, a link to a clean personal website can make you memorable. It shows initiative, gives proof of your skills and lets you explain your projects in your own words. The good news is that a portfolio does not need to be fancy or expensive. It needs to be clear, honest and easy to browse on a phone.</p>\n\n<h2>Why a portfolio matters even if you have a resume</h2>\n<p>A resume lists what you did. A portfolio shows it. \"Built a weather app in React\" is a line on a resume. A portfolio page with a screenshot, a live demo link, the problem you solved and what you learned tells a much richer story. It also gives interviewers something specific to ask about, which makes conversations easier for you.</p>\n<p>Portfolios are not only for designers and developers. Writers can share articles, engineering students can show project reports and models, marketing students can present campaign ideas, and photographers can display their best shots.</p>\n\n<h2>The pages you need</h2>\n<h3>Home</h3>\n<p>Your name, a one-line description of what you do, and a clear call to action, such as \"See my projects\" or \"Download my resume\". For example: \"Hi, I'm Riya, a final-year computer science student who builds web apps for small businesses.\"</p>\n<h3>Projects</h3>\n<p>The heart of your portfolio. Three to six strong projects are better than fifteen half-finished ones.</p>\n<h3>About</h3>\n<p>A short, genuine description of who you are, what you are studying, what you enjoy working on and what kind of role you want. A friendly photo helps people remember you.</p>\n<h3>Resume</h3>\n<p>A link to download a PDF version, kept up to date.</p>\n<h3>Contact</h3>\n<p>Your email address and links to professional profiles such as LinkedIn and GitHub. A simple contact form is optional.</p>\n<p>For a small portfolio, these can all be sections on one long page instead of separate pages.</p>\n\n<h2>How to present a project</h2>\n<p>Each project should answer a few simple questions:</p>\n<ul>\n<li><strong>What is it?</strong> One sentence describing the project.</li>\n<li><strong>Why did you build it?</strong> The problem or goal.</li>\n<li><strong>What did you do?</strong> Your role, especially in group projects. Be honest about what was yours.</li>\n<li><strong>What tools did you use?</strong> Languages, frameworks or software.</li>\n<li><strong>What was hard, and how did you solve it?</strong> This shows thinking, not just output.</li>\n<li><strong>What is the result?</strong> A live link, screenshots, a video or a report.</li>\n</ul>\n<p>Add one or two good screenshots per project. Recruiters often look at images before reading any text.</p>\n\n<h2>Choosing which projects to show</h2>\n<p>Pick projects that match the job you want. If you are applying for front-end roles, highlight interfaces you built. For data roles, show analyses with clear charts and conclusions. College assignments are fine if you present them well, but personal projects often impress more because they show genuine interest. A small app that solves a real problem for your hostel, club or family can be a great story.</p>\n\n<h2>Design tips that make a big difference</h2>\n<ul>\n<li><strong>Keep it simple:</strong> plenty of white space, one or two fonts and a limited colour palette.</li>\n<li><strong>Make text readable:</strong> a font size of at least 16 pixels and good contrast between text and background.</li>\n<li><strong>Design for phones first:</strong> many recruiters open links on their phones between meetings.</li>\n<li><strong>Load fast:</strong> compress screenshots so the site opens quickly.</li>\n<li><strong>Be consistent:</strong> similar layout for each project makes the site feel professional.</li>\n</ul>\n<p>You do not need to be a designer. A clean template with your own content beats a flashy design that is hard to read.</p>\n\n<h2>Ways to build it</h2>\n<h3>Hand-coded HTML and CSS</h3>\n<p>If you are a computer science student, building your portfolio from scratch is itself a project worth showing. A few HTML files and a stylesheet are enough. You can mention the technologies in a small footer note.</p>\n<h3>A website builder or WordPress</h3>\n<p>If you are not technical, WordPress with a simple portfolio theme lets you focus on content. It also teaches you a widely used tool.</p>\n<h3>A static site from a framework</h3>\n<p>Developers often build portfolios with React, Vue or a static site generator and upload the build files to hosting.</p>\n\n<h2>Hosting it for free</h2>\n<p>Many hosts offer free plans that are perfect for a student portfolio. You get a free subdomain, such as <strong>riya.sitelive365.com</strong>, with HTTPS included. Upload your files with the file manager or FTP and the site is live within minutes. When you are ready, you can connect a custom domain like <strong>riyasharma.dev</strong> for a more professional look. Domains for personal names are often inexpensive and worth it once you start applying seriously.</p>\n\n<h2>Small details that impress</h2>\n<ul>\n<li>A favicon, the small icon in the browser tab, with your initials.</li>\n<li>Page titles that include your name, so your site is easy to find on Google.</li>\n<li>A short description for each page that appears when you share links.</li>\n<li>Working links everywhere. Click every link before sharing the site.</li>\n<li>A \"last updated\" note, which shows the portfolio is current.</li>\n</ul>\n\n<h2>Common mistakes</h2>\n<ul>\n<li>Listing skills you cannot back up with a project.</li>\n<li>Claiming solo credit for team work.</li>\n<li>Broken demo links or apps that no longer run.</li>\n<li>Long paragraphs with no screenshots.</li>\n<li>Typos. Ask a friend to proofread everything.</li>\n</ul>\n\n<h2>Keep it alive</h2>\n<p>Add new projects as you complete them and remove weaker old ones. Update your resume link each semester. A portfolio that grows with you becomes a record of your progress and is always ready when an opportunity appears.</p>\n\n<h2>Using your portfolio in applications</h2>\n<p>Put the link near the top of your resume, in your email signature and on your LinkedIn profile. When applying for a specific role, mention one project from the portfolio in your cover note and explain why it is relevant. For example: \"My library booking app, which you can see on my portfolio, uses the same stack mentioned in your job description.\" This invites the reader to click and gives the interviewer a natural starting point. Many students build a portfolio and then forget to point people to it; make it part of every application.</p>\n\n<h2>Writing a strong About section</h2>\n<p>Many students find the About section the hardest to write because it feels like boasting. Treat it as a short, friendly introduction instead. Mention what you are studying and where, what kind of problems you enjoy solving, one or two things you are proud of, and what you are looking for next. Add a human detail, such as a hobby or a cause you care about, because it gives people something to remember and talk about. Keep it under 150 words and write it in the first person. Read it aloud; if it sounds like something you would actually say in an interview, it is working.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>I have no projects yet. What should I do?</h3>\n<p>Start one small project this month, such as a personal budget tracker or a website for a local shop. Document it well. One good project is a strong start.</p>\n<h3>Should I include grades?</h3>\n<p>Only if they are a strength and relevant to the roles you want. Projects usually say more.</p>\n<h3>How long does it take to build?</h3>\n<p>A simple, well-written portfolio can be built over a weekend. Improving the project descriptions is the part worth spending extra time on.</p>\n\n<p>A portfolio is your chance to show who you are beyond a single sheet of paper. Keep it simple, focus on a few strong projects told honestly, host it somewhere reliable and share the link everywhere you apply.</p>\n</div>"},{"s":"website-for-small-shop-local-business","t":"Building a Website for a Small Shop or Local Business","c":"Website Tips","m":"A simple website helps local customers find you, trust you and contact you. Learn which pages a small business needs, what information matters most, and how to get found in local search.","mt":"Website for a Small Shop or Local Business: A Guide","md":"Plan a website for your local shop or small business: essential pages, information customers look for, local SEO, WhatsApp contact and simple upkeep.","k":"small business website, local business website, website for shop, local seo, google business profile","w":1222,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Many small shop owners believe they do not need a website because customers come from the neighbourhood or through word of mouth. Yet those same customers search online before visiting: they check opening hours, look for directions, compare prices and read reviews. A simple website gives them the answers and makes your business look established. It does not have to be large or expensive to do that job well.</p>\n\n<h2>What customers want to know</h2>\n<p>Think about the questions people ask you on the phone every week. They usually include:</p>\n<ul>\n<li>Where exactly are you, and how do I get there?</li>\n<li>What time do you open and close, and which day are you closed?</li>\n<li>Do you have a particular product or service?</li>\n<li>How much does it cost, roughly?</li>\n<li>Do you deliver, and to which areas?</li>\n<li>How can I contact you quickly?</li>\n</ul>\n<p>If your website answers these clearly, it is already doing its most important job.</p>\n\n<h2>The essential pages</h2>\n<h3>Home page</h3>\n<p>State what you do and where, in one line at the top: \"Fresh bakery in Sector 18, Noida, open daily 8 am to 9 pm.\" Add a clear button to call or message you, a few photos of your shop or products, and your top three reasons to choose you.</p>\n<h3>Products or services</h3>\n<p>List what you offer with photos and, where possible, price ranges. You do not need a full online shop. Even a simple menu or catalogue helps customers decide before they visit.</p>\n<h3>About</h3>\n<p>Tell your story briefly: how long you have been in business, who runs it and what you care about. Local customers like supporting real people.</p>\n<h3>Contact and location</h3>\n<p>Your full address, a map, phone number, WhatsApp link, email and opening hours. Include landmarks, such as \"opposite the State Bank branch\", because they help people find you faster than map pins alone.</p>\n\n<h2>Make contacting you effortless</h2>\n<p>Most local customers want to call or message, not fill in long forms. Put a tap-to-call button and a WhatsApp button on every page, especially on mobile. A WhatsApp link looks like <code>https://wa.me/919999999999</code> with your number in international format. Keep your phone number as text, not just inside an image, so it can be tapped and found by search engines.</p>\n\n<h2>Photos that build trust</h2>\n<p>Real photos of your shop front, interior, team and products are far more convincing than stock images. Customers want to know what to expect. Take photos in good daylight, keep them sharp and compress them before uploading so pages load fast on mobile data.</p>\n\n<h2>Getting found in local search</h2>\n<h3>Google Business Profile</h3>\n<p>Your free Google Business Profile often appears before any website in local searches and on Maps. Fill in every field: category, hours, photos, phone number and website link. Respond to reviews politely, including negative ones. Make sure the name, address and phone number match your website exactly.</p>\n<h3>Local words on your website</h3>\n<p>Mention your area naturally: your locality, city and nearby landmarks. A page title like \"Fresh Cakes and Bread in Sector 18 Noida | Sweet Crumb Bakery\" tells search engines exactly who you serve.</p>\n<h3>Reviews and mentions</h3>\n<p>Ask happy customers to leave a review. Being listed on reputable local directories and having local news or community sites mention you also helps people and search engines trust your business.</p>\n\n<h2>Keep information up to date</h2>\n<p>Nothing frustrates customers more than arriving at a closed shop because the website showed old hours. When hours change for festivals or holidays, update your website and Google profile on the same day. Remove products you no longer sell. An outdated website can do more harm than having none.</p>\n\n<h2>Do you need online ordering?</h2>\n<p>Not always. For many shops, a clear catalogue plus WhatsApp ordering works well and needs no special software. If you handle many orders, an online shop with payments may save time, but it brings more setup and maintenance. Start simple and add features when customers ask for them.</p>\n\n<h2>Choosing how to build it</h2>\n<ul>\n<li><strong>Simple static site:</strong> a few pages of HTML, fast and almost maintenance-free. Good if information rarely changes.</li>\n<li><strong>WordPress:</strong> lets you or staff update products, offers and notices easily.</li>\n<li><strong>Hire a local freelancer:</strong> fine, but keep the domain and hosting accounts in your own name and ask for all passwords at the end.</li>\n</ul>\n<p>Whichever you choose, make sure the site loads fast on a basic phone, because that is how most local customers will see it.</p>\n\n<h2>A simple launch checklist</h2>\n<ul>\n<li>Business name, what you do and location visible at the top of the home page</li>\n<li>Tap-to-call and WhatsApp buttons working on mobile</li>\n<li>Opening hours and holiday notice correct</li>\n<li>Address with landmark and an embedded map</li>\n<li>Real photos, compressed for speed</li>\n<li>Google Business Profile linked to the website</li>\n<li>HTTPS working and a custom domain if possible</li>\n</ul>\n\n<h2>Measuring whether the website helps</h2>\n<p>A local business website does not need complicated analytics, but a few simple signals tell you whether it is working. Ask new customers how they found you and keep a tally for a month. Notice whether people mention seeing your prices or menu online. Check how many people tap the call or WhatsApp button, if your site or analytics tool records it, and how many visitors your Google profile sends each week. If customers keep asking a question the website could answer, add that answer to the site. These small adjustments turn the website from a digital visiting card into a tool that saves you time every day.</p>\n\n<h2>Writing for local customers</h2>\n<p>The words on a small business website should sound like you talking to a customer at the counter, not like a corporate brochure. Use the names customers use for your products, mention local details people recognise, and answer practical worries directly, such as parking, payment methods or how long an order takes. If many of your customers prefer another language, consider adding a short version of key information in that language too. Clear, friendly wording builds more trust than impressive-sounding phrases, and it makes customers feel they already know you before they walk in.</p>\n\n<h2>Keeping the website secure and owned by you</h2>\n<p>Register the domain in your own name with your own email address, even if someone else builds the site. Turn on two-step login for the domain and hosting accounts, and keep a list of all passwords in a safe place. Many small business owners lose control of their websites when a helper leaves and nobody else has the logins. A few minutes of organisation now avoids a stressful recovery later.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Is social media enough instead of a website?</h3>\n<p>Social pages are useful, but you do not control them and posts get buried quickly. A website is your permanent home online that you fully own.</p>\n<h3>How much does a small business website cost?</h3>\n<p>It can cost very little: a domain name each year and an affordable hosting plan. Your time to write content and take photos is the main investment.</p>\n<h3>Should I add a blog?</h3>\n<p>Only if you can post useful updates regularly, such as seasonal offers or care tips for your products. An abandoned blog looks worse than no blog.</p>\n\n<p>A small business website does not need to impress designers. It needs to answer customers' questions, make contacting you easy and stay accurate. Get those right, link it with your Google profile, and it will quietly bring people through your door.</p>\n</div>"},{"s":"html-css-javascript-explained-beginners","t":"HTML, CSS and JavaScript Explained for Complete Beginners","c":"Web Development","m":"Every website you visit is built with three languages working together. This beginner guide explains what HTML, CSS and JavaScript each do, with simple examples you can try today.","mt":"HTML, CSS and JavaScript Explained for Beginners","md":"Understand HTML, CSS and JavaScript in plain language: what each one does, how they work together, simple examples to try and how to start learning.","k":"html css javascript for beginners, what is html, what is css, what is javascript, learn web development","w":1203,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Every web page you have ever opened, from a simple personal blog to a large online shop, is built on three technologies: HTML, CSS and JavaScript. You do not need to master all three to understand how they work together. Once you see the role each one plays, websites stop feeling like magic and start looking like something you can build yourself.</p>\n\n<h2>The house comparison</h2>\n<p>Imagine building a house. <strong>HTML</strong> is the structure: walls, rooms, doors and windows. <strong>CSS</strong> is the decoration: paint colours, curtains, furniture placement and lighting. <strong>JavaScript</strong> is the electricity and appliances: the lights that switch on, the doorbell that rings, the fan that spins when you press a button.</p>\n<p>A house can stand with only walls, but it will not be pleasant. A web page can work with only HTML, but CSS makes it attractive and JavaScript makes it interactive.</p>\n\n<h2>HTML: the structure and content</h2>\n<p>HTML stands for HyperText Markup Language. It describes what each piece of content is: a heading, a paragraph, an image, a link, a list. It uses tags written in angle brackets.</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>&lt;h1&gt;Sweet Crumb Bakery&lt;/h1&gt;\n&lt;p&gt;Fresh bread and cakes every morning.&lt;/p&gt;\n&lt;img src=\"bread.jpg\" alt=\"Fresh loaves on a shelf\"&gt;\n&lt;a href=\"contact.html\"&gt;Contact us&lt;/a&gt;</code></pre>\n<p>Most tags come in pairs, an opening tag like <code>&lt;p&gt;</code> and a closing tag like <code>&lt;/p&gt;</code>, with content in between. Some, like <code>&lt;img&gt;</code>, stand alone. Attributes such as <code>src</code> and <code>alt</code> give extra information.</p>\n<h3>Why good HTML matters</h3>\n<p>Using the right tag for the right content, such as headings for headings and lists for lists, helps screen readers, search engines and other developers understand your page. This is called semantic HTML, and it is a habit worth building from day one.</p>\n\n<h2>CSS: the look and layout</h2>\n<p>CSS stands for Cascading Style Sheets. It controls colours, fonts, spacing, sizes and layout. CSS rules select parts of the page and describe how they should look.</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>h1 {\n  color: #7c2d12;\n  font-family: Georgia, serif;\n}\np {\n  font-size: 18px;\n  line-height: 1.6;\n}\na {\n  color: white;\n  background: #b45309;\n  padding: 10px 16px;\n  border-radius: 8px;\n}</code></pre>\n<p>With these few lines, the heading becomes brown, paragraphs become easier to read and the link turns into a button. CSS is usually kept in a separate file, linked from the HTML, so one stylesheet can style every page of a site.</p>\n<h3>Layout and responsive design</h3>\n<p>Modern CSS has powerful layout tools called Flexbox and Grid that arrange items in rows and columns. Media queries let the design change based on screen size, so the same page looks good on a phone and a laptop. This is called responsive design and is essential today because most visitors use phones.</p>\n\n<h2>JavaScript: behaviour and interaction</h2>\n<p>JavaScript is a programming language that runs in the browser. It responds to what the visitor does and can change the page without reloading it.</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>&lt;button id=\"menuBtn\"&gt;Show menu&lt;/button&gt;\n&lt;ul id=\"menu\" hidden&gt;\n  &lt;li&gt;Bread&lt;/li&gt;\n  &lt;li&gt;Cakes&lt;/li&gt;\n&lt;/ul&gt;\n&lt;script&gt;\n  document.getElementById('menuBtn').addEventListener('click', function () {\n    document.getElementById('menu').hidden = false;\n  });\n&lt;/script&gt;</code></pre>\n<p>When someone clicks the button, the hidden list appears. That is the basic pattern of JavaScript: listen for an event, then change something.</p>\n<p>JavaScript powers image galleries, form checks before submission, live search suggestions, maps, chat widgets and entire web applications. Frameworks like React and Vue are built with JavaScript to manage complex interfaces.</p>\n\n<h2>How they work together</h2>\n<ol>\n<li>The browser downloads the HTML file and builds the structure of the page.</li>\n<li>It sees links to CSS files and applies the styles.</li>\n<li>It sees JavaScript files and runs them, adding interaction.</li>\n</ol>\n<p>Keeping them in separate files is a good practice. Your HTML stays clean, the design can change without touching content, and scripts can be reused across pages.</p>\n\n<h2>Where server languages fit in</h2>\n<p>HTML, CSS and JavaScript run in the visitor's browser. Languages such as PHP run on the server before the page is sent. A PHP page can build HTML from a database, for example listing products, and then send that HTML to the browser where CSS and JavaScript take over. Understanding the three browser languages first makes learning server-side code much easier.</p>\n\n<h2>How to start learning</h2>\n<ol>\n<li>Install a free code editor such as Visual Studio Code.</li>\n<li>Create a folder with <code>index.html</code> and <code>style.css</code>.</li>\n<li>Build one page about something you like: a hobby, a favourite book, your city.</li>\n<li>Open it in your browser and change things one at a time to see what happens.</li>\n<li>Use your browser's developer tools (right-click, Inspect) to see how other sites are built.</li>\n<li>When you are happy, upload the files to free hosting and share the link.</li>\n</ol>\n<p>Learning by building is far more effective than only watching tutorials. Small, finished projects teach more than large unfinished ones.</p>\n\n<h2>Common beginner mistakes</h2>\n<ul>\n<li>Forgetting closing tags, which can break the layout of everything after them.</li>\n<li>Using headings just to make text big instead of for structure.</li>\n<li>Writing all CSS inline on each element instead of in a stylesheet.</li>\n<li>Testing only on a laptop and not on a phone.</li>\n<li>Copying large code snippets without understanding them.</li>\n</ul>\n\n<h2>A tiny project to tie it together</h2>\n<p>Try building a one-page \"tip calculator\" for restaurant bills. Use HTML for an input box for the bill amount, a set of buttons for 5, 10 and 15 percent, and a line that shows the result. Use CSS to make the buttons large and easy to tap on a phone. Use JavaScript to listen for button clicks, calculate the tip and show the total. In under 50 lines of code you will have used all three languages together, and you will have something you can actually use at dinner and show to friends.</p>\n\n<h2>Tools that make learning easier</h2>\n<p>A few free tools speed up learning a lot. Your browser's developer tools let you inspect any element, edit its CSS live and see errors from JavaScript in the console. Online playgrounds let you try small snippets of HTML, CSS and JavaScript side by side without creating files. A code editor extension that formats your code automatically keeps it tidy and helps you spot missing tags. Most importantly, keep a small folder of your own experiments. Coming back to code you wrote a month ago shows how much you have learned and gives you snippets you can reuse in real projects.</p>\n\n<h2>Reading other people's code</h2>\n<p>When you see a website feature you like, right-click it and choose Inspect. You will see the HTML structure and the CSS rules applied to it. You will not understand everything at first, and large sites often use complex tools, but picking apart simple examples is one of the fastest ways to learn how real pages are built.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Which should I learn first?</h3>\n<p>HTML, then CSS, then JavaScript. Each builds on the one before.</p>\n<h3>How long does it take to learn?</h3>\n<p>You can build a simple page within a week of practice. Becoming comfortable with JavaScript takes longer, typically a few months of regular practice.</p>\n<h3>Do I need to be good at maths?</h3>\n<p>Not for most web development. Logical thinking and patience matter more.</p>\n\n<p>HTML gives a page its structure, CSS makes it look good and JavaScript makes it respond. Start with a single page, add one skill at a time and publish what you build. Every developer began exactly where you are now.</p>\n</div>"},{"s":"choose-website-color-scheme-fonts","t":"How to Choose a Website Colour Scheme and Fonts","c":"Design","m":"Colours and fonts shape how people feel about your website before they read a word. Learn a simple method to pick a palette and font pair that look professional and stay readable.","mt":"How to Choose a Website Colour Scheme and Fonts","md":"Pick website colours and fonts with confidence: build a simple palette, check contrast for readability, pair fonts well and keep your design consistent.","k":"website color scheme, choose website fonts, font pairing, color palette for website, readable website design","w":1214,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>You do not need to be a designer to make a website look professional. Most good-looking sites follow a few simple rules about colour and type. They use a small, consistent palette, readable fonts and plenty of space. This guide gives you a practical method to choose colours and fonts with confidence, even if you have never thought about design before.</p>\n\n<h2>Start with the feeling you want</h2>\n<p>Before opening any colour tool, write down three words that describe how you want visitors to feel. A children's tuition centre might choose \"friendly, bright, safe\". A law firm might choose \"trustworthy, calm, serious\". A bakery might choose \"warm, fresh, homely\". These words guide every choice that follows.</p>\n<p>Colours carry associations, although they vary by culture. Blues often feel calm and trustworthy, greens suggest nature and growth, oranges and yellows feel warm and energetic, and dark neutrals feel elegant. Use these as starting points, not strict rules.</p>\n\n<h2>Build a simple palette</h2>\n<p>A practical website palette has only a few roles:</p>\n<ul>\n<li><strong>Background:</strong> usually white, off-white or a very light tint.</li>\n<li><strong>Text:</strong> a dark grey or near-black, easier on the eyes than pure black.</li>\n<li><strong>Primary colour:</strong> your main brand colour, used for buttons, links and key highlights.</li>\n<li><strong>Accent colour:</strong> a second colour used sparingly to draw attention, such as a sale badge.</li>\n<li><strong>Neutral greys:</strong> for borders, cards and less important text.</li>\n</ul>\n<p>Many designers follow the 60-30-10 idea: about 60 percent neutral background, 30 percent secondary areas like cards and sections, and 10 percent bold primary or accent colour. This keeps a page calm while still guiding the eye.</p>\n\n<h2>Picking the primary colour</h2>\n<p>If your business has a logo, take the main colour from it. If not, choose a colour that matches your three feeling words. Then create lighter and darker versions of it for hover states, backgrounds and borders. Free palette generators can produce these shades from a single colour code.</p>\n<p>Avoid using five equally strong colours. When everything is colourful, nothing stands out, and visitors do not know where to look.</p>\n\n<h2>Contrast: the rule you must not break</h2>\n<p>Beautiful colours are useless if people cannot read the text. Contrast is the difference in brightness between text and its background. Light grey text on a white background might look stylish to you on a bright monitor, but it is hard to read on a phone in sunlight and for anyone with weaker eyesight.</p>\n<ul>\n<li>Body text should have strong contrast with its background.</li>\n<li>White text on your primary colour must be easy to read, for buttons especially.</li>\n<li>Do not rely on colour alone to show meaning, such as red for errors. Add an icon or words too.</li>\n</ul>\n<p>Free online contrast checkers tell you whether a text and background pair meets accessibility guidelines. Check your main combinations once and you are set.</p>\n\n<h2>Choosing fonts</h2>\n<h3>Readability first</h3>\n<p>Most text on your site is body text, so choose a font that is easy to read in paragraphs. Clean sans-serif fonts are common on screens. Serif fonts can feel classic and work well for headings or long reading on larger screens.</p>\n<h3>Use at most two fonts</h3>\n<p>One font for headings and one for body text is plenty. Many excellent sites use a single font family in different weights. More fonts make a site look messy and load slower.</p>\n<h3>Pair with contrast, not conflict</h3>\n<p>A good pair usually contrasts in style but shares a similar mood. A friendly rounded heading font with a neutral body font works well. Two decorative fonts together usually fight for attention.</p>\n<h3>Mind the loading cost</h3>\n<p>Each font weight is a separate download. Choose only the weights you need, such as regular and bold. System fonts, which already exist on the visitor's device, load instantly and look clean.</p>\n\n<h2>Sizes and spacing</h2>\n<ul>\n<li>Body text of at least 16 pixels, often 17 or 18 for comfortable reading.</li>\n<li>Line height around 1.5 to 1.7 times the font size.</li>\n<li>Lines of about 50 to 75 characters wide on large screens.</li>\n<li>Headings clearly larger than body text, with steps between H1, H2 and H3.</li>\n<li>Generous space between sections so the page can breathe.</li>\n</ul>\n<p>Spacing is the quiet secret of professional design. Many amateur sites look crowded simply because everything is packed too tightly.</p>\n\n<h2>Dark mode considerations</h2>\n<p>If you offer a dark mode, do not just invert colours. Use a very dark grey background rather than pure black, slightly softer text colours and adjusted versions of your brand colours so they do not glow too brightly. Check contrast again in dark mode.</p>\n\n<h2>Stay consistent</h2>\n<p>Write your choices down in a small style guide: colour codes with their roles, fonts, sizes and button styles. In CSS, store colours as variables so you change them in one place:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>:root {\n  --color-primary: #b45309;\n  --color-text: #1f2937;\n  --color-bg: #fffbf5;\n}</code></pre>\n<p>Consistency across pages makes a site feel trustworthy and well cared for.</p>\n\n<h2>Common mistakes</h2>\n<ul>\n<li>Too many bright colours competing for attention.</li>\n<li>Low-contrast grey text that is hard to read.</li>\n<li>Decorative fonts used for body text.</li>\n<li>Different button styles on different pages.</li>\n<li>Choosing colours only on a laptop without checking on a phone.</li>\n</ul>\n\n<h2>Testing your choices with real people</h2>\n<p>Design choices feel different once real people use them. Show your draft page to three or four people from your audience, ideally on their own phones. Ask them to find something specific, such as the contact button or a price, and watch where they look first. If they hesitate, the important element may not stand out enough. Ask whether the text is comfortable to read in normal light. Small adjustments based on these quick tests, such as a slightly darker text colour or a bolder button, often matter more than hours spent choosing between similar shades on your own.</p>\n\n<h2>A quick example palette</h2>\n<p>To make this concrete, here is a palette for a warm, friendly bakery site. The background is a soft cream, around <code>#fffbf5</code>. Body text is a deep charcoal, <code>#1f2937</code>, which reads more comfortably than pure black. The primary colour is a toasted orange-brown, <code>#b45309</code>, used for buttons and links. The accent is a soft green, <code>#15803d</code>, kept for small badges like \"Fresh today\". Light grey <code>#e5e7eb</code> handles borders and dividers. Headings use a rounded serif font and body text uses a clean sans-serif. With just these choices applied consistently, the site already feels warm, readable and professional.</p>\n<p>Notice how few colours are involved. The restraint is what makes it work: visitors immediately understand that orange-brown means \"you can click this\", and the green badge stands out precisely because it appears so rarely.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Should my website match my logo exactly?</h3>\n<p>Use the logo's main colour as your primary colour, but you can soften or adjust supporting colours for readability.</p>\n<h3>Are free fonts good enough?</h3>\n<p>Yes. Many high-quality free fonts are used by large companies. Just check the licence allows website use.</p>\n<h3>How do I know if my design looks professional?</h3>\n<p>Compare it with sites you admire in your field and ask a few people from your audience for honest feedback.</p>\n\n<p>Good design is mostly restraint. Choose a small palette that matches your feeling words, make sure text is easy to read, use one or two fonts consistently and give everything room. Your visitors may not notice your choices consciously, but they will feel the difference.</p>\n</div>"},{"s":"mobile-friendly-website-design-check","t":"Mobile-Friendly Design: Why It Matters and How to Check Your Site","c":"Design","m":"Most visitors now arrive on a phone. Learn what makes a website truly mobile friendly, the common problems that frustrate phone users and simple ways to test and fix your own site.","mt":"Mobile-Friendly Website Design: Why and How to Check","md":"Make your website truly mobile friendly: responsive layouts, readable text, easy tap targets, fast loading and simple ways to test on real phones.","k":"mobile friendly website, responsive design, mobile website test, tap targets, viewport meta tag","w":1232,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Open your website on your phone right now and try to do the one thing visitors most often want, such as finding your phone number, reading an article or placing an order. Was it easy? For a large share of websites, it is not. Text is tiny, buttons are cramped, images overflow the screen or a pop-up covers everything. Since most people now browse on phones, a site that frustrates mobile visitors is losing most of its audience.</p>\n\n<h2>What \"mobile friendly\" really means</h2>\n<p>A mobile-friendly site is not just a desktop site that technically opens on a phone. It is a site that is comfortable to use with one thumb on a small screen, often on a slower connection, sometimes outdoors in bright light. In practice that means:</p>\n<ul>\n<li>The layout fits the screen with no sideways scrolling.</li>\n<li>Text is readable without zooming.</li>\n<li>Buttons and links are large enough to tap accurately.</li>\n<li>Pages load quickly on mobile data.</li>\n<li>Important actions are easy to find.</li>\n<li>Nothing blocks the content, such as huge pop-ups.</li>\n</ul>\n\n<h2>Responsive design in plain words</h2>\n<p>Responsive design means one website that rearranges itself to fit any screen. On a laptop, you might see three product cards side by side. On a phone, the same cards stack one above the other. The content is the same; only the layout changes.</p>\n<p>This works through two simple ingredients. First, a line in the page's head that tells phones to use their real screen width:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>&lt;meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"&gt;</code></pre>\n<p>Without it, phones pretend to be wide desktop screens and shrink everything. Second, CSS rules called media queries, which change the layout below a certain width:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>.cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }\n@media (max-width: 700px) {\n  .cards { grid-template-columns: 1fr; }\n}</code></pre>\n<p>Most modern themes and templates are already responsive. If yours is not, switching to one that is will usually do more good than any number of small fixes.</p>\n\n<h2>The most common mobile problems</h2>\n<h3>Text that is too small</h3>\n<p>Body text below 16 pixels becomes tiring to read on phones. Increase the base font size and give lines enough height.</p>\n<h3>Tiny or crowded tap targets</h3>\n<p>Fingers are less precise than a mouse. Buttons and links should be comfortably large, roughly the size of a fingertip, with space between them so people do not tap the wrong one.</p>\n<h3>Content wider than the screen</h3>\n<p>Large images, wide tables or fixed-width elements cause sideways scrolling. Make images flexible with <code>max-width: 100%</code>, and let wide tables scroll inside their own box.</p>\n<h3>Intrusive pop-ups</h3>\n<p>A pop-up that covers the whole screen as soon as the page opens, with a tiny close button, is one of the fastest ways to lose a mobile visitor. If you use pop-ups, delay them, keep them small and make them easy to close.</p>\n<h3>Slow loading</h3>\n<p>Phones often have weaker processors and slower connections. Heavy images, large scripts and many fonts hurt mobile visitors most.</p>\n<h3>Hidden essentials</h3>\n<p>Sometimes the mobile menu hides the very thing people need, like contact details or a search box. Keep the most important actions visible.</p>\n\n<h2>Design for the thumb</h2>\n<p>Most people hold their phone in one hand and tap with their thumb. Actions near the bottom and middle of the screen are easiest to reach. That is why many mobile apps place key buttons at the bottom. For a business website, a sticky \"Call\" or \"WhatsApp\" button at the bottom of the screen can be very effective.</p>\n\n<h2>Forms on mobile</h2>\n<p>Typing on a phone is slower and more error-prone, so keep forms short. Ask only for what you need. Use the right input types, such as <code>type=\"email\"</code> and <code>type=\"tel\"</code>, so phones show the right keyboard. Put labels above fields, not inside them where they disappear as you type, and show clear error messages next to the field that needs fixing.</p>\n\n<h2>How to test your site</h2>\n<h3>On real phones</h3>\n<p>Nothing beats using your site on an actual phone, ideally an inexpensive Android phone as well as a newer one. Try key tasks with one hand. Ask a friend who has never seen the site to find something specific while you watch.</p>\n<h3>In your browser</h3>\n<p>Desktop browsers have a device mode in their developer tools that simulates different screen sizes. It is quick for checking layouts, though it does not show real performance.</p>\n<h3>With automated tools</h3>\n<p>Lighthouse in Chrome's developer tools and PageSpeed Insights test mobile performance and highlight issues like small tap targets or missing viewport settings. Search Console also reports pages with mobile usability problems based on real visits.</p>\n\n<h2>A real example</h2>\n<p>A coaching centre's website looked fine on the owner's laptop. On phones, the timetable was a wide table that forced parents to scroll sideways and zoom, and the phone number was inside an image, so it could not be tapped. Two changes fixed most complaints: the timetable became a simple list on small screens, and the number became a real tap-to-call link at the top of each page. Enquiries by phone increased noticeably within weeks, without any change to the design on desktop.</p>\n\n<h2>Mobile-first thinking</h2>\n<p>Many designers now start with the phone layout and then expand it for larger screens. This forces you to decide what really matters, because there is no room for clutter on a small screen. Even if you are improving an existing site, ask, \"If a visitor could see only the top of this page on a phone, what must be there?\"</p>\n\n<h2>A quick mobile checklist</h2>\n<ul>\n<li>Viewport meta tag present</li>\n<li>No sideways scrolling on any page</li>\n<li>Body text at least 16 pixels</li>\n<li>Buttons easy to tap with space around them</li>\n<li>Phone numbers and email as tappable links</li>\n<li>Images compressed and flexible</li>\n<li>Pop-ups delayed, small and easy to close</li>\n<li>Forms short with correct input types</li>\n<li>Tested on at least two real phones</li>\n</ul>\n\n<h2>Images and media on small screens</h2>\n<p>Images cause more mobile trouble than almost anything else. A large banner that looks impressive on a laptop may push all useful content below the fold on a phone, leaving visitors staring at a picture while they scroll. Consider using a shorter, cropped version of hero images on small screens, or placing the key message above the image. Use the <code>srcset</code> attribute or your platform's responsive image feature so phones download smaller files than desktops. For embedded videos and maps, wrap them in a container that keeps their proportions and fits the screen width, so they never overflow or become unusably tiny.</p>\n<p>Finally, remember that many visitors pay for mobile data. A page that loads three megabytes of images they never see is costing them money. Lighter pages are a courtesy as well as a speed boost.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Do I need a separate mobile website?</h3>\n<p>No. A single responsive site is easier to maintain and is what search engines recommend.</p>\n<h3>Does mobile friendliness affect search rankings?</h3>\n<p>Yes. Search engines mainly look at the mobile version of your pages when deciding how to rank them.</p>\n<h3>My theme is responsive, but something still looks wrong. Why?</h3>\n<p>Often it is custom content: a wide table, a large image with a fixed width or an embedded widget. Check those elements first.</p>\n\n<p>Your website's real home is the phone in your visitor's hand. Test there first, fix what gets in the way and make the important actions easy to reach with a thumb. Mobile visitors will reward you by staying, reading and getting in touch.</p>\n</div>"},{"s":"404-error-page-helpful-guide","t":"What Is a 404 Error, and How to Create a Helpful Error Page","c":"Website Tips","m":"Every website has broken links eventually. Learn why 404 errors happen, how to find and fix them, and how to design a friendly error page that keeps visitors on your site.","mt":"What Is a 404 Error? How to Make a Helpful 404 Page","md":"Understand 404 errors, find broken links on your website, fix them with redirects and create a friendly 404 page that helps visitors find their way.","k":"404 error, page not found, custom 404 page, broken links, fix 404 errors, 301 redirect","w":1223,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Sooner or later, every website shows someone a \"404 Not Found\" page. A visitor clicks an old link, mistypes an address or follows a link to a page you deleted. You cannot prevent every one of these moments, but you can control what happens next. A helpful error page and a habit of fixing broken links turn a dead end into a small detour.</p>\n\n<h2>What a 404 error means</h2>\n<p>When a browser asks a server for a page, the server replies with a status code. A 404 code means \"I could not find anything at this address.\" The server is working fine; the specific page just does not exist there. It is different from errors like 500, which mean the server itself has a problem.</p>\n\n<h2>Why 404 errors happen</h2>\n<ul>\n<li><strong>Deleted pages:</strong> you removed an old product or post.</li>\n<li><strong>Changed addresses:</strong> you renamed a page or changed your permalink structure.</li>\n<li><strong>Typos:</strong> someone typed the address incorrectly, or a link on another site has a mistake.</li>\n<li><strong>Moved websites:</strong> during a redesign or migration, some old paths were not carried over.</li>\n<li><strong>Broken internal links:</strong> a link inside your own content points to the wrong address.</li>\n</ul>\n\n<h2>Are 404 errors bad for SEO?</h2>\n<p>A few 404 errors are normal and do not harm your site. Search engines expect pages to come and go. Problems arise when important pages that other sites link to return 404, because the value of those links is lost, or when your own navigation leads visitors into dead ends. The goal is not zero 404s, but no important broken links.</p>\n\n<h2>Finding broken links</h2>\n<h3>Google Search Console</h3>\n<p>The page indexing report lists addresses that return \"Not found (404)\". Check whether any of them are pages that should exist or old pages worth redirecting.</p>\n<h3>Link checker tools</h3>\n<p>Free online link checkers and desktop crawlers scan your site and list every broken link, including links to other websites that have disappeared.</p>\n<h3>Your server logs and analytics</h3>\n<p>Some analytics tools can track visits to your 404 page, showing which missing addresses people try most often. Those are your highest-priority fixes.</p>\n\n<h2>How to fix them</h2>\n<h3>Correct internal links</h3>\n<p>If a link on your own site points to the wrong address, edit the link. This is the simplest fix.</p>\n<h3>Redirect old addresses</h3>\n<p>If a page moved, set up a <strong>301 redirect</strong> from the old address to the new one. A 301 tells browsers and search engines the move is permanent, so visitors land on the right page and search engines transfer the old page's value. On Apache servers, you can add a line to the <code>.htaccess</code> file:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>Redirect 301 /old-page/ https://www.example.com/new-page/</code></pre>\n<p>WordPress redirect plugins let you do the same from the dashboard.</p>\n<h3>Redirect to the closest relevant page</h3>\n<p>If a product no longer exists, redirect to a similar product or the category page, not blindly to the home page. Sending everyone to the home page confuses visitors and search engines.</p>\n<h3>Let truly dead pages return 404</h3>\n<p>If there is no sensible replacement, it is fine for the page to return 404, or 410 to say it is permanently gone.</p>\n\n<h2>Designing a helpful 404 page</h2>\n<p>The default server error page is usually a plain, unhelpful message. A custom page keeps visitors on your site. A good 404 page:</p>\n<ul>\n<li><strong>Says clearly what happened:</strong> \"Sorry, we couldn't find that page.\"</li>\n<li><strong>Keeps your normal design:</strong> header, menu and footer, so visitors know they are still on your site.</li>\n<li><strong>Offers ways forward:</strong> a search box, links to popular pages, and a link to the home page.</li>\n<li><strong>Stays friendly:</strong> a light touch of humour can work, but helpfulness comes first.</li>\n<li><strong>Invites a report:</strong> a link to contact you if they think something is broken.</li>\n</ul>\n<p>Keep it short. Visitors on a 404 page want to get somewhere else quickly.</p>\n\n<h2>Making sure it returns the right code</h2>\n<p>A common technical mistake is a custom error page that looks right but tells search engines \"200 OK\", as if it were a real page. This is called a soft 404 and can confuse search engines. Your custom page must still return the 404 status code. On Apache, you can set it in <code>.htaccess</code>:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>ErrorDocument 404 /404.html</code></pre>\n<p>WordPress themes handle this automatically with a 404 template. You can check the status code in your browser's developer tools under the Network tab.</p>\n\n<h2>Preventing 404s when you change your site</h2>\n<ul>\n<li>Before renaming or deleting a page, decide where its visitors should go and create a redirect.</li>\n<li>Avoid changing your permalink structure on an established site unless you also redirect old addresses.</li>\n<li>During a redesign, list all your current page addresses first and map each one to its new address.</li>\n<li>Check for broken links after any big change.</li>\n</ul>\n\n<h2>A real example</h2>\n<p>An online craft shop reorganised its categories and changed many product addresses. Within a week, sales dropped and Search Console showed hundreds of 404 errors from old links shared on social media and in blog posts. The owner exported the list of old addresses, matched each to its new product page and added redirects in batches. Most traffic returned within a few weeks. The lesson the owner took away was simple: plan redirects before changing addresses, not after.</p>\n\n<h2>What to include on your 404 page</h2>\n<p>If you are not sure where to start, a simple layout works for almost any site. At the top, a clear heading such as \"This page could not be found\". Below it, one sentence suggesting what might have happened, like a moved page or a typo in the address. Then a search box, so visitors can look for what they wanted. After that, a short list of your most useful pages: popular articles, main product categories or the contact page. Finally, a link back to the home page. Keep the page fast and light, because visitors often reach it from search results on a phone.</p>\n<p>Some sites also track how often each missing address is visited. If one old link keeps sending people to your 404 page, that is a strong hint to add a redirect for it.</p>\n\n<h2>Checking external links too</h2>\n<p>Broken links are not only your own pages. Links from your articles to other websites break when those sites reorganise or close. A reader who clicks a dead external link may assume your content is outdated. Run a link checker every few months and update or remove links that no longer work.</p>\n<p>When you replace a dead external link, look for the same information on an official or well-maintained source. Linking to stable, trustworthy pages reduces how often you have to repeat this job.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Should I redirect all 404s to my home page?</h3>\n<p>No. Redirect only when there is a genuinely relevant replacement. Otherwise, show a helpful 404 page.</p>\n<h3>How many 404 errors is too many?</h3>\n<p>There is no fixed number. Focus on fixing broken links within your own site and redirecting old pages that still receive visits or links.</p>\n<h3>What is the difference between 404 and 410?</h3>\n<p>404 means \"not found\", which may be temporary. 410 means \"gone\", telling search engines the page was removed on purpose.</p>\n\n<p>Broken links are a normal part of a living website. Check for them regularly, redirect pages that moved, and give lost visitors a friendly page with clear ways forward. Handled well, a 404 becomes a minor bump rather than the end of a visit.</p>\n</div>"},{"s":"http-status-codes-website-owners","t":"HTTP Status Codes Every Website Owner Should Know","c":"Web Development","m":"Every time a page loads, the server replies with a three-digit status code. Learn what the common codes mean, which ones signal real problems and what to do when you see them.","mt":"HTTP Status Codes Every Website Owner Should Know","md":"A plain-English guide to HTTP status codes: what 200, 301, 302, 403, 404, 500, 502 and 503 mean, how to check them and how to fix common errors.","k":"http status codes, 301 vs 302, 500 internal server error, 503 service unavailable, 403 forbidden, check status code","w":1215,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Every time your browser asks a server for a page, the server answers with a short three-digit number before sending anything else. These numbers, called HTTP status codes, say whether the request worked, moved somewhere else or failed. Most of the time you never see them. But when something goes wrong with your website, the status code is often the quickest clue to what happened.</p>\n\n<h2>The five families of codes</h2>\n<p>The first digit tells you the general category:</p>\n<ul>\n<li><strong>1xx Informational:</strong> the request was received and is continuing. You rarely need to think about these.</li>\n<li><strong>2xx Success:</strong> everything worked.</li>\n<li><strong>3xx Redirection:</strong> the content is somewhere else, and the browser should go there.</li>\n<li><strong>4xx Client errors:</strong> something is wrong with the request, such as a missing page or lack of permission.</li>\n<li><strong>5xx Server errors:</strong> the server failed to handle a valid request.</li>\n</ul>\n<p>A simple way to remember: 4xx usually means \"your request has a problem\", 5xx usually means \"the server has a problem\".</p>\n\n<h2>Success codes</h2>\n<h3>200 OK</h3>\n<p>The page was found and sent successfully. This is what you want for every normal page.</p>\n<h3>204 No Content</h3>\n<p>The request worked but there is nothing to show. It is used mostly by apps and background requests.</p>\n\n<h2>Redirect codes</h2>\n<h3>301 Moved Permanently</h3>\n<p>The page has moved for good. Browsers and search engines should use the new address from now on. Use 301 when you change a page's URL, move to HTTPS or switch domains. Search engines pass the old page's ranking value to the new one.</p>\n<h3>302 Found (temporary redirect)</h3>\n<p>The page is temporarily somewhere else. Search engines keep the original address. Use it for short-term situations, such as a temporary promotion page. A common mistake is using 302 for permanent moves, which can delay search engines updating their records.</p>\n<h3>304 Not Modified</h3>\n<p>The browser already has a recent copy, so the server does not send the file again. This is good; it means caching is working and saves bandwidth.</p>\n<h3>307 and 308</h3>\n<p>Similar to 302 and 301 respectively, but they guarantee the request method stays the same, which matters for forms and APIs.</p>\n\n<h2>Client error codes</h2>\n<h3>400 Bad Request</h3>\n<p>The server could not understand the request, often because of a malformed address or corrupted cookie. Clearing cookies for the site sometimes fixes it for visitors.</p>\n<h3>401 Unauthorized</h3>\n<p>Login is required. You will see it when accessing password-protected areas without signing in.</p>\n<h3>403 Forbidden</h3>\n<p>The server understood the request but refuses access. Common causes on websites include wrong file permissions, a missing index file in a folder with directory listing disabled, or security rules blocking a visitor. Check permissions (usually 644 for files and 755 for folders) and recent security or firewall changes.</p>\n<h3>404 Not Found</h3>\n<p>Nothing exists at that address. Fix internal links that point there, or redirect the address if the content moved.</p>\n<h3>405 Method Not Allowed</h3>\n<p>The address exists but does not accept that kind of request, for example a form sending data to a page that only accepts normal visits.</p>\n<h3>410 Gone</h3>\n<p>The page was removed on purpose and will not return. Search engines usually drop it from results faster than a 404.</p>\n<h3>429 Too Many Requests</h3>\n<p>The visitor or program sent too many requests in a short time and is being rate limited. Websites use this to slow down bots and password-guessing attacks. If real users see it, the limits may be too strict.</p>\n\n<h2>Server error codes</h2>\n<h3>500 Internal Server Error</h3>\n<p>A general \"something broke\" message. On PHP websites, common causes are a coding error, a faulty plugin after an update, a broken <code>.htaccess</code> rule or exceeding memory limits. Check your error log, undo the most recent change, or disable recently updated plugins.</p>\n<h3>502 Bad Gateway</h3>\n<p>A server in front of your site, such as a proxy or CDN, got an invalid response from the server behind it. It often happens during restarts or when the backend crashes. If it persists, contact your host.</p>\n<h3>503 Service Unavailable</h3>\n<p>The server is temporarily unable to handle requests, often due to maintenance or overload. Planned maintenance pages should use 503 so search engines know to come back later.</p>\n<h3>504 Gateway Timeout</h3>\n<p>The backend took too long to respond. Slow database queries, heavy scripts or very slow external services can cause it. Caching and optimising slow pages usually help.</p>\n\n<h2>How to check a page's status code</h2>\n<ul>\n<li><strong>Browser developer tools:</strong> open the Network tab, reload the page and look at the Status column.</li>\n<li><strong>Online header checkers:</strong> paste an address to see the full chain of redirects and the final code.</li>\n<li><strong>Command line:</strong> <code>curl -I https://www.example.com</code> shows the response headers, including the status code.</li>\n<li><strong>Search Console:</strong> reports pages that return errors to Google's crawler.</li>\n</ul>\n\n<h2>Redirect chains and loops</h2>\n<p>A redirect chain happens when page A redirects to B, which redirects to C. Each step adds delay. Point A directly to C. A redirect loop happens when pages redirect to each other forever, and browsers show an error like \"too many redirects\". Loops often come from conflicting HTTPS or www rules between your server and a proxy. Fix by keeping one clear rule for each redirect.</p>\n\n<h2>A troubleshooting example</h2>\n<p>A blog suddenly showed a 500 error on every page right after the owner installed a new plugin. Because the code was 500 and the timing matched the plugin install, the cause was clear. The owner renamed the plugin's folder using FTP, which disables it, and the site came back immediately. The status code turned a frightening blank page into a five-minute fix.</p>\n\n<h2>Status codes and your hosting dashboard</h2>\n<p>Many hosting dashboards and analytics tools summarise status codes for you. A sudden rise in 404 responses often follows a site change and points to broken links. A rise in 5xx errors means something on the server side is failing, and is worth checking the same day. A burst of 429 or 403 responses may simply be your security rules blocking bots, which is good, but if real visitors complain at the same time, the rules may be too strict. Looking at these numbers once a week takes a minute and often catches problems before customers notice them.</p>\n\n<h2>Maintenance mode done right</h2>\n<p>When you take your site offline for planned work, return a 503 status with a short, friendly message and, if possible, an expected return time. This tells search engines to come back later rather than treating your pages as gone. Avoid leaving maintenance mode on for days, because a long-running 503 eventually affects how search engines see your site.</p>\n<p>When the work is done, check a few pages and confirm they return 200 again. It is easy to forget to switch maintenance mode off, especially for pages served from a cache.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Which codes hurt SEO?</h3>\n<p>Persistent 5xx errors, important pages returning 404, and redirect chains or loops. Occasional, short-lived errors are normal.</p>\n<h3>Should I use 301 or 302 when moving to HTTPS?</h3>\n<p>301, because the move is permanent.</p>\n<h3>Why do I see 403 only on some networks?</h3>\n<p>A security rule or firewall may be blocking certain IP addresses or countries. Check your security settings or ask your host.</p>\n\n<p>Status codes are your website's way of explaining itself. Learn the handful that matter, check them when something looks wrong, and you will diagnose most problems much faster than by guessing.</p>\n</div>"},{"s":"htaccess-redirects-clean-urls-guide","t":"How to Use .htaccess for Redirects and Clean URLs","c":"Tutorials","m":"The .htaccess file lets you control redirects, force HTTPS, set error pages and create clean URLs on Apache servers. Learn the most useful rules and how to edit the file safely.","mt":"How to Use .htaccess for Redirects and Clean URLs","md":"Practical .htaccess rules for Apache: 301 redirects, forcing HTTPS and www, custom error pages, clean URLs, file protection and safe editing tips.","k":".htaccess redirect, htaccess tutorial, force https htaccess, clean urls apache, mod_rewrite, 301 redirect htaccess","w":1216,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>If your website runs on an Apache web server, a small file called <code>.htaccess</code> gives you surprising control over how your site behaves. With a few lines, you can redirect old pages, force HTTPS, set custom error pages, block access to sensitive files and create clean, readable URLs. It is powerful, which also means a single typo can take your site offline. This guide covers the most useful rules and how to edit the file safely.</p>\n\n<h2>What .htaccess is</h2>\n<p>The name starts with a dot, which makes it a hidden file on Linux systems. It sits in your website folder, often <code>public_html</code>, and Apache reads it on every request to that folder and its subfolders. Rules in it override some of the server's default behaviour for your site only.</p>\n<p>To see it in a file manager or FTP program, you may need to enable \"show hidden files\". If it does not exist, you can create it as a plain text file named exactly <code>.htaccess</code>.</p>\n<p>Note that .htaccess works only on servers using Apache or compatible software. Servers running only Nginx ignore it and use a different configuration method, usually managed by the host.</p>\n\n<h2>Safety first</h2>\n<ul>\n<li>Download a copy of the existing file before editing.</li>\n<li>Make one change at a time and test your site after each change.</li>\n<li>If the site shows a 500 error after saving, restore the previous copy immediately.</li>\n<li>Edit with a plain text editor, not a word processor, which can add hidden formatting.</li>\n</ul>\n\n<h2>Redirecting a single page</h2>\n<p>When you rename or move a page, redirect the old address so visitors and search engines find the new one:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>Redirect 301 /old-page.html https://www.example.com/new-page/</code></pre>\n<p>The first path is relative to your site; the second is the full new address. Use 301 for permanent moves.</p>\n\n<h2>Redirecting a whole folder</h2>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>RedirectMatch 301 ^/blog/(.*)$ https://www.example.com/articles/$1</code></pre>\n<p>This sends every page under /blog/ to the same path under /articles/. The <code>(.*)</code> captures the rest of the address and <code>$1</code> reuses it.</p>\n\n<h2>Forcing HTTPS</h2>\n<p>Once your SSL certificate works, send every visitor to the secure version:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>RewriteEngine On\nRewriteCond %{HTTPS} off\nRewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]</code></pre>\n<p>If your site sits behind a proxy or CDN that handles HTTPS, this rule can cause redirect loops, because the server may think every request is plain HTTP. In that case, use the force-HTTPS option in your host's or CDN's dashboard instead.</p>\n\n<h2>Choosing www or non-www</h2>\n<p>Pick one version of your domain and redirect the other to it, so search engines see a single address. To force www:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>RewriteEngine On\nRewriteCond %{HTTP_HOST} ^example\\.com$ [NC]\nRewriteRule ^ https://www.example.com%{REQUEST_URI} [L,R=301]</code></pre>\n<p>Replace example.com with your domain. The backslash before the dot means a literal dot.</p>\n\n<h2>Custom error pages</h2>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>ErrorDocument 404 /404.html\nErrorDocument 403 /403.html</code></pre>\n<p>Create helpful pages at those paths with your normal design and links back to useful parts of the site.</p>\n\n<h2>Clean URLs</h2>\n<p>Clean URLs remove file extensions and query strings, turning <code>/product.php?id=12</code> into something like <code>/product/12</code>. A simple pattern to drop the .php extension:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>RewriteEngine On\nRewriteCond %{REQUEST_FILENAME} !-d\nRewriteCond %{REQUEST_FILENAME}.php -f\nRewriteRule ^([^/]+)/?$ $1.php [L]</code></pre>\n<p>Now <code>/about</code> loads <code>about.php</code>. The conditions make sure the rule only applies when a matching .php file exists and the address is not a real folder.</p>\n<p>Content management systems like WordPress add their own rewrite rules to send every request to <code>index.php</code>, which then decides what to show. If you use WordPress, leave its block of rules between the <code># BEGIN WordPress</code> and <code># END WordPress</code> comments untouched, and add your own rules above it.</p>\n\n<h2>Protecting sensitive files</h2>\n<p>Block direct access to files that should never be downloaded:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>&lt;FilesMatch \"\\.(env|ini|log|sql|bak)$\"&gt;\n  Require all denied\n&lt;/FilesMatch&gt;</code></pre>\n<p>Disable directory listing so visitors cannot browse folders without an index file:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>Options -Indexes</code></pre>\n<p>Better still, keep configuration files and backups outside your public folder altogether.</p>\n\n<h2>Browser caching</h2>\n<p>You can tell browsers to keep static files like images and stylesheets for longer, which speeds up repeat visits:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>&lt;IfModule mod_expires.c&gt;\n  ExpiresActive On\n  ExpiresByType image/webp \"access plus 1 month\"\n  ExpiresByType text/css \"access plus 1 week\"\n&lt;/IfModule&gt;</code></pre>\n<p>The <code>IfModule</code> wrapper prevents errors if the module is not available.</p>\n\n<h2>Common errors</h2>\n<h3>500 Internal Server Error after saving</h3>\n<p>Usually a typo or a directive your server does not allow. Restore the backup, then add rules one at a time to find the problem line.</p>\n<h3>Too many redirects</h3>\n<p>Two rules are sending visitors back and forth, often HTTPS or www rules conflicting with settings at a proxy or CDN. Remove one of them.</p>\n<h3>Rules seem to do nothing</h3>\n<p>Your server may not use Apache, or overrides may be disabled. Ask your host how to configure redirects on their platform.</p>\n\n<h2>A tidy .htaccess example</h2>\n<p>A small site might combine several of these rules in a sensible order: first the HTTPS and www redirects, then any individual page redirects, then error pages, then file protection, and finally caching. Keeping related rules together with a short comment above each group, such as <code># Old blog addresses</code>, makes the file easy to understand months later.</p>\n\n<h2>Testing your rules properly</h2>\n<p>After changing redirects, test them in a private browser window, because browsers remember permanent 301 redirects and may keep sending you to an old destination even after you change the rule. Online redirect checkers are useful too: they show every step in a redirect chain and the final status code. Test several kinds of addresses: the home page, an inner page, an address with a query string, and both http and https versions. If you added rules for a folder, test a page at the top of the folder and one deeper inside it.</p>\n\n<h2>Keeping a redirect log</h2>\n<p>Over the years, a site can accumulate dozens of redirects. Keep a simple list in a spreadsheet with the old address, the new address, the date and the reason. When you redesign or move hosts later, this list makes sure nothing is lost, and it helps you remove redirects that are no longer needed. It also saves you from creating chains by accident, where a new redirect points to an address that itself already redirects somewhere else.</p>\n\n<h2>When to ask your host instead</h2>\n<p>Some tasks are better done at the server level by your host or through your dashboard: forcing HTTPS when a CDN is involved, setting PHP versions, or changing settings that are not allowed in .htaccess on shared hosting. If a rule keeps causing errors even though it looks correct, your server may simply not permit it. A short message to support with the rule you want and the result you see often saves hours of trial and error.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Does .htaccess slow down my site?</h3>\n<p>Very slightly, because Apache reads it on each request. For normal sites the effect is negligible.</p>\n<h3>Can I have more than one .htaccess file?</h3>\n<p>Yes. A file in a subfolder applies to that folder and below, adding to or overriding the parent rules.</p>\n<h3>Do I need .htaccess on a static host?</h3>\n<p>Only if the host uses Apache. Many modern platforms offer redirects through a dashboard or a separate configuration file instead.</p>\n\n<p>.htaccess is a small file with a big impact. Back it up, change one thing at a time and test after each edit. Used carefully, it keeps old links working, forces secure connections and makes your URLs cleaner for visitors and search engines.</p>\n</div>"},{"s":"website-hacked-malware-warning-signs","t":"Website Malware: Warning Signs and What to Do If You Are Hacked","c":"Security","m":"Hacked websites rarely announce themselves. Learn the subtle signs of malware, a calm step-by-step plan to clean your site and the habits that stop it from happening again.","mt":"Website Hacked? Malware Warning Signs and Recovery","md":"Recognise the warning signs of website malware, follow a calm step-by-step recovery plan, clean and secure your site and prevent future infections.","k":"website hacked, website malware, signs of hacked website, clean hacked website, wordpress malware removal","w":1214,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Finding out that your website has been hacked is stressful. You might see a warning from Google, a strange redirect, or an email from your host saying a harmful file was found. The good news is that most infections on small websites follow familiar patterns and can be cleaned. The key is to act calmly and in the right order. This guide explains the warning signs, the recovery steps and how to prevent a repeat.</p>\n\n<h2>Why small sites get hacked</h2>\n<p>Most attacks are automated. Programs scan the internet for known weaknesses: outdated plugins, weak passwords, forgotten installations and insecure file permissions. When they find one, they plant code that sends spam, shows hidden links to other sites, redirects visitors to scams or hosts phishing pages. Your site is a tool for them, not a personal target.</p>\n\n<h2>Warning signs to watch for</h2>\n<h3>Visible changes</h3>\n<ul>\n<li>Pages redirect to unfamiliar websites, sometimes only on mobile or only when arriving from Google.</li>\n<li>Strange pop-ups, ads or links you did not add.</li>\n<li>New pages or posts you did not create, often about medicines, gambling or counterfeit goods.</li>\n<li>Your home page replaced with a message from the attacker.</li>\n</ul>\n<h3>Hidden signs</h3>\n<ul>\n<li>Unknown admin users in your website's user list.</li>\n<li>Files with odd names, such as random letters, or PHP files inside upload folders.</li>\n<li>Recently modified core files you did not touch.</li>\n<li>Your hosting account sending lots of email you did not send.</li>\n<li>A sudden spike in traffic or resource usage.</li>\n</ul>\n<h3>External warnings</h3>\n<ul>\n<li>Browsers show \"Deceptive site ahead\" or similar warnings.</li>\n<li>Google Search Console reports security issues.</li>\n<li>Search results show spammy titles or descriptions under your domain.</li>\n<li>Your host notifies you that malware was detected and quarantined.</li>\n</ul>\n\n<h2>Step 1: Stay calm and limit the damage</h2>\n<p>Do not start deleting files at random. If visitors are being redirected to harmful sites, put the site into maintenance mode or temporarily restrict access while you work. Note the date and time you first noticed the problem; it helps choose a clean backup.</p>\n\n<h2>Step 2: Change every password</h2>\n<p>Assume any password connected to the site may be known to the attacker. Change them in this order:</p>\n<ol>\n<li>Your email account (because password resets go there)</li>\n<li>Your hosting account</li>\n<li>FTP and database passwords</li>\n<li>Every admin account on the website</li>\n<li>Your domain registrar</li>\n</ol>\n<p>Turn on two-step login wherever it is available. Remove any admin users you do not recognise.</p>\n\n<h2>Step 3: Find out how bad it is</h2>\n<p>Check your host's security or malware tools; many scan files automatically and list detections with file paths. Look at recently modified files in your file manager, sorted by date. In WordPress, compare core files with fresh copies, and check the uploads folder for PHP files, which should not normally be there.</p>\n\n<h2>Step 4: Restore or clean</h2>\n<h3>Option A: restore a clean backup</h3>\n<p>If you have a backup from before the infection, this is usually the fastest route. Restore both files and database from the same date. Then immediately continue with step 5, because restoring does not fix the weakness that let the attacker in.</p>\n<h3>Option B: clean manually</h3>\n<p>If you have no clean backup:</p>\n<ul>\n<li>Replace WordPress core folders (<code>wp-admin</code> and <code>wp-includes</code>) with fresh copies of the same version.</li>\n<li>Reinstall every plugin and theme from official sources, deleting the old folders first.</li>\n<li>Check <code>wp-config.php</code>, <code>.htaccess</code> and <code>index.php</code> for unfamiliar code.</li>\n<li>Delete suspicious files flagged by your host's scanner, especially PHP files in upload folders.</li>\n<li>Search the database for injected scripts or spam links in posts and options.</li>\n</ul>\n<p>If this feels beyond your comfort, ask your host for help or hire a reputable security professional. Cleaning halfway often leaves a hidden backdoor that lets attackers return.</p>\n\n<h2>Step 5: Close the door they used</h2>\n<ul>\n<li>Update WordPress, every plugin and every theme.</li>\n<li>Delete unused plugins, themes and old installations.</li>\n<li>Remove any \"nulled\" or pirated software, which commonly carries malware.</li>\n<li>Fix file permissions: 755 for folders and 644 for files.</li>\n<li>Generate new security keys in <code>wp-config.php</code> to log everyone out.</li>\n</ul>\n\n<h2>Step 6: Recover your reputation</h2>\n<p>Once the site is clean, open Google Search Console, review the security issues report and request a review. Warnings are usually removed within days if the site is clean. If your site sent spam, check whether your domain or server appears on email blocklists and follow their removal processes. Let customers know if any of their data may have been affected, as appropriate for your situation and local laws.</p>\n\n<h2>Prevention habits</h2>\n<ul>\n<li>Keep everything updated, and remove what you do not use.</li>\n<li>Use unique, strong passwords and two-step login.</li>\n<li>Take regular backups and keep some off the server.</li>\n<li>Use a host that scans for malware and alerts you quickly.</li>\n<li>Give helpers separate accounts and remove them afterwards.</li>\n<li>Review your user list and login history from time to time.</li>\n</ul>\n\n<h2>A real example</h2>\n<p>A school's website began redirecting mobile visitors to a betting site, while the principal saw nothing wrong on a laptop. The host's scanner had already quarantined two suspicious files in the uploads folder, and an email notice had gone unread. Investigation showed an outdated form plugin was the entry point. The school restored a backup from the previous week, updated everything, removed the old plugin and changed all passwords. The site was clean the same day, and Google removed its warning after a review. The lesson: read security emails promptly, and keep weekly backups.</p>\n\n<h2>How hosts help detect infections early</h2>\n<p>Many hosting providers now run malware scanners that check new and changed files automatically. When something harmful is found, the file is often moved to quarantine so it cannot run, and you receive an email describing the file and the type of threat. These alerts are valuable early warnings. Treat them as urgent: read the email, check whether the file was something you uploaded on purpose, and look for the weakness that allowed it. A quarantined shell script in your uploads folder, for example, almost always means a plugin or form allowed uploads it should not have.</p>\n<p>If an alert turns out to be a false alarm, such as a security tool you uploaded deliberately, most dashboards let the administrator restore the file. It is still worth asking why the file looked suspicious and whether you really need it on a public server.</p>\n<p>Make sure the email address on your hosting account is one you check every day. Security alerts that land in an old or unused inbox are the reason many infections run for weeks before anyone notices.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Can I just delete the infected files?</h3>\n<p>Sometimes, but attackers often leave several backdoors. Without fixing the entry point and checking thoroughly, the infection may return.</p>\n<h3>Why does the problem appear only on mobile or from Google?</h3>\n<p>Some malware hides from site owners by targeting specific visitors. Always test on a phone and by clicking your site from search results.</p>\n<h3>Will my host fix it for me?</h3>\n<p>Many hosts help with detection and quarantine. Full cleaning and securing your application is usually your responsibility, though some offer paid help.</p>\n\n<p>A hack is unpleasant but survivable. Change passwords, restore or clean carefully, close the hole that let attackers in and build the habits that keep them out. A site with updates, strong logins and fresh backups is a much harder target than the next one on the list.</p>\n</div>"},{"s":"keep-wordpress-plugins-themes-safe","t":"How to Keep WordPress Plugins and Themes Safe","c":"WordPress","m":"Plugins and themes make WordPress powerful, but they are also the most common way WordPress sites get hacked. Learn how to choose, update and manage them safely.","mt":"How to Keep WordPress Plugins and Themes Safe","md":"Choose WordPress plugins and themes wisely, update them safely, remove what you do not use and avoid nulled software, with a simple monthly routine.","k":"wordpress plugin security, safe wordpress plugins, update wordpress plugins, nulled themes risk, wordpress maintenance","w":1215,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>WordPress itself is regularly reviewed and updated by a large team. Most WordPress security problems come not from the core software but from plugins and themes: the add-ons that give your site extra features and its design. There are tens of thousands of them, written by developers of very different experience. Choosing and maintaining them carefully is the single biggest thing you can do to keep a WordPress site safe.</p>\n\n<h2>Why plugins are the weak point</h2>\n<p>Every plugin adds code that runs on your server. If that code has a security hole, attackers can sometimes use it to upload files, create admin users or read your database. When a hole is discovered in a popular plugin, details often become public, and automated attacks begin scanning for sites still running the vulnerable version, sometimes within hours. Sites that update quickly are safe; sites that leave updates for months are not.</p>\n\n<h2>Choosing a plugin: questions to ask</h2>\n<ul>\n<li><strong>Do I really need it?</strong> Many features can be done with the block editor, your theme or a few lines of CSS. Fewer plugins mean fewer risks.</li>\n<li><strong>When was it last updated?</strong> A plugin not updated for a year or more may be abandoned.</li>\n<li><strong>How many active installations does it have?</strong> Popular plugins are not automatically safe, but they tend to be maintained and reviewed more.</li>\n<li><strong>Is it tested with your WordPress version?</strong> The plugin page usually says.</li>\n<li><strong>What do reviews and the support forum say?</strong> Look for how the developer responds to problems.</li>\n<li><strong>Who makes it?</strong> A known company or developer with a track record is a good sign.</li>\n</ul>\n<p>The same questions apply to themes. A lightweight, well-maintained theme is safer and faster than a theme with dozens of built-in features you will never use.</p>\n\n<h2>Never use nulled or pirated plugins</h2>\n<p>\"Nulled\" plugins and themes are paid products shared for free on unofficial sites. They are one of the most common sources of infections. People who distribute them often hide malicious code inside, such as backdoors that let them into your site later, or scripts that inject spam links. You also receive no updates, so known security holes stay open. The money saved is never worth the risk. Use free alternatives from the official directory, or buy the genuine product.</p>\n\n<h2>Keeping everything updated</h2>\n<h3>Turn on automatic updates thoughtfully</h3>\n<p>WordPress can update plugins and themes automatically. For small sites with well-known plugins, enabling automatic updates is usually safer than relying on remembering. For complex sites, such as shops with many customisations, you may prefer to update manually after taking a backup, so you can check that everything still works.</p>\n<h3>Update in a safe order</h3>\n<ol>\n<li>Take a full backup of files and database.</li>\n<li>Update plugins, then themes, then WordPress core, or follow any order the plugin documentation recommends.</li>\n<li>Check your home page, a few important pages, forms and checkout if you have one.</li>\n<li>If something breaks, restore the backup or roll back the specific plugin.</li>\n</ol>\n<h3>Watch for abandoned plugins</h3>\n<p>If a plugin you rely on stops receiving updates, start looking for a maintained replacement before a security problem forces you to switch in a hurry.</p>\n\n<h2>Remove what you do not use</h2>\n<p>Deactivated plugins and unused themes still sit on your server. Some attacks target files directly, whether or not the plugin is active. Delete plugins you no longer need, and keep only your active theme plus one default theme as a fallback. Removing clutter also makes updates faster and troubleshooting simpler.</p>\n\n<h2>Limit who can install plugins</h2>\n<p>Only administrators can install plugins, so keep the number of administrator accounts small. Give writers the Author or Editor role instead. When a freelancer finishes their work, remove their account. Consider adding this line to <code>wp-config.php</code> to prevent editing plugin and theme files from inside the dashboard:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>define('DISALLOW_FILE_EDIT', true);</code></pre>\n<p>If an attacker ever gets into an admin account, this makes it harder for them to inject code through the editor.</p>\n\n<h2>Signs a plugin may be causing problems</h2>\n<ul>\n<li>The site slows down noticeably after installing it.</li>\n<li>Errors appear only on pages where the plugin is used.</li>\n<li>Your host warns about high resource usage after an update.</li>\n<li>Security scanners flag files inside the plugin's folder.</li>\n</ul>\n<p>To test, deactivate the suspect plugin and see whether the problem disappears. If you cannot reach the dashboard, renaming the plugin's folder via FTP or your file manager deactivates it.</p>\n\n<h2>Keeping a plugin inventory</h2>\n<p>Write down every plugin on your site: its name, why you installed it and any settings you changed. Review the list every few months. You will often find plugins that are no longer needed, duplicates that do the same job or features your theme now provides. This simple list also helps anyone who works on your site in the future understand what is there and why.</p>\n\n<h2>A monthly maintenance routine</h2>\n<ul>\n<li>Take a backup.</li>\n<li>Apply pending updates and test key pages.</li>\n<li>Check for plugins with no recent updates and plan replacements.</li>\n<li>Delete unused plugins and themes.</li>\n<li>Review administrator accounts.</li>\n<li>Read any security notices from your host.</li>\n</ul>\n<p>It takes about fifteen minutes and prevents the most common causes of hacked WordPress sites.</p>\n\n<h2>A real example</h2>\n<p>A food blogger installed a free \"related posts\" plugin years ago and forgot about it after switching themes. The plugin was no longer maintained, and a security hole in it was used to add hidden spam links to the site's footer. Readers did not see them, but Google did, and search traffic dropped. After removing the plugin, cleaning the injected code and updating everything, rankings recovered over the following weeks. A single forgotten plugin caused the whole problem.</p>\n\n<h2>Using a staging copy for bigger changes</h2>\n<p>For important sites, such as an online shop or a membership site, it pays to test updates and new plugins on a copy of the website first. This copy is called a staging site. Some hosts can create one with a click; otherwise you can install a copy in a subfolder or subdomain with a separate database. Apply the update there, click through the important pages and only then repeat the change on the live site. It takes a little longer, but it means customers never see a broken checkout because of an untested update. Remember to block search engines from indexing the staging copy, so it does not compete with your real site in search results.</p>\n<p>Even without a staging site, you can reduce risk by updating one plugin at a time and checking the site after each one. If something breaks, you know immediately which update caused it.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>How many plugins is too many?</h3>\n<p>There is no magic number. Ten well-maintained plugins are safer than three abandoned ones. Focus on quality and necessity.</p>\n<h3>Are premium plugins safer than free ones?</h3>\n<p>Not automatically. What matters is active maintenance and a responsible developer. Genuine premium plugins usually include updates, which is a plus.</p>\n<h3>Should I update immediately when an update appears?</h3>\n<p>For security updates, yes, after a quick backup. For major feature updates on complex sites, waiting a few days to see whether others report problems can be reasonable.</p>\n\n<p>Plugins and themes are what make WordPress flexible, and also what make it vulnerable. Choose carefully, update promptly, delete what you do not use and never install pirated software. Those habits keep most WordPress sites safe for years.</p>\n</div>"},{"s":"image-optimization-smaller-files-quality","t":"Image Optimisation: Smaller Files Without Losing Quality","c":"Performance","m":"Images are usually the heaviest part of a web page. Learn how to choose the right format, resize and compress images properly, and serve them so pages stay fast and sharp.","mt":"Image Optimisation: Smaller Files, Same Quality","md":"Optimise website images: choose JPEG, PNG, WebP or AVIF, resize to the right dimensions, compress without visible loss and use lazy loading and alt text.","k":"image optimization website, compress images, webp vs jpeg, resize images for web, lazy loading images","w":1202,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>On most websites, images make up the majority of the data visitors download. A single unoptimised photo can weigh more than all the text, code and styling on the page combined. The good news is that images are also the easiest place to make big speed gains, often without any visible change in quality. This guide explains the formats, sizes and habits that keep images light and sharp.</p>\n\n<h2>Why image size matters</h2>\n<p>Heavy images slow down pages, especially on mobile data. Slow pages lose visitors and can affect search rankings. Large images also fill up your hosting storage and use more bandwidth. A typical phone photo is three to five megabytes. Optimised for a website, the same photo can be 100 to 200 kilobytes, about twenty times smaller, and still look great on screen.</p>\n\n<h2>Choose the right format</h2>\n<div style=\"overflow-x:auto;contain:inline-size;-webkit-overflow-scrolling:touch\"><table style=\"overflow-wrap:normal;word-break:normal\">\n<thead><tr><th>Format</th><th>Best for</th><th>Notes</th></tr></thead>\n<tbody>\n<tr><td>JPEG</td><td>Photographs</td><td>Good compression; no transparency</td></tr>\n<tr><td>PNG</td><td>Logos, screenshots, images needing transparency</td><td>Larger files for photos</td></tr>\n<tr><td>WebP</td><td>Most images on the web</td><td>Usually smaller than JPEG and PNG; supports transparency</td></tr>\n<tr><td>AVIF</td><td>Photos where maximum compression matters</td><td>Very small files; slower to create</td></tr>\n<tr><td>SVG</td><td>Icons, logos and simple illustrations</td><td>Vector, sharp at any size; tiny files</td></tr>\n</tbody>\n</table></div>\n<p>A practical approach: use SVG for logos and icons, WebP for most photos and graphics, and keep JPEG or PNG as a fallback if you need wide compatibility with very old browsers.</p>\n\n<h2>Resize before you upload</h2>\n<p>The most common mistake is uploading a huge image and letting the browser shrink it. If your content area is 800 pixels wide, an image 4,000 pixels wide wastes most of its data. Resize images to the largest size they will actually appear. For high-resolution screens, you can use roughly twice the displayed width for important images, but rarely more.</p>\n<p>Common sizes that work well:</p>\n<ul>\n<li>Full-width banners: about 1,600 to 1,920 pixels wide</li>\n<li>Images inside articles: about 800 to 1,200 pixels wide</li>\n<li>Thumbnails and cards: about 400 to 600 pixels wide</li>\n</ul>\n\n<h2>Compress wisely</h2>\n<p>Compression reduces file size by removing data the eye barely notices. There are two kinds:</p>\n<ul>\n<li><strong>Lossy:</strong> removes some detail for much smaller files. A quality setting around 70 to 80 percent usually looks identical to the original on screen.</li>\n<li><strong>Lossless:</strong> keeps every detail but saves less space. Useful for screenshots with text or graphics with sharp edges.</li>\n</ul>\n<p>Free tools such as Squoosh, TinyPNG and the export options in most image editors let you compare quality and size side by side before saving. Zoom in on faces and text to check that nothing looks blurry.</p>\n\n<h2>Serve the right size to each device</h2>\n<p>Phones do not need the same large image as desktop screens. The <code>srcset</code> attribute lets the browser choose the most suitable size:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>&lt;img src=\"cake-800.webp\"\n     srcset=\"cake-400.webp 400w, cake-800.webp 800w, cake-1600.webp 1600w\"\n     sizes=\"(max-width: 600px) 100vw, 800px\"\n     alt=\"Chocolate cake with strawberries on top\"\n     width=\"800\" height=\"600\"&gt;</code></pre>\n<p>WordPress creates several sizes automatically and adds srcset for you when you insert images normally.</p>\n\n<h2>Lazy loading</h2>\n<p>Images further down the page do not need to load until the visitor scrolls near them. Adding <code>loading=\"lazy\"</code> tells the browser to wait. This speeds up the first view of the page and saves data for visitors who never scroll to the bottom. Keep the main image at the top of the page loading normally, because it should appear right away.</p>\n\n<h2>Prevent layout jumps</h2>\n<p>When images load without reserved space, text jumps around as each one appears, which is frustrating and can cause mis-taps. Always set width and height attributes, as in the example above, or use CSS that reserves the right proportions. The browser then keeps space ready before the image arrives.</p>\n\n<h2>Alt text: for people and search engines</h2>\n<p>Alt text describes an image for people using screen readers and appears if the image fails to load. Search engines also use it to understand images.</p>\n<ul>\n<li>Describe what matters in the image: \"Two-tier wedding cake with white roses\".</li>\n<li>Keep it short, usually under about 125 characters.</li>\n<li>Do not start with \"image of\"; screen readers already announce it as an image.</li>\n<li>Use empty alt text (<code>alt=\"\"</code>) for purely decorative images.</li>\n</ul>\n\n<h2>File names</h2>\n<p>Rename files before uploading: <code>chocolate-strawberry-cake.webp</code> is more helpful than <code>IMG_20261203_114522.jpg</code>. Use lowercase words separated by hyphens.</p>\n\n<h2>A simple workflow</h2>\n<ol>\n<li>Choose or take the best photo, with good light and a clear subject.</li>\n<li>Crop it to focus on what matters.</li>\n<li>Resize to the display width you need.</li>\n<li>Export as WebP at around 75 to 80 percent quality.</li>\n<li>Rename the file descriptively.</li>\n<li>Upload, add alt text and check it on a phone.</li>\n</ol>\n<p>For sites with many images, plugins and build tools can automate resizing, conversion and compression.</p>\n\n<h2>A real example</h2>\n<p>A furniture shop's category page showed 24 products, each with a photo straight from the photographer at around 2.5 megabytes. The page weighed about 60 megabytes and took ages to load on phones. After resizing each photo to 600 pixels wide for the grid and converting to WebP, the images averaged 45 kilobytes. The page dropped to just over one megabyte. Visitors browsed more products per visit, and the shop's hosting storage use fell by more than half.</p>\n\n<h2>Choosing good images in the first place</h2>\n<p>Optimisation makes images lighter, but it cannot make a weak image strong. A few habits help. Use your own photos wherever possible, because original images make a site feel genuine and avoid copyright problems. Shoot in daylight and keep the background simple so the subject stands out. Crop tightly so small screens show what matters. For screenshots, capture only the part of the screen you are explaining and add a simple arrow or box if needed. If you must use stock images, choose ones that look natural rather than staged, and check the licence allows website use.</p>\n\n<h2>Keeping originals safe</h2>\n<p>Always keep the full-size originals on your computer or in cloud storage before you resize and compress copies for the web. If you redesign your site later and need larger images, or want to use a photo in print, you can create a new version from the original instead of enlarging a small compressed file, which always looks blurry.</p>\n<p>Organise originals in folders by page or topic and give them the same descriptive names you use on the website. Months later, finding the right photo takes seconds instead of a long search through a camera roll. A little order now also makes it easy to reuse your best images in newsletters, social posts and printed flyers, without hunting for the right version each time.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Will compression make my photos look bad?</h3>\n<p>Not at sensible settings. Most people cannot tell the difference between the original and a well-compressed web version.</p>\n<h3>Should I use WebP everywhere?</h3>\n<p>For most sites, yes. All modern browsers support it. Keep originals saved on your computer in case you need other formats later.</p>\n<h3>Do I need a plugin?</h3>\n<p>Not if you optimise before uploading. Plugins are helpful for sites with many images or several people uploading.</p>\n\n<p>Optimising images is the easiest speed win on almost any website. Pick the right format, resize to the real display size, compress at a sensible quality, lazy-load what is below the fold and describe each image properly. Your pages will load faster and look just as good.</p>\n</div>"},{"s":"write-about-page-that-builds-trust","t":"Writing an About Page That Builds Trust","c":"Website Tips","m":"The About page is often one of the most visited pages on a website. Learn what visitors want to know, how to tell your story honestly and how to structure an About page that builds real trust.","mt":"How to Write an About Page That Builds Trust","md":"Write an About page visitors trust: explain who you are and why you do it, show real proof and people, keep it focused on readers and invite the next step.","k":"about page, how to write about page, about us page examples, build trust website, small business about page","w":1203,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>When people are deciding whether to buy from you, hire you or trust your advice, many of them click \"About\". They want to know who is behind the website and whether you are real, experienced and honest. Yet the About page is often written in a hurry, with vague phrases like \"We are passionate about excellence\". A thoughtful About page can turn a curious visitor into a customer or a regular reader.</p>\n\n<h2>What visitors are really asking</h2>\n<p>Behind every visit to an About page are a few simple questions:</p>\n<ul>\n<li>Who are you?</li>\n<li>Can I trust you?</li>\n<li>Why should I choose you over others?</li>\n<li>Are you like me, or do you understand people like me?</li>\n<li>What should I do next?</li>\n</ul>\n<p>Your page should answer these clearly. Everything else is optional.</p>\n\n<h2>Start with the reader, not your history</h2>\n<p>A common mistake is beginning with \"Our company was founded in 2009...\" Visitors care about themselves first. Open with a sentence about who you help and how: \"We help small shop owners in Pune get their first website online without stress.\" Then explain your story as the reason you are good at that.</p>\n\n<h2>Tell your story honestly</h2>\n<p>People connect with real stories. Explain briefly why you started, what problem you saw, and what you care about. A tuition teacher might write about struggling with maths as a child and deciding to make it easier for others. A bakery might mention a grandmother's recipes. Keep it short and specific. A few genuine details are more convincing than paragraphs of polished claims.</p>\n<p>It is fine to mention challenges and lessons. Honesty about how you learned builds more trust than pretending everything was perfect.</p>\n\n<h2>Show real people</h2>\n<p>Add a clear, friendly photo of yourself or your team. Faces make a website feel human and accountable. For teams, a short line about each person, their role and something personal, helps visitors feel they know who they will deal with. Avoid stock photos of models in suits; visitors recognise them and they reduce trust.</p>\n\n<h2>Back up your claims</h2>\n<p>Instead of saying \"We are experienced\", show it:</p>\n<ul>\n<li>Years in business or number of customers served, if accurate.</li>\n<li>Qualifications, certifications or training relevant to your work.</li>\n<li>A few short testimonials with real names and, where allowed, photos.</li>\n<li>Examples of work, case studies or results.</li>\n<li>Mentions in local news or recognised organisations.</li>\n</ul>\n<p>Only include what is true and verifiable. Exaggerated claims damage trust as soon as someone notices.</p>\n\n<h2>Explain your values in practice</h2>\n<p>Words like \"quality\", \"integrity\" and \"customer first\" appear on almost every About page and mean little on their own. Describe what you actually do: \"We reply to every message within one working day\", \"We show prices before you order\", \"We never share your details with other companies\". Concrete promises are easier to believe and remember.</p>\n\n<h2>Make it easy to take the next step</h2>\n<p>An About page should not be a dead end. Finish with a clear invitation: browse products, book a call, read popular articles or get in touch. Include contact details or a link to your contact page right there.</p>\n\n<h2>A simple structure you can follow</h2>\n<ol>\n<li><strong>Opening line:</strong> who you help and how.</li>\n<li><strong>Your story:</strong> why you started and what drives you, in a few short paragraphs.</li>\n<li><strong>Who we are:</strong> photos and short descriptions of the people involved.</li>\n<li><strong>Proof:</strong> experience, qualifications, testimonials and results.</li>\n<li><strong>How we work:</strong> your practical promises.</li>\n<li><strong>Next step:</strong> a clear call to action and contact details.</li>\n</ol>\n\n<h2>About pages for blogs</h2>\n<p>For a blog, the About page tells readers what they will find and why your perspective is worth reading. Mention what topics you cover, your background or experience with them, how often you publish and how readers can follow along. If you are writing about health, money or other sensitive topics, be clear about your qualifications or the sources you rely on. Readers and search engines increasingly value content from people with real experience.</p>\n\n<h2>Writing style tips</h2>\n<ul>\n<li>Write in the first person (\"I\" or \"we\") for warmth, unless your brand is very formal.</li>\n<li>Use short paragraphs and plain words.</li>\n<li>Read it aloud; it should sound like you talking.</li>\n<li>Cut every sentence that would fit equally well on a competitor's site.</li>\n</ul>\n\n<h2>Common mistakes</h2>\n<ul>\n<li>Only talking about yourself without connecting to the reader.</li>\n<li>Generic buzzwords with no examples.</li>\n<li>No photo, or obvious stock photos.</li>\n<li>Outdated information, such as old team members or old addresses.</li>\n<li>No contact details or next step.</li>\n</ul>\n\n<h2>A short example</h2>\n<p><em>\"Sweet Crumb is a small neighbourhood bakery in Sector 18, Noida. We bake fresh bread, cakes and cookies every morning from 6 am, using recipes we have tested for over ten years. It started in our family kitchen, when friends kept asking us to bake for their birthdays. Today a team of five bakes for hundreds of families each week, but we still taste every batch before it reaches the shelf. If you need a cake for a special day, message us on WhatsApp or visit us before 9 pm.\"</em></p>\n<p>In under a hundred words, this tells visitors who the bakery is, where it is, why it is trustworthy and what to do next.</p>\n\n<h2>Using the About page across your website</h2>\n<p>The work you put into your About page can strengthen the whole site. Reuse a short version of your story in the footer, a sentence of introduction in your author box on blog posts, and a summary in your social media profiles. Consistency across these places helps people recognise you and reinforces trust every time they see it. Link to the About page from places where trust matters most, such as checkout pages, contact forms and articles that give advice.</p>\n\n<h2>Checking whether it works</h2>\n<p>Ask a few people who do not know your business to read the page and tell you, in one sentence, who you are and why they would choose you. If their answer matches what you hoped, the page is doing its job. If they struggle, simplify the opening, add a clearer example or move your strongest proof higher up the page. You can also watch your analytics: if many visitors go from the About page to the contact or product pages, it is building the confidence they need.</p>\n<p>Revisit the page whenever your business changes direction. An About page that still describes what you did three years ago quietly confuses new visitors, while a fresh, accurate one keeps reinforcing why they should trust you today. Put a yearly reminder in your calendar so the review actually happens.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>How long should an About page be?</h3>\n<p>Long enough to answer visitors' questions. For many small businesses, 300 to 700 words plus photos is plenty.</p>\n<h3>Should I include personal details?</h3>\n<p>Include details that help people connect and trust you. You do not need to share anything you are uncomfortable with, such as your home address.</p>\n<h3>How often should I update it?</h3>\n<p>Whenever something important changes, and at least once a year to keep numbers and team details current.</p>\n\n<p>Your About page is a handshake. Keep it honest, specific and focused on the people you serve, show real faces and real proof, and always point to the next step. Visitors who feel they know you are far more likely to choose you.</p>\n</div>"},{"s":"privacy-policy-terms-contact-pages-why-needed","t":"Privacy Policy, Terms and Contact Pages: Why Your Site Needs Them","c":"Website Tips","m":"Legal and contact pages are not just formalities. They build trust, are often required by law and by services like Google AdSense, and protect you. Learn what each page should include.","mt":"Privacy Policy, Terms and Contact Pages Explained","md":"Why every website needs a privacy policy, terms of use and a contact page, what each should include, and tips to keep them accurate and easy to find.","k":"privacy policy page, terms and conditions website, contact page, website legal pages, adsense required pages","w":1205,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Privacy policies and terms pages are rarely exciting to write, and many site owners copy them from elsewhere or skip them entirely. Yet these pages matter. Visitors look for them before sharing information or paying, laws in many countries require some of them, and services such as advertising networks and payment providers often check for them before approving your site. A clear contact page matters just as much for trust. This guide explains what each page is for and what it should contain.</p>\n<p>This article is general guidance, not legal advice. If your website handles sensitive data, payments or operates in several countries, consider asking a qualified professional to review your policies.</p>\n\n<h2>The privacy policy</h2>\n<h3>What it is</h3>\n<p>A privacy policy explains what personal information your website collects, why, how it is used, who it is shared with and what rights visitors have. Personal information includes obvious things like names and email addresses, but also IP addresses, cookies and analytics data.</p>\n<h3>Why you need one</h3>\n<ul>\n<li>Many data protection laws require it if you collect any personal information, which almost every site does through contact forms, analytics or cookies.</li>\n<li>Advertising networks, analytics tools and app stores usually require one.</li>\n<li>It shows visitors you take their privacy seriously.</li>\n</ul>\n<h3>What to include</h3>\n<ul>\n<li>Who you are and how to contact you about privacy.</li>\n<li>What information you collect: forms, accounts, orders, analytics, cookies, server logs.</li>\n<li>Why you collect it and how you use it.</li>\n<li>Third-party services that receive data, such as analytics, advertising, payment or email providers.</li>\n<li>How long you keep data.</li>\n<li>How you protect it.</li>\n<li>Visitors' rights, such as asking to see or delete their data, and how to make a request.</li>\n<li>How you handle children's data, if relevant.</li>\n<li>The date of the last update.</li>\n</ul>\n<h3>Cookies</h3>\n<p>If you use cookies for analytics or advertising, explain them in your privacy policy or a separate cookie policy. Some regions require visitors to agree before non-essential cookies are set, which is why many sites show a cookie banner.</p>\n\n<h2>Terms of use (or terms and conditions)</h2>\n<h3>What it is</h3>\n<p>Terms of use set the rules for using your website or service. They are a kind of agreement between you and your visitors or customers.</p>\n<h3>Why you need one</h3>\n<ul>\n<li>They explain what users may and may not do, such as posting illegal content.</li>\n<li>They limit your liability in reasonable ways.</li>\n<li>For services and online shops, they set out payment, refund, cancellation and delivery rules.</li>\n<li>They give you a clear basis to suspend accounts that break the rules.</li>\n</ul>\n<h3>What to include</h3>\n<ul>\n<li>Who you are and what the website or service provides.</li>\n<li>Rules for acceptable use.</li>\n<li>Ownership of content, both yours and what users upload.</li>\n<li>Payment, refunds and cancellations, if you sell anything.</li>\n<li>Disclaimers and limits of liability.</li>\n<li>How you can change the terms and how users will be informed.</li>\n<li>Which country's laws apply, and how disputes are handled.</li>\n<li>Contact details.</li>\n</ul>\n\n<h2>The contact page</h2>\n<p>A contact page is the simplest of the three and often the most important for trust. Visitors want to know a real person or business stands behind the site.</p>\n<ul>\n<li>An email address, and a phone number or WhatsApp if appropriate.</li>\n<li>A simple contact form with only the fields you need.</li>\n<li>Business address, if you have a physical location.</li>\n<li>Expected response time, such as \"We reply within one working day\".</li>\n<li>Links to support resources, such as FAQs, for common questions.</li>\n</ul>\n<p>Protect your form from spam with a captcha or similar check, and make sure messages actually reach you by testing it regularly.</p>\n\n<h2>Other pages worth considering</h2>\n<ul>\n<li><strong>Refund or cancellation policy:</strong> essential if you sell products or subscriptions.</li>\n<li><strong>Shipping or delivery policy:</strong> for physical products.</li>\n<li><strong>Disclaimer:</strong> for sites giving financial, health or legal information, explaining that content is general information.</li>\n<li><strong>Affiliate disclosure:</strong> if you earn commissions from links.</li>\n<li><strong>Acceptable use or abuse reporting page:</strong> for platforms where users publish content.</li>\n</ul>\n\n<h2>Make them easy to find</h2>\n<p>Link these pages in your website footer on every page. Use clear names: \"Privacy Policy\", \"Terms of Use\", \"Contact\". Reviewers for advertising and payment services look for them there, and so do visitors.</p>\n\n<h2>Write them in plain language</h2>\n<p>Legal pages do not have to be impossible to read. Use short sections with headings, plain words and examples. Many large companies now publish clear, friendly versions. Visitors are more likely to trust a policy they can understand.</p>\n\n<h2>Do not copy someone else's policy blindly</h2>\n<p>Copying another site's privacy policy is risky. It may describe tools and practices you do not use, miss ones you do, and refer to the wrong laws. Policy generators can help as a starting point, but always edit the result so it accurately describes your website. An inaccurate policy can be worse than an honest, simple one.</p>\n\n<h2>Keep them up to date</h2>\n<p>Update your policies when you add new tools, such as analytics, advertising, a newsletter service or payments. Note the \"last updated\" date. Review them at least once a year.</p>\n\n<h2>A quick checklist</h2>\n<ul>\n<li>Privacy policy describing your real data practices</li>\n<li>Terms of use suited to your site or service</li>\n<li>Contact page with working form and email</li>\n<li>Refund and delivery policies if you sell</li>\n<li>All linked in the footer of every page</li>\n<li>Last updated dates shown</li>\n</ul>\n\n<h2>Policies that match your real tools</h2>\n<p>The most useful way to write a privacy policy is to start with a list of everything your website actually uses. Open your site and note each tool: contact form, analytics, advertising, newsletter signup, comment system, embedded videos, maps, payment gateway, chat widget and hosting provider. For each, write down what information it collects and where that information goes. This list becomes the backbone of your privacy policy, and it often reveals tools you forgot about, such as an old tracking script still sitting in your theme. Removing tools you no longer need simplifies both your policy and your website.</p>\n\n<h2>Responding to privacy requests</h2>\n<p>If someone asks what data you hold about them or asks you to delete it, respond politely and within a reasonable time. Keep a simple record of the request and what you did. Knowing where your data lives, which the list above helps with, makes these requests quick to handle and shows visitors that your policy is more than words on a page.</p>\n<p>Finally, keep older versions of your policies with their dates. If a question ever arises about what your terms said at a particular time, you will have a clear record instead of relying on memory. A simple folder with dated copies is enough for most small websites.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Does a small personal blog need a privacy policy?</h3>\n<p>If it uses analytics, comments, a contact form or advertising, it collects personal data, so yes.</p>\n<h3>Can I use a free policy generator?</h3>\n<p>Yes, as a starting point. Edit the result so it matches your actual tools and practices.</p>\n<h3>Are these pages required for AdSense approval?</h3>\n<p>A privacy policy is required when you show ads. Clear contact and about information also help reviewers trust your site.</p>\n\n<p>Legal and contact pages are part of running a trustworthy website. Write them honestly, keep them clear and current, and link them where everyone can find them. They protect your visitors, your business and your relationships with the services you rely on.</p>\n</div>"},{"s":"get-website-ready-for-google-adsense","t":"How to Get Your Website Ready for Google AdSense","c":"Blogging","m":"AdSense approval depends on genuine value, not tricks. Learn what reviewers look for, how to prepare your content, pages and design, and the common reasons sites are rejected.","mt":"How to Get Your Website Ready for Google AdSense","md":"Prepare your site for Google AdSense: original helpful content, clear navigation, required pages, good user experience and fixes for common rejections.","k":"google adsense approval, adsense requirements, adsense rejected low value content, monetize blog, adsense ready website","w":1203,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Many new bloggers start a website hoping to earn money through Google AdSense, then feel frustrated when the application is rejected with a vague message like \"low value content\". The reality is that AdSense is looking for sites that genuinely help visitors. There is no secret trick. If you build a site that a reader would happily return to, approval tends to follow. This guide explains what to focus on.</p>\n\n<h2>Understand what AdSense wants</h2>\n<p>Advertisers pay to appear on websites where real people spend time reading useful content. Google's job is to protect those advertisers and the visitors who see the ads. So reviewers look for signs that your site is:</p>\n<ul>\n<li>Original, offering something not simply copied from elsewhere.</li>\n<li>Useful, answering questions or helping people do something.</li>\n<li>Trustworthy, with clear ownership and contact information.</li>\n<li>Easy to use, with good navigation and a pleasant layout.</li>\n<li>Compliant with Google's policies on content and behaviour.</li>\n</ul>\n\n<h2>Content: the most important part</h2>\n<h3>Write for people first</h3>\n<p>Each article should solve a real problem for a specific reader. Explain things clearly, add examples, steps and your own experience. Avoid stuffing keywords or writing around a topic without saying anything useful.</p>\n<h3>Originality matters</h3>\n<p>Copied, spun or lightly rewritten content from other sites is one of the most common reasons for rejection. Even if every sentence is technically different, a page that adds nothing new over existing pages has little value. Share your own explanations, opinions, tests and experiences.</p>\n<h3>Enough substance</h3>\n<p>There is no official minimum number of posts, but a handful of short, thin posts rarely shows a site's value. Many successful applicants have a solid set of in-depth articles covering their main topic, each thorough enough to fully answer its question.</p>\n<h3>A clear focus</h3>\n<p>A site that covers one area well, such as cooking, personal finance or web hosting, is easier for readers and reviewers to understand than a site that jumps randomly between unrelated topics.</p>\n<h3>Accuracy and care</h3>\n<p>Check facts, especially for health, money or legal topics. Proofread for spelling and grammar. Update outdated information.</p>\n\n<h2>Site structure and pages</h2>\n<ul>\n<li><strong>Clear navigation:</strong> a simple menu with your main categories, so visitors can find content easily.</li>\n<li><strong>About page:</strong> who runs the site and why.</li>\n<li><strong>Contact page:</strong> a working way to reach you.</li>\n<li><strong>Privacy policy:</strong> required when showing ads, including information about cookies and advertising partners.</li>\n<li><strong>Terms or disclaimer:</strong> helpful for trust, especially for advice-based content.</li>\n</ul>\n<p>Make sure there are no empty pages, \"coming soon\" sections or broken links. Remove placeholder text and demo content from themes.</p>\n\n<h2>User experience</h2>\n<ul>\n<li>Fast loading pages, especially on mobile.</li>\n<li>A readable layout with good font sizes and contrast.</li>\n<li>No intrusive pop-ups that cover content.</li>\n<li>Working on all devices without layout problems.</li>\n<li>HTTPS enabled on every page.</li>\n</ul>\n\n<h2>Technical requirements</h2>\n<ul>\n<li>You must own the site and be able to add the AdSense code to it.</li>\n<li>The site should be accessible to Google's crawler: not blocked by robots.txt, password protection or \"noindex\" on important pages.</li>\n<li>Add an <code>ads.txt</code> file when instructed. It lists who is authorised to sell ads on your domain.</li>\n<li>Use a top-level domain or subdomain you control as required by the AdSense sign-up process.</li>\n</ul>\n\n<h2>Policies you must follow</h2>\n<p>AdSense does not allow ads on content such as adult material, violent or hateful content, copyright infringement, dangerous products, misleading claims and some other categories. Read the publisher policies before applying. Also, never click your own ads or ask others to click them. Invalid clicks can get your account banned permanently.</p>\n\n<h2>Common reasons for rejection, and fixes</h2>\n<h3>\"Low value content\"</h3>\n<p>Improve depth and originality. Expand thin posts, merge similar short posts into stronger guides, add your own insights and examples, and remove pages that add nothing.</p>\n<h3>\"Site down or unavailable\"</h3>\n<p>Make sure your site loads reliably, the AdSense code is correctly placed, and nothing blocks crawlers.</p>\n<h3>\"Policy violations\"</h3>\n<p>Review content for anything that breaks the policies, including copied images and articles.</p>\n<h3>\"Navigation issues\"</h3>\n<p>Fix broken menus, empty categories and pages that are hard to reach.</p>\n\n<h2>Before you apply: a checklist</h2>\n<ul>\n<li>A clear topic and a set of thorough, original articles</li>\n<li>No copied text or images without permission</li>\n<li>About, Contact and Privacy Policy pages in the footer</li>\n<li>Simple navigation and no broken links or empty pages</li>\n<li>Fast, mobile-friendly design with HTTPS</li>\n<li>No demo content left from your theme</li>\n<li>Site indexed in Google Search Console</li>\n</ul>\n\n<h2>After approval</h2>\n<p>Place ads where they fit naturally without overwhelming content. Too many ads frustrate readers and can reduce your earnings over time as visitors leave. Keep publishing helpful content; ad revenue grows with genuine traffic, not with more ad units. Monitor your AdSense account for policy messages and fix any issues promptly.</p>\n\n<h2>Be patient</h2>\n<p>Review can take days or weeks. If you are rejected, read the reason carefully, make real improvements and apply again after some time. Many successful sites were not approved on their first attempt. Use the time to keep building the kind of site readers value.</p>\n\n<h2>Building topical depth instead of random posts</h2>\n<p>A common pattern among sites that struggle with approval is a collection of unrelated posts on whatever topic seemed popular that week. Reviewers and readers find it hard to understand what such a site is for. A stronger approach is to choose one main subject and plan a set of articles that cover it from several angles: beginner explanations, step-by-step guides, comparisons, common mistakes and answers to frequent questions. Link these articles to each other where it helps the reader. Over time, this creates a site that clearly serves a particular audience, which is exactly what advertisers want to be associated with.</p>\n\n<h2>Showing real expertise and experience</h2>\n<p>Add details that only someone who has done the work would know: what went wrong the first time, how long a task really takes, which option you chose and why. Include your own screenshots or photos. Mention who writes the articles and what experience they have. These signals make content more trustworthy for readers and help reviewers see that your site offers something different from the many pages that simply repeat common advice.</p>\n<p>Finally, keep improving after you apply. Fix pages with high exits, update older posts and answer reader questions in new articles. A site that keeps getting better is a site worth showing ads on, whether you are approved this month or the next. Treat approval as a milestone along the way, not the finish line. The habits that win approval are the same ones that grow traffic and earnings afterwards.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>How many posts do I need?</h3>\n<p>There is no official number. Focus on enough in-depth, original content to clearly demonstrate value in your topic.</p>\n<h3>Can a free hosting or subdomain site get AdSense?</h3>\n<p>Requirements change over time, and AdSense usually needs a site you own and can verify. Using your own domain is generally the safest choice.</p>\n<h3>Does traffic matter for approval?</h3>\n<p>There is no official traffic minimum, but a site that already helps real readers is easier to approve and earns more afterwards.</p>\n\n<p>The best way to get AdSense approval is to stop thinking about AdSense for a while and build a genuinely helpful website. Original content, clear structure, trustworthy pages and a pleasant experience are what reviewers, readers and advertisers all want.</p>\n</div>"},{"s":"email-address-on-your-own-domain","t":"Email Addresses on Your Own Domain: Your Options Explained","c":"Domains & DNS","m":"An address like hello@yourbrand.com looks professional and stays with you. Learn the main ways to get email on your own domain, how DNS records make it work and how to keep it out of spam folders.","mt":"Email on Your Own Domain: Options Explained","md":"Get a professional email address on your own domain: compare email services and forwarding, set up MX, SPF, DKIM and DMARC and avoid the spam folder.","k":"email on own domain, professional email address, mx records, spf dkim dmarc, business email setup","w":1211,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>An email address like <strong>hello@sweetcrumb.in</strong> looks far more professional than a free webmail address, and it stays with your brand even if you change providers. Customers trust it more, and you can create addresses for different purposes or team members. Setting it up involves a few decisions and some DNS records, but it is well within reach for a non-technical owner.</p>\n\n<h2>Why use email on your own domain</h2>\n<ul>\n<li><strong>Trust:</strong> customers are more comfortable replying to and paying a business with a matching email address.</li>\n<li><strong>Brand consistency:</strong> every email you send promotes your domain.</li>\n<li><strong>Control:</strong> you can move to a different email service later without changing your address.</li>\n<li><strong>Organisation:</strong> separate addresses like orders@, support@ and accounts@ keep things tidy.</li>\n</ul>\n\n<h2>Your main options</h2>\n<h3>1. A dedicated email service</h3>\n<p>Business email services host your mailboxes and give you webmail, phone apps, calendars and spam filtering. You pay per mailbox or use a free tier where available. This is the most reliable option for most businesses, because email delivery and spam protection are complicated, and these services specialise in them.</p>\n<h3>2. Email included with web hosting</h3>\n<p>Some hosting plans include email accounts on the same server as your website. This can be convenient, but if your website server has problems, your email may too, and shared web servers sometimes have weaker reputations for sending mail. Many hosts, especially free plans, do not include email at all to prevent spam abuse.</p>\n<h3>3. Email forwarding</h3>\n<p>Forwarding sends anything addressed to <strong>hello@yourdomain.com</strong> to an existing inbox, such as your personal webmail. It is free or cheap and simple. The limitation is that replying from your domain address needs extra setup, otherwise replies come from your personal address.</p>\n\n<h2>Choosing the right option</h2>\n<div style=\"overflow-x:auto;contain:inline-size;-webkit-overflow-scrolling:touch\"><table style=\"overflow-wrap:normal;word-break:normal\">\n<thead><tr><th>Need</th><th>Best option</th></tr></thead>\n<tbody>\n<tr><td>Just receive messages to a branded address</td><td>Forwarding</td></tr>\n<tr><td>Send and receive professionally, one or two people</td><td>Dedicated email service</td></tr>\n<tr><td>Team with shared calendars and documents</td><td>Business email suite</td></tr>\n<tr><td>Tight budget, low volume</td><td>Hosting email if offered, or a free tier</td></tr>\n</tbody>\n</table></div>\n\n<h2>How it works: the DNS records</h2>\n<p>Email for your domain is controlled by DNS records. Your email provider will tell you exactly what to add, but it helps to know what each record does.</p>\n<h3>MX records</h3>\n<p>MX (mail exchanger) records tell the world which servers receive email for your domain. If they point to the wrong place, you will not receive mail. Most providers give you one or several MX records with priorities.</p>\n<h3>SPF</h3>\n<p>An SPF record is a TXT record listing which servers are allowed to send email for your domain. Receiving servers check it to spot forged messages. You should have only one SPF record per domain; if you use several services, combine them into one.</p>\n<h3>DKIM</h3>\n<p>DKIM adds a digital signature to your outgoing emails. Your provider gives you a key to publish as a DNS record. Receivers use it to confirm the message was not altered and really came from an authorised sender.</p>\n<h3>DMARC</h3>\n<p>DMARC tells receiving servers what to do with emails that fail SPF or DKIM checks and where to send reports. Start with a monitoring policy, then tighten it once you are sure all your legitimate email passes.</p>\n\n<h2>Setting it up, step by step</h2>\n<ol>\n<li>Choose your email service and create your account.</li>\n<li>Verify domain ownership, usually by adding a TXT record.</li>\n<li>Add the MX records exactly as given, and remove old MX records from previous providers.</li>\n<li>Add the SPF, DKIM and DMARC records.</li>\n<li>Create your mailboxes and aliases, such as hello@ and orders@.</li>\n<li>Send test emails to and from different providers to confirm everything works.</li>\n<li>Set up the email app on your phone and computer.</li>\n</ol>\n<p>Your website's DNS records, like the CNAME for www, are separate. Adding email records does not affect your website, and changing website records should not affect email, as long as you leave the email records alone.</p>\n\n<h2>Staying out of the spam folder</h2>\n<ul>\n<li>Set up SPF, DKIM and DMARC correctly; they matter more than ever.</li>\n<li>Do not buy email lists or send bulk messages to people who did not ask for them.</li>\n<li>Use a proper newsletter service for marketing emails, with unsubscribe links.</li>\n<li>Avoid misleading subject lines and too many links or images in plain emails.</li>\n<li>Keep your sending volume steady rather than sending thousands of messages suddenly.</li>\n</ul>\n\n<h2>Website contact forms and email</h2>\n<p>Contact forms on your website often send email to you. On many shared hosts, especially free ones, websites are not allowed to send email directly, to stop spammers abusing the servers. In that case, use your form tool's built-in delivery, an email sending service, or store messages in your dashboard. If you send from your website using your domain, make sure the sending service is included in your SPF record.</p>\n\n<h2>Security tips</h2>\n<ul>\n<li>Use a strong unique password and two-step login on every mailbox, especially admin accounts.</li>\n<li>Be careful with links and attachments; business email is a major phishing target.</li>\n<li>Remove mailboxes or change passwords when staff leave.</li>\n<li>Keep the email admin account separate from day-to-day mailboxes.</li>\n</ul>\n\n<h2>A real example</h2>\n<p>A small design studio used a personal webmail address for years. Clients often missed their emails because they landed in spam, and the address looked unprofessional on invoices. The owner set up a business email service on the studio's domain, added the MX, SPF, DKIM and DMARC records, and created an address for each designer plus a shared hello@ alias. Within a week, replies came faster and fewer messages went to spam. The whole setup took an afternoon.</p>\n\n<h2>Planning your addresses</h2>\n<p>Before creating mailboxes, decide on a simple naming pattern and stick to it. Personal addresses usually follow firstname@ or firstname.lastname@. Role addresses like hello@, support@, orders@ and accounts@ are useful because they do not depend on one person. When someone leaves, the role address keeps working and can be pointed to whoever takes over. Many small businesses start with one real mailbox and a few aliases that deliver into it, which keeps costs low while still looking organised. Add more mailboxes only when separate people genuinely need separate logins.</p>\n<p>Also set up a professional signature for each address: your name, role, business name, website and phone number. Keep it short and avoid large images, which can trigger spam filters and look broken on phones. A consistent signature across the team reinforces your brand with every message you send, and gives customers an easy way to reach you or visit your website. It is a small detail that quietly makes a business look established.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Can I use my domain email with a phone mail app?</h3>\n<p>Yes. Most services work with the standard mail apps on Android and iOS, and many have their own apps.</p>\n<h3>Will changing my website host affect my email?</h3>\n<p>Not if your email is with a separate service and you keep the MX records unchanged when updating DNS.</p>\n<h3>What is the difference between an alias and a mailbox?</h3>\n<p>A mailbox has its own storage and login. An alias is an extra address that delivers into an existing mailbox.</p>\n\n<p>Email on your own domain is a small investment that makes your business look established and keeps your address yours for the long term. Pick a service that fits your needs, add the DNS records carefully, and protect your mailboxes like the important business tools they are.</p>\n</div>"},{"s":"common-mysql-mistakes-beginners","t":"Common MySQL Mistakes Beginners Make, and How to Avoid Them","c":"Web Development","m":"Databases forgive very little. These common MySQL mistakes, from missing WHERE clauses to unsafe queries and no backups, cause most beginner disasters. Here is how to avoid each one.","mt":"Common MySQL Mistakes Beginners Make and How to Avoid Them","md":"Avoid common MySQL mistakes: risky UPDATE and DELETE queries, SQL injection, wrong data types, missing indexes, bad character sets and absent backups.","k":"mysql mistakes, mysql for beginners, sql injection prevention, mysql indexes, utf8mb4, database backup","w":1200,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>MySQL is reliable, fast and used by a huge share of websites, including WordPress. It is also unforgiving. A database will do exactly what you tell it, even when what you told it was a mistake. Most database disasters that beginners experience come from a small set of common errors. Knowing them in advance can save you from losing data, slowing your site to a crawl or opening a security hole.</p>\n\n<h2>1. Running UPDATE or DELETE without a WHERE clause</h2>\n<p>This is the classic. You mean to change one row:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>UPDATE customers SET city = 'Pune' WHERE id = 42;</code></pre>\n<p>But you forget the WHERE part, and every customer now lives in Pune. The same happens with DELETE, which can empty an entire table instantly.</p>\n<p><strong>How to avoid it:</strong> write the WHERE condition first as a SELECT query, check that it returns only the rows you expect, then change SELECT to UPDATE or DELETE. Take a backup before any bulk change. Some tools have a \"safe updates\" mode that refuses UPDATE and DELETE without a key in the WHERE clause.</p>\n\n<h2>2. Building queries by joining strings</h2>\n<p>Beginners often write code like this:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>$sql = \"SELECT * FROM users WHERE email = '\" . $_POST['email'] . \"'\";</code></pre>\n<p>If a visitor types something clever into the email box, they can change the meaning of the query, read other people's data or even delete tables. This is called SQL injection and remains one of the most damaging web attacks.</p>\n<p><strong>How to avoid it:</strong> always use prepared statements, where the query and the data are sent separately:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>$stmt = $pdo-&gt;prepare('SELECT * FROM users WHERE email = ?');\n$stmt-&gt;execute([$_POST['email']]);</code></pre>\n\n<h2>3. Using the wrong data types</h2>\n<p>Storing numbers or dates as text causes subtle bugs. Text \"10\" sorts before \"9\", date comparisons fail, and calculations become unreliable. Using huge types for small values wastes space.</p>\n<p><strong>How to avoid it:</strong> choose types that match the data. Use INT or BIGINT for whole numbers, DECIMAL for money (never FLOAT, which introduces rounding errors), DATE or DATETIME for dates, and VARCHAR with a sensible length for short text.</p>\n\n<h2>4. Forgetting indexes</h2>\n<p>A table with a few hundred rows feels fast no matter what. Once it has hundreds of thousands, a query that searches a column without an index has to scan every row, and pages slow dramatically.</p>\n<p><strong>How to avoid it:</strong> add indexes to columns you frequently search, filter or join on, such as email addresses or foreign keys. Use <code>EXPLAIN</code> before a query to see whether MySQL uses an index. Do not index everything, though; each index slows down writes and uses space.</p>\n\n<h2>5. Using SELECT * everywhere</h2>\n<p>Selecting all columns is convenient but fetches data you do not need, including large text fields. It also makes code fragile if columns change.</p>\n<p><strong>How to avoid it:</strong> list the columns you actually use: <code>SELECT id, name, price FROM products</code>.</p>\n\n<h2>6. The wrong character set</h2>\n<p>Older setups often used character sets that cannot store emojis and some languages correctly, leading to question marks or broken text. Hindi, Odia, Tamil and other scripts can be affected if the database or connection is not configured properly.</p>\n<p><strong>How to avoid it:</strong> use <strong>utf8mb4</strong> for databases, tables and connections. In PDO, include <code>charset=utf8mb4</code> in the connection string.</p>\n\n<h2>7. Storing passwords in plain text</h2>\n<p>If your database is ever leaked, plain-text passwords expose every user, and many of them reuse passwords elsewhere.</p>\n<p><strong>How to avoid it:</strong> store only secure hashes using functions like PHP's <code>password_hash</code>, and check them with <code>password_verify</code>. Never use old, fast hashes like MD5 for passwords.</p>\n\n<h2>8. Giving the application too many permissions</h2>\n<p>Using a database user with full rights over every database means a single bug can affect everything.</p>\n<p><strong>How to avoid it:</strong> create a separate database user for each application, with access only to its own database. Keep the database password out of public folders and version control.</p>\n\n<h2>9. No backups, or untested backups</h2>\n<p>Hardware fails, mistakes happen and sites get hacked. Without backups, data is simply gone.</p>\n<p><strong>How to avoid it:</strong> export the database regularly with phpMyAdmin, your host's backup tool or <code>mysqldump</code>. Keep copies off the server and test restoring them occasionally.</p>\n\n<h2>10. Ignoring slow queries until it is too late</h2>\n<p>Slow queries creep in as data grows. By the time visitors complain, the problem may be hard to fix quickly.</p>\n<p><strong>How to avoid it:</strong> watch page load times as your site grows, use caching for repeated queries and check slow pages with <code>EXPLAIN</code>. Clean up old data you no longer need.</p>\n\n<h2>11. Editing serialized data by hand</h2>\n<p>WordPress and other systems store some settings as serialized strings, which include the length of each value. Changing text inside them by hand, such as replacing a domain name, breaks the lengths and corrupts the setting.</p>\n<p><strong>How to avoid it:</strong> use a search-and-replace tool designed for serialized data when moving sites or changing domains.</p>\n\n<h2>12. Not using transactions for related changes</h2>\n<p>When an action involves several queries, such as creating an order and reducing stock, a failure halfway can leave data inconsistent.</p>\n<p><strong>How to avoid it:</strong> wrap related queries in a transaction so they either all succeed or all fail together.</p>\n\n<h2>A safe working routine</h2>\n<ol>\n<li>Back up before any change.</li>\n<li>Test queries with SELECT first.</li>\n<li>Use prepared statements in all code.</li>\n<li>Choose correct types and utf8mb4 from the start.</li>\n<li>Index columns used for searching and joining.</li>\n<li>Review slow pages as data grows.</li>\n</ol>\n\n<h2>Designing tables with the future in mind</h2>\n<p>Many problems start on the first day, when a table is designed quickly to \"just get it working\". A few minutes of planning saves hours later. Give every table a primary key, usually an auto-increment ID. Store each piece of information once; if customer details appear in every order row, a change of phone number must be made in many places and will soon be inconsistent. Instead, keep customers in their own table and refer to them by ID. Name columns clearly and consistently, such as <code>created_at</code> rather than a mix of styles. Add a <code>created_at</code> and <code>updated_at</code> timestamp to important tables; you will be grateful for them when investigating problems.</p>\n<p>Finally, write down what each table and column is for, even in a simple text file. Months later, when you or someone else returns to the project, a short description like \"orders.status: pending, paid, shipped or cancelled\" prevents guesswork and mistakes. Good documentation is one of the cheapest ways to keep a database healthy as a project grows.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Can I undo a DELETE in MySQL?</h3>\n<p>Not normally, unless you were inside a transaction that you roll back. Restoring a backup is usually the only way.</p>\n<h3>Is MySQL the same as MariaDB?</h3>\n<p>MariaDB started as a fork of MySQL and works almost the same for everyday tasks. Many hosts use MariaDB.</p>\n<h3>Do I need to learn SQL if I use WordPress?</h3>\n<p>Not to run a site, but basic SQL helps enormously when troubleshooting or moving sites.</p>\n\n<p>Most MySQL problems are avoidable with a few disciplined habits: back up first, filter carefully, never trust user input and design tables thoughtfully. Learn these early and your databases will serve you reliably as your site grows.</p>\n</div>"},{"s":"move-website-to-new-host-without-downtime","t":"How to Move a Website to Another Host Without Downtime","c":"Hosting Basics","m":"Moving to a new host does not have to mean a broken website. Follow this careful, step-by-step migration plan to copy files and databases, test privately and switch DNS smoothly.","mt":"Move a Website to a New Host Without Downtime","md":"A step-by-step website migration plan: back up, copy files and database, update settings, test first, lower DNS TTL and switch with no downtime.","k":"move website to new host, website migration, migrate wordpress, change hosting without downtime, dns ttl","w":1204,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>There are many good reasons to change hosting providers: better speed, lower cost, better support or features you need. What stops many people is fear of breaking the website or losing emails during the move. With a careful plan, a migration can happen with little or no downtime, and visitors will never notice. This guide walks through the process step by step.</p>\n\n<h2>The key idea</h2>\n<p>You do not move a website the way you move furniture, emptying the old place before filling the new one. Instead, you build an exact copy on the new host while the old one keeps running. Once the copy is tested and working, you change DNS to point visitors to the new host. During the switch, both copies work, so visitors always reach a working site.</p>\n\n<h2>Step 1: Take inventory</h2>\n<p>Before touching anything, write down what your website depends on:</p>\n<ul>\n<li>Website files and their size</li>\n<li>Databases, with names and users</li>\n<li>Email accounts, if hosted with your current provider</li>\n<li>Cron jobs or scheduled tasks</li>\n<li>PHP version and any special settings</li>\n<li>SSL certificates and redirects</li>\n<li>All DNS records, including email records</li>\n</ul>\n<p>Take screenshots of DNS settings. This list is your checklist for the new host.</p>\n\n<h2>Step 2: Take a full backup</h2>\n<p>Download all website files and export every database. Keep these safe on your computer and in cloud storage. If anything goes wrong during the migration, you can always return to this point.</p>\n\n<h2>Step 3: Prepare the new host</h2>\n<ol>\n<li>Create your account and add your website on the new host, using your domain name.</li>\n<li>Set the same PHP version as the old host, or a newer one your site supports.</li>\n<li>Create the database and database user.</li>\n<li>Note the new database details, which may differ from the old ones.</li>\n</ol>\n\n<h2>Step 4: Copy files and database</h2>\n<ul>\n<li>Upload your files to the website folder, often <code>public_html</code>, using FTP or the file manager.</li>\n<li>Import the database with phpMyAdmin or the host's import tool.</li>\n<li>If the files are large, upload a compressed archive and extract it on the server if the host supports it.</li>\n</ul>\n\n<h2>Step 5: Update configuration</h2>\n<p>Your site's configuration file must point to the new database. For WordPress, edit <code>wp-config.php</code> and update <code>DB_NAME</code>, <code>DB_USER</code>, <code>DB_PASSWORD</code> and <code>DB_HOST</code>. Other applications have similar files. If the domain stays the same, you usually do not need to change the site address in the database.</p>\n\n<h2>Step 6: Test before switching DNS</h2>\n<p>This is the step people skip, and the one that prevents downtime. You want to see the site on the new server while the world still sees the old one. There are a few ways:</p>\n<ul>\n<li><strong>Temporary address:</strong> many hosts give each site a temporary subdomain you can open directly.</li>\n<li><strong>Hosts file:</strong> on your own computer, you can edit the hosts file to point your domain to the new server's IP address. Only your computer sees the new site.</li>\n</ul>\n<p>Click through important pages, log in to the admin area, submit forms, test search and checkout if you have them. Fix anything that does not work now, while visitors are still safely on the old host.</p>\n\n<h2>Step 7: Lower the DNS TTL in advance</h2>\n<p>TTL controls how long DNS answers are cached around the world. A day or two before switching, lower the TTL of the records you will change, for example to five minutes. When you switch, the change will spread much faster.</p>\n\n<h2>Step 8: Freeze changes briefly</h2>\n<p>If your site receives new content or orders, changes made on the old host after you copied the database will not exist on the new one. For blogs, avoid publishing during the switch. For shops or busy sites, choose a quiet time, put the old site into maintenance mode for a short period, take a fresh database export, import it on the new host and then switch.</p>\n\n<h2>Step 9: Switch DNS</h2>\n<p>Update your DNS records to point to the new host, as instructed: a CNAME, an A record or new name servers. Leave email records unchanged unless you are also moving email. Within minutes to a few hours, visitors start arriving at the new host.</p>\n\n<h2>Step 10: Check SSL and monitor</h2>\n<p>Once DNS points to the new host, it should issue an SSL certificate. Confirm the padlock appears on both www and non-www versions. Over the next few days, watch for errors, check forms and email, and review Search Console for crawl problems.</p>\n\n<h2>Step 11: Keep the old host for a while</h2>\n<p>Do not cancel the old hosting immediately. Some visitors may still reach it for a day or two due to caching, and you may need something from it. Keep it for about a week, then cancel after taking one final backup.</p>\n\n<h2>Moving email at the same time</h2>\n<p>If your email was hosted with the old provider, set up mailboxes on the new email service first, then switch MX records. Copy old emails using the provider's import tool or a mail client. Changing website hosting and email together increases complexity, so consider doing them on different days.</p>\n\n<h2>Common problems and fixes</h2>\n<h3>\"Error establishing a database connection\"</h3>\n<p>The database details in the configuration file do not match the new host. Double-check each value.</p>\n<h3>Images missing or broken links</h3>\n<p>Some files were not copied, or links point to a temporary address. Compare file counts and search the database for old addresses.</p>\n<h3>Site works for you but not others</h3>\n<p>Your computer may still be using the hosts file. Remove that entry after testing.</p>\n<h3>Email stopped working</h3>\n<p>MX records were changed or deleted. Restore them from your screenshots.</p>\n\n<h2>A simple migration timeline</h2>\n<p>Seeing the steps as a timeline helps you plan. Two days before the switch, take inventory, back up and lower the DNS TTL. One day before, set up the new host, copy files and database, update configuration and test privately. On switch day, at a quiet hour, freeze changes if needed, copy the latest database, change DNS and confirm SSL. Over the following week, monitor errors and keep the old host available. Finally, after a week of smooth running, take one last backup from the old host and cancel it.</p>\n<p>Write each step into your calendar with a short note of what to check. Migrations rarely fail because a step is difficult; they fail because a step is forgotten in the excitement of the switch. A written plan keeps you calm, and if something unexpected happens, you can see exactly where you are and what to undo.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>How long does a migration take?</h3>\n<p>For a small site, a few hours of work spread over a day or two, mostly waiting for DNS and testing.</p>\n<h3>Will my search rankings drop?</h3>\n<p>Not if the domain and URLs stay the same and the site keeps working. Rankings depend on content, not the hosting company.</p>\n<h3>Can my new host do the migration for me?</h3>\n<p>Many offer free or paid migration help. It is worth asking, especially for complex sites.</p>\n\n<p>A smooth migration is about building the new home before leaving the old one. Back up, copy, test privately, lower TTL, switch DNS at a quiet time and keep the old host briefly as a safety net. Done this way, your visitors simply keep arriving at a working website.</p>\n</div>"},{"s":"website-analytics-numbers-that-matter","t":"Website Analytics for Beginners: The Numbers That Actually Matter","c":"SEO","m":"Analytics dashboards show dozens of numbers, but only a few help you make decisions. Learn which metrics matter for a small website, how to read them and how to turn them into improvements.","mt":"Website Analytics for Beginners: Numbers That Matter","md":"Learn which website analytics numbers matter: visitors, page views, traffic sources, top pages, engagement and conversions, and how to act on them.","k":"website analytics for beginners, website traffic metrics, page views vs visitors, traffic sources, conversion rate","w":1201,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Opening an analytics dashboard for the first time can feel like stepping into an aeroplane cockpit: charts, percentages and acronyms everywhere. The temptation is to either ignore it completely or to check it obsessively every hour. Neither helps. For a small website, a handful of numbers tell you almost everything you need, and the real value comes from asking simple questions and acting on the answers.</p>\n\n<h2>Start with your goals</h2>\n<p>Numbers only matter in relation to what your website is for. Write down one or two goals:</p>\n<ul>\n<li>A blog might want more readers and more returning readers.</li>\n<li>A local business might want more calls, WhatsApp messages or visits.</li>\n<li>An online shop wants more orders.</li>\n<li>A portfolio wants more enquiries from potential clients or employers.</li>\n</ul>\n<p>Every metric you look at should help you understand progress towards these goals.</p>\n\n<h2>Visitors (users)</h2>\n<p>This is roughly the number of different people who visited your site in a period. It is the simplest measure of reach. Look at trends over weeks and months rather than day to day, because daily numbers bounce around naturally. Compare the same days of the week, since many sites are busier on weekdays or weekends.</p>\n\n<h2>Page views</h2>\n<p>A page view is counted each time a page is opened. One visitor reading three articles creates three page views. Page views per visitor tell you whether people explore beyond the first page. If most visitors see only one page, consider adding helpful links to related content.</p>\n\n<h2>Unique visitors versus returning visitors</h2>\n<p>New visitors show your reach; returning visitors show loyalty. A healthy blog or business site gains both. If returning visitors are very low, people may not find enough reason to come back. Newsletters, regular posting and useful tools can help.</p>\n\n<h2>Traffic sources</h2>\n<p>Where do visitors come from? Most tools group sources like this:</p>\n<ul>\n<li><strong>Organic search:</strong> from search engines like Google.</li>\n<li><strong>Direct:</strong> typed your address, used a bookmark or came from apps that do not pass referral information.</li>\n<li><strong>Referral:</strong> clicked a link on another website.</li>\n<li><strong>Social:</strong> from social media platforms.</li>\n<li><strong>Email:</strong> from your newsletters, if links are tagged.</li>\n</ul>\n<p>Sources tell you where your efforts are working. If social media takes hours each week but sends few visitors, while search brings most of your traffic, that may change how you spend your time.</p>\n\n<h2>Top pages</h2>\n<p>The list of most visited pages is one of the most useful reports. It shows what people actually want from your site, which is often different from what you expected. Improve your top pages first: update information, make the next step clear and link them to related content. Ideas for new content often come from noticing which topics already perform well.</p>\n\n<h2>Engagement</h2>\n<p>Different tools measure engagement in different ways, such as engaged sessions, average engagement time or bounce rate. The basic question is: do people stay and interact, or leave immediately? Low engagement on a page may mean the content does not match what visitors expected, the page loads slowly, or the design is hard to read on mobile.</p>\n<p>Be careful with interpretation. A visitor who finds your phone number and calls you immediately may leave quickly, yet the page did its job perfectly.</p>\n\n<h2>Devices</h2>\n<p>Check the split between mobile, desktop and tablet. For many sites, most visitors are on phones. If so, test every important change on a phone first.</p>\n\n<h2>Conversions</h2>\n<p>A conversion is any action that matches your goals: a form submission, a purchase, a newsletter signup, a click on the phone number or WhatsApp button. Tracking conversions turns analytics from interesting numbers into business information. Most analytics tools let you mark certain actions or pages, like a thank-you page, as conversions.</p>\n<p>The conversion rate is conversions divided by visitors. Even small improvements matter: moving from 1 percent to 2 percent doubles your results without needing any extra traffic.</p>\n\n<h2>Numbers to treat with caution</h2>\n<ul>\n<li><strong>Single-day spikes:</strong> often from one share on social media or a bot. Look at longer trends.</li>\n<li><strong>Total hits:</strong> counts every file request, not people. Not useful for decisions.</li>\n<li><strong>Time on page alone:</strong> long time may mean interest or confusion.</li>\n<li><strong>Your own visits:</strong> exclude yourself where possible so your testing does not distort numbers.</li>\n</ul>\n\n<h2>Bots and privacy</h2>\n<p>Some traffic comes from automated bots rather than people. Good analytics tools and hosting statistics filter many of them out. Respect visitor privacy by collecting only what you need, describing your analytics in your privacy policy and using cookie consent where the law requires it. Some privacy-friendly analytics tools count visits without tracking individuals across sites.</p>\n\n<h2>A simple monthly analytics routine</h2>\n<ol>\n<li>Compare visitors and conversions with the previous month and the same month last year.</li>\n<li>Review traffic sources and note any big changes.</li>\n<li>Look at the top ten pages and choose one to improve.</li>\n<li>Check device split and test the improved page on mobile.</li>\n<li>Write down one action for next month based on what you learned.</li>\n</ol>\n\n<h2>A real example</h2>\n<p>A coaching institute believed its home page was the most important page. Analytics showed that most visitors actually landed on a single article about exam preparation tips, found through search, and then left without seeing the courses. The institute added a short, relevant box to that article linking to its exam batches and a WhatsApp button. Enquiries from that page rose significantly within a month, without extra advertising.</p>\n\n<h2>Setting up goals and simple tracking</h2>\n<p>Many site owners install analytics and never configure goals, so they see traffic but not results. Spend half an hour making the actions that matter measurable. Create a thank-you page that visitors reach after submitting your contact form, and mark visits to it as a conversion. For phone and WhatsApp buttons, many analytics tools can record clicks on links. For online shops, enable the e-commerce reports your platform provides. If you share links in newsletters or social posts, add simple tracking tags to them so you can tell which campaign brought each visitor. With these few steps, your monthly review shows not only how many people visited, but how many did what you hoped.</p>\n<p>Keep a short notes file next to your reports. Each time you make a change, such as a new homepage layout, a price change or a newsletter campaign, write the date and what you did. When you see a rise or drop in the numbers weeks later, these notes help you connect cause and effect instead of guessing. Over a year, they become a valuable record of what works for your audience, and they make it much easier to explain results to a partner, client or investor.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Which analytics tool should I use?</h3>\n<p>Any reputable tool works. Many hosting dashboards also show basic visitor statistics without any setup.</p>\n<h3>How much traffic is good for a new site?</h3>\n<p>There is no universal number. Focus on steady growth and on conversions rather than comparing with other sites.</p>\n<h3>How often should I check analytics?</h3>\n<p>Weekly for a quick look, monthly for a proper review. Daily checking often leads to worrying about normal ups and downs.</p>\n\n<p>Analytics is not about collecting numbers; it is about learning what your visitors want and helping them get it. Track a few meaningful metrics, review them regularly and turn each review into one practical improvement.</p>\n</div>"},{"s":"uptime-downtime-what-99-9-means","t":"Uptime, Downtime and What 99.9 Percent Really Means","c":"Hosting Basics","m":"Hosting companies love to promise 99.9 percent uptime. Learn what that number really means in minutes and hours, what causes downtime and how to monitor and reduce it for your own site.","mt":"Uptime and Downtime: What 99.9% Really Means","md":"Understand hosting uptime: what 99.9 percent means in real minutes, common causes of downtime, how to monitor your site and how to reduce outages.","k":"website uptime, 99.9 uptime meaning, website downtime causes, uptime monitoring, hosting sla","w":1206,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Almost every hosting company advertises an uptime figure, usually 99.9 percent or higher. It sounds like \"always online\", and for most purposes it is close. But the decimals hide real minutes and hours that your website may be unavailable. Understanding what these numbers mean, what causes downtime and how to monitor your own site helps you choose hosting wisely and react quickly when something goes wrong.</p>\n\n<h2>What uptime means</h2>\n<p>Uptime is the percentage of time a service is available and working. Downtime is the rest. If a website was unreachable for one hour in a 30-day month, its uptime for that month was about 99.86 percent.</p>\n\n<h2>The real minutes behind the percentages</h2>\n<div style=\"overflow-x:auto;contain:inline-size;-webkit-overflow-scrolling:touch\"><table style=\"overflow-wrap:normal;word-break:normal\">\n<thead><tr><th>Uptime</th><th>Downtime per month (approx.)</th><th>Downtime per year (approx.)</th></tr></thead>\n<tbody>\n<tr><td>99%</td><td>7 hours 18 minutes</td><td>3.65 days</td></tr>\n<tr><td>99.5%</td><td>3 hours 39 minutes</td><td>1.83 days</td></tr>\n<tr><td>99.9%</td><td>43 minutes</td><td>8 hours 46 minutes</td></tr>\n<tr><td>99.95%</td><td>22 minutes</td><td>4 hours 23 minutes</td></tr>\n<tr><td>99.99%</td><td>4 minutes</td><td>53 minutes</td></tr>\n</tbody>\n</table></div>\n<p>Each extra \"nine\" cuts allowed downtime by about ten times, and becomes much more expensive to achieve. For a small business site, 99.9 percent is usually perfectly acceptable. For large online shops or critical services, higher targets justify their cost.</p>\n\n<h2>What an uptime guarantee usually covers</h2>\n<p>Many providers back their uptime claim with a service level agreement, or SLA. Read the details:</p>\n<ul>\n<li><strong>Scheduled maintenance</strong> is often excluded.</li>\n<li><strong>Problems caused by your own code</strong>, such as a broken plugin, do not count as host downtime.</li>\n<li><strong>Compensation</strong> is usually a small credit on your bill, not payment for lost sales.</li>\n<li><strong>Free plans</strong> often have no formal guarantee at all.</li>\n</ul>\n<p>So an uptime guarantee is a statement of intent and a way to measure the host, not insurance for your business.</p>\n\n<h2>Common causes of downtime</h2>\n<h3>On the host's side</h3>\n<ul>\n<li>Hardware failures, such as disks or power supplies.</li>\n<li>Network problems in the data centre.</li>\n<li>Software updates or restarts.</li>\n<li>Attacks targeting the server or network.</li>\n</ul>\n<h3>On your side</h3>\n<ul>\n<li>A plugin or theme update that breaks the site.</li>\n<li>Coding errors after editing files.</li>\n<li>Expired domain registration.</li>\n<li>DNS mistakes after changing records.</li>\n<li>Exceeding resource limits during a traffic spike.</li>\n<li>A hacked site being suspended for safety.</li>\n</ul>\n<p>In practice, many small sites lose more time to their own mistakes, like expired domains or broken updates, than to hosting outages.</p>\n\n<h2>Partial downtime</h2>\n<p>Not all problems take the whole site offline. Sometimes the home page loads but checkout fails, images do not appear, or the admin area is unreachable. These partial outages are easy to miss because a quick check shows the site \"working\". Test the important journeys, not just the home page.</p>\n\n<h2>How to monitor your website</h2>\n<p>You should not rely on customers to tell you your site is down. Uptime monitoring services check your website every few minutes from different locations and alert you by email, SMS or app notification if it stops responding. Many offer free plans suitable for small sites.</p>\n<p>Good practices for monitoring:</p>\n<ul>\n<li>Monitor the home page and at least one important inner page.</li>\n<li>Check for specific text on the page, so a blank or error page is detected even if the server responds.</li>\n<li>Set alerts to a channel you check quickly, such as your phone.</li>\n<li>Monitor your SSL certificate and domain expiry dates too.</li>\n</ul>\n\n<h2>How to reduce downtime</h2>\n<ul>\n<li><strong>Choose a reliable host</strong> with good monitoring and clear status updates.</li>\n<li><strong>Back up before updates</strong> so you can roll back in minutes if something breaks.</li>\n<li><strong>Use auto-renew</strong> for your domain and keep payment details current.</li>\n<li><strong>Use caching and a CDN</strong> so traffic spikes do not overwhelm your server.</li>\n<li><strong>Keep software updated</strong> to avoid security suspensions.</li>\n<li><strong>Document your setup</strong> so you can fix problems quickly or explain them to support.</li>\n</ul>\n\n<h2>What to do when your site goes down</h2>\n<ol>\n<li>Check from another device or network, or use an online \"is it down\" checker, to confirm it is not just your connection.</li>\n<li>Check your host's status page or announcements for known issues.</li>\n<li>Think about recent changes: updates, DNS edits or new code. Undo them if likely.</li>\n<li>Look at error messages and logs in your dashboard.</li>\n<li>Contact support with clear details: what you see, when it started and what you already tried.</li>\n<li>Tell customers on social media if the outage is long, so they know you are aware.</li>\n</ol>\n\n<h2>Measuring your real uptime</h2>\n<p>Your monitoring service will show uptime percentages over time. Compare them with your host's promise. Short, rare outages are normal everywhere. Frequent or long outages are a signal to investigate the cause or consider a different provider.</p>\n\n<h2>Planned maintenance: doing it gracefully</h2>\n<p>Sometimes you need to take your own site offline briefly, to migrate, update or redesign. Plan this for your quietest hours, which your analytics will show. Put up a simple maintenance page that explains the site will be back shortly, and make sure it returns a 503 status code so search engines know the pause is temporary. Keep the work window short and test the site fully before switching maintenance mode off. If you have customers who rely on the site, a short notice a day in advance, on social media or by email, is a professional touch.</p>\n\n<h2>Uptime for small businesses: a realistic view</h2>\n<p>For most small businesses, the occasional few minutes of downtime will go unnoticed. What customers remember are long outages at busy times, broken checkouts and sites that disappear because a domain expired. Focus your effort there: monitor your site, keep backups ready, renew your domain automatically and test the pages that earn you money after every change. A modest hosting plan combined with these habits often delivers better real-world reliability than an expensive plan managed carelessly.</p>\n<p>It also helps to know who to contact and how. Save your host's support link and status page in your bookmarks, and keep your account details somewhere you can reach even if your email is down. In a stressful moment, having these ready saves precious minutes.</p>\n<p>After any outage, take ten minutes to write down what happened, how long it lasted, what fixed it and what could prevent it next time. These short notes turn every problem into a lesson, and over time they reveal patterns, such as updates that often cause trouble or traffic peaks that need more resources.</p>\n<p>Share a short, honest explanation with affected customers if the outage was noticeable. People are usually forgiving when a business is open about a problem and explains what it is doing to prevent it from happening again. Silence, on the other hand, makes them wonder whether anyone is looking after the website at all.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Is 100 percent uptime possible?</h3>\n<p>Not realistically. Even the largest services have occasional outages. The goal is to make downtime rare and short.</p>\n<h3>Does downtime affect SEO?</h3>\n<p>Short outages rarely matter. Long or repeated outages can cause search engines to visit less often or temporarily drop pages.</p>\n<h3>Should I pay more for higher uptime?</h3>\n<p>If downtime directly costs you significant sales, yes. For most small sites, 99.9 percent with good monitoring is sufficient.</p>\n\n<p>Uptime numbers are useful, but the minutes behind them matter more. Understand what your host promises, monitor your own site, avoid self-inflicted outages and have a calm plan for when something goes wrong. That combination keeps your website reliably available for the people who need it.</p>\n</div>"},{"s":"cron-jobs-explained-automate-website-tasks","t":"Cron Jobs Explained: Automating Tasks on Your Website","c":"Web Development","m":"Cron jobs let your server run tasks automatically on a schedule, such as sending reminders, cleaning old data or creating reports. Learn how cron works, how to read schedules and how to use it safely.","mt":"Cron Jobs Explained: Automate Website Tasks","md":"Understand cron jobs: how the schedule format works, common website uses, setting up a cron safely, logging output and fixing jobs that do not run.","k":"cron job explained, cron schedule format, automate website tasks, wp-cron, crontab examples","w":1222,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Some website tasks need to happen regularly without anyone pressing a button: sending a daily summary email, deleting expired data, generating a sitemap, checking for unpaid invoices or publishing scheduled posts. On Linux servers, the tool that runs these tasks on a schedule is called cron. Each scheduled task is a cron job. Once you understand the simple schedule format, cron becomes one of the most useful tools in a website owner's kit.</p>\n\n<h2>What cron does</h2>\n<p>Cron is a background service that wakes up every minute, checks a list of scheduled tasks and runs any that are due. Each task is a command, such as running a PHP script or calling a web address. The list is called a crontab, short for cron table.</p>\n\n<h2>Reading the schedule format</h2>\n<p>Each cron job starts with five fields that describe when it runs, followed by the command:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>*  *  *  *  *  command\n|  |  |  |  |\n|  |  |  |  +-- day of week (0-7, Sunday is 0 or 7)\n|  |  |  +----- month (1-12)\n|  |  +-------- day of month (1-31)\n|  +----------- hour (0-23)\n+-------------- minute (0-59)</code></pre>\n<p>An asterisk means \"every\". Some examples make it clear:</p>\n<div style=\"overflow-x:auto;contain:inline-size;-webkit-overflow-scrolling:touch\"><table style=\"overflow-wrap:normal;word-break:normal\">\n<thead><tr><th>Schedule</th><th>Meaning</th></tr></thead>\n<tbody>\n<tr><td><code>0 * * * *</code></td><td>At minute 0 of every hour</td></tr>\n<tr><td><code>*/15 * * * *</code></td><td>Every 15 minutes</td></tr>\n<tr><td><code>30 2 * * *</code></td><td>Every day at 2:30 am</td></tr>\n<tr><td><code>0 9 * * 1</code></td><td>Every Monday at 9:00 am</td></tr>\n<tr><td><code>0 0 1 * *</code></td><td>At midnight on the first day of each month</td></tr>\n<tr><td><code>0 8-18 * * 1-5</code></td><td>Every hour from 8 am to 6 pm, Monday to Friday</td></tr>\n</tbody>\n</table></div>\n<p>Online cron expression tools translate schedules into plain words, which is a good way to double-check before saving.</p>\n\n<h2>Time zones</h2>\n<p>Cron uses the server's time zone, which is often UTC rather than your local time. If you want a job at 9 am in India, and the server runs on UTC, you would schedule it for 3:30 am UTC. Check your server's time zone in your hosting dashboard or with the <code>date</code> command before scheduling time-sensitive jobs.</p>\n\n<h2>Common uses for websites</h2>\n<ul>\n<li>Sending scheduled emails or reminders.</li>\n<li>Cleaning up old sessions, logs or temporary files.</li>\n<li>Generating reports or sitemaps.</li>\n<li>Importing data from another service, such as product stock or exchange rates.</li>\n<li>Running database backups.</li>\n<li>Processing queued tasks, like resizing uploaded images.</li>\n</ul>\n\n<h2>Setting up a cron job</h2>\n<h3>Through your hosting dashboard</h3>\n<p>Many hosting dashboards include a cron section where you choose the schedule from menus and paste the command. This is the easiest method and avoids typing mistakes in the schedule. Note that some free hosting plans do not allow cron jobs, because scheduled scripts can use significant server resources.</p>\n<h3>Through the command line</h3>\n<p>If you have shell access, run <code>crontab -e</code> to edit your list of jobs, add a line and save. <code>crontab -l</code> lists your current jobs.</p>\n<h3>Example commands</h3>\n<p>Run a PHP script daily at 2:30 am:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>30 2 * * * /usr/bin/php /home/user/scripts/cleanup.php</code></pre>\n<p>Call a web address every 15 minutes:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>*/15 * * * * curl -s https://www.example.com/tasks/run?key=SECRET &gt; /dev/null</code></pre>\n<p>Use full paths for programs and scripts, because cron runs with a minimal environment and may not know where things are.</p>\n\n<h2>Logging output</h2>\n<p>By default, cron may email the output of each job to the account owner, which can flood an inbox. Most people either discard output or write it to a log file:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>30 2 * * * /usr/bin/php /home/user/scripts/cleanup.php &gt;&gt; /home/user/logs/cleanup.log 2&gt;&amp;1</code></pre>\n<p>The <code>2&gt;&amp;1</code> part sends error messages to the same log. Logs are invaluable when a job silently stops working. Remember to clear or rotate large logs occasionally.</p>\n\n<h2>Cron and WordPress</h2>\n<p>WordPress has its own system called WP-Cron, which runs scheduled tasks when someone visits the site. On low-traffic sites, tasks may run late because nobody visits; on busy sites, it adds work to page loads. Many site owners disable WP-Cron in <code>wp-config.php</code> with <code>define('DISABLE_WP_CRON', true);</code> and add a real cron job that calls <code>wp-cron.php</code> every 5 or 15 minutes. Do this only if your host allows cron jobs.</p>\n\n<h2>Safety tips</h2>\n<ul>\n<li><strong>Do not run heavy jobs too often.</strong> A task every minute that takes two minutes to finish will pile up. Space jobs sensibly and make scripts check whether a previous run is still active.</li>\n<li><strong>Protect web-triggered tasks.</strong> If a cron job calls a web address, protect it with a secret key or restrict access, so strangers cannot trigger it.</li>\n<li><strong>Keep scripts outside the public folder</strong> when possible, so they cannot be run from a browser.</li>\n<li><strong>Test manually first.</strong> Run the command yourself and check it works before scheduling it.</li>\n<li><strong>Stagger schedules.</strong> Avoid scheduling every job at exactly midnight; spread them out.</li>\n</ul>\n\n<h2>When a cron job does not run</h2>\n<ol>\n<li>Check the schedule with an online translator and confirm the time zone.</li>\n<li>Run the command manually to see errors.</li>\n<li>Use full paths for PHP and your script.</li>\n<li>Check file permissions; the script must be readable, and executable if run directly.</li>\n<li>Look at your log file or the host's cron logs.</li>\n<li>Confirm your plan allows cron jobs at all.</li>\n</ol>\n\n<h2>A real example</h2>\n<p>A small online course website needed to email students two days before each live class. Instead of sending reminders manually, the developer wrote a PHP script that found classes starting in 48 hours and emailed registered students. A cron job ran it every hour, logging its output. The first week, nothing arrived; the log showed a wrong path to PHP. After fixing the path, reminders went out reliably, saving the owner an hour every week.</p>\n\n<h2>Writing scripts that are safe to run on a schedule</h2>\n<p>A script that works perfectly when you run it once can cause trouble when cron runs it hundreds of times. A few habits make scheduled scripts dependable. First, make them idempotent, meaning that running them twice does no harm: a reminder script should record which reminders it already sent so nobody gets three emails. Second, add a lock so two copies never run at the same time; a simple lock file that the script creates at the start and removes at the end is enough for small sites. Third, set a time limit so a stuck job cannot run forever. Finally, have the script write a short summary to its log, such as \"Sent 12 reminders\", so you can see at a glance that it is still doing its job.</p>\n<p>It is also good practice to send yourself an alert when a job fails, not only when it succeeds. Many monitoring services offer \"heartbeat\" checks: your script pings a special address each time it finishes, and you receive a warning if the ping does not arrive on time. This catches silent failures that logs alone may hide.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Can cron run every second?</h3>\n<p>No. The smallest interval is one minute. For more frequent tasks, a long-running background process is more suitable.</p>\n<h3>Do cron jobs use my hosting resources?</h3>\n<p>Yes. They run on your server and count towards your account's limits, so keep them efficient.</p>\n<h3>Is cron available on all hosts?</h3>\n<p>Most paid hosting includes it. Some free plans do not. Check your plan before relying on it.</p>\n\n<p>Cron turns repetitive chores into reliable automation. Learn the five-field schedule, use full paths, log the output and test before you trust a job. A few well-designed cron jobs can quietly save hours every month.</p>\n</div>"},{"s":"deploy-react-vue-app-on-web-hosting","t":"How to Deploy a React or Vue App on Regular Web Hosting","c":"Web Development","m":"You do not need a special platform to publish a React, Vue or Angular app. Learn how to create a production build, upload it to normal hosting and fix routing and caching problems.","mt":"Deploy a React or Vue App on Regular Web Hosting","md":"Publish a React, Vue or Angular single-page app on normal hosting: build for production, upload the dist folder, fix page refresh 404s and set up caching.","k":"deploy react app, deploy vue app, upload build folder hosting, spa routing 404, react app shared hosting","w":1209,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Modern front-end frameworks like React, Vue and Angular are often paired with specialised deployment platforms. But many projects can live perfectly well on ordinary web hosting, the same kind that serves HTML sites and WordPress. The trick is understanding what you actually upload and how to handle routing so that pages still work when visitors refresh them. This guide walks through the process.</p>\n\n<h2>What gets deployed</h2>\n<p>During development, you run a local server with live reloading, hundreds of dependencies and source files written in JSX, TypeScript or single-file components. None of that goes to your hosting. Instead, you run a build command that bundles everything into a small set of static files: an <code>index.html</code>, some JavaScript and CSS bundles and assets like images and fonts. These static files are what you upload.</p>\n\n<h2>Step 1: Create a production build</h2>\n<p>Most projects use one of these commands:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>npm run build</code></pre>\n<p>The output folder depends on the tool:</p>\n<ul>\n<li><strong>Vite</strong> (React, Vue and others): <code>dist</code></li>\n<li><strong>Create React App:</strong> <code>build</code></li>\n<li><strong>Angular:</strong> <code>dist/your-project-name</code> (sometimes with a <code>browser</code> subfolder)</li>\n</ul>\n<p>Open the output folder and you will see the files ready for hosting.</p>\n\n<h2>Step 2: Check the base path</h2>\n<p>If your app will live at the root of a domain, such as <strong>myapp.com</strong>, the default settings usually work. If it will live in a subfolder, such as <strong>mysite.com/app/</strong>, you must tell the build tool, otherwise scripts and styles load from the wrong place and you see a blank page.</p>\n<ul>\n<li>Vite: set <code>base: '/app/'</code> in the configuration.</li>\n<li>Create React App: set <code>\"homepage\": \"/app\"</code> in <code>package.json</code>.</li>\n<li>Angular: build with <code>--base-href /app/</code>.</li>\n</ul>\n<p>Rebuild after changing these settings.</p>\n\n<h2>Step 3: Upload the files</h2>\n<p>Upload the <em>contents</em> of the build folder, not the folder itself, to your website directory, usually <code>public_html</code>. Use FTP, your host's file manager or a deployment tool. Make sure hidden files, such as <code>.htaccess</code> if you add one, are included.</p>\n<p>Open your website. The home page should appear.</p>\n\n<h2>Step 4: Fix the refresh problem</h2>\n<p>Here is the most common issue. Your app uses client-side routing, so clicking around shows addresses like <code>/about</code> or <code>/products/12</code>. Everything works until someone refreshes the page or opens that address directly. Then the server looks for a file called <code>about</code>, does not find it and returns a 404 error.</p>\n<p>The fix is to tell the server: \"If a requested file does not exist, send <code>index.html</code> instead, and let the app handle the route.\" On Apache servers, add this <code>.htaccess</code> file to the same folder as <code>index.html</code>:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>&lt;IfModule mod_rewrite.c&gt;\n  RewriteEngine On\n  RewriteBase /\n  RewriteRule ^index\\.html$ - [L]\n  RewriteCond %{REQUEST_FILENAME} !-f\n  RewriteCond %{REQUEST_FILENAME} !-d\n  RewriteRule . /index.html [L]\n&lt;/IfModule&gt;</code></pre>\n<p>If your app is in a subfolder, change <code>RewriteBase</code> and the last line to include it, such as <code>/app/index.html</code>. On other servers, look for a \"single-page app\" or \"fallback to index.html\" setting.</p>\n<p>An alternative is hash-based routing, which produces addresses like <code>/#/about</code>. It works on any host without server rules, but the addresses look less clean and are less friendly for search engines.</p>\n\n<h2>Step 5: Environment variables and APIs</h2>\n<p>Front-end apps often call APIs. Values like API addresses are usually set with environment variables at build time. Make sure the production build uses production values. Never put secret keys in front-end code; anything in the build can be seen by visitors. Secrets belong on a server or in a backend service.</p>\n<p>If your API lives on a different domain, the API must allow requests from your site's domain (a setting called CORS).</p>\n\n<h2>Step 6: Caching for speed</h2>\n<p>Build tools add unique fingerprints to file names, such as <code>index-4f2a9c.js</code>. Because each new build creates new names, these files can be cached by browsers for a long time safely. The <code>index.html</code> file, however, should not be cached for long, so visitors get the latest version after you deploy. If your host or CDN allows cache rules, set long caching for assets and short or no caching for index.html.</p>\n\n<h2>Step 7: Test properly</h2>\n<ul>\n<li>Open several inner pages directly and refresh them.</li>\n<li>Check the browser console for errors about missing files.</li>\n<li>Test on a phone, on mobile data.</li>\n<li>Verify API calls work from the live domain.</li>\n</ul>\n\n<h2>Search engines and single-page apps</h2>\n<p>Search engines can render JavaScript, but content that appears only after scripts run may be indexed more slowly. For marketing pages that must rank well, consider pre-rendering or a framework feature that generates static HTML for each route. For dashboards and tools behind a login, it does not matter.</p>\n\n<h2>Updating your app</h2>\n<ol>\n<li>Make changes locally and run the build again.</li>\n<li>Upload the new build files.</li>\n<li>Delete old fingerprinted files you no longer need, so the folder does not fill up.</li>\n<li>Purge your CDN cache if you use one.</li>\n</ol>\n<p>Many developers automate this with a deployment script or a Git-based workflow.</p>\n\n<h2>A real example</h2>\n<p>A student built a Vue portfolio and uploaded the <code>dist</code> folder to free hosting. The home page loaded, but every project page showed \"Not Found\" when refreshed or shared on WhatsApp. Adding the <code>.htaccess</code> fallback above fixed it instantly. The student also moved an API key out of the front-end code after realising anyone could read it in the browser.</p>\n\n<h2>Automating builds and uploads</h2>\n<p>Building and uploading by hand works well at first, but repeating it after every change becomes tedious and error-prone. A small automation helps. Many developers keep their project in a Git repository and use a continuous integration service to run the build automatically whenever they push to the main branch, then upload the output to the hosting account over secure FTP or another supported method. Even without such services, a simple script on your computer that runs the build and uploads only the changed files saves time and prevents forgotten files. Whatever you choose, keep production and test deployments separate, so experiments never replace the live site by accident.</p>\n<p>Before each deployment, glance at the size of your JavaScript bundles in the build output. If a bundle suddenly grows by hundreds of kilobytes, a new library may have pulled in more code than expected. Catching this early keeps your app fast for visitors on slower phones and connections.</p>\n<p>Keep a short deployment checklist next to your code: build, check the base path, upload, test three inner pages with a refresh, check the console and purge the cache. Following the same list each time takes two minutes and avoids most of the surprises that new developers run into after going live.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Do I need Node.js on my hosting?</h3>\n<p>No, not for a static build. Node.js is only needed on your computer to build. Server-side rendering frameworks do need a Node.js server.</p>\n<h3>Why do I see a blank page after uploading?</h3>\n<p>Usually a wrong base path or files uploaded into the wrong folder. Check the browser console for 404 errors on scripts.</p>\n<h3>Can I host several apps on one domain?</h3>\n<p>Yes, in different subfolders, each built with the correct base path and its own fallback rules.</p>\n\n<p>Deploying a React or Vue app on normal hosting comes down to three things: upload the build output, set the right base path and add a fallback so routes survive a refresh. With those in place, your app runs on almost any host.</p>\n</div>"},{"s":"git-for-website-owners-track-changes","t":"Git for Website Owners: Keeping Track of Changes","c":"Web Development","m":"Git is not only for professional developers. Even a small website benefits from a history of every change, an easy way to undo mistakes and a safer path to updates. Here is a gentle introduction.","mt":"Git for Website Owners: Track Every Change","md":"A gentle Git introduction for website owners: version control basics, essential commands, a simple workflow, .gitignore, secrets and deploying.","k":"git for beginners, version control website, git workflow, gitignore, undo changes git, deploy with git","w":1214,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Have you ever edited a file on your website, broken something and wished you could go back to how it was yesterday? Or kept folders named \"website-final\", \"website-final-2\" and \"website-really-final\"? Git solves exactly these problems. It records every change to your files, lets you compare versions and undo mistakes, and makes working with others much safer. You do not need to be a full-time developer to benefit from it.</p>\n\n<h2>What version control is</h2>\n<p>Version control is a system that keeps a history of changes to files. Git is the most popular one. Each time you reach a sensible point, such as \"added contact form\" or \"fixed menu on mobile\", you save a snapshot called a <strong>commit</strong>. Every commit records what changed, who changed it, when and why. You can jump back to any commit, compare two versions or restore a single file.</p>\n<p>Git works on your computer. Services like GitHub, GitLab and Bitbucket store a copy of your history online, which acts as a backup and makes collaboration easy.</p>\n\n<h2>Why it helps website owners</h2>\n<ul>\n<li><strong>Undo with confidence:</strong> try changes without fear, because you can always go back.</li>\n<li><strong>A clear history:</strong> see exactly what changed before a problem appeared.</li>\n<li><strong>Safer collaboration:</strong> freelancers can work on copies and you review changes before they go live.</li>\n<li><strong>Off-site backup:</strong> your code history is stored safely online.</li>\n<li><strong>Smoother deployment:</strong> push changes to your server in a controlled way.</li>\n</ul>\n\n<h2>Essential concepts</h2>\n<ul>\n<li><strong>Repository (repo):</strong> a project folder tracked by Git.</li>\n<li><strong>Commit:</strong> a saved snapshot with a message.</li>\n<li><strong>Branch:</strong> a separate line of work, for trying changes without touching the main version.</li>\n<li><strong>Merge:</strong> bringing changes from one branch into another.</li>\n<li><strong>Remote:</strong> a copy of the repository on a server like GitHub.</li>\n<li><strong>Push and pull:</strong> sending your commits to the remote, and getting others' commits from it.</li>\n</ul>\n\n<h2>Getting started</h2>\n<p>Install Git from the official website, or use a friendly desktop app if you prefer clicking to typing. In a terminal, inside your website folder:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>git init\ngit add .\ngit commit -m \"First version of the website\"</code></pre>\n<p>You now have a repository with your first snapshot. Each time you make a meaningful change:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>git status          # see what changed\ngit add .           # prepare all changes\ngit commit -m \"Add opening hours to contact page\"</code></pre>\n<p>Write messages that explain the change in plain words. \"Fix\" is useless six months later; \"Fix broken WhatsApp link on mobile\" is helpful.</p>\n\n<h2>Looking back and undoing</h2>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>git log --oneline              # list commits\ngit diff                       # see unsaved changes\ngit checkout -- contact.html   # discard changes to one file\ngit revert abc1234             # undo a specific commit safely</code></pre>\n<p><code>git revert</code> creates a new commit that reverses an earlier one, keeping history intact. It is the safest way to undo changes that are already shared.</p>\n\n<h2>Branches for experiments</h2>\n<p>Want to try a new design without risking the working site?</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>git checkout -b new-design\n# make and commit changes\ngit checkout main\ngit merge new-design</code></pre>\n<p>If the experiment fails, simply switch back to main and delete the branch. Nothing on main was touched.</p>\n\n<h2>Keeping secrets and clutter out</h2>\n<p>Some files should never go into Git: passwords, API keys, configuration files with database credentials, uploaded user content, backups and large dependency folders. List them in a <code>.gitignore</code> file:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>.env\nwp-config.php\nnode_modules/\nuploads/\n*.sql\n*.zip</code></pre>\n<p>If you accidentally commit a password and push it to an online service, assume it is compromised. Change the password immediately; removing it from history later does not undo the exposure.</p>\n<p>Keep repositories containing private business code set to private on hosting services.</p>\n\n<h2>A simple workflow for a small site</h2>\n<ol>\n<li>Make changes on your computer in a branch.</li>\n<li>Test locally or on a staging copy.</li>\n<li>Commit with a clear message.</li>\n<li>Merge into main.</li>\n<li>Push to your online repository.</li>\n<li>Deploy to your hosting.</li>\n</ol>\n\n<h2>Deploying from Git</h2>\n<p>There are several ways to get your committed files onto your hosting:</p>\n<ul>\n<li><strong>Manual upload:</strong> after committing, upload changed files with FTP. Simple, but easy to forget a file.</li>\n<li><strong>Git on the server:</strong> if your host offers shell access, you can <code>git pull</code> on the server to update it.</li>\n<li><strong>Automated deployment:</strong> services can watch your repository and upload changes automatically when you push to main.</li>\n</ul>\n<p>Whatever you use, deploy only from the main branch, after testing.</p>\n\n<h2>What about WordPress?</h2>\n<p>For WordPress, Git is great for custom themes and plugins you develop. It is less suited to the whole site, because content lives in the database and uploads change constantly. A common approach is to keep your custom theme in Git, and use regular backups for the database and uploads.</p>\n\n<h2>Common beginner mistakes</h2>\n<ul>\n<li>Committing everything in one huge commit once a month. Commit small, related changes often.</li>\n<li>Vague commit messages.</li>\n<li>Committing secrets or large backups.</li>\n<li>Editing files directly on the server, so the server and Git disagree.</li>\n<li>Never pushing to a remote, losing the backup benefit.</li>\n</ul>\n\n<h2>Working with a freelancer through Git</h2>\n<p>Git is especially valuable when someone else works on your website. Instead of sending files back and forth by email, give the freelancer access to your private repository. Ask them to work on a separate branch for each task and to open a pull request when they finish. A pull request shows every changed line, so you or another developer can review it before it goes live. If something looks wrong, you can comment on the exact line. When the work is accepted, it is merged into main and deployed. You keep a complete history of who changed what, and if the relationship ends, the code stays with you, along with its full history.</p>\n\n<h2>Tagging releases</h2>\n<p>When you deploy an important version, such as a redesign or a big new feature, add a tag in Git with a clear name like <code>v2-redesign</code>. Tags mark points in history you may want to return to quickly. If a later change causes problems, you can compare the current code with the tagged version or roll back to it, without searching through dozens of commit messages.</p>\n<p>Finally, remember that Git only helps if you use it consistently. Make committing part of your routine at the end of each work session, even for small edits. A history with regular, well-described commits is far more useful than one with a few giant commits made months apart, and it turns Git from a chore into a genuine safety net.</p>\n<p>If the command line feels intimidating, start with a desktop Git app. It shows changed files, lets you write a commit message and push with a click, and displays history as a readable list. Many experienced developers still use these apps daily. What matters is the habit, not the tool.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Is Git difficult to learn?</h3>\n<p>The basics, which cover most needs, take an afternoon. Desktop apps make it even easier.</p>\n<h3>Do I need GitHub to use Git?</h3>\n<p>No. Git works locally. An online service adds backup and collaboration.</p>\n<h3>Is Git a replacement for backups?</h3>\n<p>For code, it helps a lot. It does not back up databases or uploaded files, so keep regular website backups too.</p>\n\n<p>Git gives your website a memory. Commit small, meaningful changes, keep secrets out, push to a private remote and deploy from a tested main branch. You will spend less time worrying about breaking things and more time improving your site.</p>\n</div>"},{"s":"website-accessibility-basics","t":"Accessibility Basics: Making Your Website Usable for Everyone","c":"Design","m":"An accessible website works for people with different abilities, devices and situations. Learn the practical basics: readable text, keyboard use, alt text, forms, colour and testing.","mt":"Website Accessibility Basics: Usable for Everyone","md":"Make your website accessible: semantic HTML, alt text, colour contrast, keyboard navigation, accessible forms, captions and quick testing tips.","k":"website accessibility, accessible web design, alt text, keyboard navigation, color contrast, wcag basics","w":1203,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Accessibility means making your website usable by as many people as possible, including people with visual, hearing, motor or cognitive disabilities. It also helps people in everyday situations: someone reading a phone in bright sun, an older visitor with weaker eyesight, a user with a broken mouse or a person on a slow connection. Many accessibility improvements are simple, and they make the site better for everyone.</p>\n\n<h2>Why accessibility matters</h2>\n<ul>\n<li><strong>More people can use your site.</strong> A significant share of the population lives with some form of disability, and everyone's abilities change with age.</li>\n<li><strong>Better experience for all.</strong> Clear structure, readable text and easy forms help every visitor.</li>\n<li><strong>Search benefits.</strong> Many accessibility practices, like descriptive headings and alt text, also help search engines understand your content.</li>\n<li><strong>Legal expectations.</strong> Some countries and sectors have accessibility requirements for websites.</li>\n</ul>\n<p>International guidelines called WCAG describe accessibility in detail. You do not need to memorise them to make a big difference; the basics below cover the most common barriers.</p>\n\n<h2>1. Use proper structure</h2>\n<p>Screen readers, which read pages aloud for blind and low-vision users, rely on the structure of your HTML. Use real headings in order (H1, then H2, then H3), real lists for lists, real buttons for actions and real links for navigation. Many screen reader users jump from heading to heading to skim a page, just as sighted users scan visually.</p>\n\n<h2>2. Write meaningful alt text</h2>\n<p>Every informative image needs a short description in its alt attribute. Describe what matters in context: a product photo might be \"Blue cotton kurta with white embroidery\"; a chart might summarise its main finding. Decorative images should have empty alt text, <code>alt=\"\"</code>, so screen readers skip them. Avoid putting important text only inside images.</p>\n\n<h2>3. Ensure enough colour contrast</h2>\n<p>Light grey text on white, or white text on a pale button, is hard to read for many people, not only those with low vision. Check text and background colours with a contrast checker and aim to meet at least the standard WCAG level. Also, never use colour alone to convey meaning. A form error shown only in red is invisible to some colour-blind users; add an icon or message.</p>\n\n<h2>4. Make everything work with a keyboard</h2>\n<p>Some people cannot use a mouse and navigate with a keyboard or switch device. Try using your site with only the Tab, Shift+Tab, Enter and arrow keys:</p>\n<ul>\n<li>Can you reach every link, button and form field?</li>\n<li>Can you see where the focus is? A visible outline around the focused element is essential; do not remove it with CSS.</li>\n<li>Do menus and pop-ups open and close with the keyboard?</li>\n<li>Is the order logical, following the visual layout?</li>\n</ul>\n<p>A \"skip to main content\" link at the top of the page lets keyboard users skip repeated menus.</p>\n\n<h2>5. Build accessible forms</h2>\n<ul>\n<li>Give every field a visible label connected to it, not just placeholder text that disappears.</li>\n<li>Group related fields and explain required formats, such as \"10-digit mobile number\".</li>\n<li>Show errors next to the field in plain words, and say how to fix them.</li>\n<li>Do not clear the whole form when one field has an error.</li>\n<li>Make sure any captcha has an accessible alternative.</li>\n</ul>\n\n<h2>6. Write links that make sense</h2>\n<p>Screen reader users often list all links on a page. Links that all say \"click here\" or \"read more\" are meaningless out of context. Use descriptive link text such as \"read our backup guide\" or \"download the price list (PDF, 200 KB)\".</p>\n\n<h2>7. Provide captions and transcripts</h2>\n<p>Videos should have captions for people who are deaf or hard of hearing, and for anyone watching without sound, which is very common on phones. Podcasts and audio benefit from transcripts, which also help search engines.</p>\n\n<h2>8. Keep text readable and flexible</h2>\n<ul>\n<li>Use a comfortable base font size, at least 16 pixels.</li>\n<li>Allow users to zoom; do not disable zoom on mobile.</li>\n<li>Use clear, simple language and short paragraphs.</li>\n<li>Avoid walls of text and long lines on wide screens.</li>\n</ul>\n\n<h2>9. Be careful with motion and time limits</h2>\n<p>Auto-playing carousels, flashing animations and parallax effects can distract or even cause discomfort. Allow users to pause moving content, and respect the \"reduce motion\" setting available in operating systems. Avoid strict time limits on tasks, or allow users to extend them.</p>\n\n<h2>10. Set the page language</h2>\n<p>Add the language to your HTML, such as <code>&lt;html lang=\"en\"&gt;</code>, so screen readers pronounce words correctly. If parts of the page are in another language, mark them too.</p>\n\n<h2>How to test quickly</h2>\n<ol>\n<li>Navigate your key pages with only a keyboard.</li>\n<li>Zoom the browser to 200 percent and check nothing breaks or overlaps.</li>\n<li>Run an automated checker, such as Lighthouse's accessibility audit, to catch common issues.</li>\n<li>Try a screen reader built into your phone or computer for a few minutes.</li>\n<li>Ask people with disabilities for feedback if you can; real users find issues tools miss.</li>\n</ol>\n<p>Automated tools find only part of the problems, so combine them with manual checks.</p>\n\n<h2>A real example</h2>\n<p>A local clinic's appointment form used placeholder text instead of labels and showed errors only as red borders. A visitor using a screen reader could not tell which field was which or what was wrong. After adding proper labels, clear error messages and a visible focus outline, completed bookings from all visitors increased, because the form had become clearer for everyone, not only screen reader users.</p>\n\n<h2>Accessibility in content, not only code</h2>\n<p>Many accessibility improvements are about how you write and organise content rather than technical changes. Put the most important information first in each section. Explain abbreviations the first time you use them. Break long processes into numbered steps. Use descriptive headings so people can find what they need without reading everything. When you publish PDFs, make sure they contain real text rather than scanned images, or provide the same information on a web page. These habits help people with cognitive disabilities, people reading in a second language and busy visitors scanning on a phone.</p>\n<p>When you add new content, a quick personal checklist keeps standards high: does every image have suitable alt text, does every video have captions, do links describe where they go, and is the heading order logical? Thirty seconds per page prevents problems from building up over months.</p>\n<p>Consider adding a short accessibility statement to your site, explaining your commitment and inviting visitors to report problems. It shows care, and the feedback you receive often points to exactly the barriers that matter most to your real audience. Respond to these reports quickly and thank the people who send them.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Is accessibility expensive?</h3>\n<p>Building it in from the start costs little. Fixing an inaccessible site later takes more effort, but most fixes are small.</p>\n<h3>Do accessibility overlays or widgets solve everything?</h3>\n<p>No. They cannot fix poor structure or missing labels, and some create new problems. Fix the underlying site.</p>\n<h3>Where should I start?</h3>\n<p>Headings, alt text, contrast, keyboard use and form labels cover a large share of common barriers.</p>\n\n<p>Accessibility is about respect: making sure nobody is shut out of your website. Start with structure, contrast, keyboard access, alt text and clear forms, test with real tools and real people, and improve a little with every update.</p>\n</div>"},{"s":"landing-pages-that-convert-guide","t":"Landing Pages That Convert: A Practical Guide","c":"Website Tips","m":"A landing page has one job: get a visitor to take one action. Learn how to structure a landing page, write a clear headline and offer, build trust and test what works.","mt":"Landing Pages That Convert: A Practical Guide","md":"Build landing pages that convert: one clear goal, a strong headline, benefits over features, social proof, a short form, fast mobile pages and tests.","k":"landing page tips, high converting landing page, landing page structure, call to action, conversion rate optimization","w":1223,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>A landing page is a page built for one specific purpose: get visitors to take one action. That action might be signing up for a free trial, booking a consultation, downloading a guide or buying a product. Unlike a home page, which introduces everything about a business, a landing page focuses on a single offer. When it is done well, more visitors say yes. When it is cluttered, they drift away.</p>\n\n<h2>One page, one goal</h2>\n<p>The most important rule is focus. Decide on the one action you want, and remove anything that distracts from it. Many effective landing pages hide the main site menu, avoid links to unrelated pages and have a single type of button repeated a few times. If you are tempted to add a second offer, consider making a second landing page instead.</p>\n\n<h2>Match the page to where visitors came from</h2>\n<p>Visitors usually arrive from an advertisement, an email, a social media post or a search result. The landing page should continue that exact message. If an ad promised \"Free Diwali cake delivery in Noida\", the page headline should say the same, not a general \"Welcome to our bakery\". When the message changes, visitors feel lost and leave.</p>\n\n<h2>The structure that works</h2>\n<h3>1. A clear headline</h3>\n<p>State the main benefit in plain words: what the visitor gets. \"Get your small business website online in one day\" is clearer than \"Innovative digital solutions\". Add a short supporting line that explains how or for whom.</p>\n<h3>2. A strong visual</h3>\n<p>Show the product, the result or the people who use it. A real photo or a screenshot often works better than abstract graphics.</p>\n<h3>3. The call to action above the fold</h3>\n<p>Place the main button where visitors see it without scrolling. Use action words that describe the result: \"Book my free consultation\", \"Start free\", \"Download the checklist\". Avoid vague words like \"Submit\".</p>\n<h3>4. Benefits, not just features</h3>\n<p>Features describe what something is; benefits describe why it matters. \"Daily automatic backups\" is a feature. \"Never lose your work, even if something breaks\" is the benefit. List three to five key benefits with short explanations.</p>\n<h3>5. Proof and trust</h3>\n<p>People are cautious online. Add testimonials with real names, ratings, the number of customers served, logos of known clients, guarantees and clear policies. Only use proof that is true.</p>\n<h3>6. Answer objections</h3>\n<p>Think about why someone might hesitate: price, time, difficulty, risk. A short FAQ section can answer these directly. \"Can I cancel anytime?\" \"Do I need technical skills?\" \"What happens after I sign up?\"</p>\n<h3>7. Repeat the call to action</h3>\n<p>After the benefits and proof, repeat the button so visitors who are now convinced can act without scrolling back up.</p>\n\n<h2>Forms: ask for less</h2>\n<p>Each extra form field reduces the number of people who finish. Ask only for what you need right now. For a free guide, an email address may be enough. For a consultation, a name, phone number and preferred time. You can collect more details later. On mobile, use the correct input types so the right keyboard appears, and keep the form short enough to fit comfortably on a phone screen.</p>\n\n<h2>Speed and mobile</h2>\n<p>Many landing page visitors arrive from ads on phones. A slow page wastes the money spent on the ad. Compress images, avoid heavy scripts and test on a real phone with mobile data. Make sure buttons are large enough to tap and text is readable without zooming.</p>\n\n<h2>Writing tips</h2>\n<ul>\n<li>Speak directly to the reader using \"you\".</li>\n<li>Use short sentences and simple words.</li>\n<li>Be specific: \"Delivered in 2 hours\" beats \"Fast delivery\".</li>\n<li>Remove anything that does not help the visitor decide.</li>\n<li>Read it aloud; it should sound like a helpful conversation.</li>\n</ul>\n\n<h2>Measuring results</h2>\n<p>The key number is the conversion rate: the percentage of visitors who complete the action. Track it in your analytics by measuring thank-you page visits or form submissions. Also watch where visitors come from, because different sources often convert very differently.</p>\n\n<h2>Testing improvements</h2>\n<p>You can test changes by comparing two versions of a page, a method called A/B testing. Change one thing at a time, such as the headline or button text, and run both versions until each has enough visitors to show a meaningful difference. For small sites with little traffic, it may be more practical to make one change, measure for a few weeks and compare with the previous period.</p>\n<p>Ideas worth testing:</p>\n<ul>\n<li>Different headlines focusing on different benefits</li>\n<li>Button text and colour</li>\n<li>Shorter versus longer pages</li>\n<li>Different images</li>\n<li>Number of form fields</li>\n</ul>\n\n<h2>Common mistakes</h2>\n<ul>\n<li>Sending ad traffic to a general home page instead of a focused landing page.</li>\n<li>Multiple competing offers on one page.</li>\n<li>Vague headlines that do not state a benefit.</li>\n<li>Long forms asking for unnecessary details.</li>\n<li>Slow loading and poor mobile layout.</li>\n<li>Fake or exaggerated claims, which destroy trust and can break advertising policies.</li>\n</ul>\n\n<h2>A real example</h2>\n<p>A yoga studio ran social media ads for a free trial class but sent visitors to its home page, which listed classes, prices, a blog and a shop. Few people booked. The studio created a simple landing page with one headline, \"Your first yoga class is free\", photos of real classes, three short testimonials, a short FAQ and a booking form with three fields. Bookings from the same ads tripled within a month, without increasing the ad budget.</p>\n\n<h2>What happens after the click</h2>\n<p>A landing page's job does not end when someone submits the form. The thank-you page and follow-up matter just as much. Confirm clearly that the action worked, tell visitors exactly what will happen next and when, and give them something useful to do while they wait, such as reading a related guide or saving your contact details. Send a confirmation email or message promptly. If you promised a call within one hour, make sure someone actually calls within one hour. Nothing undoes a good landing page faster than silence after a signup. Track how many signups turn into real customers, because that tells you whether the page is attracting the right people, not only more people.</p>\n<p>Finally, keep your landing pages up to date. Offers expire, prices change and testimonials age. An old promotion still running after it ended damages trust. Review active landing pages monthly, switch off finished campaigns and redirect their addresses to a relevant current page.</p>\n<p>Keep a simple list of every landing page with its offer, start date and results so far. It helps you spot which messages work best for your audience and saves you from building similar pages from scratch each time.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>How long should a landing page be?</h3>\n<p>Long enough to answer the visitor's questions. Simple, free offers can be short; expensive or complex offers often need more explanation and proof.</p>\n<h3>Should a landing page be indexed by search engines?</h3>\n<p>Pages built only for ads are often set to noindex. Pages meant to attract search visitors should be indexed and written for that purpose.</p>\n<h3>Can I build landing pages with WordPress?</h3>\n<p>Yes. The block editor or a page builder can create focused layouts, often with a blank template that hides the menu.</p>\n\n<p>Great landing pages are focused conversations. Match the visitor's expectation, state a clear benefit, build trust, answer doubts, make the action easy and keep the page fast on mobile. Then measure, learn and improve one change at a time.</p>\n</div>"},{"s":"plan-your-website-before-you-build","t":"How to Plan Your Website Before You Build It","c":"Website Tips","m":"An hour of planning saves weeks of rebuilding. Learn how to define your goal and audience, map your pages, gather content and choose tools before you open a website builder.","mt":"How to Plan Your Website Before You Build It","md":"Plan your website step by step: set a clear goal, understand your visitors, map pages, prepare content and images, choose tools and plan launch tasks.","k":"plan a website, website planning checklist, sitemap planning, website content plan, before building a website","w":1203,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>It is tempting to jump straight into choosing a theme and colours. Many first websites are built that way, and many end up rebuilt a few months later because the structure did not fit what visitors needed. A little planning before you build makes everything that follows faster: design decisions become obvious, writing is easier, and the website actually does its job. You do not need special software for this, just a notebook or a simple document.</p>\n\n<h2>Step 1: Define the main goal</h2>\n<p>Every website should have one main goal, possibly with one or two secondary goals. Write it as an action you want visitors to take:</p>\n<ul>\n<li>\"Get local families to call us to book a cake order.\"</li>\n<li>\"Help employers see my projects and contact me for interviews.\"</li>\n<li>\"Grow a list of readers who subscribe to my weekly newsletter.\"</li>\n<li>\"Sell handmade jewellery online.\"</li>\n</ul>\n<p>When you later wonder whether to add a feature, ask whether it helps this goal. If not, it can wait.</p>\n\n<h2>Step 2: Understand your visitors</h2>\n<p>Describe two or three typical visitors in a few sentences each. Who are they, what do they want, what worries them, and what device are they likely to use? For example: \"Priya, 34, a working parent, searches on her phone during lunch for a birthday cake. She wants to see designs and prices quickly and order without a long phone call.\" These short descriptions guide your writing, layout and features.</p>\n<p>List the questions these visitors ask most often. If you run a business, ask yourself what customers ask on the phone or in person. Each important question should be answered somewhere on the site.</p>\n\n<h2>Step 3: Look at examples</h2>\n<p>Visit ten websites in your field, including competitors and businesses you admire. Note what you like and what frustrates you: confusing menus, hidden prices, slow pages, missing contact details. You are not copying; you are learning what visitors already expect and where you can do better.</p>\n\n<h2>Step 4: Map your pages</h2>\n<p>A sitemap is a simple list of the pages your site will have and how they connect. For a small business, it might look like this:</p>\n<ul>\n<li>Home</li>\n<li>Products or Services (with a few sub-pages if needed)</li>\n<li>About</li>\n<li>Reviews or Gallery</li>\n<li>Contact</li>\n<li>Privacy Policy and Terms</li>\n</ul>\n<p>For each page, write one sentence describing its purpose and the action you want visitors to take there. Keep the main menu short; five to seven items is usually plenty. Group related content rather than creating many tiny pages.</p>\n\n<h2>Step 5: Plan the content</h2>\n<p>Content is usually what delays a launch, not design. Start collecting it early:</p>\n<ul>\n<li><strong>Text:</strong> write rough drafts for each page. They do not need to be perfect yet.</li>\n<li><strong>Images:</strong> take photos of products, your workspace and your team, or select images you have the right to use.</li>\n<li><strong>Proof:</strong> gather testimonials, reviews, certificates and examples of work.</li>\n<li><strong>Practical details:</strong> prices, opening hours, delivery areas, policies.</li>\n</ul>\n<p>Designing with real content produces much better results than designing around placeholder text and then trying to make real content fit.</p>\n\n<h2>Step 6: Decide on features</h2>\n<p>List features you need at launch and features that can come later:</p>\n<div style=\"overflow-x:auto;contain:inline-size;-webkit-overflow-scrolling:touch\"><table style=\"overflow-wrap:normal;word-break:normal\">\n<thead><tr><th>Must have at launch</th><th>Can wait</th></tr></thead>\n<tbody>\n<tr><td>Contact form, WhatsApp button</td><td>Online booking system</td></tr>\n<tr><td>Product catalogue with prices</td><td>Full online shop with payments</td></tr>\n<tr><td>Mobile-friendly layout</td><td>Blog</td></tr>\n<tr><td>Google Business Profile link</td><td>Newsletter</td></tr>\n</tbody>\n</table></div>\n<p>Launching with fewer features means launching sooner and learning from real visitors.</p>\n\n<h2>Step 7: Choose your tools</h2>\n<p>Now, with a clear picture, you can choose how to build:</p>\n<ul>\n<li><strong>Static HTML site:</strong> fast and simple for sites that rarely change.</li>\n<li><strong>WordPress:</strong> easy content updates, blogs and many extensions.</li>\n<li><strong>Specialised platforms:</strong> for complex online shops or booking.</li>\n</ul>\n<p>Choose hosting that supports your choice, such as PHP and MySQL for WordPress, and check whether you need a custom domain from the start.</p>\n\n<h2>Step 8: Plan your domain and accounts</h2>\n<p>Decide on your domain name, or start on a free subdomain and add a domain later. Create accounts in your own name: domain registrar, hosting, analytics, Search Console and email. Keep login details in a password manager. If someone else builds the site, make sure you own these accounts.</p>\n\n<h2>Step 9: Sketch the layout</h2>\n<p>On paper, sketch the home page and one inner page for a phone screen first, then for a laptop. Put the most important message and the main action at the top. Rough boxes and arrows are enough. This sketch saves hours of moving blocks around in an editor.</p>\n\n<h2>Step 10: Plan the launch</h2>\n<ul>\n<li>Test every page on a phone and a computer.</li>\n<li>Check all links, forms and buttons.</li>\n<li>Add page titles and descriptions.</li>\n<li>Set up analytics and Search Console.</li>\n<li>Take a backup.</li>\n<li>Tell your customers and update your social profiles.</li>\n</ul>\n\n<h2>A real example</h2>\n<p>A home tutor planned to build a site with a blog, online payments, a student portal and video lessons. After writing down the main goal, \"get parents to book a free demo class\", it became clear that only four pages and a booking form were needed at first. The simple site launched in a week and brought enquiries immediately. Later, after hearing what parents asked for, the tutor added a page of study resources, which became the most visited page on the site.</p>\n\n<h2>Writing a one-page website brief</h2>\n<p>Pull your planning together into a single page you can share with anyone who helps you, whether a friend, a designer or a developer. Include the main goal, two or three visitor descriptions, the list of pages with one sentence each, must-have features, the tone you want (friendly, formal, playful), colours or logo if you have them, and the launch date you are aiming for. Add links to two or three websites you like and one sentence about what you like in each. This brief prevents misunderstandings, keeps everyone focused and saves a surprising amount of back-and-forth. Keep it updated as decisions change, and refer back to it whenever a new idea threatens to make the project bigger than it needs to be.</p>\n<p>The brief is also useful after launch. When you consider adding a new page or feature months later, reading the original goal and visitor descriptions helps you decide whether the addition truly serves the people the site was built for, or whether it would only add clutter.</p>\n<p>If you work alone, the brief still helps. Writing decisions down forces you to make them, and it stops you from changing direction every time you see a new design trend. Many solo site owners say the brief was the single document that kept their project small enough to actually finish.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>How long should planning take?</h3>\n<p>For a small site, a few hours to a couple of days. The aim is clarity, not perfection.</p>\n<h3>What if my plan changes?</h3>\n<p>It will, and that is fine. A plan gives you a starting point and a reason for each decision.</p>\n<h3>Do I need a designer for planning?</h3>\n<p>No. Planning is about your goals and your visitors, which you know best.</p>\n\n<p>Planning turns a website from a collection of pages into a tool with a purpose. Define the goal, understand your visitors, map a simple structure, gather real content and launch with the essentials. You will build faster and build something that works.</p>\n</div>"},{"s":"wordpress-vs-hand-coded-website","t":"Choosing Between WordPress and a Hand-Coded Website","c":"WordPress","m":"WordPress offers easy editing and endless plugins; a hand-coded site offers speed, control and minimal maintenance. Compare the two honestly and find out which fits your project.","mt":"WordPress vs a Hand-Coded Website: Which to Choose?","md":"Compare WordPress and hand-coded websites on editing, speed, security, cost, flexibility and maintenance, with clear advice on which suits your project.","k":"wordpress vs custom website, hand coded website, wordpress pros and cons, static html site, choose website platform","w":1207,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>When people plan a new website, one of the first decisions is whether to use WordPress or build the site by hand with HTML, CSS and perhaps some PHP or JavaScript. Both are excellent choices for the right project, and both are poor choices for the wrong one. This comparison focuses on practical differences that affect your time, money and stress over the life of the website.</p>\n\n<h2>What we mean by each option</h2>\n<p><strong>WordPress</strong> is a content management system. You install it on hosting with PHP and MySQL, choose a theme for the design and add plugins for extra features. Content is edited in a visual editor in your browser.</p>\n<p><strong>A hand-coded website</strong> is built directly from files written by a developer or by you. It might be pure HTML and CSS, a small PHP site, or output from a static site generator or JavaScript framework.</p>\n\n<h2>Editing content</h2>\n<p><strong>WordPress</strong> shines here. Anyone comfortable with a word processor can add a blog post, change a price or upload a photo. Multiple people can have their own accounts with different permissions.</p>\n<p><strong>Hand-coded sites</strong> require editing files. For someone who knows HTML, small changes are quick. For non-technical owners, every change may mean contacting a developer.</p>\n<p><strong>Verdict:</strong> if non-technical people will update content often, WordPress has a big advantage.</p>\n\n<h2>Speed</h2>\n<p><strong>Hand-coded sites</strong> can be extremely fast because they contain only what is needed. Static pages need no database queries.</p>\n<p><strong>WordPress</strong> builds pages dynamically and often loads code from many plugins. With a lightweight theme, few plugins and caching, it can also be fast, but it takes more attention.</p>\n<p><strong>Verdict:</strong> hand-coded sites are fast by default; WordPress can be fast with care.</p>\n\n<h2>Security and maintenance</h2>\n<p><strong>WordPress</strong> needs regular updates for its core, themes and plugins. Most hacked WordPress sites ran outdated plugins. Maintenance is not difficult but must be done regularly.</p>\n<p><strong>Static hand-coded sites</strong> have very little to attack: no login page, no database, no plugins. They can run for years with almost no maintenance. Custom PHP code, however, is only as secure as the developer who wrote it.</p>\n<p><strong>Verdict:</strong> static hand-coded sites are lowest maintenance; WordPress needs a monthly routine.</p>\n\n<h2>Features and flexibility</h2>\n<p><strong>WordPress</strong> has plugins for almost everything: online shops, booking, memberships, forms, SEO, multilingual content. You can add complex features without writing code.</p>\n<p><strong>Hand-coded sites</strong> can do anything, but each feature must be built or integrated by a developer. Simple features are easy; complex ones take time and money.</p>\n<p><strong>Verdict:</strong> WordPress is quicker for adding standard features; hand-coding offers unlimited custom control.</p>\n\n<h2>Design control</h2>\n<p><strong>Hand-coded sites</strong> give complete control over every pixel. Nothing extra is loaded.</p>\n<p><strong>WordPress</strong> themes and the block editor provide good flexibility. Truly custom designs require a custom theme, which needs development skills.</p>\n\n<h2>Cost over time</h2>\n<div style=\"overflow-x:auto;contain:inline-size;-webkit-overflow-scrolling:touch\"><table style=\"overflow-wrap:normal;word-break:normal\">\n<thead><tr><th></th><th>WordPress</th><th>Hand-coded</th></tr></thead>\n<tbody>\n<tr><td>Initial build</td><td>Low to moderate with a theme</td><td>Low for simple sites, higher for complex ones</td></tr>\n<tr><td>Hosting needs</td><td>PHP and MySQL</td><td>Minimal for static sites</td></tr>\n<tr><td>Ongoing maintenance</td><td>Regular updates, possibly paid plugins</td><td>Very low for static sites</td></tr>\n<tr><td>Content updates</td><td>Do it yourself</td><td>May need a developer</td></tr>\n</tbody>\n</table></div>\n\n<h2>SEO</h2>\n<p>Neither has an automatic advantage. Search engines care about content quality, structure, speed and mobile friendliness. WordPress SEO plugins make titles, descriptions and sitemaps easy to manage. Hand-coded sites need these added manually but can be perfectly optimised.</p>\n\n<h2>Who should choose WordPress</h2>\n<ul>\n<li>Businesses that update content often, such as news, offers or products.</li>\n<li>Bloggers and publishers.</li>\n<li>Owners who want to manage the site without a developer.</li>\n<li>Projects that need standard features like shops, bookings or memberships quickly.</li>\n</ul>\n\n<h2>Who should choose hand-coded</h2>\n<ul>\n<li>Portfolios, landing pages and brochure sites that rarely change.</li>\n<li>Developers who want full control and minimal maintenance.</li>\n<li>Projects where speed and security are top priorities.</li>\n<li>Unique interactive experiences that do not fit standard themes.</li>\n</ul>\n\n<h2>The middle ground</h2>\n<p>Some projects combine both: a hand-coded marketing site for speed, with a WordPress blog in a subfolder or subdomain for regular content. Others use a static site generator that lets you write content in simple files while producing fast static pages. Your hosting choice should allow you to switch or mix approaches as you grow.</p>\n\n<h2>Questions to decide</h2>\n<ol>\n<li>Who will update the site, and how often?</li>\n<li>What features do you need now, and in a year?</li>\n<li>How much time can you give to maintenance each month?</li>\n<li>Do you have development skills, or a budget for a developer?</li>\n<li>How important are speed and minimal security risk?</li>\n</ol>\n\n<h2>A real example</h2>\n<p>A freelance photographer first built a WordPress site with a heavy gallery theme and a dozen plugins. It was slow and needed constant updates. After realising the portfolio changed only a few times a year, the photographer moved to a simple hand-coded gallery with optimised images. The site became much faster and required almost no maintenance. A bakery nearby made the opposite move: its hand-coded site could not be updated by staff, so it switched to WordPress and now posts daily specials without calling a developer.</p>\n\n<h2>Hidden costs people forget</h2>\n<p>When comparing the two approaches, include costs that do not appear on a pricing page. For WordPress, premium themes and plugins often charge yearly renewals, and some features you assumed were free turn out to need a paid add-on. You also spend time on updates and occasionally on fixing conflicts between plugins. For hand-coded sites, the hidden cost is dependence: if only one developer understands the code, every change waits for their availability, and replacing them later means someone new must learn the project. Documenting the code and keeping it in a shared repository reduces this risk. Whichever path you choose, estimate the total cost over two or three years, including your own time, rather than only the initial build.</p>\n\n<h2>Thinking about the next three years</h2>\n<p>Your choice should fit where the website is going, not only where it is today. A bakery that plans to start online orders next year may benefit from WordPress now, even if today's needs are simple. A developer portfolio that will stay small for years gains little from a content management system. Spend a few minutes imagining the site in three years: who will run it, what it will do and how often it will change. The platform that fits that picture is usually the right one to start with.</p>\n<p>Whatever you decide, keep ownership of everything: the domain, the hosting account, the code or theme files and the content. Ownership keeps your options open, so you can switch approach later without starting from nothing. Ask any developer to hand over logins and files at the end of every project, as a normal part of the job.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Is WordPress only for blogs?</h3>\n<p>No. It powers business sites, shops, portfolios and more.</p>\n<h3>Can I move from one to the other later?</h3>\n<p>Yes. Content can be migrated either way, though it takes some work, especially redirects.</p>\n<h3>Which is better for beginners?</h3>\n<p>For non-technical beginners, WordPress. For beginners learning web development, hand-coding a small site is an excellent way to learn.</p>\n\n<p>There is no universal winner. Choose WordPress when easy editing and ready-made features matter most; choose hand-coding when speed, control and low maintenance matter most. Base the decision on who updates the site and what it needs to do, and you will be happy with your choice.</p>\n</div>"},{"s":"website-contact-forms-spam-protection","t":"Contact Forms on a Website: Options, Spam Protection and Tips","c":"Website Tips","m":"A contact form makes it easy for visitors to reach you, but it can also attract spam and lost messages. Learn how to design a good form, stop spam and make sure every message arrives.","mt":"Website Contact Forms: Options, Spam Protection, Tips","md":"Build a contact form that works: choose the right fields, stop spam with honeypots and captcha, make sure messages arrive and respect visitor privacy.","k":"website contact form, contact form spam, honeypot field, captcha contact form, form email not received","w":1216,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>A contact form is often the most important part of a small business website. It turns a curious visitor into an enquiry. Yet forms can go wrong in quiet ways: they ask for too much, they attract hundreds of spam messages, or worse, real messages never arrive and nobody notices for weeks. This guide covers how to build a form that visitors actually complete, how to stop spam and how to make sure every genuine message reaches you.</p>\n\n<h2>Do you need a form at all?</h2>\n<p>Some visitors prefer forms because they can write at any time without calling. Others prefer a phone call or WhatsApp message. The best contact pages offer both: a short form for people who like writing, plus clear phone, WhatsApp and email options. Showing your contact details as text also helps visitors trust that a real business is behind the site.</p>\n\n<h2>Designing a form people complete</h2>\n<h3>Ask only for what you need</h3>\n<p>Each field reduces completions a little. For most enquiries, name, email or phone, and message are enough. If you need more details, such as the date of an event or the service needed, add only those that help you reply properly.</p>\n<h3>Clear labels and helpful hints</h3>\n<p>Every field should have a visible label, not just placeholder text. Explain formats where needed: \"Phone (10 digits)\". Mark optional fields clearly instead of marking every required field with a star.</p>\n<h3>Mobile-friendly fields</h3>\n<p>Use input types like <code>email</code> and <code>tel</code> so phones show the right keyboard. Make fields and buttons large enough to tap easily.</p>\n<h3>A specific button</h3>\n<p>\"Send my enquiry\" or \"Request a quote\" is clearer than \"Submit\".</p>\n<h3>A clear confirmation</h3>\n<p>After sending, show a message that confirms success and tells visitors what happens next: \"Thanks, we reply within one working day.\" If possible, send an automatic confirmation email.</p>\n\n<h2>Where messages go</h2>\n<p>A form can deliver messages in several ways:</p>\n<ul>\n<li><strong>Email:</strong> the form sends each message to your inbox.</li>\n<li><strong>A dashboard:</strong> messages are stored on the website or a form service, where you read them.</li>\n<li><strong>Both:</strong> stored safely and emailed as a notification.</li>\n</ul>\n<p>Storing messages as well as emailing them is safer. If an email gets lost, the message is still saved.</p>\n\n<h2>Why form emails go missing</h2>\n<p>Many hosting servers, especially free ones, block or limit sending email directly from websites, because spammers abuse it. Even when sending works, emails from a web server can land in spam if your domain's SPF and DKIM records do not authorise that server. Common fixes:</p>\n<ul>\n<li>Use a form plugin or service that sends through a trusted email delivery service.</li>\n<li>Set up SPF and DKIM for your domain correctly.</li>\n<li>Store messages in a dashboard so nothing is lost.</li>\n<li>Send the notification \"from\" an address on your own domain and set the visitor's email as the reply-to address.</li>\n</ul>\n<p>Test your form regularly by sending yourself a message, especially after changes to hosting, DNS or plugins.</p>\n\n<h2>Stopping spam</h2>\n<p>Spam bots fill in forms automatically, sometimes hundreds of times a day. Several techniques stop most of them without bothering real visitors.</p>\n<h3>Honeypot fields</h3>\n<p>A honeypot is a hidden field that people cannot see but bots fill in. If it contains anything, the message is discarded. It is invisible to genuine visitors and stops many simple bots.</p>\n<h3>Time checks</h3>\n<p>Humans take at least a few seconds to fill in a form. Submissions made almost instantly after the page loads are likely bots.</p>\n<h3>Captcha</h3>\n<p>Modern captcha services, many of which work invisibly most of the time, check whether a visitor behaves like a human. Use them if honeypots are not enough. Choose a service that respects privacy and is accessible.</p>\n<h3>Rate limiting</h3>\n<p>Limit how many messages one visitor can send in a short period. This stops floods from a single source.</p>\n<h3>Content filters</h3>\n<p>Filtering messages with many links or known spam phrases catches what slips through, but review filtered messages occasionally so real enquiries are not lost.</p>\n\n<h2>Security and privacy</h2>\n<ul>\n<li>Use HTTPS so form data is encrypted in transit.</li>\n<li>Validate and sanitise input on the server, not only in the browser.</li>\n<li>Never ask for sensitive data like passwords, card numbers or ID numbers in a contact form.</li>\n<li>Mention in your privacy policy what you do with form data and how long you keep it.</li>\n<li>Delete old messages you no longer need.</li>\n</ul>\n\n<h2>Building a simple form yourself</h2>\n<p>If you write your own PHP form, follow a few rules: check that required fields are present and reasonable in length, escape any output, use a honeypot, limit submissions, store messages safely and send notifications through a reliable method. Never use visitor input directly in email headers, which can allow attackers to send spam through your form.</p>\n\n<h2>Measuring and improving</h2>\n<p>Track how many people view the contact page and how many submit the form. If many visit but few submit, simplify the form, clarify the response time or add reassurance, such as \"We never share your details\". Also track how many enquiries turn into customers, so you know which sources and pages bring the right people.</p>\n\n<h2>A real example</h2>\n<p>A wedding planner noticed enquiries had stopped completely for three weeks. The website looked fine, but a hosting change had blocked email sending from the server, and every message had silently disappeared. After switching the form to store messages in a dashboard and send notifications through an email delivery service, enquiries resumed, and the planner added a monthly test submission to their routine.</p>\n\n<h2>Organising and replying to messages</h2>\n<p>A form is only as good as the replies that follow. Decide who reads new messages and how quickly. For a small business, a simple routine works: check the inbox or dashboard twice a day, reply to genuine enquiries within your promised time and mark spam so filters learn. Prepare short templates for common questions, such as prices, delivery areas or availability, and personalise them before sending. Keep track of which enquiries became customers. Over time, you will see patterns in what people ask, which tells you what information to add to your website so fewer people need to ask at all. That makes the website more helpful and frees your time for the conversations that really need a personal reply.</p>\n<p>Finally, treat replies as part of your brand. A prompt, friendly, specific answer often wins a customer even when a competitor is cheaper. Use the person's name, answer exactly what they asked and make the next step clear, whether that is a call, a quote or a visit. Even a short reply that says \"we received your message and will call you by 5 pm\" reassures people that someone is listening.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Should I show my email address on the page?</h3>\n<p>Yes, alongside the form. Some visitors prefer email. Spam to a published address is manageable with a good email provider's filters.</p>\n<h3>Is captcha annoying for visitors?</h3>\n<p>Older puzzle captchas were. Modern ones are often invisible. Start with a honeypot and add captcha only if needed.</p>\n<h3>How quickly should I reply?</h3>\n<p>Within one working day is a good standard. State your response time on the page and keep to it.</p>\n\n<p>A good contact form is short, clear, protected from bots and reliable. Store messages as well as emailing them, test it regularly and reply promptly. That simple system turns visitors into conversations, and conversations into customers.</p>\n</div>"},{"s":"how-search-engines-crawl-index-websites","t":"How Search Engines Crawl and Index Your Website","c":"SEO","m":"Before a page can appear in search results, search engines must discover it, crawl it and add it to their index. Learn how each step works and how to make sure your important pages are found.","mt":"How Search Engines Crawl and Index Your Website","md":"Learn how search engines discover, crawl, render and index pages, how robots.txt, sitemaps and noindex work, and how to fix pages that are not indexed.","k":"how search engines work, crawling and indexing, robots.txt, xml sitemap, noindex, page not indexed","w":1202,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>When you publish a new page, it does not appear in search results by magic. Search engines first have to find it, read it and decide to store it in their giant index of web pages. Only then can the page be shown for relevant searches. Understanding these steps helps you make sure your important pages get found, and helps you diagnose the problem when a page seems invisible.</p>\n\n<h2>The three main stages</h2>\n<ol>\n<li><strong>Discovery and crawling:</strong> search engines find addresses and send automated programs called crawlers, bots or spiders to fetch the pages.</li>\n<li><strong>Indexing:</strong> the search engine analyses the content and decides whether to add the page to its index, a vast library of known pages.</li>\n<li><strong>Ranking:</strong> when someone searches, the engine picks the most relevant and useful indexed pages and orders them.</li>\n</ol>\n<p>Problems at the first two stages mean a page cannot rank at all, no matter how good it is.</p>\n\n<h2>How pages are discovered</h2>\n<ul>\n<li><strong>Links:</strong> crawlers follow links from pages they already know, both on your site and from other sites. Internal links are one of the most reliable ways to help discovery.</li>\n<li><strong>Sitemaps:</strong> an XML sitemap lists the addresses you want crawled. Submitting it in tools like Google Search Console helps search engines find new and updated pages.</li>\n<li><strong>Direct requests:</strong> you can ask for specific important pages to be crawled using a URL inspection tool.</li>\n</ul>\n<p>A page with no links pointing to it and not listed in a sitemap is called an orphan page. It may never be discovered.</p>\n\n<h2>How crawling works</h2>\n<p>A crawler requests a page much like a browser does, receives the HTML and notes the links it contains. Search engines decide how often to crawl each site based on factors such as how often content changes, how important the site appears and how quickly the server responds. Small, new sites are often crawled less frequently at first.</p>\n\n<h3>Rendering</h3>\n<p>Many modern sites rely on JavaScript to show content. Search engines like Google can run JavaScript to see the final page, but this rendering step may happen later than the initial crawl. Important content and links in plain HTML are discovered faster and more reliably.</p>\n\n<h2>Controlling crawlers with robots.txt</h2>\n<p>The <code>robots.txt</code> file at the root of your site, such as <code>example.com/robots.txt</code>, tells crawlers which areas they should not crawl. For example:</p>\n<pre style=\"white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%\"><code>User-agent: *\nDisallow: /admin/\nSitemap: https://www.example.com/sitemap.xml</code></pre>\n<p>Be careful: a single wrong line like <code>Disallow: /</code> blocks your entire site. Also, robots.txt prevents crawling, not indexing. A blocked page can still appear in results without a description if other sites link to it. To keep a page out of results, use noindex instead.</p>\n\n<h2>Controlling indexing with noindex and canonical tags</h2>\n<ul>\n<li><strong>noindex:</strong> a meta tag <code>&lt;meta name=\"robots\" content=\"noindex\"&gt;</code> tells search engines not to include a page in results. Use it for thank-you pages, internal search results, staging sites and thin pages. The page must be crawlable for the tag to be seen.</li>\n<li><strong>canonical:</strong> when similar content exists at several addresses, a canonical tag tells search engines which one is the main version, for example for product pages with sorting parameters.</li>\n</ul>\n\n<h2>Why a page might not be indexed</h2>\n<ul>\n<li>It was not discovered: no internal links and not in the sitemap.</li>\n<li>It is blocked by robots.txt or marked noindex, sometimes by accident.</li>\n<li>It returns an error, such as 404 or 500, or redirects elsewhere.</li>\n<li>It is very similar to another page, so the search engine indexes only one.</li>\n<li>The content is thin or low value, so the engine chooses not to index it.</li>\n<li>The site is new and has not been crawled deeply yet.</li>\n</ul>\n<p>Search Console's page indexing report and URL inspection tool show the reason for each page.</p>\n\n<h2>Helping your important pages get indexed</h2>\n<ol>\n<li>Link to new pages from relevant existing pages and from your menu or category pages.</li>\n<li>Keep an up-to-date sitemap and submit it.</li>\n<li>Make sure pages load fast and return the correct status code.</li>\n<li>Avoid duplicate pages; consolidate similar content into one strong page.</li>\n<li>Write substantial, original content that answers a real question.</li>\n<li>Check that no accidental noindex or robots.txt rule blocks important sections.</li>\n<li>For an important new page, use URL inspection to request indexing.</li>\n</ol>\n\n<h2>Crawl budget: should you worry?</h2>\n<p>Very large sites with millions of pages need to manage how crawlers spend their time. For small and medium sites, crawl budget rarely matters. Focus instead on clear structure, internal links and good content.</p>\n\n<h2>A real example</h2>\n<p>A blogger noticed that new posts took weeks to appear in Google. Investigation showed that the theme hid recent posts behind JavaScript and the sitemap plugin had been switched off after an update. After restoring the sitemap, adding a simple \"latest posts\" list in plain HTML on the home page and linking new posts from older related ones, new articles began appearing in search within a few days.</p>\n\n<h2>Checking your site's crawlability yourself</h2>\n<p>You do not need special tools to spot the most common problems. Open <code>yoursite.com/robots.txt</code> and read it; make sure nothing important is disallowed. Open your sitemap address and check that it lists your real pages with the correct domain and https. View the source of an important page and search for \"noindex\" to confirm it is not there by mistake. Click through your site starting from the home page and confirm every important page can be reached by links within a few clicks. Finally, paste a few key addresses into Search Console's URL inspection tool to see what Google reports. These five checks take fifteen minutes and catch most indexing problems on small sites.</p>\n\n<h2>What happens after indexing</h2>\n<p>Being indexed only means a page is eligible to appear. Whether it appears for a particular search depends on relevance and quality compared with other pages. If a page is indexed but receives no impressions, the issue is no longer technical: the content may not match what people search for, or other pages may answer the question better. Improving the content, adding clearer headings and linking to it from related pages are the next steps.</p>\n<p>Patience matters too. New pages on small sites can take weeks to settle into stable positions. Watch the trend over a month or two rather than reacting to day-to-day changes, and keep publishing helpful content in the meantime. Sites that improve steadily tend to be crawled more often, which speeds up indexing for everything you publish next. Consistency, more than any single trick, is what earns a small site regular visits from search engines. Check the page indexing report once a month and fix anything new that appears there.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>How long does indexing take?</h3>\n<p>Anywhere from a few hours to several weeks, depending on the site's history, links and crawl frequency.</p>\n<h3>Can I pay to get indexed faster?</h3>\n<p>No. Paid ads are separate from organic indexing. Good structure, sitemaps and links are the way.</p>\n<h3>Should every page be indexed?</h3>\n<p>No. Index pages that are useful to searchers. Keep utility pages, duplicates and thin pages out.</p>\n\n<p>Search engines can only rank what they can find and understand. Link your pages together, maintain a sitemap, avoid accidental blocks and publish content worth indexing. Then use Search Console to confirm your important pages are in the index and fix any that are not.</p>\n</div>"},{"s":"mistakes-new-website-owners-make","t":"Ten Mistakes New Website Owners Make in Their First Month","c":"Website Tips","m":"The first month after launch decides a lot about a website's future. Avoid these ten common mistakes, from skipping backups to ignoring mobile visitors, and start on solid ground.","mt":"Ten Mistakes New Website Owners Make in Month One","md":"Avoid ten common mistakes new website owners make: no backups, weak passwords, ignoring mobile, slow images, no analytics and unclear calls to action.","k":"new website mistakes, website launch checklist, beginner website tips, common website mistakes, first month website","w":1203,"h":"<div style=\"overflow-wrap:anywhere\">\n<p>Launching a website feels like crossing a finish line, but it is really the start. The first few weeks after launch set habits that last for years. Most problems that later cost owners time, money or visitors start with a handful of common mistakes in this early period. Here are ten of the most frequent, and how to avoid each one.</p>\n\n<h2>1. No backups</h2>\n<p>Many owners assume their host keeps everything safe forever. Some hosts back up automatically, some only on paid plans, and some not at all. A broken update, a deleted file or a hacked plugin can undo weeks of work.</p>\n<p><strong>Do this instead:</strong> find out how your host handles backups, create a manual backup right after launch and set a regular schedule. Keep at least one copy off the server.</p>\n\n<h2>2. Weak or shared passwords</h2>\n<p>Using the same simple password for hosting, the website admin, FTP and email is common, and dangerous. One leak opens every door.</p>\n<p><strong>Do this instead:</strong> use a password manager, create unique strong passwords and turn on two-step login for email, hosting and your domain registrar.</p>\n\n<h2>3. Ignoring mobile visitors</h2>\n<p>Owners often design and test on a laptop, while most visitors arrive on phones. Tiny text, cramped buttons and slow images frustrate them.</p>\n<p><strong>Do this instead:</strong> test every important page on a real phone, ideally an inexpensive one on mobile data. Fix anything that is hard to read or tap.</p>\n\n<h2>4. Huge images</h2>\n<p>Uploading photos straight from a camera or phone makes pages slow and fills storage quickly.</p>\n<p><strong>Do this instead:</strong> resize images to the size they display, compress them and use modern formats like WebP. It is often the single biggest speed improvement.</p>\n\n<h2>5. No clear next step for visitors</h2>\n<p>Many sites describe a business well but never tell visitors what to do. Visitors leave without calling, buying or subscribing.</p>\n<p><strong>Do this instead:</strong> decide the main action for each page and make it obvious with a clear button: \"Call now\", \"Book a free consultation\", \"View prices\".</p>\n\n<h2>6. Not setting up analytics and Search Console</h2>\n<p>Without data, you cannot tell whether the site works. Months later, you will wish you had a baseline to compare against.</p>\n<p><strong>Do this instead:</strong> set up an analytics tool and Google Search Console on launch day. Submit your sitemap. Check them monthly.</p>\n\n<h2>7. Leaving demo content and placeholder text</h2>\n<p>Sample posts, \"Lorem ipsum\" text, theme demo images and empty pages make a site look unfinished and can hurt trust and search visibility.</p>\n<p><strong>Do this instead:</strong> before telling anyone about the site, click every menu item and page. Delete demo content, finish or hide empty pages and replace placeholder images.</p>\n\n<h2>8. Too many plugins and features</h2>\n<p>It is tempting to add sliders, pop-ups, chat widgets and social feeds in the first week. Each adds weight, maintenance and potential security risks.</p>\n<p><strong>Do this instead:</strong> launch with essentials, then add features only when visitors or your goals clearly need them.</p>\n\n<h2>9. Forgetting the domain renewal</h2>\n<p>Domains are usually registered for one year. If renewal fails because a card expired, your site and email can disappear, and someone else might register the name.</p>\n<p><strong>Do this instead:</strong> turn on auto-renew, keep payment details current, use an email address you check for the registrar account and note the renewal date in your calendar.</p>\n\n<h2>10. Publishing once, then disappearing</h2>\n<p>Many sites launch with a burst of energy and then stay unchanged for years. Outdated prices, old opening hours and a blog with one post from two years ago reduce trust.</p>\n<p><strong>Do this instead:</strong> set a simple routine: a quick monthly check of information, updates and backups, and new content at a pace you can actually maintain.</p>\n\n<h2>A first-month checklist</h2>\n<ul>\n<li>Backup made and backup schedule set</li>\n<li>Strong unique passwords and two-step login on key accounts</li>\n<li>Every page tested on a phone</li>\n<li>Images resized and compressed</li>\n<li>Clear call to action on every page</li>\n<li>Analytics and Search Console active, sitemap submitted</li>\n<li>Demo content removed, no empty pages</li>\n<li>Only essential plugins installed</li>\n<li>Domain auto-renew on</li>\n<li>Privacy policy, about and contact pages live</li>\n<li>Monthly maintenance reminder in your calendar</li>\n</ul>\n\n<h2>A real example</h2>\n<p>A new online clothing store launched with a beautiful design, dozens of plugins and full-size product photos. In the first month, the site was slow on phones, the contact form emails never arrived and the owner had no idea where visitors came from. After a focused weekend of fixes, compressing images, removing seven unused plugins, switching the form to a reliable sending method and adding analytics, sales started coming in steadily. None of the fixes were expensive; they simply had been skipped at launch.</p>\n\n<h2>Why the first month matters so much</h2>\n<p>Early visitors form opinions quickly and rarely give second chances. Search engines also begin to understand your site during this period. Fixing basics early means that every visitor after that point gets a better experience, and every improvement you make later builds on a solid foundation rather than patching old problems.</p>\n\n<h2>Building good habits from week one</h2>\n<p>The easiest way to avoid these mistakes is to turn the fixes into habits early. Create a recurring calendar event on the first of each month titled \"Website check\", with a short list: back up, update, test the main pages on a phone, read analytics, confirm the contact form still delivers messages. Keep your passwords and account details in one secure place. Write down every change you make to the site, with the date. These habits feel small, but they compound. After a year, you will have a site that has been steadily improved and protected, instead of one that drifted until a problem forced a stressful emergency fix.</p>\n<p>Finally, ask for feedback. Show the site to a few people from your audience and ask what confused them or what they could not find. New owners are often too close to their own site to see its gaps, and a fresh pair of eyes in the first month can point out problems that analytics would take months to reveal.</p>\n<p>Remember that every successful website you admire went through the same early stage. The difference is usually not a perfect launch but steady attention afterwards. Fix one thing each week, and the first month becomes the foundation for everything that follows. Small, regular improvements beat occasional big rebuilds, and they are much easier to keep up alongside everything else you do. Celebrate small wins, like a faster page or a first enquiry from search, because they keep you motivated.</p>\n\n<h2>Frequently asked questions</h2>\n<h3>Should I delay launch until everything is perfect?</h3>\n<p>No. Launch when the essentials work well, then improve based on real visitors. Perfect launches rarely happen.</p>\n<h3>How much time does monthly maintenance take?</h3>\n<p>For a small site, usually 15 to 30 minutes: updates, a backup, a quick check of key pages and a look at analytics.</p>\n<h3>What is the single most important habit?</h3>\n<p>Regular backups. With a good backup, almost any other mistake can be undone.</p>\n\n<p>Every website owner makes some mistakes; the goal is to avoid the expensive ones. Back up, secure your logins, think mobile first, keep pages light and give visitors a clear next step. Add a simple monthly routine, and your website will grow stronger with each passing month.</p>\n</div>"}];
const BLOG_DRAFT_GRADIENTS = [
  'from-indigo-600 via-blue-600 to-cyan-500',
  'from-emerald-600 via-teal-600 to-cyan-500',
  'from-amber-500 via-orange-600 to-rose-600',
  'from-purple-600 via-indigo-600 to-blue-600',
  'from-rose-600 via-pink-600 to-indigo-600',
];

async function runBlogDraftsSeed(env) {
  const db = env.DB;
  if (!db) return { skipped: true };
  await ensureD1Schema(db);
  const done = await getKvJson(db, 'blog_drafts_v1').catch(() => null);
  if (done?.at) return { skipped: true };
  await ensureBlogSeoSchema(db);
  const existing = new Set(((await db.prepare('SELECT slug FROM blog_posts').all()).results || []).map((r) => r.slug));
  const maxRow = await db.prepare('SELECT MAX(sort_order) AS m FROM blog_posts').first();
  let order = Number(maxRow?.m || 0) + 1;
  const now = new Date();
  const nowIso = now.toISOString();
  const shown = now.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const stmts = [];
  let added = 0;
  BLOG_DRAFTS_V1.forEach((p, i) => {
    if (existing.has(p.s)) return;
    const id = `draft-${p.s}`.slice(0, 120);
    stmts.push(
      db
        .prepare('INSERT OR IGNORE INTO blog_posts (id, slug, title, category, read_time, author, published_at, status, views, gradient, summary, content_html, steps_json, sort_order, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, ?, ?)')
        .bind(id, p.s, p.t, p.c, `${Math.max(4, Math.round(p.w / 220))} min read`, 'Free Hosting Hub Team', shown, 'draft', BLOG_DRAFT_GRADIENTS[i % BLOG_DRAFT_GRADIENTS.length], p.m, p.h, order++, nowIso),
      db
        .prepare("INSERT OR IGNORE INTO blog_seo (post_id, meta_title, meta_description, keywords, cover_image, cover_alt, noindex, updated_at) VALUES (?, ?, ?, ?, '', '', 0, ?)")
        .bind(id, p.mt, p.md, p.k, nowIso),
    );
    added += 1;
  });
  for (let i = 0; i < stmts.length; i += 10) await db.batch(stmts.slice(i, i + 10));
  await setKvJson(db, 'blog_drafts_v1', { at: nowIso, added, skipped: BLOG_DRAFTS_V1.length - added });
  return { added };
}

// ---------------------------------------------------------------------------
// File Manager Pro (PHP websites): the dashboard's full file manager.
//   GET  /api/php/fm/list?siteId&path            folder listing with permissions
//   GET  /api/php/fm/search?siteId&path&q         find files and folders by name (below path)
//   GET  /api/php/fm/size?siteId&path             size of a folder
//   GET  /api/php/fm/download?siteId&path&offset  one 4 MB piece of a file (raw bytes)
//   PUT  /api/php/fm/upload?siteId&path&token&offset&total&final&overwrite   one 4 MB piece of an upload
//   POST /api/php/fm/new-file|copy|move|delete|chmod|compress|extract   (JSON body with siteId)
// All work is done by the Node API "fsx" operation, as the website's own Linux user inside its public_html.
// Only the owner of an active website can use it. Editing, new folder and rename keep using /api/php/files/*.
// ---------------------------------------------------------------------------

const FM_PRO_CHUNK = 4 * 1024 * 1024;
const FM_PRO_UPLOAD_MAX = 512 * 1024 * 1024;

function fmProPath(raw, allowRoot) {
  const p = phpToolPath(raw, { allowRoot });
  return p.error ? null : p.path;
}

function fmProPaths(list) {
  if (!Array.isArray(list) || list.length === 0 || list.length > 1000) return null;
  const out = [];
  for (const item of list) {
    const p = fmProPath(item, false);
    if (p === null) return null;
    out.push(p);
  }
  return out;
}

async function handlePhpFileManagerProApi(request, env, url) {
  if (!env.DB) return jsonResponse({ ok: false, error: 'Database unavailable.' }, 503);
  await ensureD1Schema(env.DB);
  const email = await requireStaticSiteUser(request, env);
  if (!email) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  const db = env.DB;
  await ensurePhpSchema(db);
  const action = url.pathname.slice('/api/php/fm/'.length);
  const method = request.method;
  const GETS = new Set(['list', 'search', 'size', 'download']);
  const POSTS = new Set(['new-file', 'copy', 'move', 'delete', 'chmod', 'compress', 'extract']);
  if (!((method === 'GET' && GETS.has(action)) || (method === 'PUT' && action === 'upload') || (method === 'POST' && POSTS.has(action)))) {
    return jsonResponse({ ok: false, error: 'Not found' }, 404);
  }

  const heavy = ['search', 'size', 'copy', 'compress', 'extract'].includes(action);
  const bucket = heavy ? 'heavy' : method === 'GET' ? 'read' : 'write';
  const limits = { heavy: 200, read: 4000, write: 3000 };
  const limited = await enforceRateLimits(db, [{ bucket: `php:fm:${bucket}:${email}`, limit: limits[bucket], windowSeconds: 3600 }]);
  if (limited) return limited;

  let body = {};
  if (method === 'POST') {
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
    }
    if (!body || typeof body !== 'object') body = {};
  }
  const siteId = method === 'POST' ? body.siteId : url.searchParams.get('siteId');
  const row = await db.prepare("SELECT * FROM php_sites WHERE id = ? AND email = ? AND status != 'failed'").bind(String(siteId || ''), email).first();
  if (!row) return jsonResponse({ ok: false, error: 'Website not found.' }, 404);
  if (row.status !== 'active') return jsonResponse({ ok: false, error: 'This website is not active.' }, 403);
  const node = await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(String(row.node_id || '')).first();
  if (!node) return jsonResponse({ ok: false, error: 'Hosting server not found.' }, 502);
  const fsx = (op, args) => nodeApiCall(env, node, 'fsx', { user: row.hestia_user, domain: row.host, action: op, args });
  const bad = (msg) => jsonResponse({ ok: false, error: msg }, 400);
  const nice = (err) => {
    const msg = String(err?.message || err).slice(0, 300);
    return jsonResponse({ ok: false, error: msg.charAt(0).toUpperCase() + msg.slice(1) }, /busy/i.test(msg) ? 503 : 502);
  };
  const q = (k) => url.searchParams.get(k);

  try {
    if (action === 'list') {
      const path = fmProPath(q('path'), true);
      if (path === null) return bad('Invalid folder.');
      const r = await fsx('list', { path });
      return jsonResponse({ ok: true, path, entries: r.entries || [], truncated: Boolean(r.truncated) });
    }
    if (action === 'search') {
      const path = fmProPath(q('path'), true);
      const term = String(q('q') || '').trim();
      if (path === null) return bad('Invalid folder.');
      if (!term || term.length > 100) return bad('Type 1–100 characters to search.');
      const r = await fsx('search', { path, q: term });
      return jsonResponse({ ok: true, results: r.results || [], truncated: Boolean(r.truncated) });
    }
    if (action === 'size') {
      const path = fmProPath(q('path'), true);
      if (path === null) return bad('Invalid folder.');
      const r = await fsx('size', { path });
      return jsonResponse({ ok: true, bytes: Number(r.bytes || 0), files: Number(r.files || 0), folders: Number(r.folders || 0), complete: Boolean(r.complete) });
    }
    if (action === 'download') {
      const path = fmProPath(q('path'), false);
      const offset = Number(q('offset') || 0);
      if (path === null) return bad('Invalid file.');
      if (!Number.isSafeInteger(offset) || offset < 0) return bad('Invalid offset.');
      const r = await fsx('read_chunk', { path, offset });
      const bytes = fmBase64Decode(r.content || '');
      return new Response(bytes, {
        status: 200,
        headers: {
          'content-type': 'application/octet-stream',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-fm-size': String(Number(r.size || 0)),
          'x-fm-eof': r.eof ? '1' : '0',
        },
      });
    }
    if (action === 'upload') {
      const path = fmProPath(q('path'), false);
      const token = String(q('token') || '');
      const offset = Number(q('offset') || 0);
      const total = Number(q('total') || 0);
      if (path === null) return bad('Invalid file name.');
      if (!/^[a-f0-9]{32}$/.test(token)) return bad('Invalid upload.');
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(total) || offset < 0 || total < 0 || offset > total) return bad('Invalid upload.');
      if (total > FM_PRO_UPLOAD_MAX) return jsonResponse({ ok: false, error: 'File is too large (max 512 MB here). Use FTP for bigger files.' }, 413);
      const declared = Number(request.headers.get('content-length') || 0);
      if (declared > FM_PRO_CHUNK) return jsonResponse({ ok: false, error: 'Upload piece too large.' }, 413);
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.length > FM_PRO_CHUNK || offset + bytes.length > total) return bad('Invalid upload piece.');
      const r = await fsx('write_chunk', {
        path,
        token,
        offset,
        total,
        content: fmBase64Encode(bytes),
        final: q('final') === '1',
        overwrite: q('overwrite') === '1',
      });
      return jsonResponse({ ok: true, ...r });
    }

    // POST actions
    if (action === 'new-file') {
      const path = fmProPath(body.path, false);
      if (path === null) return bad('Invalid file name.');
      await fsx('new_file', { path });
      return jsonResponse({ ok: true, path });
    }
    if (action === 'copy' || action === 'move') {
      const paths = fmProPaths(body.paths);
      const dest = fmProPath(body.dest, true);
      if (!paths || dest === null) return bad('Invalid selection or destination.');
      const r = await fsx(action, { paths, dest });
      return jsonResponse({ ok: true, done: r.done || [], errors: r.errors || [] });
    }
    if (action === 'delete') {
      const paths = fmProPaths(body.paths);
      if (!paths) return bad('Invalid selection.');
      const r = await fsx('delete', { paths });
      return jsonResponse({ ok: true, done: r.done || [], errors: r.errors || [] });
    }
    if (action === 'chmod') {
      const paths = fmProPaths(body.paths);
      const mode = String(body.mode || '');
      if (!paths) return bad('Invalid selection.');
      if (!/^[0-7]{3}$/.test(mode)) return bad('Permissions must be 3 digits like 644 or 755.');
      const r = await fsx('chmod', { paths, mode });
      return jsonResponse({ ok: true, done: r.done || [], errors: r.errors || [] });
    }
    if (action === 'compress') {
      const paths = fmProPaths(body.paths);
      const dest = fmProPath(body.dest, false);
      if (!paths || dest === null) return bad('Invalid selection or archive name.');
      if (!/\.zip$/i.test(dest)) return bad('The archive name must end with .zip');
      const r = await fsx('compress', { paths, dest });
      return jsonResponse({ ok: true, path: dest, size: Number(r.size || 0) });
    }
    if (action === 'extract') {
      const path = fmProPath(body.path, false);
      const dest = fmProPath(body.dest, true);
      if (path === null || dest === null) return bad('Invalid archive or destination.');
      const r = await fsx('extract', { path, dest });
      return jsonResponse({ ok: true, files: Number(r.files || 0), folders: Number(r.folders || 0), skipped: Number(r.skipped || 0) });
    }
  } catch (err) {
    return nice(err);
  }
  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

// ---------------------------------------------------------------------------
// Public plans (GET /api/public/plans, no sign-in): the one source for prices and features shown on the website
// (home page, pricing page, dashboard Plans, Create Website). Paid plans come from Admin → Payments → "Paid plans
// & prices"; the free plan comes from the server's real free limits. Nothing secret is returned.
// ---------------------------------------------------------------------------
const PUBLIC_FREE_DISK_MB = 5120; // the Hestia "free" package quota

async function handlePublicPlansApi(request, env) {
  if (request.method !== 'GET') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  let settings = { enabled: false, plans: BILLING_DEFAULTS.plans };
  let paymentsOn = false;
  if (env.DB) {
    try {
      settings = await loadBillingSettings(env.DB);
      paymentsOn = Boolean(settings.enabled) && BILLING_GATEWAYS.some((id) => billingGatewayReady(settings, id));
    } catch {
      // Defaults
    }
  }
  return jsonResponse({
    ok: true,
    paymentsOn,
    display: await loadPriceDisplay(env.DB),
    free: { sites: phpMaxSites(env), diskMb: PUBLIC_FREE_DISK_MB, databases: PHP_FREE_DATABASES_PER_SITE },
    plans: Object.entries(settings.plans || {})
      .filter(([, p]) => p && p.enabled !== false)
      .map(([id, p]) => ({
        id,
        name: String(p.name || id),
        sites: Number(p.sites),
        diskMb: Number(p.diskMb),
        databases: Number(p.databases),
        prices: { INR: { 1: Number(p.inr?.[1] || 0), 12: Number(p.inr?.[12] || 0) }, USD: { 1: Number(p.usd?.[1] || 0), 12: Number(p.usd?.[12] || 0) } },
      })),
  });
}

// ---------------------------------------------------------------------------
// Price display (Admin → Payments → "Prices on the website"): show plan prices in INR and USD (both), or only one.
//   GET/POST /api/admin/price-display (setup host, admin only). Read by GET /api/public/plans as `display`.
// The prices themselves are the INR and USD prices of each plan in Admin → Payments → "Paid plans & prices".
// ---------------------------------------------------------------------------
const PRICE_DISPLAY_KEY = 'price_display';

async function loadPriceDisplay(db) {
  let saved = {};
  try {
    saved = (db && (await getKvJson(db, PRICE_DISPLAY_KEY))) || {};
  } catch {
    saved = {};
  }
  const mode = ['both', 'INR', 'USD'].includes(saved.mode) ? saved.mode : 'both';
  const primary = mode === 'both' ? (saved.primary === 'USD' ? 'USD' : 'INR') : mode;
  return { mode, primary };
}

async function handleAdminPriceDisplayApi(request, env) {
  if (!(await verifyAdminCookie(request, env))) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  const db = env.DB;
  if (!db) return jsonResponse({ ok: false, error: 'Database is not connected.' }, 503);
  await ensureD1Schema(db);
  if (request.method === 'GET') return jsonResponse({ ok: true, display: await loadPriceDisplay(db) });
  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }
  if (!['both', 'INR', 'USD'].includes(body.mode)) return jsonResponse({ ok: false, error: 'Choose both, INR or USD.' }, 400);
  const next = { mode: body.mode, primary: body.mode === 'both' ? (body.primary === 'USD' ? 'USD' : 'INR') : body.mode };
  await setKvJson(db, PRICE_DISPLAY_KEY, next);
  return jsonResponse({ ok: true, display: next, message: 'Saved. The website shows the new price format now.' });
}

// 1-click WordPress install is switched off for now (dashboard button hidden, API answers 403).
// Websites that already have WordPress keep working.
const PHP_WORDPRESS_INSTALL_ENABLED = false;

// New websites are created on the hosting server (VPS) only; existing static websites keep working and can still
// be managed. Switch back on to allow new static websites again.
const STATIC_NEW_SITES_ENABLED = false;
// Paid plans in the Create Website wizard need online payment, which is not set up yet: only the free plan.
const PAID_PLANS_ENABLED = false;

/** GET /api/php/check?subdomain=&extension= : is this address free for a new website? (signed-in users) */
async function handlePhpCheckApi(request, env, url) {
  if (request.method !== 'GET') return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  if (!env.DB) return jsonResponse({ ok: false, error: 'Database unavailable.' }, 503);
  await ensureD1Schema(env.DB);
  const email = await requireStaticSiteUser(request, env);
  if (!email) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  const limited = await enforceRateLimits(env.DB, [{ bucket: `php:check:${email}`, limit: 300, windowSeconds: 3600 }]);
  if (limited) return limited;
  const label = String(url.searchParams.get('subdomain') || '').trim().toLowerCase();
  const extension = String(url.searchParams.get('extension') || '').trim().toLowerCase();
  const reply = (available, reason) => jsonResponse({ ok: true, available, reason, host: label && extension ? `${label}.${extension}` : '' });
  if (!/^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(label) || label.includes('--')) {
    return reply(false, 'Use 3–32 characters: letters, numbers and single hyphens.');
  }
  if (STATIC_RESERVED_LABELS.has(label)) return reply(false, 'This name is reserved. Please choose another one.');
  if (!staticSiteDomains(env).includes(extension)) return reply(false, 'Please choose one of the available domains.');
  const host = `${label}.${extension}`;
  await ensureStaticSchema(env.DB);
  await ensurePhpSchema(env.DB);
  const taken =
    (await env.DB.prepare('SELECT 1 AS t FROM static_sites WHERE host = ?').bind(host).first()) ||
    (await env.DB.prepare('SELECT 1 AS t FROM php_sites WHERE host = ?').bind(host).first());
  return taken ? reply(false, `${host} is already taken.`) : reply(true, `${host} is available!`);
}

function siteWelcomeHtml(host, kind = 'static') {
  const main = `https://${STATIC_MAIN_ROOT}`;
  const site = escapeHtml(host);
  const isPhp = kind === 'php';
  const folder = isPhp ? '/public_html' : '/ (website root)';
  const steps = isPhp
    ? [
        ['Open your website folder', `Your files live in <strong>/public_html</strong>. Open it with the File Manager in your dashboard or connect by FTP.`],
        ['Upload your home page', `Upload a file named <strong>index.php</strong> or <strong>index.html</strong>. An index.php is shown before this page automatically.`],
        ['Replace this page', `This page is the file <strong>index.html</strong>. Upload your own index.html over it, or delete it when your site is ready.`],
      ]
    : [
        ['Open the File Manager', `In your dashboard, open <strong>File Manager</strong> and choose <strong>${site}</strong>.`],
        ['Upload your website', `Upload <strong>index.html</strong> with your CSS, JavaScript and images. React, Vue or Angular? Upload the files of your build folder.`],
        ['Replace this page', `This page is the file <strong>index.html</strong>. Uploading your own index.html replaces it instantly.`],
      ];
  const ways = isPhp
    ? [
        PHP_WORDPRESS_INSTALL_ENABLED
          ? ['WordPress in 1 click', 'Install WordPress from your dashboard in about a minute: blogs, business sites and online stores, with free SSL.', `${main}/dashboard/hosting/`, 'Install WordPress']
          : ['Connect by FTP', 'Use FileZilla or any FTP app with the login from your dashboard to upload big websites quickly.', `${main}/dashboard/hosting/`, 'Get FTP login'],
        ['Upload your own site', 'Move an existing website or build your own with PHP 8.4 and MySQL. Upload with the File Manager or FTP.', `${main}/dashboard/file-manager/`, 'Open File Manager'],
        ['Create a database', 'Create a MySQL database for your PHP app and manage it with phpMyAdmin.', `${main}/dashboard/databases/`, 'MySQL Databases'],
      ]
    : [
        ['HTML, CSS & JavaScript', 'Upload a hand-made website, portfolio or landing page. It is served fast over our global network with free SSL.', `${main}/dashboard/file-manager/`, 'Upload files'],
        ['React, Vue, Angular & more', 'Build your app on your computer, then upload the files of the build or dist folder. Single page apps work too.', `${main}/dashboard/file-manager/`, 'Open File Manager'],
        ['Need PHP or WordPress?', 'Create a PHP & WordPress website for dynamic sites, databases and 1-click WordPress.', `${main}/dashboard/domains/`, 'Create a PHP site'],
      ];
  const logo =
    '<svg width="34" height="34" viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="g" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#4F46E5"/><stop offset="55%" stop-color="#2563EB"/><stop offset="100%" stop-color="#06B6D4"/></linearGradient></defs><rect width="64" height="64" rx="16" fill="url(#g)"/><path d="M20 22C20 18.7 22.7 16 26 16H44C45.7 16 47 17.3 47 19C47 20.7 45.7 22 44 22H26V29H40C41.7 29 43 30.3 43 32C43 33.7 41.7 35 40 35H26V45C26 46.7 24.7 48 23 48C21.3 48 20 46.7 20 45V22Z" fill="#fff"/><circle cx="44" cy="43" r="5" fill="#10B981" stroke="#fff" stroke-width="2.5"/></svg>';
  const art = `<svg viewBox="0 0 360 260" role="img" aria-label="Website ready illustration"><defs><linearGradient id="w" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e0e7ff"/></linearGradient><linearGradient id="b" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#4f46e5"/><stop offset="1" stop-color="#06b6d4"/></linearGradient></defs><circle cx="290" cy="50" r="38" fill="#a5f3fc" opacity=".35"/><circle cx="60" cy="210" r="46" fill="#c7d2fe" opacity=".45"/><rect x="40" y="30" width="270" height="190" rx="18" fill="url(#w)" stroke="#c7d2fe" stroke-width="2"/><rect x="40" y="30" width="270" height="34" rx="18" fill="#eef2ff"/><circle cx="64" cy="47" r="5" fill="#f87171"/><circle cx="80" cy="47" r="5" fill="#fbbf24"/><circle cx="96" cy="47" r="5" fill="#34d399"/><rect x="118" y="40" width="160" height="14" rx="7" fill="#fff" stroke="#c7d2fe"/><rect x="66" y="86" width="120" height="14" rx="7" fill="url(#b)"/><rect x="66" y="112" width="200" height="9" rx="4.5" fill="#cbd5e1"/><rect x="66" y="130" width="170" height="9" rx="4.5" fill="#cbd5e1"/><rect x="66" y="160" width="80" height="28" rx="10" fill="url(#b)"/><circle cx="270" cy="182" r="30" fill="#10b981"/><path d="M256 182l10 10 19-20" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${site} is ready | Free Hosting Hub</title>
<meta name="description" content="This website is hosted free on Free Hosting Hub and is ready to be set up.">
<style>
:root{--ink:#0f172a;--muted:#475569;--line:#e2e8f0;--brand:#4f46e5;--brand2:#2563eb;--soft:#eef2ff;--bg:#f8fafc}
*{box-sizing:border-box}body{margin:0;font-family:"Segoe UI",Inter,ui-sans-serif,system-ui,-apple-system,Roboto,Arial,sans-serif;color:var(--ink);background:var(--bg);line-height:1.6;-webkit-font-smoothing:antialiased}
a{color:inherit}.wrap{max-width:1120px;margin:0 auto;padding:0 22px}
header{background:#fff;border-bottom:1px solid var(--line)}header .wrap{height:68px;display:flex;align-items:center;justify-content:space-between;gap:12px}
.brand{display:flex;align-items:center;gap:10px;text-decoration:none;font-weight:800;font-size:18px;letter-spacing:-.02em}
.top-link{font-size:14px;font-weight:700;color:var(--brand);text-decoration:none}
.hero{background:radial-gradient(900px 380px at 0% 0%,rgba(79,70,229,.14),transparent),radial-gradient(700px 320px at 100% 10%,rgba(6,182,212,.14),transparent)}
.hero .wrap{display:grid;grid-template-columns:1.05fr .95fr;gap:40px;align-items:center;padding:64px 22px 56px}
.badge{display:inline-flex;align-items:center;gap:8px;background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;font-weight:700;font-size:13px;padding:6px 12px;border-radius:999px}
.dot{width:8px;height:8px;border-radius:50%;background:#10b981;box-shadow:0 0 0 4px rgba(16,185,129,.18)}
h1{font-size:clamp(34px,5vw,54px);line-height:1.08;letter-spacing:-.035em;margin:16px 0 14px}
.grad{background:linear-gradient(90deg,var(--brand),#06b6d4);-webkit-background-clip:text;background-clip:text;color:transparent}
.lead{font-size:18px;color:var(--muted);margin:0 0 10px}.host{display:inline-block;margin:6px 0 22px;font-weight:800;background:#fff;border:1px solid var(--line);border-radius:12px;padding:8px 14px;word-break:break-all}
.path{background:var(--soft);color:var(--brand);border-radius:6px;padding:1px 6px;font-weight:700}
.actions{display:flex;flex-wrap:wrap;gap:12px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;font-weight:700;font-size:15px;padding:13px 20px;border-radius:14px;text-decoration:none;transition:transform .15s,box-shadow .15s}
.btn:hover{transform:translateY(-1px)}.primary{color:#fff;background:linear-gradient(135deg,var(--brand),var(--brand2));box-shadow:0 12px 28px -12px rgba(79,70,229,.7)}
.ghost{background:#fff;border:1px solid var(--line)}
.art svg{width:100%;height:auto;filter:drop-shadow(0 24px 40px rgba(30,41,59,.14))}
section.block{padding:58px 0}.title{text-align:center;font-size:clamp(24px,3vw,32px);letter-spacing:-.02em;margin:0 0 8px}.sub{text-align:center;color:var(--muted);margin:0 auto 32px;max-width:620px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}
.card{background:#fff;border:1px solid var(--line);border-radius:20px;padding:24px;display:flex;flex-direction:column;gap:10px}
.num{width:40px;height:40px;border-radius:12px;background:linear-gradient(135deg,var(--brand),#06b6d4);color:#fff;font-weight:800;display:flex;align-items:center;justify-content:center}
.card h3{margin:4px 0 0;font-size:19px}.card p{margin:0;color:var(--muted);font-size:15px}.card .btn{margin-top:auto;font-size:14px;padding:11px 16px}
.steps{background:#fff;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
footer{background:#0b1120;color:#94a3b8;padding:40px 0;font-size:14px}footer .wrap{display:flex;flex-wrap:wrap;gap:18px 32px;align-items:center;justify-content:space-between}
footer .brand{color:#fff}footer nav{display:flex;flex-wrap:wrap;gap:10px 22px}footer a{color:#cbd5e1;text-decoration:none}footer a:hover{color:#fff}
.promo{width:100%;border-top:1px solid #1e293b;padding-top:18px;display:flex;flex-wrap:wrap;gap:10px 20px;justify-content:space-between}
.promo a{color:#a5b4fc;font-weight:700}
@media(max-width:900px){.hero .wrap{grid-template-columns:1fr;padding-top:44px}.art{max-width:440px;margin:0 auto}.grid{grid-template-columns:1fr}}
</style>
</head>
<body>
<header><div class="wrap">
<a class="brand" href="${main}/" rel="nofollow">${logo}<span>Free Hosting Hub</span></a>
<a class="top-link" href="${main}/dashboard/hosting/" rel="nofollow">Dashboard →</a>
</div></header>
<main>
<section class="hero"><div class="wrap">
<div>
<span class="badge"><span class="dot"></span> Live with free SSL</span>
<h1>Your website<br><span class="grad">is ready!</span></h1>
<p class="lead">${isPhp ? `This page is loaded from the folder <span class="path">${escapeHtml(folder)}</span> of your Free Hosting Hub PHP &amp; WordPress website.` : 'This page is the file <span class="path">index.html</span> in the main folder of your Free Hosting Hub website.'} You are ready to set up your site!</p>
<span class="host">https://${site}</span>
<div class="actions">
<a class="btn primary" href="${main}/dashboard/${isPhp ? 'hosting' : 'file-manager'}/" rel="nofollow">${isPhp ? 'Open your dashboard' : 'Upload your website'}</a>
<a class="btn ghost" href="${main}/blogs/" rel="nofollow">Getting started guides</a>
</div>
</div>
<div class="art">${art}</div>
</div></section>
<section class="block steps"><div class="wrap">
<h2 class="title">Set up your website in 3 steps</h2>
<p class="sub">Replace this page with your own website in a few minutes.</p>
<div class="grid">${steps.map(([t, d], i) => `<div class="card"><span class="num">${i + 1}</span><h3>${t}</h3><p>${d}</p></div>`).join('')}</div>
</div></section>
<section class="block"><div class="wrap">
<h2 class="title">How to build your website</h2>
<p class="sub">Choose the way that suits you best.</p>
<div class="grid">${ways.map(([t, d, href, label]) => `<div class="card"><h3>${t}</h3><p>${d}</p><a class="btn primary" href="${href}" rel="nofollow">${label}</a></div>`).join('')}</div>
</div></section>
</main>
<footer><div class="wrap">
<a class="brand" href="${main}/" rel="nofollow">${logo}<span>Free Hosting Hub</span></a>
<nav><a href="${main}/dashboard/" rel="nofollow">Client Area</a><a href="${main}/blogs/" rel="nofollow">Guides</a><a href="${main}/contact/" rel="nofollow">Support</a><a href="${main}/abuse/" rel="nofollow">Report abuse</a></nav>
<div class="promo"><a href="${main}/" rel="nofollow">Create your own free website with Free Hosting Hub →</a><span>© ${new Date().getUTCFullYear()} Free Hosting Hub</span></div>
</div></footer>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Billing: paid plans for websites, controlled from the admin console (setup host → Payments).
//   Gateways: Cashfree (India: UPI, cards, net banking, wallets; INR) and PayPal (international; USD).
//   Model: each purchase is a subscription with N website slots (admin sets N per plan; 1 = per-website plan),
//   paid for 1 or 12 months at a time (no automatic debit). Expired subscriptions are suspended after the grace days.
// Security:
//   - prices always come from the server settings, never from the browser;
//   - a payment counts only after the server confirms it with the gateway (Cashfree order API / signed webhook,
//     PayPal server-side capture) and the amount + currency match the order;
//   - every order is fulfilled once (status moves created → paid → fulfilled in single SQL updates);
//   - gateway secrets are stored encrypted and never sent to the browser;
//   - signed-in, verified users only; rate limits; optional Turnstile; admin APIs on the setup host only.
// ---------------------------------------------------------------------------

const BILLING_KV_KEY = 'billing_settings';
const BILLING_PERIODS = [1, 12];
const BILLING_GATEWAYS = ['cashfree', 'razorpay', 'upi', 'paypal'];
const UPI_VPA_RE = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/;
const CASHFREE_API_VERSION = '2025-01-01';
let billingSchemaReady = false;

const BILLING_DEFAULTS = {
  enabled: false,
  graceDays: 7,
  plans: {
    starter: { enabled: true, name: 'Starter', sites: 3, diskMb: 10240, databases: 5, inr: { 1: 49, 12: 499 }, usd: { 1: 1.99, 12: 19.99 } },
    pro: { enabled: true, name: 'Pro', sites: 10, diskMb: 30720, databases: 20, inr: { 1: 99, 12: 999 }, usd: { 1: 3.99, 12: 39.99 } },
  },
  gateways: {
    cashfree: { enabled: false, mode: 'sandbox', appId: '', secretEnc: '' },
    paypal: { enabled: false, mode: 'sandbox', clientId: '', secretEnc: '' },
    razorpay: { enabled: false, keyId: '', secretEnc: '', webhookSecretEnc: '' },
    upi: { enabled: false, vpa: '', payeeName: '', note: '' },
  },
};

async function ensureBillingSchema(db) {
  if (billingSchemaReady) return;
  await db.batch([
    db.prepare(
      "CREATE TABLE IF NOT EXISTS billing_orders (id TEXT PRIMARY KEY, email TEXT NOT NULL, kind TEXT NOT NULL, plan TEXT NOT NULL, months INTEGER NOT NULL, gateway TEXT NOT NULL, currency TEXT NOT NULL, amount TEXT NOT NULL, host TEXT NOT NULL DEFAULT '', subscription_id TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'created', gateway_order_id TEXT NOT NULL DEFAULT '', payment_ref TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, paid_at TEXT NOT NULL DEFAULT '')",
    ),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_billing_orders_email ON billing_orders (email)'),
    db.prepare(
      "CREATE TABLE IF NOT EXISTS billing_subscriptions (id TEXT PRIMARY KEY, email TEXT NOT NULL, plan TEXT NOT NULL, sites_allowed INTEGER NOT NULL, disk_mb INTEGER NOT NULL, databases INTEGER NOT NULL, starts_at TEXT NOT NULL, expires_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', order_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    ),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_billing_subs_email ON billing_subscriptions (email)'),
  ]);
  for (const col of ["plan TEXT NOT NULL DEFAULT 'free'", "subscription_id TEXT NOT NULL DEFAULT ''"]) {
    try {
      await db.prepare(`ALTER TABLE php_sites ADD COLUMN ${col}`).run();
    } catch {
      // Column already exists
    }
  }
  try {
    await db.prepare("ALTER TABLE billing_orders ADD COLUMN gateway_payment_id TEXT NOT NULL DEFAULT ''").run();
  } catch {
    // Column already exists
  }
  billingSchemaReady = true;
}

function billingNum(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

/** Settings merged over the defaults and sanitised (secrets stay encrypted). */
async function loadBillingSettings(db) {
  let saved = {};
  try {
    saved = (await getKvJson(db, BILLING_KV_KEY)) || {};
  } catch {
    saved = {};
  }
  const plans = {};
  for (const [id, def] of Object.entries(BILLING_DEFAULTS.plans)) {
    const p = (saved.plans && saved.plans[id]) || {};
    const price = (src, dft, max) => ({ 1: billingNum(src?.[1], 0, max, dft[1]), 12: billingNum(src?.[12], 0, max * 12, dft[12]) });
    plans[id] = {
      enabled: p.enabled === undefined ? def.enabled : Boolean(p.enabled),
      name: String(p.name || def.name).slice(0, 40),
      sites: Math.floor(billingNum(p.sites, 1, 100, def.sites)),
      diskMb: Math.floor(billingNum(p.diskMb, 512, 204800, def.diskMb)),
      databases: Math.floor(billingNum(p.databases, 1, 100, def.databases)),
      inr: price(p.inr, def.inr, 100000),
      usd: price(p.usd, def.usd, 2000),
    };
  }
  const g = saved.gateways || {};
  return {
    enabled: Boolean(saved.enabled),
    graceDays: Math.floor(billingNum(saved.graceDays, 0, 60, BILLING_DEFAULTS.graceDays)),
    plans,
    gateways: {
      cashfree: {
        enabled: Boolean(g.cashfree?.enabled),
        mode: g.cashfree?.mode === 'production' ? 'production' : 'sandbox',
        appId: String(g.cashfree?.appId || ''),
        secretEnc: String(g.cashfree?.secretEnc || ''),
      },
      paypal: {
        enabled: Boolean(g.paypal?.enabled),
        mode: g.paypal?.mode === 'live' ? 'live' : 'sandbox',
        clientId: String(g.paypal?.clientId || ''),
        secretEnc: String(g.paypal?.secretEnc || ''),
      },
      razorpay: {
        enabled: Boolean(g.razorpay?.enabled),
        keyId: String(g.razorpay?.keyId || ''),
        secretEnc: String(g.razorpay?.secretEnc || ''),
        webhookSecretEnc: String(g.razorpay?.webhookSecretEnc || ''),
      },
      upi: {
        enabled: Boolean(g.upi?.enabled),
        vpa: String(g.upi?.vpa || ''),
        payeeName: String(g.upi?.payeeName || ''),
        note: String(g.upi?.note || ''),
      },
    },
  };
}

/** Why a payment method is (not) usable — shown to the admin. */
function billingGatewayStatus(settings, id) {
  const gw = settings.gateways[id];
  if (!gw || !gw.enabled) return { ready: false, reason: 'Switched off' };
  if (id === 'cashfree') {
    if (!gw.appId) return { ready: false, reason: 'App ID missing' };
    if (!gw.secretEnc) return { ready: false, reason: 'Secret key missing' };
  } else if (id === 'paypal') {
    if (!gw.clientId) return { ready: false, reason: 'Client ID missing' };
    if (!gw.secretEnc) return { ready: false, reason: 'Secret missing' };
  } else if (id === 'razorpay') {
    if (!/^rzp_(test|live)_[A-Za-z0-9]{6,40}$/.test(gw.keyId)) return { ready: false, reason: 'Key ID missing or invalid (rzp_test_… / rzp_live_…)' };
    if (!gw.secretEnc) return { ready: false, reason: 'Key secret missing' };
  } else if (id === 'upi') {
    if (!UPI_VPA_RE.test(gw.vpa)) return { ready: false, reason: 'UPI ID missing or invalid' };
    if (!gw.payeeName) return { ready: false, reason: 'Payee name missing' };
  }
  return { ready: true, reason: '' };
}

function billingGatewayReady(settings, id) {
  return billingGatewayStatus(settings, id).ready;
}

function billingCurrency(gateway) {
  return gateway === 'paypal' ? 'USD' : 'INR';
}

async function razorpayRequest(env, settings, method, path, body) {
  const gw = settings.gateways.razorpay;
  const secret = await decryptSecretValue(env, gw.secretEnc);
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    method,
    headers: { authorization: `Basic ${btoa(`${gw.keyId}:${secret}`)}`, 'content-type': 'application/json', accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

async function hmacSha256(key, message, encoding) {
  const k = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, encoder.encode(message)));
  if (encoding === 'hex') return toHex(mac);
  let bin = '';
  for (const b of mac) bin += String.fromCharCode(b);
  return btoa(bin);
}

function billingPrice(settings, planId, months, currency) {
  const plan = settings.plans[planId];
  if (!plan || !plan.enabled || !BILLING_PERIODS.includes(months)) return null;
  const value = currency === 'INR' ? plan.inr[months] : plan.usd[months];
  if (!(value > 0)) return null;
  return currency === 'INR' ? String(Math.round(value)) : Number(value).toFixed(2);
}

function billingPackageName(planId) {
  return `fhh-${planId}`;
}

function billingAddMonths(fromIso, months) {
  const d = new Date(fromIso);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString();
}

// ---------------- gateways ----------------

function cashfreeBase(mode) {
  return mode === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
}

async function cashfreeRequest(env, settings, method, path, body, idempotencyKey) {
  const gw = settings.gateways.cashfree;
  const secret = await decryptSecretValue(env, gw.secretEnc);
  const headers = {
    'x-client-id': gw.appId,
    'x-client-secret': secret,
    'x-api-version': CASHFREE_API_VERSION,
    'content-type': 'application/json',
    accept: 'application/json',
  };
  if (idempotencyKey) headers['x-idempotency-key'] = idempotencyKey;
  const res = await fetch(`${cashfreeBase(gw.mode)}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

function paypalBase(mode) {
  return mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
}

async function paypalToken(env, settings) {
  const gw = settings.gateways.paypal;
  const secret = await decryptSecretValue(env, gw.secretEnc);
  const res = await fetch(`${paypalBase(gw.mode)}/v1/oauth2/token`, {
    method: 'POST',
    headers: { authorization: `Basic ${btoa(`${gw.clientId}:${secret}`)}`, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: 'grant_type=client_credentials',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error('PayPal sign-in failed. Check the PayPal client ID and secret.');
  return data.access_token;
}

async function paypalRequest(env, settings, method, path, body, requestId) {
  const token = await paypalToken(env, settings);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json', prefer: 'return=representation' };
  if (requestId) headers['paypal-request-id'] = requestId;
  const res = await fetch(`${paypalBase(settings.gateways.paypal.mode)}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

/** Asks the gateway whether the order is paid with the exact amount. Returns { paid, ref, pending, error }. */
async function billingConfirmWithGateway(env, settings, order) {
  if (order.gateway === 'cashfree') {
    const r = await cashfreeRequest(env, settings, 'GET', `/orders/${encodeURIComponent(order.id)}`);
    if (!r.ok) return { paid: false, pending: true, error: `Cashfree status check failed (${r.status}).` };
    const d = r.data || {};
    if (d.order_status !== 'PAID') return { paid: false, pending: d.order_status === 'ACTIVE', error: d.order_status === 'EXPIRED' ? 'Payment window expired.' : '' };
    const amountOk = Math.abs(Number(d.order_amount) - Number(order.amount)) < 0.005 && String(d.order_currency || 'INR').toUpperCase() === order.currency;
    if (!amountOk) return { paid: false, pending: false, error: 'Paid amount does not match the order.' };
    return { paid: true, ref: String(d.cf_order_id || order.id) };
  }
  if (order.gateway === 'paypal') {
    const pid = order.gateway_order_id;
    if (!pid) return { paid: false, pending: false, error: 'Missing PayPal order.' };
    let r = await paypalRequest(env, settings, 'GET', `/v2/checkout/orders/${encodeURIComponent(pid)}`);
    if (!r.ok) return { paid: false, pending: true, error: `PayPal status check failed (${r.status}).` };
    let d = r.data || {};
    if (d.status === 'APPROVED') {
      r = await paypalRequest(env, settings, 'POST', `/v2/checkout/orders/${encodeURIComponent(pid)}/capture`, {}, `capture-${order.id}`);
      d = r.data || {};
    }
    if (d.status !== 'COMPLETED') return { paid: false, pending: ['CREATED', 'SAVED', 'APPROVED', 'PAYER_ACTION_REQUIRED'].includes(d.status), error: '' };
    const unit = (d.purchase_units || [])[0] || {};
    const capture = ((unit.payments || {}).captures || [])[0] || {};
    const amount = capture.amount || unit.amount || {};
    const amountOk =
      capture.status === 'COMPLETED' &&
      Math.abs(Number(amount.value) - Number(order.amount)) < 0.005 &&
      String(amount.currency_code || '').toUpperCase() === order.currency &&
      (unit.custom_id === undefined || unit.custom_id === order.id);
    if (!amountOk) return { paid: false, pending: false, error: 'Paid amount does not match the order.' };
    return { paid: true, ref: String(capture.id || pid) };
  }
  if (order.gateway === 'razorpay') {
    const paymentId = order.gateway_payment_id;
    if (!paymentId) return { paid: false, pending: true, error: '' };
    let r = await razorpayRequest(env, settings, 'GET', `/payments/${encodeURIComponent(paymentId)}`);
    if (!r.ok) return { paid: false, pending: true, error: `Razorpay status check failed (${r.status}).` };
    let p = r.data || {};
    const paise = Math.round(Number(order.amount) * 100);
    if (p.order_id !== order.gateway_order_id) return { paid: false, pending: false, error: 'Payment does not belong to this order.' };
    if (p.status === 'authorized') {
      r = await razorpayRequest(env, settings, 'POST', `/payments/${encodeURIComponent(paymentId)}/capture`, { amount: paise, currency: 'INR' });
      p = r.data || {};
    }
    if (p.status !== 'captured') return { paid: false, pending: p.status === 'created' || p.status === 'authorized', error: p.status === 'failed' ? 'Payment failed.' : '' };
    if (Number(p.amount) !== paise || String(p.currency || '').toUpperCase() !== 'INR' || p.order_id !== order.gateway_order_id) {
      return { paid: false, pending: false, error: 'Paid amount does not match the order.' };
    }
    return { paid: true, ref: String(p.id) };
  }
  if (order.gateway === 'upi') {
    // Direct UPI has no gateway to ask: the admin approves it after checking the bank account.
    return { paid: false, pending: true, error: '' };
  }
  return { paid: false, pending: false, error: 'Unknown payment method.' };
}

// ---------------- websites for paid plans ----------------

/** Creates a PHP website on the hosting server for a paid subscription (same steps as the free create). */
async function billingProvisionSite(env, settings, email, host, subscription) {
  const db = env.DB;
  await ensureStaticSchema(db);
  await ensurePhpSchema(db);
  if (await db.prepare('SELECT 1 AS t FROM static_sites WHERE host = ?').bind(host).first()) throw new Error(`${host} is already taken.`);
  const node = await pickPhpNode(env);
  if (!node) throw new Error('No hosting server has free space right now.');
  const pkg = billingPackageName(subscription.plan);
  await nodeApiCall(env, node, 'ensure_package', { name: pkg, diskMb: Number(subscription.disk_mb), databases: Number(subscription.databases) });
  const id = newId('php');
  const now = new Date().toISOString();
  let hestiaUser = randomHestiaUser();
  let inserted = null;
  for (let i = 0; i < 3 && !inserted; i += 1) {
    try {
      inserted = await db
        .prepare(
          "INSERT INTO php_sites (id, email, node_id, hestia_user, host, status, plan, subscription_id, created_at, updated_at) SELECT ?, ?, ?, ?, ?, 'creating', ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM php_sites WHERE subscription_id = ? AND status != 'failed') < ?",
        )
        .bind(id, email, node.id, hestiaUser, host, subscription.plan, subscription.id, now, now, subscription.id, Number(subscription.sites_allowed))
        .run();
    } catch (err) {
      const msg = String(err?.message || err);
      if (/php_sites\.host/i.test(msg)) throw new Error(`${host} is already taken.`);
      if (/hestia_user/i.test(msg)) {
        hestiaUser = randomHestiaUser();
        continue;
      }
      throw err;
    }
  }
  if (!inserted?.meta?.changes) throw new Error('All websites of this plan are already in use.');
  const ftpPassword = randomPhpPassword();
  let created;
  try {
    created = await nodeApiCall(env, node, 'create_site', { user: hestiaUser, password: randomPhpPassword(24), ftpPassword, ftpSuffix: randomFtpSuffix(), domain: host, package: pkg });
  } catch (err) {
    await db.prepare('DELETE FROM php_sites WHERE id = ?').bind(id).run();
    throw err;
  }
  let record;
  try {
    record = await cfDnsRequest(env, 'POST', '', { type: 'A', name: host, content: node.ip, proxied: true, ttl: 1, comment: 'fhh php site (paid)' });
  } catch (err) {
    await nodeApiCall(env, node, 'delete', { user: hestiaUser }).catch(() => null);
    await db.prepare('DELETE FROM php_sites WHERE id = ?').bind(id).run();
    throw err;
  }
  await db
    .prepare("UPDATE php_sites SET status = 'active', ftp_user = ?, ftp_pass_enc = ?, cf_record_id = ?, updated_at = ? WHERE id = ?")
    .bind(String(created.ftpUser || `${hestiaUser}_ftp`), await encryptSecretValue(env, ftpPassword), String(record.id || ''), new Date().toISOString(), id)
    .run();
  try {
    await nodeApiCall(env, node, 'fs', {
      user: hestiaUser,
      domain: host,
      action: 'write',
      args: { path: 'index.html', content: fmBase64Encode(encoder.encode(siteWelcomeHtml(host, 'php'))) },
    });
  } catch {
    // Keep the default page
  }
  const row = await db.prepare('SELECT * FROM php_sites WHERE id = ?').bind(id).first();
  await sendHostingWelcomeEmail(env, email, {
    host,
    username: row?.ftp_user || `${hestiaUser}_ftp`,
    ftpHost: phpFtpHost(node),
    planName: settings.plans[subscription.plan]?.name || subscription.plan,
    storage: `${Math.round(Number(subscription.disk_mb) / 1024)} GB`,
    expiresAt: subscription.expires_at,
  });
  return { site: { ...publicPhpSite(row, node), plan: subscription.plan }, ftpPassword };
}

async function billingSetSubscriptionSites(env, subscriptionId, action) {
  const db = env.DB;
  const rows = await db.prepare("SELECT * FROM php_sites WHERE subscription_id = ? AND status IN ('active', 'suspended')").bind(subscriptionId).all();
  for (const row of rows.results || []) {
    const node = await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(row.node_id).first();
    if (!node) continue;
    try {
      await nodeApiCall(env, node, action === 'suspend' ? 'suspend' : 'unsuspend', { user: row.hestia_user });
      await db
        .prepare('UPDATE php_sites SET status = ?, status_reason = ?, updated_at = ? WHERE id = ?')
        .bind(action === 'suspend' ? 'suspended' : 'active', action === 'suspend' ? 'Plan expired. Renew it in Hosting Accounts.' : '', new Date().toISOString(), row.id)
        .run();
    } catch {
      // Retried by the next maintenance run
    }
  }
}

/** Marks a confirmed payment and delivers it once. Returns the updated order row (+ site for new websites). */
async function billingFulfill(env, settings, order, ref) {
  const db = env.DB;
  const now = new Date().toISOString();
  const won = await db
    .prepare("UPDATE billing_orders SET status = 'paid', payment_ref = ?, paid_at = ?, updated_at = ? WHERE id = ? AND status IN ('created', 'awaiting_approval')")
    .bind(String(ref || ''), now, now, order.id)
    .run();
  if (!won.meta?.changes) {
    return { order: await db.prepare('SELECT * FROM billing_orders WHERE id = ?').bind(order.id).first() };
  }
  try {
    if (order.kind === 'renew') {
      const sub = await db.prepare('SELECT * FROM billing_subscriptions WHERE id = ? AND email = ?').bind(order.subscription_id, order.email).first();
      if (!sub) throw new Error('Subscription not found.');
      const base = Date.parse(sub.expires_at) > Date.now() ? sub.expires_at : now;
      await db
        .prepare("UPDATE billing_subscriptions SET expires_at = ?, status = 'active', updated_at = ? WHERE id = ?")
        .bind(billingAddMonths(base, Number(order.months)), now, sub.id)
        .run();
      if (sub.status === 'suspended') await billingSetSubscriptionSites(env, sub.id, 'unsuspend');
      await db.prepare("UPDATE billing_orders SET status = 'fulfilled', updated_at = ? WHERE id = ?").bind(now, order.id).run();
      return { order: await db.prepare('SELECT * FROM billing_orders WHERE id = ?').bind(order.id).first() };
    }
    const plan = settings.plans[order.plan] || BILLING_DEFAULTS.plans[order.plan];
    const subId = order.subscription_id || newId('sub');
    if (!order.subscription_id) {
      await db
        .prepare(
          "INSERT INTO billing_subscriptions (id, email, plan, sites_allowed, disk_mb, databases, starts_at, expires_at, status, order_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)",
        )
        .bind(subId, order.email, order.plan, plan.sites, plan.diskMb, plan.databases, now, billingAddMonths(now, Number(order.months)), order.id, now, now)
        .run();
      await db.prepare('UPDATE billing_orders SET subscription_id = ?, updated_at = ? WHERE id = ?').bind(subId, now, order.id).run();
    }
    const sub = await db.prepare('SELECT * FROM billing_subscriptions WHERE id = ?').bind(subId).first();
    const made = await billingProvisionSite(env, settings, order.email, order.host, sub);
    await db.prepare("UPDATE billing_orders SET status = 'fulfilled', error = '', updated_at = ? WHERE id = ?").bind(new Date().toISOString(), order.id).run();
    return { order: await db.prepare('SELECT * FROM billing_orders WHERE id = ?').bind(order.id).first(), ...made };
  } catch (err) {
    // Paid, but the website could not be created: the plan stays active so the user (or the admin) can retry.
    await db
      .prepare("UPDATE billing_orders SET status = 'needs_attention', error = ?, updated_at = ? WHERE id = ?")
      .bind(String(err?.message || err).slice(0, 300), new Date().toISOString(), order.id)
      .run();
    return { order: await db.prepare('SELECT * FROM billing_orders WHERE id = ?').bind(order.id).first() };
  }
}

async function billingCheckAndFulfill(env, settings, order) {
  if (order.status !== 'created') return { order };
  const result = await billingConfirmWithGateway(env, settings, order);
  if (!result.paid) {
    if (!result.pending && result.error) {
      await env.DB.prepare("UPDATE billing_orders SET status = 'failed', error = ?, updated_at = ? WHERE id = ? AND status = 'created'")
        .bind(result.error, new Date().toISOString(), order.id)
        .run();
    }
    return { order: await env.DB.prepare('SELECT * FROM billing_orders WHERE id = ?').bind(order.id).first(), pending: result.pending, error: result.error };
  }
  return billingFulfill(env, settings, order, result.ref);
}

function publicOrder(o) {
  if (!o) return null;
  return {
    id: o.id,
    kind: o.kind,
    plan: o.plan,
    months: Number(o.months),
    gateway: o.gateway,
    currency: o.currency,
    amount: o.amount,
    host: o.host,
    status: o.status,
    error: o.status === 'needs_attention' || o.status === 'failed' ? o.error : '',
    createdAt: o.created_at,
  };
}

// ---------------- user API ----------------

async function handleBillingApi(request, env, url) {
  if (!env.DB) return jsonResponse({ ok: false, error: 'Database unavailable.' }, 503);
  const db = env.DB;
  await ensureD1Schema(db);
  await ensurePhpSchema(db);
  await ensureBillingSchema(db);
  const settings = await loadBillingSettings(db);

  // Cashfree payment webhook (server to server, signed with the Cashfree secret key).
  if (url.pathname === '/api/billing/webhook/cashfree') {
    if (request.method !== 'POST') return jsonResponse({ ok: false }, 405);
    const raw = await request.text();
    const ts = String(request.headers.get('x-webhook-timestamp') || '');
    const sig = String(request.headers.get('x-webhook-signature') || '');
    const gw = settings.gateways.cashfree;
    const secret = gw.secretEnc ? await decryptSecretValue(env, gw.secretEnc) : '';
    if (!secret || !ts || !sig || raw.length > 65536) return jsonResponse({ ok: false }, 401);
    const tsMs = ts.length > 11 ? Number(ts) : Number(ts) * 1000;
    if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 15 * 60 * 1000) return jsonResponse({ ok: false }, 401);
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(ts + raw)));
    let expected = '';
    for (const b of mac) expected += String.fromCharCode(b);
    expected = btoa(expected);
    if (expected.length !== sig.length || !timingSafeEqualStr(expected, sig)) return jsonResponse({ ok: false }, 401);
    let event = {};
    try {
      event = JSON.parse(raw);
    } catch {
      return jsonResponse({ ok: false }, 400);
    }
    const orderId = String(event?.data?.order?.order_id || '');
    const order = orderId ? await db.prepare("SELECT * FROM billing_orders WHERE id = ? AND gateway = 'cashfree'").bind(orderId).first() : null;
    if (order) await billingCheckAndFulfill(env, settings, order); // always re-checked with the Cashfree API
    return jsonResponse({ ok: true });
  }

  // Razorpay webhook (server to server, signed with the webhook secret set in the Razorpay dashboard).
  if (url.pathname === '/api/billing/webhook/razorpay') {
    if (request.method !== 'POST') return jsonResponse({ ok: false }, 405);
    const raw = await request.text();
    const sig = String(request.headers.get('x-razorpay-signature') || '');
    const gw = settings.gateways.razorpay;
    const whSecret = gw.webhookSecretEnc ? await decryptSecretValue(env, gw.webhookSecretEnc) : '';
    if (!whSecret || !sig || raw.length > 65536) return jsonResponse({ ok: false }, 401);
    const expected = await hmacSha256(whSecret, raw, 'hex');
    if (!timingSafeEqualStr(expected, sig)) return jsonResponse({ ok: false }, 401);
    let event = {};
    try {
      event = JSON.parse(raw);
    } catch {
      return jsonResponse({ ok: false }, 400);
    }
    const pay = event?.payload?.payment?.entity || {};
    const rzpOrderId = String(pay.order_id || event?.payload?.order?.entity?.id || '');
    const order = rzpOrderId ? await db.prepare("SELECT * FROM billing_orders WHERE gateway = 'razorpay' AND gateway_order_id = ?").bind(rzpOrderId).first() : null;
    if (order && order.status === 'created' && /^pay_[A-Za-z0-9]{6,40}$/.test(String(pay.id || ''))) {
      await db.prepare("UPDATE billing_orders SET gateway_payment_id = ?, updated_at = ? WHERE id = ? AND status = 'created'").bind(String(pay.id), new Date().toISOString(), order.id).run();
      await billingCheckAndFulfill(env, settings, { ...order, gateway_payment_id: String(pay.id) }); // re-checked with the Razorpay API
    }
    return jsonResponse({ ok: true });
  }

  const email = await requireStaticSiteUser(request, env);
  if (!email) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);

  const freeRows = await db.prepare("SELECT COUNT(*) AS n FROM php_sites WHERE email = ? AND status != 'failed' AND plan = 'free'").bind(email).first();
  const subsList = async () => {
    const rows = await db
      .prepare(
        "SELECT s.*, (SELECT COUNT(*) FROM php_sites p WHERE p.subscription_id = s.id AND p.status != 'failed') AS used FROM billing_subscriptions s WHERE s.email = ? AND s.status != 'cancelled' ORDER BY s.created_at DESC",
      )
      .bind(email)
      .all();
    return (rows.results || []).map((s) => ({
      id: s.id,
      plan: s.plan,
      planName: settings.plans[s.plan]?.name || s.plan,
      sitesAllowed: Number(s.sites_allowed),
      used: Number(s.used || 0),
      diskMb: Number(s.disk_mb),
      expiresAt: s.expires_at,
      status: s.status,
    }));
  };

  if (url.pathname === '/api/billing/config' && request.method === 'GET') {
    const gateways = [];
    if (billingGatewayReady(settings, 'cashfree')) {
      gateways.push({ id: 'cashfree', title: 'Cashfree', label: 'UPI, cards, net banking & wallets', region: 'India', currency: 'INR', mode: settings.gateways.cashfree.mode });
    }
    if (billingGatewayReady(settings, 'razorpay')) {
      gateways.push({ id: 'razorpay', title: 'Razorpay', label: 'UPI, cards, net banking & wallets', region: 'India', currency: 'INR', mode: settings.gateways.razorpay.keyId.startsWith('rzp_live_') ? 'live' : 'test' });
    }
    if (billingGatewayReady(settings, 'upi')) {
      gateways.push({ id: 'upi', title: 'UPI (scan & pay)', label: 'Any UPI app · confirmed by our team', region: 'India', currency: 'INR', mode: 'manual' });
    }
    if (billingGatewayReady(settings, 'paypal')) {
      gateways.push({ id: 'paypal', label: 'PayPal & international cards', region: 'International', currency: 'USD', mode: settings.gateways.paypal.mode });
    }
    const siteSettings = (await getKvJson(db, 'site_settings').catch(() => null)) || {};
    return jsonResponse({
      ok: true,
      enabled: settings.enabled && gateways.length > 0,
      gateways,
      plans: Object.entries(settings.plans)
        .filter(([, p]) => p.enabled)
        .map(([id, p]) => ({ id, name: p.name, sites: p.sites, diskMb: p.diskMb, databases: p.databases, prices: { INR: p.inr, USD: p.usd } })),
      periods: BILLING_PERIODS,
      freeUsed: Number(freeRows?.n || 0),
      freeMax: phpMaxSites(env),
      subscriptions: await subsList(),
      turnstileSiteKey: turnstileRequired(env, siteSettings) ? String(siteSettings.turnstileSiteKey) : '',
    });
  }

  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Not found' }, 404);
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  const checkHost = async (label, extension) => {
    if (!/^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(label) || label.includes('--')) return { error: 'Name must be 3–32 characters: letters, numbers and single hyphens.' };
    if (STATIC_RESERVED_LABELS.has(label)) return { error: 'This name is reserved. Please choose another one.' };
    if (!staticSiteDomains(env).includes(extension)) return { error: 'Please choose one of the available domains.' };
    const host = `${label}.${extension}`;
    await ensureStaticSchema(db);
    const taken =
      (await db.prepare('SELECT 1 AS t FROM static_sites WHERE host = ?').bind(host).first()) ||
      (await db.prepare('SELECT 1 AS t FROM php_sites WHERE host = ?').bind(host).first()) ||
      (await db
        .prepare("SELECT 1 AS t FROM billing_orders WHERE host = ? AND email != ? AND (status = 'awaiting_approval' OR (status IN ('created', 'paid') AND created_at > ?))")
        .bind(host, email, new Date(Date.now() - 3600 * 1000).toISOString())
        .first());
    return taken ? { error: `${host} is already taken.` } : { host };
  };

  if (url.pathname === '/api/billing/checkout') {
    const limited = await enforceRateLimits(db, [
      { bucket: `billing:checkout:${email}`, limit: 15, windowSeconds: 3600 },
      { bucket: `billing:checkout:ip:${getClientIp(request) || 'unknown'}`, limit: 30, windowSeconds: 3600 },
    ]);
    if (limited) return limited;
    if (!settings.enabled) return jsonResponse({ ok: false, error: 'Online payments are not available right now.' }, 503);
    const siteSettings = (await getKvJson(db, 'site_settings').catch(() => null)) || {};
    if (!(await verifyTurnstile(env, siteSettings, body.turnstileToken, getClientIp(request)))) {
      return jsonResponse({ ok: false, error: 'Please complete the security check and try again.' }, 400);
    }
    const gateway = String(body.gateway || '');
    if (!BILLING_GATEWAYS.includes(gateway) || !billingGatewayReady(settings, gateway)) return jsonResponse({ ok: false, error: 'Please choose a payment method.' }, 400);
    const months = Number(body.months);
    const currency = billingCurrency(gateway);
    let kind = 'new';
    let planId = String(body.plan || '');
    let host = '';
    let subscriptionId = '';
    if (body.renewSubscriptionId) {
      const sub = await db.prepare("SELECT * FROM billing_subscriptions WHERE id = ? AND email = ? AND status != 'cancelled'").bind(String(body.renewSubscriptionId), email).first();
      if (!sub) return jsonResponse({ ok: false, error: 'Plan not found.' }, 404);
      kind = 'renew';
      planId = sub.plan;
      subscriptionId = sub.id;
    } else {
      const checked = await checkHost(String(body.subdomain || '').trim().toLowerCase(), String(body.extension || '').trim().toLowerCase());
      if (checked.error) return jsonResponse({ ok: false, error: checked.error }, 400);
      host = checked.host;
    }
    const amount = billingPrice(settings, planId, months, currency);
    if (!amount) return jsonResponse({ ok: false, error: 'This plan or billing period is not available.' }, 400);
    let phone = String(body.phone || '').replace(/[\s-]/g, '');
    if (gateway === 'cashfree') {
      phone = phone.replace(/^\+?91/, '');
      if (!/^[6-9]\d{9}$/.test(phone)) return jsonResponse({ ok: false, error: 'Please enter a valid 10-digit Indian mobile number.' }, 400);
    }
    const id = `fhh_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
    const now = new Date().toISOString();
    await db
      .prepare(
        "INSERT INTO billing_orders (id, email, kind, plan, months, gateway, currency, amount, host, subscription_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'created', ?, ?)",
      )
      .bind(id, email, kind, planId, months, gateway, currency, amount, host, subscriptionId, now, now)
      .run();
    const returnUrl = `https://${STATIC_MAIN_ROOT}/dashboard/domains/?payment=return&order=${id}`;
    const planName = settings.plans[planId]?.name || planId;
    try {
      if (gateway === 'razorpay') {
        const paise = Math.round(Number(amount) * 100);
        const r = await razorpayRequest(env, settings, 'POST', '/orders', { amount: paise, currency: 'INR', receipt: id, notes: { fhh_order: id, plan: planId, months: String(months) } });
        if (!r.ok || !r.data?.id) throw new Error(r.data?.error?.description || `Razorpay error (${r.status}).`);
        await db.prepare('UPDATE billing_orders SET gateway_order_id = ?, updated_at = ? WHERE id = ?').bind(String(r.data.id), now, id).run();
        return jsonResponse({
          ok: true,
          orderId: id,
          gateway,
          keyId: settings.gateways.razorpay.keyId,
          razorpayOrderId: r.data.id,
          amount: paise,
          currency: 'INR',
          name: BLOG_SITE_NAME,
          description: `${planName} plan, ${months} month${months > 1 ? 's' : ''}`,
          prefill: { email, contact: phone ? `+91${phone}` : '' },
        });
      }
      if (gateway === 'upi') {
        const upi = settings.gateways.upi;
        const params = new URLSearchParams({ pa: upi.vpa, pn: upi.payeeName.slice(0, 50), am: Number(amount).toFixed(2), cu: 'INR', tn: `FHH ${id.slice(-10)}` });
        return jsonResponse({
          ok: true,
          orderId: id,
          gateway,
          upi: { vpa: upi.vpa, payeeName: upi.payeeName, note: upi.note, amount, reference: id.slice(-10).toUpperCase(), uri: `upi://pay?${params.toString()}` },
        });
      }
      if (gateway === 'cashfree') {
        const customerId = `c${(await blogHash(email)).slice(0, 30)}`;
        const r = await cashfreeRequest(
          env,
          settings,
          'POST',
          '/orders',
          {
            order_id: id,
            order_amount: Number(amount),
            order_currency: 'INR',
            customer_details: { customer_id: customerId, customer_email: email, customer_phone: phone },
            order_meta: { return_url: returnUrl, notify_url: `https://${STATIC_MAIN_ROOT}/api/billing/webhook/cashfree` },
            order_note: `${planName} plan, ${months} month${months > 1 ? 's' : ''}`,
          },
          id,
        );
        if (!r.ok || !r.data?.payment_session_id) throw new Error(r.data?.message || `Cashfree error (${r.status}).`);
        await db.prepare('UPDATE billing_orders SET gateway_order_id = ?, updated_at = ? WHERE id = ?').bind(String(r.data.cf_order_id || ''), now, id).run();
        return jsonResponse({ ok: true, orderId: id, gateway, paymentSessionId: r.data.payment_session_id, mode: settings.gateways.cashfree.mode });
      }
      const r = await paypalRequest(
        env,
        settings,
        'POST',
        '/v2/checkout/orders',
        {
          intent: 'CAPTURE',
          purchase_units: [
            { reference_id: id, custom_id: id, description: `${planName} plan, ${months} month${months > 1 ? 's' : ''}`, amount: { currency_code: 'USD', value: amount } },
          ],
          payment_source: {
            paypal: {
              experience_context: {
                brand_name: BLOG_SITE_NAME,
                user_action: 'PAY_NOW',
                shipping_preference: 'NO_SHIPPING',
                return_url: returnUrl,
                cancel_url: `${returnUrl}&cancelled=1`,
              },
            },
          },
        },
        id,
      );
      const approve = (r.data?.links || []).find((l) => l.rel === 'payer-action' || l.rel === 'approve');
      if (!r.ok || !r.data?.id || !approve?.href) throw new Error(r.data?.message || `PayPal error (${r.status}).`);
      await db.prepare('UPDATE billing_orders SET gateway_order_id = ?, updated_at = ? WHERE id = ?').bind(String(r.data.id), now, id).run();
      return jsonResponse({ ok: true, orderId: id, gateway, approveUrl: approve.href });
    } catch (err) {
      await db.prepare("UPDATE billing_orders SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").bind(String(err?.message || err).slice(0, 300), now, id).run();
      return jsonResponse({ ok: false, error: 'Could not start the payment. Please try again or choose another payment method.' }, 502);
    }
  }

  if (url.pathname === '/api/billing/verify') {
    const limited = await enforceRateLimits(db, [{ bucket: `billing:verify:${email}`, limit: 120, windowSeconds: 3600 }]);
    if (limited) return limited;
    let order = await db.prepare('SELECT * FROM billing_orders WHERE id = ? AND email = ?').bind(String(body.orderId || ''), email).first();
    if (!order) return jsonResponse({ ok: false, error: 'Order not found.' }, 404);
    // Razorpay Checkout returns payment id + signature: the signature must match our own Razorpay order id.
    if (order.gateway === 'razorpay' && order.status === 'created' && body.razorpay) {
      const paymentId = String(body.razorpay.paymentId || '');
      const signature = String(body.razorpay.signature || '');
      const secret = await decryptSecretValue(env, settings.gateways.razorpay.secretEnc);
      const expected = secret && /^pay_[A-Za-z0-9]{6,40}$/.test(paymentId) ? await hmacSha256(secret, `${order.gateway_order_id}|${paymentId}`, 'hex') : '';
      if (!expected || !timingSafeEqualStr(expected, signature)) return jsonResponse({ ok: false, error: 'Payment could not be verified.' }, 400);
      await db.prepare("UPDATE billing_orders SET gateway_payment_id = ?, updated_at = ? WHERE id = ? AND status = 'created'").bind(paymentId, new Date().toISOString(), order.id).run();
      order = { ...order, gateway_payment_id: paymentId };
    }
    const result = order.status === 'created' ? await billingCheckAndFulfill(env, settings, order) : { order };
    const site = result.site
      ? result.site
      : result.order?.host
        ? await db.prepare('SELECT * FROM php_sites WHERE host = ? AND email = ?').bind(result.order.host, email).first().then(async (row) => (row ? { ...publicPhpSite(row, await db.prepare('SELECT * FROM nodes WHERE id = ?').bind(row.node_id).first()), plan: row.plan } : null))
        : null;
    return jsonResponse({ ok: true, order: publicOrder(result.order), pending: Boolean(result.pending), site, ftpPassword: result.ftpPassword || '' });
  }

  if (url.pathname === '/api/billing/upi-submit') {
    const limited = await enforceRateLimits(db, [{ bucket: `billing:upi:${email}`, limit: 10, windowSeconds: 3600 }]);
    if (limited) return limited;
    const order = await db.prepare("SELECT * FROM billing_orders WHERE id = ? AND email = ? AND gateway = 'upi'").bind(String(body.orderId || ''), email).first();
    if (!order) return jsonResponse({ ok: false, error: 'Order not found.' }, 404);
    if (order.status !== 'created') return jsonResponse({ ok: false, error: 'This payment was already submitted.' }, 400);
    const utr = String(body.utr || '').replace(/\s/g, '');
    if (!/^\d{12}$/.test(utr)) return jsonResponse({ ok: false, error: 'Enter the 12-digit UPI reference number (UTR) from your UPI app.' }, 400);
    const used = await db.prepare("SELECT 1 AS t FROM billing_orders WHERE payment_ref = ? AND status != 'failed'").bind(`UTR:${utr}`).first();
    if (used) return jsonResponse({ ok: false, error: 'This UPI reference number was already used.' }, 400);
    await db
      .prepare("UPDATE billing_orders SET status = 'awaiting_approval', payment_ref = ?, updated_at = ? WHERE id = ? AND status = 'created'")
      .bind(`UTR:${utr}`, new Date().toISOString(), order.id)
      .run();
    return jsonResponse({ ok: true, order: publicOrder(await db.prepare('SELECT * FROM billing_orders WHERE id = ?').bind(order.id).first()) });
  }

  if (url.pathname === '/api/billing/use-slot') {
    const limited = await enforceRateLimits(db, [{ bucket: `billing:slot:${email}`, limit: 10, windowSeconds: 3600 }]);
    if (limited) return limited;
    const sub = await db.prepare("SELECT * FROM billing_subscriptions WHERE id = ? AND email = ? AND status = 'active'").bind(String(body.subscriptionId || ''), email).first();
    if (!sub) return jsonResponse({ ok: false, error: 'Plan not found or not active.' }, 404);
    if (Date.parse(sub.expires_at) < Date.now()) return jsonResponse({ ok: false, error: 'This plan has expired. Please renew it first.' }, 400);
    const checked = await checkHost(String(body.subdomain || '').trim().toLowerCase(), String(body.extension || '').trim().toLowerCase());
    if (checked.error) return jsonResponse({ ok: false, error: checked.error }, 400);
    try {
      const made = await billingProvisionSite(env, settings, email, checked.host, sub);
      return jsonResponse({ ok: true, site: made.site, ftpPassword: made.ftpPassword });
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err?.message || err).slice(0, 300) }, 400);
    }
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

function timingSafeEqualStr(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------------- admin API ----------------

async function handleAdminBillingApi(request, env, url) {
  const adminPayload = await verifyAdminCookie(request, env);
  if (!adminPayload) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  if (!env.DB) return jsonResponse({ ok: false, error: 'D1 database binding (DB) not attached yet.' }, 503);
  const db = env.DB;
  await ensureD1Schema(db);
  await ensurePhpSchema(db);
  await ensureBillingSchema(db);
  const settings = await loadBillingSettings(db);
  const maskSecret = async (enc) => {
    if (!enc) return '';
    const plain = await decryptSecretValue(env, enc);
    return plain ? `•••• ${plain.slice(-4)}` : '';
  };

  if (url.pathname === '/api/admin/billing' && request.method === 'GET') {
    const [orders, subs] = await Promise.all([
      db.prepare('SELECT * FROM billing_orders ORDER BY created_at DESC LIMIT 200').all(),
      db.prepare("SELECT s.*, (SELECT COUNT(*) FROM php_sites p WHERE p.subscription_id = s.id AND p.status != 'failed') AS used FROM billing_subscriptions s ORDER BY s.created_at DESC LIMIT 200").all(),
    ]);
    return jsonResponse({
      ok: true,
      settings: {
        enabled: settings.enabled,
        graceDays: settings.graceDays,
        plans: settings.plans,
        gateways: {
          cashfree: { enabled: settings.gateways.cashfree.enabled, mode: settings.gateways.cashfree.mode, appId: settings.gateways.cashfree.appId, secret: await maskSecret(settings.gateways.cashfree.secretEnc) },
          paypal: { enabled: settings.gateways.paypal.enabled, mode: settings.gateways.paypal.mode, clientId: settings.gateways.paypal.clientId, secret: await maskSecret(settings.gateways.paypal.secretEnc) },
          razorpay: {
            enabled: settings.gateways.razorpay.enabled,
            keyId: settings.gateways.razorpay.keyId,
            secret: await maskSecret(settings.gateways.razorpay.secretEnc),
            webhookSecret: await maskSecret(settings.gateways.razorpay.webhookSecretEnc),
          },
          upi: { ...settings.gateways.upi },
        },
      },
      readiness: Object.fromEntries(BILLING_GATEWAYS.map((id) => [id, billingGatewayStatus(settings, id)])),
      razorpayWebhookUrl: `https://${STATIC_MAIN_ROOT}/api/billing/webhook/razorpay`,
      webhookUrl: `https://${STATIC_MAIN_ROOT}/api/billing/webhook/cashfree`,
      returnUrl: `https://${STATIC_MAIN_ROOT}/dashboard/domains/`,
      orders: (orders.results || []).map((o) => ({ ...publicOrder(o), email: o.email, error: o.error, paymentRef: o.payment_ref, gatewayPaymentId: o.gateway_payment_id || '', subscriptionId: o.subscription_id, paidAt: o.paid_at })),
      subscriptions: (subs.results || []).map((s) => ({ id: s.id, email: s.email, plan: s.plan, sitesAllowed: Number(s.sites_allowed), used: Number(s.used || 0), expiresAt: s.expires_at, status: s.status, createdAt: s.created_at })),
    });
  }

  if (request.method !== 'POST') return jsonResponse({ ok: false, error: 'Not found' }, 404);
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
  }

  if (url.pathname === '/api/admin/billing/settings') {
    const next = {
      enabled: Boolean(body.enabled),
      graceDays: Math.floor(billingNum(body.graceDays, 0, 60, settings.graceDays)),
      plans: {},
      gateways: { cashfree: { ...settings.gateways.cashfree }, paypal: { ...settings.gateways.paypal }, razorpay: { ...settings.gateways.razorpay }, upi: { ...settings.gateways.upi } },
    };
    for (const id of Object.keys(BILLING_DEFAULTS.plans)) {
      const p = body.plans?.[id] || {};
      const cur = settings.plans[id];
      const price = (src, dft, max) => ({ 1: billingNum(src?.[1], 0, max, dft[1]), 12: billingNum(src?.[12], 0, max * 12, dft[12]) });
      next.plans[id] = {
        enabled: p.enabled === undefined ? cur.enabled : Boolean(p.enabled),
        name: String(p.name || cur.name).trim().slice(0, 40) || cur.name,
        sites: Math.floor(billingNum(p.sites, 1, 100, cur.sites)),
        diskMb: Math.floor(billingNum(p.diskMb, 512, 204800, cur.diskMb)),
        databases: Math.floor(billingNum(p.databases, 1, 100, cur.databases)),
        inr: price(p.inr, cur.inr, 100000),
        usd: price(p.usd, cur.usd, 2000),
      };
    }
    const cf = body.gateways?.cashfree || {};
    next.gateways.cashfree.enabled = Boolean(cf.enabled);
    next.gateways.cashfree.mode = cf.mode === 'production' ? 'production' : 'sandbox';
    if (cf.appId !== undefined) next.gateways.cashfree.appId = String(cf.appId).trim().slice(0, 200);
    if (cf.clearSecret) next.gateways.cashfree.secretEnc = '';
    if (String(cf.secret || '').trim()) next.gateways.cashfree.secretEnc = await encryptSecretValue(env, String(cf.secret).trim().slice(0, 500));
    const pp = body.gateways?.paypal || {};
    next.gateways.paypal.enabled = Boolean(pp.enabled);
    next.gateways.paypal.mode = pp.mode === 'live' ? 'live' : 'sandbox';
    if (pp.clientId !== undefined) next.gateways.paypal.clientId = String(pp.clientId).trim().slice(0, 200);
    if (pp.clearSecret) next.gateways.paypal.secretEnc = '';
    if (String(pp.secret || '').trim()) next.gateways.paypal.secretEnc = await encryptSecretValue(env, String(pp.secret).trim().slice(0, 500));
    const rz = body.gateways?.razorpay || {};
    next.gateways.razorpay.enabled = Boolean(rz.enabled);
    if (rz.keyId !== undefined) next.gateways.razorpay.keyId = String(rz.keyId).trim().slice(0, 60);
    if (rz.clearSecret) next.gateways.razorpay.secretEnc = '';
    if (String(rz.secret || '').trim()) next.gateways.razorpay.secretEnc = await encryptSecretValue(env, String(rz.secret).trim().slice(0, 200));
    if (rz.clearWebhookSecret) next.gateways.razorpay.webhookSecretEnc = '';
    if (String(rz.webhookSecret || '').trim()) next.gateways.razorpay.webhookSecretEnc = await encryptSecretValue(env, String(rz.webhookSecret).trim().slice(0, 200));
    const up = body.gateways?.upi || {};
    next.gateways.upi.enabled = Boolean(up.enabled);
    if (up.vpa !== undefined) {
      const vpa = String(up.vpa).trim();
      if (vpa && !UPI_VPA_RE.test(vpa)) return jsonResponse({ ok: false, error: 'UPI ID looks like name@bank (for example yourname@okaxis).' }, 400);
      next.gateways.upi.vpa = vpa;
    }
    if (up.payeeName !== undefined) next.gateways.upi.payeeName = String(up.payeeName).replace(/[^\p{L}\p{N} .&'-]/gu, '').trim().slice(0, 60);
    if (up.note !== undefined) next.gateways.upi.note = String(up.note).trim().slice(0, 200);
    await setKvJson(db, BILLING_KV_KEY, next);
    return jsonResponse({ ok: true });
  }

  if (url.pathname === '/api/admin/billing/test') {
    const gateway = String(body.gateway || '');
    try {
      if (gateway === 'cashfree') {
        if (!settings.gateways.cashfree.appId || !settings.gateways.cashfree.secretEnc) return jsonResponse({ ok: false, error: 'Save the App ID and Secret key first.' }, 400);
        const r = await cashfreeRequest(env, settings, 'GET', '/orders/fhh_connection_test');
        if (r.status === 401 || r.status === 403) return jsonResponse({ ok: false, error: 'Cashfree rejected the keys (check App ID, Secret key and sandbox/production).' }, 400);
        return jsonResponse({ ok: true, message: `Cashfree ${settings.gateways.cashfree.mode} keys work.` });
      }
      if (gateway === 'razorpay') {
        if (!settings.gateways.razorpay.keyId || !settings.gateways.razorpay.secretEnc) return jsonResponse({ ok: false, error: 'Save the Key ID and Key secret first.' }, 400);
        const r = await razorpayRequest(env, settings, 'GET', '/orders?count=1');
        if (!r.ok) return jsonResponse({ ok: false, error: 'Razorpay rejected the keys (check Key ID and Key secret).' }, 400);
        return jsonResponse({ ok: true, message: `Razorpay ${settings.gateways.razorpay.keyId.startsWith('rzp_live_') ? 'live' : 'test'} keys work.` });
      }
      if (gateway === 'paypal') {
        if (!settings.gateways.paypal.clientId || !settings.gateways.paypal.secretEnc) return jsonResponse({ ok: false, error: 'Save the Client ID and Secret first.' }, 400);
        await paypalToken(env, settings);
        return jsonResponse({ ok: true, message: `PayPal ${settings.gateways.paypal.mode} keys work.` });
      }
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err?.message || err).slice(0, 200) }, 400);
    }
    return jsonResponse({ ok: false, error: 'Unknown gateway.' }, 400);
  }

  if (url.pathname === '/api/admin/billing/order') {
    const order = await db.prepare('SELECT * FROM billing_orders WHERE id = ?').bind(String(body.orderId || '')).first();
    if (!order) return jsonResponse({ ok: false, error: 'Order not found.' }, 404);
    if (body.action === 'recheck') {
      const r = await billingCheckAndFulfill(env, settings, order);
      return jsonResponse({ ok: true, order: publicOrder(r.order) });
    }
    if (body.action === 'approve') {
      if (order.gateway !== 'upi' || order.status !== 'awaiting_approval') return jsonResponse({ ok: false, error: 'Only UPI payments waiting for approval can be approved.' }, 400);
      const r = await billingFulfill(env, settings, order, order.payment_ref);
      return jsonResponse({ ok: true, order: publicOrder(r.order) });
    }
    if (body.action === 'reject') {
      if (order.status !== 'awaiting_approval') return jsonResponse({ ok: false, error: 'Only payments waiting for approval can be rejected.' }, 400);
      await db
        .prepare("UPDATE billing_orders SET status = 'failed', error = 'Payment not received (rejected by admin).', updated_at = ? WHERE id = ? AND status = 'awaiting_approval'")
        .bind(new Date().toISOString(), order.id)
        .run();
      return jsonResponse({ ok: true });
    }
    if (body.action === 'retry') {
      if (order.status !== 'needs_attention' || !order.subscription_id || !order.host) return jsonResponse({ ok: false, error: 'Nothing to retry for this order.' }, 400);
      const sub = await db.prepare('SELECT * FROM billing_subscriptions WHERE id = ?').bind(order.subscription_id).first();
      try {
        await billingProvisionSite(env, settings, order.email, order.host, sub);
        await db.prepare("UPDATE billing_orders SET status = 'fulfilled', error = '', updated_at = ? WHERE id = ?").bind(new Date().toISOString(), order.id).run();
        return jsonResponse({ ok: true });
      } catch (err) {
        await db.prepare('UPDATE billing_orders SET error = ?, updated_at = ? WHERE id = ?').bind(String(err?.message || err).slice(0, 300), new Date().toISOString(), order.id).run();
        return jsonResponse({ ok: false, error: String(err?.message || err).slice(0, 300) }, 400);
      }
    }
    return jsonResponse({ ok: false, error: 'Unknown action.' }, 400);
  }

  if (url.pathname === '/api/admin/billing/subscription') {
    const sub = await db.prepare('SELECT * FROM billing_subscriptions WHERE id = ?').bind(String(body.subscriptionId || '')).first();
    if (!sub) return jsonResponse({ ok: false, error: 'Subscription not found.' }, 404);
    const now = new Date().toISOString();
    if (body.action === 'extend') {
      const days = Math.floor(billingNum(body.days, 1, 3660, 0));
      if (!days) return jsonResponse({ ok: false, error: 'Days: 1 to 3660.' }, 400);
      const base = Date.parse(sub.expires_at) > Date.now() ? Date.parse(sub.expires_at) : Date.now();
      await db.prepare("UPDATE billing_subscriptions SET expires_at = ?, status = 'active', updated_at = ? WHERE id = ?").bind(new Date(base + days * 86400000).toISOString(), now, sub.id).run();
      if (sub.status === 'suspended') await billingSetSubscriptionSites(env, sub.id, 'unsuspend');
      return jsonResponse({ ok: true });
    }
    if (body.action === 'suspend' || body.action === 'unsuspend') {
      await db.prepare('UPDATE billing_subscriptions SET status = ?, updated_at = ? WHERE id = ?').bind(body.action === 'suspend' ? 'suspended' : 'active', now, sub.id).run();
      await billingSetSubscriptionSites(env, sub.id, body.action);
      return jsonResponse({ ok: true });
    }
    return jsonResponse({ ok: false, error: 'Unknown action.' }, 400);
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

/** Cron: suspend websites of plans expired longer than the grace days; close abandoned orders. */
async function runBillingMaintenance(env) {
  if (!env.DB) return;
  const db = env.DB;
  await ensureD1Schema(db);
  await ensurePhpSchema(db);
  await ensureBillingSchema(db);
  const settings = await loadBillingSettings(db);
  const cutoff = new Date(Date.now() - settings.graceDays * 86400000).toISOString();
  const expired = await db.prepare("SELECT id FROM billing_subscriptions WHERE status = 'active' AND expires_at < ? LIMIT 20").bind(cutoff).all();
  for (const s of expired.results || []) {
    await db.prepare("UPDATE billing_subscriptions SET status = 'suspended', updated_at = ? WHERE id = ? AND status = 'active'").bind(new Date().toISOString(), s.id).run();
    await billingSetSubscriptionSites(env, s.id, 'suspend');
  }
  await db
    .prepare("UPDATE billing_orders SET status = 'expired', updated_at = ? WHERE status = 'created' AND created_at < ?")
    .bind(new Date().toISOString(), new Date(Date.now() - 24 * 3600 * 1000).toISOString())
    .run();
}

const worker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();
    // Static website hosting: user sites on STATIC_SITE_DOMAINS and their connected custom domains.
    const staticSiteResponse = await maybeServeStaticSite(request, env, url, host);
    if (staticSiteResponse) return staticSiteResponse;
    // Blog (server-rendered, SEO), sitemap.xml, ads.txt, AdSense code and the admin blog SEO API.
    const blogResponse = await maybeServeBlog(request, env, url, host);
    if (blogResponse) return blogResponse;
    // Billing: paid plans (user API, Cashfree webhook) and the admin Payments API (setup host only).
    if (url.pathname === '/api/billing' || url.pathname.startsWith('/api/billing/')) {
      return handleBillingApi(request, env, url);
    }
    if (url.pathname === '/api/admin/billing' || url.pathname.startsWith('/api/admin/billing/')) {
      if (host !== ADMIN_HOST) return jsonResponse({ ok: false, error: 'Not found' }, 404);
      return handleAdminBillingApi(request, env, url);
    }
    // New static websites are switched off (new websites are created on the hosting server).
    if (url.pathname === '/api/sites/create' && !STATIC_NEW_SITES_ENABLED) {
      return jsonResponse({ ok: false, error: 'New websites are now created on our hosting server. Please use Create Website.' }, 403);
    }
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

    // Login history: sign-ins are recorded around the existing auth handler; users and the admin can read them.
    if (LOGIN_HISTORY_PATHS.has(url.pathname)) {
      return handleUserAuthApiWithLoginHistory(request, env, url);
    }
    if (url.pathname === '/api/account/login-history') {
      return handleAccountLoginHistoryApi(request, env);
    }
    // Price display on the website: INR, USD or both (setup host only).
    if (url.pathname === '/api/admin/price-display') {
      if (host !== ADMIN_HOST) return jsonResponse({ ok: false, error: 'Not found' }, 404);
      return handleAdminPriceDisplayApi(request, env);
    }
    // Security & bots settings (setup host only).
    if (url.pathname === '/api/admin/security' || url.pathname === '/api/admin/security/test') {
      if (host !== ADMIN_HOST) return jsonResponse({ ok: false, error: 'Not found' }, 404);
      return handleAdminSecurityApi(request, env, url);
    }
    // Admin overview (real numbers) and website backups (setup host only).
    if (url.pathname === '/api/admin/overview' || url.pathname === '/api/admin/backups' || url.pathname.startsWith('/api/admin/backups/')) {
      if (host !== ADMIN_HOST) return jsonResponse({ ok: false, error: 'Not found' }, 404);
      return handleAdminBackupsOverviewApi(request, env, url);
    }
    // Website traffic and account activity (user: own data only; admin: setup host only).
    if (url.pathname === '/api/account/traffic' || url.pathname === '/api/account/activity') {
      return handleAccountTrafficApi(request, env, url);
    }
    if (url.pathname === '/api/admin/traffic' || url.pathname === '/api/admin/activity' || url.pathname.startsWith('/api/admin/activity/')) {
      if (host !== ADMIN_HOST) return jsonResponse({ ok: false, error: 'Not found' }, 404);
      return handleAdminTrafficApi(request, env, url);
    }
    // Malware scanner (admin, setup host only).
    if (url.pathname === '/api/admin/malware' || url.pathname.startsWith('/api/admin/malware/')) {
      if (host !== ADMIN_HOST) return jsonResponse({ ok: false, error: 'Not found' }, 404);
      return handleAdminMalwareApi(request, env, url);
    }
    if (url.pathname === '/api/admin/login-history') {
      if (host !== ADMIN_HOST) return jsonResponse({ ok: false, error: 'Not found' }, 404);
      return handleAdminLoginHistoryApi(request, env, url);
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

    if (url.pathname === '/api/php/create' && env.DB) {
      await ensureD1Schema(env.DB);
      await ensurePhpSchema(env.DB);
      await ensureBillingSchema(env.DB);
    }
    if (url.pathname === '/api/php/create' && request.method === 'POST' && !PAID_PLANS_ENABLED) {
      const wanted = await request.clone().json().then((b) => String(b?.plan || 'free')).catch(() => 'free');
      if (wanted !== 'free') return jsonResponse({ ok: false, error: 'Paid plans are coming soon. Please choose the Free plan.' }, 402);
    }
    // Public plans and prices (as set in Admin → Payments), shown everywhere on the website.
    if (url.pathname === '/api/public/plans') {
      return handlePublicPlansApi(request, env);
    }
    if (url.pathname === '/api/php/check') {
      return handlePhpCheckApi(request, env, url);
    }
    if (url.pathname === '/api/php/wordpress' && !PHP_WORDPRESS_INSTALL_ENABLED) {
      return jsonResponse({ ok: false, error: 'WordPress install is not available right now.' }, 403);
    }
    // File Manager Pro (PHP websites): upload/download in pieces, copy, move, zip, extract, permissions, search.
    if (url.pathname.startsWith('/api/php/fm/')) {
      return handlePhpFileManagerProApi(request, env, url);
    }
    // Dashboard tools: MySQL databases and File Manager (PHP websites), static file read.
    if (url.pathname === '/api/php/databases' || url.pathname.startsWith('/api/php/databases/') || url.pathname === '/api/php/files' || url.pathname.startsWith('/api/php/files/')) {
      return handlePhpToolsApi(request, env, url);
    }
    if (url.pathname === '/api/static-files/read') {
      return handleStaticFileReadApi(request, env, url);
    }

    // Change the hosting (= FTP) password: generate or choose (own websites only).
    if (url.pathname === '/api/php/ftp-password') {
      return handlePhpFtpPasswordApi(request, env);
    }
    // Website backups and custom domains of PHP websites (own websites only).
    if (/^\/api\/php\/(backups\/(list|create|restore|delete|download)|domains\/(list|add|check|remove))$/.test(url.pathname)) {
      return handlePhpBackupsDomainsApi(request, env, url);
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
    ctx.waitUntil(runBillingMaintenance(env).catch(() => undefined));
    ctx.waitUntil(runMalwareSync(env).catch(() => undefined));
    ctx.waitUntil(runInactivityJob(env).catch(() => undefined));
    ctx.waitUntil(runPhpDomainsCleanup(env).catch(() => undefined));
    ctx.waitUntil(runBlogDraftsSeed(env).catch(() => undefined));
  },
};

// Paused-site page, real-time website traffic and account activity run around the existing fetch handler.
const fhhFetchBeforeTraffic = worker.fetch;
worker.fetch = function fetchWithTraffic(request, env, ctx) {
  return fetchWithTrafficAndActivity(fhhFetchBeforeTraffic, worker, request, env, ctx);
};

// Customer domains connected to PHP websites are answered before everything else.
const fhhFetchBeforeCustomDomains = worker.fetch;
worker.fetch = async function fetchWithCustomDomains(request, env, ctx) {
  const customDomainResponse = await maybeServePhpCustomDomain(env, ctx, request, new URL(request.url).hostname.toLowerCase());
  if (customDomainResponse) return customDomainResponse;
  return fhhFetchBeforeCustomDomains(request, env, ctx);
};

// Security layer (captcha secret, captcha gates, HSTS, AI crawlers) around everything above.
const fhhFetchBeforeSecurity = worker.fetch;
worker.fetch = function fetchWithSecurityLayer(request, env, ctx) {
  return fetchWithSecurity(fhhFetchBeforeSecurity, request, env, ctx);
};

export default worker;
