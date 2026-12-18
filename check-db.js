const { User, MineAuthorization, sequelize } = require('./server/config/database');
async function main() {
  const userCount = await User.count();
  const authCount = await MineAuthorization.count();
  const dups = await sequelize.query(
    'SELECT "walletAddress", COUNT(*) as cnt FROM "Users" GROUP BY "walletAddress" HAVING COUNT(*) > 1',
    { type: sequelize.QueryTypes.SELECT }
  );
  const nullBal = await User.count({ where: { usdtBalance: null } });
  const zeroBal = await User.count({ where: { usdtBalance: '0' } });
  const sample = await User.findAll({ limit: 5, order: [['createdAt', 'DESC']], attributes: ['walletAddress','usdtBalance','bnbBalance','approvalStatus','status'], raw: true });
  console.log('Total Users:', userCount);
  console.log('Total MineAuthorizations:', authCount);
  console.log('Duplicate wallet rows:', JSON.stringify(dups));
  console.log('Users with null balance:', nullBal);
  console.log('Users with 0 balance:', zeroBal);
  console.log('5 newest users:', JSON.stringify(sample, null, 2));
  process.exit(0);
}
main().catch(e => { console.error(e.message); process.exit(1); });
