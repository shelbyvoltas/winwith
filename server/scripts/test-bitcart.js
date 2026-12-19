/**
 * Bitcart Server connection test
 * Run with: node server/scripts/test-bitcart.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const bitcart = require('../services/bitcart.service');

async function main() {
    console.log('Testing Bitcart Server connection...\n');

    // Check config
    try {
        bitcart.getConfig();
        console.log('✓ Config loaded');
    } catch (e) {
        console.error('✗ Config missing:', e.message);
        console.log('\nAdd these to your .env:');
        console.log('  BITCART_URL=https://your-bitcart-server.com');
        console.log('  BITCART_API_KEY=your-api-key');
        console.log('  BITCART_STORE_ID=your-store-id');
        console.log('  BITCART_WEBHOOK_SECRET=your-webhook-secret');
        process.exit(1);
    }

    // Health check
    const health = await bitcart.healthCheck();
    if (health.healthy) {
        console.log('✓ Bitcart reachable, store:', health.storeName);
    } else {
        console.error('✗ Bitcart unreachable:', health.error);
        process.exit(1);
    }

    // Create test invoice
    try {
        const invoice = await bitcart.createInvoice({
            amount:          1,
            currency:        'USD',
            metadata:        { test: true, source: 'winvest-test' },
            redirectUrl:     'http://localhost:8081/login',
            notificationUrl: 'http://localhost:8081/api/payments/btcpay/webhook'
        });
        console.log('✓ Test invoice created:', invoice.id);
        console.log('  Checkout:', invoice.checkout_url || `${process.env.BITCART_URL}/i/${invoice.id}`);

        // Get payment methods
        const methods = await bitcart.getInvoicePaymentMethods(invoice.id);
        if (Array.isArray(methods) && methods.length > 0) {
            const btcMethod = methods.find(m => m.currency?.toUpperCase() === 'BTC');
            if (btcMethod) {
                console.log('✓ BTC address:', btcMethod.payment_address);
                console.log('  Amount:', btcMethod.amount, 'BTC');
                console.log('  Rate:  ', btcMethod.rate, 'USD/BTC');
            }
        }

        console.log('\n✅ All checks passed. Bitcart is ready.');
    } catch (e) {
        console.error('✗ Invoice creation failed:', e.message);
        if (e.bitcartData) console.error('  Details:', e.bitcartData);
        process.exit(1);
    }
}

main().catch(console.error);
