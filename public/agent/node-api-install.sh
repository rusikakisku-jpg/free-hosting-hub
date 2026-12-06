#!/bin/bash
# Free Hosting Hub - Node API installer (PHP & WordPress hosting on a HestiaCP server).
# Exposes https://<server hostname>:8443/_fhh/api (own TLS, independent of nginx restarts) for the controller to create and manage
# PHP sites. Every request must be HMAC-signed with the shared secret, carry a fresh timestamp and a
# one-time nonce. Only a fixed list of operations exists; no shell is used and every input is validated.
# Only users named like u + 9 letters/digits (created by the controller) can be managed.
#
# Usage (as root on the hosting server):
#   bash node-api-install.sh --secret <64 hex chars>
set -euo pipefail

SECRET=""
while [ $# -gt 0 ]; do
  case "$1" in
    --secret) SECRET="${2:-}"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
[ "$(id -u)" = "0" ] || { echo "Run as root." >&2; exit 1; }
[[ "$SECRET" =~ ^[a-f0-9]{64}$ ]] || { echo "Invalid --secret" >&2; exit 2; }
[ -x /usr/local/hestia/bin/v-add-user ] || { echo "HestiaCP not found." >&2; exit 1; }
command -v python3 >/dev/null || { echo "python3 is required" >&2; exit 1; }

HOST="$(hostname -f)"
CERT=/usr/local/hestia/ssl/certificate.crt
KEY=/usr/local/hestia/ssl/certificate.key
[ -s "$CERT" ] && [ -s "$KEY" ] || { echo "Hestia SSL certificate not found (run v-add-letsencrypt-host first)." >&2; exit 1; }

install -d -m 700 /etc/fhh
umask 077
printf '%s\n' "$SECRET" > /etc/fhh/node-api.secret
chmod 600 /etc/fhh/node-api.secret
umask 022
install -d -m 700 /etc/fhh/origin

cat > /usr/local/sbin/fhh-node-api.py <<'PYEOF'
#!/usr/bin/env python3
"""Free Hosting Hub Node API v1 - signed, whitelisted HestiaCP operations (no shell)."""
import hashlib
import hmac
import json
import os
import re
import shutil
import ssl
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VERSION = "7"
SECRET = open("/etc/fhh/node-api.secret").read().strip().encode()
BIN = "/usr/local/hestia/bin/"
MAX_BODY = 15 * 1024 * 1024  # file manager uploads (10 MB file as base64)
MAX_SKEW_MS = 120000
NONCES = {}
NONCE_LOCK = threading.Lock()
WRITE_LOCK = threading.Lock()

# Hosting accounts: u + 9 characters (older accounts) or fhb_ + 6 characters (new accounts).
RE_USER = re.compile(r"^(?:u[a-z0-9]{9}|fhb_[a-z0-9]{6})$")
RE_DOMAIN = re.compile(r"^(?=.{4,190}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
RE_PASS = re.compile(r"^[A-Za-z0-9!@#%^*_+=.-]{12,64}$")
RE_EMAIL = re.compile(r"^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$")
RE_WPUSER = re.compile(r"^[a-z][a-z0-9_]{2,30}$")
RE_TITLE = re.compile(r"^[A-Za-z0-9 .,!?&()_+-]{1,80}$")
RE_DB = re.compile(r"^(?:u[a-z0-9]{9}|fhb_[a-z0-9]{6})_[a-z0-9_]{1,40}$")
# Last part of the FTP username (<user>_<suffix>); older accounts use "ftp".
RE_FTP_SUFFIX = re.compile(r"^[a-z0-9]{2,8}$")
PACKAGES = {"free"}
# Paid plan packages (created from free.pkg by ensure_package): same isolation, larger limits.
RE_PKG = re.compile(r"^fhh-[a-z0-9]{2,20}$")
PKG_DIR = "/usr/local/hestia/data/packages"


class ApiError(Exception):
    pass


def need(args, key, pattern):
    value = args.get(key)
    if not isinstance(value, str) or not pattern.match(value):
        raise ApiError(f"invalid {key}")
    return value


def run(cmd, *params, timeout=300):
    result = subprocess.run([BIN + cmd, *params], capture_output=True, text=True, timeout=timeout)
    out = (result.stdout + result.stderr).strip()
    return result.returncode, out[-600:]


def must(cmd, *params, timeout=300):
    code, out = run(cmd, *params, timeout=timeout)
    if code != 0:
        raise ApiError(f"{cmd} failed ({code}): {out}")
    return out


def list_json(cmd, *params):
    result = subprocess.run([BIN + cmd, *params, "json"], capture_output=True, text=True, timeout=120)
    if result.returncode != 0:
        return {}
    try:
        return json.loads(result.stdout) if result.stdout.strip() else {}
    except ValueError:
        return {}


def attach_ssl(user, domain):
    """Origin certificate from /etc/fhh/origin/<zone>/ if present, otherwise a self-signed one."""
    zone = domain.split(".", 1)[1]
    origin = f"/etc/fhh/origin/{zone}"
    tmp = tempfile.mkdtemp(prefix="fhhssl-")
    try:
        if os.path.isfile(f"{origin}/cert.pem") and os.path.isfile(f"{origin}/key.pem"):
            shutil.copy(f"{origin}/cert.pem", f"{tmp}/{domain}.crt")
            shutil.copy(f"{origin}/key.pem", f"{tmp}/{domain}.key")
            kind = "origin"
        else:
            subprocess.run(
                ["openssl", "req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "3650",
                 "-subj", f"/CN={domain}", "-addext", f"subjectAltName=DNS:{domain}",
                 "-keyout", f"{tmp}/{domain}.key", "-out", f"{tmp}/{domain}.crt"],
                check=True, capture_output=True, timeout=60)
            kind = "self-signed"
        must("v-add-web-domain-ssl", user, domain, tmp)
        return kind
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def op_ping(args):
    return {"hostname": os.uname().nodename, "version": VERSION}


def op_create_site(args):
    user = need(args, "user", RE_USER)
    password = need(args, "password", RE_PASS)
    domain = need(args, "domain", RE_DOMAIN)
    ftp_password = need(args, "ftpPassword", RE_PASS)
    package = args.get("package", "free")
    if package not in PACKAGES and not (RE_PKG.match(str(package)) and os.path.isfile(f"{PKG_DIR}/{package}.pkg")):
        raise ApiError("invalid package")
    ftp_suffix = args.get("ftpSuffix") or "ftp"
    if not isinstance(ftp_suffix, str) or not RE_FTP_SUFFIX.match(ftp_suffix):
        raise ApiError("invalid ftpSuffix")
    must("v-add-user", user, password, f"{user}@users.invalid", package)
    try:
        must("v-add-web-domain", user, domain)
        ssl = attach_ssl(user, domain)
        must("v-add-web-domain-ftp", user, domain, ftp_suffix, ftp_password)
    except Exception:
        run("v-delete-user", user, "yes")
        raise
    return {"user": user, "domain": domain, "ftpUser": f"{user}_{ftp_suffix}", "ssl": ssl}


def op_install_wordpress(args):
    user = need(args, "user", RE_USER)
    domain = need(args, "domain", RE_DOMAIN)
    title = need(args, "title", RE_TITLE)
    admin_user = need(args, "adminUser", RE_WPUSER)
    admin_pass = need(args, "adminPassword", RE_PASS)
    admin_email = need(args, "adminEmail", RE_EMAIL)
    docroot = f"/home/{user}/web/{domain}/public_html"
    if not os.path.isdir(docroot):
        raise ApiError("site not found")
    for name in ("index.html", "robots.txt"):
        path = os.path.join(docroot, name)
        if os.path.isfile(path) and os.path.getsize(path) < 65536:
            os.remove(path)
    must("v-quick-install-app", "install", user, domain, "WordPress",
         f"email={admin_email}", f"password={admin_pass}", f"username={admin_user}",
         f"site_name={title}", "install_directory=/", "language=en_US", "php_version=8.3",
         "database_create=true", timeout=900)
    # The app installer switches PHP to a stock template; put the isolated FREE template back.
    must("v-change-web-domain-backend-tpl", user, domain, "free")
    dbs = list(list_json("v-list-databases", user).keys())
    return {"databases": dbs}


def op_set_ftp_password(args):
    user = need(args, "user", RE_USER)
    domain = need(args, "domain", RE_DOMAIN)
    password = need(args, "password", RE_PASS)
    ftp_user = args.get("ftpUser") or f"{user}_ftp"
    if not isinstance(ftp_user, str) or not ftp_user.startswith(user + "_") or not RE_FTP_SUFFIX.match(ftp_user[len(user) + 1:]):
        raise ApiError("invalid ftpUser")
    must("v-change-web-domain-ftp-password", user, domain, ftp_user, password)
    return {}


def op_set_db_password(args):
    user = need(args, "user", RE_USER)
    db = need(args, "database", RE_DB)
    if not db.startswith(user + "_"):
        raise ApiError("database does not belong to user")
    password = need(args, "password", RE_PASS)
    must("v-change-database-password", user, db, password)
    return {}


def op_suspend(args):
    must("v-suspend-user", need(args, "user", RE_USER))
    return {}


def op_unsuspend(args):
    must("v-unsuspend-user", need(args, "user", RE_USER))
    return {}


def op_delete(args):
    user = need(args, "user", RE_USER)
    code, out = run("v-delete-user", user, "yes")
    if code != 0 and "doesn't exist" not in out:
        raise ApiError(f"v-delete-user failed ({code}): {out}")
    # Backups of a deleted account are deleted too (nothing is left behind).
    shutil.rmtree(os.path.join("/backup/fhh", user), ignore_errors=True)
    return {}


def op_usage(args):
    user = need(args, "user", RE_USER)
    info = list_json("v-list-user", user).get(user, {})
    return {
        "diskUsedMb": info.get("U_DISK"),
        "diskQuotaMb": info.get("DISK_QUOTA"),
        "suspended": info.get("SUSPENDED"),
        "databases": list(list_json("v-list-databases", user).keys()),
        "webDomains": list(list_json("v-list-web-domains", user).keys()),
    }


import pwd  # noqa: E402 (file manager: look up the site user)
RE_DBNAME = re.compile(r"^[a-z0-9]{1,16}$")
FS_HELPER = "/usr/local/sbin/fhh-fs-helper.py"
FS_OPS = {"list", "read", "write", "mkdir", "delete", "rename"}
# Large request bodies (file uploads) are limited to a few at a time.
BIG_BODY = threading.BoundedSemaphore(4)


def own_db(user, db):
    if not RE_DB.match(db) or not db.startswith(user + "_"):
        raise ApiError("database does not belong to user")
    return db


def op_db_list(args):
    user = need(args, "user", RE_USER)
    dbs = list_json("v-list-databases", user)
    return {
        "databases": [
            {"name": name, "dbUser": v.get("DBUSER", ""), "host": v.get("HOST", "localhost"), "sizeMb": v.get("U_DISK", "0"),
             "suspended": v.get("SUSPENDED", "no"), "date": v.get("DATE", "")}
            for name, v in dbs.items()
        ]
    }


def op_db_create(args):
    user = need(args, "user", RE_USER)
    name = need(args, "name", RE_DBNAME)
    password = need(args, "password", RE_PASS)
    must("v-add-database", user, name, name, password, "mysql")
    return {"database": f"{user}_{name}", "dbUser": f"{user}_{name}"}


def op_db_delete(args):
    user = need(args, "user", RE_USER)
    db = own_db(user, need(args, "database", RE_DB))
    must("v-delete-database", user, db)
    return {}


def op_fs(args):
    """File manager operation, run as the site's own Linux user inside its public_html."""
    user = need(args, "user", RE_USER)
    domain = need(args, "domain", RE_DOMAIN)
    action = args.get("action")
    if action not in FS_OPS:
        raise ApiError("invalid action")
    root = f"/home/{user}/web/{domain}/public_html"
    if not os.path.isdir(root) or os.path.realpath(root) != root:
        raise ApiError("site not found")
    try:
        pw = pwd.getpwnam(user)
    except KeyError:
        raise ApiError("site not found")
    if pw.pw_uid < 1000:
        raise ApiError("site not found")
    payload = json.dumps({"root": root, "op": action, "args": args.get("args") if isinstance(args.get("args"), dict) else {}})
    result = subprocess.run(
        ["/usr/bin/setpriv", f"--reuid={pw.pw_uid}", f"--regid={pw.pw_gid}", "--init-groups", "--reset-env",
         "/usr/bin/python3", "-I", FS_HELPER],
        input=payload, capture_output=True, text=True, timeout=120, cwd="/", env={"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"})
    try:
        out = json.loads(result.stdout)
    except ValueError:
        raise ApiError("file operation failed")
    if not out.get("ok"):
        raise ApiError(str(out.get("error") or "file operation failed")[:200])
    return out.get("result") or {}


def op_ensure_package(args):
    """Create or update a paid plan package as a copy of free.pkg with other disk / database limits."""
    name = need(args, "name", RE_PKG)
    try:
        disk_mb = int(args.get("diskMb"))
        databases = int(args.get("databases"))
    except (TypeError, ValueError):
        raise ApiError("invalid limits")
    if not 512 <= disk_mb <= 204800 or not 1 <= databases <= 100:
        raise ApiError("invalid limits")
    lines = []
    with open(f"{PKG_DIR}/free.pkg") as f:
        for line in f:
            key = line.split("=", 1)[0]
            if key == "DISK_QUOTA":
                line = f"DISK_QUOTA='{disk_mb}'\n"
            elif key == "DATABASES":
                line = f"DATABASES='{databases}'\n"
            elif key in ("TIME", "DATE"):
                continue
            lines.append(line)
    tmp = tempfile.mkdtemp(prefix="fhhpkg-")
    try:
        path = f"{tmp}/{name}.pkg"
        with open(path, "w") as f:
            f.writelines(lines)
        if os.path.isfile(f"{PKG_DIR}/{name}.pkg"):
            must("v-add-user-package", path, name, "yes")
        else:
            must("v-add-user-package", path, name)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return {"name": name, "diskMb": disk_mb, "databases": databases}


# ---------------- Malware scanner (ClamAV + Linux Malware Detect, see public/agent/malware-scanner-install.sh) -------
MALDET = "/usr/local/sbin/maldet"
MALDET_DIR = "/usr/local/maldetect"
QUAR_DIR = MALDET_DIR + "/quarantine"
QUAR_HIST = MALDET_DIR + "/sess/quarantine.hist"
HITS_HIST = MALDET_DIR + "/sess/hits.hist"
MAL_ACTIONS = "/root/fhh/malware-actions.json"
MAL_SCAN_LOG = "/root/fhh/malware-scans.json"
RE_QUAR_ID = re.compile(r"^[A-Za-z0-9._+@~-]{1,200}\.[0-9]{3,12}$")
SITE_PATH = re.compile(r"^/home/([a-z0-9_]{1,32})/web/([a-z0-9.-]{1,190})/")
MAL_LOCK = threading.Lock()


def _service_active(name):
    try:
        return subprocess.run(["systemctl", "is-active", name], capture_output=True, text=True, timeout=10).stdout.strip() == "active"
    except Exception:  # noqa: BLE001
        return False


def _read_json(path, default):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def _write_json(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(data, f)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def _mtime_iso(path):
    try:
        return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(os.path.getmtime(path)))
    except OSError:
        return ""


def _scan_running():
    try:
        out = subprocess.run(["pgrep", "-f", "maldet.*(-a|--scan-all|-r|--scan-recent)"], capture_output=True, text=True, timeout=10).stdout
        return bool(out.strip())
    except Exception:  # noqa: BLE001
        return False


def op_malware_status(args):
    """Scanner health and the detections (newest first). Read-only."""
    actions = _read_json(MAL_ACTIONS, {})
    detections = []
    try:
        with open(QUAR_HIST, errors="replace") as f:
            lines = f.readlines()[-1000:]
    except OSError:
        lines = []
    for line in reversed(lines):
        parts = line.rstrip("\n").split(":")
        if len(parts) < 8:
            continue
        ts, sig = parts[0], parts[1]
        quar = parts[-1]
        size = parts[-2]
        path = ":".join(parts[2:-5])
        qid = os.path.basename(quar)
        if not RE_QUAR_ID.match(qid):
            continue
        act = actions.get(qid) or {}
        status = act.get("action") or ("quarantined" if os.path.exists(os.path.join(QUAR_DIR, qid)) else "removed")
        m = SITE_PATH.match(path)
        detections.append({
            "id": qid, "detectedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(int(ts))) if ts.isdigit() else "",
            "signature": sig[:200], "path": path[:600], "user": m.group(1) if m else "", "domain": m.group(2) if m else "",
            "size": int(size) if size.isdigit() else 0, "status": status, "actionAt": act.get("at", ""),
        })
        if len(detections) >= 500:
            break
    sigver = ""
    try:
        with open(MALDET_DIR + "/sigs/maldet.sigs.ver") as f:
            sigver = f.read().strip()[:40]
    except OSError:
        pass
    clam_db = max((_mtime_iso(f"/var/lib/clamav/{n}") for n in ("daily.cld", "daily.cvd")), default="")
    scans = _read_json(MAL_SCAN_LOG, [])
    return {
        "installed": os.path.isfile(MALDET),
        "clamav": _service_active("clamav-daemon"),
        "freshclam": _service_active("clamav-freshclam"),
        "monitor": _service_active("maldet"),
        "maldetSignatures": sigver,
        "clamavUpdatedAt": clam_db,
        "scanRunning": _scan_running(),
        "lastScans": scans[-10:],
        "lastScanFinishedAt": _mtime_iso(MALDET_DIR + "/sess/session.last"),
        "detections": detections,
    }


def op_malware_scan(args):
    """Start a full scan (all files) of one website user or of every website, in the background."""
    user = args.get("user")
    if user is not None:
        user = need(args, "user", RE_USER)
        if not os.path.isdir(f"/home/{user}/web"):
            raise ApiError("site not found")
        paths = f"/home/{user}/web/?/public_html/,/home/{user}/tmp/"
    else:
        paths = "/home/?/web/?/public_html/,/home/?/tmp/"
    if not os.path.isfile(MALDET):
        raise ApiError("malware scanner is not installed")
    with MAL_LOCK:
        if _scan_running():
            raise ApiError("a scan is already running")
        subprocess.Popen([MALDET, "-b", "-a", paths], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        scans = _read_json(MAL_SCAN_LOG, [])
        scans.append({"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "scope": user or "all"})
        _write_json(MAL_SCAN_LOG, scans[-50:])
    return {"started": True, "scope": user or "all"}


def op_malware_action(args):
    """Restore a quarantined file to its place (false positive) or delete it for good."""
    qid = need(args, "id", RE_QUAR_ID)
    action = args.get("action")
    if action not in ("restore", "delete"):
        raise ApiError("invalid action")
    path = os.path.join(QUAR_DIR, qid)
    if os.path.realpath(path) != path or not os.path.isfile(path):
        raise ApiError("file is not in quarantine")
    with MAL_LOCK:
        if action == "restore":
            # Restore = "this file is safe": its exact path is added to maldet's ignore list first, so the real-time
            # monitor does not quarantine it again.
            original = ""
            try:
                with open(QUAR_HIST, errors="replace") as f:
                    for line in f:
                        parts = line.rstrip("\n").split(":")
                        if len(parts) >= 8 and os.path.basename(parts[-1]) == qid:
                            original = ":".join(parts[2:-5])
            except OSError:
                pass
            if not SITE_PATH.match(original) or "\n" in original or ".." in original:
                raise ApiError("original location unknown")
            with open(MALDET_DIR + "/ignore_paths", "a") as f:
                f.write(original + "\n")
            must_ok = subprocess.run([MALDET, "--restore", path], capture_output=True, text=True, timeout=120)
            if os.path.isfile(path):
                raise ApiError("restore failed: " + (must_ok.stdout + must_ok.stderr).strip()[-200:])
            done = "restored"
        else:
            os.remove(path)
            try:
                os.remove(path + ".info")
            except OSError:
                pass
            done = "deleted"
        actions = _read_json(MAL_ACTIONS, {})
        actions[qid] = {"action": done, "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
        _write_json(MAL_ACTIONS, actions)
    return {"id": qid, "status": done}


# ---------------- Website backups (helper /usr/local/sbin/fhh-backup.py) and custom domain aliases ----------------
BACKUP_ROOT = "/backup/fhh"
BACKUP_HELPER = "/usr/local/sbin/fhh-backup.py"
RE_BACKUP_ID = re.compile(r"^[0-9]{8}-[0-9]{6}$")
DL_MAX_SECONDS = 900


def _backup_dir(user):
    return os.path.join(BACKUP_ROOT, user)


def _backup_items(user):
    base = _backup_dir(user)
    items = []
    if os.path.isdir(base):
        for name in os.listdir(base):
            if name.endswith(".json") and RE_BACKUP_ID.match(name[:-5]):
                meta = _read_json(os.path.join(base, name), None)
                if isinstance(meta, dict):
                    if meta.get("status") == "running" and not os.path.exists(os.path.join(base, ".lock")):
                        meta["status"] = "failed"
                        meta["error"] = meta.get("error") or "interrupted"
                    items.append({k: meta.get(k) for k in ("id", "kind", "status", "createdAt", "finishedAt", "size", "error", "domains", "databases")})
    return sorted(items, key=lambda m: m["id"], reverse=True)


def _is_paid_user(user):
    info = list_json("v-list-user", user).get(user, {})
    return str(info.get("PACKAGE", "")).startswith("fhh-")


BACKUP_LOCK = threading.Lock()


def _backup_busy(user):
    """A backup is running (helper lock) or was just started (pending marker, < 2 minutes old)."""
    base = _backup_dir(user)
    if os.path.exists(os.path.join(base, ".lock")):
        return True
    pending = os.path.join(base, ".pending")
    try:
        return time.time() - os.path.getmtime(pending) < 120
    except OSError:
        return False


def _spawn_helper(*args):
    subprocess.Popen(["/usr/bin/python3", "-I", BACKUP_HELPER, *args], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True, cwd="/")


def op_backup_list(args):
    user = need(args, "user", RE_USER)
    paid = _is_paid_user(user)
    restore_state = _read_json(os.path.join(_backup_dir(user), "restore.json"), {})
    return {
        "backups": _backup_items(user),
        "running": _backup_busy(user),
        "restore": restore_state if isinstance(restore_state, dict) else {},
        "policy": {"paid": paid, "automatic": paid, "keepAuto": 7 if paid else 0, "keepManual": 3 if paid else 2},
    }


def op_backup_create(args):
    user = need(args, "user", RE_USER)
    if not os.path.isdir(f"/home/{user}"):
        raise ApiError("site not found")
    if not os.path.isfile(BACKUP_HELPER):
        raise ApiError("backups are not installed on this server")
    with BACKUP_LOCK:
        if _backup_busy(user):
            raise ApiError("a backup is already running")
        os.makedirs(_backup_dir(user), mode=0o700, exist_ok=True)
        with open(os.path.join(_backup_dir(user), ".pending"), "w") as f:
            f.write(str(int(time.time())))
        _spawn_helper("create", user, "manual")
    return {"started": True}


def op_backup_restore(args):
    user = need(args, "user", RE_USER)
    bid = need(args, "id", RE_BACKUP_ID)
    what = args.get("what")
    if what not in ("files", "databases", "all"):
        raise ApiError("invalid restore type")
    archive = os.path.join(_backup_dir(user), bid + ".tar")
    if not os.path.isfile(archive):
        raise ApiError("backup not found")
    state = _read_json(os.path.join(_backup_dir(user), "restore.json"), {})
    if isinstance(state, dict) and state.get("status") == "running":
        raise ApiError("a restore is already running")
    _spawn_helper("restore", user, bid, what)
    return {"started": True}


def op_backup_delete(args):
    user = need(args, "user", RE_USER)
    bid = need(args, "id", RE_BACKUP_ID)
    base = _backup_dir(user)
    meta = _read_json(os.path.join(base, bid + ".json"), None)
    if not isinstance(meta, dict):
        raise ApiError("backup not found")
    if meta.get("status") == "running":
        raise ApiError("this backup is still running")
    for ext in (".tar", ".json"):
        try:
            os.remove(os.path.join(base, bid + ext))
        except OSError:
            pass
    return {"deleted": bid}


def op_backup_overview(args):
    """Admin: number, newest date and total size of backups for every account on this node."""
    out = {}
    if os.path.isdir(BACKUP_ROOT):
        for user in os.listdir(BACKUP_ROOT):
            if not RE_USER.match(user):
                continue
            items = _backup_items(user)
            ok = [i for i in items if i.get("status") == "ok"]
            out[user] = {
                "count": len(ok),
                "lastAt": ok[0]["createdAt"] if ok else "",
                "totalSize": sum(int(i.get("size") or 0) for i in ok),
                "running": os.path.exists(os.path.join(_backup_dir(user), ".lock")),
                "lastFailed": bool(items and items[0].get("status") == "failed"),
            }
    return {"accounts": out}


def backup_download_signature(user, bid, exp):
    return hmac.new(SECRET, f"dl|{user}|{bid}|{exp}".encode(), hashlib.sha256).hexdigest()


def serve_backup_download(handler):
    """GET /_fhh/dl?u=&id=&exp=&sig=  (link signed by the controller, valid for at most 15 minutes)."""
    from urllib.parse import parse_qs, urlparse
    q = parse_qs(urlparse(handler.path).query)
    user = (q.get("u") or [""])[0]
    bid = (q.get("id") or [""])[0]
    exp = (q.get("exp") or [""])[0]
    sig = (q.get("sig") or [""])[0]
    now = int(time.time())
    if not RE_USER.match(user) or not RE_BACKUP_ID.match(bid) or not exp.isdigit() or not re.match(r"^[a-f0-9]{64}$", sig):
        return handler.reply(400, {"ok": False, "error": "bad link"})
    if int(exp) < now or int(exp) > now + DL_MAX_SECONDS + 60:
        return handler.reply(410, {"ok": False, "error": "this download link has expired"})
    if not hmac.compare_digest(backup_download_signature(user, bid, exp), sig):
        return handler.reply(403, {"ok": False, "error": "forbidden"})
    path = os.path.join(_backup_dir(user), bid + ".tar")
    if not os.path.isfile(path):
        return handler.reply(404, {"ok": False, "error": "backup not found"})
    size = os.path.getsize(path)
    handler.send_response(200)
    handler.send_header("Content-Type", "application/x-tar")
    handler.send_header("Content-Length", str(size))
    handler.send_header("Content-Disposition", f'attachment; filename="backup-{user}-{bid}.tar"')
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler.connection.settimeout(300)
    with open(path, "rb") as f:
        shutil.copyfileobj(f, handler.wfile, 1024 * 1024)


def op_accounts_usage(args):
    """Admin: disk used / quota (MB) of every hosting account on this node, in one call."""
    users = list_json("v-list-users")
    return {"accounts": {u: {"diskUsedMb": info.get("U_DISK", "0"), "diskQuotaMb": info.get("DISK_QUOTA", ""), "package": info.get("PACKAGE", ""), "suspended": info.get("SUSPENDED", "no")} for u, info in users.items() if RE_USER.match(u)}}


RE_ALIAS = re.compile(r"^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$")


def op_domain_alias(args):
    """Add or remove a customer's own domain as an alias of the website (custom domains)."""
    user = need(args, "user", RE_USER)
    domain = need(args, "domain", RE_DOMAIN)
    alias = need(args, "alias", RE_ALIAS)
    action = args.get("action")
    if action not in ("add", "remove"):
        raise ApiError("invalid action")
    if alias == domain:
        raise ApiError("invalid alias")
    current = list_json("v-list-web-domain", user, domain).get(domain, {})
    aliases = [a for a in str(current.get("ALIAS", "")).split(",") if a]
    if action == "add":
        if alias not in aliases:
            must("v-add-web-domain-alias", user, domain, alias, "yes")
    elif alias in aliases:
        must("v-delete-web-domain-alias", user, domain, alias, "yes")
    return {"alias": alias, "action": action}


FSX_HELPER = "/usr/local/sbin/fhh-fsx-helper.py"
FSX_OPS = {"list", "search", "size", "read_chunk", "write_chunk", "new_file", "copy", "move", "delete", "chmod", "compress", "extract"}


def op_fsx(args):
    """File Manager Pro operation (copy, move, zip, extract, permissions, search, uploads and downloads in
    pieces). Runs as the site's own Linux user inside its public_html, like op_fs."""
    user = need(args, "user", RE_USER)
    domain = need(args, "domain", RE_DOMAIN)
    action = args.get("action")
    if action not in FSX_OPS:
        raise ApiError("invalid action")
    root = f"/home/{user}/web/{domain}/public_html"
    if not os.path.isdir(root) or os.path.realpath(root) != root:
        raise ApiError("site not found")
    try:
        pw = pwd.getpwnam(user)
    except KeyError:
        raise ApiError("site not found")
    if pw.pw_uid < 1000:
        raise ApiError("site not found")
    payload = json.dumps({"root": root, "op": action, "args": args.get("args") if isinstance(args.get("args"), dict) else {}})
    result = subprocess.run(
        ["/usr/bin/setpriv", f"--reuid={pw.pw_uid}", f"--regid={pw.pw_gid}", "--init-groups", "--reset-env",
         "/usr/bin/nice", "-n", "10", "/usr/bin/python3", "-I", FSX_HELPER],
        input=payload, capture_output=True, text=True, timeout=280, cwd="/", env={"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"})
    try:
        out = json.loads(result.stdout)
    except ValueError:
        raise ApiError("file operation failed")
    if not out.get("ok"):
        raise ApiError(str(out.get("error") or "file operation failed")[:600])
    return out.get("result") or {}


OPS = {
    "ping": (op_ping, False),
    "create_site": (op_create_site, True),
    "install_wordpress": (op_install_wordpress, True),
    "set_ftp_password": (op_set_ftp_password, True),
    "set_db_password": (op_set_db_password, True),
    "suspend": (op_suspend, True),
    "unsuspend": (op_unsuspend, True),
    "delete": (op_delete, True),
    "usage": (op_usage, False),
    "db_list": (op_db_list, False),
    "db_create": (op_db_create, True),
    "db_delete": (op_db_delete, True),
    "fs": (op_fs, False),
    "ensure_package": (op_ensure_package, True),
    "malware_status": (op_malware_status, False),
    "malware_scan": (op_malware_scan, False),
    "malware_action": (op_malware_action, False),
    "backup_list": (op_backup_list, False),
    "backup_create": (op_backup_create, False),
    "backup_restore": (op_backup_restore, False),
    "backup_delete": (op_backup_delete, False),
    "backup_overview": (op_backup_overview, False),
    "domain_alias": (op_domain_alias, True),
    "accounts_usage": (op_accounts_usage, False),
    "fsx": (op_fsx, False),
}


def fresh_nonce(nonce, now):
    with NONCE_LOCK:
        for key, seen in list(NONCES.items()):
            if now - seen > 2 * MAX_SKEW_MS:
                del NONCES[key]
        if nonce in NONCES:
            return False
        NONCES[nonce] = now
        return True


class Handler(BaseHTTPRequestHandler):
    server_version = "fhh-node-api"

    def log_message(self, fmt, *args):
        pass  # never log request details (may contain passwords)

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path.startswith("/_fhh/dl?"):
            return serve_backup_download(self)
        self.reply(405, {"ok": False, "error": "method not allowed"})

    def do_POST(self):
        if self.path != "/_fhh/api":
            return self.reply(404, {"ok": False, "error": "not found"})
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        if length <= 0 or length > MAX_BODY:
            return self.reply(413, {"ok": False, "error": "bad body size"})
        big = length > 65536
        if big:
            # Large bodies only with fresh signed-request headers, and only a few at a time.
            pre_ts = self.headers.get("X-FHH-Ts", "")
            if not pre_ts.isdigit() or abs(int(time.time() * 1000) - int(pre_ts)) > MAX_SKEW_MS:
                return self.reply(401, {"ok": False, "error": "unauthorized"})
            if not BIG_BODY.acquire(blocking=False):
                return self.reply(503, {"ok": False, "error": "busy, try again"})
        try:
            body = self.rfile.read(length)
        finally:
            if big:
                BIG_BODY.release()
        ts = self.headers.get("X-FHH-Ts", "")
        nonce = self.headers.get("X-FHH-Nonce", "")
        sig = self.headers.get("X-FHH-Sig", "")
        now = int(time.time() * 1000)
        if not ts.isdigit() or abs(now - int(ts)) > MAX_SKEW_MS or not re.match(r"^[a-f0-9]{32,64}$", nonce):
            return self.reply(401, {"ok": False, "error": "unauthorized"})
        expected = hmac.new(SECRET, ts.encode() + b"." + nonce.encode() + b"." + body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, sig) or not fresh_nonce(nonce, now):
            return self.reply(401, {"ok": False, "error": "unauthorized"})
        try:
            req = json.loads(body)
            op, writes = OPS[req.get("op")]
        except (ValueError, KeyError, TypeError, AttributeError):
            return self.reply(400, {"ok": False, "error": "unknown operation"})
        args = req.get("args") if isinstance(req.get("args"), dict) else {}
        try:
            if writes:
                with WRITE_LOCK:
                    result = op(args)
            else:
                result = op(args)
            return self.reply(200, {"ok": True, "result": result})
        except ApiError as e:
            return self.reply(400, {"ok": False, "error": str(e)[:600]})
        except subprocess.TimeoutExpired:
            return self.reply(504, {"ok": False, "error": "operation timed out"})
        except Exception as e:  # noqa: BLE001
            return self.reply(500, {"ok": False, "error": type(e).__name__})


class TlsThreadingServer(ThreadingHTTPServer):
    """Accepts plain TCP and does the TLS handshake in the connection's own thread with a time limit.

    Before, the handshake ran in the single accept loop without a timeout: one client that connected and then
    stayed silent (a port scanner, a bot) blocked every other request until the service was restarted."""

    request_queue_size = 64
    daemon_threads = True

    def __init__(self, address, handler, tls_ctx):
        self.tls_ctx = tls_ctx
        super().__init__(address, handler)

    def finish_request(self, request, client_address):
        request.settimeout(HANDSHAKE_TIMEOUT)
        try:
            tls = self.tls_ctx.wrap_socket(request, server_side=True)
        except (ssl.SSLError, OSError):
            return
        try:
            self.RequestHandlerClass(tls, client_address, self)
        finally:
            try:
                tls.close()
            except OSError:
                pass


HANDSHAKE_TIMEOUT = 15
# Slow clients cannot hold a request thread forever (applies to every read and write of a request).
Handler.timeout = 60


if __name__ == "__main__":
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain("/usr/local/hestia/ssl/certificate.crt", "/usr/local/hestia/ssl/certificate.key")
    httpd = TlsThreadingServer(("0.0.0.0", 8443), Handler, ctx)
    httpd.serve_forever()
PYEOF
chmod 700 /usr/local/sbin/fhh-node-api.py

# File manager helper: started by the Node API as the website's own user (must be readable by that user).
cat > /usr/local/sbin/fhh-fs-helper.py <<'FHHFSEOF'
#!/usr/bin/env python3
"""Free Hosting Hub file manager helper.

Runs as the website's own Linux user (started by the Node API with setpriv), so it can only touch what
that user may touch. All paths are relative to the site's public_html and are opened one component at a
time with O_NOFOLLOW, so "..", absolute paths and symlinks can never lead outside public_html.
Input: one JSON object on stdin. Output: one JSON object on stdout.
"""
import base64
import json
import os
import shutil
import stat
import sys

MAX_FILE = 10 * 1024 * 1024
MAX_ENTRIES = 5000
DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC


class Fail(Exception):
    pass


def parts_of(path):
    if not isinstance(path, str) or len(path) > 1024 or "\x00" in path or "\\" in path:
        raise Fail("invalid path")
    parts = [p for p in path.strip("/").split("/") if p != ""]
    for p in parts:
        if p in (".", "..") or len(p.encode()) > 255:
            raise Fail("invalid path")
    return parts


def open_dir(root_fd, parts):
    """Opens the directory parts (relative to root_fd) without following any symlink."""
    fd = os.dup(root_fd)
    try:
        for p in parts:
            nxt = os.open(p, DIR_FLAGS, dir_fd=fd)
            os.close(fd)
            fd = nxt
        return fd
    except FileNotFoundError:
        os.close(fd)
        raise Fail("folder not found")
    except (NotADirectoryError, OSError) as e:
        os.close(fd)
        if isinstance(e, Fail):
            raise
        raise Fail("folder not found")


def split_target(path):
    parts = parts_of(path)
    if not parts:
        raise Fail("invalid path")
    return parts[:-1], parts[-1]


def kind(st):
    if stat.S_ISLNK(st.st_mode):
        return "link"
    if stat.S_ISDIR(st.st_mode):
        return "dir"
    return "file"


def op_list(root_fd, a):
    fd = open_dir(root_fd, parts_of(a.get("path", "")))
    try:
        entries = []
        for name in os.listdir(fd):
            try:
                st = os.stat(name, dir_fd=fd, follow_symlinks=False)
            except OSError:
                continue
            entries.append({"name": name, "type": kind(st), "size": st.st_size, "mtime": int(st.st_mtime)})
            if len(entries) >= MAX_ENTRIES:
                break
        entries.sort(key=lambda e: (e["type"] != "dir", e["name"].lower()))
        return {"entries": entries, "truncated": len(entries) >= MAX_ENTRIES}
    finally:
        os.close(fd)


def op_read(root_fd, a):
    dirs, name = split_target(a.get("path", ""))
    fd = open_dir(root_fd, dirs)
    try:
        try:
            ffd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)
        except OSError:
            raise Fail("file not found")
        with os.fdopen(ffd, "rb") as f:
            st = os.fstat(f.fileno())
            if not stat.S_ISREG(st.st_mode):
                raise Fail("not a file")
            if st.st_size > MAX_FILE:
                raise Fail("file is larger than 10 MB; use FTP")
            data = f.read(MAX_FILE + 1)
        return {"content": base64.b64encode(data).decode(), "size": len(data)}
    finally:
        os.close(fd)


def op_write(root_fd, a):
    dirs, name = split_target(a.get("path", ""))
    try:
        data = base64.b64decode(a.get("content", ""), validate=True)
    except (ValueError, TypeError):
        raise Fail("invalid content")
    if len(data) > MAX_FILE:
        raise Fail("file is larger than 10 MB; use FTP")
    fd = open_dir(root_fd, dirs)
    tmp = f".fhh-upload-{os.getpid()}.tmp"
    try:
        try:
            st = os.stat(name, dir_fd=fd, follow_symlinks=False)
            if not stat.S_ISREG(st.st_mode):
                raise Fail("a folder or link with this name already exists")
        except FileNotFoundError:
            pass
        tfd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o644, dir_fd=fd)
        try:
            with os.fdopen(tfd, "wb") as f:
                f.write(data)
            os.rename(tmp, name, src_dir_fd=fd, dst_dir_fd=fd)
        except OSError as e:
            try:
                os.unlink(tmp, dir_fd=fd)
            except OSError:
                pass
            raise Fail("disk quota exceeded" if e.errno == 122 else "could not save the file")
        return {"size": len(data)}
    finally:
        os.close(fd)


def op_mkdir(root_fd, a):
    dirs, name = split_target(a.get("path", ""))
    fd = open_dir(root_fd, dirs)
    try:
        os.mkdir(name, 0o755, dir_fd=fd)
    except FileExistsError:
        raise Fail("already exists")
    finally:
        os.close(fd)
    return {}


def op_delete(root_fd, a):
    dirs, name = split_target(a.get("path", ""))
    fd = open_dir(root_fd, dirs)
    try:
        try:
            st = os.stat(name, dir_fd=fd, follow_symlinks=False)
        except FileNotFoundError:
            raise Fail("not found")
        if stat.S_ISDIR(st.st_mode):
            shutil.rmtree(name, dir_fd=fd)  # symlink-safe (never follows links)
        else:
            os.unlink(name, dir_fd=fd)
    finally:
        os.close(fd)
    return {}


def op_rename(root_fd, a):
    sdirs, sname = split_target(a.get("from", ""))
    ddirs, dname = split_target(a.get("to", ""))
    sfd = open_dir(root_fd, sdirs)
    try:
        dfd = open_dir(root_fd, ddirs)
        try:
            try:
                os.stat(dname, dir_fd=dfd, follow_symlinks=False)
                raise Fail("a file or folder with the new name already exists")
            except FileNotFoundError:
                pass
            try:
                os.rename(sname, dname, src_dir_fd=sfd, dst_dir_fd=dfd)
            except FileNotFoundError:
                raise Fail("not found")
            except OSError:
                raise Fail("could not rename")
        finally:
            os.close(dfd)
    finally:
        os.close(sfd)
    return {}


OPS = {"list": op_list, "read": op_read, "write": op_write, "mkdir": op_mkdir, "delete": op_delete, "rename": op_rename}


def main():
    try:
        req = json.loads(sys.stdin.read())
        root = req["root"]
        op = OPS[req["op"]]
        args = req.get("args") or {}
        root_fd = os.open(root, DIR_FLAGS)
        try:
            result = op(root_fd, args)
        finally:
            os.close(root_fd)
        out = {"ok": True, "result": result}
    except Fail as e:
        out = {"ok": False, "error": str(e)}
    except (KeyError, ValueError, TypeError):
        out = {"ok": False, "error": "invalid request"}
    except OSError as e:
        out = {"ok": False, "error": "disk quota exceeded" if e.errno == 122 else "file operation failed"}
    sys.stdout.write(json.dumps(out))


if __name__ == "__main__":
    main()
FHHFSEOF
chown root:root /usr/local/sbin/fhh-fs-helper.py
chmod 755 /usr/local/sbin/fhh-fs-helper.py

# File Manager Pro helper (copy, move, zip / extract, permissions, search, big uploads): also run as the site's user.
cat > /usr/local/sbin/fhh-fsx-helper.py <<'FHHFSXEOF'
#!/usr/bin/env python3
"""Free Hosting Hub File Manager Pro helper.

Runs as the website's own Linux user (started by the Node API with setpriv), so it can only touch what
that user may touch. Every path is relative to the site's public_html and is opened one component at a
time with O_NOFOLLOW, so "..", absolute paths and symlinks can never lead outside public_html.
Symbolic links are never followed, copied or created (archives too).
Input: one JSON object on stdin. Output: one JSON object on stdout.

Operations: list, search, size, read_chunk, write_chunk, new_file, copy, move, delete, chmod, compress, extract.
"""
import base64
import json
import os
import stat
import sys
import tarfile
import time
import zipfile

CHUNK_MAX = 4 * 1024 * 1024
UPLOAD_MAX = 512 * 1024 * 1024
MAX_ENTRIES = 5000
WALK_MAX = 50000
COPY_MAX_BYTES = 2 * 1024 * 1024 * 1024
ARCHIVE_MAX_BYTES = 1024 * 1024 * 1024
ARCHIVE_MAX_ENTRIES = 30000
SEARCH_MAX = 500
DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
PART_PREFIX = ".fhh-up-"
TOKEN_CHARS = set("0123456789abcdef")


class Fail(Exception):
    pass


def parts_of(path):
    if not isinstance(path, str) or len(path) > 1024 or "\x00" in path or "\\" in path:
        raise Fail("invalid path")
    parts = [p for p in path.strip("/").split("/") if p != ""]
    for p in parts:
        if p in (".", "..") or len(p.encode()) > 255:
            raise Fail("invalid path")
    return parts


def valid_name(name):
    return isinstance(name, str) and name not in ("", ".", "..") and "/" not in name and "\\" not in name \
        and "\x00" not in name and len(name.encode()) <= 255


def open_dir(root_fd, parts):
    """Opens the directory parts (relative to root_fd) without following any symlink."""
    fd = os.dup(root_fd)
    try:
        for p in parts:
            nxt = os.open(p, DIR_FLAGS, dir_fd=fd)
            os.close(fd)
            fd = nxt
        return fd
    except OSError:
        os.close(fd)
        raise Fail("folder not found")


def split_target(path):
    parts = parts_of(path)
    if not parts:
        raise Fail("invalid path")
    return parts[:-1], parts[-1]


def lstat_at(fd, name):
    try:
        return os.stat(name, dir_fd=fd, follow_symlinks=False)
    except FileNotFoundError:
        return None


def kind(st):
    if stat.S_ISLNK(st.st_mode):
        return "link"
    if stat.S_ISDIR(st.st_mode):
        return "dir"
    return "file"


def entry(name, st):
    return {"name": name, "type": kind(st), "size": st.st_size, "mtime": int(st.st_mtime), "perm": format(stat.S_IMODE(st.st_mode), "03o")}


def quota_fail(e, default):
    raise Fail("disk quota exceeded (your storage is full)" if getattr(e, "errno", 0) == 122 else default)


# ---------------------------------------------------------------- browse

def op_list(root_fd, a):
    fd = open_dir(root_fd, parts_of(a.get("path", "")))
    try:
        entries = []
        truncated = False
        now = time.time()
        for name in os.listdir(fd):
            st = lstat_at(fd, name)
            if st is None:
                continue
            if name.startswith(PART_PREFIX):
                # Unfinished uploads are hidden; ones older than a day are removed.
                if stat.S_ISREG(st.st_mode) and now - st.st_mtime > 86400:
                    try:
                        os.unlink(name, dir_fd=fd)
                    except OSError:
                        pass
                continue
            if len(entries) >= MAX_ENTRIES:
                truncated = True
                break
            entries.append(entry(name, st))
        entries.sort(key=lambda e: (e["type"] != "dir", e["name"].lower()))
        return {"entries": entries, "truncated": truncated}
    finally:
        os.close(fd)


def walk(dir_fd, rel, visit, budget):
    """Depth-first walk below dir_fd (never follows links). visit(rel_path, name, st) -> False stops."""
    try:
        names = os.listdir(dir_fd)
    except OSError:
        return True
    for name in names:
        budget[0] -= 1
        if budget[0] < 0:
            return False
        st = lstat_at(dir_fd, name)
        if st is None:
            continue
        path = f"{rel}/{name}" if rel else name
        if visit(path, name, st) is False:
            return False
        if stat.S_ISDIR(st.st_mode):
            try:
                sub = os.open(name, DIR_FLAGS, dir_fd=dir_fd)
            except OSError:
                continue
            try:
                if not walk(sub, path, visit, budget):
                    return False
            finally:
                os.close(sub)
    return True


def op_search(root_fd, a):
    q = str(a.get("q", "")).strip().lower()
    if not q or len(q) > 100:
        raise Fail("type something to search")
    base = parts_of(a.get("path", ""))
    fd = open_dir(root_fd, base)
    found = []
    budget = [WALK_MAX]
    prefix = "/".join(base)

    def visit(path, name, st):
        if q in name.lower() and not name.startswith(PART_PREFIX):
            e = entry(name, st)
            e["path"] = f"{prefix}/{path}" if prefix else path
            found.append(e)
            if len(found) >= SEARCH_MAX:
                return False
        return True

    try:
        complete = walk(fd, "", visit, budget)
    finally:
        os.close(fd)
    found.sort(key=lambda e: (e["type"] != "dir", e["path"].lower()))
    return {"results": found, "truncated": not complete}


def op_size(root_fd, a):
    parts = parts_of(a.get("path", ""))
    fd = open_dir(root_fd, parts)
    total = [0, 0, 0]  # bytes, files, folders
    budget = [WALK_MAX * 4]

    def visit(path, name, st):
        if stat.S_ISDIR(st.st_mode):
            total[2] += 1
        elif stat.S_ISREG(st.st_mode):
            total[0] += st.st_blocks * 512 if st.st_blocks else st.st_size
            total[1] += 1
        return True

    try:
        complete = walk(fd, "", visit, budget)
    finally:
        os.close(fd)
    return {"bytes": total[0], "files": total[1], "folders": total[2], "complete": complete}


# ---------------------------------------------------------------- read / write in chunks

def op_read_chunk(root_fd, a):
    dirs, name = split_target(a.get("path", ""))
    offset = a.get("offset", 0)
    if not isinstance(offset, int) or offset < 0:
        raise Fail("invalid offset")
    fd = open_dir(root_fd, dirs)
    try:
        try:
            ffd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)
        except OSError:
            raise Fail("file not found")
        with os.fdopen(ffd, "rb") as f:
            st = os.fstat(f.fileno())
            if not stat.S_ISREG(st.st_mode):
                raise Fail("not a file")
            f.seek(offset)
            data = f.read(CHUNK_MAX)
        return {"content": base64.b64encode(data).decode(), "size": st.st_size, "offset": offset,
                "eof": offset + len(data) >= st.st_size}
    finally:
        os.close(fd)


def op_write_chunk(root_fd, a):
    """Upload in pieces: each piece is written at its offset into a hidden part file (safe to repeat);
    the last call (final=true) checks the size and moves the part file to its real name."""
    dirs, name = split_target(a.get("path", ""))
    token = str(a.get("token", ""))
    if len(token) != 32 or not set(token) <= TOKEN_CHARS:
        raise Fail("invalid upload token")
    offset = a.get("offset", 0)
    total = a.get("total", 0)
    if not isinstance(offset, int) or not isinstance(total, int) or offset < 0 or total < 0 or total > UPLOAD_MAX:
        raise Fail("file is too large (max 512 MB here; use FTP for bigger files)")
    try:
        data = base64.b64decode(a.get("content", ""), validate=True)
    except (ValueError, TypeError):
        raise Fail("invalid content")
    if len(data) > CHUNK_MAX or offset + len(data) > total:
        raise Fail("invalid chunk")
    overwrite = bool(a.get("overwrite"))
    fd = open_dir(root_fd, dirs)
    part = PART_PREFIX + token
    try:
        existing = lstat_at(fd, name)
        if existing is not None and (not stat.S_ISREG(existing.st_mode) or not overwrite):
            if not stat.S_ISREG(existing.st_mode):
                raise Fail("a folder or link with this name already exists")
            raise Fail("a file with this name already exists")
        try:
            if offset == 0:
                pfd = os.open(part, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o644, dir_fd=fd)
            else:
                pfd = os.open(part, os.O_WRONLY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)
        except FileNotFoundError:
            raise Fail("upload expired, please upload again")
        except OSError as e:
            quota_fail(e, "could not save the file")
        try:
            if not stat.S_ISREG(os.fstat(pfd).st_mode):
                raise Fail("invalid upload")
            if offset == 0:
                os.ftruncate(pfd, 0)
            os.pwrite(pfd, data, offset)
        except OSError as e:
            os.close(pfd)
            try:
                os.unlink(part, dir_fd=fd)
            except OSError:
                pass
            quota_fail(e, "could not save the file")
        else:
            os.close(pfd)
        if not a.get("final"):
            return {"received": offset + len(data)}
        st = lstat_at(fd, part)
        if st is None or st.st_size != total:
            try:
                os.unlink(part, dir_fd=fd)
            except OSError:
                pass
            raise Fail("upload incomplete, please try again")
        os.rename(part, name, src_dir_fd=fd, dst_dir_fd=fd)
        return {"size": total}
    finally:
        os.close(fd)


def op_new_file(root_fd, a):
    dirs, name = split_target(a.get("path", ""))
    fd = open_dir(root_fd, dirs)
    try:
        try:
            nfd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o644, dir_fd=fd)
        except FileExistsError:
            raise Fail("a file or folder with this name already exists")
        except OSError as e:
            quota_fail(e, "could not create the file")
        os.close(nfd)
        return {}
    finally:
        os.close(fd)


# ---------------------------------------------------------------- copy / move / delete / chmod

def free_name(dir_fd, name):
    """name, or 'name-copy.ext', 'name-copy2.ext' ... (first one not used in dir_fd)."""
    if lstat_at(dir_fd, name) is None:
        return name
    dot = name.rfind(".")
    stem, ext = (name[:dot], name[dot:]) if dot > 0 else (name, "")
    for i in range(1, 1000):
        cand = f"{stem}-copy{'' if i == 1 else i}{ext}"
        if len(cand.encode()) <= 255 and lstat_at(dir_fd, cand) is None:
            return cand
    raise Fail("too many copies with this name")


def copy_file(src_dir, sname, dst_dir, dname, budget):
    sfd = os.open(sname, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=src_dir)
    try:
        st = os.fstat(sfd)
        if not stat.S_ISREG(st.st_mode):
            return
        budget[0] -= st.st_size
        if budget[0] < 0:
            raise Fail("too much data to copy at once (max 2 GB)")
        dfd = os.open(dname, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, stat.S_IMODE(st.st_mode) & 0o777, dir_fd=dst_dir)
        try:
            while True:
                buf = os.read(sfd, 1024 * 1024)
                if not buf:
                    break
                view = memoryview(buf)
                while view:
                    n = os.write(dfd, view)
                    view = view[n:]
        except OSError as e:
            os.close(dfd)
            dfd = -1
            try:
                os.unlink(dname, dir_fd=dst_dir)
            except OSError:
                pass
            quota_fail(e, "copy failed")
        finally:
            if dfd >= 0:
                os.close(dfd)
    finally:
        os.close(sfd)


def copy_tree(src_dir, sname, dst_dir, dname, budget):
    st = lstat_at(src_dir, sname)
    if st is None or stat.S_ISLNK(st.st_mode):
        return
    budget[1] -= 1
    if budget[1] < 0:
        raise Fail("too many files to copy at once")
    if stat.S_ISREG(st.st_mode):
        return copy_file(src_dir, sname, dst_dir, dname, budget)
    if not stat.S_ISDIR(st.st_mode):
        return
    try:
        os.mkdir(dname, 0o755, dir_fd=dst_dir)
    except OSError as e:
        quota_fail(e, "copy failed")
    s = os.open(sname, DIR_FLAGS, dir_fd=src_dir)
    try:
        d = os.open(dname, DIR_FLAGS, dir_fd=dst_dir)
        try:
            for child in os.listdir(s):
                copy_tree(s, child, d, child, budget)
        finally:
            os.close(d)
    finally:
        os.close(s)


def inside(child, parent):
    return len(child) >= len(parent) and child[:len(parent)] == parent


def path_list(a):
    paths = a.get("paths")
    if not isinstance(paths, list) or not paths or len(paths) > 1000:
        raise Fail("nothing selected")
    return [split_target(p) for p in paths]


def op_copy(root_fd, a):
    dest = parts_of(a.get("dest", ""))
    items = path_list(a)
    budget = [COPY_MAX_BYTES, 100000]
    dfd = open_dir(root_fd, dest)
    done, errors = [], []
    try:
        for dirs, name in items:
            if inside(dest, dirs + [name]):
                errors.append(f"{name}: cannot copy a folder into itself")
                continue
            sfd = open_dir(root_fd, dirs)
            try:
                if lstat_at(sfd, name) is None:
                    errors.append(f"{name}: not found")
                    continue
                target = free_name(dfd, name)
                copy_tree(sfd, name, dfd, target, budget)
                done.append(target)
            except Fail as e:
                errors.append(f"{name}: {e}")
                if "quota" in str(e) or "too m" in str(e):
                    break
            finally:
                os.close(sfd)
    finally:
        os.close(dfd)
    return {"done": done, "errors": errors}


def op_move(root_fd, a):
    dest = parts_of(a.get("dest", ""))
    items = path_list(a)
    dfd = open_dir(root_fd, dest)
    done, errors = [], []
    try:
        for dirs, name in items:
            if dirs == dest:
                continue
            if inside(dest, dirs + [name]):
                errors.append(f"{name}: cannot move a folder into itself")
                continue
            sfd = open_dir(root_fd, dirs)
            try:
                if lstat_at(sfd, name) is None:
                    errors.append(f"{name}: not found")
                elif lstat_at(dfd, name) is not None:
                    errors.append(f"{name}: already exists in the destination folder")
                else:
                    os.rename(name, name, src_dir_fd=sfd, dst_dir_fd=dfd)
                    done.append(name)
            except OSError:
                errors.append(f"{name}: could not move")
            finally:
                os.close(sfd)
    finally:
        os.close(dfd)
    return {"done": done, "errors": errors}


def rm_tree(dir_fd, name):
    st = lstat_at(dir_fd, name)
    if st is None:
        return
    if stat.S_ISDIR(st.st_mode):
        sub = os.open(name, DIR_FLAGS, dir_fd=dir_fd)
        try:
            for child in os.listdir(sub):
                rm_tree(sub, child)
        finally:
            os.close(sub)
        os.rmdir(name, dir_fd=dir_fd)
    else:
        os.unlink(name, dir_fd=dir_fd)


def op_delete(root_fd, a):
    done, errors = [], []
    for dirs, name in path_list(a):
        try:
            fd = open_dir(root_fd, dirs)
        except Fail:
            errors.append(f"{name}: not found")
            continue
        try:
            if lstat_at(fd, name) is None:
                errors.append(f"{name}: not found")
                continue
            rm_tree(fd, name)
            done.append(name)
        except OSError:
            errors.append(f"{name}: could not delete")
        finally:
            os.close(fd)
    return {"done": done, "errors": errors}


def op_chmod(root_fd, a):
    mode = a.get("mode")
    if not isinstance(mode, str) or len(mode) != 3 or any(c not in "01234567" for c in mode):
        raise Fail("permissions must be 3 digits like 644 or 755")
    value = int(mode, 8)
    if not value & 0o400:
        raise Fail("the owner must keep read permission")
    done, errors = [], []
    for dirs, name in path_list(a):
        try:
            fd = open_dir(root_fd, dirs)
        except Fail:
            errors.append(f"{name}: not found")
            continue
        try:
            st = lstat_at(fd, name)
            if st is None or stat.S_ISLNK(st.st_mode):
                errors.append(f"{name}: not found")
                continue
            if stat.S_ISDIR(st.st_mode) and not value & 0o100:
                errors.append(f"{name}: folders need the owner execute permission (for example 755)")
                continue
            # Opened without following links, then changed through the open handle.
            flags = (DIR_FLAGS if stat.S_ISDIR(st.st_mode) else os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK)
            tfd = os.open(name, flags, dir_fd=fd)
            try:
                os.fchmod(tfd, value)
            finally:
                os.close(tfd)
            done.append(name)
        except OSError:
            errors.append(f"{name}: could not change permissions")
        finally:
            os.close(fd)
    return {"done": done, "errors": errors}


# ---------------------------------------------------------------- archives

def zip_add(zf, dir_fd, name, arc, budget):
    st = lstat_at(dir_fd, name)
    if st is None or stat.S_ISLNK(st.st_mode) or name.startswith(PART_PREFIX):
        return
    budget[1] -= 1
    if budget[1] < 0:
        raise Fail("too many files for one archive")
    if stat.S_ISDIR(st.st_mode):
        info = zipfile.ZipInfo(arc + "/", time.localtime(st.st_mtime)[:6])
        info.external_attr = (0o40755 << 16) | 0x10
        zf.writestr(info, b"")
        sub = os.open(name, DIR_FLAGS, dir_fd=dir_fd)
        try:
            for child in sorted(os.listdir(sub)):
                zip_add(zf, sub, child, f"{arc}/{child}", budget)
        finally:
            os.close(sub)
        return
    if not stat.S_ISREG(st.st_mode):
        return
    budget[0] -= st.st_size
    if budget[0] < 0:
        raise Fail("too much data for one archive (max 1 GB)")
    ffd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=dir_fd)
    with os.fdopen(ffd, "rb") as src:
        mtime = max(st.st_mtime, 315532800)  # zip cannot store dates before 1980
        info = zipfile.ZipInfo(arc, time.localtime(mtime)[:6])
        info.external_attr = (stat.S_IMODE(st.st_mode) | 0o100000) << 16
        info.compress_type = zipfile.ZIP_DEFLATED
        with zf.open(info, "w", force_zip64=True) as out:
            while True:
                buf = src.read(1024 * 1024)
                if not buf:
                    break
                out.write(buf)


def op_compress(root_fd, a):
    dirs, name = split_target(a.get("dest", ""))
    if not name.lower().endswith(".zip"):
        raise Fail("the archive name must end with .zip")
    items = path_list(a)
    fd = open_dir(root_fd, dirs)
    tmp = f"{PART_PREFIX}{os.getpid():x}zip"
    try:
        if lstat_at(fd, name) is not None:
            raise Fail("a file with this name already exists")
        budget = [ARCHIVE_MAX_BYTES, ARCHIVE_MAX_ENTRIES]
        try:
            zfd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o644, dir_fd=fd)
            with os.fdopen(zfd, "wb") as raw, zipfile.ZipFile(raw, "w", zipfile.ZIP_DEFLATED, allowZip64=True) as zf:
                for sdirs, sname in items:
                    sfd = open_dir(root_fd, sdirs)
                    try:
                        zip_add(zf, sfd, sname, sname, budget)
                    finally:
                        os.close(sfd)
            os.rename(tmp, name, src_dir_fd=fd, dst_dir_fd=fd)
        except BaseException as e:
            try:
                os.unlink(tmp, dir_fd=fd)
            except OSError:
                pass
            if isinstance(e, OSError):
                quota_fail(e, "could not create the archive")
            raise
        st = lstat_at(fd, name)
        return {"size": st.st_size if st else 0}
    finally:
        os.close(fd)


def ensure_dirs(base_fd, parts):
    """Opens (creating when missing) the folders parts below base_fd; never follows links."""
    fd = os.dup(base_fd)
    try:
        for p in parts:
            try:
                os.mkdir(p, 0o755, dir_fd=fd)
            except FileExistsError:
                pass
            nxt = os.open(p, DIR_FLAGS, dir_fd=fd)
            os.close(fd)
            fd = nxt
        return fd
    except OSError as e:
        os.close(fd)
        if getattr(e, "errno", 0) == 122:
            quota_fail(e, "")
        raise Fail("could not create a folder from the archive (a file with the same name exists?)")


def write_member(base_fd, parts, src, mode, stats):
    fd = ensure_dirs(base_fd, parts[:-1])
    name = parts[-1]
    try:
        st = lstat_at(fd, name)
        if st is not None and not stat.S_ISREG(st.st_mode):
            stats["skipped"] += 1
            return
        if name.startswith(PART_PREFIX):
            stats["skipped"] += 1
            return
        tmp = f"{PART_PREFIX}{os.getpid():x}x"
        try:
            ofd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC, 0o644, dir_fd=fd)
            with os.fdopen(ofd, "wb") as out:
                while True:
                    buf = src.read(1024 * 1024)
                    if not buf:
                        break
                    stats["bytes"] += len(buf)
                    if stats["bytes"] > ARCHIVE_MAX_BYTES:
                        raise Fail("the archive is too big to extract here (max 1 GB unpacked)")
                    out.write(buf)
                os.fchmod(out.fileno(), (mode & 0o755) | 0o600 if mode else 0o644)
            os.rename(tmp, name, src_dir_fd=fd, dst_dir_fd=fd)
            stats["files"] += 1
        except BaseException as e:
            try:
                os.unlink(tmp, dir_fd=fd)
            except OSError:
                pass
            if isinstance(e, OSError):
                quota_fail(e, "could not write a file from the archive")
            raise
    finally:
        os.close(fd)


def member_parts(name):
    name = name.replace("\\", "/")
    parts = [p for p in name.split("/") if p not in ("", ".")]
    if not parts or any(p == ".." or len(p.encode()) > 255 or "\x00" in p for p in parts):
        return None
    return parts


def op_extract(root_fd, a):
    sdirs, sname = split_target(a.get("path", ""))
    dest = parts_of(a.get("dest", ""))
    sfd = open_dir(root_fd, sdirs)
    try:
        try:
            afd = os.open(sname, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=sfd)
        except OSError:
            raise Fail("archive not found")
    finally:
        os.close(sfd)
    stats = {"files": 0, "folders": 0, "skipped": 0, "bytes": 0}
    with os.fdopen(afd, "rb") as raw:
        if not stat.S_ISREG(os.fstat(raw.fileno()).st_mode):
            raise Fail("not a file")
        # The destination folder is created (inside public_html) when it does not exist yet.
        base = ensure_dirs(root_fd, dest)
        try:
            lower = sname.lower()
            if lower.endswith(".zip"):
                try:
                    zf = zipfile.ZipFile(raw)
                except zipfile.BadZipFile:
                    raise Fail("this is not a valid ZIP file")
                with zf:
                    infos = zf.infolist()
                    if len(infos) > ARCHIVE_MAX_ENTRIES:
                        raise Fail("the archive has too many files")
                    if sum(i.file_size for i in infos) > ARCHIVE_MAX_BYTES:
                        raise Fail("the archive is too big to extract here (max 1 GB unpacked)")
                    for info in infos:
                        parts = member_parts(info.filename)
                        if parts is None:
                            stats["skipped"] += 1
                            continue
                        mode = (info.external_attr >> 16) & 0o177777
                        if stat.S_ISLNK(mode):
                            stats["skipped"] += 1
                            continue
                        if info.is_dir():
                            os.close(ensure_dirs(base, parts))
                            stats["folders"] += 1
                            continue
                        if info.flag_bits & 0x1:
                            raise Fail("password-protected ZIP files are not supported")
                        with zf.open(info) as src:
                            write_member(base, parts, src, stat.S_IMODE(mode), stats)
            elif lower.endswith((".tar", ".tar.gz", ".tgz", ".tar.bz2", ".tbz2", ".tar.xz", ".txz")):
                try:
                    tf = tarfile.open(fileobj=raw, mode="r:*")
                except tarfile.TarError:
                    raise Fail("this is not a valid TAR archive")
                with tf:
                    count = 0
                    for m in tf:
                        count += 1
                        if count > ARCHIVE_MAX_ENTRIES:
                            raise Fail("the archive has too many files")
                        parts = member_parts(m.name)
                        if parts is None or not (m.isfile() or m.isdir()):
                            stats["skipped"] += 1
                            continue
                        if m.isdir():
                            os.close(ensure_dirs(base, parts))
                            stats["folders"] += 1
                            continue
                        src = tf.extractfile(m)
                        if src is None:
                            stats["skipped"] += 1
                            continue
                        with src:
                            write_member(base, parts, src, m.mode, stats)
            else:
                raise Fail("only .zip, .tar, .tar.gz, .tgz, .tar.bz2 and .tar.xz archives can be extracted")
        finally:
            os.close(base)
    return stats


OPS = {
    "list": op_list, "search": op_search, "size": op_size, "read_chunk": op_read_chunk, "write_chunk": op_write_chunk,
    "new_file": op_new_file, "copy": op_copy, "move": op_move, "delete": op_delete, "chmod": op_chmod,
    "compress": op_compress, "extract": op_extract,
}


def main():
    try:
        req = json.loads(sys.stdin.read())
        root = req["root"]
        op = OPS[req["op"]]
        args = req.get("args") or {}
        if not isinstance(args, dict):
            raise ValueError
        os.umask(0o022)
        root_fd = os.open(root, DIR_FLAGS)
        try:
            result = op(root_fd, args)
        finally:
            os.close(root_fd)
        out = {"ok": True, "result": result}
    except Fail as e:
        out = {"ok": False, "error": str(e)}
    except (KeyError, ValueError, TypeError):
        out = {"ok": False, "error": "invalid request"}
    except RecursionError:
        out = {"ok": False, "error": "folders are nested too deeply"}
    except OSError as e:
        out = {"ok": False, "error": "disk quota exceeded (your storage is full)" if e.errno == 122 else "file operation failed"}
    sys.stdout.write(json.dumps(out))


if __name__ == "__main__":
    main()
FHHFSXEOF
chown root:root /usr/local/sbin/fhh-fsx-helper.py
chmod 755 /usr/local/sbin/fhh-fsx-helper.py

# Website backups helper (root only) + daily automatic backups of paid accounts (02:40).
cat > /usr/local/sbin/fhh-backup.py <<'FHHBACKUPEOF'
#!/usr/bin/python3 -I
"""Free Hosting Hub website backups (run as root by the Node API or by cron).

  fhh-backup.py create  <user> <manual|auto>    one backup: website files (public_html) + every MySQL database
  fhh-backup.py restore <user> <id> <files|databases|all>
  fhh-backup.py auto                              daily: every paid account (package fhh-*)

Backups live in /backup/fhh/<user>/<id>.tar (root only). Each has a status file <id>.json.
Retention: free accounts keep the newest 2 manual backups; paid accounts keep 7 automatic + 3 manual.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time

ROOT = "/backup/fhh"
BIN = "/usr/local/hestia/bin/"
RE_USER = re.compile(r"^(?:u[a-z0-9]{9}|fhb_[a-z0-9]{6})$")
RE_ID = re.compile(r"^[0-9]{8}-[0-9]{6}$")
RE_DB = re.compile(r"^[a-z0-9_]{1,64}$")
RE_DOMAIN = re.compile(r"^[a-z0-9.-]{1,190}$")


def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def hestia_json(cmd, *args):
    out = subprocess.run([BIN + cmd, *args, "json"], capture_output=True, text=True, timeout=120)
    try:
        return json.loads(out.stdout or "{}")
    except ValueError:
        return {}


def is_paid(user):
    info = hestia_json("v-list-user", user).get(user, {})
    return str(info.get("PACKAGE", "")).startswith("fhh-")


def write_json(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(data, f)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def user_dir(user):
    d = os.path.join(ROOT, user)
    os.makedirs(d, mode=0o700, exist_ok=True)
    os.chmod(ROOT, 0o700)
    return d


def retention(user, base):
    paid = is_paid(user)
    keep = {"auto": 7 if paid else 0, "manual": 3 if paid else 2}
    items = []
    for name in os.listdir(base):
        if name.endswith(".json") and RE_ID.match(name[:-5]):
            try:
                with open(os.path.join(base, name)) as f:
                    meta = json.load(f)
            except (OSError, ValueError):
                continue
            if meta.get("status") in ("ok", "failed"):
                items.append(meta)
    for kind, n in keep.items():
        mine = sorted([m for m in items if m.get("kind") == kind], key=lambda m: m["id"], reverse=True)
        for m in mine[n:]:
            for ext in (".tar", ".json"):
                try:
                    os.remove(os.path.join(base, m["id"] + ext))
                except OSError:
                    pass


def create(user, kind):
    base = user_dir(user)
    lock = os.path.join(base, ".lock")
    try:
        fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.write(fd, str(os.getpid()).encode())
        os.close(fd)
        try:
            os.remove(os.path.join(base, ".pending"))
        except OSError:
            pass
    except FileExistsError:
        # Stale lock (older than 6 hours) is removed; otherwise another backup is running.
        if time.time() - os.path.getmtime(lock) < 6 * 3600:
            print("busy")
            return 2
        os.remove(lock)
        return create(user, kind)
    bid = time.strftime("%Y%m%d-%H%M%S", time.gmtime())
    meta = {"id": bid, "kind": kind, "status": "running", "createdAt": now_iso(), "size": 0, "error": "", "domains": [], "databases": []}
    status = os.path.join(base, bid + ".json")
    write_json(status, meta)
    tmp = os.path.join(base, ".tmp-" + bid)
    try:
        os.makedirs(tmp, mode=0o700)
        web = f"/home/{user}/web"
        for domain in sorted(os.listdir(web)) if os.path.isdir(web) else []:
            docroot = os.path.join(web, domain, "public_html")
            if not RE_DOMAIN.match(domain) or not os.path.isdir(docroot) or os.path.islink(docroot):
                continue
            r = subprocess.run(["tar", "-czf", os.path.join(tmp, f"files-{domain}.tar.gz"), "-C", os.path.join(web, domain), "public_html"], capture_output=True, text=True, timeout=7200)
            if r.returncode not in (0, 1):  # 1 = some files changed while reading (still a valid archive)
                raise RuntimeError("file archive failed: " + r.stderr.strip()[-200:])
            meta["domains"].append(domain)
        for db in sorted(hestia_json("v-list-databases", user).keys()):
            if not RE_DB.match(db) or not db.startswith(user + "_"):
                continue
            out_path = os.path.join(tmp, f"db-{db}.sql.gz")
            with open(out_path, "wb") as out:
                dump = subprocess.Popen(["mysqldump", "--single-transaction", "--quick", "--routines", "--triggers", "--default-character-set=utf8mb4", db], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                gz = subprocess.Popen(["gzip", "-6"], stdin=dump.stdout, stdout=out)
                dump.stdout.close()
                gz.communicate(timeout=7200)
                err = dump.stderr.read().decode(errors="replace")
                dump.wait(timeout=60)
            if dump.returncode != 0 or gz.returncode != 0:
                raise RuntimeError(f"database {db} dump failed: {err.strip()[-200:]}")
            meta["databases"].append(db)
        with open(os.path.join(tmp, "manifest.json"), "w") as f:
            json.dump({"user": user, "id": bid, "createdAt": meta["createdAt"], "domains": meta["domains"], "databases": meta["databases"]}, f)
        final = os.path.join(base, bid + ".tar")
        with tarfile.open(final + ".part", "w") as t:
            for name in sorted(os.listdir(tmp)):
                t.add(os.path.join(tmp, name), arcname=name)
        os.chmod(final + ".part", 0o600)
        os.replace(final + ".part", final)
        meta["size"] = os.path.getsize(final)
        meta["status"] = "ok"
        meta["finishedAt"] = now_iso()
    except Exception as e:  # noqa: BLE001
        meta["status"] = "failed"
        meta["error"] = str(e)[:300]
        try:
            os.remove(os.path.join(base, bid + ".tar.part"))
        except OSError:
            pass
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
        write_json(status, meta)
        try:
            os.remove(lock)
        except OSError:
            pass
    retention(user, base)
    return 0 if meta["status"] == "ok" else 1


def restore(user, bid, what):
    base = user_dir(user)
    archive = os.path.join(base, bid + ".tar")
    state_path = os.path.join(base, "restore.json")
    state = {"id": bid, "what": what, "status": "running", "startedAt": now_iso(), "error": "", "restored": []}
    write_json(state_path, state)
    tmp = os.path.join(base, ".restore-" + bid)
    try:
        if not os.path.isfile(archive):
            raise RuntimeError("backup not found")
        shutil.rmtree(tmp, ignore_errors=True)
        os.makedirs(tmp, mode=0o700)
        with tarfile.open(archive) as t:
            members = [m for m in t.getmembers() if m.isfile() and "/" not in m.name and ".." not in m.name]
            t.extractall(tmp, members=members, filter="data")
        if what in ("files", "all"):
            for name in sorted(os.listdir(tmp)):
                m = re.match(r"^files-([a-z0-9.-]{1,190})\.tar\.gz$", name)
                if not m:
                    continue
                domain = m.group(1)
                target = f"/home/{user}/web/{domain}/public_html"
                if not os.path.isdir(target) or os.path.realpath(target) != target:
                    continue
                ex = os.path.join(tmp, "x-" + domain)
                os.makedirs(ex, mode=0o700)
                r = subprocess.run(["tar", "-xzf", os.path.join(tmp, name), "-C", ex, "--same-owner", "--no-overwrite-dir"], capture_output=True, text=True, timeout=7200)
                if r.returncode != 0 or not os.path.isdir(os.path.join(ex, "public_html")):
                    raise RuntimeError("file archive could not be read")
                r = subprocess.run(["rsync", "-a", "--delete", os.path.join(ex, "public_html") + "/", target + "/"], capture_output=True, text=True, timeout=7200)
                if r.returncode != 0:
                    raise RuntimeError("file restore failed: " + r.stderr.strip()[-200:])
                state["restored"].append(f"files:{domain}")
        if what in ("databases", "all"):
            existing = set(hestia_json("v-list-databases", user).keys())
            for name in sorted(os.listdir(tmp)):
                m = re.match(r"^db-([a-z0-9_]{1,64})\.sql\.gz$", name)
                if not m or m.group(1) not in existing or not m.group(1).startswith(user + "_"):
                    continue
                with open(os.path.join(tmp, name), "rb") as src:
                    gz = subprocess.Popen(["gzip", "-dc"], stdin=src, stdout=subprocess.PIPE)
                    my = subprocess.Popen(["mysql", "--default-character-set=utf8mb4", m.group(1)], stdin=gz.stdout, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
                    gz.stdout.close()
                    _, err = my.communicate(timeout=7200)
                    gz.wait(timeout=60)
                if my.returncode != 0:
                    raise RuntimeError(f"database {m.group(1)} restore failed: {err.decode(errors='replace').strip()[-200:]}")
                state["restored"].append(f"db:{m.group(1)}")
        state["status"] = "ok"
    except Exception as e:  # noqa: BLE001
        state["status"] = "failed"
        state["error"] = str(e)[:300]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
        state["finishedAt"] = now_iso()
        write_json(state_path, state)
    return 0 if state["status"] == "ok" else 1


def auto():
    users = hestia_json("v-list-users")
    for user, info in sorted(users.items()):
        if RE_USER.match(user) and str(info.get("PACKAGE", "")).startswith("fhh-") and info.get("SUSPENDED") != "yes":
            create(user, "auto")
    return 0


def main(argv):
    if len(argv) >= 3 and argv[0] == "create" and RE_USER.match(argv[1]) and argv[2] in ("manual", "auto"):
        return create(argv[1], argv[2])
    if len(argv) >= 4 and argv[0] == "restore" and RE_USER.match(argv[1]) and RE_ID.match(argv[2]) and argv[3] in ("files", "databases", "all"):
        return restore(argv[1], argv[2], argv[3])
    if argv[:1] == ["auto"]:
        return auto()
    print(__doc__)
    return 64


if __name__ == "__main__":
    os.umask(0o077)
    sys.exit(main(sys.argv[1:]))
FHHBACKUPEOF
chmod 700 /usr/local/sbin/fhh-backup.py
mkdir -p /backup/fhh && chmod 700 /backup/fhh
cat > /etc/cron.d/fhh-backups <<'CRONEOF'
# Free Hosting Hub: daily automatic backups of paid accounts
40 2 * * * root /usr/bin/python3 -I /usr/local/sbin/fhh-backup.py auto >/dev/null 2>&1
CRONEOF
chmod 644 /etc/cron.d/fhh-backups

cat > /etc/systemd/system/fhh-node-api.service <<'EOF'
[Unit]
Description=Free Hosting Hub Node API (signed HestiaCP operations)
After=network.target hestia.service

[Service]
ExecStart=/usr/bin/python3 /usr/local/sbin/fhh-node-api.py
Restart=always
RestartSec=3
NoNewPrivileges=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
EOF

# Old versions proxied the API through nginx; Hestia restarts nginx on every change, which dropped requests.
for f in /home/*/conf/web/"$HOST"/nginx.ssl.conf_fhhapi; do
  if [ -f "$f" ]; then rm -f "$f"; nginx -t >/dev/null 2>&1 && systemctl reload nginx || true; fi
done

# Firewall: allow the API port (requests are still HMAC-signed, time-limited and one-time).
if ! /usr/local/hestia/bin/v-list-firewall plain | awk -F'\t' '$4=="8443"' | grep -q .; then
  /usr/local/hestia/bin/v-add-firewall-rule ACCEPT 0.0.0.0/0 8443 TCP FHH-NODE-API >/dev/null
fi

# Restart the API when Hestia renews the Let's Encrypt certificate.
cat > /etc/systemd/system/fhh-node-api-cert.path <<'EOF'
[Unit]
Description=Restart FHH Node API when the server certificate changes

[Path]
PathChanged=/usr/local/hestia/ssl/certificate.crt

[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/fhh-node-api-cert.service <<'EOF'
[Unit]
Description=Restart FHH Node API after certificate renewal

[Service]
Type=oneshot
ExecStart=/bin/systemctl restart fhh-node-api.service
EOF

systemctl daemon-reload
systemctl enable --now fhh-node-api.service >/dev/null
systemctl enable --now fhh-node-api-cert.path >/dev/null
systemctl restart fhh-node-api.service
sleep 1
if systemctl is-active --quiet fhh-node-api.service; then
  echo "OK: Node API running at https://$HOST:8443/_fhh/api"
else
  echo "Node API failed to start: journalctl -u fhh-node-api -n 20" >&2
  exit 1
fi
