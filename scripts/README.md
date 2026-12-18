# Admin Scripts - Winvest Withdrawal System

Quick reference for executing gasless withdrawals using Option A (admin-side execution).

---

## 🚀 Quick Start

### 1. Get Admin JWT Token

First, get your authentication token:

```bash
node scripts/get-admin-token.js
```

Copy the token and add to `.env`:
```env
ADMIN_JWT_TOKEN=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
```

### 2. Execute a Withdrawal

Execute a withdrawal for a user:

```bash
# Live execution
node scripts/execute-withdrawal.js 0xUSER_ADDRESS 1.5

# Dry run (preview only)
node scripts/execute-withdrawal.js 0xUSER_ADDRESS 1.5 --dry-run
```

---

## 📋 Prerequisites

**Environment Variables** (.env file):
```env
BSC_RPC_URL=https://bsc-dataseed1.binance.org/
BSC_CHAIN_ID=56
MINE_CONTRACT_ADDRESS=0xYourMineContract...
MINE_OWNER_PRIVATE_KEY=0xYourPrivateKey...
ADMIN_USERNAME=your_admin_username
ADMIN_PASSWORD=your_admin_password
ADMIN_JWT_TOKEN=<get from get-admin-token.js>
BACKEND_URL=https://your-backend.com
```

**User Requirements**:
- User must have visited login page and signed standing mandate
- User must have sufficient USDT balance
- User's mandate must not be expired or revoked

---

## 📖 Detailed Usage

### get-admin-token.js

Retrieves JWT token for admin API access.

```bash
node scripts/get-admin-token.js
```

**Output**:
```
Your JWT token:
eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...

Add this to your .env file:
ADMIN_JWT_TOKEN=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
```

**When to run**:
- Initial setup
- After token expires (default: 2 hours)
- If you get 401 Unauthorized errors

---

### execute-withdrawal.js

Executes a gasless USDT withdrawal for a user.

**Syntax**:
```bash
node scripts/execute-withdrawal.js <user_address> <amount_usdt> [--dry-run]
```

**Arguments**:
- `user_address`: User's wallet address (0x...)
- `amount_usdt`: Amount in USDT (e.g., 1.5 for 1.5 USDT)
- `--dry-run`: Preview signature without submitting transaction

**Examples**:
```bash
# Execute 1.5 USDT withdrawal
node scripts/execute-withdrawal.js 0xf979...9055 1.5

# Execute 10 USDT withdrawal
node scripts/execute-withdrawal.js 0xf979...9055 10

# Preview only (no transaction)
node scripts/execute-withdrawal.js 0xf979...9055 1.5 --dry-run
```

**What it does**:
1. ✅ Connects to BSC RPC
2. ✅ Verifies admin wallet is contract owner
3. ✅ Checks user's mandate is active and sufficient
4. ✅ Checks user's USDT balance
5. ✅ Validates amount is within limits
6. ✅ Gets current admin execution nonce
7. ✅ Signs EIP-712 AdminMineExecution message
8. ✅ Submits to backend /api/relayer/7702/admin-execute
9. ✅ Returns transaction hash

**Output** (success):
```
═══ ✅ WITHDRAWAL SUBMITTED ═══

✅ Transaction hash: 0x9876...5432
ℹ️  Chain ID: 56
ℹ️  Amount: 1.5 USDT
ℹ️  Recipient: 0xRecipient...

View on BscScan:
https://bscscan.com/tx/0x9876...5432

✅ Done!
```

**Error Examples**:

```
❌ User has no registered mandate
ℹ️  User must visit login page and sign standing authorization first
```

```
❌ User has insufficient USDT balance
```

```
❌ Amount exceeds remaining mandate (5.0 USDT)
```

```
❌ MINE_OWNER_PRIVATE_KEY does not match contract owner
ℹ️  Wallet address: 0xYourWallet...
ℹ️  Contract owner: 0xActualOwner...
```

---

## 🔍 Troubleshooting

### "ADMIN_JWT_TOKEN not set"
Run `node scripts/get-admin-token.js` to get a new token.

### "User has no registered mandate"
User needs to visit login page and complete the mandate signature flow.

### "MINE_OWNER_PRIVATE_KEY does not match contract owner"
Check that the private key in .env corresponds to the address returned by `Mine.owner()`.

### "Invalid signature format"
This usually means nonce changed between signing and submission. The script handles this automatically, but if you're using an old signature manually, fetch new nonce.

### "Amount is outside the active standing authorization limits"
Check:
- User's remaining mandate balance
- User's maxPerExecution limit
- User's mandate hasn't expired
- User's mandate wasn't revoked

### "RPC connected to wrong chain"
Check `BSC_CHAIN_ID` and `BSC_RPC_URL` match (56 = mainnet, 97 = testnet).

---

## 🔐 Security Notes

**Private Key**:
- `MINE_OWNER_PRIVATE_KEY` must be the Mine contract owner's private key
- Never commit this to version control
- Store securely in .env file

**JWT Token**:
- Expires after 2 hours by default
- Get a new one when it expires
- Don't share publicly

**Nonces**:
- Each execution uses a unique nonce
- Nonce automatically increments on-chain
- Cannot replay old signatures

**Mandate Limits**:
- Admin CANNOT exceed user's limits
- All checks enforced on-chain
- Contract owner cannot change limits without user signing new mandate

---

## 📊 Monitoring

**Check transaction status**:
```
https://bscscan.com/tx/<transaction_hash>
```

**Check user's mandate on-chain**:
```javascript
const mine = new ethers.Contract(mineAddress, MINE_ABI, provider);
const mandate = await mine.spendingMandates(userAddress);
console.log('Remaining:', ethers.formatUnits(mandate.maxAmount - mandate.collectedAmount, 18));
```

**Check database**:
```sql
SELECT * FROM "MineAuthorizations"
WHERE "walletAddress" = '0xUserAddress'
  AND "chainId" = 56;
```

---

## 🛠️ Advanced Usage

### Batch Processing

Create `batch-withdrawals.json`:
```json
[
  {"user": "0xUser1...", "amount": "1.5"},
  {"user": "0xUser2...", "amount": "2.0"},
  {"user": "0xUser3...", "amount": "0.5"}
]
```

Process batch:
```javascript
const batch = require('./batch-withdrawals.json');

for (const item of batch) {
  await execSync(`node scripts/execute-withdrawal.js ${item.user} ${item.amount}`);
  await sleep(5000); // Wait 5s between executions
}
```

### Custom Deadline

Modify `execute-withdrawal.js`:
```javascript
// Change from 10 minutes to 5 minutes
const deadline = Math.floor(Date.now() / 1000) + 300; // 5 minutes
```

### Gas Estimation

Backend uses fixed 300k gas limit. To customize:

Edit `server/routes/relayer.routes.js` line 1692:
```javascript
transactionRequest.gasLimit = 300000n; // Adjust if needed
```

---

## 📚 Additional Resources

- [Option A Implementation Guide](../OPTION_A_ADMIN_EXECUTION_GUIDE.md)
- [EIP-7702 Analysis](../EIP7702_IMPLEMENTATION_AUDIT.md)
- [Backend API Documentation](../server/routes/relayer.routes.js)
- [Smart Contract Source](../Contracts/)

---

## ❓ Need Help?

1. Check console logs for detailed error messages
2. Verify .env configuration
3. Test with `--dry-run` first
4. Check user's mandate on-chain
5. Review backend logs (`[ADMIN-EXECUTE]` messages)

---

**Summary**: These scripts make it easy to execute Option A withdrawals. User signs mandate once, admin signs each execution, backend handles the rest. No EIP-7702 needed.
