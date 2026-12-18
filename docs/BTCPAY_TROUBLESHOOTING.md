# BTCPay Server Installation Troubleshooting

## ❌ Error: Failed to start BTCPay Server through systemd

This error usually means Docker or the configuration has an issue.

---

## 🔍 Step 1: Check What Failed

Run these commands on your server to diagnose:

```bash
# Check systemd service status
systemctl status btcpayserver.service

# View detailed error logs
journalctl -xeu btcpayserver.service --no-pager -n 100

# Check if Docker is running
docker ps

# Check Docker service status
systemctl status docker
```

---

## 🛠️ Common Issues & Fixes

### Issue 1: Docker Not Running

**Symptoms:**
```
Cannot connect to the Docker daemon
```

**Fix:**
```bash
# Start Docker
sudo systemctl start docker

# Enable Docker to start on boot
sudo systemctl enable docker

# Verify Docker is running
docker ps
```

### Issue 2: Port Conflict

**Symptoms:**
```
Bind for 0.0.0.0:23000 failed: port is already allocated
```

**Fix:**
```bash
# Check what's using port 23000
sudo netstat -tulpn | grep 23000
# or
sudo lsof -i :23000

# If something else is using it, kill that process or choose different port
# Then reinstall with different port
export BTCPAY_REVERSEPROXY_HTTP_PORT="23100"
export BTCPAY_REVERSEPROXY_HTTPS_PORT="23101"
```

### Issue 3: DNS Resolution Issue

**Symptoms:**
```
Could not resolve host: pay.winvestwithdrawl.com
```

**Fix:**
```bash
# Test DNS resolution
ping pay.winvestwithdrawl.com

# If it doesn't resolve, check your DNS settings
# Option 1: Wait for DNS propagation (can take up to 48 hours)
# Option 2: Install without HTTPS (will configure later)
export BTCPAY_HOST=""
export BTCPAYGEN_REVERSEPROXY="none"
```

### Issue 4: Insufficient Resources

**Symptoms:**
```
Out of memory
Cannot allocate memory
```

**Fix:**
```bash
# Check available resources
free -h
df -h

# If low on RAM, add swap
sudo fallocate -l 4G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
```

---

## 🔄 Step 2: Try Manual Start

Instead of using systemd, let's start BTCPay manually to see the actual error:

```bash
cd ~/btcpayserver-docker

# Try to start manually
./btcpay-up.sh

# Watch for errors
docker-compose logs -f
```

This will show real-time errors that systemd might be hiding.

---

## 🧹 Step 3: Clean Reinstall (If needed)

If the above doesn't work, do a clean reinstall:

```bash
cd ~/btcpayserver-docker

# Stop everything
./btcpay-down.sh

# Remove generated files
rm -rf Generated/*
rm docker-compose.generated.yml

# Check no containers are running
docker ps -a | grep generated

# Remove any leftover containers
docker rm -f $(docker ps -a -q --filter name=generated)

# Reinstall with correct configuration
export BTCPAY_HOST="pay.winvestwithdrawl.com"
export BTCPAY_REVERSEPROXY_HTTP_PORT="23000"
export BTCPAY_REVERSEPROXY_HTTPS_PORT="23001"
export NBITCOIN_NETWORK="mainnet"
export BTCPAYGEN_CRYPTO1="btc"
export BTCPAYGEN_ADDITIONAL_FRAGMENTS="opt-save-storage-s"
export BTCPAYGEN_REVERSEPROXY="nginx"
export LETSENCRYPT_EMAIL="admin@winvestwithdrawl.com"

. ./btcpay-setup.sh -i
```

---

## 📝 Step 4: Alternative - Skip Systemd

You can run BTCPay without systemd:

```bash
cd ~/btcpayserver-docker

# Disable systemd
sudo systemctl disable btcpayserver.service
sudo systemctl stop btcpayserver.service

# Start manually
./btcpay-up.sh

# Verify it's running
docker ps
```

Then set up auto-start with crontab instead:

```bash
# Edit crontab
crontab -e

# Add this line:
@reboot sleep 30 && cd /root/btcpayserver-docker && ./btcpay-up.sh
```

---

## 🎯 Most Likely Cause: DNS Not Propagated Yet

Since you just set up the subdomain, DNS might not have propagated yet.

### Quick Test:

```bash
# From your server, test if domain resolves
dig pay.winvestwithdrawl.com
nslookup pay.winvestwithdrawl.com
```

### If DNS doesn't resolve:

**Option A: Wait and retry** (recommended)
- Wait 10-30 minutes for DNS to propagate
- Then retry installation

**Option B: Install without domain first**

```bash
cd ~/btcpayserver-docker

# Clean previous attempt
./btcpay-down.sh
rm -rf Generated/*

# Install WITHOUT domain (no HTTPS yet)
export BTCPAY_HOST=""
export BTCPAY_REVERSEPROXY_HTTP_PORT="23000"
export NBITCOIN_NETWORK="mainnet"
export BTCPAYGEN_CRYPTO1="btc"
export BTCPAYGEN_ADDITIONAL_FRAGMENTS="opt-save-storage-s"
export BTCPAYGEN_REVERSEPROXY="nginx"

. ./btcpay-setup.sh -i
```

Then access via: `http://your-server-ip:23000`

Once DNS works, reconfigure:

```bash
export BTCPAY_HOST="pay.winvestwithdrawl.com"
. ./btcpay-setup.sh -i
```

---

## 🔍 Detailed Diagnostics Commands

Run these and share the output if you need help:

```bash
# 1. System resources
echo "=== Memory ==="
free -h
echo ""
echo "=== Disk ==="
df -h
echo ""

# 2. Docker status
echo "=== Docker Service ==="
systemctl status docker
echo ""
echo "=== Docker Version ==="
docker --version
echo ""

# 3. BTCPay service logs
echo "=== BTCPay Service Logs ==="
journalctl -xeu btcpayserver.service --no-pager -n 50
echo ""

# 4. Network ports
echo "=== Listening Ports ==="
sudo netstat -tulpn | grep -E ':(23000|23001|8081)'
echo ""

# 5. DNS resolution
echo "=== DNS Check ==="
dig pay.winvestwithdrawl.com +short
ping -c 2 pay.winvestwithdrawl.com
echo ""

# 6. Docker containers
echo "=== Docker Containers ==="
docker ps -a
echo ""

# 7. Generated files
echo "=== BTCPay Generated Files ==="
ls -lah ~/btcpayserver-docker/docker-compose.generated.yml
```

---

## ✅ Expected Behavior After Fix

When working correctly, you should see:

```bash
$ docker ps

CONTAINER ID   IMAGE                              STATUS
abc123...      btcpayserver/btcpayserver:latest  Up 2 minutes
def456...      btcpayserver/bitcoin:latest       Up 2 minutes
ghi789...      nginx:latest                      Up 2 minutes
jkl012...      postgres:latest                   Up 2 minutes
```

And you can access:
- Local: `http://localhost:23000`
- Public: `https://pay.winvestwithdrawl.com` (after DNS propagates)

---

## 🆘 Still Stuck?

Provide these outputs:

1. `systemctl status btcpayserver.service`
2. `journalctl -xeu btcpayserver.service --no-pager -n 100`
3. `docker ps -a`
4. `dig pay.winvestwithdrawl.com`

And I'll help diagnose the specific issue.
