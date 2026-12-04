#!/bin/bash
# Free Hosting Hub - server health agent installer.
# Sends CPU / RAM / disk / load / service status to the admin console every 2 minutes.
# The agent only REPORTS metrics; its token cannot control the website or other servers.
#
# Usage (as root on the hosting server):
#   bash install.sh --node <NODE_ID> --token <TOKEN> --url https://freehostinghub.com/api/node/report
set -euo pipefail

NODE_ID=""
TOKEN=""
URL=""
while [ $# -gt 0 ]; do
  case "$1" in
    --node) NODE_ID="${2:-}"; shift 2 ;;
    --token) TOKEN="${2:-}"; shift 2 ;;
    --url) URL="${2:-}"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

[ "$(id -u)" = "0" ] || { echo "Run as root." >&2; exit 1; }
[[ "$NODE_ID" =~ ^node-[a-z0-9]{6,32}$ ]] || { echo "Invalid --node" >&2; exit 2; }
[[ "$TOKEN" =~ ^fhn_[a-f0-9]{48}$ ]] || { echo "Invalid --token" >&2; exit 2; }
[[ "$URL" =~ ^https://[A-Za-z0-9.-]+/api/node/report$ ]] || { echo "Invalid --url" >&2; exit 2; }
command -v python3 >/dev/null || { echo "python3 is required" >&2; exit 1; }
command -v curl >/dev/null || { echo "curl is required" >&2; exit 1; }

install -d -m 700 /etc/fhh
umask 077
cat > /etc/fhh/agent.env <<EOF
FHH_NODE_ID=$NODE_ID
FHH_TOKEN=$TOKEN
FHH_REPORT_URL=$URL
EOF
chmod 600 /etc/fhh/agent.env
umask 022

cat > /usr/local/sbin/fhh-agent <<'AGENT'
#!/bin/bash
# Free Hosting Hub health agent v1 - collects metrics and POSTs them to the controller.
set -u
. /etc/fhh/agent.env

read -r _ u1 n1 s1 i1 w1 x1 y1 z1 _ < /proc/stat
sleep 2
read -r _ u2 n2 s2 i2 w2 x2 y2 z2 _ < /proc/stat
busy=$(( (u2+n2+s2+x2+y2+z2) - (u1+n1+s1+x1+y1+z1) ))
total=$(( busy + (i2+w2) - (i1+w1) ))

SERVICES=""
for s in nginx mariadb hestia fail2ban vsftpd fhh-egress $(systemctl list-units --type=service --no-legend 'php*-fpm.service' 2>/dev/null | awk '{print $1}' | sed 's/\.service$//'); do
  SERVICES="$SERVICES $s=$(systemctl is-active "$s" 2>/dev/null || true)"
done

USERS=0
SITES=0
for uconf in $(grep -l "ROLE='user'" /usr/local/hestia/data/users/*/user.conf 2>/dev/null); do
  USERS=$((USERS + 1))
  wconf="$(dirname "$uconf")/web.conf"
  [ -f "$wconf" ] && SITES=$((SITES + $(grep -c "DOMAIN=" "$wconf" || true)))
done
PANEL=$(dpkg-query -W -f='${Version}' hestia 2>/dev/null || echo "")
PHPV=$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;' 2>/dev/null || echo "")

BUSY=$busy TOTAL=$total SERVICES="$SERVICES" USERS=$USERS SITES=$SITES PANEL="hestia $PANEL" PHPV="$PHPV" python3 - <<'PY' | \
  curl -fsS -m 20 -X POST -H "Content-Type: application/json" -H "X-FHH-Node: $FHH_NODE_ID" \
       -H "Authorization: Bearer $FHH_TOKEN" --data-binary @- "$FHH_REPORT_URL" >/dev/null
import json, os, shutil, platform
mem = {}
for line in open('/proc/meminfo'):
    k, v = line.split(':', 1)
    mem[k] = int(v.split()[0])
total = int(os.environ['TOTAL']) or 1
du = shutil.disk_usage('/')
load = open('/proc/loadavg').read().split()
os_name = ''
try:
    for line in open('/etc/os-release'):
        if line.startswith('PRETTY_NAME='):
            os_name = line.split('=', 1)[1].strip().strip('"')
except OSError:
    pass
services = {}
for pair in os.environ.get('SERVICES', '').split():
    name, _, state = pair.partition('=')
    services[name] = state
swap_total = mem.get('SwapTotal', 0)
metrics = {
    'cpu': round(100.0 * int(os.environ['BUSY']) / total, 1),
    'mem': round(100.0 * (mem['MemTotal'] - mem.get('MemAvailable', 0)) / mem['MemTotal'], 1),
    'memTotalMb': round(mem['MemTotal'] / 1024),
    'swap': round(100.0 * (swap_total - mem.get('SwapFree', 0)) / swap_total, 1) if swap_total else 0,
    'disk': round(100.0 * du.used / du.total, 1),
    'diskTotalGb': round(du.total / 1024 ** 3, 1),
    'load1': float(load[0]), 'load5': float(load[1]), 'load15': float(load[2]),
    'cores': os.cpu_count(),
    'uptimeSec': int(float(open('/proc/uptime').read().split()[0])),
    'users': int(os.environ.get('USERS', '0') or 0),
    'sites': int(os.environ.get('SITES', '0') or 0),
    'services': services,
    'os': os_name, 'kernel': platform.release(),
    'panel': os.environ.get('PANEL', ''), 'php': os.environ.get('PHPV', ''),
    'agentVersion': '1',
}
print(json.dumps({'metrics': metrics}))
PY
AGENT
chmod 755 /usr/local/sbin/fhh-agent

cat > /etc/systemd/system/fhh-agent.service <<'EOF'
[Unit]
Description=Free Hosting Hub health agent (one report)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/fhh-agent
Nice=10
EOF

cat > /etc/systemd/system/fhh-agent.timer <<'EOF'
[Unit]
Description=Free Hosting Hub health agent every 2 minutes

[Timer]
OnBootSec=1min
OnUnitActiveSec=2min
AccuracySec=15s

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable --now fhh-agent.timer >/dev/null
if systemctl start fhh-agent.service; then
  echo "OK: agent installed and first report sent. It will report every 2 minutes."
else
  echo "Agent installed, but the first report failed. Check: journalctl -u fhh-agent.service -n 20" >&2
  exit 1
fi
