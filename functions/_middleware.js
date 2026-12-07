/**
 * Cloudflare Pages Edge Middleware, Admin Auth & D1 Backend API
 * Mirrors worker.js for Cloudflare Pages deployments.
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

export async function onRequest(context) {
  const { request, env, next } = context;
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
    const isAsset =
      url.pathname.startsWith('/_next/') ||
      url.pathname.startsWith('/tinymce/') ||
      /\.[a-zA-Z0-9]+$/.test(url.pathname);

    if (isAsset) {
      return next();
    }

    if (url.pathname === '/' || url.pathname === '') {
      const adminUrl = new URL('/admin/', url.origin);
      const response = await env.ASSETS.fetch(new Request(adminUrl.toString(), request));
      const secured = new Response(response.body, response);
      secured.headers.set('X-Robots-Tag', 'noindex, nofollow');
      secured.headers.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
      secured.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
      return secured;
    }

    const res = await next();
    const secured = new Response(res.body, res);
    secured.headers.set('X-Robots-Tag', 'noindex, nofollow');
    if ((secured.headers.get('content-type') || '').includes('text/html')) {
      secured.headers.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
      secured.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
    }
    return secured;
  }

  const res = await next();
  if ((res.headers.get('content-type') || '').includes('text/html')) {
    const fresh = new Response(res.body, res);
    fresh.headers.set('Cache-Control', 'no-store, max-age=0, must-revalidate');
    fresh.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
    return fresh;
  }
  return res;
}
