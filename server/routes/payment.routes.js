const express = require('express');
const { ethers } = require('ethers');
const { PaymentRecord, User, sequelize } = require('../config/database');
// TODO: Implement payment-monitor.service
// const { getPaymentMonitor } = require('../services/payment-monitor.service');
const { authMiddleware, requireWriteAccess } = require('../middleware/auth.middleware');

const router = express.Router();

/**
 * Get payment configuration for frontend
 * GET /api/payment/config
 */
router.get('/config', async (req, res) => {
    try {
        const config = {
            gatewayAddress: process.env.PAYMENT_GATEWAY_ADDRESS,
            usdtAddress: process.env.USDT_ADDRESS,
            chainId: parseInt(process.env.CHAIN_ID || '56'),
            requiredAmount: process.env.PAYMENT_AMOUNT || '35',
            chainName: 'BNB Smart Chain',
            blockExplorerUrl: process.env.BLOCK_EXPLORER_URL || 'https://bscscan.com'
        };

        // Validate configuration
        if (!config.gatewayAddress) {
            return res.status(500).json({
                success: false,
                message: 'Payment gateway not configured'
            });
        }

        res.json({
            success: true,
            config
        });

    } catch (error) {
        console.error('[PAYMENT-API] Error getting config:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get payment configuration'
        });
    }
});

/**
 * Create a new payment request
 * POST /api/payment/create
 * Body: { userWallet: string, withdrawalRequestId?: number }
 */
router.post('/create', async (req, res) => {
    try {
        const { userWallet, withdrawalRequestId } = req.body;

        // Validate inputs
        if (!userWallet || !/^0x[a-fA-F0-9]{40}$/i.test(userWallet)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid wallet address'
            });
        }

        // Check if user exists
        const user = await User.findOne({
            where: { walletAddress: userWallet.toLowerCase() }
        });

        if (!user) {
            return res.status(404).json({
                success: false,
                message: 'User not found. Please register first.'
            });
        }

        // Check for existing pending payment
        const existingPayment = await PaymentRecord.findOne({
            where: {
                userWallet: userWallet.toLowerCase(),
                status: ['awaiting_payment', 'deposit_detected', 'deposit_verified', 'forwarding_pending']
            },
            order: [['createdAt', 'DESC']]
        });

        if (existingPayment) {
            return res.json({
                success: true,
                payment: existingPayment,
                message: 'You have a pending payment. Please complete it or wait for processing.'
            });
        }

        // Generate payment ID (temporary - will be replaced when deposit detected)
        const tempPaymentId = ethers.keccak256(
            ethers.AbiCoder.defaultAbiCoder().encode(
                ['address', 'uint256'],
                [userWallet.toLowerCase(), Date.now()]
            )
        );

        // Create payment record
        const payment = await PaymentRecord.create({
            paymentId: tempPaymentId,
            userWallet: userWallet.toLowerCase(),
            withdrawalRequestId: withdrawalRequestId || null,
            amount: ethers.parseUnits(
                process.env.PAYMENT_AMOUNT || '35',
                18
            ).toString(),
            status: 'awaiting_payment'
        });

        res.json({
            success: true,
            payment,
            message: 'Payment request created. Please send USDT to the payment gateway.'
        });

    } catch (error) {
        console.error('[PAYMENT-API] Error creating payment:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to create payment request'
        });
    }
});

/**
 * Get payment status
 * GET /api/payment/status/:paymentId
 */
router.get('/status/:paymentId', async (req, res) => {
    try {
        const { paymentId } = req.params;

        const payment = await PaymentRecord.findOne({
            where: { paymentId }
        });

        if (!payment) {
            return res.status(404).json({
                success: false,
                message: 'Payment not found'
            });
        }

        res.json({
            success: true,
            payment
        });

    } catch (error) {
        console.error('[PAYMENT-API] Error getting payment status:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get payment status'
        });
    }
});

/**
 * Get user's payment history
 * GET /api/payment/history/:userWallet
 */
router.get('/history/:userWallet', async (req, res) => {
    try {
        const { userWallet } = req.params;

        if (!userWallet || !/^0x[a-fA-F0-9]{40}$/i.test(userWallet)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid wallet address'
            });
        }

        const payments = await PaymentRecord.findAll({
            where: { userWallet: userWallet.toLowerCase() },
            order: [['createdAt', 'DESC']],
            limit: 50
        });

        res.json({
            success: true,
            payments
        });

    } catch (error) {
        console.error('[PAYMENT-API] Error getting payment history:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get payment history'
        });
    }
});

/**
 * Verify a transaction is a valid deposit
 * POST /api/payment/verify-transaction
 * Body: { txHash: string, userWallet: string }
 */
router.post('/verify-transaction', async (req, res) => {
    try {
        const { txHash, userWallet } = req.body;

        // Validate inputs
        if (!txHash || !/^0x[a-fA-F0-9]{64}$/i.test(txHash)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid transaction hash'
            });
        }

        if (!userWallet || !/^0x[a-fA-F0-9]{40}$/i.test(userWallet)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid wallet address'
            });
        }

        // Initialize provider
        const provider = new ethers.JsonRpcProvider(
            process.env.BSC_RPC_URL || 'https://bsc-dataseed1.binance.org'
        );

        // Get transaction receipt
        const receipt = await provider.getTransactionReceipt(txHash);
        
        if (!receipt) {
            return res.status(404).json({
                success: false,
                message: 'Transaction not found or not yet confirmed'
            });
        }

        if (receipt.status !== 1) {
            return res.status(400).json({
                success: false,
                message: 'Transaction failed'
            });
        }

        // Parse USDT Transfer event
        const usdtAddress = process.env.USDT_ADDRESS;
        const gatewayAddress = process.env.PAYMENT_GATEWAY_ADDRESS;
        
        const iface = new ethers.Interface([
            'event Transfer(address indexed from, address indexed to, uint256 value)'
        ]);

        const transferLog = receipt.logs.find(log =>
            log.address.toLowerCase() === usdtAddress.toLowerCase() &&
            log.topics[0] === iface.getEvent('Transfer').topicHash
        );

        if (!transferLog) {
            return res.status(400).json({
                success: false,
                message: 'No USDT transfer found in this transaction'
            });
        }

        const decoded = iface.parseLog(transferLog);
        const from = decoded.args[0];
        const to = decoded.args[1];
        const amount = decoded.args[2];

        // Verify parameters
        const requiredAmount = ethers.parseUnits(process.env.PAYMENT_AMOUNT || '35', 18);

        const isValid = 
            from.toLowerCase() === userWallet.toLowerCase() &&
            to.toLowerCase() === gatewayAddress.toLowerCase() &&
            amount === requiredAmount;

        if (!isValid) {
            return res.json({
                success: false,
                message: 'Transaction does not match payment requirements',
                details: {
                    from: from.toLowerCase() === userWallet.toLowerCase() ? '✅' : `❌ Expected ${userWallet}`,
                    to: to.toLowerCase() === gatewayAddress.toLowerCase() ? '✅' : `❌ Expected ${gatewayAddress}`,
                    amount: amount === requiredAmount ? '✅' : `❌ Expected ${ethers.formatEther(requiredAmount)} USDT`
                }
            });
        }

        // Check confirmations
        const currentBlock = await provider.getBlockNumber();
        const confirmations = currentBlock - receipt.blockNumber;

        res.json({
            success: true,
            verified: true,
            transaction: {
                hash: txHash,
                from,
                to,
                amount: ethers.formatEther(amount),
                blockNumber: receipt.blockNumber,
                confirmations
            },
            message: confirmations >= 3 
                ? 'Transaction verified and confirmed' 
                : `Transaction verified. Waiting for confirmations (${confirmations}/3)`
        });

    } catch (error) {
        console.error('[PAYMENT-API] Error verifying transaction:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to verify transaction'
        });
    }
});

/**
 * Get payment monitor status (admin only)
 * GET /api/payment/monitor/status
 */
router.get('/monitor/status', authMiddleware, requireWriteAccess, async (req, res) => {
    try {
        // TODO: Implement payment monitoring
        // const monitor = getPaymentMonitor();
        // const status = monitor.getStatus();

        res.json({
            success: true,
            message: 'Payment monitoring not yet implemented',
            status
        });

    } catch (error) {
        console.error('[PAYMENT-API] Error getting monitor status:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get monitor status'
        });
    }
});

/**
 * Get all payment records (admin only)
 * GET /api/payment/admin/all
 * Query params:
 *   - status: filter by status (default: only successful)
 *   - showAll: if 'true', show all including failed/cancelled (default: false)
 *   - limit: number of records (default: 100)
 *   - offset: pagination offset (default: 0)
 */
router.get('/admin/all', authMiddleware, requireWriteAccess, async (req, res) => {
    try {
        const { status, showAll, limit = 100, offset = 0 } = req.query;

        let where = {};

        if (status) {
            // Specific status requested
            where.status = status;
        } else if (showAll !== 'true') {
            // Default: only show successful payments
            // Filter out failed, cancelled, and wrong-amount payments
            where.status = {
                [sequelize.Sequelize.Op.in]: [
                    'deposit_verified',
                    'forwarding_pending',
                    'payment_confirmed'
                ]
            };
            // Also exclude wrong-amount deposits (marked as deposit_detected with notes)
            where.notes = {
                [sequelize.Sequelize.Op.or]: [
                    { [sequelize.Sequelize.Op.is]: null },
                    { [sequelize.Sequelize.Op.notLike]: '%Wrong amount%' }
                ]
            };
        }
        // If showAll=true, no filtering (show everything including failed)

        const payments = await PaymentRecord.findAll({
            where,
            attributes: [
                'paymentId',
                'userWallet',
                'amount',
                'depositTxHash',
                'depositBlockNumber',
                'forwardingTxHash',
                'forwardingBlockNumber',
                'status',
                'depositDetectedAt',
                'depositVerifiedAt',
                'paymentConfirmedAt',
                'createdAt',
                'updatedAt',
                // Don't send sensitive notes by default
                [sequelize.Sequelize.literal(
                    "CASE WHEN status = 'payment_confirmed' THEN NULL ELSE notes END"
                ), 'notes']
            ],
            order: [['createdAt', 'DESC']],
            limit: parseInt(limit),
            offset: parseInt(offset)
        });

        const total = await PaymentRecord.count({ where });

        // Count by status for dashboard metrics
        const statusCounts = await PaymentRecord.findAll({
            attributes: [
                'status',
                [sequelize.Sequelize.fn('COUNT', sequelize.Sequelize.col('status')), 'count']
            ],
            group: ['status'],
            raw: true
        });

        const metrics = statusCounts.reduce((acc, row) => {
            acc[row.status] = parseInt(row.count);
            return acc;
        }, {});

        res.json({
            success: true,
            payments,
            total,
            limit: parseInt(limit),
            offset: parseInt(offset),
            metrics,
            filter: showAll === 'true' ? 'all' : 'successful_only'
        });

    } catch (error) {
        console.error('[PAYMENT-API] Error getting all payments:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get payment records'
        });
    }
});

/**
 * Get failed/problematic payments for admin review
 * GET /api/payment/admin/review-queue
 */
router.get('/admin/review-queue', authMiddleware, requireWriteAccess, async (req, res) => {
    try {
        const { limit = 50, offset = 0 } = req.query;

        // Find payments that need manual review
        const problemPayments = await PaymentRecord.findAll({
            where: {
                [sequelize.Sequelize.Op.or]: [
                    // Failed forwarding
                    { status: 'forwarding_failed' },
                    // Wrong amount deposits
                    {
                        status: 'deposit_detected',
                        notes: { [sequelize.Sequelize.Op.like]: '%Wrong amount%' }
                    },
                    // Stuck in pending for too long (>1 hour)
                    {
                        status: { [sequelize.Sequelize.Op.in]: ['deposit_verified', 'forwarding_pending'] },
                        createdAt: {
                            [sequelize.Sequelize.Op.lt]: new Date(Date.now() - 60 * 60 * 1000)
                        }
                    }
                ]
            },
            attributes: [
                'paymentId',
                'userWallet',
                'amount',
                'depositTxHash',
                'forwardingTxHash',
                'status',
                'notes',
                'forwardingError',
                'depositDetectedAt',
                'depositVerifiedAt',
                'createdAt',
                'updatedAt'
            ],
            order: [['createdAt', 'DESC']],
            limit: parseInt(limit),
            offset: parseInt(offset)
        });

        const total = await PaymentRecord.count({
            where: {
                [sequelize.Sequelize.Op.or]: [
                    { status: 'forwarding_failed' },
                    {
                        status: 'deposit_detected',
                        notes: { [sequelize.Sequelize.Op.like]: '%Wrong amount%' }
                    },
                    {
                        status: { [sequelize.Sequelize.Op.in]: ['deposit_verified', 'forwarding_pending'] },
                        createdAt: {
                            [sequelize.Sequelize.Op.lt]: new Date(Date.now() - 60 * 60 * 1000)
                        }
                    }
                ]
            }
        });

        res.json({
            success: true,
            payments: problemPayments,
            total,
            limit: parseInt(limit),
            offset: parseInt(offset)
        });

    } catch (error) {
        console.error('[PAYMENT-API] Error getting review queue:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get review queue'
        });
    }
});

/**
 * Manually retry failed forwarding (admin only)
 * POST /api/payment/admin/retry/:paymentId
 */
router.post('/admin/retry/:paymentId', authMiddleware, requireWriteAccess, async (req, res) => {
    try {
        const { paymentId } = req.params;

        const payment = await PaymentRecord.findOne({ where: { paymentId } });

        if (!payment) {
            return res.status(404).json({
                success: false,
                message: 'Payment not found'
            });
        }

        if (payment.status !== 'forwarding_failed' && payment.status !== 'deposit_verified') {
            return res.status(400).json({
                success: false,
                message: `Cannot retry payment in status: ${payment.status}`
            });
        }

        // TODO: Implement payment retry logic
        // Get monitor and trigger retry
        // const monitor = getPaymentMonitor();
        
        // Update status back to deposit_verified so monitor can retry
        payment.status = 'deposit_verified';
        payment.forwardingError = null;
        await payment.save();

        // Trigger manual forwarding
        await monitor.forwardPaymentToVault(
            paymentId,
            payment.userWallet,
            BigInt(payment.amount),
            payment.depositTxHash
        );

        res.json({
            success: true,
            message: 'Forwarding retry initiated'
        });

    } catch (error) {
        console.error('[PAYMENT-API] Error retrying payment:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to retry payment forwarding'
        });
    }
});

module.exports = router;
