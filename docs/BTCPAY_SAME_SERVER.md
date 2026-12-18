# BTCPay Server + Winvest on Same Server Setup

## Overview
Run both Winvest and BTCPay Server on the same Linux VPS using Cloudflare Tunnel for both.

## Server Requirements
- **RAM:** 4GB minimum
- **CPU:** 2-4 cores
- **Disk:** 30GB minimum
- **OS:** Ubuntu 20.04 or 22.04

---

## Step 1: Deploy Winvest (If Not Already Done)

```bash
# Clone your repo
git clone https://github.com/yourusername/winvest.git
cd winvest

# Set up environment
cp .env.example .env
nano .env  # Configure your environment

# Start services
docker-compose up -d

# Verify running
docker ps
```

---

## Step 2: Install BTCPay Server on Custom Ports

```bash
# Navigate to home directory
cd ~

# Clone BTCPay
git clone https://github.com/btcpayserver/btcpayserver-docker
cd btcpayserver-docker

# Configure BTCPay for custom ports (avoid conflict with Winvest)
export BTCPAY_HOST="pay.winvestwithdrawl.com"
export BTCPAY_REVERSEPROXY_HTTP_PORT="23000"
export BTCPAY_REVERSEPROXY_HTTPS_PORT="23001"
export NBITCOIN_NETWORK="mainnet"
export BTCPAYGEN_CRYPTO1="btc"
export BTCPAYGEN_ADDITIONAL_FRAGMENTS="opt-save-storage-s"
export BTCPAYGEN_REVERSEPROXY="nginx"
export BTCPAYGEN_LETSENCRYPT_EMAIL="admin@winvestwithdrawl.com"

# Install with Fast Sync and Pruning
. ./btcpay-setup.sh -i --fastsync
```

---

## Step 3: Set Up Cloudflare Tunnels

You need **TWO tunnels** (or one tunnel with two hostnames):

### A. Tunnel for Winvest

1. Go to Cloudflare Zero Trust → Networks → Tunnels
2. Create tunnel: `winvest-tunnel`
3. Install connector token (already done in your docker-compose.yml)
4. Add public hostname:
   - **Subdomain:** `www` or `@`
   - **Domain:** `winvestwithdrawl.com`
   - **Service:** `http://nginx:80` (internal Docker network)

### B. Tunnel for BTCPay

1. Create tunnel: `btcpay-tunnel`
2. Get connector token
3. Add public hostname:
   - **Subdomain:** `pay`
   - **Domain:** `winvestwithdrawl.com`
   - **Service:** `http://localhost:23000`

4. Run cloudflared on host (not in Docker):

```bash
# Install cloudflared
curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb -o cloudflared.deb
sudo dpkg -i cloudflared.deb

# Run tunnel
cloudflared tunnel run --token YOUR_BTCPAY_TUNNEL_TOKEN
```

Or add to docker-compose:

```yaml
# Add to ~/btcpayserver-docker/docker-compose.generated.yml
cloudflared-btcpay:
  image: cloudflare/cloudflared:latest
  container_name: btcpay-cloudflared
  restart: always
  command: tunnel --no-autoupdate run --token YOUR_BTCPAY_TUNNEL_TOKEN
  network_mode: host
```

---

## Step 4: Verify Both Services Running

```bash
# Check all containers
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"

# Should see:
# winvest-nginx       Up      8081, 8444
# winvest-backend     Up      3002
# winvest-postgres    Up      5434
# winvest-redis       Up      6381
# generated_btcpayserver_1  Up
# generated_bitcoind_1      Up
# generated_nginx_1         Up  23000, 23001
```

---

## Step 5: Monitor BTCPay Sync

```bash
cd ~/btcpayserver-docker

# Check Bitcoin sync status
./bitcoin-cli.sh getblockchaininfo

# Monitor logs
docker logs generated_bitcoind_1 -f --tail 100
```

**Wait 30 minutes - 4 hours for Fast Sync to complete.**

---

## Step 6: Access BTCPay and Configure

1. Open `https://pay.winvestwithdrawl.com`
2. Create admin account
3. Create new store
4. Set up Bitcoin wallet
5. Go to **Account → API Keys → Generate Key**
   - Enable: Create invoice, View invoices, Modify stores webhooks
6. Copy **API Key**
7. Go to **Stores → Your Store** → Copy **Store ID** from URL
8. Go to **Settings → Webhooks → Create Webhook**
   - URL: `https://winvestwithdrawl.com/api/webhooks/btcpay`
   - Events: Invoice settled, expired, invalid
   - Copy **Webhook Secret**

---

## Step 7: Update Winvest .env

```bash
cd ~/winvest
nano .env
```

Add:

```bash
# BTCPay Server Configuration
BTCPAY_URL=https://pay.winvestwithdrawl.com
BTCPAY_STORE_ID=your-store-id-here
BTCPAY_API_KEY=your-api-key-here
BTCPAY_WEBHOOK_SECRET=your-webhook-secret-here
```

Restart Winvest:

```bash
docker-compose restart backend
```

---

## Port Allocation Summary

| Service | Ports | Access |
|---------|-------|--------|
| **Winvest nginx** | 8081, 8444 | Internal only |
| **Winvest backend** | 3002 | Internal only |
| **Winvest PostgreSQL** | 5434 | Localhost only |
| **Winvest Redis** | 6381 | Localhost only |
| **BTCPay nginx** | 23000, 23001 | Internal only |
| **BTCPay Server** | 23003 | Internal only |
| **Bitcoin Core** | 8333, 23002 | Internal only |
| **Cloudflare Tunnels** | - | Public via CF |

**Everything is internal except Cloudflare Tunnel connections.**

---

## Network Isolation

Both apps run in **separate Docker networks**:
- **Winvest:** `winvest-network`
- **BTCPay:** `generated_default` (BTCPay's default)

They **cannot** directly communicate (by design, for security).

---

## Firewall Configuration

```bash
# Only allow SSH (Cloudflare tunnels don't need open ports)
sudo ufw allow 22/tcp
sudo ufw enable

# Check status
sudo ufw status
```

---

## Resource Monitoring

```bash
# Check RAM usage
free -h

# Check disk usage
df -h

# Check Docker resource usage
docker stats

# Check Bitcoin sync progress
cd ~/btcpayserver-docker
./bitcoin-cli.sh getblockchaininfo | grep -E "blocks|headers|size_on_disk"
```

---

## Maintenance Commands

### Restart Winvest
```bash
cd ~/winvest
docker-compose restart
```

### Restart BTCPay
```bash
cd ~/btcpayserver-docker
./btcpay-restart.sh
```

### Update BTCPay
```bash
cd ~/btcpayserver-docker
./btcpay-update.sh
```

### View Logs
```bash
# Winvest logs
cd ~/winvest
docker-compose logs -f backend

# BTCPay logs
cd ~/btcpayserver-docker
docker logs generated_btcpayserver_1 -f
```

---

## Backup Strategy

### Winvest
```bash
# Backup database
docker exec winvest-postgres pg_dump -U postgres winvest_db > backup_winvest_$(date +%Y%m%d).sql

# Backup .env
cp ~/winvest/.env ~/backups/winvest_env_$(date +%Y%m%d).bak
```

### BTCPay
```bash
cd ~/btcpayserver-docker
./btcpay-backup.sh
```

---

## Troubleshooting

### Both services on same server - no conflicts?
✅ Yes! Different ports, different networks, different containers.

### Can they communicate?
Not directly (separate networks). They communicate via **public APIs** through Cloudflare.

### What if BTCPay uses too much RAM?
Adjust `dbcache` for Bitcoin:
```bash
cd ~/btcpayserver-docker
nano docker-compose-generator/docker-fragments/bitcoin.yml
# Add: -dbcache=512  (default 2000)
./btcpay-restart.sh
```

### Disk space running out?
BTCPay pruned node grows ~5-10GB, but Winvest logs/database can grow too:
```bash
# Clean Docker unused images/containers
docker system prune -a

# Clean old logs
find ~/winvest/logs -name "*.log" -mtime +30 -delete
```

---

## Security Checklist

- [ ] UFW firewall enabled (only SSH open)
- [ ] Strong passwords in `.env` files
- [ ] SSH key authentication (disable password login)
- [ ] Regular security updates: `sudo apt update && sudo apt upgrade`
- [ ] BTCPay admin account with 2FA enabled
- [ ] Cloudflare Access policies (optional, but recommended)
- [ ] Database backups automated
- [ ] Monitoring/alerting set up (Uptime Robot, etc.)

---

## Cost Estimate

**Recommended VPS: Hetzner CX31**
- 4GB RAM, 2 vCPU, 80GB SSD
- **$7.50/month**
- Both services run comfortably

Alternative: Contabo VPS M - 4GB RAM - **$8/month**

---

## Quick Reference

```bash
# Check everything is running
docker ps | grep -E "winvest|generated"

# Access BTCPay admin
https://pay.winvestwithdrawl.com

# Access Winvest
https://winvestwithdrawl.com

# Bitcoin sync status
cd ~/btcpayserver-docker && ./bitcoin-cli.sh getblockchaininfo

# View all logs
docker-compose -f ~/winvest/docker-compose.yml logs -f &
docker-compose -f ~/btcpayserver-docker/docker-compose.generated.yml logs -f
```

---

**You're all set! Both services run independently on the same server with no conflicts.**
