'use strict';

const express = require('express');
const path    = require('path');
const jwt     = require('jsonwebtoken');
const crypto  = require('crypto');

const router  = express.Router();

// ─── Token verification middleware ───────────────────────────────────────────
function verifyAdminToken(req, res, next) {
    try {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ success: false, message: 'Authentication required.' });
        }
        const token     = authHeader.substring(7);
        const jwtSecret = process.env.JWT_SECRET;
        if (!jwtSecret) return res.status(500).json({ success: false, message: 'Server misconfiguration.' });

        const decoded = jwt.verify(token, jwtSecret);
        if (decoded.role !== 'superadmin') {
            return res.status(403).json({ success: false, message: 'Admin privileges required.' });
        }
        req.admin = decoded;
        next();
    } catch {
        res.status(401).json({ success: false, message: 'Invalid or expired session. Please log in again.' });
    }
}

// ─── POST /api/admin/login ────────────────────────────────────────────────────
router.post('/login', async (req, res) => {
    try {
        const { username, password } = req.body || {};
        if (!username || !password) {
            return res.status(400).json({ success: false, message: 'Username and password required.' });
        }

        const adminUsername = process.env.ADMIN_USERNAME;
        const adminPassword = process.env.ADMIN_PASSWORD;
        if (!adminUsername || !adminPassword) {
            return res.status(500).json({ success: false, message: 'Server misconfiguration.' });
        }

        // Constant-time comparison + fixed delay to prevent timing attacks
        const usernameMatch = crypto.timingSafeEqual(
            Buffer.from(username.padEnd(50)), Buffer.from(adminUsername.padEnd(50))
        );
        const passwordMatch = crypto.timingSafeEqual(
            Buffer.from(password.padEnd(100)), Buffer.from(adminPassword.padEnd(100))
        );

        await new Promise(r => setTimeout(r, 120)); // fixed delay regardless of result

        if (!usernameMatch || !passwordMatch) {
            return res.status(401).json({ success: false, message: 'Invalid credentials.' });
        }

        const jwtSecret = process.env.JWT_SECRET;
        if (!jwtSecret) return res.status(500).json({ success: false, message: 'Server misconfiguration.' });

        const token = jwt.sign(
            { adminUsername: username, role: 'superadmin', jti: crypto.randomUUID() },
            jwtSecret,
            { expiresIn: '12h' }
        );

        return res.json({ success: true, token, expiresIn: '12h' });

    } catch {
        return res.status(500).json({ success: false, message: 'Login failed.' });
    }
});

// ─── GET /admin/login  (HTML page) ───────────────────────────────────────────
router.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, '../../Winvest/admin/login.html'));
});

// ─── GET /admin  and  /admin/payments  (HTML panel — requires valid JWT) ─────
function serveAdminPanel(req, res) {
    const raw   = req.headers.authorization || '';
    const token = raw.startsWith('Bearer ') ? raw.substring(7) : req.query.token || '';
    if (!token) return res.redirect('/admin/login');
    try {
        jwt.verify(token, process.env.JWT_SECRET || '');
        res.sendFile(path.join(__dirname, '../../Winvest/admin/index.html'));
    } catch {
        res.redirect('/admin/login');
    }
}
router.get('/payments', serveAdminPanel);

// ─── GET /api/admin/btcpayments  (main data endpoint) ────────────────────────
router.get('/btcpayments', verifyAdminToken, async (req, res) => {
    try {
        const { BtcPayment } = require('../config/database');
        const { Op }         = require('sequelize');

        const filter = req.query.filter || 'all';

        // Build WHERE clause for the list
        let where = {};
        if (filter === 'paid') {
            where.invoiceStatus = 'payment_confirmed';
        } else if (filter === 'pending') {
            where.invoiceStatus = { [Op.in]: ['awaiting_payment', 'payment_detected'] };
        } else if (filter === 'processing') {
            where.invoiceStatus = 'payment_processing';
        } else if (filter === 'expired') {
            where.invoiceStatus = { [Op.in]: ['invoice_expired', 'payment_invalid', 'partially_paid'] };
        } else if (filter === 'review') {
            where.invoiceStatus = { [Op.in]: ['partially_paid', 'payment_invalid', 'payment_refund_pending'] };
        }
        // 'all' → no filter

        const payments = await BtcPayment.findAll({
            where,
            order: [['createdAt', 'DESC']],
            limit: 500
        });

        // Metrics — always computed over ALL records for the stat cards
        const all = await BtcPayment.findAll({
            attributes: ['invoiceStatus', 'baseAmount', 'baseCurrency', 'btcReceived'],
            raw: true
        });

        const confirmed   = all.filter(p => p.invoiceStatus === 'payment_confirmed');
        const pending     = all.filter(p => ['awaiting_payment', 'payment_detected'].includes(p.invoiceStatus));
        const processing  = all.filter(p => p.invoiceStatus === 'payment_processing');
        const expired     = all.filter(p => ['invoice_expired', 'payment_invalid'].includes(p.invoiceStatus));

        const totalBtc = confirmed.reduce((s, p) => s + parseFloat(p.btcReceived || 0), 0);
        // USD total: baseAmount for confirmed records (fee charged in USD)
        const totalUsd = confirmed.reduce((s, p) => s + parseFloat(p.baseAmount || 0), 0);

        const metrics = {
            confirmed:    confirmed.length,
            pending:      pending.length,
            processing:   processing.length,
            expired:      expired.length,
            invalid:      all.filter(p => p.invoiceStatus === 'payment_invalid').length,
            total_btc:    totalBtc.toFixed(8),
            total_usd:    totalUsd.toFixed(2)
        };

        return res.json({ success: true, payments, metrics });

    } catch {
        return res.status(500).json({ success: false, message: 'Failed to fetch payment records.' });
    }
});

// ─── GET /api/admin/health  (quick system status check) ──────────────────────
router.get('/health', verifyAdminToken, async (req, res) => {
    try {
        const { sequelize } = require('../config/database');
        const { redisHealthCheck } = require('../config/redis');
        const bitcart = require('../services/bitcart.service');

        const [dbOk, redisOk, bitcartStatus] = await Promise.allSettled([
            sequelize.query('SELECT 1').then(() => true),
            redisHealthCheck(),
            bitcart.healthCheck()
        ]);

        return res.json({
            success: true,
            status: {
                database:  dbOk.value    === true  ? 'ok' : 'error',
                redis:     redisOk.value === true  ? 'ok' : 'error',
                bitcart:   bitcartStatus.value && bitcartStatus.value.healthy ? 'ok' : 'not_configured',
                bitcartStore: bitcartStatus.value ? bitcartStatus.value.storeName : null
            }
        });
    } catch {
        return res.status(500).json({ success: false, message: 'Health check failed.' });
    }
});

module.exports = router;
