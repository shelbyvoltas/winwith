# Bitcart Integration for Winvest

## 🎉 Migration Complete!

Your Winvest application code has been successfully migrated from BTCPay Server to Bitcart for Bitcoin payment processing. All code changes are complete and ready for deployment.

## 📁 What Changed?

### Code Files
- ✅ `server/services/bitcart.service.js` - New Bitcart API service
- ✅ `server/routes/btcpay.routes.js` - Updated to use Bitcart
- ✅ `server/routes/admin.routes.js` - Updated health check
- ✅ `server/scripts/test-bitcart.js` - New connection test script
- ✅ `.env.example` - Updated environment variables

### Documentation Files
- 📄 `BITCART_MIGRATION.md` - Complete migration guide with API comparison
- 📄 `docs/BITCART_SETUP.md` - Detailed installation and configuration guide
- 📄 `docs/BITCART_QUICK_REFERENCE.md` - Quick reference for common tasks
- 📄 `BITCART_DEPLOYMENT_CHECKLIST.md` - Step-by-step deployment checklist
- 📄 `MIGRATION_SUMMARY.md` - Summary of all changes
- 📄 `README_BITCART.md` - This file

## 🚀 Quick Start

### 1. Install Bitcart (5 minutes)
On your payment server (`pay.winvestwithdrawl.com`):

```bash
cd ~
git clone https://github.com/bitcart/bitcart-docker
cd bitcart-docker
./setup.sh
docker-compose up -d
```

### 2. Configure Bitcart (10 minutes)
1. Open `https://pay.winvestwithdrawl.com`
2. Create admin account
3. Create store named "Winvest Withdrawals"
4. Import your Bitcoin wallet (xpub or seed)
5. Generate API key
6. Configure webhook

### 3. Update Application (2 minutes)
On your application server:

```bash
# Update .env file
BITCART_URL=https://pay.winvestwithdrawl.com
BITCART_STORE_ID=1
BITCART_API_KEY=your_api_key
BITCART_WEBHOOK_SECRET=your_webhook_secret

# Test connection
node server/scripts/test-bitcart.js

# Restart application
pm2 restart winvest-backend
```

### 4. Test (5 minutes)
1. Create test invoice via frontend
2. Send small test payment (0.0001 BTC)
3. Verify webhook received
4. Confirm payment processed

## 📚 Documentation Guide

| **Document** | **When to Use** |
|-------------|----------------|
| `BITCART_DEPLOYMENT_CHECKLIST.md` | ⭐ **Start here!** Step-by-step deployment |
| `docs/BITCART_SETUP.md` | Detailed installation and configuration |
| `docs/BITCART_QUICK_REFERENCE.md` | Quick commands and troubleshooting |
| `BITCART_MIGRATION.md` | API changes and technical details |
| `MIGRATION_SUMMARY.md` | Overview of all changes made |

## 🔄 Deployment Workflow

```
1. Install Bitcart on payment server
   ↓
2. Configure admin account and store
   ↓
3. Import/create Bitcoin wallet
   ↓
4. Generate API key
   ↓
5. Update application .env
   ↓
6. Test connection
   ↓
7. Restart application
   ↓
8. Test payment flow
   ↓
9. Monitor for 24 hours
   ↓
10. ✅ Deployment complete!
```

## 🛡️ Security Features

### Non-Custodial
- ✅ You control the private keys
- ✅ Funds go directly to your wallet
- ✅ No third-party custody
- ✅ No counterparty risk

### Privacy
- ✅ Fresh address per invoice
- ✅ No address reuse
- ✅ SPV verification via Electrum
- ✅ Optional Tor support

### Security
- ✅ HMAC-SHA256 webhook signatures
- ✅ SSL/HTTPS encryption
- ✅ API key authentication
- ✅ Store-level permissions

## 📊 Key Differences from BTCPay

| Feature | BTCPay | Bitcart |
|---------|--------|---------|
| **Installation** | Complex, multiple steps | Simple, one script |
| **Setup Time** | 30-60 minutes | 15-20 minutes |
| **API Endpoints** | `/api/v1/stores/{id}/invoices` | `/invoices` |
| **Auth Method** | `token {key}` | `Bearer {key}` |
| **Resource Usage** | Higher | Lower |
| **Documentation** | Extensive but scattered | Modern, well-organized |

## ✅ Pre-Deployment Checklist

Before you start, ensure you have:

- [ ] Access to `pay.winvestwithdrawl.com` server (SSH)
- [ ] Docker and Docker Compose installed on payment server
- [ ] Domain `pay.winvestwithdrawl.com` points to server
- [ ] Ports 80 and 443 open in firewall
- [ ] Bitcoin wallet ready (xpub or seed phrase)
- [ ] Access to application server
- [ ] Latest code pulled from repository
- [ ] Read `BITCART_DEPLOYMENT_CHECKLIST.md`

## 🧪 Testing Commands

### Test Bitcart Connection
```bash
node server/scripts/test-bitcart.js
```

### Test Invoice Creation
```bash
curl -X POST https://winvestwithdrawl.com/api/payments/btcpay/create-invoice \
  -H "Content-Type: application/json" \
  -d '{"username":"testuser","withdrawalRequestId":"test-123"}'
```

### Check Application Logs
```bash
pm2 logs winvest-backend | grep -i bitcart
```

### Check Bitcart Logs
```bash
cd ~/bitcart-docker
docker-compose logs -f
```

## 🆘 Troubleshooting

### Quick Fixes

**Can't access Bitcart web interface**
```bash
docker-compose ps  # Check if containers running
docker-compose logs nginx  # Check nginx logs
```

**Invoice creation fails**
```bash
# Test API key
curl -H "Authorization: Bearer YOUR_API_KEY" \
  https://pay.winvestwithdrawl.com/stores/1
```

**Payment not detected**
```bash
docker-compose logs bitcoin-daemon  # Check Bitcoin daemon
# Then check Admin panel → Wallets for connection status
```

**Webhook not received**
```bash
pm2 logs winvest-backend | grep webhook  # Check webhook logs
# Verify webhook URL in Bitcart: Store → Settings → Webhooks
```

For detailed troubleshooting, see `docs/BITCART_SETUP.md` or `docs/BITCART_QUICK_REFERENCE.md`.

## 📞 Support

### Documentation
- **Bitcart Docs**: https://docs.bitcart.ai/
- **API Reference**: https://docs.bitcart.ai/integrations/custom-integration
- **GitHub**: https://github.com/bitcart/bitcart

### Community
- **Telegram**: https://t.me/bitcartcc
- **GitHub Issues**: https://github.com/bitcart/bitcart/issues

### Internal Docs
- Complete setup: `docs/BITCART_SETUP.md`
- Quick reference: `docs/BITCART_QUICK_REFERENCE.md`
- Deployment checklist: `BITCART_DEPLOYMENT_CHECKLIST.md`

## 🔄 Rollback Plan

If you need to rollback to BTCPay:

```bash
# 1. Restore code
git checkout server/services/btcpay.service.js
git checkout server/routes/btcpay.routes.js
git checkout server/routes/admin.routes.js
git checkout server/scripts/test-btcpay.js

# 2. Update .env with BTCPay credentials
# (Use old BTCPAY_* variables)

# 3. Restart application
pm2 restart winvest-backend
```

## 📈 Performance Expectations

- **Invoice Creation**: < 500ms
- **Checkout Page Load**: < 2 seconds
- **Payment Detection**: 10-30 seconds (depends on Bitcoin network)
- **Webhook Delivery**: < 1 second
- **Confirmation Time**: ~10 minutes (1 confirmation)

## 🎯 Success Criteria

Your deployment is successful when:

- ✅ Bitcart web interface accessible
- ✅ Test invoice creates successfully
- ✅ Checkout page loads and shows BTC address
- ✅ Test payment detected and confirmed
- ✅ Webhook received and processed
- ✅ Database updated with payment status
- ✅ No errors in application logs
- ✅ No errors in Bitcart logs

## 🚦 Next Steps

1. **Read the deployment checklist**
   - Open `BITCART_DEPLOYMENT_CHECKLIST.md`
   - Print or keep it open during deployment

2. **Install Bitcart**
   - Follow `docs/BITCART_SETUP.md`
   - Complete all configuration steps

3. **Update application**
   - Update `.env` file
   - Test connection
   - Restart application

4. **Test thoroughly**
   - Create test invoice
   - Complete test payment
   - Verify webhook delivery

5. **Monitor closely**
   - Watch logs for 24 hours
   - Verify all payments process correctly

## 📝 Notes

- The route file is still named `btcpay.routes.js` for compatibility
- The database table is still named `BtcPayment` (no migration needed)
- The API endpoints still use `/api/payments/btcpay/` prefix
- Only internal implementation changed to use Bitcart

## ✨ Benefits

### For Developers
- Simpler API
- Better documentation
- Easier debugging
- Lower resource usage

### For Business
- Lower hosting costs
- Same security level
- Faster deployment
- Better reliability

### For Users
- Same user experience
- Faster checkout
- Reliable payments
- No custody risk

---

**Status**: ✅ Code Ready  
**Next Action**: Install Bitcart on `pay.winvestwithdrawl.com`  
**Estimated Time**: 20-30 minutes  
**Documentation**: Complete  
**Support**: Available via Bitcart community and internal docs

## 🎉 You're Ready!

All code changes are complete. Follow the deployment checklist and you'll be processing Bitcoin payments with Bitcart in less than 30 minutes.

**Start here**: `BITCART_DEPLOYMENT_CHECKLIST.md`

Good luck! 🚀
