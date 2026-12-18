// Quick script to fix all existing users
// Run: node scripts/fix-all-users.js

require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const { MineAuthorization, User, sequelize } = require('../server/config/database');

async function fixAllUsers() {
    try {
        await sequelize.authenticate();
        console.log('✅ Database connected\n');

        const chainId = parseInt(process.env.BSC_CHAIN_ID || '56', 10);
        const mineAddress = (process.env.MINE_CONTRACT_ADDRESS || '').toLowerCase();
        
        console.log('Config:');
        console.log('  chainId:', chainId);
        console.log('  mineAddress:', mineAddress);
        console.log('');

        // Get all existing MineAuthorization records
        const allAuths = await MineAuthorization.findAll({ raw: true });
        console.log(`Found ${allAuths.length} MineAuthorization records\n`);

        let fixed = 0;
        let alreadyCorrect = 0;

        for (const auth of allAuths) {
            let needsFix = false;
            
            // Check if chainId is wrong
            if (auth.chainId !== chainId) {
                console.log(`  ❌ Wrong chainId: ${auth.walletAddress} has ${auth.chainId}, should be ${chainId}`);
                needsFix = true;
            }
            
            // Check if mineAddress is wrong
            if (auth.mineAddress !== mineAddress) {
                console.log(`  ❌ Wrong mineAddress: ${auth.walletAddress} has ${auth.mineAddress}, should be ${mineAddress}`);
                needsFix = true;
            }
            
            if (needsFix) {
                // Fix the record
                await MineAuthorization.update(
                    { chainId: chainId, mineAddress: mineAddress },
                    { where: { id: auth.id } }
                );
                console.log(`  ✅ Fixed: ${auth.walletAddress}`);
                fixed++;
            } else {
                alreadyCorrect++;
            }
        }

        console.log(`\n========================================`);
        console.log(`Results:`);
        console.log(`  Total records: ${allAuths.length}`);
        console.log(`  Already correct: ${alreadyCorrect}`);
        console.log(`  Fixed: ${fixed}`);
        console.log(`========================================\n`);

        // Also check Users table
        const allUsers = await User.findAll({ raw: true });
        console.log(`Users table: ${allUsers.length} records`);

        await sequelize.close();
        process.exit(0);

    } catch (error) {
        console.error('Error:', error.message);
        process.exit(1);
    }
}

fixAllUsers();