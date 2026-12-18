require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { sequelize, User, MineAuthorization } = require('../server/config/database');

(async () => {
  try {
    await sequelize.authenticate();
    console.log('✅ DB connected');

    const userCount = await User.count();
    const authCount = await MineAuthorization.count();
    console.log('Users table count:', userCount);
    console.log('MineAuthorizations count:', authCount);

    const chainId = Number(process.env.BSC_CHAIN_ID || 56);
    const mineAddress = (process.env.MINE_CONTRACT_ADDRESS || '').toLowerCase();
    console.log('\nConfig chainId:', chainId);
    console.log('Config mineAddress:', mineAddress);

    const filteredCount = await MineAuthorization.count({ where: { chainId, mineAddress } });
    console.log('MineAuthorizations matching config:', filteredCount);

    if (authCount > 0) {
      const auths = await MineAuthorization.findAll({ limit: 5, raw: true });
      console.log('\nFirst 5 MineAuth records:');
      auths.forEach(a => console.log(' ', a.walletAddress, '| chainId:', a.chainId, '| mineAddress:', a.mineAddress, '| status:', a.status));
    }

    if (userCount > 0) {
      const users = await User.findAll({ limit: 5, raw: true, attributes: ['walletAddress','approvalStatus','status','usdtBalance'] });
      console.log('\nFirst 5 User records:');
      users.forEach(u => console.log(' ', u.walletAddress, '| approvalStatus:', u.approvalStatus, '| status:', u.status, '| balance:', u.usdtBalance));
    }
  } catch (e) {
    console.error('ERROR:', e.message);
  } finally {
    await sequelize.close();
  }
})();
