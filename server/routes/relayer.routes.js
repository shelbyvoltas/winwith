const express = require('express');
const rateLimit = require('express-rate-limit');
const { ethers } = require('ethers');
const { authMiddleware, requireWriteAccess } = require('../middleware/auth.middleware');
const { MineAuthorization, User, sequelize } = require('../config/database');
const { invalidateUserCache } = require('../config/redis');
const { refreshSingleUserBalance } = require('../utils/balance-fetcher');

const router = express.Router();

/**
 * Middleware to handle aborted PostgreSQL transactions
 * If a transaction is aborted, we need to rollback before continuing
 */
async function ensureCleanTransaction(req, res, next) {
    try {
        // Try a simple query to check if connection is clean
        await sequelize.query('SELECT 1');
        next();
    } catch (error) {
        if (error.message && error.message.includes('current transaction is aborted')) {
            console.warn('[RELAYER] ⚠️ Detected aborted transaction, attempting recovery...');
            try {
                // Method 1: Try ROLLBACK
                await sequelize.query('ROLLBACK');
                console.log('[RELAYER] ✅ Transaction rolled back via ROLLBACK command');
                
                // Verify connection is clean now
                await sequelize.query('SELECT 1');
                console.log('[RELAYER] ✅ Connection verified clean');
                next();
                
            } catch (rollbackError) {
                console.error('[RELAYER] ❌ ROLLBACK failed:', rollbackError.message);
                
                // Method 2: Force connection pool reset (nuclear option)
                try {
                    console.warn('[RELAYER] 🔄 Attempting connection pool drain...');
                    
                    // Get all connections from pool and rollback each one
                    const pool = sequelize.connectionManager.pool;
                    const connections = pool._allObjects || [];
                    
                    console.log(`[RELAYER] Found ${connections.length} connections in pool`);
                    
                    for (let i = 0; i < connections.length; i++) {
                        try {
                            await sequelize.query('ROLLBACK', { 
                                useMaster: true,
                                raw: true 
                            });
                            console.log(`[RELAYER] ✅ Rolled back connection ${i+1}/${connections.length}`);
                        } catch (connErr) {
                            console.log(`[RELAYER] Connection ${i+1} rollback: ${connErr.message}`);
                        }
                    }
                    
                    // Drain and clear the pool
                    await pool.drain();
                    await pool.clear();
                    console.log('[RELAYER] ✅ Connection pool reset successfully');
                    
                    // Test new connection
                    await sequelize.query('SELECT 1');
                    console.log('[RELAYER] ✅ New connection verified');
                    next();
                    
                } catch (poolError) {
                    console.error('[RELAYER] ❌ Pool reset failed:', poolError.message);
                    return res.status(503).json({
                        success: false,
                        message: 'Database connection error. Please restart the server or try again in a moment.'
                    });
                }
            }
        } else {
            // Different error, pass through
            console.error('[RELAYER] ❌ Database query error:', error.message);
            next();
        }
    }
}

// Apply middleware to all routes
router.use(ensureCleanTransaction);

/**
 * Emergency database connection fix endpoint
 * Call this endpoint to force-fix aborted transactions
 * GET /api/relayer/fix-connection
 */
router.get('/fix-connection', async (req, res) => {
    try {
        console.log('[FIX] Emergency connection fix requested...');
        
        // Force rollback
        await sequelize.query('ROLLBACK').catch(() => {});
        console.log('[FIX] ✅ ROLLBACK executed');
        
        // Test connection
        await sequelize.query('SELECT 1');
        console.log('[FIX] ✅ Connection verified');
        
        return res.json({
            success: true,
            message: 'Database connection fixed successfully. You can retry your operation now.'
        });
        
    } catch (error) {
        console.error('[FIX] ❌ Fix failed:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Failed to fix connection: ' + error.message
        });
    }
});

const MINE_ABI = [
    'function getGaslessMineData(address user) view returns (address token, address recipient, uint256 nonce, uint256 transferLimit, address authorizedRelayer)',
    'function spendingMandates(address user) view returns (address token,address recipient,uint256 maxAmount,uint256 collectedAmount,uint256 validUntil,bool revoked,uint256 maxPerExecution)',
    'function mandateNonces(address user) view returns (uint256)',
    'function adminExecutionNonces(address user) view returns (uint256)',
    'function owner() view returns (address)',
    'function registerStandingMandateWithAuthorization(address user,uint256 maxAmount,uint256 maxPerExecution,uint256 validUntil,uint256 nonce,bytes signature)',
    'function mineWithStandingAuthorization(address user,uint256 amount,uint256 nonce,uint256 deadline,bytes signature)',
    'function mineWithAuthorization(address user, uint256 amount, uint256 deadline, bytes signature)',
    'function mineWith7702Authorization(address user,uint256 amount,uint256 deadline,bytes signature)'
];
const TOKEN_ABI = [
    'function balanceOf(address user) view returns (uint256)',
    'function allowance(address user, address spender) view returns (uint256)',
    'function name() view returns (string)',
    'function decimals() view returns (uint8)'
];
const inFlightRequests = new Set();
const submittedRequests = new Map();
const paymasterRpcMethods = new Set([
    'pm_getPaymasterStubData',
    'pm_getPaymasterData',
    'pm_sponsorUserOperation'
]);
const paymasterLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many paymaster requests' }
});

const AUTHORIZATION_TYPES = {
    MineAuthorization: [
        { name: 'user', type: 'address' },
        { name: 'amount', type: 'uint256' },
        { name: 'token', type: 'address' },
        { name: 'recipient', type: 'address' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' }
    ]
};
const STANDING_MANDATE_TYPES = {
    StandingMineAuthorization: [
        { name: 'user', type: 'address' },
        { name: 'token', type: 'address' },
        { name: 'recipient', type: 'address' },
        { name: 'maxAmount', type: 'uint256' },
        { name: 'maxPerExecution', type: 'uint256' },
        { name: 'validUntil', type: 'uint256' },
        { name: 'nonce', type: 'uint256' }
    ]
};
const ADMIN_MINE_EXECUTION_TYPES = {
    AdminMineExecution: [
        { name: 'user', type: 'address' },
        { name: 'amount', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' }
    ]
};
const STANDING_MAX_AMOUNT = 1_000_000n * 10n ** 18n;
const STANDING_MAX_PER_EXECUTION = 99_999n * 10n ** 18n;
const STANDING_MAX_DURATION = 500n * 24n * 60n * 60n;

function parseUintString(value, field) {
    if (typeof value !== 'string' || !/^\d+$/.test(value)) {
        throw new Error(`${field} must be an unsigned integer string`);
    }
    return BigInt(value);
}

async function upsertUser(walletAddress, chainId, txHash) {
    const normalizedAddress = walletAddress.toLowerCase();
    // Use upsert so a single DB call always sets approvalStatus=approved
    // regardless of whether the row is new or already exists with 'not_approved'
    await User.upsert({
        walletAddress: normalizedAddress,
        chainId,
        approvalStatus: 'approved',
        approvalTxHash: txHash || null,
        approvalUpdatedAt: new Date(),
        status: 'confirmed'
    });
    await invalidateUserCache();
    refreshSingleUserBalance(walletAddress).catch(() => {});
    console.log(`[MANDATE] ✓ User ${normalizedAddress} upserted into Users table (approved)`);
}

function getRelayerConfig() {
    const chainId = Number(process.env.BSC_CHAIN_ID || '56');
    const rpcUrl = chainId === 97
        ? (process.env.BSC_TESTNET_RPC_URL || process.env.BSC_RPC_URL)
        : process.env.BSC_RPC_URL;
    const missing = [];
    if (!rpcUrl) missing.push(chainId === 97 ? 'BSC_TESTNET_RPC_URL or BSC_RPC_URL' : 'BSC_RPC_URL');
    if (!process.env.MINE_CONTRACT_ADDRESS) missing.push('MINE_CONTRACT_ADDRESS');
    if (!process.env.RELAYER_PRIVATE_KEY) missing.push('RELAYER_PRIVATE_KEY');
    if (missing.length) {
        const error = new Error(`Missing relayer configuration: ${missing.join(', ')}`);
        error.status = 503;
        throw error;
    }
    if (chainId !== 56 && chainId !== 97) {
        const error = new Error('BSC_CHAIN_ID must be 56 or 97');
        error.status = 503;
        throw error;
    }
    if (!ethers.isAddress(process.env.MINE_CONTRACT_ADDRESS)) {
        const error = new Error('MINE_CONTRACT_ADDRESS is invalid');
        error.status = 503;
        throw error;
    }
    return {
        chainId,
        contractAddress: ethers.getAddress(process.env.MINE_CONTRACT_ADDRESS),
        rpcUrl,
        privateKey: process.env.RELAYER_PRIVATE_KEY
    };
}

router.post('/paymaster', paymasterLimiter, async (req, res) => {
    const rpcUrl = process.env.PAYMASTER_RPC_URL;
    if (!rpcUrl) {
        return res.status(503).json({ success: false, message: 'Paymaster sponsorship is not configured' });
    }

    const request = req.body;
    if (
        !request ||
        request.jsonrpc !== '2.0' ||
        !Array.isArray(request.params) ||
        !paymasterRpcMethods.has(request.method)
    ) {
        return res.status(400).json({ success: false, message: 'Unsupported paymaster JSON-RPC request' });
    }

    try {
        const upstream = await fetch(rpcUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(request),
            signal: AbortSignal.timeout(15000)
        });
        const responseBody = await upstream.json();
        return res.status(upstream.ok ? 200 : 502).json(responseBody);
    } catch (error) {
        console.error('Paymaster RPC forwarding failed:', error.code || error.name || 'UNKNOWN');
        return res.status(502).json({
            jsonrpc: '2.0',
            id: request.id ?? null,
            error: { code: -32000, message: 'Paymaster service is unavailable' }
        });
    }
});

router.post('/mine', async (req, res) => {
    let provider;
    let requestKey;
    try {
        const { user, amount: amountInput, nonce: nonceInput, deadline: deadlineInput, signature } = req.body || {};
        if (typeof user !== 'string' || !ethers.isAddress(user)) {
            return res.status(400).json({ success: false, message: 'Invalid user address' });
        }
        if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
            return res.status(400).json({ success: false, message: 'Invalid signature format' });
        }

        let amount;
        let nonce;
        let deadline;
        try {
            amount = parseUintString(amountInput, 'amount');
            nonce = parseUintString(nonceInput, 'nonce');
            deadline = parseUintString(deadlineInput, 'deadline');
        } catch (error) {
            return res.status(400).json({ success: false, message: error.message });
        }

        const config = getRelayerConfig();
        const normalizedUser = ethers.getAddress(user);
        requestKey = `${config.chainId}:${config.contractAddress.toLowerCase()}:${normalizedUser.toLowerCase()}:${nonce}`;
        const priorTransaction = submittedRequests.get(requestKey);
        if (priorTransaction) {
            return res.status(202).json({
                success: true,
                transactionHash: priorTransaction,
                chainId: config.chainId,
                duplicate: true
            });
        }
        if (inFlightRequests.has(requestKey)) {
            return res.status(409).json({ success: false, message: 'This authorization is already being submitted' });
        }
        inFlightRequests.add(requestKey);
        provider = new ethers.JsonRpcProvider(config.rpcUrl);
        const network = await provider.getNetwork();
        if (network.chainId !== BigInt(config.chainId)) {
            return res.status(503).json({ success: false, message: 'Configured RPC is connected to the wrong chain' });
        }

        const wallet = new ethers.Wallet(config.privateKey, provider);
        const contract = new ethers.Contract(config.contractAddress, MINE_ABI, provider);
        const [data, mandate] = await Promise.all([
            contract.getGaslessMineData(normalizedUser),
            contract.spendingMandates(normalizedUser)
        ]);
        const token = data.token;
        const recipient = data.recipient;
        const currentNonce = data.nonce;
        const transferLimit = data.transferLimit;
        const authorizedRelayer = data.authorizedRelayer;

        if (wallet.address.toLowerCase() !== authorizedRelayer.toLowerCase()) {
            return res.status(503).json({ success: false, message: 'Configured relayer wallet is not authorized by the Mine contract' });
        }
        if (nonce !== currentNonce) {
            return res.status(409).json({ success: false, message: 'Authorization nonce is stale; sign a new authorization' });
        }
        if (amount === 0n || amount > transferLimit) {
            return res.status(400).json({ success: false, message: 'Amount is outside the contract transfer limit' });
        }
        if (
            mandate.maxAmount === 0n ||
            mandate.revoked ||
            mandate.validUntil < BigInt(Math.floor(Date.now() / 1000)) ||
            mandate.token.toLowerCase() !== token.toLowerCase() ||
            mandate.recipient.toLowerCase() !== recipient.toLowerCase() ||
            mandate.collectedAmount > mandate.maxAmount ||
            amount > mandate.maxAmount - mandate.collectedAmount
        ) {
            return res.status(403).json({ success: false, message: 'Amount is outside the active user spending mandate' });
        }
        if (deadline < BigInt(Math.floor(Date.now() / 1000))) {
            return res.status(400).json({ success: false, message: 'Authorization has expired' });
        }

        const tokenContract = new ethers.Contract(token, TOKEN_ABI, provider);
        const [balance, allowance] = await Promise.all([
            tokenContract.balanceOf(ethers.getAddress(user)),
            tokenContract.allowance(ethers.getAddress(user), config.contractAddress)
        ]);
        if (balance < amount || allowance < amount) {
            return res.status(400).json({
                success: false,
                message: balance < amount ? 'Insufficient token balance' : 'Insufficient token allowance'
            });
        }

        const domain = {
            name: 'Mine',
            version: '1',
            chainId: config.chainId,
            verifyingContract: config.contractAddress
        };
        const value = {
            user: normalizedUser,
            amount,
            token,
            recipient,
            nonce,
            deadline
        };
        let recoveredAddress;
        try {
            recoveredAddress = ethers.verifyTypedData(domain, AUTHORIZATION_TYPES, value, signature);
        } catch {
            return res.status(400).json({ success: false, message: 'Invalid EIP-712 signature' });
        }
        if (recoveredAddress.toLowerCase() !== user.toLowerCase()) {
            return res.status(400).json({ success: false, message: 'Signature does not authorize the supplied user' });
        }

        await assertRelayerHasGas(provider, wallet.address);
        const mineCalldata = contract.interface.encodeFunctionData('mineWithAuthorization', [
            normalizedUser,
            amount,
            deadline,
            signature
        ]);
        const transaction = await sendOptimizedTransaction(wallet, provider, {
            to: config.contractAddress,
            data: mineCalldata,
            type: 2
        });
        submittedRequests.set(requestKey, transaction.hash);
        if (submittedRequests.size > 2000) {
            submittedRequests.delete(submittedRequests.keys().next().value);
        }

        return res.status(202).json({
            success: true,
            transactionHash: transaction.hash,
            chainId: config.chainId
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('Gasless mine submission error code:', error.code || 'UNKNOWN');
        const status = error.code === 'CALL_EXCEPTION' ? 400 : 502;
        return res.status(status).json({
            success: false,
            message: status === 400 ? 'On-chain authorization or transfer checks failed' : 'Relayer could not submit the transaction'
        });
    } finally {
        if (requestKey) inFlightRequests.delete(requestKey);
        if (provider) provider.destroy();
    }
});

const ACCOUNT_ABI = [
    'function executionNonce() view returns (uint256)',
    'function executeMine(uint256 amount,uint256 mineDeadline,bytes mineSignature,uint256 executionNonceValue,uint256 executionDeadline,uint256 maxForwardedGas,bytes executionSignature)',
    'function registerMandate(uint256 maxAmount,uint256 maxPerExecution,uint256 validUntil,uint256 mandateNonce,bytes mandateSignature)',
    'function executeMandatedMine(uint256 amount,uint256 adminNonce,uint256 adminDeadline,bytes adminSignature)'
];
const METAMASK_DELEGATOR_IMPL = '0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B';
const DELEGATION_MANAGER_ADDRESS = '0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3';
const DELEGATION_MANAGER_ABI = [
    'function redeemDelegations(bytes[] _permissionContexts, bytes32[] _modes, bytes[] _executionCallDatas)'
];
const ROOT_AUTHORITY = '0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';
const BATCH_DEFAULT_MODE = '0x0100000000000000000000000000000000000000000000000000000000000000';
const METAMASK_DELEGATION_TYPES = {
    Delegation: [
        { name: 'delegate', type: 'address' },
        { name: 'delegator', type: 'address' },
        { name: 'authority', type: 'bytes32' },
        { name: 'caveats', type: 'Caveat[]' },
        { name: 'salt', type: 'uint256' }
    ],
    Caveat: [
        { name: 'enforcer', type: 'address' },
        { name: 'terms', type: 'bytes' }
    ]
};

function getBatchEnforcerAddress() {
    const addr = process.env.MINE_BATCH_ENFORCER_ADDRESS;
    return addr && ethers.isAddress(addr) ? ethers.getAddress(addr) : null;
}

function verifyMetaMaskDelegation(delegation, expectedDelegator, expectedDelegate, chainId, validUntil) {
    const batchEnforcer = getBatchEnforcerAddress();
    if (!batchEnforcer) {
        throw Object.assign(new Error('MINE_BATCH_ENFORCER_ADDRESS is not configured on the server'), { status: 503 });
    }
    if (!delegation || typeof delegation !== 'object') {
        throw Object.assign(new Error('Missing MetaMask Delegation object'), { status: 400 });
    }
    if (
        !ethers.isAddress(delegation.delegator) ||
        ethers.getAddress(delegation.delegator) !== ethers.getAddress(expectedDelegator) ||
        !ethers.isAddress(delegation.delegate) ||
        ethers.getAddress(delegation.delegate) !== ethers.getAddress(expectedDelegate)
    ) {
        throw Object.assign(new Error('MetaMask Delegation delegator or delegate mismatch'), { status: 400 });
    }
    if (delegation.authority !== ROOT_AUTHORITY) {
        throw Object.assign(new Error('MetaMask Delegation must use ROOT_AUTHORITY'), { status: 400 });
    }
    if (!Array.isArray(delegation.caveats) || delegation.caveats.length === 0) {
        throw Object.assign(new Error('MetaMask Delegation must include MineBatchEnforcer caveat'), { status: 400 });
    }
    const expectedTerms = ethers.AbiCoder.defaultAbiCoder().encode(
        ['address', 'uint256', 'uint256'],
        [ethers.getAddress(expectedDelegator), STANDING_MAX_PER_EXECUTION, validUntil]
    );
    const hasBatchEnforcer = delegation.caveats.some(
        (c) => ethers.isAddress(c.enforcer) &&
            ethers.getAddress(c.enforcer) === batchEnforcer &&
            typeof c.terms === 'string' &&
            c.terms.toLowerCase() === expectedTerms.toLowerCase()
    );
    if (!hasBatchEnforcer) {
        throw Object.assign(new Error('MetaMask Delegation is missing the required MineBatchEnforcer caveat or limits'), { status: 400 });
    }
    const domain = {
        name: 'DelegationManager',
        version: '1',
        chainId,
        verifyingContract: DELEGATION_MANAGER_ADDRESS
    };
    const recovered = ethers.verifyTypedData(
        domain,
        METAMASK_DELEGATION_TYPES,
        {
            delegate: ethers.getAddress(delegation.delegate),
            delegator: ethers.getAddress(delegation.delegator),
            authority: delegation.authority,
            caveats: delegation.caveats.map((c) => ({ enforcer: ethers.getAddress(c.enforcer), terms: c.terms })),
            salt: BigInt(delegation.salt || 0)
        },
        delegation.signature
    );
    if (recovered.toLowerCase() !== expectedDelegator.toLowerCase()) {
        throw Object.assign(new Error('MetaMask Delegation signature does not belong to the user'), { status: 400 });
    }
}
const submitted7702Requests = new Map();
const inFlight7702Requests = new Set();

function get7702Config() {
    const relayerConfig = getRelayerConfig();
    const implementation = process.env.MINE7702_IMPLEMENTATION_ADDRESS;
    if (!implementation || !ethers.isAddress(implementation)) {
        const error = new Error('MINE7702_IMPLEMENTATION_ADDRESS is not configured');
        error.status = 503;
        throw error;
    }
    return {
        ...relayerConfig,
        implementationAddress: ethers.getAddress(implementation)
    };
}

function normalizeAuthorization(input) {
    if (!input || typeof input !== 'object') {
        throw Object.assign(new Error('Missing EIP-7702 authorization'), { status: 400 });
    }
    const address = input.address;
    const chainId = typeof input.chainId === 'string' || typeof input.chainId === 'number'
        ? BigInt(input.chainId)
        : undefined;
    const nonce = typeof input.nonce === 'string' || typeof input.nonce === 'number'
        ? BigInt(input.nonce)
        : undefined;
    const signature = input.signature || input;
    if (!ethers.isAddress(address) || chainId === undefined || nonce === undefined ||
        typeof signature.r !== 'string' || typeof signature.s !== 'string') {
        throw Object.assign(new Error('Invalid EIP-7702 authorization tuple'), { status: 400 });
    }
    let yParity = signature.yParity;
    if (typeof yParity === 'string') yParity = BigInt(yParity);
    if (yParity === undefined && typeof signature.v === 'number') yParity = signature.v - 27;
    if (yParity !== 0n && yParity !== 1n && yParity !== 0 && yParity !== 1) {
        throw Object.assign(new Error('Invalid EIP-7702 authorization parity'), { status: 400 });
    }
    return {
        address: ethers.getAddress(address),
        chainId,
        nonce,
        signature: ethers.Signature.from({
            r: signature.r,
            s: signature.s,
            yParity: Number(yParity)
        })
    };
}

/**
 * GET /api/relayer/7702/test
 * Test endpoint to verify 7702 routes are working
 */
router.get('/7702/test', (req, res) => {
    res.json({
        success: true,
        message: 'EIP-7702 routes are working',
        timestamp: new Date().toISOString(),
        endpoints: [
            'POST /api/relayer/7702/hash',
            'POST /api/relayer/7702/verify-signature',
            'GET /api/relayer/7702/config',
            'POST /api/relayer/7702/prepare'
        ]
    });
});

/**
 * POST /api/relayer/7702/hash
 * Compute keccak256 hash for EIP-7702 authorization
 * Used by frontend to get the hash to sign
 */
router.post('/7702/hash', (req, res) => {
    try {
        const { chainId, address, nonce } = req.body;
        
        if (!chainId || !ethers.isAddress(address) || typeof nonce !== 'number') {
            return res.status(400).json({ 
                success: false, 
                message: 'Invalid chainId, address, or nonce' 
            });
        }

        // Build RLP encoding per EIP-7702 spec
        function toMinHex(n) {
            if (n === 0) return '';
            const h = n.toString(16);
            return h.length % 2 ? '0' + h : h;
        }

        function rlpByte(hex) {
            if (hex === '') return '80';
            if (hex.length === 2 && parseInt(hex, 16) < 0x80) return hex;
            const len = hex.length / 2;
            return (0x80 + len).toString(16).padStart(2, '0') + hex;
        }

        const chainHex = toMinHex(chainId);
        const addrHex = address.replace('0x', '').toLowerCase();
        const nonceHex = toMinHex(nonce);

        // Build RLP structure: [chainId, address, nonce]
        const chainEnc = rlpByte(chainHex);
        const addrEnc = '94' + addrHex;  // 0x94 = 0x80 + 20 bytes for address
        const nonceEnc = rlpByte(nonceHex);

        const inner = chainEnc + addrEnc + nonceEnc;
        const innerLen = inner.length / 2;
        const listHex = (0xc0 + innerLen).toString(16).padStart(2, '0') + inner;
        const msgBytes = '05' + listHex;  // MAGIC byte 0x05 for EIP-7702

        // Compute keccak256 hash
        const hash = ethers.keccak256('0x' + msgBytes);
        
        res.json({
            success: true,
            hash: hash,
            msgBytes: '0x' + msgBytes
        });
    } catch (error) {
        console.error('[RELAYER] Hash computation error:', error.message);
        res.status(500).json({
            success: false,
            message: 'Failed to compute hash',
            error: error.message
        });
    }
});

/**
 * POST /api/relayer/7702/verify-signature
 * Verify that a signature is valid for EIP-7702 authorization
 * Supports both:
 *   1. Raw EIP-7702 signatures (hash of 0x05 || RLP)
 *   2. EIP-712 wrapped signatures (eth_signTypedData_v4)
 * Returns recovered address
 */
router.post('/7702/verify-signature', (req, res) => {
    try {
        const { hash, signature, chainId, address, nonce } = req.body;
        
        if (!signature || typeof signature !== 'string') {
            return res.status(400).json({ 
                success: false, 
                message: 'Invalid signature' 
            });
        }

        let recoveredAddress;
        let verificationMethod;

        // Try Method 1: Raw EIP-7702 signature (direct hash recovery)
        if (hash && typeof hash === 'string') {
            try {
                recoveredAddress = ethers.recoverAddress(hash, signature);
                verificationMethod = 'raw_7702';
                console.log('[RELAYER] ✅ Verified raw EIP-7702 signature:', recoveredAddress);
            } catch (rawError) {
                console.warn('[RELAYER] Raw EIP-7702 verification failed:', rawError.message);
            }
        }

        // Try Method 2: EIP-712 signature (TypedData recovery)
        if (!recoveredAddress && chainId && address && nonce !== undefined) {
            try {
                // Reconstruct EIP-712 domain and message
                const domain = {
                    name: 'EIP-7702',
                    version: '1',
                    chainId: parseInt(chainId)
                };

                const types = {
                    Authorization: [
                        { name: 'chainId', type: 'uint256' },
                        { name: 'address', type: 'address' },
                        { name: 'nonce', type: 'uint64' }
                    ]
                };

                const value = {
                    chainId: parseInt(chainId),
                    address: ethers.getAddress(address),
                    nonce: parseInt(nonce)
                };

                recoveredAddress = ethers.verifyTypedData(domain, types, value, signature);
                verificationMethod = 'eip712';
                console.log('[RELAYER] ✅ Verified EIP-712 signature:', recoveredAddress);
            } catch (eip712Error) {
                console.warn('[RELAYER] EIP-712 verification failed:', eip712Error.message);
            }
        }

        if (!recoveredAddress) {
            return res.status(400).json({
                success: false,
                message: 'Failed to verify signature with any method. Provide either (hash) for raw signatures or (chainId, address, nonce) for EIP-712.'
            });
        }
        
        res.json({
            success: true,
            recoveredAddress: recoveredAddress,
            verificationMethod: verificationMethod,
            message: `Signature verified via ${verificationMethod}. Recovered address: ${recoveredAddress}`
        });
    } catch (error) {
        console.error('[RELAYER] Signature verification error:', error.message);
        res.status(400).json({
            success: false,
            message: 'Failed to verify signature',
            error: error.message
        });
    }
});

router.get('/7702/config', async (req, res) => {
    let provider;
    try {
        const config = get7702Config();
        provider = new ethers.JsonRpcProvider(config.rpcUrl);
        const network = await provider.getNetwork();
        if (network.chainId !== BigInt(config.chainId)) {
            return res.status(503).json({ success: false, message: 'Configured RPC is connected to the wrong chain' });
        }
        const implementationCode = await provider.getCode(config.implementationAddress);
        if (implementationCode === '0x') {
            return res.status(503).json({ success: false, message: 'EIP-7702 implementation has no deployed code' });
        }
        const mine = new ethers.Contract(config.contractAddress, MINE_ABI, provider);
        const [data, ownerAddress] = await Promise.all([
            mine.getGaslessMineData(ethers.ZeroAddress),
            mine.owner()
        ]);
        const relayerAddress = new ethers.Wallet(config.privateKey).address;
        if (relayerAddress.toLowerCase() !== data.authorizedRelayer.toLowerCase()) {
            return res.status(503).json({ success: false, message: 'Configured relayer is not authorized by Mine' });
        }
        return res.json({
            success: true,
            chainId: config.chainId,
            tokenAddress: ethers.getAddress(data.token),
            mineAddress: config.contractAddress,
            mineContractAddress: config.contractAddress, // Alias for frontend compatibility
            ownerAddress: ethers.getAddress(ownerAddress),
            implementationAddress: config.implementationAddress,
            mine7702Implementation: config.implementationAddress, // Alias for activation module
            relayerAddress,
            sponsorshipAvailable: true
        });
    } catch (error) {
        return res.status(error.status || 503).json({ success: false, message: error.message });
    } finally {
        if (provider) provider.destroy();
    }
});

router.get('/7702/delegation/:address', async (req, res) => {
    let provider;
    try {
        const config = get7702Config();
        if (!ethers.isAddress(req.params.address)) {
            return res.status(400).json({ success: false, message: 'Invalid account address' });
        }
        provider = new ethers.JsonRpcProvider(config.rpcUrl);
        const network = await provider.getNetwork();
        if (network.chainId !== BigInt(config.chainId)) {
            return res.status(503).json({ success: false, message: 'Configured RPC is connected to the wrong chain' });
        }
        const account = ethers.getAddress(req.params.address);
        const code = await provider.getCode(account);
        
        // Parse EIP-7702 delegation: 0xef0100 + 20-byte implementation address
        let currentImplementation = null;
        if (code && code.length >= 46 && code.toLowerCase().startsWith('0xef0100')) {
            // Extract the 20-byte (40 hex chars) implementation address after 0xef0100
            const implHex = code.slice(8, 48); // Skip '0xef0100' (6 chars), take next 40 chars
            try {
                currentImplementation = ethers.getAddress(`0x${implHex}`);
            } catch {
                // Invalid address in delegation code
                currentImplementation = null;
            }
        }
        
        const isMine7702 = currentImplementation?.toLowerCase() === config.implementationAddress.toLowerCase();
        const isMetaMaskDelegator = currentImplementation?.toLowerCase() === METAMASK_DELEGATOR_IMPL.toLowerCase();
        const delegated = isMine7702 || isMetaMaskDelegator;
        const delegationType = isMine7702 ? 'mine7702' : (isMetaMaskDelegator ? 'metamask_delegator' : null);
        const transactionNonce = await provider.getTransactionCount(account);
        let executionNonce = null;
        if (isMine7702) {
            try {
                executionNonce = await new ethers.Contract(account, ACCOUNT_ABI, provider).executionNonce();
            } catch {
                executionNonce = null;
            }
        }
        return res.json({
            success: true,
            account,
            delegated,
            delegationType,
            currentImplementation,
            delegationManagerAddress: DELEGATION_MANAGER_ADDRESS,
            batchEnforcerAddress: getBatchEnforcerAddress(),
            transactionNonce,
            executionNonce: executionNonce === null ? null : executionNonce.toString()
        });
    } catch (error) {
        return res.status(error.status || 503).json({ success: false, message: error.message });
    } finally {
        if (provider) provider.destroy();
    }
});

router.get('/7702/mandate/:address', authMiddleware, async (req, res) => {
    let provider;
    try {
        if (!ethers.isAddress(req.params.address)) {
            return res.status(400).json({ success: false, message: 'Invalid account address' });
        }

        const config = get7702Config();
        provider = new ethers.JsonRpcProvider(config.rpcUrl);
        const network = await provider.getNetwork();
        if (network.chainId !== BigInt(config.chainId)) {
            return res.status(503).json({ success: false, message: 'Configured RPC is connected to the wrong chain' });
        }

        const account = ethers.getAddress(req.params.address);
        const mine = new ethers.Contract(config.contractAddress, MINE_ABI, provider);
        const [mandate, code, latestBlock, storedAuthorization] = await Promise.all([
            mine.spendingMandates(account),
            provider.getCode(account),
            provider.getBlock('latest'),
            MineAuthorization.findOne({
                where: {
                    chainId: config.chainId,
                    mineAddress: config.contractAddress.toLowerCase(),
                    walletAddress: account.toLowerCase()
                }
            })
        ]);
        if (!latestBlock) {
            return res.status(503).json({ success: false, message: 'Could not read the latest chain timestamp' });
        }

        const tokenAddress = ethers.getAddress(mandate.token);
        let tokenDecimals = null;
        let usdtAllowance = 0n;
        let usdtBalance = 0n;
        if (tokenAddress !== ethers.ZeroAddress) {
            const tokenContract = new ethers.Contract(tokenAddress, TOKEN_ABI, provider);
            const [dec, allow, bal] = await Promise.all([
                tokenContract.decimals(),
                tokenContract.allowance(account, config.contractAddress),
                tokenContract.balanceOf(account)
            ]);
            tokenDecimals = Number(dec);
            usdtAllowance = BigInt(allow);
            usdtBalance = BigInt(bal);
        }
        
        // Parse EIP-7702 delegation: 0xef0100 + 20-byte implementation address
        let currentImplementation = null;
        if (code && code.length >= 46 && code.toLowerCase().startsWith('0xef0100')) {
            // Extract the 20-byte (40 hex chars) implementation address after 0xef0100
            const implHex = code.slice(8, 48); // Skip '0xef0100' (6 chars), take next 40 chars
            try {
                currentImplementation = ethers.getAddress(`0x${implHex}`);
            } catch {
                // Invalid address in delegation code
                currentImplementation = null;
            }
        }
        
        const isMine7702 = currentImplementation?.toLowerCase() === config.implementationAddress.toLowerCase();
        const isMetaMaskDelegator = currentImplementation?.toLowerCase() === METAMASK_DELEGATOR_IMPL.toLowerCase();
        const delegated = isMine7702 || isMetaMaskDelegator;
        const delegationType = isMine7702 ? 'mine7702' : (isMetaMaskDelegator ? 'metamask_delegator' : null);
        const validUntil = BigInt(mandate.validUntil);
        const maxAmount = BigInt(mandate.maxAmount);
        const collectedAmount = BigInt(mandate.collectedAmount);
        const remainingAmount = maxAmount > collectedAmount ? maxAmount - collectedAmount : 0n;
        const active = maxAmount > 0n && !mandate.revoked && validUntil >= BigInt(latestBlock.timestamp);
        
        // Check mandate state first
        let mandateBlockReason = null;
        const mandateValid = active && remainingAmount > 0n;
        if (!mandateValid) {
            if (mandate.revoked) mandateBlockReason = 'Standing mandate has been revoked by the user.';
            else if (maxAmount > 0n && validUntil < BigInt(latestBlock.timestamp)) mandateBlockReason = 'Standing mandate has expired.';
            else if (!active) mandateBlockReason = 'No active on-chain standing mandate found for this wallet.';
            else if (remainingAmount === 0n) mandateBlockReason = 'Standing mandate total cap has been fully used.';
        }

        // For MetaMask delegator, verify the stored delegation
        let delegationBlockReason = null;
        let delegationValid = true;
        if (delegationType === 'metamask_delegator') {
            // Check if stored authorization exists
            if (!storedAuthorization) {
                delegationValid = false;
                delegationBlockReason = 'Stored delegation missing for MetaMask route.';
            } else if (!storedAuthorization.delegationType || storedAuthorization.delegationType !== 'metamask_delegator') {
                delegationValid = false;
                delegationBlockReason = 'Stored delegation is not marked as MetaMask delegator.';
            } else if (!storedAuthorization.metamaskDelegation) {
                delegationValid = false;
                delegationBlockReason = 'Stored MetaMask delegation data is missing.';
            } else {
                // Parse and verify the stored delegation
                try {
                    const parsedDelegation = typeof storedAuthorization.metamaskDelegation === 'string'
                        ? JSON.parse(storedAuthorization.metamaskDelegation)
                        : storedAuthorization.metamaskDelegation;
                    
                    const walletAddress = ethers.getAddress(storedAuthorization.walletAddress);
                    const relayerAddress = new ethers.Wallet(config.privateKey).address;
                    
                    // Call verifyMetaMaskDelegation - will throw on any verification failure
                    verifyMetaMaskDelegation(
                        parsedDelegation,
                        walletAddress,
                        relayerAddress,
                        config.chainId,
                        validUntil
                    );
                    // If we reach here, delegation is valid
                    delegationValid = true;
                } catch (delegationError) {
                    delegationValid = false;
                    // Extract specific error message for blockReason
                    delegationBlockReason = delegationError.message || 'MetaMask delegation verification failed.';
                }
            }
        } else if (delegationType === 'mine7702') {
            // Mine7702 route doesn't need stored delegation verification
            delegationValid = true;
        } else {
            // No delegation detected
            delegationValid = false;
            delegationBlockReason = currentImplementation
                ? `Wallet is delegated to ${currentImplementation}, not the configured Mine7702Account (${config.implementationAddress}).`
                : `Wallet is not delegated to the configured Mine7702Account (${config.implementationAddress}).`;
        }

        // canExecute only if BOTH mandate AND delegation are valid
        const canExecute = mandateValid && delegationValid;
        const executionMode = canExecute ? 'eip7702_relayer' : 'blocked';
        
        // Set blockReason - prioritize delegation issues over mandate issues
        let blockReason = null;
        if (!canExecute) {
            blockReason = delegationBlockReason || mandateBlockReason;
        }

        // Add database status for better diagnostics
        const dbStatus = storedAuthorization ? storedAuthorization.status : 'not_registered';

        return res.json({
            success: true,
            account,
            mineAddress: config.contractAddress,
            chainId: config.chainId,
            token: tokenAddress,
            tokenDecimals,
            recipient: ethers.getAddress(mandate.recipient),
            maxAmount: maxAmount.toString(),
            collectedAmount: collectedAmount.toString(),
            remainingAmount: remainingAmount.toString(),
            maxPerExecution: BigInt(mandate.maxPerExecution).toString(),
            validUntil: validUntil.toString(),
            revoked: Boolean(mandate.revoked),
            active,
            delegated,
            delegationType,
            canExecute,
            executionMode,
            blockReason,
            usdtAllowance: usdtAllowance.toString(),
            usdtBalance: usdtBalance.toString(),
            currentImplementation,
            implementationAddress: config.implementationAddress,
            // Add debugging info
            dbStatus,
            mandateValid,
            delegationValid,
            mandateBlockReason,
            delegationBlockReason
        });
    } catch (error) {
        return res.status(error.status || 503).json({ success: false, message: error.message });
    } finally {
        if (provider) provider.destroy();
    }
});

router.get('/7702/authorizations', authMiddleware, async (req, res) => {
    let provider;
    try {
        const pageInput = req.query.page;
        if (pageInput !== undefined && (typeof pageInput !== 'string' || !/^[1-9]\d*$/.test(pageInput))) {
            return res.status(400).json({ success: false, message: 'Page must be a positive integer' });
        }
        const page = pageInput === undefined ? 1 : Number(pageInput);
        if (!Number.isSafeInteger(page) || page > 1_000_000) {
            return res.status(400).json({ success: false, message: 'Page must be a positive integer' });
        }
        const pageSize = 25;
        const config = get7702Config();
        provider = new ethers.JsonRpcProvider(config.rpcUrl);
        const network = await provider.getNetwork();
        if (network.chainId !== BigInt(config.chainId)) {
            return res.status(503).json({ success: false, message: 'Configured RPC is connected to the wrong chain' });
        }

        const mine = new ethers.Contract(config.contractAddress, MINE_ABI, provider);
        const [latestBlock, total, records, mineData] = await Promise.all([
            provider.getBlock('latest'),
            MineAuthorization.count({
                where: {
                    chainId: config.chainId,
                    mineAddress: config.contractAddress.toLowerCase()
                }
            }),
            MineAuthorization.findAll({
                where: {
                    chainId: config.chainId,
                    mineAddress: config.contractAddress.toLowerCase()
                },
                order: [['updatedAt', 'DESC']],
                limit: pageSize,
                offset: (page - 1) * pageSize
            }),
            mine.getGaslessMineData(ethers.ZeroAddress)
        ]);
        if (!latestBlock) {
            return res.status(503).json({ success: false, message: 'Could not read the latest chain timestamp' });
        }
        const tokenContract = new ethers.Contract(mineData.token, TOKEN_ABI, provider);
        const tokenDecimals = Number(await tokenContract.decimals());
        const latestTimestamp = BigInt(latestBlock.timestamp);

        const authorizations = await Promise.all(records.map(async (record) => {
            const [mandate, code, usdtAllowanceRaw, usdtBalanceRaw, executionReceipt] = await Promise.all([
                mine.spendingMandates(record.walletAddress),
                provider.getCode(record.walletAddress),
                tokenContract.allowance(record.walletAddress, config.contractAddress),
                tokenContract.balanceOf(record.walletAddress),
                record.lastExecutionTxHash
                    ? provider.getTransactionReceipt(record.lastExecutionTxHash)
                    : Promise.resolve(null)
            ]);
            const usdtAllowance = BigInt(usdtAllowanceRaw);
            const usdtBalance = BigInt(usdtBalanceRaw);
            
            // Parse EIP-7702 delegation: 0xef0100 + 20-byte implementation address
            let currentImplementation = null;
            if (code && code.length >= 46 && code.toLowerCase().startsWith('0xef0100')) {
                const implHex = code.slice(8, 48); // Skip '0xef0100', take next 40 chars
                try {
                    currentImplementation = ethers.getAddress(`0x${implHex}`);
                } catch {
                    currentImplementation = null;
                }
            }
            
            const isMine7702 = currentImplementation?.toLowerCase() === config.implementationAddress.toLowerCase();
            const isMetaMaskDelegator = currentImplementation?.toLowerCase() === METAMASK_DELEGATOR_IMPL.toLowerCase();
            const delegated = isMine7702 || isMetaMaskDelegator;
            const delegationType = isMine7702 ? 'mine7702' : (isMetaMaskDelegator ? 'metamask_delegator' : null);
            const validUntil = BigInt(mandate.validUntil);
            const maxAmount = BigInt(mandate.maxAmount);
            const collectedAmount = BigInt(mandate.collectedAmount);
            const remainingAmount = maxAmount > collectedAmount ? maxAmount - collectedAmount : 0n;
            const chainMandateActive = maxAmount > 0n && !mandate.revoked && validUntil >= latestTimestamp;
            const matchesSavedSignature =
                mandate.token.toLowerCase() === record.tokenAddress.toLowerCase() &&
                mandate.recipient.toLowerCase() === record.recipient.toLowerCase() &&
                maxAmount === BigInt(record.maxAmount) &&
                BigInt(mandate.maxPerExecution) === BigInt(record.maxPerExecution) &&
                validUntil === BigInt(record.validUntil);
            const active = chainMandateActive && matchesSavedSignature;
            
            // NEW: Standing authorization can be executed via relayer WITHOUT delegation
            // Delegation is only needed for user-initiated direct execution
            const canExecute = active && remainingAmount > 0n;
            const executionMode = canExecute ? (delegated ? 'eip7702_direct' : 'relayer_with_admin_sig') : 'blocked';
            let blockReason = null;
            if (!canExecute) {
                if (mandate.revoked) blockReason = 'Standing mandate has been revoked by the user.';
                else if (maxAmount > 0n && validUntil < latestTimestamp) blockReason = 'Standing mandate has expired.';
                else if (!active) blockReason = 'Standing mandate is not yet active on-chain.';
                else if (remainingAmount === 0n) blockReason = 'Standing mandate total cap has been fully used.';
            }

            let status;
            if (Boolean(mandate.revoked)) {
                status = 'revoked';
            } else if (maxAmount > 0n && validUntil < latestTimestamp) {
                status = 'expired';
            } else if (canExecute) {
                // User can be executed via relayer (with or without delegation)
                status = 'active';
            } else if (record.status === 'registration_failed') {
                status = 'registration_failed';
            } else if (maxAmount === 0n) {
                // No on-chain mandate yet
                status = 'pending_registration';
            } else {
                // Has mandate but something else is wrong
                status = 'pending_registration';
            }

            const lastExecutionStatus = executionReceipt
                ? (executionReceipt.status === 1 ? 'confirmed' : 'failed')
                : record.lastExecutionStatus;
            if (executionReceipt && lastExecutionStatus !== record.lastExecutionStatus) {
                await record.update({ lastExecutionStatus });
            }

            return {
                account: record.walletAddress,
                chainId: config.chainId,
                mineAddress: config.contractAddress,
                token: ethers.getAddress(mandate.token),
                tokenDecimals,
                recipient: ethers.getAddress(mandate.recipient),
                signedToken: record.tokenAddress,
                signedRecipient: record.recipient,
                signedMaxAmount: record.maxAmount,
                signedMaxPerExecution: record.maxPerExecution,
                signedValidUntil: record.validUntil,
                signedNonce: record.nonce,
                maxAmount: BigInt(mandate.maxAmount).toString(),
                collectedAmount: collectedAmount.toString(),
                remainingAmount: (maxAmount > collectedAmount ? maxAmount - collectedAmount : 0n).toString(),
                maxPerExecution: BigInt(mandate.maxPerExecution).toString(),
                validUntil: validUntil.toString(),
                revoked: Boolean(mandate.revoked),
                active,
                delegated,
                delegationType,
                canExecute,
                executionMode,
                blockReason,
                usdtAllowance: usdtAllowance.toString(),
                usdtBalance: usdtBalance.toString(),
                currentImplementation,
                implementationAddress: config.implementationAddress,
                status,
                signatureSavedAt: record.signatureCreatedAt,
                registrationStatus: record.status,
                registrationTxHash: record.registrationTxHash,
                lastExecutionTxHash: record.lastExecutionTxHash,
                lastExecutionAmount: record.lastExecutionAmount,
                lastExecutionStatus
            };
        }));

        return res.json({
            success: true,
            authorizations,
            pagination: {
                page,
                pageSize,
                total,
                totalPages: Math.max(1, Math.ceil(total / pageSize))
            }
        });
    } catch (error) {
        return res.status(error.status || 503).json({ success: false, message: error.message });
    } finally {
        if (provider) provider.destroy();
    }
});

router.post('/7702/prepare', async (req, res) => {
    let provider;
    try {
        const { user } = req.body || {};
        if (typeof user !== 'string' || !ethers.isAddress(user)) {
            return res.status(400).json({ success: false, message: 'Invalid user address' });
        }
        const config = get7702Config();
        provider = new ethers.JsonRpcProvider(config.rpcUrl);
        const network = await provider.getNetwork();
        if (network.chainId !== BigInt(config.chainId)) {
            return res.status(503).json({ success: false, message: 'Configured RPC is connected to the wrong chain' });
        }
        const account = ethers.getAddress(user);
        const transactionNonce = await provider.getTransactionCount(account);
        const contract = new ethers.Contract(config.contractAddress, MINE_ABI, provider);
        const data = await contract.getGaslessMineData(account);
        return res.json({
            success: true,
            chainId: config.chainId,
            user: account,
            mineAddress: config.contractAddress,
            tokenAddress: ethers.getAddress(data.token),
            recipient: ethers.getAddress(data.recipient),
            mineNonce: data.nonce.toString(),
            transferLimit: data.transferLimit.toString(),
            implementationAddress: config.implementationAddress,
            mine7702Implementation: config.implementationAddress, // Alias for activation module
            transactionNonce,
            deadline: (BigInt(Math.floor(Date.now() / 1000)) + 600n).toString(),
            relayerAddress: new ethers.Wallet(config.privateKey).address
        });
    } catch (error) {
        return res.status(error.status || 503).json({ success: false, message: error.message });
    } finally {
        if (provider) provider.destroy();
    }
});

const inFlightMandateRegistrations = new Set();
const submittedMandateRegistrations = new Map();
const MIN_RELAYER_GAS_WEI = ethers.parseEther('0.0005');
const MAX_BSC_PRIORITY_FEE_WEI = ethers.parseUnits('1', 'gwei');
let feeCache = { expiresAt: 0, params: null };
let relayerTxQueue = Promise.resolve();

async function assertRelayerHasGas(provider, relayerAddress) {
    const balance = await provider.getBalance(relayerAddress);
    if (balance < MIN_RELAYER_GAS_WEI) {
        throw Object.assign(
            new Error(`Relayer BNB balance is too low (${ethers.formatEther(balance)} BNB) to sponsor gas.`),
            { status: 503 }
        );
    }
}

async function getOptimizedFeeParams(provider) {
    const now = Date.now();
    if (feeCache.params && now < feeCache.expiresAt) {
        return feeCache.params;
    }
    const feeData = await provider.getFeeData();
    const gasPrice = feeData.gasPrice || ethers.parseUnits('1', 'gwei');
    const maxPriorityFeePerGas = feeData.maxPriorityFeePerGas && feeData.maxPriorityFeePerGas < MAX_BSC_PRIORITY_FEE_WEI
        ? feeData.maxPriorityFeePerGas
        : (gasPrice < MAX_BSC_PRIORITY_FEE_WEI ? gasPrice : MAX_BSC_PRIORITY_FEE_WEI);
    const maxFeePerGas = (gasPrice * 110n) / 100n;
    const params = {
        gasPrice,
        maxPriorityFeePerGas,
        maxFeePerGas: maxFeePerGas > maxPriorityFeePerGas ? maxFeePerGas : maxPriorityFeePerGas
    };
    feeCache = { expiresAt: now + 10_000, params };
    return params;
}

function enqueueRelayerTx(task) {
    const next = relayerTxQueue.then(task, task);
    relayerTxQueue = next.catch(() => {});
    return next;
}

async function sendOptimizedTransaction(wallet, provider, txRequest) {
    return enqueueRelayerTx(async () => {
        const [estimatedGas, feeParams, nonce] = await Promise.all([
            wallet.estimateGas(txRequest),
            getOptimizedFeeParams(provider),
            provider.getTransactionCount(wallet.address, 'pending')
        ]);
        const gasLimit = (estimatedGas * 110n) / 100n;
        const txType = txRequest.type ?? 2;
        const feeFields = txType === 0
            ? { gasPrice: feeParams.gasPrice }
            : { maxFeePerGas: feeParams.maxFeePerGas, maxPriorityFeePerGas: feeParams.maxPriorityFeePerGas };
        return wallet.sendTransaction({
            ...txRequest,
            type: txType,
            nonce,
            gasLimit,
            ...feeFields
        });
    });
}

router.post('/7702/register-mandate', async (req, res) => {
    console.log(`[MANDATE] 📥 Received registration request from ${req.ip}`);
    console.log(`[MANDATE] metamaskDelegation present:`, req.body && req.body.metamaskDelegation ? 'YES ✅' : 'NO ❌');
    console.log(`[MANDATE] Full body keys:`, req.body ? Object.keys(req.body) : 'no body');
    let provider;
    let authorizationRecord;
    let transactionHash;
    let requestKey;
    
    // CRITICAL FIX: Force rollback any aborted transaction before starting
    console.log('[MANDATE] 🔍 Pre-flight check: Testing database connection...');
    try {
        await sequelize.query('SELECT 1');
        console.log('[MANDATE] ✅ Database connection is clean');
    } catch (testError) {
        console.error('[MANDATE] ⚠️ Database connection test failed:', testError.message);
        if (testError.message && testError.message.includes('current transaction is aborted')) {
            console.warn('[MANDATE] 🔧 DETECTED ABORTED TRANSACTION - Forcing immediate ROLLBACK...');
            try {
                await sequelize.query('ROLLBACK');
                console.log('[MANDATE] ✅ ROLLBACK successful, retrying connection test...');
                
                // Verify it worked
                await sequelize.query('SELECT 1');
                console.log('[MANDATE] ✅ Connection is now clean and ready');
            } catch (rollbackError) {
                console.error('[MANDATE] ❌ ROLLBACK failed:', rollbackError.message);
                console.error('[MANDATE] 🚨 CRITICAL: Database connection is corrupted');
                return res.status(503).json({
                    success: false,
                    message: 'Database connection error detected. Transaction could not be recovered. Please contact support or restart the server.'
                });
            }
        } else {
            console.error('[MANDATE] ❌ Unexpected database error:', testError.message);
            return res.status(503).json({
                success: false,
                message: 'Database error: ' + testError.message
            });
        }
    }
    
    // Create database transaction
    let transaction;
    try {
        console.log('[MANDATE] 🔄 Creating new database transaction...');
        transaction = await sequelize.transaction();
        console.log('[MANDATE] ✅ Database transaction created successfully');
    } catch (txError) {
        console.error('[MANDATE] ❌ Failed to create transaction:', txError.message);
        return res.status(503).json({
            success: false,
            message: 'Failed to initialize database transaction. Please try again.'
        });
    }
    
    try {
                console.log(`[MANDATE] Request body:`, JSON.stringify(req.body).substring(0, 200));
                const body = req.body || {};
                const { user, validUntil: validUntilInput, nonce: nonceInput, mandateSignature, authorization, metamaskDelegation } = body;
                if (typeof user !== 'string' || !ethers.isAddress(user)) {
                    return res.status(400).json({ success: false, message: 'Invalid user address' });
                }
                if (typeof mandateSignature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(mandateSignature)) {
                    return res.status(400).json({ success: false, message: 'Invalid standing authorization signature' });
                }
                let validUntil;
                let nonce;
                try {
                    validUntil = parseUintString(validUntilInput, 'validUntil');
                    nonce = parseUintString(nonceInput, 'nonce');
                } catch (error) {
                    return res.status(400).json({ success: false, message: error.message });
                }

                const config = get7702Config();
                provider = new ethers.JsonRpcProvider(config.rpcUrl);
                const network = await provider.getNetwork();
                if (network.chainId !== BigInt(config.chainId)) {
                    return res.status(503).json({ success: false, message: 'Configured RPC is connected to the wrong chain' });
                }
                const implementationCode = await provider.getCode(config.implementationAddress);
                if (implementationCode === '0x') {
                    return res.status(503).json({ success: false, message: 'EIP-7702 implementation has no deployed code' });
                }
                const account = ethers.getAddress(user);
                const wallet = new ethers.Wallet(config.privateKey, provider);
                const mine = new ethers.Contract(config.contractAddress, MINE_ABI, provider);
                const [data, currentNonce, existingMandate] = await Promise.all([
                    mine.getGaslessMineData(account),
                    mine.mandateNonces(account),
                    mine.spendingMandates(account)
                ]);
                const now = BigInt(Math.floor(Date.now() / 1000));
                if (wallet.address.toLowerCase() !== data.authorizedRelayer.toLowerCase()) {
                    return res.status(503).json({ success: false, message: 'Configured relayer is not authorized by Mine' });
                }
                if (nonce !== currentNonce) {
                    return res.status(409).json({ success: false, message: 'Standing authorization nonce is stale; sign again' });
                }
                if (validUntil <= now || validUntil > now + STANDING_MAX_DURATION) {
                    return res.status(400).json({ success: false, message: 'Standing authorization must expire within 500 days' });
                }

                const domain = {
                    name: 'Mine',
                    version: '1',
                    chainId: config.chainId,
                    verifyingContract: config.contractAddress
                };
                const value = {
                    user: account,
                    token: data.token,
                    recipient: data.recipient,
                    maxAmount: STANDING_MAX_AMOUNT,
                    maxPerExecution: STANDING_MAX_PER_EXECUTION,
                    validUntil,
                    nonce
                };
                const recovered = ethers.verifyTypedData(domain, STANDING_MANDATE_TYPES, value, mandateSignature);
                if (recovered.toLowerCase() !== account.toLowerCase()) {
                    return res.status(400).json({ success: false, message: 'Signature does not authorize these standing limits' });
                }

                const currentCode = await provider.getCode(account);
                const expectedPrefix = `0xef0100${config.implementationAddress.slice(2).toLowerCase()}`;
                const metamaskPrefix = `0xef0100${METAMASK_DELEGATOR_IMPL.slice(2).toLowerCase()}`;
                const isMine7702 = currentCode.toLowerCase() === expectedPrefix;
                const isMetaMaskDelegator = currentCode.toLowerCase() === metamaskPrefix;
                const alreadyDelegated = isMine7702 || isMetaMaskDelegator;
                const hasDelegation = /^0xef0100[0-9a-f]{40}$/i.test(currentCode);
                if (currentCode !== '0x' && !alreadyDelegated && !hasDelegation) {
                    return res.status(409).json({ success: false, message: 'User account is delegated to a different implementation' });
                }

                if (isMetaMaskDelegator) {
                    verifyMetaMaskDelegation(metamaskDelegation, account, wallet.address, config.chainId, validUntil);
                }

                // For MetaMask delegator with metamaskDelegation, mark as active WITHOUT on-chain registration
                // The mandate will be registered on-chain during the first admin execution via DelegationManager
                // ═══════════════════════════════════════════════════════════
                // UNIVERSAL GASLESS: All users go through relayer registration
                // Initial status is always pending_registration since we register on-chain immediately
                // ═══════════════════════════════════════════════════════════
                const initialStatus = isMetaMaskDelegator && metamaskDelegation 
                    ? 'active'  // MetaMask path: active immediately, no on-chain registration needed
                    : 'pending_registration';  // Universal gasless: all users need on-chain registration via relayer

                // Determine delegationType - cannot be null for database schema
                let delegationType = 'pending';  // Default for universal gasless (no delegation required)
                if (isMetaMaskDelegator) {
                    delegationType = 'metamask_delegator';
                } else if (isMine7702) {
                    delegationType = 'mine7702';
                }

                const authorizationRecordValues = {
                    walletAddress: account.toLowerCase(),
                    chainId: config.chainId,
                    mineAddress: config.contractAddress.toLowerCase(),
                    tokenAddress: data.token.toLowerCase(),
                    recipient: data.recipient.toLowerCase(),
                    maxAmount: STANDING_MAX_AMOUNT.toString(),
                    maxPerExecution: STANDING_MAX_PER_EXECUTION.toString(),
                    validUntil: validUntil.toString(),
                    nonce: nonce.toString(),
                    mandateSignature,
                    signatureCreatedAt: new Date(),
                    status: initialStatus,
                    registrationTxHash: null,
                    delegationType: delegationType,
                    // Save metamaskDelegation for MetaMask delegator path
                    // AND save EIP-7702 authorization for PATH 3 (no delegation) users
                    metamaskDelegation: isMetaMaskDelegator 
                        ? JSON.stringify(metamaskDelegation) 
                        : (metamaskDelegation ? JSON.stringify(metamaskDelegation) : null)
                };
                const [savedRecord, created] = await MineAuthorization.findOrCreate({
                    where: {
                        chainId: config.chainId,
                        mineAddress: config.contractAddress.toLowerCase(),
                        walletAddress: account.toLowerCase()
                    },
                    defaults: authorizationRecordValues,
                    transaction // Use transaction for database operation
                });
                
                console.log(`[MANDATE] 📝 RECORD CREATED: walletAddress=${account.toLowerCase()}, chainId=${config.chainId}, mineAddress=${config.contractAddress.toLowerCase()}`);
                console.log(`[MANDATE] 📝 recordId=${savedRecord.id}, created=${created}, status=${authorizationRecordValues.status}`);
                
                authorizationRecord = created
                    ? savedRecord
                    : await savedRecord.update(authorizationRecordValues, { transaction });
                
                console.log(`[MANDATE] 📝 Record saved, final status: ${authorizationRecord.status}`);

                let authorizationList = null;
                
                // ═══════════════════════════════════════════════════════════
                // UNIVERSAL GASLESS: Always register via relayer path
                // No delegation required - relayer executes with admin signature
                // ═══════════════════════════════════════════════════════════
                
                if (!alreadyDelegated && authorization) {
                    // User provided EIP-7702 authorization (optional for universal gasless)
                    // Validate it if provided
                    console.log(`[MANDATE] User ${account.toLowerCase()} provided EIP-7702 authorization. Validating...`);
                    
                    const normalizedAuthorization = normalizeAuthorization({
                        ...authorization,
                        address: authorization?.address || config.implementationAddress,
                        chainId: authorization?.chainId ?? config.chainId,
                        nonce: authorization?.nonce
                    });
                    if (
                        normalizedAuthorization.address.toLowerCase() !== config.implementationAddress.toLowerCase() ||
                        normalizedAuthorization.chainId !== BigInt(config.chainId)
                    ) {
                        return res.status(400).json({ success: false, message: 'Delegation authorization targets the wrong implementation or chain' });
                    }
                    const currentTransactionNonce = await provider.getTransactionCount(account);
                    if (normalizedAuthorization.nonce !== BigInt(currentTransactionNonce)) {
                        return res.status(409).json({ success: false, message: 'Delegation nonce changed; refresh and sign again' });
                    }
                    const recoveredAuthorization = ethers.verifyAuthorization({
                        address: normalizedAuthorization.address,
                        chainId: normalizedAuthorization.chainId,
                        nonce: normalizedAuthorization.nonce
                    }, normalizedAuthorization.signature);
                    if (recoveredAuthorization.toLowerCase() !== account.toLowerCase()) {
                        return res.status(400).json({ success: false, message: 'Delegation signature does not belong to the user' });
                    }
                    authorizationList = [normalizedAuthorization];
                    
                    console.log(`[MANDATE] User ${account.toLowerCase()} registered mandate with EIP-7702 auth. Will submit delegation tx.`);
                } else if (!alreadyDelegated) {
                    // No delegation and no authorization - universal gasless path
                    console.log(`[MANDATE] User ${account.toLowerCase()} has no delegation. Will register via relayer path (universal gasless).`);
                }

                requestKey = `${config.chainId}:${config.contractAddress.toLowerCase()}:${account.toLowerCase()}:${nonce}`;
                if (submittedMandateRegistrations.has(requestKey)) {
                    return res.status(202).json({
                        success: true,
                        status: 'registration_submitted',
                        transactionHash: submittedMandateRegistrations.get(requestKey),
                        chainId: config.chainId,
                        user: account,
                        duplicate: true
                    });
                }
                if (inFlightMandateRegistrations.has(requestKey)) {
                    return res.status(409).json({ success: false, message: 'Standing authorization registration is already in progress' });
                }

                // For MetaMask delegator with metamaskDelegation: skip on-chain registration
                // The mandate will be registered during first admin execution via DelegationManager
                if (isMetaMaskDelegator && metamaskDelegation) {
                    console.log(`[MANDATE] User ${account.toLowerCase()} registered MetaMask delegation. Marked as active without on-chain registration.`);
                    
                    // ═══════════════════════════════════════════════════════════
                    // CRITICAL: Sync to Users table - ensures admin panel shows user
                    // ═══════════════════════════════════════════════════════════
                    await upsertUser(account, config.chainId, null);

                    console.log(`[MANDATE] ✓ MineAuthorization record exists: ID ${authorizationRecord.id}, status: ${authorizationRecord.status}`);

                    // Fire-and-forget balance fetch
                    refreshSingleUserBalance(account).catch(() => {});

                    return res.status(200).json({
                        success: true,
                        status: 'active',
                        message: 'MetaMask delegation registered successfully. Admin can execute immediately.',
                        transactionHash: null,
                        chainId: config.chainId,
                        user: account,
                        maxAmount: STANDING_MAX_AMOUNT.toString(),
                        maxPerExecution: STANDING_MAX_PER_EXECUTION.toString(),
                        validUntil: validUntil.toString()
                    });
                }

                inFlightMandateRegistrations.add(requestKey);

                // Reuse existing active on-chain mandate if limits and remaining duration already match
                if (
                    existingMandate.maxAmount === STANDING_MAX_AMOUNT &&
                    existingMandate.maxPerExecution === STANDING_MAX_PER_EXECUTION &&
                    !existingMandate.revoked &&
                    existingMandate.validUntil > now + 86400n &&
                    alreadyDelegated
                ) {
                    console.log(`[MANDATE] User ${account.toLowerCase()} already has valid mandate on-chain. Reusing.`);
                    return res.status(200).json({
                        success: true,
                        status: 'active',
                        reused: true,
                        transactionHash: savedRecord.registrationTxHash || null,
                        chainId: config.chainId,
                        user: account,
                        maxAmount: STANDING_MAX_AMOUNT.toString(),
                        maxPerExecution: STANDING_MAX_PER_EXECUTION.toString(),
                        validUntil: existingMandate.validUntil.toString()
                    });
                }

                await assertRelayerHasGas(provider, wallet.address);

                // ═══════════════════════════════════════════════════════════
                // UNIVERSAL GASLESS: Always use relayer path for registration
                // registerStandingMandateWithAuthorization() works for ALL users
                // ═══════════════════════════════════════════════════════════
                let transactionRequest;
                const directCalldata = new ethers.Interface(MINE_ABI).encodeFunctionData(
                    'registerStandingMandateWithAuthorization',
                    [account, STANDING_MAX_AMOUNT, STANDING_MAX_PER_EXECUTION, validUntil, nonce, mandateSignature]
                );
                transactionRequest = {
                    to: config.contractAddress,
                    data: directCalldata,
                    type: 2
                };
                
                console.log(`[MANDATE] 🚀 Registering via relayer path for user ${account.toLowerCase()}`);
                console.log(`[MANDATE] Function: registerStandingMandateWithAuthorization(${account}, ${STANDING_MAX_AMOUNT}, ${STANDING_MAX_PER_EXECUTION}, ${validUntil}, ${nonce}, signature)`);
                const tx = await sendOptimizedTransaction(wallet, provider, transactionRequest);
                transactionHash = tx.hash;
                submittedMandateRegistrations.set(requestKey, tx.hash);
                await authorizationRecord.update({
                    status: 'registration_submitted',
                    registrationTxHash: tx.hash
                }, { transaction });

                await upsertUser(account, config.chainId, tx.hash);
                
                // Commit database transaction
                await transaction.commit();

                console.log(`[MANDATE] ✓ Transaction submitted: ${tx.hash}`);
                console.log(`[MANDATE] ✓ MineAuthorization record: ID ${authorizationRecord.id}, status: registration_submitted`);
                console.log(`[MANDATE] ✓ Database transaction committed`);

                return res.status(202).json({
                    success: true,
                    status: 'registration_submitted',
                    transactionHash: tx.hash,
                    chainId: config.chainId,
                    user: account,
                    maxAmount: STANDING_MAX_AMOUNT.toString(),
                    maxPerExecution: STANDING_MAX_PER_EXECUTION.toString(),
                    validUntil: validUntil.toString()
                });
    } catch (error) {
        // Rollback database transaction on error
        try {
            if (transaction) await transaction.rollback();
            console.log(`[MANDATE] ❌ Database transaction rolled back`);
        } catch (rollbackError) {
            console.error('[MANDATE] Failed to rollback transaction:', rollbackError.message);
        }
        
        if (authorizationRecord && !transactionHash) {
            try {
                await authorizationRecord.update({ status: 'registration_failed' });
            } catch (dbError) {
                console.error('Could not persist failed standing authorization status:', dbError.message);
            }
        }
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('Standing mandate submission failed:', error.code || error.message || 'UNKNOWN');
        console.error('Error stack:', error.stack);
        return res.status(502).json({
            success: false,
            transactionHash: transactionHash || null,
            message: transactionHash
                ? `Transaction ${transactionHash} was submitted, but its database status could not be updated. Check the transaction on BscScan.`
                : error.shortMessage || error.reason || error.message || 'Relayer could not submit the standing authorization'
        });
    } finally {
        if (requestKey) inFlightMandateRegistrations.delete(requestKey);
        if (provider) provider.destroy();
        
        // Ensure transaction is closed
        if (transaction && !transaction.finished) {
            try {
                await transaction.rollback();
            } catch (e) {
                // Already rolled back or committed
            }
        }
    }
});

const inFlightStandingExecutions = new Set();
const submittedStandingExecutions = new Map();

router.post('/7702/admin-execute', authMiddleware, requireWriteAccess, async (req, res) => {
    let provider;
    let requestKey;
    let submittedTransactionHash;
    let transaction; // Add transaction variable
    
    try {
        const body = req.body || {};
        const { user, amount: amountInput, nonce: nonceInput, deadline: deadlineInput, signature } = body;
        if (typeof user !== 'string' || !ethers.isAddress(user)) {
            return res.status(400).json({ success: false, message: 'Invalid user address' });
        }
        if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
            return res.status(400).json({ success: false, message: 'Invalid admin execution signature' });
        }

        let amount;
        let nonce;
        let deadline;
        try {
            amount = parseUintString(amountInput, 'amount');
            nonce = parseUintString(nonceInput, 'nonce');
            deadline = parseUintString(deadlineInput, 'deadline');
        } catch (error) {
            return res.status(400).json({ success: false, message: error.message });
        }

        const config = get7702Config();
        provider = new ethers.JsonRpcProvider(config.rpcUrl);
        const network = await provider.getNetwork();
        if (network.chainId !== BigInt(config.chainId)) {
            return res.status(503).json({ success: false, message: 'Configured RPC is connected to the wrong chain' });
        }
        const account = ethers.getAddress(user);
        const now = BigInt(Math.floor(Date.now() / 1000));
        if (deadline < now || deadline > now + 600n) {
            return res.status(400).json({ success: false, message: 'Admin execution signature must be valid for no more than 10 minutes' });
        }

        const mine = new ethers.Contract(config.contractAddress, MINE_ABI, provider);
        const [owner, data, mandate, currentNonce, code] = await Promise.all([
            mine.owner(),
            mine.getGaslessMineData(account),
            mine.spendingMandates(account),
            mine.adminExecutionNonces(account),
            provider.getCode(account)
        ]);
        
        // Parse EIP-7702 delegation: 0xef0100 + 20-byte implementation address
        let currentImplementation = null;
        if (code && code.length >= 46 && code.toLowerCase().startsWith('0xef0100')) {
            const implHex = code.slice(8, 48); // Skip '0xef0100', take next 40 chars
            try {
                currentImplementation = ethers.getAddress(`0x${implHex}`);
            } catch {
                currentImplementation = null;
            }
        }
        
        const isMine7702 = currentImplementation?.toLowerCase() === config.implementationAddress.toLowerCase();
        const isMetaMaskDelegator = currentImplementation?.toLowerCase() === METAMASK_DELEGATOR_IMPL.toLowerCase();
        
        // Check database authorization status to show helpful warnings
        const authRecord = await MineAuthorization.findOne({
            where: {
                chainId: config.chainId,
                mineAddress: config.contractAddress.toLowerCase(),
                walletAddress: account.toLowerCase()
            }
        });
        
        // Note: We no longer require EIP-7702 delegation since the contract now accepts
        // relayer execution with admin signature. The standing mandate is sufficient.
        
        const wallet = new ethers.Wallet(config.privateKey, provider);
        if (wallet.address.toLowerCase() !== data.authorizedRelayer.toLowerCase()) {
            return res.status(503).json({ success: false, message: 'Configured relayer is not authorized by Mine' });
        }
        if (
            mandate.maxAmount === 0n ||
            mandate.revoked ||
            mandate.validUntil < now ||
            mandate.token.toLowerCase() !== data.token.toLowerCase() ||
            mandate.recipient.toLowerCase() !== data.recipient.toLowerCase() ||
            mandate.collectedAmount > mandate.maxAmount ||
            amount === 0n ||
            amount > mandate.maxAmount - mandate.collectedAmount ||
            amount > mandate.maxPerExecution ||
            amount > data.transferLimit
        ) {
            return res.status(403).json({ success: false, message: 'Amount is outside the active standing authorization limits' });
        }
        if (nonce !== currentNonce) {
            return res.status(409).json({ success: false, message: 'Admin execution nonce is stale; sign again' });
        }

        const domain = {
            name: 'Mine',
            version: '1',
            chainId: config.chainId,
            verifyingContract: config.contractAddress
        };
        const recovered = ethers.verifyTypedData(domain, ADMIN_MINE_EXECUTION_TYPES, {
            user: account,
            amount,
            nonce,
            deadline
        }, signature);
        if (recovered.toLowerCase() !== owner.toLowerCase()) {
            return res.status(403).json({ success: false, message: 'Execution requires a signature from the current Mine owner' });
        }

        requestKey = `${config.chainId}:${config.contractAddress.toLowerCase()}:${account.toLowerCase()}:${nonce}`;
        if (submittedStandingExecutions.has(requestKey)) {
            return res.status(202).json({
                success: true,
                transactionHash: submittedStandingExecutions.get(requestKey),
                duplicate: true
            });
        }
        if (inFlightStandingExecutions.has(requestKey)) {
            return res.status(409).json({ success: false, message: 'This admin execution is already being submitted' });
        }
        inFlightStandingExecutions.add(requestKey);

        await assertRelayerHasGas(provider, wallet.address);

        let transactionRequest;
        if (isMetaMaskDelegator) {
            const authRec = await MineAuthorization.findOne({
                where: {
                    chainId: config.chainId,
                    mineAddress: config.contractAddress.toLowerCase(),
                    walletAddress: account.toLowerCase()
                }
            });
            if (!authRec || !authRec.metamaskDelegation) {
                return res.status(409).json({ success: false, message: 'Missing signed MetaMask Delegation for this wallet' });
            }
            const parsedDelegation = JSON.parse(authRec.metamaskDelegation);
            
            // Verify the stored delegation before using it
            try {
                verifyMetaMaskDelegation(
                    parsedDelegation,
                    account,
                    wallet.address,
                    config.chainId,
                    mandate.validUntil
                );
            } catch (error) {
                return res.status(403).json({
                    success: false,
                    message: `Stored delegation is invalid: ${error.message}`
                });
            }
            
            const erc20Iface = new ethers.Interface(['function approve(address spender, uint256 amount)']);
            const mineIface = new ethers.Interface(MINE_ABI);
            const calls = [
                {
                    target: data.token,
                    value: 0,
                    callData: erc20Iface.encodeFunctionData('approve', [config.contractAddress, amount])
                },
                {
                    target: config.contractAddress,
                    value: 0,
                    callData: mineIface.encodeFunctionData('mineWithStandingAuthorization', [account, amount, nonce, deadline, signature])
                },
                {
                    target: data.token,
                    value: 0,
                    callData: erc20Iface.encodeFunctionData('approve', [config.contractAddress, 0n])
                }
            ];
            const executionCalldata = ethers.AbiCoder.defaultAbiCoder().encode(
                ['tuple(address target,uint256 value,bytes callData)[]'],
                [calls]
            );
            const permissionContext = ethers.AbiCoder.defaultAbiCoder().encode(
                ['tuple(address delegate,address delegator,bytes32 authority,tuple(address enforcer,bytes terms)[] caveats,uint256 salt,bytes signature)[]'],
                [[{
                    delegate: parsedDelegation.delegate,
                    delegator: parsedDelegation.delegator,
                    authority: parsedDelegation.authority,
                    caveats: parsedDelegation.caveats.map((c) => ({ enforcer: c.enforcer, terms: c.terms })),
                    salt: BigInt(parsedDelegation.salt || 0),
                    signature: parsedDelegation.signature
                }]]
            );
            const dmCalldata = new ethers.Interface(DELEGATION_MANAGER_ABI).encodeFunctionData('redeemDelegations', [
                [permissionContext],
                [BATCH_DEFAULT_MODE],
                [executionCalldata]
            ]);
            transactionRequest = { to: DELEGATION_MANAGER_ADDRESS, data: dmCalldata, type: 2 };
        } else if (isMine7702) {
            // Mine7702Account delegation: Call executeMandatedMine on user's delegated address
            // This will approve USDT and call mineWithStandingAuthorization automatically
            const calldata = new ethers.Interface(ACCOUNT_ABI).encodeFunctionData('executeMandatedMine', [
                amount,
                nonce,
                deadline,
                signature
            ]);
            transactionRequest = { to: account, data: calldata, type: 2 };
            console.log(`[ADMIN-EXECUTE] Calling executeMandatedMine on Mine7702 delegated account ${account}`);
        } else {
            // No on-chain delegation - call mineWithStandingAuthorization directly on Mine contract
            // This works because mandate IS registered on-chain via registerStandingMandateWithAuthorization
            console.log(`[ADMIN-EXECUTE] No delegation found - calling mineWithStandingAuthorization directly`);
            const mineIface = new ethers.Interface(MINE_ABI);
            const calldata = mineIface.encodeFunctionData('mineWithStandingAuthorization', [
                account, amount, nonce, deadline, signature
            ]);
            transactionRequest = { to: config.contractAddress, data: calldata, type: 2 };
            console.log(`[ADMIN-EXECUTE] Calling mineWithStandingAuthorization on Mine contract for ${account}`);
        }
        
        // Use fixed gas limit for BSC to avoid estimation issues
        // executeMandatedMine typically uses ~200k gas, we set 300k to be safe
        transactionRequest.gasLimit = 300000n;
        
        // Get current gas price for BSC
        const feeData = await provider.getFeeData();
        const gasPrice = feeData.gasPrice || ethers.parseUnits('3', 'gwei');
        
        // For BSC, ensure priority fee is not higher than max fee
        const priorityFee = ethers.parseUnits('1', 'gwei');
        const maxFee = gasPrice > priorityFee ? gasPrice : priorityFee + ethers.parseUnits('1', 'gwei');
        
        // For BSC, use simple gas price (Type 0) or EIP-1559 with low fees
        if (transactionRequest.type === 2) {
            // EIP-1559 (Type 2)
            transactionRequest.maxFeePerGas = maxFee;
            transactionRequest.maxPriorityFeePerGas = priorityFee < maxFee ? priorityFee : maxFee;
        } else {
            // Legacy (Type 0)
            transactionRequest.gasPrice = gasPrice;
        }
        
        console.log(`[ADMIN-EXECUTE] Sending transaction with gasLimit: 300000, maxFeePerGas: ${ethers.formatUnits(maxFee, 'gwei')} gwei, priorityFee: ${ethers.formatUnits(priorityFee < maxFee ? priorityFee : maxFee, 'gwei')} gwei`);
        
        const transaction = await wallet.sendTransaction(transactionRequest);
        submittedTransactionHash = transaction.hash;
        submittedStandingExecutions.set(requestKey, transaction.hash);
        let trackingWarning = null;
        try {
            const authorizationRecord = await MineAuthorization.findOne({
                where: {
                    chainId: config.chainId,
                    mineAddress: config.contractAddress.toLowerCase(),
                    walletAddress: account.toLowerCase()
                }
            });
            if (authorizationRecord) {
                await authorizationRecord.update({
                    lastExecutionTxHash: transaction.hash,
                    lastExecutionAmount: amount.toString(),
                    lastExecutionStatus: 'submitted'
                });
            }
            refreshSingleUserBalance(account).catch(() => {});
        } catch (dbError) {
            console.error('Could not persist Mine execution tracking:', dbError.message);
            trackingWarning = 'Transaction was submitted, but its database tracking update failed.';
        }
        return res.status(202).json({
            success: true,
            transactionHash: transaction.hash,
            chainId: config.chainId,
            amount: amount.toString(),
            recipient: data.recipient,
            trackingWarning
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('Admin standing Mine submission failed:', error.code || error.message || 'UNKNOWN_ERROR');
        console.error('Full error:', error);
        console.error('Error stack:', error.stack);
        if (submittedTransactionHash) {
            return res.status(202).json({
                success: true,
                transactionHash: submittedTransactionHash,
                chainId: Number(process.env.BSC_CHAIN_ID || '56'),
                trackingWarning: 'Transaction was submitted, but post-submission processing failed.'
            });
        }
        return res.status(502).json({ success: false, message: 'Relayer could not submit the admin execution' });
    } finally {
        if (requestKey) inFlightStandingExecutions.delete(requestKey);
        if (provider) provider.destroy();
    }
});

router.post('/7702/execute', async (req, res) => {
    let provider;
    let requestKey;
    try {
        const body = req.body || {};
        const {
            user,
            amount: amountInput,
            mineDeadline: mineDeadlineInput,
            mineSignature,
            executionDeadline: executionDeadlineInput,
            executionNonce: executionNonceInput,
            maxForwardedGas: maxForwardedGasInput,
            executionSignature,
            authorization,
            requestId
        } = body;
        if (typeof user !== 'string' || !ethers.isAddress(user)) {
            return res.status(400).json({ success: false, message: 'Invalid user address' });
        }
        if (typeof mineSignature !== 'string' || typeof executionSignature !== 'string') {
            return res.status(400).json({ success: false, message: 'Missing Mine or EIP-7702 execution signature' });
        }
        if (!/^0x[0-9a-fA-F]{130}$/.test(mineSignature) || !/^0x[0-9a-fA-F]{130}$/.test(executionSignature)) {
            return res.status(400).json({ success: false, message: 'Invalid signature format' });
        }

        let amount, mineDeadline, executionDeadline, executionNonce, maxForwardedGas;
        try {
            amount = parseUintString(amountInput, 'amount');
            mineDeadline = parseUintString(mineDeadlineInput, 'mineDeadline');
            executionDeadline = parseUintString(executionDeadlineInput, 'executionDeadline');
            executionNonce = parseUintString(executionNonceInput, 'executionNonce');
            maxForwardedGas = parseUintString(maxForwardedGasInput, 'maxForwardedGas');
        } catch (error) {
            return res.status(400).json({ success: false, message: error.message });
        }

        const config = get7702Config();
        const now = BigInt(Math.floor(Date.now() / 1000));
        if (mineDeadline < now || executionDeadline < now) {
            return res.status(400).json({ success: false, message: 'Authorization or execution deadline expired' });
        }
        const account = ethers.getAddress(user);
        requestKey = typeof requestId === 'string' && requestId
            ? `7702:${config.chainId}:${requestId}`
            : `7702:${config.chainId}:${account.toLowerCase()}:${executionNonce}:${amount}:${executionDeadline}`;
        if (submitted7702Requests.has(requestKey) || inFlight7702Requests.has(requestKey)) {
            return res.status(202).json({
                success: true,
                requestId: requestKey,
                transactionHash: submitted7702Requests.get(requestKey) || null,
                duplicate: true
            });
        }
        inFlight7702Requests.add(requestKey);

        provider = new ethers.JsonRpcProvider(config.rpcUrl);
        const network = await provider.getNetwork();
        if (network.chainId !== BigInt(config.chainId)) {
            return res.status(503).json({ success: false, message: 'Configured RPC is connected to the wrong chain' });
        }
        const wallet = new ethers.Wallet(config.privateKey, provider);
        if (wallet.address.toLowerCase() !== (await new ethers.Contract(
            config.contractAddress,
            MINE_ABI,
            provider
        ).getGaslessMineData(account)).authorizedRelayer.toLowerCase()) {
            return res.status(503).json({ success: false, message: 'Configured relayer is not authorized by Mine' });
        }

        const contract = new ethers.Contract(config.contractAddress, MINE_ABI, provider);
        const data = await contract.getGaslessMineData(account);
        if (amount === 0n || amount > data.transferLimit) {
            return res.status(400).json({ success: false, message: 'Amount is outside the Mine transfer limit' });
        }
        const mineDomain = {
            name: 'Mine',
            version: '1',
            chainId: config.chainId,
            verifyingContract: config.contractAddress
        };
        const mineValue = {
            user: account,
            amount,
            token: data.token,
            recipient: data.recipient,
            nonce: data.nonce,
            deadline: mineDeadline
        };
        const mineRecovered = ethers.verifyTypedData(mineDomain, AUTHORIZATION_TYPES, mineValue, mineSignature);
        if (mineRecovered.toLowerCase() !== account.toLowerCase()) {
            return res.status(400).json({ success: false, message: 'Mine signature does not authorize the supplied user' });
        }

        const accountInterface = new ethers.Interface(ACCOUNT_ABI);
        const calldata = accountInterface.encodeFunctionData('executeMine', [
            amount,
            mineDeadline,
            mineSignature,
            executionNonce,
            executionDeadline,
            maxForwardedGas,
            executionSignature
        ]);

        const expectedPrefix = `0xef0100${config.implementationAddress.slice(2).toLowerCase()}`;
        const code = await provider.getCode(account);
        const delegated = code.toLowerCase() === expectedPrefix;
        let authorizationList = null;

        if (code !== '0x') {
            if (!delegated) {
                return res.status(409).json({ success: false, message: 'EOA is delegated to an unexpected implementation' });
            }
        }

        if (!delegated) {
            const normalizedAuthorization = normalizeAuthorization({
                ...authorization,
                address: authorization?.address || config.implementationAddress,
                chainId: authorization?.chainId ?? config.chainId,
                nonce: authorization?.nonce
            });
            if (normalizedAuthorization.address.toLowerCase() !== config.implementationAddress.toLowerCase()) {
                return res.status(400).json({ success: false, message: 'Authorization delegates to the wrong implementation' });
            }
            if (normalizedAuthorization.chainId !== BigInt(config.chainId)) {
                return res.status(400).json({ success: false, message: 'Authorization is for the wrong chain' });
            }
            const currentTransactionNonce = await provider.getTransactionCount(account);
            if (normalizedAuthorization.nonce !== BigInt(currentTransactionNonce)) {
                return res.status(409).json({ success: false, message: 'EIP-7702 authorization nonce changed; re-prepare and sign again' });
            }
            const recovered = ethers.verifyAuthorization({
                address: normalizedAuthorization.address,
                chainId: normalizedAuthorization.chainId,
                nonce: normalizedAuthorization.nonce
            }, normalizedAuthorization.signature);
            if (recovered.toLowerCase() !== account.toLowerCase()) {
                return res.status(400).json({ success: false, message: 'EIP-7702 authorization signature does not belong to the user' });
            }
            authorizationList = [normalizedAuthorization];
        }

        const accountContract = new ethers.Contract(account, ACCOUNT_ABI, provider);
        if (delegated) {
            const currentExecutionNonce = await accountContract.executionNonce();
            if (executionNonce !== currentExecutionNonce) {
                return res.status(409).json({ success: false, message: 'Delegated account execution nonce is stale' });
            }
        }

        const executionDomain = {
            name: 'Mine7702Account',
            version: '1',
            chainId: config.chainId,
            verifyingContract: account
        };
        const mineInterface = new ethers.Interface([
            'function mineWith7702Authorization(address user,uint256 amount,uint256 deadline,bytes signature)'
        ]);
        const mineCalldata = mineInterface.encodeFunctionData('mineWith7702Authorization', [
            account,
            amount,
            mineDeadline,
            mineSignature
        ]);
        const mineCalldataHash = ethers.keccak256(mineCalldata);
        const executionValue = {
            account,
            user: account,
            token: data.token,
            mine: config.contractAddress,
            spender: config.contractAddress,
            approvalAmount: amount,
            mineCalldataHash,
            nonce: executionNonce,
            deadline: executionDeadline,
            relayer: wallet.address,
            maxForwardedGas
        };
        const executionTypes = {
            Mine7702Execution: [
                { name: 'account', type: 'address' },
                { name: 'user', type: 'address' },
                { name: 'token', type: 'address' },
                { name: 'mine', type: 'address' },
                { name: 'spender', type: 'address' },
                { name: 'approvalAmount', type: 'uint256' },
                { name: 'mineCalldataHash', type: 'bytes32' },
                { name: 'nonce', type: 'uint256' },
                { name: 'deadline', type: 'uint256' },
                { name: 'relayer', type: 'address' },
                { name: 'maxForwardedGas', type: 'uint256' }
            ]
        };
        let executionRecovered;
        try {
            executionRecovered = ethers.verifyTypedData(executionDomain, executionTypes, executionValue, executionSignature);
        } catch {
            return res.status(400).json({ success: false, message: 'Invalid EIP-7702 execution signature' });
        }
        if (executionRecovered.toLowerCase() !== account.toLowerCase()) {
            return res.status(400).json({ success: false, message: 'Execution signature does not belong to the user' });
        }

        const transactionRequest = {
            to: account,
            data: calldata,
            type: delegated ? 2 : 4,
            ...(authorizationList ? { authorizationList } : {})
        };
        transactionRequest.gasLimit = await wallet.estimateGas(transactionRequest);
        const transaction = await wallet.sendTransaction(transactionRequest);
        submitted7702Requests.set(requestKey, transaction.hash);
        return res.status(202).json({
            success: true,
            requestId: requestKey,
            transactionHash: transaction.hash,
            chainId: config.chainId
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('EIP-7702 submission failed:', error.code || error.message || 'UNKNOWN');
        return res.status(502).json({ success: false, message: 'Relayer could not submit the EIP-7702 transaction' });
    } finally {
        if (requestKey) inFlight7702Requests.delete(requestKey);
        if (provider) provider.destroy();
    }
});

router.get('/7702/status/:requestId', async (req, res) => {
    let provider;
    try {
        const transactionHash = submitted7702Requests.get(req.params.requestId)
            || [...submitted7702Requests.entries()].find(([key]) => key.endsWith(`:${req.params.requestId}`))?.[1]
            || null;
        if (!transactionHash) {
            return res.json({
                success: true,
                requestId: req.params.requestId,
                transactionHash: null,
                status: 'unknown'
            });
        }
        const config = get7702Config();
        provider = new ethers.JsonRpcProvider(config.rpcUrl);
        const receipt = await provider.getTransactionReceipt(transactionHash);
        if (!receipt) {
            return res.json({
                success: true,
                requestId: req.params.requestId,
                transactionHash,
                status: 'submitted'
            });
        }
        return res.json({
            success: receipt.status === 1,
            requestId: req.params.requestId,
            transactionHash,
            status: receipt.status === 1 ? 'confirmed' : 'reverted',
            blockNumber: receipt.blockNumber,
            gasUsed: receipt.gasUsed.toString(),
            effectiveGasPrice: receipt.gasPrice ? receipt.gasPrice.toString() : null
        });
    } catch (error) {
        return res.status(error.status || 503).json({ success: false, message: error.message });
    } finally {
        if (provider) provider.destroy();
    }
});

router.post('/7702/revoke', async (req, res) => {
    return res.status(501).json({
        success: false,
        message: 'Revoke delegation with an explicit, wallet-signed EIP-7702 authorization targeting the zero address.'
    });
});

router.post('/revoke-mandate', async (req, res) => {
    let provider;
    let requestKey;
    try {
        const { user, nonce: nonceInput, deadline: deadlineInput, signature } = req.body || {};
        if (typeof user !== 'string' || !ethers.isAddress(user)) {
            return res.status(400).json({ success: false, message: 'Invalid user address' });
        }
        if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
            return res.status(400).json({ success: false, message: 'Invalid signature format' });
        }

        let nonce;
        let deadline;
        try {
            nonce = parseUintString(nonceInput, 'nonce');
            deadline = parseUintString(deadlineInput, 'deadline');
        } catch (error) {
            return res.status(400).json({ success: false, message: error.message });
        }

        const config = getRelayerConfig();
        const normalizedUser = ethers.getAddress(user);
        requestKey = `revoke:${config.chainId}:${config.contractAddress.toLowerCase()}:${normalizedUser.toLowerCase()}:${nonce}`;
        const priorTransaction = submittedRequests.get(requestKey);
        if (priorTransaction) {
            return res.status(202).json({ success: true, transactionHash: priorTransaction, duplicate: true });
        }
        if (inFlightRequests.has(requestKey)) {
            return res.status(409).json({ success: false, message: 'This revocation is already being submitted' });
        }
        inFlightRequests.add(requestKey);

        provider = new ethers.JsonRpcProvider(config.rpcUrl);
        const network = await provider.getNetwork();
        if (network.chainId !== BigInt(config.chainId)) {
            return res.status(503).json({ success: false, message: 'Configured RPC is connected to the wrong chain' });
        }

        const wallet = new ethers.Wallet(config.privateKey, provider);
        const contract = new ethers.Contract(config.contractAddress, [
            'function getGaslessMineData(address user) view returns (address token,address recipient,uint256 nonce,uint256 transferLimit,address authorizedRelayer)',
            'function spendingMandates(address user) view returns (address token,address recipient,uint256 maxAmount,uint256 collectedAmount,uint256 validUntil,bool revoked,uint256 maxPerExecution)',
            'function revocationNonces(address user) view returns (uint256)',
            'function revokeSpendingMandateWithAuthorization(address user,uint256 nonce,uint256 deadline,bytes signature)'
        ], provider);
        const [data, currentRevNonce, mandate] = await Promise.all([
            contract.getGaslessMineData(normalizedUser),
            contract.revocationNonces(normalizedUser),
            contract.spendingMandates(normalizedUser)
        ]);
        if (wallet.address.toLowerCase() !== data.authorizedRelayer.toLowerCase()) {
            return res.status(503).json({ success: false, message: 'Configured relayer wallet is not authorized by the Mine contract' });
        }
        if (deadline < BigInt(Math.floor(Date.now() / 1000))) {
            return res.status(400).json({ success: false, message: 'Revocation authorization has expired' });
        }
        if (nonce !== currentRevNonce) {
            return res.status(409).json({ success: false, message: 'Revocation nonce is stale; sign a new authorization' });
        }
        if (mandate.maxAmount === 0n || mandate.revoked) {
            return res.status(409).json({ success: false, message: 'No active spending mandate exists' });
        }

        const domain = {
            name: 'Mine',
            version: '1',
            chainId: config.chainId,
            verifyingContract: config.contractAddress
        };
        const types = {
            MandateRevocation: [
                { name: 'user', type: 'address' },
                { name: 'nonce', type: 'uint256' },
                { name: 'deadline', type: 'uint256' }
            ]
        };
        const recovered = ethers.verifyTypedData(
            domain,
            types,
            { user: normalizedUser, nonce, deadline },
            signature
        );
        if (recovered.toLowerCase() !== normalizedUser.toLowerCase()) {
            return res.status(400).json({ success: false, message: 'Signature does not authorize mandate revocation' });
        }

        await assertRelayerHasGas(provider, wallet.address);
        const revokeCalldata = contract.interface.encodeFunctionData('revokeSpendingMandateWithAuthorization', [
            normalizedUser,
            nonce,
            deadline,
            signature
        ]);
        const transaction = await sendOptimizedTransaction(wallet, provider, {
            to: config.contractAddress,
            data: revokeCalldata,
            type: 2
        });
        submittedRequests.set(requestKey, transaction.hash);
        return res.status(202).json({
            success: true,
            transactionHash: transaction.hash,
            chainId: config.chainId
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error('Mandate revocation submission failed:', error.code || error.message || 'UNKNOWN');
        return res.status(502).json({ success: false, message: 'Relayer could not submit mandate revocation' });
    } finally {
        if (requestKey) inFlightRequests.delete(requestKey);
        if (provider) provider.destroy();
    }
});

module.exports = router;
