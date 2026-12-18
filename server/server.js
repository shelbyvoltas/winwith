const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const { connectDatabase } = require('./config/database');
const { getRedisClient } = require('./config/redis');
const btcpayRoutes = require('./routes/btcpay.routes');
const userRoutes = require('./routes/user.routes');
const adminRoutes = require('./routes/admin.routes');
const claimRoutes = require('./routes/claim.routes');
const referralRoutes = require('./routes/referral.routes');
const authRoutes = require('./routes/auth.routes');
const relayerRoutes = require('./routes/relayer.routes');
const paymentRoutes = require('./routes/payment.routes');
const { startEventIndexer } = require('./utils/event-indexer');
const { startScheduler } = require('./utils/scheduler');

const app = express();

// ─── Startup Validation ───────────────────────────────────
// Fail fast if critical env vars are missing in production
const REQUIRED_ENV = ['JWT_SECRET', 'DB_PASS', 'ADMIN_USERNAME', 'ADMIN_PASSWORD'];
if (process.env.NODE_ENV === 'production') {
    const missing = REQUIRED_ENV.filter(k => !process.env[k]);
    if (missing.length > 0) {
        console.error('[STARTUP] Missing required env vars:', missing.join(', '));
        process.exit(1);
    }
}

// Even in development, warn about weak secrets
if (process.env.JWT_SECRET && process.env.JWT_SECRET.length < 32) {
}

// Trust first proxy (NGINX) — required for express-rate-limit behind a reverse proxy
app.set('trust proxy', 1);

// ─── Security Middleware ──────────────────────────────────
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: [
                "'self'",
                "'unsafe-inline'",  // Required for inline Web3 scripts
                "https://cdn.jsdelivr.net",
                "https://unpkg.com",
                "https://cdnjs.cloudflare.com",
                "https://code.jquery.com",
                "https://static.cloudflareinsights.com",
            ],
            scriptSrcAttr: ["'unsafe-inline'"],  // Required for onclick= handlers in admin panel
            styleSrc: [
                "'self'",
                "'unsafe-inline'",
                "https://fonts.googleapis.com",
            ],
            fontSrc: ["'self'", "https://fonts.gstatic.com"],
            connectSrc: [
                "'self'",
                "https://bsc-dataseed1.binance.org",
                "https://bsc-dataseed2.binance.org",
                "https://bsc-dataseed3.binance.org",
                "https://bsc-dataseed4.binance.org",
                "https://data-seed-prebsc-1-s1.binance.org:8545",
                "https://cdn.jsdelivr.net",  // Source maps
                "https://api.coingecko.com",
                "wss://*.walletconnect.org",  // WalletConnect relay
                "wss://*.walletconnect.com",
                "wss://*.bridge.walletconnect.org",
                "https://*.walletconnect.org",
                "https://*.walletconnect.com",
                "https://explorer-api.walletconnect.com",
                "https://pulse.walletconnect.org",
                "https://api.web3modal.org",
                "https://api.web3modal.com",
                "https://cloudflareinsights.com",
                "https://*.btcpayserver.org",
            ],
            imgSrc: ["'self'", "data:", "blob:", "https:"],
            frameSrc: ["'self'", "https://www.youtube-nocookie.com", "https://player.vimeo.com", process.env.BTCPAY_URL || ''].filter(Boolean),
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            upgradeInsecureRequests: null,
        },
    },
}));

// ─── CORS — Restrict to allowed origins from .env ────────
const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000')
    .split(',')
    .map(o => o.trim())
    .filter(Boolean);

app.use(cors((req, callback) => {
    const origin = req.headers.origin;
    const host = req.get('host');
    let isAllowed = false;

    if (!origin) {
        // No origin header (same-origin request or tools like curl)
        isAllowed = true;
    } else if (allowedOrigins.includes(origin)) {
        // Exact match in allowed origins list
        isAllowed = true;
    } else if (allowedOrigins.some(allowed => {
        // Check for wildcard patterns like https://*.trycloudflare.com
        if (allowed.includes('*')) {
            const pattern = allowed.replace(/\./g, '\\.').replace(/\*/g, '.*');
            return new RegExp(`^${pattern}$`).test(origin);
        }
        return false;
    })) {
        // Matched wildcard pattern
        isAllowed = true;
    } else if (process.env.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        // Development localhost access
        isAllowed = true;
    } else if (host) {
        // Check if origin matches the host header
        try {
            if (new URL(origin).host === host) {
                isAllowed = true;
            }
        } catch {
            isAllowed = false;
        }
    }

    callback(null, {
        origin: isAllowed,
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'DELETE'],
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Admin-Wallet'],
        maxAge: 86400, // Cache preflight for 24 hours
    });
}));

// ─── Anti-Cache — prevent stale HTML via tunnels/CDNs ──
app.use((req, res, next) => {
    // Skip caching overrides for API and hashed static assets
    if (req.path.startsWith('/api') || req.path.startsWith('/assets')) return next();
    res.set({
        'Cache-Control': 'no-cache, no-store, must-revalidate, max-age=0',
        'Pragma': 'no-cache',
        'Expires': '0',
        'Surrogate-Control': 'no-store',
        'CDN-Cache-Control': 'no-store',
        'Cloudflare-CDN-Cache-Control': 'no-store'
    });
    next();
});

// ─── Rate Limiting ────────────────────────────────────────
const apiLimiter = rateLimit({
    windowMs: 1 * 60 * 1000,  // 1 minute window
    max: 1500,                 // 1500 req/min (~25 TPS)
    message: { success: false, message: 'Too many requests, please try again later.' },
    standardHeaders: true,
    legacyHeaders: false
});

const adminLimiter = rateLimit({
    windowMs: 1 * 60 * 1000,  // 1 minute window
    max: 60,                   // 60 req/min — hardened admin rate limit
    message: { success: false, message: 'Too many admin requests.' },
    standardHeaders: true,
    legacyHeaders: false
});

app.use('/api/admin', adminLimiter);
app.use('/api', apiLimiter);

// Body Parsing
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true, limit: '10kb' }));

// ─── Block Sensitive Files ────────────────────────────────
// Instead of serving the entire project root, we serve only specific safe files
// This replaces the old pattern of express.static(projectRoot) + blocklist

// (Static file middleware and API routes moved to later section for proper ordering)

// ─── CoinGecko Proxy — Whitelisted paths only ────────────
const ALLOWED_COINGECKO_PATHS = [
    'simple/price',
    'simple/supported_vs_currencies',
    'coins/markets',
    'coins/list',
    'global',
];

app.get('/api/crypto/*', async (req, res) => {
    try {
        const subpath = req.params[0];

        // Sanitize: remove path traversal attempts
        const safePath = subpath.replace(/\.\./g, '').replace(/\/\//g, '/');

        // Whitelist check
        const isAllowed = ALLOWED_COINGECKO_PATHS.some(p => safePath.startsWith(p));
        if (!isAllowed) {
            return res.status(400).json({ error: 'Invalid crypto endpoint' });
        }

        const url = `https://api.coingecko.com/api/v3/${safePath}`;
        const queryString = new URLSearchParams(req.query).toString();
        const fullUrl = queryString ? `${url}?${queryString}` : url;

        const response = await fetch(fullUrl, {
            headers: { 'Accept': 'application/json' },
            signal: AbortSignal.timeout(10000), // 10s timeout
        });
        const data = await response.json();
        res.json(data);
    } catch (error) {
        res.status(502).json({ error: 'Failed to fetch crypto data' });
    }
});

// Health Check — minimal response (no timestamp leak)
app.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok' });
});

// ─── Safe Static File Serving ─────────────────────────────
const projectRoot = path.join(__dirname, '..');
const distDir = path.join(projectRoot, 'dist');
const publicDir = path.join(projectRoot, 'public');
const winvestDir = path.join(projectRoot, 'Winvest');
const winvestMainHtml = path.join(winvestDir, 'Winvest _ AI-Powered Bitcoin Investment Platform.html');
const winvestAssetsDir = path.join(winvestDir, 'Winvest _ AI-Powered Bitcoin Investment Platform_files');
const winvestLoginDir = path.join(winvestDir, 'login');
const winvestLoginHtml = path.join(winvestLoginDir, 'login.html');
const winvestLoginAssetsDir = path.join(winvestLoginDir, 'login_files');

// Serve public static assets (images, icons)
app.use(express.static(publicDir, {
    maxAge: '1d',
    dotfiles: 'deny'
}));

// Serve Winvest frontend assets (without exposing directory listings or trailing-slash 301s on /login)
const fs = require('fs');
const setWinvestAssetHeaders = (res, filePath) => {
    const base = path.basename(filePath).toLowerCase();
    if (base.startsWith('css2') || base.endsWith('.css')) {
        res.setHeader('Content-Type', 'text/css; charset=utf-8');
    } else if (base.endsWith('.js') || base.endsWith('.download')) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    } else if (base.endsWith('.svg')) {
        res.setHeader('Content-Type', 'image/svg+xml');
    } else if (base.endsWith('.webp')) {
        res.setHeader('Content-Type', 'image/webp');
    } else if (base.endsWith('.woff2')) {
        res.setHeader('Content-Type', 'font/woff2');
    }
};
const winvestStaticOpts = {
    maxAge: '0',
    etag: false,
    lastModified: false,
    dotfiles: 'deny',
    index: false,  // Don't serve index.html
    setHeaders: (res, filePath) => {
        setWinvestAssetHeaders(res, filePath);
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
    }
};

// Serve login_files BEFORE any other routes
if (fs.existsSync(winvestLoginAssetsDir)) {
    app.use('/login_files', express.static(winvestLoginAssetsDir, winvestStaticOpts));
    app.use('/login/login_files', express.static(winvestLoginAssetsDir, winvestStaticOpts));
} else {
    // Static dir missing — log once at startup only
    process.nextTick(() => console.warn('[STARTUP] Login assets directory not found:', winvestLoginAssetsDir));
}

// Serve main Winvest assets
if (fs.existsSync(winvestAssetsDir)) {
    const winvestAssetsStatic = express.static(winvestAssetsDir, winvestStaticOpts);
    app.use([
        '/Winvest _ AI-Powered Bitcoin Investment Platform_files',
        '/Winvest%20_%20AI-Powered%20Bitcoin%20Investment%20Platform_files'
    ], winvestAssetsStatic);
    app.use('/images/flags', winvestAssetsStatic);
}

// Serve built React assets if dist exists
if (fs.existsSync(distDir)) {
    const assetsDir = path.join(distDir, 'assets');
    if (fs.existsSync(assetsDir)) {
        app.use('/assets', express.static(assetsDir, {
            maxAge: '1y',
            immutable: true,
            dotfiles: 'deny'
        }));
    }
    app.use(express.static(distDir, {
        index: false,
        maxAge: '1h',
        dotfiles: 'deny'
    }));
}

// NOW add API routes and pages
// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/claims', claimRoutes);
app.use('/api/referrals', referralRoutes);
app.use('/api/relayer', relayerRoutes);
app.use('/api/payment', paymentRoutes);
app.use('/api/payments/btcpay', btcpayRoutes);

// BTCPay return URL — user lands here after checkout
app.get('/payment/return', (req, res, next) => {
    // Delegate to btcpay route handler which reconciles and redirects to /login
    req.url = '/return' + (req.url.includes('?') ? req.url.substring(req.url.indexOf('?') - 1) : '?' + new URLSearchParams(req.query).toString());
    btcpayRoutes(req, res, next);
});

// Serve Winvest main landing page at /
app.get(['/', '/index.html'], (req, res) => {
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    if (fs.existsSync(winvestMainHtml)) {
        return res.sendFile(winvestMainHtml);
    }
    const indexPath = fs.existsSync(path.join(distDir, 'index.html'))
        ? path.join(distDir, 'index.html')
        : path.join(projectRoot, 'index.html');
    res.sendFile(indexPath);
});

// Serve Winvest login.html at /login (no external redirects, no trailing-slash conflict)
app.get(['/login', '/login/', '/login.html', '/account/login'], (req, res) => {
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    if (fs.existsSync(winvestLoginHtml)) {
        return res.sendFile(winvestLoginHtml);
    }
    return res.status(404).send('Login page not found');
});

// Serve React SPA Entry point (Admin Panel)
// /admin and /admin/ redirect to login; /admin/login and /admin/payments served by admin.routes.js
app.get(['/admin', '/admin/'], (req, res) => {
    res.redirect('/admin/login');
});

// Block legacy static admin HTML/PHP files if requested directly
app.use(['/admin.html', '/admin.php'], (req, res) => {
    res.status(403).json({ success: false, message: 'Forbidden' });
});

// Return proper 404 for missing static asset paths instead of falling back to HTML
// IMPORTANT: This MUST come AFTER all static file middleware, not before
app.use((req, res, next) => {
    // Only intercept requests to known static directories that don't exist
    if (req.path.startsWith('/login_files') || 
        req.path.startsWith('/login/login_files') ||
        req.path.startsWith('/images') ||
        req.path.startsWith('/assets')) {
        // Check if file actually exists before returning 404
        // If it's a real file, the express.static middleware already handled it
        // If we reach here, it's a request for a non-existent file
        return res.status(404).json({ success: false, message: 'Asset not found' });
    }
    next();
});

// Fallback — keep visitors on the configured domain (serve main page, never redirect externally)
app.use((req, res, next) => {
    if (!req.path.startsWith('/api') && !req.path.startsWith('/health')) {
        if (fs.existsSync(winvestMainHtml)) {
            return res.sendFile(winvestMainHtml);
        }
        const indexPath = fs.existsSync(path.join(distDir, 'index.html'))
            ? path.join(distDir, 'index.html')
            : path.join(projectRoot, 'index.html');
        return res.sendFile(indexPath);
    }
    next();
});

// ─── Global Error Handler ─────────────────────────────────
app.use((err, req, res, next) => {
    const isProduction = process.env.NODE_ENV === 'production';
    res.status(500).json({
        success: false,
        message: 'Internal Server Error',
        // Only expose error details in development
        ...(isProduction ? {} : { error: err.message }),
    });
});

// ─── Database Connection and Server Start ─────────────────
const PORT = process.env.PORT || 3000;

const startServer = async () => {
    try {
        console.log(`[STARTUP] Starting server on port ${PORT}...`);
        console.log(`[STARTUP] DB: ${process.env.DB_USER}@${process.env.DB_HOST}:${process.env.DB_PORT}/${process.env.DB_NAME}`);
        
        // Connect to PostgreSQL
        await connectDatabase();
        console.log('[STARTUP] ✓ PostgreSQL connected and synced');

        // Initialize Redis
        try {
            getRedisClient();
            console.log('[STARTUP] ✓ Redis connected');
        } catch (err) {
            console.warn('[STARTUP] ⚠ Redis unavailable, using in-memory fallback:', err.message);
        }

        // Start background services
        try {
            startEventIndexer();
            console.log('[STARTUP] ✓ Event indexer started');
        } catch (err) {
            console.warn('[STARTUP] ⚠ Event indexer failed to start:', err.message);
        }

        try {
            startScheduler();
            console.log('[STARTUP] ✓ Scheduler started');
        } catch (err) {
            console.warn('[STARTUP] ⚠ Scheduler failed to start:', err.message);
        }

        // Start payment monitor
        try {
            if (process.env.PAYMENT_GATEWAY_ADDRESS && process.env.VAULT_ADDRESS && process.env.RELAYER_PRIVATE_KEY) {
                const { getPaymentMonitor } = require('./services/payment-monitor.service');
                const monitor = getPaymentMonitor();
                monitor.startMonitoring();
                console.log('[STARTUP] ✓ Payment monitor started');
            } else {
                console.log('[STARTUP] ⓘ Payment monitor skipped (missing config: PAYMENT_GATEWAY_ADDRESS, VAULT_ADDRESS, or RELAYER_PRIVATE_KEY)');
            }
        } catch (err) {
            console.warn('[STARTUP] ⚠ Payment monitor failed to start:', err.message);
        }

        // Trigger initial balance synchronization on startup
        try {
            const { refreshAllBalances } = require('./utils/balance-fetcher');
            refreshAllBalances().catch(err => console.warn('[STARTUP] Balance sync notice:', err.message));
        } catch (err) {
            console.warn('[STARTUP] Could not trigger initial balance sync:', err.message);
        }

        app.listen(PORT, () => {
            console.log(`[STARTUP] 🚀 Server running at http://localhost:${PORT}`);
        });
    } catch (error) {
        console.error('[STARTUP] ✗ Fatal startup error:', error.message);
        console.error(error.stack);
        process.exit(1);
    }
};

startServer();

// ─── Graceful Shutdown ────────────────────────────────────
const shutdown = async (signal) => {
    console.log(`[SHUTDOWN] Received ${signal}, shutting down gracefully...`);
    try {
        const { sequelize } = require('./config/database');
        await sequelize.close();
        console.log('[SHUTDOWN] Database connections closed');
    } catch (err) {
        console.error('[SHUTDOWN] Error closing database:', err.message);
    }
    try {
        const { getRedisClient } = require('./config/redis');
        const redis = getRedisClient();
        if (redis) await redis.quit();
        console.log('[SHUTDOWN] Redis connection closed');
    } catch (err) {
        // Redis may not be available
    }
    process.exit(0);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
