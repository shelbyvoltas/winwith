# BTCPay to Bitcart Migration Guide

## Overview
This project has been migrated from BTCPay Server to Bitcart for Bitcoin payment processing. Both systems provide non-custodial, self-hosted cryptocurrency payment solutions, but Bitcart offers simpler installation and configuration.

## Why Bitcart?
- **Same security model**: Non-custodial, you control private keys
- **Simpler setup**: Easier installation process than BTCPay
- **Direct wallet integration**: Uses xpub/seed from your wallet
- **Lightweight**: Lower resource requirements
- **Active development**: Modern API with good documentation

## Changes Made

### 1. Service Layer (`server/services/`)
- **Renamed**: `btcpay.service.js` → `bitcart.service.js`
- **Updated API endpoints**:
  - Invoice creation: `/api/v1/stores/{storeId}/invoices` → `/invoices`
  - Get invoice: `/api/v1/stores/{storeId}/invoices/{id}` → `/invoices/{id}`
  - Store health: `/api/v1/stores/{id}` → `/stores/{id}`
- **Changed authentication**: `token {apiKey}` → `Bearer {apiKey}`
- **Updated invoice payload structure**:
  ```javascript
  // Old BTCPay
  {
    amount: "35",
    currency: "USD",
    metadata: {},
    checkout: { ... }
  }
  
  // New Bitcart
  {
    price: 35,
    currency: "USD",
    store_id: 1,
    notification_url: "...",
    redirect_url: "...",
    order_id: "...",
    metadata: {}
  }
  ```
- **Updated response field mapping**:
  - `invoice.checkoutLink` → `invoice.checkout_url`
  - `invoice.storeId` → `invoice.store_id`
  - `invoice.expirationTime` → `invoice.expiration_date`
- **Status mapping function**: `mapBtcpayStatus()` → `mapBitcartStatus()`
  - Bitcart statuses: `Pending`, `complete`, `invalid`, `expired`, `In progress`
- **Webhook signature**: Removed `sha256=` prefix from HMAC

### 2. Routes (`server/routes/`)
- **Updated**: `btcpay.routes.js` - Changed all `btcpay` references to `bitcart`
- **Updated**: `admin.routes.js` - Updated health check endpoint
- **Webhook changes**:
  - Header: `btcpay-sig` → `x-bitcart-signature`
  - Event structure: Changed from BTCPay event types to Bitcart invoice status updates
  - Webhook payload now contains `{ id, status, tx_hashes, ... }` instead of `{ type, invoiceId, ... }`

### 3. Test Scripts (`server/scripts/`)
- **Renamed**: `test-btcpay.js` → `test-bitcart.js`
- Updated connection test to use Bitcart API

### 4. Environment Variables (`.env`)
Update your `.env` file with these changes:

```bash
# Old BTCPay variables (remove these)
# BTCPAY_URL=
# BTCPAY_STORE_ID=
# BTCPAY_API_KEY=
# BTCPAY_WEBHOOK_SECRET=
# BTCPAY_NETWORK=

# New Bitcart variables (add these)
BITCART_URL=https://pay.winvestwithdrawl.com
BITCART_STORE_ID=1
BITCART_API_KEY=your_api_key_here
BITCART_WEBHOOK_SECRET=your_webhook_secret_here
BITCART_NOTIFICATION_URL=https://winvestwithdrawl.com/api/payments/btcpay/webhook
```

## Installation Steps

### 1. Install Bitcart on Server
SSH into your `pay.winvestwithdrawl.com` server and run:

```bash
cd ~
git clone https://github.com/bitcart/bitcart-docker
cd bitcart-docker
./setup.sh
```

During setup:
- **Domain**: `pay.winvestwithdrawl.com`
- **Cryptocurrencies**: Select BTC only
- **Lightning**: No
- **Tor**: No (optional)
- **Reverse proxy**: Yes (nginx)

### 2. Start Bitcart Services
```bash
docker-compose up -d
```

Verify containers are running:
```bash
docker-compose ps
```

### 3. Configure Bitcart
1. Access web interface: `https://pay.winvestwithdrawl.com`
2. Create admin account (save credentials securely)
3. Create a store:
   - Go to **Stores** → **Create Store**
   - Name: "Winvest Withdrawals"
   - Note the store ID from the URL

4. Import your Bitcoin wallet:
   - Go to **Wallets** → **Create Wallet**
   - Choose BTC
   - Import using xpub or seed phrase
   - **IMPORTANT**: This is your wallet, funds go directly to you

5. Generate API key:
   - Go to **Account** → **Manage** → **API Keys**
   - Create token with store permissions
   - Copy and save the token

6. Configure webhook (optional but recommended):
   - Go to your store → **Settings** → **Webhooks**
   - Notification URL: `https://winvestwithdrawl.com/api/payments/btcpay/webhook`
   - Events: Select all invoice events
   - Generate webhook secret: `openssl rand -hex 32`
   - Save secret for `.env`

### 4. Update Application Environment
Update your `.env` file on the application server:

```bash
BITCART_URL=https://pay.winvestwithdrawl.com
BITCART_STORE_ID=1
BITCART_API_KEY=your_generated_token_here
BITCART_WEBHOOK_SECRET=your_generated_secret_here
```

### 5. Test the Integration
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

### 6. Restart Application
```bash
pm2 restart winvest-backend
# or
systemctl restart winvest
```

## API Comparison

| Feature | BTCPay Server | Bitcart |
|---------|--------------|---------|
| **Create Invoice** | `POST /api/v1/stores/{id}/invoices` | `POST /invoices` |
| **Get Invoice** | `GET /api/v1/stores/{id}/invoices/{id}` | `GET /invoices/{id}` |
| **Auth Header** | `Authorization: token {key}` | `Authorization: Bearer {key}` |
| **Invoice expiry field** | `expirationTime` (unix timestamp) | `expiration_date` (ISO string) |
| **Checkout URL field** | `checkoutLink` | `checkout_url` |
| **Status values** | `Settled`, `Processing`, `Expired`, `Invalid` | `complete`, `in progress`, `expired`, `invalid` |
| **Webhook header** | `btcpay-sig` | `x-bitcart-signature` |

## Payment Flow

### User Payment Flow
1. User initiates withdrawal on Winvest frontend
2. Backend creates Bitcart invoice via API
3. User redirected to Bitcart checkout page
4. User sends Bitcoin to provided address
5. Bitcart monitors blockchain via Electrum
6. Payment confirmed → webhook sent to backend
7. Backend marks withdrawal as paid
8. User redirected back to Winvest

### Security Notes
- **Non-custodial**: Bitcart never controls your funds
- **Your keys**: Import your wallet via xpub or seed
- **Direct deposit**: Bitcoin goes straight to your wallet address
- **SPV verification**: Bitcart uses Electrum's SPV protocol
- **Webhook security**: HMAC-SHA256 signature verification

## Troubleshooting

### Invoice creation fails
- Check `BITCART_URL` is accessible
- Verify `BITCART_API_KEY` has store permissions
- Confirm `BITCART_STORE_ID` is correct

### Webhook not received
- Check firewall allows traffic from Bitcart server
- Verify `BITCART_NOTIFICATION_URL` is publicly accessible
- Test webhook signature verification
- Check application logs: `pm2 logs winvest-backend`

### Payment not detected
- Verify wallet is properly imported in Bitcart
- Check Electrum connection: Bitcart Admin → Daemons
- Confirm invoice hasn't expired (default 15 minutes)

### Connection timeout
- Check Bitcart services are running: `docker-compose ps`
- Verify nginx reverse proxy configuration
- Test from server: `curl -I https://pay.winvestwithdrawl.com`

## Rollback Plan
If you need to rollback to BTCPay:

1. Restore service file:
   ```bash
   git checkout server/services/btcpay.service.js
   git checkout server/routes/btcpay.routes.js
   git checkout server/routes/admin.routes.js
   git checkout server/scripts/test-btcpay.js
   ```

2. Update `.env` back to BTCPay variables

3. Restart application

## References
- [Bitcart Documentation](https://docs.bitcart.ai/)
- [Bitcart API Reference](https://docs.bitcart.ai/integrations/custom-integration)
- [Bitcart GitHub](https://github.com/bitcart/bitcart)
- [Bitcart Docker Setup](https://github.com/bitcart/bitcart-docker)

## Support
- Bitcart Telegram: https://t.me/bitcartcc
- Bitcart GitHub Issues: https://github.com/bitcart/bitcart/issues
- Documentation: https://docs.bitcart.ai

---

**Migration Date**: January 2025  
**Migration By**: Development Team  
**Status**: ✅ Ready for deployment
