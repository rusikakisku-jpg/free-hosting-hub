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

VERSION = "1"
SECRET = open("/etc/fhh/node-api.secret").read().strip().encode()
BIN = "/usr/local/hestia/bin/"
MAX_BODY = 65536
MAX_SKEW_MS = 120000
NONCES = {}
NONCE_LOCK = threading.Lock()
WRITE_LOCK = threading.Lock()

RE_USER = re.compile(r"^u[a-z0-9]{9}$")
RE_DOMAIN = re.compile(r"^(?=.{4,190}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
RE_PASS = re.compile(r"^[A-Za-z0-9!@#%^*_+=.-]{12,64}$")
RE_EMAIL = re.compile(r"^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$")
RE_WPUSER = re.compile(r"^[a-z][a-z0-9_]{2,30}$")
RE_TITLE = re.compile(r"^[A-Za-z0-9 .,!?&()_+-]{1,80}$")
RE_DB = re.compile(r"^u[a-z0-9]{9}_[a-z0-9_]{1,40}$")
PACKAGES = {"free"}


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
    if package not in PACKAGES:
        raise ApiError("invalid package")
    must("v-add-user", user, password, f"{user}@users.invalid", package)
    try:
        must("v-add-web-domain", user, domain)
        ssl = attach_ssl(user, domain)
        must("v-add-web-domain-ftp", user, domain, "ftp", ftp_password)
    except Exception:
        run("v-delete-user", user, "yes")
        raise
    return {"user": user, "domain": domain, "ftpUser": f"{user}_ftp", "ssl": ssl}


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
    must("v-change-web-domain-ftp-password", user, domain, f"{user}_ftp", password)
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
        body = self.rfile.read(length)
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


if __name__ == "__main__":
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain("/usr/local/hestia/ssl/certificate.crt", "/usr/local/hestia/ssl/certificate.key")
    httpd = ThreadingHTTPServer(("0.0.0.0", 8443), Handler)
    httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)
    httpd.serve_forever()
PYEOF
chmod 700 /usr/local/sbin/fhh-node-api.py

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
