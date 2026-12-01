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
  const seed = `fhh-user:${env.ADMIN_SESSION_SECRET || env.USER_SESSION_SECRET || env.ADMIN_PASSWORD || 'freehostinghub-default-key'}`;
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

async function ensureD1Schema(db) {
  if (!db || schemaReady) return;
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
  ]);
  // Safe idempotent migration for pre-existing auth_users tables
  try {
    await db.prepare('ALTER TABLE auth_users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1').run();
  } catch {
    // Column already exists
  }
  schemaReady = true;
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
  const row = await db
    .prepare(
      'SELECT id FROM email_tokens WHERE email = ? AND purpose = ? AND code_hash = ? AND used = 0 AND expires_at > ? ORDER BY created_at DESC LIMIT 1',
    )
    .bind(normEmail, purpose, codeHash, Date.now())
    .first();
  if (!row || !row.id) return false;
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
  const linkBlock = actionUrl
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;"><tr><td align="center"><a href="${actionUrl}" style="display:inline-block;padding:13px 30px;background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:700;font-size:14px;">${actionLabel}</a></td></tr></table>`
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
    text: `${brand} — ${title}\n\n${intro}\n\nYour 6-digit code: ${otp}\n${actionUrl ? `${actionLabel}: ${actionUrl}\n` : ''}\nExpires in 15 minutes.`,
  };
}

function buildAccountActiveEmailTemplate({ brand, name, email, domain, plan, controlPanelHost, portalUrl }) {
  return {
    html: `<div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:28px;background:#0f172a;color:#e2e8f0;border-radius:16px;border:1px solid #1e293b;">
      <p style="font-size:12px;letter-spacing:0.1em;text-transform:uppercase;color:#34d399;font-weight:700;margin:0 0 8px;">${brand} &bull; Account Active</p>
      <h1 style="font-size:22px;color:#ffffff;margin:0 0 12px;">Welcome Aboard, ${name}!</h1>
      <p style="font-size:14px;line-height:1.6;color:#cbd5e1;margin:0 0 20px;">Your email address has been verified and your free hosting account is now <strong>Active</strong>.</p>
      <div style="background:#020617;border:1px solid #1e293b;border-radius:12px;padding:16px;margin-bottom:20px;">
        <p style="margin:0 0 8px;font-size:13px;color:#cbd5e1;"><strong style="color:#94a3b8;">Account Email:</strong> ${email}</p>
        <p style="margin:0 0 8px;font-size:13px;color:#cbd5e1;"><strong style="color:#94a3b8;">Primary Domain:</strong> <span style="color:#34d399;font-family:monospace;">${domain}</span></p>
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
    text: `${brand} — Account Active!\n\nHi ${name},\nYour email has been verified and your hosting account is now Active.\n\nAccount Email: ${email}\nPrimary Domain: ${domain}\nActive Plan: ${plan}\nControl Panel: ${controlPanelHost}\n\nOpen Client Portal: ${portalUrl}`,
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

  if (!env.DB) {
    return jsonResponse({ ok: true, dbConnected: false });
  }

  try {
    await ensureD1Schema(env.DB);
    const existing = (await getKvJson(env.DB, 'admin_tickets')) || [];
    const mappedCategory = topic.toLowerCase().includes('abuse')
      ? 'Abuse Report'
      : topic.toLowerCase().includes('bill')
      ? 'Billing & Upgrade'
      : topic.toLowerCase().includes('word') || topic.toLowerCase().includes('php')
      ? 'WordPress & PHP'
      : 'DNS & Domains';

    const newTicket = {
      id: `tkt-${Date.now().toString().slice(-5)}`,
      subject: `${topic} — ${name}`,
      userEmail: email,
      category: mappedCategory,
      priority: 'medium',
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

    await setKvJson(env.DB, 'admin_tickets', [newTicket, ...(Array.isArray(existing) ? existing : [])]);
    return jsonResponse({ ok: true, dbConnected: true, ticketId: newTicket.id });
  } catch {
    return jsonResponse({ ok: true, dbConnected: false });
  }
}

async function upsertGoogleUserAndCreateCookie(db, env, secureFlag, verifiedEmail, verifiedName, settings) {
  const signedInAt = new Date().toISOString();
  const rawName = verifiedEmail.split('@')[0].replace(/[._-]/g, ' ');
  const displayName = verifiedName || rawName.charAt(0).toUpperCase() + rawName.slice(1);
  let userSession = {
    name: displayName,
    email: verifiedEmail,
    domain: buildUserSubdomain(verifiedEmail, settings?.freeSubdomainList),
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
          `usr-${Date.now().toString().slice(-6)}`,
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
  const token = await signTokenWithKey(
    { ...userSession, iat: signedInAt, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 },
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
      const token = readCookie(request, USER_COOKIE);
      const key = await getUserSigningKey(env);
      const payload = await verifyTokenWithKey(token, key);
      if (!payload || !payload.email) {
        return jsonResponse({ dbConnected: Boolean(db), googleConfigured, emailProviderReady, authenticated: false });
      }
      if (db) {
        const user = await db
          .prepare('SELECT id, name, email, domain, plan, provider, status, email_verified, created_at FROM auth_users WHERE email = ?')
          .bind(String(payload.email).toLowerCase())
          .first();
        if (!user || user.status === 'suspended' || Number(user.email_verified) === 0) {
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
          domain: payload.domain || 'myproject.freehostinghub.org',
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
      if (!gRes.ok || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(verifiedEmail)) {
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
      );
      if (result.suspended) {
        return new Response(null, {
          status: 302,
          headers: { location: `${url.origin}/login/?oauth_error=suspended`, 'set-cookie': clearStateCookie },
        });
      }

      const headers = new Headers();
      headers.set('location', `${url.origin}/login/`);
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
    const id = `usr-${Date.now().toString().slice(-6)}`;
    const domain = buildUserSubdomain(email, settings.freeSubdomainList);
    const passwordHash = await hashPasswordPBKDF2(password);
    const createdAt = new Date().toISOString();

    await db
      .prepare(
        'INSERT INTO auth_users (id, name, email, password_hash, domain, plan, provider, status, email_verified, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(id, name, email, passwordHash, domain, 'Free Forever', 'email', 'active', shouldVerifyEmail ? 0 : 1, createdAt)
      .run();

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
    const token = await signTokenWithKey({ email, iat: createdAt, exp: Date.now() + ttlMs }, key);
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
    const token = await signTokenWithKey({ email: user.email, iat: signedInAt, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 }, key);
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
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 6) {
      return jsonResponse({ ok: false, error: 'Please enter a valid email and password.' }, 400);
    }

    const settings = (await getKvJson(db, 'site_settings')) || {};
    let user = await db.prepare('SELECT * FROM auth_users WHERE email = ?').bind(email).first();

    // Seed built-in demo user on first D1 login attempt if requested
    if (!user && email === 'demo@freehostinghub.com' && password === 'Demo@1234') {
      const demoHash = await hashPasswordPBKDF2('Demo@1234');
      const now = new Date().toISOString();
      await db
        .prepare(
          'INSERT INTO auth_users (id, name, email, password_hash, domain, plan, provider, status, email_verified, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)',
        )
        .bind('usr-demo', 'Demo Creator', email, demoHash, 'myproject.freehostinghub.org', 'Free Forever', 'email', 'active', now)
        .run();
      user = await db.prepare('SELECT * FROM auth_users WHERE email = ?').bind(email).first();
    }

    if (!user) {
      return jsonResponse({ ok: false, error: 'No account found with this email. Create an account or try Demo User.' }, 401);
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
    const token = await signTokenWithKey({ email: user.email, iat: signedInAt, exp: Date.now() + ttlMs }, key);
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

    let verifiedEmail = '';
    let verifiedName = '';
    try {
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
      verifiedEmail = String(profile.email).trim().toLowerCase();
      verifiedName = String(profile.name || '').trim();
    } catch {
      return jsonResponse({ ok: false, error: 'Unable to reach Google verification service.' }, 502);
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(verifiedEmail)) {
      return jsonResponse({ ok: false, error: 'Valid Google email is required.' }, 400);
    }

    const result = await upsertGoogleUserAndCreateCookie(db, env, secureFlag, verifiedEmail, verifiedName, settings);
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
    const newPassword = String(body.newPassword || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || code.length < 4 || newPassword.length < 6) {
      return jsonResponse({ ok: false, error: 'Valid email, 6-digit OTP code, and 6+ char password are required.' }, 400);
    }
    const otpValid = await consumeEmailOtp(db, email, 'reset_password', code);
    if (!otpValid) {
      return jsonResponse({ ok: false, error: 'Invalid or expired 6-digit reset code.' }, 400);
    }
    const newHash = await hashPasswordPBKDF2(newPassword);
    await db
      .prepare('UPDATE auth_users SET password_hash = ?, email_verified = 1 WHERE email = ?')
      .bind(newHash, email)
      .run();
    return jsonResponse({ ok: true, dbConnected: true });
  }

  if (url.pathname === '/api/auth/change-password' && request.method === 'POST') {
    const token = readCookie(request, USER_COOKIE);
    const key = await getUserSigningKey(env);
    const payload = await verifyTokenWithKey(token, key);
    if (!payload || !payload.email) {
      return jsonResponse({ ok: false, error: 'Unauthorized. Please sign in first.' }, 401);
    }
    const authEmail = String(payload.email).trim().toLowerCase();
    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '');
    if (newPassword.length < 6) {
      return jsonResponse({ ok: false, error: 'New password must be at least 6 characters.' }, 400);
    }
    const user = await db.prepare('SELECT * FROM auth_users WHERE email = ?').bind(authEmail).first();
    if (!user) {
      return jsonResponse({ ok: false, error: 'Account not found.' }, 404);
    }
    if (user.provider === 'email') {
      const match = await verifyPasswordPBKDF2(currentPassword, user.password_hash);
      if (!match) {
        return jsonResponse({ ok: false, error: 'Current password is incorrect.' }, 401);
      }
    }
    const newHash = await hashPasswordPBKDF2(newPassword);
    await db.prepare('UPDATE auth_users SET password_hash = ? WHERE email = ?').bind(newHash, authEmail).run();
    return jsonResponse({ ok: true, dbConnected: true, message: 'Password updated successfully.' });
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

async function handleClientWorkspaceApi(request, env, url) {
  const db = env.DB;
  if (!db) {
    return jsonResponse({ ok: false, dbConnected: false, error: 'Database unavailable.' }, 503);
  }
  await ensureD1Schema(db);

  const token = readCookie(request, USER_COOKIE);
  const key = await getUserSigningKey(env);
  const payload = await verifyTokenWithKey(token, key);
  if (!payload || !payload.email) {
    return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  }

  const userEmail = String(payload.email).trim().toLowerCase();
  const authUser = await db
    .prepare('SELECT id, name, email, domain, plan, status FROM auth_users WHERE email = ?')
    .bind(userEmail)
    .first();
  if (!authUser || authUser.status === 'suspended') {
    return jsonResponse({ ok: false, error: 'Unauthorized or account suspended.' }, 401);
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
    const userTickets = Array.isArray(allTickets)
      ? allTickets.filter((t) => String(t.userEmail || '').toLowerCase() === userEmail)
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
    if (!workspace || typeof workspace !== 'object') {
      return jsonResponse({ ok: false, error: 'Workspace object required' }, 400);
    }
    await db
      .prepare(
        'INSERT INTO client_workspaces (email, data_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at',
      )
      .bind(userEmail, JSON.stringify(workspace), new Date().toISOString())
      .run();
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

    const existing = (await getKvJson(db, 'admin_tickets')) || [];
    const allowedCats = ['DNS & Domains', 'Billing & Upgrade', 'WordPress & PHP', 'Abuse Report'];
    const safeCategory = allowedCats.includes(category) ? category : 'WordPress & PHP';
    const newTicket = {
      id: `tkt-${Date.now().toString().slice(-5)}`,
      subject,
      userEmail,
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

    const existing = (await getKvJson(db, 'admin_tickets')) || [];
    let updatedTicket = null;
    const nextList = Array.isArray(existing)
      ? existing.map((t) => {
          if (t.id === ticketId && String(t.userEmail || '').toLowerCase() === userEmail) {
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

  if (url.pathname === '/api/admin/ops' && request.method === 'GET') {
    const [kvUsers, domains, clusters, tickets, auditLogs, authUsersResult] = await Promise.all([
      getKvJson(env.DB, 'admin_users'),
      getKvJson(env.DB, 'admin_domains'),
      getKvJson(env.DB, 'admin_clusters'),
      getKvJson(env.DB, 'admin_tickets'),
      getKvJson(env.DB, 'admin_audit_logs'),
      env.DB.prepare('SELECT id, name, email, domain, plan, status, created_at FROM auth_users ORDER BY created_at DESC').all(),
    ]);

    const registeredSignups = (authUsersResult.results || []).map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      domain: u.domain,
      plan: u.plan || 'Free Forever',
      status: u.status || 'active',
      diskUsedMb: 12,
      diskQuotaMb: 5120,
      bandwidthGb: 0.1,
      country: 'Global',
      joinedAt: String(u.created_at || '').slice(0, 10),
    }));

    return jsonResponse({
      dbConnected: true,
      users: kvUsers,
      registeredSignups,
      domains,
      clusters,
      tickets,
      auditLogs,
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
    const payload = body.payload;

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

  if (url.pathname === '/api/auth/change-password' && request.method === 'POST') {
    const token = readCookie(request, USER_COOKIE);
    const key = await getUserSigningKey(env);
    const payload = await verifyTokenWithKey(token, key);
    if (!payload || !payload.email) {
      return jsonResponse({ ok: false, error: 'Unauthorized. Please sign in first.' }, 401);
    }
    const authEmail = String(payload.email).trim().toLowerCase();
    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '');
    if (newPassword.length < 6) {
      return jsonResponse({ ok: false, error: 'New password must be at least 6 characters.' }, 400);
    }
    const user = await db.prepare('SELECT * FROM auth_users WHERE email = ?').bind(authEmail).first();
    if (!user) {
      return jsonResponse({ ok: false, error: 'Account not found.' }, 404);
    }
    if (user.provider === 'email') {
      const match = await verifyPasswordPBKDF2(currentPassword, user.password_hash);
      if (!match) {
        return jsonResponse({ ok: false, error: 'Current password is incorrect.' }, 401);
      }
    }
    const newHash = await hashPasswordPBKDF2(newPassword);
    await db.prepare('UPDATE auth_users SET password_hash = ? WHERE email = ?').bind(newHash, authEmail).run();
    return jsonResponse({ ok: true, dbConnected: true, message: 'Password updated successfully.' });
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

async function handleClientWorkspaceApi(request, env, url) {
  const db = env.DB;
  if (!db) {
    return jsonResponse({ ok: false, dbConnected: false, error: 'Database unavailable.' }, 503);
  }
  await ensureD1Schema(db);

  const token = readCookie(request, USER_COOKIE);
  const key = await getUserSigningKey(env);
  const payload = await verifyTokenWithKey(token, key);
  if (!payload || !payload.email) {
    return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  }

  const userEmail = String(payload.email).trim().toLowerCase();
  const authUser = await db
    .prepare('SELECT id, name, email, domain, plan, status FROM auth_users WHERE email = ?')
    .bind(userEmail)
    .first();
  if (!authUser || authUser.status === 'suspended') {
    return jsonResponse({ ok: false, error: 'Unauthorized or account suspended.' }, 401);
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
    const userTickets = Array.isArray(allTickets)
      ? allTickets.filter((t) => String(t.userEmail || '').toLowerCase() === userEmail)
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
    if (!workspace || typeof workspace !== 'object') {
      return jsonResponse({ ok: false, error: 'Workspace object required' }, 400);
    }
    await db
      .prepare(
        'INSERT INTO client_workspaces (email, data_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at',
      )
      .bind(userEmail, JSON.stringify(workspace), new Date().toISOString())
      .run();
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

    const existing = (await getKvJson(db, 'admin_tickets')) || [];
    const allowedCats = ['DNS & Domains', 'Billing & Upgrade', 'WordPress & PHP', 'Abuse Report'];
    const safeCategory = allowedCats.includes(category) ? category : 'WordPress & PHP';
    const newTicket = {
      id: `tkt-${Date.now().toString().slice(-5)}`,
      subject,
      userEmail,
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

    const existing = (await getKvJson(db, 'admin_tickets')) || [];
    let updatedTicket = null;
    const nextList = Array.isArray(existing)
      ? existing.map((t) => {
          if (t.id === ticketId && String(t.userEmail || '').toLowerCase() === userEmail) {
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

const worker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();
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

    if (url.pathname.startsWith('/api/auth/')) {
      return handleUserAuthApi(request, env, url);
    }

    if (url.pathname.startsWith('/api/client/')) {
      return handleClientWorkspaceApi(request, env, url);
    }

    if (url.pathname.startsWith('/api/admin/')) {
      if (host !== ADMIN_HOST) {
        return jsonResponse({ ok: false, error: 'Not found' }, 404);
      }
      return handleAdminApi(request, env, url);
    }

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
};

export default worker;
