'use strict';

const crypto = require('crypto');

function getConfig() {
    const url           = process.env.BTCPAY_URL;
    const apiKey        = process.env.BTCPAY_API_KEY;
    const storeId       = process.env.BTCPAY_STORE_ID;
    const webhookSecret = process.env.BTCPAY_WEBHOOK_SECRET;

    if (!url || !apiKey || !storeId) {
        throw Object.assign(
            new Error('BTCPay not configured. Set BTCPAY_URL, BTCPAY_API_KEY, BTCPAY_STORE_ID in .env'),
            { status: 503 }
        );
    }
    return { url: url.replace(/\/$/, ''), apiKey, storeId, webhookSecret };
}

async function btcpayRequest(method, path, body) {
    const cfg = getConfig();
    const url = `${cfg.url}${path}`;

    const opts = {
        method,
        headers: {
            'Authorization': `token ${cfg.apiKey}`,
            'Content-Type':  'application/json'
        },
        signal: AbortSignal.timeout(15000)
    };
    if (body) opts.body = JSON.stringify(body);

    const res  = await fetch(url, opts);
    const text = await res.text();

    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }

    if (!res.ok) {
        const err = new Error(`BTCPay API error ${res.status}`);
        err.status      = res.status;
        err.btcpayData  = data;
        throw err;
    }
    return data;
}

async function createInvoice({ amount, currency, metadata, redirectUrl }) {
    const expiry = parseInt(process.env.BTCPAY_INVOICE_EXPIRY || '900', 10);

    const payload = {
        amount:   String(amount),
        currency: currency || process.env.WITHDRAWAL_FEE_CURRENCY || 'USD',
        metadata: metadata || {},
        checkout: {
            speedPolicy:         'MediumSpeed',
            paymentMethods:      [process.env.BTCPAY_PAYMENT_METHOD || 'BTC'],
            expirationMinutes:   Math.ceil(expiry / 60),
            monitoringMinutes:   90,
            redirectURL:         redirectUrl || '',
            redirectAutomatically: true,
            requiresRefundEmail: false,
            defaultLanguage:     'en'
        }
    };

    const cfg = getConfig();
    return btcpayRequest('POST', `/api/v1/stores/${cfg.storeId}/invoices`, payload);
}

async function getInvoice(invoiceId) {
    const cfg = getConfig();
    return btcpayRequest('GET', `/api/v1/stores/${cfg.storeId}/invoices/${invoiceId}`);
}

async function getInvoicePaymentMethods(invoiceId) {
    const cfg = getConfig();
    return btcpayRequest('GET', `/api/v1/stores/${cfg.storeId}/invoices/${invoiceId}/payment-methods`);
}

function verifyWebhookSignature(rawBody, sigHeader) {
    const cfg = getConfig();
    if (!cfg.webhookSecret) return true;

    const expected = 'sha256=' + crypto
        .createHmac('sha256', cfg.webhookSecret)
        .update(rawBody)
        .digest('hex');

    try {
        return crypto.timingSafeEqual(
            Buffer.from(sigHeader || '', 'utf8'),
            Buffer.from(expected,       'utf8')
        );
    } catch {
        return false;
    }
}

function mapBtcpayStatus(btcpayStatus, additionalStatus) {
    if (btcpayStatus === 'Settled')    return 'payment_confirmed';
    if (btcpayStatus === 'Processing') return 'payment_processing';
    if (btcpayStatus === 'Expired')    return 'invoice_expired';
    if (btcpayStatus === 'Invalid')    return 'payment_invalid';
    if (additionalStatus === 'PaidPartial') return 'partially_paid';
    if (additionalStatus === 'PaidOver')    return 'overpaid';
    return 'awaiting_payment';
}

async function healthCheck() {
    try {
        const cfg  = getConfig();
        const data = await btcpayRequest('GET', `/api/v1/stores/${cfg.storeId}`);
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
    mapBtcpayStatus,
    healthCheck,
    getConfig
};
