# Cloudflare Tunnel Complete Configuration

## 🎯 Final Configuration for All Three Domains

### 1. www.winvestwithdrawl.com (Winvest App)

| Setting | Value |
|---------|-------|
| **Type** | Public hostname |
| **Subdomain** | `www` |
| **Domain** | `winvestwithdrawl.com` |
| **Service Type** | HTTP |
| **URL** | `http://localhost:8081` |
| **HTTP Host Header** | `www.winvestwithdrawl.com` |

### 2. winvestwithdrawl.com (Winvest App - Root)

| Setting | Value |
|---------|-------|
| **Type** | Public hostname |
| **Subdomain** | *(leave empty for root domain)* |
| **Domain** | `winvestwithdrawl.com` |
| **Service Type** | HTTP |
| **URL** | `http://localhost:8081` |
| **HTTP Host Header** | `winvestwithdrawl.com` |

### 3. pay.winvestwithdrawl.com (BTCPay Server)

| Setting | Value |
|---------|-------|
| **Type** | Public hostname |
| **Subdomain** | `pay` |
| **Domain** | `winvestwithdrawl.com` |
| **Service Type** | HTTP |
| **URL** | `http://localhost:23000` ⚠️ |
| **HTTP Host Header** | `pay.winvestwithdrawl.com` |

---

## 📸 Step-by-Step Configuration (Visual Guide)

### For Each Hostname:

1. **Go to:** https://one.dash.cloudflare.com/
2. **Navigate:** Networks → Tunnels → `winvest-tunnel`
3. **Click:** Public Hostname tab
4. **Click:** Add a public hostname (or Edit existing)

### Fill in the form:

```
┌─────────────────────────────────────────────────────┐
│  Add a public hostname                              │
├─────────────────────────────────────────────────────┤
│                                                     │
│  Subdomain: [www_______________]                   │
│                                                     │
│  Domain: [winvestwithdrawl.com ▼]                  │
│                                                     │
│  Path: [_________________] (leave empty)           │
│                                                     │
├─────────────────────────────────────────────────────┤
│  Service                                            │
├─────────────────────────────────────────────────────┤
│                                                     │
│  Type: [HTTP ▼]                                    │
│                                                     │
│  URL: [http://localhost:8081]                      │
│                                                     │
├─────────────────────────────────────────────────────┤
│  Additional application settings                    │
├─────────────────────────────────────────────────────┤
│                                                     │
│  ▼ HTTP Settings                                   │
│                                                     │
│     HTTP Host Header                               │
│     [www.winvestwithdrawl.com]                     │
│                                                     │
│  ▼ TLS Settings                                    │
│     ☐ No TLS Verify                                │
│                                                     │
│  ▼ Additional headers                              │
│     (leave empty)                                  │
│                                                     │
└─────────────────────────────────────────────────────┘
     [Cancel]  [Save hostname]
```

**Repeat for all three domains with their respective values.**

---

## 🔍 Why HTTP Host Header Matters

### Your Nginx Configuration Uses $http_host

From your `nginx.conf`:

```nginx
proxy_set_header Host $http_host;
```

This means nginx passes the **Host header** to your backend. The backend uses it for:

1. **Identifying which domain** was requested
2. **CORS validation** (`ALLOWED_ORIGINS` in .env)
3. **Generating correct URLs** in responses
4. **Logging and analytics**

### Without Setting Host Header:

```
❌ User visits: https://www.winvestwithdrawl.com
❌ Backend sees: Host: localhost:8081
❌ CORS fails, redirects break, logs show localhost
```

### With Host Header Set:

```
✅ User visits: https://www.winvestwithdrawl.com
✅ Backend sees: Host: www.winvestwithdrawl.com
✅ CORS works, redirects work, logs show real domain
```

---

## 🎯 Port Assignment Reference

| Service | Port | Protocol | Exposed? |
|---------|------|----------|----------|
| **Winvest nginx** | 8081 | HTTP | Via tunnel only |
| **Winvest nginx** | 8444 | HTTPS | No (tunnel handles SSL) |
| **Winvest backend** | 3002 | HTTP | Internal only |
| **BTCPay nginx** | 23000 | HTTP | Via tunnel only |
| **BTCPay nginx** | 23001 | HTTPS | No (tunnel handles SSL) |
| **BTCPay Server** | 23003 | HTTP | Internal only |
| **Bitcoin Core RPC** | 23002 | HTTP | Internal only |
| **PostgreSQL** | 5434 | TCP | Localhost only |
| **Redis** | 6381 | TCP | Localhost only |

**Security:** All services are internal. Only Cloudflare Tunnel can access them.

---

## ✅ Verification Checklist

After configuring all three hostnames:

### 1. Check Tunnel Status

In Cloudflare Dashboard:
- [ ] Tunnel shows **"Healthy"**
- [ ] All 3 hostnames listed
- [ ] Connections: **4/4** (or 2/2)

### 2. Test Main Site

```bash
# Should return 200 OK
curl -I https://www.winvestwithdrawl.com
curl -I https://winvestwithdrawl.com
```

Expected headers:
```
HTTP/2 200
server: cloudflare
x-frame-options: SAMEORIGIN
x-content-type-options: nosniff
```

### 3. Test Host Header Passthrough

```bash
# Check if correct host reaches backend
curl https://www.winvestwithdrawl.com/health -v 2>&1 | grep -i host

# Should show: Host: www.winvestwithdrawl.com (not localhost)
```

### 4. Test BTCPay Subdomain (After Installation)

```bash
# Before BTCPay installed: timeout/error (normal)
curl -I https://pay.winvestwithdrawl.com

# After BTCPay installed: 200 OK
```

### 5. Browser Test

Open in browser:
- [ ] `https://www.winvestwithdrawl.com` → Loads Winvest
- [ ] `https://winvestwithdrawl.com` → Loads Winvest
- [ ] `https://pay.winvestwithdrawl.com` → Error (before BTCPay) or BTCPay login (after)

---

## 🚨 Common Issues & Fixes

### Issue: "Bad Gateway" (502)

**Symptoms:** Page shows Cloudflare 502 error

**Causes:**
1. Service not running on specified port
2. Wrong port number
3. Service crashed

**Debug:**
```bash
# Check if nginx is running
docker ps | grep winvest-nginx

# Test port locally
curl http://localhost:8081

# Check nginx logs
docker logs winvest-nginx --tail 50
```

**Fix:**
```bash
cd ~/winvest
docker-compose restart nginx
```

---

### Issue: CORS Errors in Browser

**Symptoms:** Console shows `Access-Control-Allow-Origin` errors

**Cause:** Host header not matching `ALLOWED_ORIGINS` in `.env`

**Check your .env:**
```bash
ALLOWED_ORIGINS=http://localhost:8080,http://localhost:3001,http://127.0.0.1:8080,http://127.0.0.1:3001
```

**Fix:** Add your domain to `.env`:
```bash
ALLOWED_ORIGINS=http://localhost:8080,https://winvestwithdrawl.com,https://www.winvestwithdrawl.com
```

Then restart:
```bash
docker-compose restart backend
```

---

### Issue: Infinite Redirects

**Symptoms:** Browser says "Too many redirects"

**Cause:** Backend trying to redirect HTTP→HTTPS, but it already is HTTPS

**Check nginx config:**
```nginx
# Should NOT have this when using Cloudflare Tunnel:
if ($scheme != "https") {
    return 301 https://$host$request_uri;
}
```

**Fix:** Remove any forced HTTPS redirects in nginx (tunnel handles it)

---

### Issue: "Host not found" or Tunnel Unhealthy

**Symptoms:** Tunnel status shows red "Unhealthy"

**Debug:**
```bash
# Check cloudflared is running
docker ps | grep cloudflared

# Check logs
docker logs winvest-cloudflared --tail 100
```

**Common causes:**
- Tunnel token expired/invalid
- Network connectivity issue
- Cloudflared container crashed

**Fix:**
```bash
# Restart tunnel
docker restart winvest-cloudflared

# If still fails, recreate tunnel in Cloudflare dashboard
# and update CLOUDFLARE_TUNNEL_TOKEN in .env
```

---

### Issue: BTCPay Shows Winvest Page

**Symptoms:** `pay.winvestwithdrawl.com` loads Winvest instead of BTCPay

**Cause:** pay subdomain still pointing to port 8081 instead of 23000

**Fix:** 
1. Edit `pay.winvestwithdrawl.com` hostname in Cloudflare
2. Change URL from `http://localhost:8081` to `http://localhost:23000`
3. Save

---

## 📊 Traffic Flow Diagram

```
┌────────────────────────────────────────────────────────┐
│                     USER BROWSER                       │
└──────────────────┬─────────────────────────────────────┘
                   │
                   │ HTTPS (encrypted)
                   │
┌──────────────────▼─────────────────────────────────────┐
│                CLOUDFLARE EDGE                         │
│  • SSL/TLS termination                                │
│  • DDoS protection                                    │
│  • CDN caching                                        │
│  • WAF (Web Application Firewall)                     │
└──────────────────┬─────────────────────────────────────┘
                   │
                   │ Cloudflare Tunnel (encrypted)
                   │
┌──────────────────▼─────────────────────────────────────┐
│          CLOUDFLARED CONTAINER (Your Server)          │
│  • Receives requests from Cloudflare                  │
│  • Decrypts tunnel traffic                            │
│  • Routes to local services based on hostname         │
└──────────────────┬─────────────────────────────────────┘
                   │
       ┌───────────┴───────────┐
       │                       │
       │ HTTP (internal)       │ HTTP (internal)
       │ Host: www.winvest..   │ Host: pay.winvest..
       │                       │
┌──────▼──────┐         ┌──────▼──────┐
│   nginx     │         │   nginx     │
│   :8081     │         │   :23000    │
└──────┬──────┘         └──────┬──────┘
       │                       │
       │ proxy_pass            │ proxy_pass
       │                       │
┌──────▼──────┐         ┌──────▼──────┐
│  Winvest    │         │  BTCPay     │
│  Backend    │         │  Server     │
│  :3000      │         │  :23003     │
└─────────────┘         └──────┬──────┘
                               │
                        ┌──────▼──────┐
                        │  Bitcoin    │
                        │  Core       │
                        └─────────────┘
```

---

## 🔐 Security Notes

### Why Internal HTTP is Safe

Even though services use HTTP internally:

1. **Traffic never leaves the server** - localhost only
2. **Cloudflare Tunnel encrypts** everything externally
3. **Firewall blocks** direct port access
4. **Docker network isolation** between services

### Headers Added by Your Nginx

From your config:
```nginx
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header X-XSS-Protection "1; mode=block" always;
```

These ensure **browser-level security** even though internal traffic is HTTP.

---

## ✅ Final Configuration Summary

Copy this for reference:

```yaml
# Cloudflare Tunnel: winvest-tunnel
# Token: (stored in .env as CLOUDFLARE_TUNNEL_TOKEN)

Public Hostnames:

1. www.winvestwithdrawl.com
   - Service: http://localhost:8081
   - Host Header: www.winvestwithdrawl.com

2. winvestwithdrawl.com
   - Service: http://localhost:8081
   - Host Header: winvestwithdrawl.com

3. pay.winvestwithdrawl.com
   - Service: http://localhost:23000
   - Host Header: pay.winvestwithdrawl.com
```

---

**Configuration complete! Ready to proceed with BTCPay installation.** 🚀
