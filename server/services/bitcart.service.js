'use strict';

const crypto = require('crypto');

function getConfig() {
    const url           = process.env.BITCART_URL;
    const apiKey        = process.env.BITCART_API_KEY;
    const storeId       = process.env.BITCART_STORE_ID;
    const webhookSecret = process.env.BITCART_WEBHOOK_SECRET;

    if (!url || !apiKey || !storeId) {
        throw Object.assign(
            new Error('Bitcart not configured. Set BITCART_URL, BITCART_API_KEY, BITCART_STORE_ID in .env'),
            { status: 503 }
        );
    }
    return { url: url.replace(/\/$/, '').replace(/\/api$/, '') + '/api', apiKey, storeId, webhookSecret };
}

async function bitcartRequest(method, path, body) {
    const cfg = getConfig();
    const url = `${cfg.url}${path}`;

    const opts = {
        method,
        headers: {
            'Authorization': `Bearer ${cfg.apiKey}`,
            'Content-Type':  'application/json'
        },
        signal: AbortSignal.timeout(30000)
    };
    if (body) opts.body = JSON.stringify(body);

    const res  = await fetch(url, opts);
    const text = await res.text();

    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }

    if (!res.ok) {
        const err = new Error(`Bitcart API error ${res.status}`);
        err.status      = res.status;
        err.bitcartData = data;
        throw err;
    }
    return data;
}

async function createInvoice({ amount, currency, metadata, redirectUrl, notificationUrl }) {
    const cfg = getConfig();
    
    // Bitcart invoice payload structure
    const payload = {
        price:            parseFloat(amount),
        currency:         currency || process.env.WITHDRAWAL_FEE_CURRENCY || 'USD',
        store_id:         cfg.storeId,
        notification_url: notificationUrl || process.env.BITCART_NOTIFICATION_URL || '',
        redirect_url:     redirectUrl || '',
        order_id:         metadata?.orderId || metadata?.withdrawalId || '',
        buyer_email:      metadata?.buyerEmail || '',
        discount:         metadata?.discount || 0,
        // Additional metadata stored as JSON string
        ...(metadata && Object.keys(metadata).length > 0 ? { metadata: metadata } : {})
    };

    return bitcartRequest('POST', '/invoices', payload);
}

async function getInvoice(invoiceId) {
    return bitcartRequest('GET', `/invoices/${invoiceId}`);
}

async function getInvoicePaymentMethods(invoiceId) {
    // Bitcart stores payment methods within the invoice object itself
    // This function retrieves the full invoice and extracts payment methods
    const invoice = await bitcartRequest('GET', `/invoices/${invoiceId}`);
    
    // Payment methods are in invoice.payments array
    return invoice.payments || [];
}

function verifyWebhookSignature(rawBody, sigHeader) {
    const cfg = getConfig();
    if (!cfg.webhookSecret) return true;

    // Bitcart uses HMAC-SHA256 for webhook signature verification
    const expected = crypto
        .createHmac('sha256', cfg.webhookSecret)
        .update(rawBody)
        .digest('hex');

    try {
        return crypto.timingSafeEqual(
            Buffer.from(sigHeader || '', 'utf8'),
            Buffer.from(expected, 'utf8')
        );
    } catch {
        return false;
    }
}

function mapBitcartStatus(bitcartStatus) {
    // Bitcart invoice status mapping
    // Bitcart statuses: Pending, complete, invalid, expired, In progress
    const statusLower = (bitcartStatus || '').toLowerCase();
    
    if (statusLower === 'complete')    return 'payment_confirmed';
    if (statusLower === 'in progress') return 'payment_processing';
    if (statusLower === 'expired')     return 'invoice_expired';
    if (statusLower === 'invalid')     return 'payment_invalid';
    if (statusLower === 'pending')     return 'awaiting_payment';
    
    return 'awaiting_payment';
}

async function healthCheck() {
    try {
        const cfg = getConfig();
        // Bitcart stores endpoint: GET /stores/{id}
        const data = await bitcartRequest('GET', `/stores/${cfg.storeId}`);
        return { healthy: true, storeName: data.name };
    } catch (e) {
        return { healthy: false, error: e.message };
    }
}

module.exports = {
    createInvoice,
    getInvoice,
    getInvoicePaymentMethods,
    verifyWebhookSignature,
    mapBitcartStatus,
    healthCheck,
    getConfig
};
