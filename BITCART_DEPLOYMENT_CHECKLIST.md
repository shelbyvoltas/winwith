# Bitcart Deployment Checklist

Use this checklist to ensure a smooth deployment of Bitcart payment processing for Winvest.

## Pre-Deployment

### Server Preparation
- [ ] Server meets requirements (2GB RAM, 20GB storage, Ubuntu 20.04+)
- [ ] Docker and Docker Compose installed
- [ ] Domain `pay.winvestwithdrawl.com` points to server IP
- [ ] Ports 80 and 443 open in firewall
- [ ] SSH access to server confirmed

### Documentation Review
- [ ] Read `docs/BITCART_SETUP.md` completely
- [ ] Read `BITCART_MIGRATION.md` for API changes
- [ ] Review `docs/BITCART_QUICK_REFERENCE.md` for commands
- [ ] Understand rollback procedure

## Installation Phase

### 1. Install Bitcart (on pay.winvestwithdrawl.com)
```bash
cd ~
git clone https://github.com/bitcart/bitcart-docker
cd bitcart-docker
./setup.sh
```

- [ ] Clone repository successful
- [ ] Setup script completed without errors
- [ ] Configuration prompts answered correctly:
  - [ ] Domain: `pay.winvestwithdrawl.com`
  - [ ] Cryptocurrency: BTC only
  - [ ] Lightning: No (or Yes if needed)
  - [ ] Tor: No (or Yes if needed)
  - [ ] Reverse proxy: Yes
  - [ ] Email: Provided for SSL

### 2. Start Services
```bash
docker-compose up -d
```

- [ ] All containers started successfully
- [ ] Verify running: `docker-compose ps`
- [ ] Check logs: `docker-compose logs`
- [ ] No errors in logs

### 3. Verify Installation
- [ ] Can access `https://pay.winvestwithdrawl.com`
- [ ] SSL certificate active (green padlock)
- [ ] Login page loads correctly
- [ ] No browser security warnings

## Configuration Phase

### 4. Admin Account
- [ ] Register admin account
- [ ] Email: `admin@winvestwithdrawl.com`
- [ ] Strong password (saved in password manager)
- [ ] Successfully logged in

### 5. Create Store
- [ ] Navigate to Stores → New Store
- [ ] Name: `Winvest Withdrawals`
- [ ] Description added
- [ ] Email set
- [ ] Store created successfully
- [ ] **Store ID noted**: _____________

### 6. Configure Wallet

#### If importing existing wallet:
- [ ] Navigate to Wallets → New Wallet
- [ ] Selected BTC
- [ ] Name: `Winvest BTC Wallet`
- [ ] Import method selected (xpub/seed)
- [ ] xpub or seed entered
- [ ] Wallet created successfully
- [ ] Wallet linked to store

#### If creating new wallet:
- [ ] Navigate to Wallets → New Wallet
- [ ] Selected BTC
- [ ] Name: `Winvest BTC Wallet`
- [ ] Seed phrase generated
- [ ] **Seed phrase written down and stored securely**
- [ ] Seed phrase verified
- [ ] Wallet created successfully
- [ ] Wallet linked to store

### 7. API Key Generation
- [ ] Account Settings → API Keys
- [ ] Create New API Key
- [ ] Permissions configured:
  - [ ] Store: `Winvest Withdrawals`
  - [ ] All permissions checked
- [ ] API key created
- [ ] **API key copied**: `_______________...`
- [ ] API key stored securely

### 8. Webhook Configuration
- [ ] Navigate to Store → Settings → Webhooks
- [ ] Create Webhook clicked
- [ ] URL: `https://winvestwithdrawl.com/api/payments/btcpay/webhook`
- [ ] All invoice events selected
- [ ] Webhook secret generated: `openssl rand -hex 32`
- [ ] **Webhook secret copied**: `_______________...`
- [ ] Webhook secret stored in Bitcart
- [ ] Webhook saved

## Application Integration

### 9. Update Application Configuration
On application server (`winvestwithdrawl.com`):

```bash
cd /path/to/winvest
nano .env
```

- [ ] Added/Updated variables:
  ```bash
  BITCART_URL=https://pay.winvestwithdrawl.com
  BITCART_STORE_ID=1
  BITCART_API_KEY=your_actual_key
  BITCART_WEBHOOK_SECRET=your_actual_secret
  ```
- [ ] Removed old BTCPay variables
- [ ] File saved

### 10. Code Deployment
- [ ] Latest code pulled from repository
- [ ] All changed files present:
  - [ ] `server/services/bitcart.service.js`
  - [ ] `server/routes/btcpay.routes.js` (updated)
  - [ ] `server/routes/admin.routes.js` (updated)
  - [ ] `server/scripts/test-bitcart.js`
- [ ] Dependencies installed: `npm install`

### 11. Test Connection
```bash
node server/scripts/test-bitcart.js
```

- [ ] ✓ Config loaded
- [ ] ✓ Bitcart reachable
- [ ] ✓ Test invoice created
- [ ] ✓ BTC address displayed
- [ ] ✓ All checks passed

### 12. Restart Application
```bash
# If using PM2
pm2 restart winvest-backend
pm2 logs winvest-backend --lines 50
```

- [ ] Application restarted successfully
- [ ] No errors in logs
- [ ] Application accessible
- [ ] Health check passes

## Testing Phase

### 13. API Testing
```bash
curl -X POST https://winvestwithdrawl.com/api/payments/btcpay/create-invoice \
  -H "Content-Type: application/json" \
  -d '{"username":"testuser","withdrawalRequestId":"test-123"}'
```

- [ ] Invoice created successfully
- [ ] Checkout link returned
- [ ] Invoice ID returned
- [ ] Expiry time set

### 14. Frontend Testing
- [ ] Login to Winvest application
- [ ] Navigate to withdrawal section
- [ ] Initiate test withdrawal
- [ ] Payment page loads
- [ ] BTC address displayed
- [ ] QR code shown
- [ ] Amount in BTC shown

### 15. Payment Flow Testing

**Small test payment (0.0001 BTC recommended)**

- [ ] Send test payment to provided address
- [ ] Payment detected in Bitcart (Admin → Invoices)
- [ ] Status updates in application
- [ ] Webhook received (check logs)
- [ ] Database updated correctly
- [ ] Payment confirmed after confirmations
- [ ] User notified (if applicable)

### 16. Webhook Testing
```bash
pm2 logs winvest-backend | grep webhook
```

- [ ] Webhook POST requests received
- [ ] Signature verification passed
- [ ] Invoice status updated
- [ ] No webhook errors in logs

## Post-Deployment

### 17. Security Verification
- [ ] SSL certificate active
- [ ] Strong passwords in use
- [ ] API keys stored securely in `.env`
- [ ] `.env` file permissions: `chmod 600 .env`
- [ ] Webhook secret configured
- [ ] Seed phrase backed up offline
- [ ] Admin 2FA enabled (if available)

### 18. Backup Configuration
```bash
# Create backup script
nano ~/backup-bitcart.sh
# (Paste script from BITCART_SETUP.md)
chmod +x ~/backup-bitcart.sh

# Schedule daily backups
(crontab -l 2>/dev/null; echo "0 2 * * * /root/backup-bitcart.sh") | crontab -
```

- [ ] Backup script created
- [ ] Backup script tested
- [ ] Cron job scheduled
- [ ] Backup directory created

### 19. Monitoring Setup
- [ ] Application logs monitored: `pm2 logs`
- [ ] Bitcart logs monitored: `docker-compose logs`
- [ ] Disk space checked: `df -h`
- [ ] Container stats checked: `docker stats`
- [ ] Alert system configured (optional)

### 20. Documentation
- [ ] `.env` variables documented
- [ ] API keys stored in password manager
- [ ] Seed phrase stored securely
- [ ] Admin credentials documented
- [ ] Webhook secret documented
- [ ] Store ID documented

## Production Validation

### 21. 24-Hour Monitoring
Day 1 checklist:
- [ ] Hour 1: Check logs, no errors
- [ ] Hour 4: Check logs, no errors
- [ ] Hour 8: Check logs, no errors
- [ ] Hour 12: Check logs, no errors
- [ ] Hour 24: Check logs, no errors
- [ ] All test payments processed correctly
- [ ] All webhooks delivered successfully
- [ ] No downtime reported

### 22. User Communication
- [ ] Announce maintenance window (if needed)
- [ ] Notify users of new payment system
- [ ] Provide support documentation
- [ ] Monitor support channels for issues

### 23. Performance Metrics
- [ ] Invoice creation time: _____ ms
- [ ] Checkout page load time: _____ ms
- [ ] Payment detection time: _____ seconds
- [ ] Webhook delivery time: _____ ms
- [ ] Average confirmation time: _____ minutes

## Final Verification

### 24. Complete Integration Test
- [ ] Create real invoice via frontend
- [ ] Complete real payment (small amount)
- [ ] Verify webhook delivery
- [ ] Confirm database update
- [ ] Verify user notification
- [ ] Check transaction on blockchain

### 25. Rollback Preparedness
- [ ] Rollback procedure documented
- [ ] Old BTCPay credentials available (if needed)
- [ ] Git branch for rollback tagged
- [ ] Team notified of deployment

## Sign-Off

### Deployment Team
- [ ] Developer: _________________ Date: _______
- [ ] DevOps: ___________________ Date: _______
- [ ] QA: ______________________ Date: _______

### Post-Deployment Notes
```
Add any notes about issues encountered or deviations from plan:




```

## Status
- [ ] ✅ Pre-deployment complete
- [ ] ✅ Installation complete
- [ ] ✅ Configuration complete
- [ ] ✅ Integration complete
- [ ] ✅ Testing complete
- [ ] ✅ Production validated
- [ ] ✅ Deployment successful

---

**Deployment Date**: _______________  
**Completed By**: _______________  
**Next Review**: _______________
