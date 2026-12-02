# MOFH API Proxy

MyOwnFreeHost (MOFH) accepts API calls **only from whitelisted IP addresses**. Cloudflare Workers
do not have a fixed outgoing IP, so the website calls this small proxy and the proxy calls MOFH.

You need any Linux server with a **fixed public IP** (e.g. Oracle Cloud Always Free VM, or a cheap VPS).
Do **not** host it on free shared hosting (InfinityFree/MOFH accounts) — their anti-bot check blocks API calls.

## 1. Run the proxy

```bash
# Node.js 18+ required
sudo mkdir -p /opt/mofh-proxy && sudo cp server.mjs /opt/mofh-proxy/
openssl rand -hex 32        # copy this value = PROXY_SECRET
```

`/etc/systemd/system/mofh-proxy.service`:

```ini
[Unit]
Description=MOFH API proxy
After=network.target

[Service]
Environment=PROXY_SECRET=PASTE_THE_RANDOM_VALUE_HERE
Environment=PORT=8787
ExecStart=/usr/bin/node /opt/mofh-proxy/server.mjs
Restart=always
User=nobody

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now mofh-proxy
```

## 2. HTTPS with a domain name (Cloudflare Workers cannot call bare IP addresses)

1. Add a DNS record `mofh-proxy.yourdomain.com` → your server IP (**DNS only / grey cloud** in Cloudflare).
2. Install Caddy and use this `/etc/caddy/Caddyfile`:

```
mofh-proxy.yourdomain.com {
    reverse_proxy 127.0.0.1:8787
}
```

`sudo systemctl reload caddy` — Caddy gets the HTTPS certificate automatically.
Check: `curl https://mofh-proxy.yourdomain.com/health` → `ok`

## 3. Whitelist the server IP in MOFH

MOFH reseller panel → **API** → **Setup WHM API** → select your domain → **Get Keys / Set allow ip address**
→ put your server's public IP in "API Allowed IP Address" → **Update Settings**.

## 4. Cloudflare Variables & Secrets (Worker / Pages project)

| Name | Value |
|---|---|
| `MOFH_API_USERNAME` | API username from the MOFH API page |
| `MOFH_API_PASSWORD` | API password from the MOFH API page |
| `MOFH_PLAN` | Package name from MOFH → Quotas & Packages |
| `MOFH_API_URL` | `https://mofh-proxy.yourdomain.com` |
| `MOFH_PROXY_SECRET` | the same PROXY_SECRET as on the server |
| `MOFH_CALLBACK_SECRET` | another random value (`openssl rand -hex 24`) |

## 5. Callback URL in MOFH

Set the callback URL in the MOFH reseller panel (API section) to:

```
https://yourdomain.com/api/mofh/callback?token=<MOFH_CALLBACK_SECRET>
```

MOFH uses it to tell the website when an account is activated, suspended, reactivated or deleted.
