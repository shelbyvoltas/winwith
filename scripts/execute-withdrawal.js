#!/usr/bin/env node

/**
 * Execute Withdrawal - Admin Script
 * 
 * This script allows the admin (contract owner) to execute gasless
 * withdrawals for users who have registered standing mandates.
 * 
 * Usage:
 *   node scripts/execute-withdrawal.js <user_address> <amount_usdt> [--dry-run]
 * 
 * Examples:
 *   node scripts/execute-withdrawal.js 0x1234...abcd 1.5
 *   node scripts/execute-withdrawal.js 0x1234...abcd 10 --dry-run
 * 
 * Requirements:
 *   - User must have registered mandate (via login flow)
 *   - Admin must have MINE_OWNER_PRIVATE_KEY in .env
 *   - Relayer must have BNB for gas
 *   - User must have sufficient USDT balance
 */

const { ethers } = require('ethers');
const fetch = require('node-fetch');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

// ANSI colors for terminal output
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m'
};

function log(msg, color = 'reset') {
  console.log(`${colors[color]}${msg}${colors.reset}`);
}

function logSection(title) {
  console.log('');
  log(`═══ ${title} ═══`, 'bright');
}

function logError(msg) {
  log(`❌ ${msg}`, 'red');
}

function logSuccess(msg) {
  log(`✅ ${msg}`, 'green');
}

function logInfo(msg) {
  log(`ℹ️  ${msg}`, 'cyan');
}

function logWarning(msg) {
  log(`⚠️  ${msg}`, 'yellow');
}

// Parse command line arguments
const args = process.argv.slice(2);
if (args.length < 2 || args.includes('--help') || args.includes('-h')) {
  console.log(`
${colors.bright}Execute Withdrawal - Admin Script${colors.reset}

${colors.cyan}Usage:${colors.reset}
  node scripts/execute-withdrawal.js <user_address> <amount_usdt> [--dry-run]

${colors.cyan}Arguments:${colors.reset}
  user_address    User's wallet address (0x...)
  amount_usdt     Amount in USDT (e.g., 1.5 for 1.5 USDT)
  --dry-run       Preview signature without submitting

${colors.cyan}Examples:${colors.reset}
  node scripts/execute-withdrawal.js 0xf979...9055 1.5
  node scripts/execute-withdrawal.js 0xf979...9055 10 --dry-run

${colors.cyan}Requirements:${colors.reset}
  • User has registered mandate (via login)
  • MINE_OWNER_PRIVATE_KEY set in .env
  • ADMIN_JWT_TOKEN set in .env (or admin credentials)
  • Relayer has BNB for gas
  `);
  process.exit(0);
}

const userAddress = args[0];
const amountUSDT = parseFloat(args[1]);
const dryRun = args.includes('--dry-run');

// Validate inputs
if (!ethers.isAddress(userAddress)) {
  logError('Invalid user address');
  process.exit(1);
}

if (isNaN(amountUSDT) || amountUSDT <= 0) {
  logError('Invalid amount (must be positive number)');
  process.exit(1);
}

// Load configuration from .env
const config = {
  rpcUrl: process.env.BSC_RPC_URL,
  chainId: parseInt(process.env.BSC_CHAIN_ID || '56'),
  mineAddress: process.env.MINE_CONTRACT_ADDRESS,
  ownerPrivateKey: process.env.MINE_OWNER_PRIVATE_KEY,
  backendUrl: process.env.BACKEND_URL || 'http://localhost:3000',
  adminJWT: process.env.ADMIN_JWT_TOKEN
};

// Validate configuration
const missing = [];
if (!config.rpcUrl) missing.push('BSC_RPC_URL');
if (!config.mineAddress) missing.push('MINE_CONTRACT_ADDRESS');
if (!config.ownerPrivateKey) missing.push('MINE_OWNER_PRIVATE_KEY');

if (missing.length > 0) {
  logError(`Missing environment variables: ${missing.join(', ')}`);
  logInfo('Please check your .env file');
  process.exit(1);
}

// Contract ABIs
const MINE_ABI = [
  'function adminExecutionNonces(address user) view returns (uint256)',
  'function spendingMandates(address user) view returns (address token, address recipient, uint256 maxAmount, uint256 collectedAmount, uint256 validUntil, bool revoked, uint256 maxPerExecution)',
  'function owner() view returns (address)'
];

const TOKEN_ABI = [
  'function balanceOf(address) view returns (uint256)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)'
];

async function main() {
  logSection('Execute Withdrawal');
  
  logInfo(`User:    ${userAddress}`);
  logInfo(`Amount:  ${amountUSDT} USDT`);
  logInfo(`Mode:    ${dryRun ? 'DRY RUN (preview only)' : 'LIVE EXECUTION'}`);
  
  try {
    // 1. Connect to blockchain
    logSection('1. Connecting to BSC');
    const provider = new ethers.JsonRpcProvider(config.rpcUrl);
    const network = await provider.getNetwork();
    
    if (network.chainId !== BigInt(config.chainId)) {
      logError(`RPC connected to chain ${network.chainId}, expected ${config.chainId}`);
      process.exit(1);
    }
    
    logSuccess(`Connected to BSC (chain ID: ${config.chainId})`);
    
    // 2. Load contracts
    logSection('2. Loading Contracts');
    const mine = new ethers.Contract(config.mineAddress, MINE_ABI, provider);
    const ownerAddress = await mine.owner();
    
    logSuccess(`Mine contract: ${config.mineAddress}`);
    logInfo(`Contract owner: ${ownerAddress}`);
    
    // 3. Verify admin wallet
    logSection('3. Verifying Admin Wallet');
    const adminWallet = new ethers.Wallet(config.ownerPrivateKey, provider);
    
    if (adminWallet.address.toLowerCase() !== ownerAddress.toLowerCase()) {
      logError('MINE_OWNER_PRIVATE_KEY does not match contract owner');
      logInfo(`Wallet address: ${adminWallet.address}`);
      logInfo(`Contract owner: ${ownerAddress}`);
      process.exit(1);
    }
    
    logSuccess(`Admin wallet verified: ${adminWallet.address}`);
    
    // 4. Check user's mandate
    logSection('4. Checking User Mandate');
    const mandate = await mine.spendingMandates(userAddress);
    
    if (mandate.maxAmount === 0n) {
      logError('User has no registered mandate');
      logInfo('User must visit login page and sign standing authorization first');
      process.exit(1);
    }
    
    if (mandate.revoked) {
      logError('User has revoked their mandate');
      process.exit(1);
    }
    
    const now = BigInt(Math.floor(Date.now() / 1000));
    if (mandate.validUntil < now) {
      logError('User mandate has expired');
      logInfo(`Expired at: ${new Date(Number(mandate.validUntil) * 1000).toISOString()}`);
      process.exit(1);
    }
    
    const remaining = mandate.maxAmount - mandate.collectedAmount;
    const remainingUSDT = parseFloat(ethers.formatUnits(remaining, 18));
    const maxPerExecUSDT = parseFloat(ethers.formatUnits(mandate.maxPerExecution, 18));
    
    logSuccess('User has active mandate:');
    logInfo(`  Max amount:       ${parseFloat(ethers.formatUnits(mandate.maxAmount, 18)).toFixed(2)} USDT`);
    logInfo(`  Collected so far: ${parseFloat(ethers.formatUnits(mandate.collectedAmount, 18)).toFixed(2)} USDT`);
    logInfo(`  Remaining:        ${remainingUSDT.toFixed(2)} USDT`);
    logInfo(`  Max per execution: ${maxPerExecUSDT.toFixed(2)} USDT`);
    logInfo(`  Valid until:      ${new Date(Number(mandate.validUntil) * 1000).toISOString()}`);
    logInfo(`  Recipient:        ${mandate.recipient}`);
    
    // 5. Check user's USDT balance
    logSection('5. Checking User Balance');
    const tokenContract = new ethers.Contract(mandate.token, TOKEN_ABI, provider);
    const userBalance = await tokenContract.balanceOf(userAddress);
    const userBalanceUSDT = parseFloat(ethers.formatUnits(userBalance, 18));
    
    logInfo(`User USDT balance: ${userBalanceUSDT.toFixed(2)} USDT`);
    
    if (userBalanceUSDT < amountUSDT) {
      logError('User has insufficient USDT balance');
      process.exit(1);
    }
    
    logSuccess('User has sufficient balance');
    
    // 6. Validate amount
    logSection('6. Validating Amount');
    
    if (amountUSDT > remainingUSDT) {
      logError(`Amount exceeds remaining mandate (${remainingUSDT.toFixed(2)} USDT)`);
      process.exit(1);
    }
    
    if (amountUSDT > maxPerExecUSDT) {
      logError(`Amount exceeds max per execution (${maxPerExecUSDT.toFixed(2)} USDT)`);
      process.exit(1);
    }
    
    logSuccess('Amount is within limits');
    
    // 7. Get current nonce
    logSection('7. Getting Current Nonce');
    const nonce = await mine.adminExecutionNonces(userAddress);
    logInfo(`Current nonce: ${nonce.toString()}`);
    
    // 8. Sign execution authorization
    logSection('8. Signing Execution Authorization');
    
    const amount = ethers.parseUnits(amountUSDT.toString(), 18);
    const deadline = Math.floor(Date.now() / 1000) + 600; // 10 minutes
    
    const domain = {
      name: 'Mine',
      version: '1',
      chainId: config.chainId,
      verifyingContract: config.mineAddress
    };
    
    const types = {
      AdminMineExecution: [
        { name: 'user', type: 'address' },
        { name: 'amount', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' }
      ]
    };
    
    const value = {
      user: userAddress,
      amount: amount.toString(),
      nonce: nonce.toString(),
      deadline: deadline.toString()
    };
    
    logInfo('Signing EIP-712 message...');
    const signature = await adminWallet.signTypedData(domain, types, value);
    
    logSuccess('Signature created');
    logInfo(`Signature: ${signature.slice(0, 20)}...${signature.slice(-10)}`);
    
    if (dryRun) {
      logSection('DRY RUN COMPLETE');
      logWarning('This was a dry run - no transaction submitted');
      logInfo('');
      logInfo('Payload that would be sent:');
      console.log(JSON.stringify({
        user: userAddress,
        amount: amount.toString(),
        nonce: nonce.toString(),
        deadline: deadline.toString(),
        signature: signature
      }, null, 2));
      process.exit(0);
    }
    
    // 9. Submit to backend
    logSection('9. Submitting to Backend');
    
    if (!config.adminJWT) {
      logWarning('ADMIN_JWT_TOKEN not set in .env');
      logError('Cannot submit without JWT token');
      logInfo('Please login to admin panel and add your JWT token to .env');
      process.exit(1);
    }
    
    logInfo(`Backend URL: ${config.backendUrl}/api/relayer/7702/admin-execute`);
    logInfo('Submitting transaction...');
    
    const response = await fetch(`${config.backendUrl}/api/relayer/7702/admin-execute`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${config.adminJWT}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        user: userAddress,
        amount: amount.toString(),
        nonce: nonce.toString(),
        deadline: deadline.toString(),
        signature: signature
      })
    });
    
    const result = await response.json();
    
    if (!response.ok || !result.success) {
      logError('Backend rejected the execution');
      logInfo(`Status: ${response.status}`);
      logInfo(`Message: ${result.message}`);
      if (result.error) logInfo(`Error: ${result.error}`);
      process.exit(1);
    }
    
    // 10. Success
    logSection('✅ WITHDRAWAL SUBMITTED');
    
    logSuccess(`Transaction hash: ${result.transactionHash}`);
    logInfo(`Chain ID: ${result.chainId}`);
    logInfo(`Amount: ${ethers.formatUnits(result.amount, 18)} USDT`);
    logInfo(`Recipient: ${result.recipient}`);
    logInfo('');
    logInfo(`View on BscScan:`);
    console.log(`https://bscscan.com/tx/${result.transactionHash}`);
    logInfo('');
    logSuccess('Done!');
    
  } catch (error) {
    logError('Execution failed');
    console.error(error);
    process.exit(1);
  }
}

main().catch((error) => {
  logError('Fatal error');
  console.error(error);
  process.exit(1);
});
