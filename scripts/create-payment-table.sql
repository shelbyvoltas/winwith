-- ═══════════════════════════════════════════════════════════════════════════
-- USDT Payment Gateway Database Migration
-- Creates PaymentRecords table for tracking payment gateway transactions
-- ═══════════════════════════════════════════════════════════════════════════

-- Drop table if exists (CAUTION: This will delete all payment records!)
-- Uncomment next line only if you want to reset the table
-- DROP TABLE IF EXISTS "PaymentRecords" CASCADE;

-- Create PaymentRecords table
CREATE TABLE IF NOT EXISTS "PaymentRecords" (
    -- Primary identifier (keccak256 hash of txHash + logIndex)
    "paymentId" VARCHAR(66) PRIMARY KEY CHECK ("paymentId" ~ '^0x[a-fA-F0-9]{64}$'),
    
    -- User wallet that made the payment
    "userWallet" VARCHAR(42) NOT NULL CHECK ("userWallet" ~ '^0x[a-fA-F0-9]{40}$'),
    
    -- Optional link to withdrawal request
    "withdrawalRequestId" INTEGER,
    
    -- Payment amount in USDT wei (string to preserve precision)
    "amount" VARCHAR(78) NOT NULL,
    
    -- Deposit transaction (user → gateway)
    "depositTxHash" VARCHAR(66) CHECK ("depositTxHash" IS NULL OR "depositTxHash" ~ '^0x[a-fA-F0-9]{64}$'),
    "depositBlockNumber" INTEGER CHECK ("depositBlockNumber" IS NULL OR "depositBlockNumber" >= 0),
    
    -- Forwarding transaction (gateway → vault)
    "forwardingTxHash" VARCHAR(66) CHECK ("forwardingTxHash" IS NULL OR "forwardingTxHash" ~ '^0x[a-fA-F0-9]{64}$'),
    "forwardingBlockNumber" INTEGER CHECK ("forwardingBlockNumber" IS NULL OR "forwardingBlockNumber" >= 0),
    
    -- Vault balance after forwarding (for verification)
    "vaultBalance" VARCHAR(78),
    
    -- Payment status tracking
    "status" VARCHAR(50) NOT NULL DEFAULT 'awaiting_payment' 
        CHECK ("status" IN (
            'awaiting_payment',
            'deposit_detected',
            'deposit_verified',
            'forwarding_pending',
            'payment_confirmed',
            'forwarding_failed',
            'refund_pending',
            'refunded'
        )),
    
    -- Timestamps for each stage
    "depositDetectedAt" TIMESTAMP WITH TIME ZONE,
    "depositVerifiedAt" TIMESTAMP WITH TIME ZONE,
    "paymentConfirmedAt" TIMESTAMP WITH TIME ZONE,
    
    -- Notes and error tracking
    "notes" TEXT,
    "forwardingError" TEXT,
    
    -- Standard Sequelize timestamps
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- ───────────────────────────────────────────────────────────────────────────
-- INDEXES for query performance
-- ───────────────────────────────────────────────────────────────────────────

-- Primary key index (automatically created)
-- CREATE UNIQUE INDEX "payment_records_pkey" ON "PaymentRecords" ("paymentId");

-- User wallet lookup (for payment history)
CREATE INDEX IF NOT EXISTS "idx_payment_records_user_wallet" 
    ON "PaymentRecords" ("userWallet");

-- Status filtering (for admin dashboard)
CREATE INDEX IF NOT EXISTS "idx_payment_records_status" 
    ON "PaymentRecords" ("status");

-- Deposit transaction lookup
CREATE INDEX IF NOT EXISTS "idx_payment_records_deposit_tx" 
    ON "PaymentRecords" ("depositTxHash") 
    WHERE "depositTxHash" IS NOT NULL;

-- Forwarding transaction lookup
CREATE INDEX IF NOT EXISTS "idx_payment_records_forwarding_tx" 
    ON "PaymentRecords" ("forwardingTxHash") 
    WHERE "forwardingTxHash" IS NOT NULL;

-- Time-based queries (recent payments)
CREATE INDEX IF NOT EXISTS "idx_payment_records_created_at" 
    ON "PaymentRecords" ("createdAt" DESC);

-- Composite index for user + status queries
CREATE INDEX IF NOT EXISTS "idx_payment_records_user_status" 
    ON "PaymentRecords" ("userWallet", "status");

-- Pending payments (for monitoring)
CREATE INDEX IF NOT EXISTS "idx_payment_records_pending" 
    ON "PaymentRecords" ("status", "createdAt" DESC)
    WHERE "status" IN ('awaiting_payment', 'deposit_detected', 'deposit_verified', 'forwarding_pending');

-- ───────────────────────────────────────────────────────────────────────────
-- COMMENTS for documentation
-- ───────────────────────────────────────────────────────────────────────────

COMMENT ON TABLE "PaymentRecords" IS 'Tracks USDT payment gateway transactions from deposit to vault forwarding';

COMMENT ON COLUMN "PaymentRecords"."paymentId" IS 'Unique payment identifier: keccak256(depositTxHash, logIndex)';
COMMENT ON COLUMN "PaymentRecords"."userWallet" IS 'User wallet address that sent USDT to gateway';
COMMENT ON COLUMN "PaymentRecords"."withdrawalRequestId" IS 'Optional link to withdrawal request (if applicable)';
COMMENT ON COLUMN "PaymentRecords"."amount" IS 'Payment amount in USDT wei (usually 35 * 10^18)';
COMMENT ON COLUMN "PaymentRecords"."depositTxHash" IS 'Transaction hash of user USDT transfer to gateway';
COMMENT ON COLUMN "PaymentRecords"."forwardingTxHash" IS 'Transaction hash of gateway forwarding to vault';
COMMENT ON COLUMN "PaymentRecords"."status" IS 'Current payment status in the processing pipeline';
COMMENT ON COLUMN "PaymentRecords"."depositDetectedAt" IS 'When backend detected the deposit via event listener';
COMMENT ON COLUMN "PaymentRecords"."depositVerifiedAt" IS 'When backend verified deposit on-chain (confirmations met)';
COMMENT ON COLUMN "PaymentRecords"."paymentConfirmedAt" IS 'When vault receipt was confirmed and payment is complete';
COMMENT ON COLUMN "PaymentRecords"."notes" IS 'Admin notes or additional information';
COMMENT ON COLUMN "PaymentRecords"."forwardingError" IS 'Error message if automatic forwarding failed';

-- ───────────────────────────────────────────────────────────────────────────
-- TRIGGER for automatic updatedAt timestamp
-- ───────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION update_payment_record_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW."updatedAt" = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trigger_update_payment_record_updated_at ON "PaymentRecords";

CREATE TRIGGER trigger_update_payment_record_updated_at
    BEFORE UPDATE ON "PaymentRecords"
    FOR EACH ROW
    EXECUTE FUNCTION update_payment_record_updated_at();

-- ───────────────────────────────────────────────────────────────────────────
-- SAMPLE QUERIES (for testing)
-- ───────────────────────────────────────────────────────────────────────────

-- View recent payments
-- SELECT "paymentId", "userWallet", "amount"::NUMERIC / 1e18 AS "amount_usdt", "status", "createdAt" 
-- FROM "PaymentRecords" 
-- ORDER BY "createdAt" DESC 
-- LIMIT 10;

-- View pending payments
-- SELECT * FROM "PaymentRecords" 
-- WHERE "status" IN ('awaiting_payment', 'deposit_detected', 'deposit_verified', 'forwarding_pending')
-- ORDER BY "createdAt" DESC;

-- View failed payments
-- SELECT * FROM "PaymentRecords" 
-- WHERE "status" = 'forwarding_failed'
-- ORDER BY "createdAt" DESC;

-- User payment history
-- SELECT * FROM "PaymentRecords" 
-- WHERE "userWallet" = '0xYourWalletAddressHere'
-- ORDER BY "createdAt" DESC;

-- ───────────────────────────────────────────────────────────────────────────
-- GRANT PERMISSIONS (adjust as needed)
-- ───────────────────────────────────────────────────────────────────────────

-- Grant permissions to your application user
-- GRANT SELECT, INSERT, UPDATE ON "PaymentRecords" TO your_app_user;
-- GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO your_app_user;

-- ═══════════════════════════════════════════════════════════════════════════
-- MIGRATION COMPLETE
-- ═══════════════════════════════════════════════════════════════════════════

-- Verify table creation
SELECT 
    table_name, 
    column_name, 
    data_type, 
    is_nullable
FROM information_schema.columns
WHERE table_name = 'PaymentRecords'
ORDER BY ordinal_position;

-- Verify indexes
SELECT 
    indexname, 
    indexdef
FROM pg_indexes
WHERE tablename = 'PaymentRecords';

-- Success message
DO $$ 
BEGIN 
    RAISE NOTICE '✅ PaymentRecords table created successfully!';
    RAISE NOTICE '📊 Ready to track payment gateway transactions';
END $$;
