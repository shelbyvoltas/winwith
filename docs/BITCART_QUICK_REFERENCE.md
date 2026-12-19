# Bitcart Quick Reference

## Essential Commands

### Installation
```bash
cd ~
git clone https://github.com/bitcart/bitcart-docker
cd bitcart-docker
./setup.sh
docker-compose up -d
```

### Management
```bash
# Start services
docker-compose start

# Stop services
docker-compose stop

# Restart services
docker-compose restart

# View logs
docker-compose logs -f

# Check status
docker-compose ps

# Update Bitcart
git pull && docker-compose pull && docker-compose up -d
```

## Environment Variables

```bash
# .env file configuration
BITCART_URL=https://pay.winvestwithdrawl.com
BITCART_STORE_ID=1
BITCART_API_KEY=your_api_key_here
BITCART_WEBHOOK_SECRET=your_webhook_secret_here
```

## API Endpoints

### Create Invoice
```bash
POST /invoices
Authorization: Bearer {api_key}
Content-Type: application/json

{
  "price": 35,
  "currency": "USD",
  "store_id": 1,
  "notification_url": "https://your-site.com/webhook",
  "redirect_url": "https://your-site.com/return",
  "order_id": "withdrawal-123"
}
```

### Get Invoice
```bash
GET /invoices/{invoice_id}
Authorization: Bearer {api_key}
```

### Get Store
```bash
GET /stores/{store_id}
Authorization: Bearer {api_key}
```

## Invoice Status Values

| Status | Meaning |
|--------|---------|
| `Pending` | Awaiting payment |
| `In progress` | Payment detected, confirming |
| `complete` | Payment confirmed |
| `expired` | Invoice expired without payment |
| `invalid` | Payment invalid |

## Webhook Payload

```json
{
  "id": "invoice_id",
  "status": "complete",
  "tx_hashes": ["tx_hash_1", "tx_hash_2"],
  "price": 35,
  "currency": "USD",
  "paid_currency": "BTC",
  "exception_status": null
}
```

**Signature Header**: `x-bitcart-signature`

## Common Tasks

### Get API Key
1. Admin panel → Account Settings
2. API Keys tab → Create New API Key
3. Select store and permissions
4. Copy key (shown once only)

### Create Webhook
1. Stores → Your Store → Settings
2. Webhooks tab → Create Webhook
3. URL: Your webhook endpoint
4. Select events → Save

### View Invoices
Admin panel → Invoices

### Check Wallet Balance
Admin panel → Wallets → Your Wallet

### Export Seed Phrase
Admin panel → Wallets → Your Wallet → Show Seed

## Troubleshooting Quick Checks

### Services not starting
```bash
docker-compose logs
docker-compose ps
docker-compose restart
```

### Can't access web interface
```bash
# Check nginx
docker-compose logs nginx

# Check DNS
nslookup pay.winvestwithdrawl.com

# Check SSL
docker-compose logs nginx | grep certbot
```

### Invoice creation fails
```bash
# Test API key
curl -H "Authorization: Bearer YOUR_API_KEY" \
  https://pay.winvestwithdrawl.com/stores/1

# Check application logs
pm2 logs winvest-backend | grep -i bitcart
```

### Payment not detected
```bash
# Check Bitcoin daemon
docker-compose logs bitcoin-daemon

# Check wallet
# Admin panel → Wallets → Check connection status
```

## Important URLs

- **Admin Panel**: https://pay.winvestwithdrawl.com
- **API Docs**: https://pay.winvestwithdrawl.com/api/docs
- **Invoice Checkout**: https://pay.winvestwithdrawl.com/i/{invoice_id}

## Security Reminders

✅ Backup seed phrase offline  
✅ Store API keys in `.env` only  
✅ Use strong admin password  
✅ Configure webhook secret  
✅ Enable SSL/HTTPS  
✅ Regular database backups  
✅ Monitor logs for errors  

## Support

- **Docs**: https://docs.bitcart.ai/
- **Telegram**: https://t.me/bitcartcc
- **GitHub**: https://github.com/bitcart/bitcart

---

**Quick Start**: `./setup.sh` → Configure admin → Create store → Import wallet → Get API key → Update `.env` → Test
