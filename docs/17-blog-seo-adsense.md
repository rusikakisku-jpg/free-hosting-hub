# 17 — Blog, SEO and AdSense

## Blog

| Item | Details |
|---|---|
| Editor | Admin → Blogs CMS (TinyMCE editor `TinyMceEditor.tsx`), draft / publish, category, cover, author |
| Storage | `blog_posts` (content, status `draft`/`published`), `blog_seo` (meta title, description, keywords — kept separate because the admin store save rewrites `blog_posts`), `blog_meta` (first published / modified dates, content hash), `blog_views` |
| Public pages | Worker SSR (`BLOG_SSR_ENABLED = true`): `/blogs/` (12 per page), `/blogs/<slug>/`, `/blogs/category/<c>/`, `/blogs/rss.xml`. If D1 has no published posts, the static Next.js `/blogs/` page is shown instead |
| Views | `POST /api/blog/view` (1 per visitor per post per 6 h), shown only in admin |
| Display flags (`src/app/blogs/page.tsx`) | `SHOW_READ_TIME`, `SHOW_READ_COUNTS`, `SHOW_CATEGORY_COUNTS`, `SHOW_BACK_BUTTON`, `SHOW_COPY_LINK` = false; demo posts off (`INCLUDE_DEMO_BLOG_POSTS = false` in `siteStore.ts`) |
| Prepared content | 50 original guides (1 200–1 500 words, hosting/website topics) inserted once as **drafts** by `runBlogDraftsSeed` (`BLOG_DRAFTS_V1` in `worker.js`, marker `site_kv blog_drafts_v1`) with SEO fields |
| Current state (23 Dec 2026) | 50 posts: **20 published, 30 drafts** |
| Mobile layout | Tables wrapped for horizontal scroll inside the article, `pre` wraps, long words break |

Tips: publish drafts gradually (a few per week), add a cover image and check the SEO fields before publishing.

## SEO

- Per-page `metadata` in `src/app/**/page.tsx` and defaults in `src/app/layout.tsx` (`src/config/site.ts`).
- `public/sitemap.xml` (all public pages incl. legal pages) + Worker-generated `/sitemap.xml` that adds published posts.
- Canonical blog URLs with trailing slash; RSS feed.
- Pages that should not be indexed (dashboard, admin, 404) send `noindex`.
- Google Search Console: submit `https://freehostinghub.com/sitemap.xml`.

## AdSense

| Item | Details |
|---|---|
| Settings | Admin → Blogs CMS → AdSense: publisher id (`ca-pub-…`) + on/off → `site_kv adsense_settings` |
| Where the script is added | Public pages only: `/`, `/free-hosting/`, `/premium-hosting/`, `/domain-checker/`, `/about/`, `/contact/`, `/privacy/`, `/terms/` and blog pages (`ADSENSE_PAGES`) — never on the dashboard, admin or user websites |
| `ads.txt` | Served by the Worker from the saved publisher id |
| Current state (23 Dec 2026) | **Not configured** (`/ads.txt` returns 404) |
| Policy pages | Privacy + Cookie Policy already explain Google advertising cookies and opt-out links |
