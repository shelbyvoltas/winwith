/**
 * One-time script: register all pending_delegation users on-chain
 * This converts pending_delegation → active by calling registerStandingMandateWithAuthorization
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { ethers } = require('ethers');
const { MineAuthorization } = require('../server/config/database');

const MINE_ABI = [
  'function registerStandingMandateWithAuthorization(address user, uint256 maxAmount, uint256 maxPerExecution, uint256 validUntil, uint256 nonce, bytes signature) external',
  'function spendingMandates(address user) view returns (address token,address recipient,uint256 maxAmount,uint256 collectedAmount,uint256 validUntil,bool revoked,uint256 maxPerExecution)',
  'function mandateNonces(address user) view returns (uint256)'
];

const STANDING_MAX_AMOUNT = 1_000_000n * 10n ** 18n;
const STANDING_MAX_PER_EXECUTION = 99_999n * 10n ** 18n;

(async () => {
  try {
    const chainId = Number(process.env.BSC_CHAIN_ID || 56);
    const mineAddress = process.env.MINE_CONTRACT_ADDRESS;
    const rpcUrl = process.env.BSC_RPC_URL;
    const relayerPrivateKey = process.env.RELAYER_PRIVATE_KEY;

    if (!mineAddress || !rpcUrl || !relayerPrivateKey) {
      throw new Error('Missing MINE_CONTRACT_ADDRESS, BSC_RPC_URL, or RELAYER_PRIVATE_KEY');
    }

    const provider = new ethers.JsonRpcProvider(rpcUrl);
    const wallet = new ethers.Wallet(relayerPrivateKey, provider);
    const mine = new ethers.Contract(mineAddress, MINE_ABI, wallet);

    console.log('Relayer:', wallet.address);
    console.log('Mine:', mineAddress);
    console.log('');

    const pending = await MineAuthorization.findAll({
      where: {
        chainId: chainId,
        mineAddress: mineAddress.toLowerCase(),
        status: 'pending_delegation'
      }
    });

    console.log(`Found ${pending.length} pending_delegation users\n`);

    for (const auth of pending) {
      try {
        console.log(`Processing ${auth.walletAddress}...`);

        // Check if already registered on-chain
        const mandate = await mine.spendingMandates(auth.walletAddress);
        if (BigInt(mandate.maxAmount) > 0n) {
          console.log('  → Already registered on-chain, marking as active');
          await auth.update({ status: 'active' });
          continue;
        }

        // Send registration transaction
        const tx = await mine.registerStandingMandateWithAuthorization(
          auth.walletAddress,
          STANDING_MAX_AMOUNT,
          STANDING_MAX_PER_EXECUTION,
          BigInt(auth.validUntil),
          BigInt(auth.nonce),
          auth.mandateSignature
        );

        console.log('  → Sent tx:', tx.hash);
        await auth.update({ status: 'pending_confirmation', registrationTxHash: tx.hash });

        // Wait for confirmation
        const receipt = await tx.wait();
        if (receipt.status === 1) {
          await auth.update({ status: 'active' });
          console.log('  ✓ CONFIRMED and marked ACTIVE');
        } else {
          await auth.update({ status: 'registration_failed' });
          console.log('  ✗ TX REVERTED');
        }

      } catch (err) {
        console.error(`  ✗ ERROR:`, err.message);
        await auth.update({ status: 'registration_failed' });
      }

      console.log('');
    }

    console.log('Done.');
    process.exit(0);

  } catch (e) {
    console.error('Fatal error:', e.message);
    process.exit(1);
  }
})();
