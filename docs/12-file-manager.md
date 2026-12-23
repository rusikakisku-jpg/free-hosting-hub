# 12 — File Manager Pro

Dashboard → File Manager (`/dashboard/file-manager/`, also opened from Hosting Accounts with `?site=<host>`).

| Part | File |
|---|---|
| UI | `src/components/client/fm/FileManagerPro.tsx` |
| Code editor | `src/components/client/fm/CodeEditor.tsx` (CodeMirror 6, loaded only when a file is opened) |
| Old file manager (still used for old static sites) | `src/components/client/FileManagerPanel.tsx` |
| Switch | `USE_FILE_MANAGER_PRO = true` in `ClientDashboard.tsx` |
| Worker API | `handlePhpFileManagerProApi` — `/api/php/fm/*` (+ existing `/api/php/files/*` for edit save, new folder, rename) |
| Server | Node API op `fsx` → `/usr/local/sbin/fhh-fsx-helper.py` (runs as the site user) |

## Features

- Upload files and whole folders (button or drag & drop) in **4 MB pieces**, up to **512 MB per file**, with progress,
  cancel, retry, and Replace / Skip / Replace all / Skip all when a file exists.
- Download with progress; folders or several files are packed into a temporary ZIP, downloaded, then removed.
- Code editor with syntax colours (PHP, HTML, CSS, JS/TS, JSON, XML, Markdown, SQL), line numbers, Ctrl+S save,
  Ctrl+F find, wrap toggle, unsaved marker, dark mode. Files up to 2 MB are editable (save limit 10 MB).
- Image preview.
- Multi-select (click, Ctrl/Shift, checkboxes, Ctrl+A), copy / cut / paste, duplicate, drag onto a folder to move,
  rename (F2), delete (Del) with confirmation.
- Compress to ZIP; extract ZIP / TAR / TAR.GZ / TGZ / TAR.BZ2 / TAR.XZ ("here" or into a folder).
- Permissions dialog (owner/group/public × read/write/execute, numeric 644/755), properties with folder size.
- Search below the current folder (up to 500 results), filter, sort by name/size/date/permissions, list/grid view,
  hidden files toggle, breadcrumb (long paths collapse to "…"), right-click menu.
- Responsive: on desktop the panel fits the screen and only the list scrolls; on phones a bottom action bar
  (Download, Copy, Move, Delete, More) and a bottom-sheet menu; no sideways scrolling (tested 320–1920 px).

## API (`/api/php/fm/…`, owner of an active site only)

| Route | Method | Server action |
|---|---|---|
| `list?siteId&path` | GET | `list` (name, type, size, mtime, permissions; hides unfinished uploads) |
| `search?siteId&path&q` | GET | `search` |
| `size?siteId&path` | GET | `size` (bytes, files, folders) |
| `download?siteId&path&offset` | GET | `read_chunk` → raw bytes, headers `x-fm-size`, `x-fm-eof` |
| `upload?siteId&path&token&offset&total&final&overwrite` | PUT (raw ≤4 MB) | `write_chunk` (written at offset into `.fhh-up-<token>`; final call checks size and renames) |
| `new-file` | POST | `new_file` |
| `copy`, `move` | POST | `copy` (auto names `name-copy.ext`), `move` |
| `delete` | POST | `delete` (never root) |
| `chmod` | POST | `chmod` (3 digits, owner must keep read; folders need owner execute) |
| `compress` | POST | `compress` (`.zip` only, max 1 GB / 30 000 entries) |
| `extract` | POST | `extract` (max 1 GB unpacked / 30 000 entries; `..`, absolute paths and links skipped) |

Rate limits per user per hour: read 4000, write 3000, heavy (search/size/copy/compress/extract) 200.

## Safety

- Runs as the site's Linux user via `setpriv`, inside `public_html`, with `O_NOFOLLOW` on every path component.
- Symlinks are never followed (listing, copy, delete, chmod, archive).
- Unfinished upload parts are hidden and deleted after 24 h.
- Disk quota errors are shown as "storage is full".
- Tested: 39 local helper tests, 21 tests on the real server with a temporary site (incl. symlink escape attempts),
  32 Worker API tests, 48 browser feature tests, 71 responsive tests (10 screen sizes).
