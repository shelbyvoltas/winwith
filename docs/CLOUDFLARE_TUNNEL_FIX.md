# Cloudflare Tunnel Configuration Fix

## Current Issue

All three domains are pointing to `https://localhost:8081`, but:
1. Should use `http://` (not `https://`)
2. `pay.winvestwithdrawl.com` needs different port (23000, not 8081)

---

## ✅ Correct Configuration

### For Winvest App (www and root domain)

**Domain:** `www.winvestwithdrawl.com`
- Service Type: **HTTP**
- URL: **`http://localhost:8081`**

**Domain:** `winvestwithdrawl.com`
- Service Type: **HTTP**
- URL: **`http://localhost:8081`**

### For BTCPay Server

**Domain:** `pay.winvestwithdrawl.com`
- Service Type: **HTTP**
- URL: **`http://localhost:23000`** ⚠️ Different port!

---

## 🔧 How to Fix in Cloudflare Dashboard

### Step 1: Edit www.winvestwithdrawl.com

1. Go to: https://one.dash.cloudflare.com/
2. Navigate to: **Networks → Tunnels → winvest-tunnel**
3. Find: **www.winvestwithdrawl.com**
4. Click: **Edit** (pencil icon)
5. Change:
   - From: `https://localhost:8081`
   - To: `http://localhost:8081`
6. Click: **Save**

### Step 2: Edit winvestwithdrawl.com (root)

1. Find: **winvestwithdrawl.com**
2. Click: **Edit**
3. Change:
   - From: `https://localhost:8081`
   - To: `http://localhost:8081`
4. Click: **Save**

### Step 3: Edit pay.winvestwithdrawl.com

1. Find: **pay.winvestwithdrawl.com**
2. Click: **Edit**
3. Change:
   - From: `https://localhost:8081`
   - To: `http://localhost:23000` ⚠️ Note the different port!
4. Click: **Save**

---

## 🎯 Why These Settings?

### HTTP vs HTTPS

```
User Browser
    │
    │ HTTPS (encrypted by Cloudflare)
    ▼
Cloudflare Tunnel (handles SSL/TLS)
    │
    │ HTTP (internal, no encryption needed)
    ▼
Your Server (localhost:8081 or 23000)
```

- **External:** Always HTTPS (Cloudflare handles this)
- **Internal:** Plain HTTP (tunnel to local service)
- **Result:** Secure connection + no double encryption overhead

### Port Differences

| Domain | Port | Service |
|--------|------|---------|
| www.winvestwithdrawl.com | 8081 | Winvest App |
| winvestwithdrawl.com | 8081 | Winvest App |
| pay.winvestwithdrawl.com | 23000 | BTCPay Server |

---

## ✅ Verification After Fix

### Test 1: Check Main Site

```bash
curl -I https://www.winvestwithdrawl.com
curl -I https://winvestwithdrawl.com
```

Expected: `200 OK` with HTML from Winvest

### Test 2: Check BTCPay (After Installation)

```bash
curl -I https://pay.winvestwithdrawl.com
```

Expected: 
- **Before BTCPay installed:** Connection error or timeout (normal)
- **After BTCPay installed:** `200 OK` with BTCPay HTML

### Test 3: Browser Test

1. Open: `https://www.winvestwithdrawl.com`
   - Should show: **Winvest app**
   
2. Open: `https://winvestwithdrawl.com`
   - Should show: **Winvest app**
   
3. Open: `https://pay.winvestwithdrawl.com`
   - **Before BTCPay:** Error page (expected)
   - **After BTCPay:** BTCPay login page

---

## 🚨 Common Mistakes

### Mistake 1: Using HTTPS for local services
❌ `https://localhost:8081`  
✅ `http://localhost:8081`

**Why wrong?** Your nginx doesn't have SSL configured internally. Cloudflare handles SSL.

### Mistake 2: Same port for all services
❌ All pointing to `:8081`  
✅ Winvest uses `:8081`, BTCPay uses `:23000`

**Why wrong?** BTCPay runs on different port to avoid conflicts.

### Mistake 3: Using container names instead of localhost
❌ `http://winvest-nginx:80`  
✅ `http://localhost:8081`

**Why wrong?** Cloudflare tunnel runs on host network, not inside Docker network.

---

## 🔍 Troubleshooting

### "Bad Gateway" error on main site

**Cause:** Tunnel can't reach service  
**Check:**
```bash
# Is nginx running?
docker ps | grep winvest-nginx

# Is port accessible?
curl http://localhost:8081
```

**Fix:**
```bash
cd ~/winvest
docker-compose restart nginx
```

### pay.winvestwithdrawl.com shows Winvest app

**Cause:** Still pointing to port 8081 instead of 23000  
**Fix:** Edit hostname and change to `http://localhost:23000`

### "Connection refused" on BTCPay subdomain

**Cause:** BTCPay not installed yet  
**Expected behavior:** This is normal before installation  
**Fix:** Install BTCPay Server (see `docs/BTCPAY_SETUP.md`)

### Tunnel status shows "Unhealthy"

**Check:**
```bash
# Is cloudflared running?
docker ps | grep cloudflared

# Check logs
docker logs winvest-cloudflared --tail 50
```

**Fix:**
```bash
docker restart winvest-cloudflared
```

---

## 📊 Visual Summary

```
┌─────────────────────────────────────────────────────────┐
│              CLOUDFLARE (Public Internet)               │
│                                                         │
│  User → https://www.winvestwithdrawl.com (443)        │
│  User → https://pay.winvestwithdrawl.com (443)        │
│         ▲                                               │
│         │ HTTPS (SSL by Cloudflare)                   │
└─────────┼───────────────────────────────────────────────┘
          │
          │ Cloudflare Tunnel (encrypted)
          │
┌─────────▼───────────────────────────────────────────────┐
│              YOUR SERVER (VPS/Local)                    │
│                                                         │
│  Tunnel → http://localhost:8081 → Winvest nginx       │
│  Tunnel → http://localhost:23000 → BTCPay nginx       │
│            ▲                         ▲                  │
│            │ HTTP (internal)         │ HTTP (internal) │
│            │                         │                  │
│       ┌────┴────┐              ┌────┴────┐            │
│       │ Winvest │              │ BTCPay  │            │
│       │  :8081  │              │ :23000  │            │
│       └─────────┘              └─────────┘            │
└─────────────────────────────────────────────────────────┘
```

---

## ✅ Final Checklist

Before moving to BTCPay installation:

- [ ] www.winvestwithdrawl.com → `http://localhost:8081`
- [ ] winvestwithdrawl.com → `http://localhost:8081`
- [ ] pay.winvestwithdrawl.com → `http://localhost:23000`
- [ ] All use HTTP (not HTTPS)
- [ ] Tunnel status shows "Healthy"
- [ ] Main site accessible at https://www.winvestwithdrawl.com
- [ ] Pay subdomain shows error (expected before BTCPay install)

---

**Once these are correct, proceed with BTCPay installation!**
