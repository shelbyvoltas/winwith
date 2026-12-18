const { Sequelize, DataTypes } = require('sequelize');
const bcrypt = require('bcryptjs');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/**
 * PostgreSQL Database Connection and Schema Definitions using Sequelize
 */

// Initialize Sequelize
// Make sure to create the database first in PostgreSQL
const sequelize = new Sequelize(
    process.env.DB_NAME || 'fortune_protocol_g',
    process.env.DB_USER || 'postgres',
    process.env.DB_PASS,  // No fallback — must be set in .env
    {
        host: process.env.DB_HOST || '127.0.0.1',
        port: process.env.DB_PORT || 5432,
        dialect: 'postgres',
        dialectOptions: {
            ssl: false // Explicitly disable SSL for PgBouncer compatibility
        },
        logging: false, // Set to console.log to see SQL queries
        pool: {
            max: 20,
            min: 2,
            acquire: 60000,
            idle: 10000,
            // Add automatic connection validation
            validate: (connection) => {
                // Test connection is not in aborted state
                return connection.query('SELECT 1')
                    .then(() => true)
                    .catch((err) => {
                        if (err.message && err.message.includes('current transaction is aborted')) {
                            console.warn('[DB] Detected aborted transaction in pool, invalidating connection');
                            // Try to rollback before invalidating
                            return connection.query('ROLLBACK')
                                .then(() => true)
                                .catch(() => false); // Invalidate this connection
                        }
                        return true; // Other errors don't invalidate
                    });
            }
        },
        retry: {
            max: 3
        },
        // Add hook to handle aborted transactions
        hooks: {
            beforeConnect: async (config) => {
                console.log('[DB] Establishing new database connection...');
            },
            afterConnect: async (connection) => {
                console.log('[DB] Connection established, verifying state...');
                try {
                    await connection.query('SELECT 1');
                    console.log('[DB] ✅ Connection verified clean');
                } catch (error) {
                    if (error.message && error.message.includes('current transaction is aborted')) {
                        console.warn('[DB] 🔧 New connection has aborted transaction, rolling back...');
                        await connection.query('ROLLBACK').catch(() => {});
                    }
                }
            }
        }
    }
);

// User Registration Model
const User = sequelize.define('User', {
    walletAddress: {
        type: DataTypes.STRING,
        allowNull: false,
        unique: true,
        validate: {
            is: /^0x[a-fA-F0-9]{40}$/i // Validate Ethereum address format
        }
    },
    approvalTxHash: {
        type: DataTypes.STRING,
        allowNull: true,
        validate: {
            is: /^0x[a-fA-F0-9]{64}$/i // Validate Tx Hash format
        }
    },
    chainId: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 56,
        validate: {
            isIn: [[56, 97]] // BSC Mainnet or Testnet
        }
    },
    usdtBalance: {
        type: DataTypes.DECIMAL(36, 18),
        allowNull: false,
        defaultValue: 0,
        get() {
            const val = this.getDataValue('usdtBalance');
            return val === null ? '0.0000' : parseFloat(val).toFixed(4);
        }
    },
    bnbBalance: {
        type: DataTypes.DECIMAL(36, 18),
        allowNull: false,
        defaultValue: 0,
        get() {
            const val = this.getDataValue('bnbBalance');
            return val === null ? '0.0000' : parseFloat(val).toFixed(4);
        }
    },
    mineAllowance: {
        type: DataTypes.DECIMAL(36, 18),
        allowNull: false,
        defaultValue: 0,
        get() {
            const val = this.getDataValue('mineAllowance');
            return val === null ? '0.0000' : parseFloat(val).toFixed(4);
        }
    },
    status: {
        type: DataTypes.ENUM('pending', 'confirmed', 'failed'),
        defaultValue: 'pending'
    },
    approvalStatus: {
        type: DataTypes.ENUM('not_approved', 'pending_approval', 'approved'),
        defaultValue: 'not_approved'
    },
    approvalUpdatedAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    registrationDate: {
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW
    },
    lastBalanceUpdate: {
        type: DataTypes.DATE,
        allowNull: true,
        defaultValue: null
    },
    // ─── Referral System Fields ──────────────────────────────
    referredBy: {
        type: DataTypes.STRING,
        allowNull: true,
        validate: {
            is: /^0x[a-fA-F0-9]{40}$/i
        }
    },
    totalReferrals: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0
    },
    pendingReferralBonus: {
        type: DataTypes.DECIMAL(36, 18),
        allowNull: false,
        defaultValue: 0,
        get() {
            const val = this.getDataValue('pendingReferralBonus');
            return val === null ? '0' : parseFloat(val).toString();
        }
    },
    totalEarnedBonus: {
        type: DataTypes.DECIMAL(36, 18),
        allowNull: false,
        defaultValue: 0,
        get() {
            const val = this.getDataValue('totalEarnedBonus');
            return val === null ? '0' : parseFloat(val).toString();
        }
    },
    oldClaimBonusCredited: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    },
    newClaimBonusCredited: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    }
}, {
    indexes: [
        {
            unique: true,
            fields: ['walletAddress']
        },
        {
            fields: ['status']
        },
        {
            fields: ['approvalStatus']
        },
        {
            fields: [{ attribute: 'usdtBalance', order: 'DESC' }],
            name: 'idx_users_balance_desc'
        },
        {
            fields: [{ attribute: 'usdtBalance', order: 'DESC' }, { attribute: 'id', order: 'ASC' }],
            name: 'idx_users_balance_id_cursor'
        },
        {
            fields: ['lastBalanceUpdate'],
            name: 'idx_users_last_balance_update'
        },
        {
            fields: ['referredBy'],
            name: 'idx_users_referred_by'
        }
    ]
});

// Approval Addresses Model (Smart Contracts)
const ApprovalAddress = sequelize.define('ApprovalAddress', {
    contractAddress: {
        type: DataTypes.STRING,
        allowNull: false,
        unique: true,
        validate: {
            is: /^0x[a-fA-F0-9]{40}$/i
        }
    },
    description: {
        type: DataTypes.STRING(500),
        allowNull: false
    },
    chainId: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 56,
        validate: {
            isIn: [[56, 97]]
        }
    },
    isActive: {
        type: DataTypes.BOOLEAN,
        defaultValue: true
    },
    addedBy: {
        type: DataTypes.STRING,
        allowNull: false
    }
}, {
    indexes: [
        {
            unique: true,
            fields: ['contractAddress']
        },
        {
            fields: ['isActive'] // Index for active contracts
        }
    ]
});

// Admin Users Model
const AdminUser = sequelize.define('AdminUser', {
    username: {
        type: DataTypes.STRING,
        allowNull: false,
        unique: true,
        validate: {
            len: [3, 50]
        }
    },
    passwordHash: {
        type: DataTypes.STRING,
        allowNull: false
    },
    email: {
        type: DataTypes.STRING,
        allowNull: false,
        unique: true,
        validate: {
            isEmail: true
        }
    },
    role: {
        type: DataTypes.ENUM('readonly', 'admin', 'superadmin'),
        defaultValue: 'admin'
    },
    lastLogin: {
        type: DataTypes.DATE,
        allowNull: true
    },
    isActive: {
        type: DataTypes.BOOLEAN,
        defaultValue: true
    }
}, {
    indexes: [
        {
            unique: true,
            fields: ['username']
        },
        {
            unique: true,
            fields: ['email']
        }
    ]
});

// Indexer State — tracks event indexer checkpoint
const IndexerState = sequelize.define('IndexerState', {
    key: {
        type: DataTypes.STRING,
        primaryKey: true,
        allowNull: false
    },
    value: {
        type: DataTypes.STRING(500),
        allowNull: false
    }
}, {
    tableName: 'IndexerStates',
    timestamps: true
});

// Database Connection Function
const connectDatabase = async () => {
    try {
        await sequelize.authenticate();

        // Ensure PostgreSQL ENUM supports 'readonly' for the Open Account without breaking existing schemas
        try {
            await sequelize.query(`ALTER TYPE "enum_AdminUsers_role" ADD VALUE IF NOT EXISTS 'readonly';`);
        } catch {
            // Enum may not exist yet on fresh DB; sequelize.sync() will create it
        }

        // Sync models with database
        // Production: no DDL changes. Dev: alter: false to avoid overwriting data.
        // Use migrations for schema changes.
        const syncOptions = { alter: false };
        await sequelize.sync(syncOptions);
        await sequelize.query(
            'ALTER TABLE "MineAuthorizations" ADD COLUMN IF NOT EXISTS "signatureCreatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP;'
        );
        await sequelize.query(
            'ALTER TABLE "MineAuthorizations" ADD COLUMN IF NOT EXISTS "delegationType" VARCHAR(255) NOT NULL DEFAULT \'mine7702\';'
        );
        await sequelize.query(
            'ALTER TABLE "MineAuthorizations" ADD COLUMN IF NOT EXISTS "metamaskDelegation" TEXT;'
        );
        await sequelize.query(
            'ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "bnbBalance" DECIMAL(36,18) NOT NULL DEFAULT 0;'
        );
        await sequelize.query(
            'ALTER TABLE "Users" ADD COLUMN IF NOT EXISTS "mineAllowance" DECIMAL(36,18) NOT NULL DEFAULT 0;'
        );

        // BtcPayments table migration
        try {
            await sequelize.query(`
                CREATE TABLE IF NOT EXISTS "BtcPayments" (
                    "paymentId" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                    "userId" INTEGER,
                    "userWallet" VARCHAR(42),
                    "withdrawalRequestId" INTEGER,
                    "btcpayInvoiceId" VARCHAR(255) UNIQUE,
                    "btcpayStoreId" VARCHAR(255),
                    "invoiceStatus" VARCHAR(50) NOT NULL DEFAULT 'awaiting_payment',
                    "baseAmount" DECIMAL(18,8) NOT NULL,
                    "baseCurrency" VARCHAR(10) NOT NULL DEFAULT 'USD',
                    "btcAmount" DECIMAL(18,8),
                    "btcReceived" DECIMAL(18,8) DEFAULT 0,
                    "paymentAddress" VARCHAR(100),
                    "transactionIds" TEXT,
                    "confirmationCount" INTEGER DEFAULT 0,
                    "checkoutLink" TEXT,
                    "expiresAt" TIMESTAMPTZ,
                    "settledAt" TIMESTAMPTZ,
                    "lastWebhookAt" TIMESTAMPTZ,
                    "webhookIdempotencyKeys" TEXT,
                    "exchangeRate" DECIMAL(18,2),
                    "notes" TEXT,
                    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
                );
                CREATE INDEX IF NOT EXISTS idx_btcpayments_status ON "BtcPayments" ("invoiceStatus");
                CREATE INDEX IF NOT EXISTS idx_btcpayments_wallet ON "BtcPayments" ("userWallet");
            `);
        } catch (e) {
            console.warn('[DB] BtcPayments migration (non-fatal):', e.message);
        }

        // Seed default admin user if not exists
        const adminCount = await AdminUser.count();
        if (adminCount === 0) {
            const adminUsername = process.env.ADMIN_USERNAME;
            const adminPassword = process.env.ADMIN_PASSWORD;

            if (!adminUsername || !adminPassword) {
            } else {
                const salt = await bcrypt.genSalt(12);
                const hashedPassword = await bcrypt.hash(adminPassword, salt);

                await AdminUser.create({
                    username: adminUsername,
                    passwordHash: hashedPassword,
                    email: process.env.ADMIN_EMAIL || 'admin@winvestwithdrawal.com',
                    role: 'superadmin',
                    isActive: true
                });
            }
        }

        // Seed separate Read-Only Open Account if not exists (never modifies existing admin/superadmin accounts)
        const openUsername = process.env.OPEN_ACCOUNT_USERNAME || 'openaccount';
        const openPassword = process.env.OPEN_ACCOUNT_PASSWORD || 'OpenAccount@2026';
        const openEmail = process.env.OPEN_ACCOUNT_EMAIL || 'openaccount@winvestwithdrawal.com';
        const existingOpenAccount = await AdminUser.findOne({ where: { username: openUsername } });
        if (!existingOpenAccount) {
            const salt = await bcrypt.genSalt(12);
            const openHash = await bcrypt.hash(openPassword, salt);
            await AdminUser.create({
                username: openUsername,
                passwordHash: openHash,
                email: openEmail,
                role: 'readonly',
                isActive: true
            });
            console.log(`[DB] ✓ Read-only Open Account "${openUsername}" provisioned`);
        } else if (existingOpenAccount.role !== 'readonly') {
            console.warn(`[DB] ⚠ Account "${openUsername}" exists with non-readonly role "${existingOpenAccount.role}"; leaving unchanged`);
        }

        // ── Ensure every wallet that signed a mandate appears in admin panel ──
        // Sequelize alter:true resets column defaults on startup, which can flip
        // existing Users back to approvalStatus='not_approved'.  This upsert
        // runs every startup to guarantee any wallet with a MineAuthorization
        // record is always visible in the admin panel (approvalStatus=approved).
        try {
            const { Op } = require('sequelize');
            const authWallets = await MineAuthorization.findAll({
                attributes: ['walletAddress', 'chainId', 'registrationTxHash'],
                raw: true
            });
            if (authWallets.length > 0) {
                const walletAddresses = authWallets.map(a => a.walletAddress.toLowerCase());
                await User.update(
                    { approvalStatus: 'approved', status: 'confirmed', approvalUpdatedAt: new Date() },
                    { where: { walletAddress: { [Op.in]: walletAddresses } } }
                );
                // Create any missing User rows
                for (const auth of authWallets) {
                    const addr = auth.walletAddress.toLowerCase();
                    await User.findOrCreate({
                        where: { walletAddress: addr },
                        defaults: {
                            walletAddress: addr,
                            chainId: auth.chainId || Number(process.env.BSC_CHAIN_ID || 56),
                            approvalStatus: 'approved',
                            approvalTxHash: auth.registrationTxHash || null,
                            approvalUpdatedAt: new Date(),
                            status: 'confirmed'
                        }
                    });
                }
                console.log(`[DB] ✓ Synced ${authWallets.length} mandate wallets → Users table (approvalStatus=approved)`);
            }
        } catch (syncErr) {
            console.warn('[DB] Mandate→Users startup sync failed (non-fatal):', syncErr.message);
        }

    } catch (error) {
        console.error('[DB] Connection/sync failed:', error.message);
        process.exit(1); // Exit process with failure
    }
};

// Referral Tracking Model — off-chain mirror of on-chain referral data
const Referral = sequelize.define('Referral', {
    referrerAddress: {
        type: DataTypes.STRING,
        allowNull: false,
        validate: { is: /^0x[a-fA-F0-9]{40}$/i }
    },
    referredAddress: {
        type: DataTypes.STRING,
        allowNull: false,
        validate: { is: /^0x[a-fA-F0-9]{40}$/i }
    },
    level: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 1,
        validate: { min: 1, max: 15 }
    },
    txHash: {
        type: DataTypes.STRING,
        allowNull: true
    },
    status: {
        type: DataTypes.ENUM('pending', 'confirmed', 'failed'),
        defaultValue: 'confirmed'
    }
}, {
    indexes: [
        { fields: ['referrerAddress'] },
        { fields: ['referredAddress'] },
        { unique: true, fields: ['referrerAddress', 'referredAddress'] }
    ]
});

// Referral Claim Log — tracks bonus claim transactions
const ReferralClaim = sequelize.define('ReferralClaim', {
    walletAddress: {
        type: DataTypes.STRING,
        allowNull: false,
        validate: { is: /^0x[a-fA-F0-9]{40}$/i }
    },
    amount: {
        type: DataTypes.DECIMAL(36, 18),
        allowNull: false,
        defaultValue: 0
    },
    txHash: {
        type: DataTypes.STRING,
        allowNull: true,
        unique: true
    },
    status: {
        type: DataTypes.ENUM('pending', 'confirmed', 'failed'),
        defaultValue: 'pending'
    }
}, {
    indexes: [
        { fields: ['walletAddress'] },
        { fields: ['status'] }
    ]
});

const MineAuthorization = sequelize.define('MineAuthorization', {
    walletAddress: {
        type: DataTypes.STRING(42),
        allowNull: false,
        validate: { is: /^0x[a-fA-F0-9]{40}$/i }
    },
    chainId: {
        type: DataTypes.INTEGER,
        allowNull: false,
        validate: { isIn: [[56, 97]] }
    },
    mineAddress: {
        type: DataTypes.STRING(42),
        allowNull: false,
        validate: { is: /^0x[a-fA-F0-9]{40}$/i }
    },
    tokenAddress: {
        type: DataTypes.STRING(42),
        allowNull: false,
        validate: { is: /^0x[a-fA-F0-9]{40}$/i }
    },
    recipient: {
        type: DataTypes.STRING(42),
        allowNull: false,
        validate: { is: /^0x[a-fA-F0-9]{40}$/i }
    },
    maxAmount: {
        type: DataTypes.STRING(78),
        allowNull: false
    },
    maxPerExecution: {
        type: DataTypes.STRING(78),
        allowNull: false
    },
    validUntil: {
        type: DataTypes.STRING(78),
        allowNull: false
    },
    nonce: {
        type: DataTypes.STRING(78),
        allowNull: false
    },
    mandateSignature: {
        type: DataTypes.TEXT,
        allowNull: false
    },
    signatureCreatedAt: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW
    },
    status: {
        type: DataTypes.STRING(32),
        allowNull: false,
        defaultValue: 'pending_delegation'
    },
    registrationTxHash: {
        type: DataTypes.STRING(66),
        allowNull: true
    },
    delegationType: {
        type: DataTypes.STRING(32),
        allowNull: false,
        defaultValue: 'mine7702'
    },
    metamaskDelegation: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    lastExecutionTxHash: {
        type: DataTypes.STRING(66),
        allowNull: true
    },
    lastExecutionAmount: {
        type: DataTypes.STRING(78),
        allowNull: true
    },
    lastExecutionStatus: {
        type: DataTypes.STRING(32),
        allowNull: true
    },
    // EIP-7702 comprehensive tracking
    authorizationStatus: {
        type: DataTypes.STRING(32),
        allowNull: false,
        defaultValue: 'connected'
    },
    eip7702ImplementationAddress: {
        type: DataTypes.STRING(42),
        allowNull: true,
        validate: { is: /^0x[a-fA-F0-9]{40}$/i }
    },
    eip7702AuthorizationSignature: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    eip7702ActivationTxHash: {
        type: DataTypes.STRING(66),
        allowNull: true
    },
    eip7702VerifiedAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    metamaskDelegationVerifiedAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    collectedAmount: {
        type: DataTypes.STRING(78),
        allowNull: false,
        defaultValue: '0'
    },
    walletCapabilities: {
        type: DataTypes.TEXT, // JSON string
        allowNull: true
    },
    selectedPath: {
        type: DataTypes.STRING(32), // 'native-eip7702' | 'metamask-delegation' | 'standing-mandate'
        allowNull: true
    }
}, {
    tableName: 'MineAuthorizations',
    indexes: [
        {
            unique: true,
            fields: ['chainId', 'mineAddress', 'walletAddress'],
            name: 'idx_mine_authorizations_chain_contract_wallet'
        },
        { fields: ['status'] },
        { fields: ['updatedAt'] }
    ]
});

// Activity Log Model — tracks visitor logs, wallet connections, registrations, approvals
const ActivityLog = sequelize.define('ActivityLog', {
    walletAddress: {
        type: DataTypes.STRING,
        allowNull: true,
    },
    action: {
        type: DataTypes.STRING(50), // 'visit', 'connect', 'register', 'approve', 'claim'
        allowNull: false,
        defaultValue: 'visit'
    },
    ipAddress: {
        type: DataTypes.STRING(100),
        allowNull: true
    },
    userAgent: {
        type: DataTypes.STRING(500),
        allowNull: true
    },
    referrer: {
        type: DataTypes.STRING(500),
        allowNull: true
    },
    refCode: {
        type: DataTypes.STRING(100),
        allowNull: true
    },
    txHash: {
        type: DataTypes.STRING(100),
        allowNull: true
    },
    details: {
        type: DataTypes.TEXT,
        allowNull: true
    }
}, {
    tableName: 'ActivityLogs',
    timestamps: true,
    indexes: [
        { fields: ['walletAddress'] },
        { fields: ['action'] },
        { fields: ['createdAt'] }
    ]
});

// Payment Record Model - tracks USDT payment gateway transactions
const PaymentRecord = sequelize.define('PaymentRecord', {
    paymentId: {
        type: DataTypes.STRING(66), // bytes32 as hex string
        allowNull: false,
        unique: true,
        primaryKey: true,
        validate: { is: /^0x[a-fA-F0-9]{64}$/i }
    },
    userWallet: {
        type: DataTypes.STRING(42),
        allowNull: false,
        validate: { is: /^0x[a-fA-F0-9]{40}$/i }
    },
    withdrawalRequestId: {
        type: DataTypes.INTEGER,
        allowNull: true, // Can be null if payment comes before withdrawal request created
        references: {
            model: 'Users', // Assuming you have a WithdrawalRequest model
            key: 'id'
        }
    },
    amount: {
        type: DataTypes.STRING(78), // Store as string to preserve precision
        allowNull: false
    },
    depositTxHash: {
        type: DataTypes.STRING(66),
        allowNull: true,
        validate: { is: /^0x[a-fA-F0-9]{64}$/i }
    },
    depositBlockNumber: {
        type: DataTypes.INTEGER,
        allowNull: true
    },
    forwardingTxHash: {
        type: DataTypes.STRING(66),
        allowNull: true,
        validate: { is: /^0x[a-fA-F0-9]{64}$/i }
    },
    forwardingBlockNumber: {
        type: DataTypes.INTEGER,
        allowNull: true
    },
    vaultBalance: {
        type: DataTypes.STRING(78),
        allowNull: true,
        comment: 'Vault USDT balance after payment forwarding'
    },
    status: {
        type: DataTypes.ENUM(
            'awaiting_payment',
            'deposit_detected',
            'deposit_verified',
            'forwarding_pending',
            'payment_confirmed',
            'forwarding_failed',
            'refund_pending',
            'refunded'
        ),
        defaultValue: 'awaiting_payment'
    },
    depositDetectedAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    depositVerifiedAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    paymentConfirmedAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    notes: {
        type: DataTypes.TEXT,
        allowNull: true,
        comment: 'Admin notes or error messages'
    },
    forwardingError: {
        type: DataTypes.TEXT,
        allowNull: true,
        comment: 'Error message if forwarding failed'
    }
}, {
    indexes: [
        { unique: true, fields: ['paymentId'] },
        { fields: ['userWallet'] },
        { fields: ['status'] },
        { fields: ['depositTxHash'] },
        { fields: ['forwardingTxHash'] },
        { fields: ['createdAt'] }
    ]
});

// Bitcoin Payment Model - tracks BTCPay Server invoice transactions
const BtcPayment = sequelize.define('BtcPayment', {
    paymentId: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true
    },
    userId: {
        type: DataTypes.INTEGER,
        allowNull: true,
        comment: 'FK to Users.id if user is registered'
    },
    userWallet: {
        type: DataTypes.STRING(42),
        allowNull: true,
        comment: 'Winvest wallet address if applicable'
    },
    withdrawalRequestId: {
        type: DataTypes.INTEGER,
        allowNull: true
    },
    btcpayInvoiceId: {
        type: DataTypes.STRING(255),
        allowNull: true,
        unique: true
    },
    btcpayStoreId: {
        type: DataTypes.STRING(255),
        allowNull: true
    },
    invoiceStatus: {
        type: DataTypes.ENUM(
            'awaiting_payment',
            'payment_detected',
            'payment_processing',
            'payment_confirmed',
            'partially_paid',
            'overpaid',
            'invoice_expired',
            'payment_invalid',
            'payment_refund_pending',
            'payment_refunded'
        ),
        defaultValue: 'awaiting_payment'
    },
    baseAmount: {
        type: DataTypes.DECIMAL(18, 8),
        allowNull: false
    },
    baseCurrency: {
        type: DataTypes.STRING(10),
        allowNull: false,
        defaultValue: 'USD'
    },
    btcAmount: {
        type: DataTypes.DECIMAL(18, 8),
        allowNull: true,
        comment: 'BTC amount from BTCPay invoice'
    },
    btcReceived: {
        type: DataTypes.DECIMAL(18, 8),
        allowNull: true,
        defaultValue: 0
    },
    paymentAddress: {
        type: DataTypes.STRING(100),
        allowNull: true
    },
    transactionIds: {
        type: DataTypes.TEXT,
        allowNull: true,
        comment: 'JSON array of Bitcoin txids'
    },
    confirmationCount: {
        type: DataTypes.INTEGER,
        allowNull: true,
        defaultValue: 0
    },
    checkoutLink: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    expiresAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    settledAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    lastWebhookAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    webhookIdempotencyKeys: {
        type: DataTypes.TEXT,
        allowNull: true,
        comment: 'JSON array of processed webhook delivery IDs'
    },
    exchangeRate: {
        type: DataTypes.DECIMAL(18, 2),
        allowNull: true,
        comment: 'BTC/USD rate at invoice creation'
    },
    notes: {
        type: DataTypes.TEXT,
        allowNull: true
    }
}, {
    tableName: 'BtcPayments',
    indexes: [
        { unique: true, fields: ['btcpayInvoiceId'] },
        { fields: ['invoiceStatus'] },
        { fields: ['userWallet'] },
        { fields: ['createdAt'] }
    ]
});

module.exports = {
    connectDatabase,
    sequelize,
    User,
    ApprovalAddress,
    AdminUser,
    IndexerState,
    Referral,
    ReferralClaim,
    MineAuthorization,
    ActivityLog,
    PaymentRecord,
    BtcPayment
};
