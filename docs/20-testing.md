# 20 — Testing

Automated tests were run outside the repository (in the assistant's workspace) for every feature before pushing.
The approach, so it can be repeated:

## 1. Worker API tests (Miniflare)

- Load `worker.js` into Miniflare 4 with an in-memory D1 database, an R2 bucket and test secrets:
  `new Miniflare({ modules: true, script: fs.readFileSync('worker.js','utf8'), d1Databases: { DB: 'test' }, r2Buckets: ['SITES_BUCKET'], bindings: {...}, outboundService })`.
  (Pass `script`, not `scriptPath`; D1 ids must not contain dots.)
- `outboundService` fakes external services: the Node API (`node1.fhhubs.com`), Cloudflare API, email APIs.
- Typical test: register + verify users, admin login, create a node, connect the Node API, create a site, then call
  the API under test and check status codes, ownership checks (other user → 404), rate limits (429), validation.
- Examples: FTP password (strength rules, email), File Manager Pro API (32 checks), public plans + admin changes,
  price display (8 checks), security settings, backups, malware, traffic.

## 2. Browser tests (Playwright + Chromium)

- Build the site (`npm run build`), serve `out/` through Playwright request routing, mock `/api/*` answers.
- Check text, clicks, dialogs, no page errors, **no horizontal overflow** at many widths
  (320, 375, 390, 768, 820, 1024, 1280, 1366, 1440, 1920 px), and take screenshots for visual review.
- Examples: File Manager (48 feature + 71 responsive checks), plans consistency on Home/Pricing/Dashboard (32),
  security admin, login captcha, dashboard URL sync.

## 3. Real server tests

- Signed calls to the real Node API with a temporary test site (create → test → delete), e.g. File Manager helper
  (uploads in pieces, zip/extract, symlink escape attempts), PHP 8.4 check (`PHP_VERSION`, disable_functions,
  open_basedir, mysqli), FTP password change verified with a real FTP login over TLS.
- Always delete the test site afterwards (Node API `delete`).

## 4. After deploy

- `curl` the changed API / page on the live site and confirm the new content is served.

## Checklist before pushing

- [ ] `node --check worker.js` and the middleware copy
- [ ] `npx tsc --noEmit -p .` and `npx next lint`
- [ ] `npm run build` succeeds
- [ ] Feature tests pass; old features still work (regression)
- [ ] Mobile and desktop screenshots look right
- [ ] Docs and legal pages updated if a fact changed
