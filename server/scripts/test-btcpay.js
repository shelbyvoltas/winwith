/**
 * BTCPay Server connection test
 * Run with: node server/scripts/test-btcpay.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const btcpay = require('../services/btcpay.service');

async function main() {
    console.log('Testing BTCPay Server connection...\n');

    // Check config
    try {
        btcpay.getConfig();
        console.log('✓ Config loaded');
    } catch (e) {
        console.error('✗ Config missing:', e.message);
        console.log('\nAdd these to your .env:');
        console.log('  BTCPAY_URL=https://your-btcpay-server.com');
        console.log('  BTCPAY_API_KEY=your-api-key');
        console.log('  BTCPAY_STORE_ID=your-store-id');
        console.log('  BTCPAY_WEBHOOK_SECRET=your-webhook-secret');
        process.exit(1);
    }

    // Health check
    const health = await btcpay.healthCheck();
    if (health.healthy) {
        console.log('✓ BTCPay reachable, store:', health.storeName);
    } else {
        console.error('✗ BTCPay unreachable:', health.error);
        process.exit(1);
    }

    // Create test invoice
    try {
        const invoice = await btcpay.createInvoice({
            amount:   1,
            currency: 'USD',
            metadata: { test: true, source: 'winvest-test' },
            redirectUrl: 'http://localhost:8081/login'
        });
        console.log('✓ Test invoice created:', invoice.id);
        console.log('  Checkout:', invoice.checkoutLink);

        // Get payment methods
        const methods = await btcpay.getInvoicePaymentMethods(invoice.id);
        const btcMethod = Array.isArray(methods)
            ? methods.find(m => m.paymentMethod === 'BTC-CHAIN' || m.paymentMethod === 'BTC')
            : null;
        if (btcMethod) {
            console.log('✓ BTC address:', btcMethod.destination);
            console.log('  Amount:', btcMethod.amount, 'BTC');
            console.log('  Rate:  ', btcMethod.rate, 'USD/BTC');
        }

        console.log('\n✅ All checks passed. BTCPay is ready.');
    } catch (e) {
        console.error('✗ Invoice creation failed:', e.message);
        process.exit(1);
    }
}

main().catch(console.error);
