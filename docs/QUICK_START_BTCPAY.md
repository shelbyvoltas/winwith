# BTCPay Server Quick Start Guide

## 🎯 Goal
Get BTCPay credentials and add them to Winvest `.env` file.

---

## 📋 Step-by-Step Checklist

### Part 1: Create Subdomain in Cloudflare (5 minutes)

1. **Go to:** https://one.dash.cloudflare.com/
2. **Navigate to:** Networks → Tunnels
3. **Click** your existing tunnel (the one for Winvest)
4. **Go to tab:** Public Hostname
5. **Click:** Add a public hostname
6. **Fill in:**
   - Subdomain: `pay`
   - Domain: `winvestwithdrawl.com`
   - Service Type: `HTTP`
   - URL: `localhost:23000`
7. **Click:** Save hostname

✅ **Result:** `pay.winvestwithdrawl.com` created

---

### Part 2: Install BTCPay on Your Server (5 minutes setup, 30min-4hr sync)

**SSH into your Linux server:**

```bash
ssh root@your-server-ip
```

**Run installation:**

```bash
cd ~
git clone https://github.com/btcpayserver/btcpayserver-docker
cd btcpayserver-docker

export BTCPAY_HOST="pay.winvestwithdrawl.com"
export BTCPAY_REVERSEPROXY_HTTP_PORT="23000"
export BTCPAY_REVERSEPROXY_HTTPS_PORT="23001"
export NBITCOIN_NETWORK="mainnet"
export BTCPAYGEN_CRYPTO1="btc"
export BTCPAYGEN_ADDITIONAL_FRAGMENTS="opt-save-storage-s"
export BTCPAYGEN_REVERSEPROXY="nginx"
export BTCPAYGEN_LETSENCRYPT_EMAIL="admin@winvestwithdrawl.com"

. ./btcpay-setup.sh -i --fastsync
```

**Monitor sync progress:**

```bash
# Wait for this command to show:
# "blocks" ≈ "headers" AND "initialblockdownload": false
./bitcoin-cli.sh getblockchaininfo
```

✅ **When ready:** Access https://pay.winvestwithdrawl.com

---

### Part 3: Get BTCPay Credentials (10 minutes)

#### 3.1 Create Admin Account

1. **Open:** https://pay.winvestwithdrawl.com
2. **Click:** Register
3. **Fill:**
   - Email: `admin@winvestwithdrawl.com`
   - Password: (strong password - save it!)
4. **Click:** Create Account

#### 3.2 Create Store

1. **Click:** Create your first store
2. **Store name:** `Winvest Store`
3. **Currency:** USD
4. **Click:** Create

#### 3.3 Setup Bitcoin Wallet

1. **Go to:** Wallets → Bitcoin
2. **Click:** Set up a wallet
3. **Choose:** Import from... → Connect an existing wallet → Hot wallet
4. **Follow prompts** to generate or import wallet
5. **Click:** Continue

#### 3.4 Get Store ID ⭐

1. **Look at browser URL:** 
   ```
   https://pay.winvestwithdrawl.com/stores/XXXXXXXXX/settings
   ```
2. **Copy the XXXXXXXXX** (that's your Store ID)

**Example:** `8kR7mN2pQ4xZ1vB3`

📝 **Write it down:**
```
BTCPAY_STORE_ID=________________
```

#### 3.5 Generate API Key ⭐

1. **Click:** Your email (top right) → Manage Account
2. **Click tab:** API Keys
3. **Click:** Generate Key
4. **Label:** `Winvest Backend`
5. **Enable permissions:**
   - ✅ View invoices
   - ✅ Create invoice
   - ✅ Modify invoices
   - ✅ Modify stores webhooks
   - ✅ View your stores
6. **Click:** Generate
7. **Copy the key** (shows only once!)

**Example:** `BTCPayApi-abc123def456ghi789...`

📝 **Write it down:**
```
BTCPAY_API_KEY=________________
```

#### 3.6 Create Webhook ⭐

1. **Go to:** Stores → Winvest Store
2. **Click:** Settings → Webhooks
3. **Click:** Create Webhook
4. **Fill:**
   - Payload URL: `https://winvestwithdrawl.com/api/webhooks/btcpay`
   - Secret: Click **Generate**
   - Enable events:
     - ✅ Invoice settled
     - ✅ Invoice expired
     - ✅ Invoice invalid
     - ✅ Invoice received payment
5. **Click:** Add webhook
6. **Copy the secret**

**Example:** `whsec_a1b2c3d4e5f6...`

📝 **Write it down:**
```
BTCPAY_WEBHOOK_SECRET=________________
```

---

### Part 4: Add to Winvest .env File

**On your server:**

```bash
cd ~/winvest
nano .env
```

**Add these lines at the end:**

```bash
# ─── BTCPay Server ───────────────────────────────────────
BTCPAY_URL=https://pay.winvestwithdrawl.com
BTCPAY_STORE_ID=YOUR_STORE_ID_HERE
BTCPAY_API_KEY=YOUR_API_KEY_HERE
BTCPAY_WEBHOOK_SECRET=YOUR_WEBHOOK_SECRET_HERE
BTCPAY_NETWORK=mainnet
```

**Replace with your actual values from Part 3.**

**Save:** `Ctrl+X`, then `Y`, then `Enter`

**Restart Winvest:**

```bash
docker-compose restart backend
```

---

### Part 5: Test Integration ✅

**Test API connection:**

```bash
docker exec winvest-backend node -e "
console.log('Testing BTCPay connection...');
console.log('URL:', process.env.BTCPAY_URL);
console.log('Store ID:', process.env.BTCPAY_STORE_ID);
console.log('API Key:', process.env.BTCPAY_API_KEY ? '✓ Set' : '✗ Missing');
console.log('Webhook Secret:', process.env.BTCPAY_WEBHOOK_SECRET ? '✓ Set' : '✗ Missing');
"
```

Expected output:
```
Testing BTCPay connection...
URL: https://pay.winvestwithdrawl.com
Store ID: 8kR7mN2pQ4xZ1vB3
API Key: ✓ Set
Webhook Secret: ✓ Set
```

---

## 📊 Visual Summary

```
┌─────────────────────────────────────────────────────────┐
│                 CLOUDFLARE TUNNEL                       │
│                                                         │
│  winvestwithdrawl.com ──> Winvest App (port 8081)     │
│  pay.winvestwithdrawl.com ──> BTCPay (port 23000)     │
└─────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────┐
│              YOUR LINUX SERVER (VPS)                    │
│                                                         │
│  ┌────────────────┐         ┌────────────────┐        │
│  │  Winvest App   │         │  BTCPay Server │        │
│  │  (Docker)      │◄────────│  (Docker)      │        │
│  │  Port 8081     │  API    │  Port 23000    │        │
│  └────────────────┘         └────────────────┘        │
│         │                           │                  │
│         ▼                           ▼                  │
│  ┌────────────────┐         ┌────────────────┐        │
│  │  PostgreSQL    │         │  Bitcoin Core  │        │
│  │  (Database)    │         │  (Blockchain)  │        │
│  └────────────────┘         └────────────────┘        │
└─────────────────────────────────────────────────────────┘
```

---

## 🔐 Credentials Reference Sheet

Fill this out as you go:

```
BTCPAY_URL=https://pay.winvestwithdrawl.com
BTCPAY_STORE_ID=_______________________
BTCPAY_API_KEY=________________________
BTCPAY_WEBHOOK_SECRET=_________________
BTCPAY_NETWORK=mainnet
```

---

## ⏱️ Time Estimate

| Task | Time |
|------|------|
| Create subdomain | 5 minutes |
| Install BTCPay | 5 minutes |
| **Wait for Bitcoin sync** | **30min - 4 hours** |
| Create account & store | 5 minutes |
| Get credentials | 5 minutes |
| Update .env | 2 minutes |
| Test integration | 2 minutes |
| **Total** | **~1-5 hours** (mostly waiting) |

---

## 🎁 What You Get

✅ Self-hosted Bitcoin payment processor  
✅ BTC withdrawals with 10GB disk usage (pruned)  
✅ Fast Sync - ready in hours, not days  
✅ No monthly fees (unlike Voltage/LunaNode)  
✅ Full control of funds  
✅ Both apps on same $7/month server  

---

## 📚 Need More Details?

- **Full guide:** `docs/BTCPAY_CREDENTIALS_SETUP.md`
- **Same-server setup:** `docs/BTCPAY_SAME_SERVER.md`
- **Initial setup:** `docs/BTCPAY_SETUP.md`

---

## 🆘 Common Issues

### Subdomain not working?
- Check tunnel is "Healthy" in Cloudflare dashboard
- Wait 2-3 minutes for DNS propagation
- Try: `curl https://pay.winvestwithdrawl.com`

### BTCPay not loading?
- Check Bitcoin sync status: `./bitcoin-cli.sh getblockchaininfo`
- Wait until `"initialblockdownload": false`
- Check containers: `docker ps | grep btcpay`

### "Cannot connect to store" error?
- Double-check Store ID copied correctly
- Make sure no spaces in `.env` values
- Restart backend: `docker-compose restart backend`

### Webhook not receiving?
- Check URL is accessible: `curl https://winvestwithdrawl.com/api/webhooks/btcpay`
- Verify webhook secret matches
- Check backend logs: `docker logs winvest-backend -f`

---

**Ready to start? Begin with Part 1!** 🚀
