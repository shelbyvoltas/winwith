# Bitcart Payment Processor Setup Guide

## Overview
Bitcart is a self-hosted, non-custodial Bitcoin payment processor for Winvest withdrawals. This guide covers installation, configuration, and integration with your Winvest application.

## Table of Contents
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Configuration](#configuration)
- [Integration](#integration)
- [Testing](#testing)
- [Production Deployment](#production-deployment)
- [Maintenance](#maintenance)
- [Troubleshooting](#troubleshooting)

## Prerequisites

### Server Requirements
- **Operating System**: Ubuntu 20.04+ or Debian 11+
- **RAM**: Minimum 2GB (4GB recommended)
- **Storage**: Minimum 20GB free space
- **CPU**: 2+ cores recommended
- **Network**: Public IP address with ports 80/443 open

### Software Requirements
- Docker 20.10+
- Docker Compose 1.29+
- Domain name pointing to your server (e.g., `pay.winvestwithdrawl.com`)

### Installation Check
```bash
# Check Docker
docker --version
docker-compose --version

# If not installed:
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh
sudo usermod -aG docker $USER
```

## Installation

### Step 1: Clone Bitcart Repository
```bash
cd ~
git clone https://github.com/bitcart/bitcart-docker
cd bitcart-docker
```

### Step 2: Run Setup Script
```bash
./setup.sh
```

### Step 3: Configuration Prompts

#### 1. Domain Configuration
```
Enter your domain name (e.g., bitcart.yourdomain.com):
```
**Enter**: `pay.winvestwithdrawl.com`

#### 2. Cryptocurrency Selection
```
Select cryptocurrencies to enable (use space to select, enter to continue):
[ ] BTC  - Bitcoin
[ ] LTC  - Litecoin
[ ] ETH  - Ethereum
[ ] BCH  - Bitcoin Cash
```
**Select**: BTC only (spacebar on BTC, then Enter)

#### 3. Lightning Network
```
Enable Lightning Network support? (y/n):
```
**Enter**: `n` (unless you need Lightning)

#### 4. Tor Support
```
Enable Tor hidden service? (y/n):
```
**Enter**: `n` (unless you need Tor)

#### 5. Reverse Proxy
```
Enable nginx reverse proxy with Let's Encrypt SSL? (y/n):
```
**Enter**: `y`

#### 6. Email (for SSL certificates)
```
Enter email address for Let's Encrypt:
```
**Enter**: Your admin email (e.g., `admin@winvestwithdrawl.com`)

### Step 4: Start Services
```bash
docker-compose up -d
```

### Step 5: Verify Installation
```bash
# Check containers are running
docker-compose ps

# Should show:
# - bitcart-backend (running)
# - bitcart-admin (running)
# - bitcart-postgres (running)
# - bitcart-redis (running)
# - bitcart-nginx (running)
# - bitcoin-daemon (running)

# Check logs
docker-compose logs -f
```

## Configuration

### Step 1: Access Admin Panel
1. Open browser: `https://pay.winvestwithdrawl.com`
2. You should see the Bitcart login page

### Step 2: Create Admin Account
1. Click **Register** (or **Sign Up**)
2. Fill in details:
   - **Email**: `admin@winvestwithdrawl.com`
   - **Password**: Strong password (save in password manager)
3. Click **Register**
4. You'll be automatically logged in

### Step 3: Create Store
1. Navigate to **Stores** in sidebar
2. Click **New Store** (or **+** button)
3. Fill in details:
   - **Name**: `Winvest Withdrawals`
   - **Description**: `Bitcoin withdrawal processing for Winvest`
   - **Email**: `admin@winvestwithdrawl.com`
4. Click **Create**
5. **Note the Store ID** from URL: `https://pay.winvestwithdrawl.com/stores/1`
   - In this case, Store ID = `1`

### Step 4: Configure Wallet
This is the most important step - your Bitcoin wallet configuration.

#### Option A: Import Existing Wallet (Recommended)
If you have an existing Bitcoin wallet (Electrum, Ledger, Trezor):

1. Go to **Wallets** → **New Wallet**
2. Select **BTC**
3. Enter wallet name: `Winvest BTC Wallet`
4. Choose import method:
   - **xpub/ypub/zpub** (most secure - read-only, can't spend)
   - **Seed phrase** (can spend, needs to be secured)
5. Paste your xpub or seed
6. Click **Create**

**To get xpub from Electrum:**
```bash
# Open Electrum wallet
# Go to: Wallet → Information
# Copy "Master Public Key" (starts with xpub/ypub/zpub)
```

#### Option B: Create New Wallet
1. Go to **Wallets** → **New Wallet**
2. Select **BTC**
3. Enter wallet name: `Winvest BTC Wallet`
4. Click **Generate new seed**
5. **CRITICAL**: Write down the 12-word seed phrase
6. Store it securely (password manager, paper backup)
7. Confirm seed phrase
8. Click **Create**

### Step 5: Link Wallet to Store
1. Go to **Stores** → `Winvest Withdrawals`
2. Click **Settings** tab
3. Under **Wallets**, select `Winvest BTC Wallet`
4. Click **Save**

### Step 6: Generate API Key
1. Click your username (top right) → **Account Settings**
2. Go to **API Keys** tab
3. Click **Create New API Key**
4. Configure permissions:
   - **Store access**: Select `Winvest Withdrawals`
   - **Permissions**: Check all (invoices, stores, wallets)
5. Click **Create**
6. **Copy the API key** (shown once only!)
7. Save it securely

### Step 7: Configure Webhook (Optional but Recommended)
1. Go to **Stores** → `Winvest Withdrawals` → **Settings**
2. Click **Webhooks** tab
3. Click **Create Webhook**
4. Fill in:
   - **URL**: `https://winvestwithdrawl.com/api/payments/btcpay/webhook`
   - **Events**: Select all invoice events
5. Click **Create**
6. **Generate webhook secret**:
   ```bash
   openssl rand -hex 32
   ```
7. Enter secret in Bitcart webhook settings
8. Save the secret for your `.env` file

## Integration

### Step 1: Update Application `.env`
On your Winvest application server, update `.env`:

```bash
# Remove old BTCPay variables
# BTCPAY_URL=...
# BTCPAY_STORE_ID=...
# BTCPAY_API_KEY=...
# BTCPAY_WEBHOOK_SECRET=...

# Add new Bitcart variables
BITCART_URL=https://pay.winvestwithdrawl.com
BITCART_STORE_ID=1
BITCART_API_KEY=your_api_key_from_step6
BITCART_WEBHOOK_SECRET=your_webhook_secret_from_step7
```

### Step 2: Update Application Code
The code has already been updated in this migration. Key files:
- `server/services/bitcart.service.js`
- `server/routes/btcpay.routes.js` (still named btcpay for compatibility)
- `server/routes/admin.routes.js`

### Step 3: Test Connection
```bash
cd /path/to/winvest
node server/scripts/test-bitcart.js
```

Expected output:
```
Testing Bitcart Server connection...

✓ Config loaded
✓ Bitcart reachable, store: Winvest Withdrawals
✓ Test invoice created: abc123...
  Checkout: https://pay.winvestwithdrawl.com/i/abc123...
✓ BTC address: bc1q...
  Amount: 0.00042 BTC
  Rate: 83333.33 USD/BTC

✅ All checks passed. Bitcart is ready.
```

### Step 4: Restart Application
```bash
# If using PM2
pm2 restart winvest-backend

# If using systemd
sudo systemctl restart winvest

# Verify
pm2 logs winvest-backend --lines 50
```

## Testing

### Test 1: Create Invoice via API
```bash
curl -X POST https://winvestwithdrawl.com/api/payments/btcpay/create-invoice \
  -H "Content-Type: application/json" \
  -d '{
    "username": "testuser",
    "withdrawalRequestId": "test-123"
  }'
```

Expected response:
```json
{
  "success": true,
  "paymentId": "uuid-here",
  "checkoutLink": "https://pay.winvestwithdrawl.com/i/abc123",
  "invoiceId": "abc123",
  "expiresAt": "2025-01-23T12:00:00.000Z",
  "amount": 35,
  "currency": "USD"
}
```

### Test 2: Complete Payment Flow
1. Create invoice via frontend
2. Open checkout link
3. Send small test payment (0.0001 BTC)
4. Watch for webhook notification
5. Verify status updates in database

### Test 3: Webhook Delivery
Check application logs for webhook receipts:
```bash
pm2 logs winvest-backend | grep webhook
```

## Production Deployment

### Security Checklist
- [ ] SSL certificate active (Let's Encrypt)
- [ ] Strong admin password set
- [ ] API key stored securely in `.env`
- [ ] Webhook secret configured
- [ ] Firewall rules configured
- [ ] Wallet backup created and stored securely
- [ ] Seed phrase written down and stored offline
- [ ] Regular backups scheduled

### Firewall Configuration
```bash
# Allow HTTP/HTTPS
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp

# Enable firewall
sudo ufw enable
sudo ufw status
```

### Backup Configuration
```bash
# Create backup script
cat > ~/backup-bitcart.sh << 'EOF'
#!/bin/bash
BACKUP_DIR="/backups/bitcart"
DATE=$(date +%Y%m%d_%H%M%S)

# Create backup directory
mkdir -p $BACKUP_DIR

# Backup database
docker exec bitcart-postgres pg_dump -U postgres bitcart > $BACKUP_DIR/bitcart_db_$DATE.sql

# Backup configuration
cp -r ~/bitcart-docker/conf $BACKUP_DIR/conf_$DATE

# Keep only last 7 days
find $BACKUP_DIR -type f -mtime +7 -delete

echo "Backup completed: $DATE"
EOF

chmod +x ~/backup-bitcart.sh

# Schedule daily backups
(crontab -l 2>/dev/null; echo "0 2 * * * /root/backup-bitcart.sh") | crontab -
```

## Maintenance

### Update Bitcart
```bash
cd ~/bitcart-docker
git pull
docker-compose pull
docker-compose up -d
```

### View Logs
```bash
# All logs
docker-compose logs -f

# Specific service
docker-compose logs -f bitcart-backend
docker-compose logs -f bitcoin-daemon
```

### Restart Services
```bash
# Restart all
docker-compose restart

# Restart specific service
docker-compose restart bitcart-backend
```

### Monitor Performance
```bash
# Container stats
docker stats

# Disk usage
docker-compose exec bitcart-backend du -sh /data/*
```

## Troubleshooting

### Issue: Can't access web interface
**Check nginx logs:**
```bash
docker-compose logs nginx
```

**Verify DNS:**
```bash
nslookup pay.winvestwithdrawl.com
```

**Check SSL certificate:**
```bash
docker-compose logs nginx | grep certbot
```

### Issue: Invoice creation fails
**Check API key permissions:**
1. Admin panel → API Keys
2. Verify key has store access
3. Regenerate if needed

**Check application logs:**
```bash
pm2 logs winvest-backend | grep -i error
```

### Issue: Payment not detected
**Check Bitcoin daemon:**
```bash
docker-compose logs bitcoin-daemon
```

**Check wallet connection:**
1. Admin panel → Wallets
2. Click wallet → View connection status
3. Verify Electrum servers connected

**Check invoice status:**
1. Admin panel → Invoices
2. Find invoice by ID
3. Check payment address and amount

### Issue: Webhook not received
**Test webhook manually:**
```bash
curl -X POST https://winvestwithdrawl.com/api/payments/btcpay/webhook \
  -H "Content-Type: application/json" \
  -H "x-bitcart-signature: test" \
  -d '{"id":"test","status":"complete"}'
```

**Check webhook configuration:**
1. Admin panel → Stores → Settings → Webhooks
2. Verify URL is correct
3. Test webhook delivery

**Check firewall:**
```bash
sudo ufw status
# Ensure port 443 is open
```

### Issue: Container not starting
**Check container status:**
```bash
docker-compose ps
```

**View container logs:**
```bash
docker-compose logs [container-name]
```

**Restart containers:**
```bash
docker-compose down
docker-compose up -d
```

## Support Resources
- **Bitcart Documentation**: https://docs.bitcart.ai/
- **Bitcart GitHub**: https://github.com/bitcart/bitcart
- **Bitcart Telegram**: https://t.me/bitcartcc
- **Bitcart GitHub Issues**: https://github.com/bitcart/bitcart/issues

## Next Steps
1. ✅ Complete installation and configuration
2. ✅ Test invoice creation
3. ✅ Complete test payment
4. ✅ Verify webhook delivery
5. ✅ Set up backups
6. ✅ Monitor for 24 hours
7. ✅ Announce to users

---

**Last Updated**: January 2025  
**Version**: 1.0  
**Author**: Winvest Development Team
