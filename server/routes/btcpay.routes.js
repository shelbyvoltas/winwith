'use strict';

const express   = require('express');
const rateLimit = require('express-rate-limit');
const crypto    = require('crypto');
const { BtcPayment } = require('../config/database');
const bitcart   = require('../services/bitcart.service');

const router = express.Router();

// 5 invoice creations per 10 minutes per IP
const invoiceLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many payment requests. Please wait 10 minutes.' }
});

// ─── POST /api/payments/btcpay/create-invoice ─────────────────────────────────
// No server-side user auth — username is cosmetic only. Invoice UUID is unguessable.
router.post('/create-invoice', invoiceLimiter, async (req, res) => {
    try {
        const internalId  = crypto.randomUUID();
        const feeAmount   = parseFloat(process.env.WITHDRAWAL_FEE_AMOUNT   || '35');
        const feeCurrency = (process.env.WITHDRAWAL_FEE_CURRENCY || 'USD').toUpperCase();

        const origin      = process.env.SITE_URL
            ? process.env.SITE_URL.replace(/\/$/, '')
            : `${req.protocol}://${req.get('host')}`;
        const redirectUrl = `${origin}/payment/return?paymentId=${internalId}`;
        const notificationUrl = `${origin}/api/payments/btcpay/webhook`;

        const invoice = await bitcart.createInvoice({
            amount:      feeAmount,
            currency:    feeCurrency,
            metadata:    {
                internalPaymentId:   internalId,
                username:            String(req.body.username || '').slice(0, 60) || 'anonymous',
                withdrawalRequestId: req.body.withdrawalRequestId || null,
                source:              'winvest-withdrawal',
                ip:                  req.ip
            },
            redirectUrl,
            notificationUrl
        });

        const expiresAt = invoice.expiration_date
            ? new Date(invoice.expiration_date)
            : new Date(Date.now() + (15 * 60 * 1000)); // Bitcart default 15 minutes

        const record = await BtcPayment.create({
            paymentId:              internalId,
            userWallet:             null,
            withdrawalRequestId:    req.body.withdrawalRequestId || null,
            btcpayInvoiceId:        invoice.id,
            btcpayStoreId:          invoice.store_id || process.env.BITCART_STORE_ID,
            invoiceStatus:          'awaiting_payment',
            baseAmount:             feeAmount,
            baseCurrency:           feeCurrency,
            checkoutLink:           invoice.checkout_url || `${process.env.BITCART_URL}/admin/i/${invoice.id}`,
            expiresAt,
            webhookIdempotencyKeys: JSON.stringify([])
        });

        // Fetch BTC address/amount immediately (best-effort)
        try {
            const methods = await bitcart.getInvoicePaymentMethods(invoice.id);
            if (Array.isArray(methods) && methods.length > 0) {
                // Bitcart payment methods structure: payments array with address, amount, etc.
                const btcMethod = methods.find(m => m.currency?.toUpperCase() === 'BTC');
                if (btcMethod) {
                    await record.update({
                        btcAmount:      btcMethod.amount      ? parseFloat(btcMethod.amount)   : null,
                        paymentAddress: btcMethod.payment_address || btcMethod.address        || null,
                        exchangeRate:   btcMethod.rate        ? parseFloat(btcMethod.rate)     : null
                    });
                }
            }
        } catch (_) { /* non-fatal */ }

        return res.json({
            success:      true,
            paymentId:    internalId,
            checkoutLink: invoice.checkout_url || `${process.env.BITCART_URL}/admin/i/${invoice.id}`,
            invoiceId:    invoice.id,
            expiresAt:    expiresAt.toISOString(),
            amount:       feeAmount,
            currency:     feeCurrency
        });

    } catch (err) {
        if (err.status === 503) {
            return res.status(503).json({ success: false, message: 'Bitcoin payment gateway is temporarily unavailable.' });
        }
        return res.status(500).json({ success: false, message: 'Failed to create payment invoice.' });
    }
});

// ─── GET /api/payments/btcpay/:paymentId/status ───────────────────────────────
router.get('/:paymentId/status', async (req, res) => {
    try {
        // Validate UUID format to prevent DB noise
        if (!/^[0-9a-f-]{36}$/i.test(req.params.paymentId)) {
            return res.status(400).json({ success: false, message: 'Invalid payment ID.' });
        }

        const record = await BtcPayment.findByPk(req.params.paymentId);
        if (!record) return res.status(404).json({ success: false, message: 'Payment not found.' });

        // Reconcile with Bitcart if still open
        const openStatuses = ['awaiting_payment', 'payment_detected', 'payment_processing'];
        if (record.btcpayInvoiceId && openStatuses.includes(record.invoiceStatus)) {
            try {
                const invoice   = await bitcart.getInvoice(record.btcpayInvoiceId);
                const newStatus = bitcart.mapBitcartStatus(invoice.status);
                if (newStatus !== record.invoiceStatus) {
                    await record.update({ invoiceStatus: newStatus, lastWebhookAt: new Date() });
                    record.invoiceStatus = newStatus;
                }
            } catch (_) { /* silent */ }
        }

        return res.json({
            success: true,
            payment: {
                paymentId:         record.paymentId,
                invoiceStatus:     record.invoiceStatus,
                btcAmount:         record.btcAmount,
                btcReceived:       record.btcReceived,
                btcpayInvoiceId:   record.btcpayInvoiceId,
                paymentAddress:    record.paymentAddress,
                checkoutLink:      record.checkoutLink,
                expiresAt:         record.expiresAt,
                settledAt:         record.settledAt,
                baseAmount:        record.baseAmount,
                baseCurrency:      record.baseCurrency,
                confirmationCount: record.confirmationCount
            }
        });

    } catch (err) {
        return res.status(500).json({ success: false, message: 'Failed to get payment status.' });
    }
});

// ─── GET /payment/return?paymentId=... ────────────────────────────────────────
// Bitcart redirects the user here after checkout
router.get('/return', async (req, res) => {
    const paymentId = req.query.paymentId;
    if (!paymentId || !/^[0-9a-f-]{36}$/i.test(paymentId)) {
        return res.redirect('/login');
    }

    try {
        const record = await BtcPayment.findByPk(paymentId);
        if (!record) return res.redirect('/login');

        if (record.btcpayInvoiceId) {
            try {
                const invoice   = await bitcart.getInvoice(record.btcpayInvoiceId);
                const newStatus = bitcart.mapBitcartStatus(invoice.status);
                if (newStatus !== record.invoiceStatus) {
                    await record.update({ invoiceStatus: newStatus });
                    record.invoiceStatus = newStatus;
                }
            } catch (_) { /* silent */ }
        }

        return res.redirect(`/login?paymentId=${encodeURIComponent(record.paymentId)}&status=${encodeURIComponent(record.invoiceStatus)}`);

    } catch (_) {
        return res.redirect('/login');
    }
});

// ─── POST /api/payments/btcpay/webhook ───────────────────────────────────────
// Raw body required for HMAC-SHA256 signature verification
router.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    const sigHeader = req.headers['x-bitcart-signature'] || '';
    const rawBody   = req.body;

    if (!bitcart.verifyWebhookSignature(rawBody, sigHeader)) {
        return res.status(401).json({ error: 'Invalid signature' });
    }

    let event;
    try {
        event = JSON.parse(rawBody.toString('utf8'));
    } catch {
        return res.status(400).json({ error: 'Invalid JSON' });
    }

    // Acknowledge before processing
    res.status(200).json({ received: true });

    setImmediate(() => processWebhookEvent(event).catch(() => {}));
});

async function processWebhookEvent(event) {
    // Bitcart webhook structure: { id, status, ... }
    const { id: invoiceId, status, tx_hashes, exception_status } = event;
    if (!invoiceId) return;

    const record = await BtcPayment.findOne({ where: { btcpayInvoiceId: invoiceId } });
    if (!record) return;

    // Idempotency guard using invoice ID + status combination
    const idempotencyKey = `${invoiceId}-${status}`;
    const processed = JSON.parse(record.webhookIdempotencyKeys || '[]');
    if (processed.includes(idempotencyKey)) return;
    processed.push(idempotencyKey);
    if (processed.length > 50) processed.shift();
    
    const updates = { 
        lastWebhookAt: new Date(),
        webhookIdempotencyKeys: JSON.stringify(processed)
    };

    // Map Bitcart status to our internal status
    updates.invoiceStatus = bitcart.mapBitcartStatus(status);

    // Handle settled/complete invoices
    if (status === 'complete') {
        updates.settledAt = new Date();
    }

    // Store transaction hashes if available
    if (tx_hashes && Array.isArray(tx_hashes) && tx_hashes.length > 0) {
        updates.transactionIds = JSON.stringify(tx_hashes);
    }

    // Enrich with payment method details
    try {
        const methods = await bitcart.getInvoicePaymentMethods(invoiceId);
        if (Array.isArray(methods) && methods.length > 0) {
            const btcMethod = methods.find(m => m.currency?.toUpperCase() === 'BTC');
            if (btcMethod) {
                if (btcMethod.amount && !record.btcAmount) updates.btcAmount = parseFloat(btcMethod.amount);
                if (btcMethod.payment_address && !record.paymentAddress) updates.paymentAddress = btcMethod.payment_address;
                if (btcMethod.rate) updates.exchangeRate = parseFloat(btcMethod.rate);
                if (btcMethod.received) updates.btcReceived = parseFloat(btcMethod.received);
            }
        }
    } catch (_) { /* non-fatal */ }

    await record.update(updates);
}

module.exports = router;
