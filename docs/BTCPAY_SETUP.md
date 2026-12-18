# BTCPay Server Setup Guide - Pruned Node with Fast Sync

## Prerequisites
- Fresh Linux VPS (Ubuntu 20.04 or 22.04 recommended)
- Minimum 2GB RAM, 2 CPU cores
- 25GB disk space (for pruned node)
- Root or sudo access
- Domain pointed to server IP: `pay.winvestwithdrawl.com`

## Step 1: Connect to Your Server

```bash
ssh root@your-server-ip
```

## Step 2: Install BTCPay Server with Fast Sync and Pruning

Run these commands on your Linux server:

```bash
# Update system
sudo apt-get update && sudo apt-get upgrade -y

# Install required packages
sudo apt-get install -y git curl

# Clone BTCPay Server repository
cd ~
git clone https://github.com/btcpayserver/btcpayserver-docker
cd btcpayserver-docker

# Set environment variables for PRUNED node with Fast Sync
export BTCPAY_HOST="pay.winvestwithdrawl.com"
export NBITCOIN_NETWORK="mainnet"
export BTCPAYGEN_CRYPTO1="btc"
export BTCPAYGEN_REVERSEPROXY="nginx"
export BTCPAYGEN_LETSENCRYPT_EMAIL="admin@winvestwithdrawl.com"

# IMPORTANT: Enable pruning to save disk space (5-10GB instead of 650GB)
export BTCPAYGEN_ADDITIONAL_FRAGMENTS="opt-save-storage-s"

# Install with Fast Sync (syncs in 30min-4hours instead of days)
. ./btcpay-setup.sh -i --fastsync
```

## Step 3: Monitor Installation Progress

```bash
# Check Docker containers
docker ps

# Monitor Bitcoin sync progress (Ctrl+C to exit)
docker logs generated_bitcoind_1 -f --tail 100

# Check blockchain sync status
cd ~/btcpayserver-docker
./bitcoin-cli.sh getblockchaininfo
```

### Key Fields to Check:
- `"blocks"` - Current synced block height
- `"headers"` - Total known headers
- `"initialblockdownload"` - Should be `false` when ready
- `"verificationprogress"` - Close to `1.0` when synced

**Node is ready when:** `blocks ≈ headers` AND `initialblockdownload: false`

## Step 4: Access BTCPay Server

Once sync completes, access your BTCPay Server:

```
https://pay.winvestwithdrawl.com
```

### First-Time Setup:
1. Create admin account
2. Create a new store
3. Set up Bitcoin wallet
4. Generate API keys

## Step 5: Get API Credentials for Winvest Integration

### A. Create API Key

1. Login to BTCPay Server
2. Go to **Account** → **Manage Account** → **API Keys**
3. Click **Generate Key**
4. Set permissions:
   - ✅ View invoices
   - ✅ Create invoice
   - ✅ Modify invoices
   - ✅ Modify stores webhooks
   - ✅ View your stores
5. Copy the generated API key

### B. Get Store ID

1. Go to **Stores** → Click your store name
2. Look at URL: `https://pay.winvestwithdrawl.com/stores/{STORE_ID}`
3. Copy the `STORE_ID`

### C. Set Up Webhook (for payment notifications)

1. In your store, go to **Settings** → **Webhooks**
2. Click **Create Webhook**
3. Set webhook URL: `https://winvestwithdrawl.com/api/webhooks/btcpay`
4. Enable events:
   - ✅ Invoice settled
   - ✅ Invoice expired
   - ✅ Invoice invalid
5. Copy the **Webhook Secret**

## Step 6: Update Winvest .env File

Add these to your `.env` file:

```bash
# BTCPay Server Configuration
BTCPAY_URL=https://pay.winvestwithdrawl.com
BTCPAY_STORE_ID=your-store-id-here
BTCPAY_API_KEY=your-api-key-here
BTCPAY_WEBHOOK_SECRET=your-webhook-secret-here
```

## Useful Commands

### Check Bitcoin Node Status
```bash
cd ~/btcpayserver-docker
./bitcoin-cli.sh getblockchaininfo
./bitcoin-cli.sh getnetworkinfo
```

### View Logs
```bash
# BTCPay Server logs
docker logs generated_btcpayserver_1 -f --tail 100

# Bitcoin node logs
docker logs generated_bitcoind_1 -f --tail 100

# All containers
docker-compose logs -f --tail 100
```

### Restart Services
```bash
cd ~/btcpayserver-docker
docker-compose restart
```

### Update BTCPay Server
```bash
cd ~/btcpayserver-docker
btcpay-update.sh
```

## Pruned Node Details

With `opt-save-storage-s` enabled:
- **Disk usage:** ~5-10GB (instead of 650GB)
- **Keeps:** Last ~550 blocks
- **Functionality:** Full validation, can process payments
- **Limitation:** Cannot serve full historical blockchain to other nodes

## Fast Sync Details

Fast Sync downloads a verified UTXO snapshot:
- **Initial sync:** 30 minutes - 4 hours (instead of 1-3 days)
- **Security:** Cryptographically verified snapshot from BTCPay
- **Background validation:** Historical blocks validated after node is usable

## Firewall Configuration

If using UFW firewall:

```bash
# Allow SSH
sudo ufw allow 22/tcp

# Allow HTTP/HTTPS for BTCPay
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp

# Enable firewall
sudo ufw enable
```

## DNS Configuration

Point your domain to the server:

```
Type: A
Host: pay
Value: YOUR_SERVER_IP
TTL: 300
```

## Troubleshooting

### Slow sync?
```bash
# Check peer connections
./bitcoin-cli.sh getpeerinfo | grep "addr"

# Should have 8-10 peers
```

### Certificate issues?
```bash
cd ~/btcpayserver-docker
./btcpay-restart.sh
```

### Reset and reinstall?
```bash
cd ~/btcpayserver-docker
./btcpay-down.sh
docker system prune -a
# Then run setup again
```

## Security Best Practices

1. **Enable SSH key authentication**, disable password login
2. **Change default SSH port** from 22
3. **Set up automatic security updates**
4. **Regular backups** of BTCPay data
5. **Monitor disk space** - pruned node still grows slowly

## Cost Estimation (VPS Hosting)

Recommended providers for 25GB disk + 2GB RAM:
- **Hetzner:** ~$5/month (CX21)
- **DigitalOcean:** ~$12/month (Basic Droplet)
- **Vultr:** ~$10/month (High Frequency)
- **Contabo:** ~$6/month (VPS S)

---

## Quick Start Summary

```bash
# On fresh Ubuntu server:
git clone https://github.com/btcpayserver/btcpayserver-docker
cd btcpayserver-docker

export BTCPAY_HOST="pay.winvestwithdrawl.com"
export NBITCOIN_NETWORK="mainnet"
export BTCPAYGEN_CRYPTO1="btc"
export BTCPAYGEN_REVERSEPROXY="nginx"
export BTCPAYGEN_LETSENCRYPT_EMAIL="admin@winvestwithdrawl.com"
export BTCPAYGEN_ADDITIONAL_FRAGMENTS="opt-save-storage-s"

. ./btcpay-setup.sh -i --fastsync

# Wait 30min-4hours, then access:
# https://pay.winvestwithdrawl.com
```

---

**Next Steps:**
1. Provision a Linux VPS
2. Run the installation commands above
3. Wait for sync to complete
4. Configure BTCPay and get API credentials
5. Update Winvest `.env` with credentials
6. Test withdrawal flow
