# BTCPay Server Credentials & Cloudflare Tunnel Setup

## Part 1: Create Cloudflare Tunnel Subdomain for BTCPay

### Step 1: Access Cloudflare Zero Trust Dashboard

1. Go to **https://one.dash.cloudflare.com/**
2. Login to your Cloudflare account
3. Navigate to **Networks → Tunnels**

### Step 2: Option A - Add Hostname to Existing Tunnel (Recommended)

If you already have a tunnel for Winvest:

1. Click on your existing tunnel name
2. Go to **Public Hostname** tab
3. Click **Add a public hostname**
4. Configure:
   - **Subdomain:** `pay`
   - **Domain:** `winvestwithdrawl.com` (select from dropdown)
   - **Service Type:** `HTTP`
   - **URL:** `localhost:23000`
5. Click **Save hostname**

**Result:** `pay.winvestwithdrawl.com` will route to BTCPay on port 23000

### Step 2: Option B - Create New Tunnel for BTCPay

If you want a separate tunnel:

1. Click **Create a tunnel**
2. Select **Cloudflared** connector type
3. Name it: `btcpay-tunnel`
4. Click **Save tunnel**
5. **Copy the tunnel token** (you'll need this)
6. Click **Next**
7. Add public hostname:
   - **Subdomain:** `pay`
   - **Domain:** `winvestwithdrawl.com`
   - **Service Type:** `HTTP`
   - **URL:** `localhost:23000`
8. Click **Save tunnel**

### Step 3: Install Tunnel on Your Server

**If using existing tunnel (Option A):** Nothing to do, your existing cloudflared container handles it.

**If using new tunnel (Option B):** Add to your server:

```bash
# On your Linux server:
docker run -d \
  --name btcpay-cloudflared \
  --restart always \
  --network host \
  cloudflare/cloudflared:latest \
  tunnel --no-autoupdate run --token YOUR_TUNNEL_TOKEN_HERE
```

### Step 4: Verify Subdomain Works

After BTCPay is installed and running:

```bash
# Check tunnel status in Cloudflare dashboard
# Should show "Healthy" or "Connected"

# Test locally
curl http://localhost:23000

# Test publicly (after BTCPay installation)
curl https://pay.winvestwithdrawl.com
```

---

## Part 2: Get BTCPay Server Credentials

After BTCPay installation completes and Bitcoin syncs, follow these steps:

### Step 1: Access BTCPay Dashboard

1. Open browser: `https://pay.winvestwithdrawl.com`
2. **First time:** Create admin account
   - Email: `admin@winvestwithdrawl.com`
   - Password: Use strong password (save it!)

### Step 2: Create a Store

1. After login, click **Create your first store**
2. Store name: `Winvest Store`
3. Currency: `USD`
4. Click **Create**

### Step 3: Set Up Bitcoin Wallet

1. In your store, go to **Wallets → Bitcoin**
2. Click **Set up a wallet**
3. Choose **Import from...** → **Connect an existing wallet**
4. Select: **Hot wallet (Use private keys)**
5. Generate new wallet or import existing one
6. Click **Continue**

### Step 4: Get Store ID

1. Go to **Stores** (top menu)
2. Click on **Winvest Store**
3. Look at the URL in browser: 
   ```
   https://pay.winvestwithdrawl.com/stores/XXXXXXXXX/settings/general
   ```
4. **Copy the XXXXXXXXX part** - this is your `STORE_ID`

**Example:** If URL is `...stores/8kR7mN2pQ4xZ1vB3/...` then Store ID = `8kR7mN2pQ4xZ1vB3`

### Step 5: Generate API Key

1. Click your **email address** (top right) → **Manage Account**
2. Go to **API Keys** tab
3. Click **Generate Key**
4. Set label: `Winvest Backend`
5. Enable these permissions:
   - ✅ **View invoices**
   - ✅ **Create invoice**
   - ✅ **Modify invoices**
   - ✅ **Modify stores webhooks**
   - ✅ **View your stores**
   - ✅ **Modify your stores** (optional)
6. Click **Generate**
7. **Copy the API Key** - it shows only once!

**Example API Key:** `BTCPayApi-abc123def456ghi789jkl012mno345pqr678stu901vwx234yz`

### Step 6: Create Webhook

1. Go to **Stores → Winvest Store**
2. Go to **Settings → Webhooks**
3. Click **Create Webhook**
4. Configure:
   - **Payload URL:** `https://winvestwithdrawl.com/api/webhooks/btcpay`
   - **Secret:** Click **Generate** (or create your own)
   - **Enabled Events:**
     - ✅ Invoice created
     - ✅ Invoice received payment
     - ✅ Invoice processing
     - ✅ Invoice settled
     - ✅ Invoice expired
     - ✅ Invoice invalid
5. Click **Add webhook**
6. **Copy the Webhook Secret**

**Example Secret:** `whsec_a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6`

---

## Part 3: Add Credentials to Winvest .env

### Step 1: Open .env File

```bash
# On your server:
cd ~/winvest
nano .env
```

Or if editing locally on Windows:
```bash
# In your project folder:
code .env
```

### Step 2: Add BTCPay Configuration Section

Add these lines to your `.env` file:

```bash
# ─── BTCPay Server ───────────────────────────────────────
BTCPAY_URL=https://pay.winvestwithdrawl.com
BTCPAY_STORE_ID=YOUR_STORE_ID_HERE              # From Step 4 above
BTCPAY_API_KEY=YOUR_API_KEY_HERE                # From Step 5 above
BTCPAY_WEBHOOK_SECRET=YOUR_WEBHOOK_SECRET_HERE  # From Step 6 above
BTCPAY_NETWORK=mainnet                          # or 'testnet' for testing
```

### Step 3: Example with Real Values

```bash
# ─── BTCPay Server ───────────────────────────────────────
BTCPAY_URL=https://pay.winvestwithdrawl.com
BTCPAY_STORE_ID=8kR7mN2pQ4xZ1vB3
BTCPAY_API_KEY=BTCPayApi-abc123def456ghi789jkl012mno345pqr678stu901vwx234yz
BTCPAY_WEBHOOK_SECRET=whsec_a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6
BTCPAY_NETWORK=mainnet
```

### Step 4: Save and Restart Backend

```bash
# Save the file (Ctrl+X, then Y, then Enter in nano)

# Restart Winvest backend to load new env vars
docker-compose restart backend

# Verify backend is running
docker logs winvest-backend --tail 50
```

---

## Part 4: Update .env.example for Future Reference

Add this section to your `.env.example`:

```bash
# ─── BTCPay Server ───────────────────────────────────────
# Self-hosted Bitcoin payment processor
# Get these from: https://pay.winvestwithdrawl.com
BTCPAY_URL=https://pay.winvestwithdrawl.com
BTCPAY_STORE_ID=                                 # [CHANGE] Stores → Copy from URL
BTCPAY_API_KEY=                                  # [CHANGE] Account → API Keys → Generate
BTCPAY_WEBHOOK_SECRET=                           # [CHANGE] Store → Webhooks → Create
BTCPAY_NETWORK=mainnet                           # mainnet or testnet
```

---

## Part 5: Verify Integration

### Test 1: Check Backend Can Connect to BTCPay

```bash
# On your server:
docker exec winvest-backend node -e "
const fetch = require('node-fetch');
fetch(process.env.BTCPAY_URL + '/api/v1/stores/' + process.env.BTCPAY_STORE_ID, {
  headers: {
    'Authorization': 'token ' + process.env.BTCPAY_API_KEY
  }
})
.then(r => r.json())
.then(data => console.log('✅ Connected to BTCPay:', data.name))
.catch(err => console.error('❌ Error:', err.message));
"
```

Expected output: `✅ Connected to BTCPay: Winvest Store`

### Test 2: Create Test Invoice via API

```bash
# Using curl from your server:
curl -X POST https://pay.winvestwithdrawl.com/api/v1/stores/YOUR_STORE_ID/invoices \
  -H "Authorization: token YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "amount": "1.00",
    "currency": "USD",
    "metadata": {
      "orderId": "test-123",
      "itemDesc": "Test withdrawal"
    }
  }'
```

Expected: Returns JSON with invoice `id` and `checkoutLink`

### Test 3: Webhook Delivery Test

1. In BTCPay: **Store → Webhooks → Click your webhook**
2. Scroll to **Recent Deliveries**
3. Click **Redeliver** on any event
4. Check Winvest backend logs:
   ```bash
   docker logs winvest-backend -f --tail 100
   ```
5. Should see: `Received BTCPay webhook: invoice.settled`

---

## Credentials Summary Checklist

Before proceeding, make sure you have all four values:

- [ ] **BTCPAY_URL** - Your subdomain URL
- [ ] **BTCPAY_STORE_ID** - From store URL path
- [ ] **BTCPAY_API_KEY** - Generated in Account → API Keys
- [ ] **BTCPAY_WEBHOOK_SECRET** - From Store → Webhooks
- [ ] All values added to `.env` file
- [ ] Backend restarted
- [ ] Integration test passed

---

## Cloudflare Tunnel Configuration Summary

### For Winvest (Main App)

**Tunnel:** Your existing tunnel  
**Public Hostname:**
- Subdomain: `@` or `www`
- Domain: `winvestwithdrawl.com`
- Service: `http://nginx:80` (or `http://localhost:8081`)

### For BTCPay Server

**Tunnel:** Same tunnel or new tunnel  
**Public Hostname:**
- Subdomain: `pay`
- Domain: `winvestwithdrawl.com`
- Service: `http://localhost:23000`

### Tunnel Status Check

Go to **Cloudflare Dashboard → Zero Trust → Networks → Tunnels**

Should show:
- ✅ **Status:** Healthy
- ✅ **Connections:** 4/4 (or 2/2)
- ✅ **Last seen:** Just now

---

## Troubleshooting

### "Cannot connect to BTCPay" error

```bash
# Check BTCPay is running
docker ps | grep btcpay

# Check BTCPay logs
cd ~/btcpayserver-docker
docker logs generated_btcpayserver_1 --tail 100

# Check if port 23000 is responding
curl http://localhost:23000
```

### "Invalid API Key" error

- Make sure API key was copied completely (they're long!)
- Check no extra spaces in `.env` file
- Regenerate API key if needed

### "Webhook not receiving" error

```bash
# Check webhook URL is accessible from internet
curl -X POST https://winvestwithdrawl.com/api/webhooks/btcpay \
  -H "Content-Type: application/json" \
  -d '{"test": true}'

# Check backend logs for webhook handler
docker logs winvest-backend -f | grep webhook
```

### Cloudflare Tunnel "Unhealthy"

```bash
# Check tunnel is running
docker ps | grep cloudflared

# Restart tunnel
docker restart winvest-cloudflared

# Check tunnel logs
docker logs winvest-cloudflared --tail 50
```

---

## Security Best Practices

1. **Never commit** `.env` file to git
2. **Store API keys securely** - use environment variables
3. **Rotate API keys** every 90 days
4. **Use webhook secrets** to verify authentic requests
5. **Enable 2FA** on BTCPay admin account
6. **Limit API key permissions** to only what's needed
7. **Monitor webhook logs** for suspicious activity
8. **Use HTTPS only** - never HTTP for API calls

---

## Quick Reference

```bash
# BTCPay Dashboard
https://pay.winvestwithdrawl.com

# API Endpoint
https://pay.winvestwithdrawl.com/api/v1

# Webhook Endpoint (Winvest)
https://winvestwithdrawl.com/api/webhooks/btcpay

# Check Bitcoin sync status
cd ~/btcpayserver-docker && ./bitcoin-cli.sh getblockchaininfo

# Restart Winvest
cd ~/winvest && docker-compose restart backend

# View all credentials (on server)
cd ~/winvest && cat .env | grep BTCPAY
```

---

**You're all set! BTCPay credentials configured and subdomain created.**
