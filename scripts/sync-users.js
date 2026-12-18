/**
 * One-time backfill script: sync all MineAuthorization wallets into the Users table.
 * Run once after deploy: node scripts/sync-users.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { sequelize, User, MineAuthorization } = require('../server/config/database');

(async () => {
  try {
    await sequelize.authenticate();
    console.log('DB connected');

    // Find every unique wallet that has a MineAuthorization
    const auths = await MineAuthorization.findAll({ attributes: ['walletAddress', 'chainId', 'registrationTxHash'], raw: true });
    console.log(`Found ${auths.length} MineAuthorization records`);

    let created = 0, updated = 0;
    for (const auth of auths) {
      const addr = auth.walletAddress.toLowerCase();
      const [record, wasCreated] = await User.findOrCreate({
        where: { walletAddress: addr },
        defaults: {
          walletAddress: addr,
          chainId: auth.chainId || Number(process.env.BSC_CHAIN_ID || 56),
          approvalStatus: 'approved',
          approvalTxHash: auth.registrationTxHash || null,
          approvalUpdatedAt: new Date(),
          status: 'confirmed',
        },
      });
      if (wasCreated) {
        created++;
        console.log('  CREATED', addr);
      } else if (record.approvalStatus !== 'approved') {
        await record.update({ approvalStatus: 'approved', status: 'confirmed', approvalUpdatedAt: new Date() });
        updated++;
        console.log('  UPDATED', addr, '(was', record.approvalStatus + ')');
      } else {
        console.log('  OK     ', addr);
      }
    }

    console.log(`\nDone. Created: ${created}, Updated: ${updated}, Unchanged: ${auths.length - created - updated}`);

    // Verify
    const total = await User.count({ where: { approvalStatus: 'approved' } });
    console.log(`Users with approvalStatus=approved: ${total}`);
  } catch (e) {
    console.error('ERROR:', e.message);
    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
})();
