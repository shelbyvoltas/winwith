/**
 * Verify Auto-Registration System
 * 
 * This script checks:
 * 1. All users in database and their statuses
 * 2. Relayer balance (needs BNB for gas)
 * 3. Any stuck registrations
 * 4. System health
 */

const { ethers } = require('ethers');
const { MineAuthorization } = require('../server/config/database');

const RPC_URL = 'https://bsc-dataseed1.binance.org/';
const RELAYER_ADDRESS = '0xC35e4087897AFd89D66c089a54226C2BABFf3133';
const MINE_CONTRACT = '0x0EcFDb54D9A7847862E1C1aE33e50a49fBc40d55';

async function main() {
    console.log('═══════════════════════════════════════════════════');
    console.log('🔍 Auto-Registration System Verification');
    console.log('═══════════════════════════════════════════════════\n');

    try {
        // 1. Check database users
        console.log('📊 DATABASE STATUS:');
        console.log('─────────────────────────────────────────────────');
        
        const allUsers = await MineAuthorization.findAll({
            where: { chainId: 56 },
            attributes: ['walletAddress', 'status', 'registrationTxHash', 'delegationType', 'validUntil'],
            order: [['createdAt', 'DESC']]
        });

        const statusCounts = {
            active: 0,
            pending_registration: 0,
            registration_submitted: 0,
            pending_delegation: 0,
            registration_failed: 0
        };

        console.log(`Total Users: ${allUsers.length}\n`);

        allUsers.forEach(user => {
            const status = user.status;
            statusCounts[status] = (statusCounts[status] || 0) + 1;
            
            const statusEmoji = status === 'active' ? '✅' 
                : status === 'pending_registration' ? '⏳'
                : status === 'registration_submitted' ? '🔄'
                : status === 'pending_delegation' ? '⚠️'
                : '❌';

            const validUntilDate = new Date(parseInt(user.validUntil) * 1000);
            const isExpired = validUntilDate < new Date();
            const expiryStatus = isExpired ? '🔴 EXPIRED' : '🟢 Valid';

            console.log(`${statusEmoji} ${user.walletAddress}`);
            console.log(`   Status: ${status}`);
            console.log(`   TX: ${user.registrationTxHash || 'Not submitted'}`);
            console.log(`   Expiry: ${expiryStatus} (${validUntilDate.toLocaleDateString()})`);
            console.log('');
        });

        console.log('Status Summary:');
        Object.entries(statusCounts).forEach(([status, count]) => {
            if (count > 0) {
                console.log(`  ${status}: ${count}`);
            }
        });

        // 2. Check relayer balance
        console.log('\n⛽ RELAYER STATUS:');
        console.log('─────────────────────────────────────────────────');
        
        const provider = new ethers.JsonRpcProvider(RPC_URL);
        const balance = await provider.getBalance(RELAYER_ADDRESS);
        const bnb = ethers.formatEther(balance);
        
        console.log(`Address: ${RELAYER_ADDRESS}`);
        console.log(`Balance: ${bnb} BNB`);
        
        if (parseFloat(bnb) < 0.01) {
            console.log('⚠️  WARNING: Low balance! Send BNB to relayer.');
            console.log('   Recommended: Send at least 0.1 BNB');
        } else if (parseFloat(bnb) < 0.05) {
            console.log('⚠️  Balance getting low. Consider topping up soon.');
        } else {
            console.log('✅ Balance sufficient for gas fees');
        }

        // 3. Check for stuck registrations
        console.log('\n🔍 STUCK REGISTRATIONS:');
        console.log('─────────────────────────────────────────────────');
        
        const stuckUsers = await MineAuthorization.findAll({
            where: { 
                chainId: 56,
                status: ['pending_registration', 'registration_submitted']
            }
        });

        if (stuckUsers.length === 0) {
            console.log('✅ No stuck registrations');
        } else {
            console.log(`⚠️  Found ${stuckUsers.length} pending registration(s):\n`);
            
            for (const user of stuckUsers) {
                console.log(`${user.walletAddress}`);
                console.log(`  Status: ${user.status}`);
                console.log(`  Created: ${user.createdAt.toLocaleString()}`);
                
                const ageMinutes = Math.floor((Date.now() - user.createdAt.getTime()) / 60000);
                console.log(`  Age: ${ageMinutes} minutes`);
                
                if (user.registrationTxHash) {
                    console.log(`  TX: https://bscscan.com/tx/${user.registrationTxHash}`);
                    
                    // Check if TX is confirmed
                    try {
                        const receipt = await provider.getTransactionReceipt(user.registrationTxHash);
                        if (receipt) {
                            if (receipt.status === 1) {
                                console.log('  ✅ Transaction confirmed! Status should update soon.');
                            } else {
                                console.log('  ❌ Transaction failed! User needs to re-register.');
                            }
                        } else {
                            console.log('  ⏳ Transaction pending confirmation...');
                        }
                    } catch (e) {
                        console.log('  ⚠️  Could not fetch transaction receipt');
                    }
                } else {
                    console.log('  ⚠️  No transaction hash yet');
                    if (ageMinutes > 5) {
                        console.log('  ❗ Stuck for >5 minutes. Run: node scripts/register-pending-users.js');
                    }
                }
                console.log('');
            }
        }

        // 4. Check for users needing attention
        console.log('🔧 ACTION ITEMS:');
        console.log('─────────────────────────────────────────────────');

        const needsAttention = [];

        // Check for pending_delegation status (should not exist with auto-reg)
        const pendingDelegation = statusCounts.pending_delegation || 0;
        if (pendingDelegation > 0) {
            needsAttention.push(`⚠️  ${pendingDelegation} user(s) in pending_delegation status`);
            needsAttention.push('   This should not happen with auto-registration!');
            needsAttention.push('   Have users re-register or check backend logs.');
        }

        // Check for failed registrations
        const failed = statusCounts.registration_failed || 0;
        if (failed > 0) {
            needsAttention.push(`❌ ${failed} failed registration(s)`);
            needsAttention.push('   Check BSCScan for transaction errors.');
            needsAttention.push('   Common cause: Relayer out of BNB.');
        }

        // Check for old stuck registrations
        const oldStuck = stuckUsers.filter(u => {
            const ageMinutes = Math.floor((Date.now() - u.createdAt.getTime()) / 60000);
            return ageMinutes > 5 && !u.registrationTxHash;
        });
        if (oldStuck.length > 0) {
            needsAttention.push(`⏳ ${oldStuck.length} registration(s) stuck for >5 minutes`);
            needsAttention.push('   Run: node scripts/register-pending-users.js');
        }

        // Check relayer balance
        if (parseFloat(bnb) < 0.01) {
            needsAttention.push(`⛽ Relayer needs BNB urgently!`);
            needsAttention.push(`   Send 0.1 BNB to: ${RELAYER_ADDRESS}`);
        }

        if (needsAttention.length === 0) {
            console.log('✅ No action items! System is healthy.');
        } else {
            needsAttention.forEach(item => console.log(item));
        }

        // 5. Summary
        console.log('\n═══════════════════════════════════════════════════');
        console.log('📈 SUMMARY:');
        console.log('═══════════════════════════════════════════════════');
        
        const activeCount = statusCounts.active || 0;
        const totalCount = allUsers.length;
        const successRate = totalCount > 0 ? Math.round((activeCount / totalCount) * 100) : 0;
        
        console.log(`Total Users: ${totalCount}`);
        console.log(`Active: ${activeCount} (${successRate}%)`);
        console.log(`Relayer Balance: ${parseFloat(bnb).toFixed(4)} BNB`);
        console.log(`Contract: ${MINE_CONTRACT}`);
        
        if (successRate === 100 && parseFloat(bnb) > 0.05 && needsAttention.length === 0) {
            console.log('\n🎉 System Status: PERFECT');
        } else if (activeCount > 0 && parseFloat(bnb) > 0.01) {
            console.log('\n✅ System Status: OPERATIONAL');
        } else {
            console.log('\n⚠️  System Status: NEEDS ATTENTION');
        }

        console.log('═══════════════════════════════════════════════════\n');

        process.exit(0);
    } catch (error) {
        console.error('❌ Error:', error.message);
        process.exit(1);
    }
}

main();
