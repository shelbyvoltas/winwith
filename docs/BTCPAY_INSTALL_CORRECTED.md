# BTCPay Server Installation - Corrected Fast Sync Method

## ⚠️ Important Update

The `--fastsync` flag has been **removed** from BTCPay installer. Fast Sync is now done **after** installation using a separate script.

---

## ✅ Correct Installation Steps

### Step 1: Install BTCPay Server (Without --fastsync flag)

```bash
# You already cloned the repo, so navigate to it:
cd ~/btcpayserver-docker

# Set environment variables
export BTCPAY_HOST="pay.winvestwithdrawl.com"
export BTCPAY_REVERSEPROXY_HTTP_PORT="23000"
export BTCPAY_REVERSEPROXY_HTTPS_PORT="23001"
export NBITCOIN_NETWORK="mainnet"
export BTCPAYGEN_CRYPTO1="btc"
export BTCPAYGEN_ADDITIONAL_FRAGMENTS="opt-save-storage-s"
export BTCPAYGEN_REVERSEPROXY="nginx"
export LETSENCRYPT_EMAIL="admin@winvestwithdrawl.com"

# Install WITHOUT --fastsync flag
. ./btcpay-setup.sh -i
```

This will:
- Install Docker (if not already installed)
- Configure BTCPay with pruned Bitcoin node
- Start all services
- Begin normal blockchain sync (slow)

---

### Step 2: Apply Fast Sync (After Installation)

**Wait 2-3 minutes** for BTCPay to start, then:

```bash
# Navigate to btcpayserver-docker directory
cd ~/btcpayserver-docker

# Bring down BTCPay temporarily
./btcpay-down.sh

# Navigate to FastSync directory
cd contrib/FastSync

# Run the Fast Sync script
# This downloads and applies the UTXO snapshot
sudo ./load-utxo-set.sh

# IMPORTANT: When prompted, confirm deletion of wallet datadir
# (This is safe if you haven't created a wallet yet)

# Go back to main directory
cd ~/btcpayserver-docker

# Start BTCPay again
./btcpay-up.sh
```

---

### Step 3: Monitor Sync Progress

```bash
# Check Bitcoin sync status
./bitcoin-cli.sh getblockchaininfo

# Watch logs in real-time
docker logs generated_bitcoind_1 -f --tail 100
```

**Key fields to watch:**
```json
{
  "blocks": 850000,        // Current synced block
  "headers": 850123,       // Total known headers
  "initialblockdownload": false,  // Ready when false
  "verificationprogress": 0.9999  // Close to 1.0 when done
}
```

**Node is ready when:**
- `blocks` ≈ `headers` (within ~10 blocks)
- `initialblockdownload`: `false`

---

## 🎯 Complete Installation Commands (Copy-Paste Ready)

Run these in order on your Linux server:

```bash
# 1. Navigate to home directory
cd ~

# 2. Clone BTCPay (if not already done)
git clone https://github.com/btcpayserver/btcpayserver-docker
cd btcpayserver-docker

# 3. Set environment variables
export BTCPAY_HOST="pay.winvestwithdrawl.com"
export BTCPAY_REVERSEPROXY_HTTP_PORT="23000"
export BTCPAY_REVERSEPROXY_HTTPS_PORT="23001"
export NBITCOIN_NETWORK="mainnet"
export BTCPAYGEN_CRYPTO1="btc"
export BTCPAYGEN_ADDITIONAL_FRAGMENTS="opt-save-storage-s"
export BTCPAYGEN_REVERSEPROXY="nginx"
export LETSENCRYPT_EMAIL="admin@winvestwithdrawl.com"

# 4. Install BTCPay
. ./btcpay-setup.sh -i

# 5. Wait 2-3 minutes for services to start
echo "Waiting for BTCPay to start..."
sleep 180

# 6. Bring down BTCPay
./btcpay-down.sh

# 7. Apply Fast Sync
cd contrib/FastSync
sudo ./load-utxo-set.sh

# 8. When prompted about deleting wallet datadir, type: y

# 9. Go back and restart BTCPay
cd ~/btcpayserver-docker
./btcpay-up.sh

# 10. Monitor sync progress
watch -n 10 './bitcoin-cli.sh getblockchaininfo | grep -E "blocks|headers|initialblockdownload"'
```

---

## 📊 What Fast Sync Does

### Without Fast Sync (Traditional):
```
Genesis Block (2009) ──────────────────────► Block 850,000 (now)
├─────────────────────────────────────────────┤
  Download & validate ALL blocks (1-3 days)
```

### With Fast Sync:
```
Genesis Block (2009) ────────► Snapshot ──► Block 850,000 (now)
                                (Block ~849,700)  ├──────────┤
                                                   Only these
                                                   (30min-4hr)
```

Fast Sync:
1. ✅ Downloads verified UTXO snapshot (~5GB)
2. ✅ Loads it into Bitcoin Core
3. ✅ Only syncs recent blocks (~300 blocks)
4. ✅ Background validation of full chain (doesn't block usage)

---

## 🔍 Verification Commands

### Check if Fast Sync worked

```bash
cd ~/btcpayserver-docker

# Should show block height close to current tip
./bitcoin-cli.sh getblockcount

# Should show pruned=true with ~5GB size
./bitcoin-cli.sh getblockchaininfo | grep -E "pruned|size_on_disk"
```

Expected output:
```json
"pruned": true,
"size_on_disk": 5368709120,  // ~5GB
```

### Check all containers running

```bash
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
```

Expected:
```
NAMES                        STATUS              PORTS
generated_btcpayserver_1    Up 5 minutes        
generated_bitcoind_1        Up 5 minutes        
generated_nginx_1           Up 5 minutes        0.0.0.0:23000->80/tcp
generated_postgres_1        Up 5 minutes        
```

### Access BTCPay Dashboard

Once `initialblockdownload: false`:

```bash
# Open in browser:
https://pay.winvestwithdrawl.com
```

---

## ⚠️ Important Notes

### About Wallet Datadir Deletion

When running Fast Sync, you'll see:

```
WARNING: This will delete the generated_bitcoin_wallet_datadir volume.
Only proceed if the Bitcoin Core wallet contains no funds.
Continue? (y/n)
```

**Type `y` and press Enter** - This is safe because:
- ✅ You just installed BTCPay (no wallet created yet)
- ✅ The wallet will be recreated when BTCPay starts
- ✅ This is required for Fast Sync to work

**NEVER do this if you have an existing wallet with funds!**

### Pruning is Enabled

With `opt-save-storage-s`, your node:
- ✅ Keeps ~550 recent blocks (~5-10GB)
- ✅ Deletes older block data
- ✅ Fully validates all transactions
- ✅ Can send/receive payments normally
- ❌ Cannot serve full history to other nodes

---

## 🚨 Troubleshooting

### "No such file or directory: load-utxo-set.sh"

**Cause:** You're in wrong directory

**Fix:**
```bash
cd ~/btcpayserver-docker/contrib/FastSync
ls -la load-utxo-set.sh  # Should exist
```

### "Permission denied"

**Cause:** Need root access

**Fix:**
```bash
sudo ./load-utxo-set.sh
```

### Fast Sync download is slow

**Cause:** Server's internet connection

**Check progress:**
```bash
# While script is running, check in another terminal:
watch -n 5 'du -sh /var/lib/docker/volumes/generated_bitcoin_datadir/_data/'
```

Expected: Size increases to ~5-6GB

### Script hangs at "Downloading UTXO set..."

**Cause:** Network timeout or slow connection

**Fix:**
```bash
# Press Ctrl+C
# Try again with custom download link:
export UTXO_DOWNLOAD_LINK="https://utxo-sets.fra1.cdn.digitaloceanspaces.com/mainnet/utxo-838000.tar"
sudo -E ./load-utxo-set.sh
```

### After Fast Sync, blocks not increasing

**Check Bitcoin logs:**
```bash
docker logs generated_bitcoind_1 --tail 100
```

**Common issues:**
- Not enough peers connected
- Firewall blocking Bitcoin port 8333

**Fix:**
```bash
# Check peer connections
./bitcoin-cli.sh getpeerinfo | grep "addr" | wc -l
# Should show 8-10 peers

# If no peers, restart Bitcoin
docker restart generated_bitcoind_1
```

---

## 📈 Expected Timeline

| Step | Time |
|------|------|
| Clone repository | 1 min |
| Install BTCPay | 5-10 min |
| Download Fast Sync snapshot | 10-30 min |
| Load snapshot into Bitcoin Core | 5-10 min |
| Sync remaining blocks | 30 min - 2 hours |
| **Total** | **~1-3 hours** |

Compare to traditional sync: **1-3 days**

---

## ✅ Success Checklist

After installation completes:

- [ ] All containers running: `docker ps`
- [ ] Bitcoin synced: `./bitcoin-cli.sh getblockchaininfo`
- [ ] BTCPay accessible: `https://pay.winvestwithdrawl.com`
- [ ] Can create admin account
- [ ] Disk usage ~5-10GB (pruned)

---

## 🔄 If Something Goes Wrong - Clean Restart

```bash
cd ~/btcpayserver-docker

# Stop everything
./btcpay-down.sh

# Remove all volumes (DESTRUCTIVE - only if no wallet funds!)
docker volume rm generated_bitcoin_datadir
docker volume rm generated_bitcoin_wallet_datadir
docker volume rm generated_postgres_datadir
docker volume rm generated_btcpay_datadir

# Start fresh installation
. ./btcpay-setup.sh -i

# Wait 3 minutes
sleep 180

# Apply Fast Sync again
./btcpay-down.sh
cd contrib/FastSync
sudo ./load-utxo-set.sh
cd ~/btcpayserver-docker
./btcpay-up.sh
```

---

## 📚 Official Documentation

- **Fast Sync Guide:** https://docs.btcpayserver.org/Docker/fastsync/
- **BTCPay Deployment:** https://docs.btcpayserver.org/Deployment/
- **Bitcoin Pruning:** https://docs.btcpayserver.org/FAQ/Deployment/

---

**Ready to proceed? Run the commands in Step 1!** 🚀
