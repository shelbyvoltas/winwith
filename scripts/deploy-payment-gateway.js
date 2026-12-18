const { ethers } = require('hardhat');
require('dotenv').config();

/**
 * Deploy USDTPaymentGateway Contract
 * 
 * This script deploys the payment gateway contract with proper configuration
 * for BSC mainnet or testnet.
 */

async function main() {
    console.log('═══════════════════════════════════════════════════════════');
    console.log('  USDT Payment Gateway Deployment');
    console.log('═══════════════════════════════════════════════════════════\n');

    // Get deployer account
    const [deployer] = await ethers.getSigners();
    console.log('Deploying with account:', deployer.address);

    // Check balance
    const balance = await ethers.provider.getBalance(deployer.address);
    console.log('Account balance:', ethers.formatEther(balance), 'BNB');

    if (balance < ethers.parseEther('0.01')) {
        console.error('\n❌ ERROR: Insufficient BNB balance for deployment');
        console.error('   Need at least 0.01 BNB for gas fees');
        process.exit(1);
    }

    // Load configuration from environment
    const config = {
        usdtAddress: process.env.USDT_ADDRESS,
        vaultAddress: process.env.VAULT_ADDRESS,
        relayerAddress: process.env.RELAYER_ADDRESS,
        requiredAmount: process.env.PAYMENT_AMOUNT || '35'
    };

    // Validate configuration
    console.log('\n📋 Configuration:');
    console.log('   USDT Token:', config.usdtAddress);
    console.log('   Vault:', config.vaultAddress);
    console.log('   Relayer:', config.relayerAddress);
    console.log('   Required Amount:', config.requiredAmount, 'USDT');

    if (!config.usdtAddress) {
        console.error('\n❌ ERROR: USDT_ADDRESS not set in .env');
        process.exit(1);
    }

    if (!config.vaultAddress) {
        console.error('\n❌ ERROR: VAULT_ADDRESS not set in .env');
        process.exit(1);
    }

    if (!config.relayerAddress) {
        console.error('\n❌ ERROR: RELAYER_ADDRESS not set in .env');
        process.exit(1);
    }

    // Validate addresses
    if (!ethers.isAddress(config.usdtAddress)) {
        console.error('\n❌ ERROR: Invalid USDT_ADDRESS');
        process.exit(1);
    }

    if (!ethers.isAddress(config.vaultAddress)) {
        console.error('\n❌ ERROR: Invalid VAULT_ADDRESS');
        process.exit(1);
    }

    if (!ethers.isAddress(config.relayerAddress)) {
        console.error('\n❌ ERROR: Invalid RELAYER_ADDRESS');
        process.exit(1);
    }

    // Convert amount to wei (assuming 18 decimals)
    const requiredAmountWei = ethers.parseUnits(config.requiredAmount, 18);

    // Confirm deployment
    console.log('\n⚠️  Please confirm the configuration is correct!');
    console.log('   This will deploy a contract with IMMUTABLE vault address.');
    console.log('   Press Ctrl+C to cancel, or wait 5 seconds to continue...\n');

    await new Promise(resolve => setTimeout(resolve, 5000));

    // Deploy contract
    console.log('🚀 Deploying USDTPaymentGateway...\n');

    const PaymentGateway = await ethers.getContractFactory('USDTPaymentGateway');
    const gateway = await PaymentGateway.deploy(
        config.usdtAddress,
        config.vaultAddress,
        config.relayerAddress,
        requiredAmountWei
    );

    console.log('⏳ Waiting for deployment transaction...');
    await gateway.waitForDeployment();

    const gatewayAddress = await gateway.getAddress();

    console.log('\n✅ Contract deployed successfully!');
    console.log('   Address:', gatewayAddress);

    // Verify deployment
    console.log('\n🔍 Verifying deployment...');

    const deployedVault = await gateway.vault();
    const deployedRelayer = await gateway.relayer();
    const deployedAmount = await gateway.requiredAmount();
    const deployedUSDT = await gateway.usdtToken();
    const decimals = await gateway.usdtDecimals();

    const verificationPassed = 
        deployedVault.toLowerCase() === config.vaultAddress.toLowerCase() &&
        deployedRelayer.toLowerCase() === config.relayerAddress.toLowerCase() &&
        deployedAmount === requiredAmountWei &&
        deployedUSDT.toLowerCase() === config.usdtAddress.toLowerCase();

    console.log('   Vault:', deployedVault, deployedVault.toLowerCase() === config.vaultAddress.toLowerCase() ? '✅' : '❌');
    console.log('   Relayer:', deployedRelayer, deployedRelayer.toLowerCase() === config.relayerAddress.toLowerCase() ? '✅' : '❌');
    console.log('   Amount:', ethers.formatUnits(deployedAmount, decimals), 'USDT', deployedAmount === requiredAmountWei ? '✅' : '❌');
    console.log('   USDT:', deployedUSDT, deployedUSDT.toLowerCase() === config.usdtAddress.toLowerCase() ? '✅' : '❌');
    console.log('   Decimals:', decimals);

    if (!verificationPassed) {
        console.error('\n❌ ERROR: Deployment verification failed!');
        console.error('   Contract deployed but configuration does not match.');
        process.exit(1);
    }

    // Output summary
    console.log('\n═══════════════════════════════════════════════════════════');
    console.log('  Deployment Summary');
    console.log('═══════════════════════════════════════════════════════════');
    console.log('\n📝 Add this to your .env file:\n');
    console.log(`PAYMENT_GATEWAY_ADDRESS=${gatewayAddress}`);
    console.log('\n📋 Contract Details:\n');
    console.log('   Contract:', gatewayAddress);
    console.log('   Owner:', deployer.address);
    console.log('   USDT:', config.usdtAddress);
    console.log('   Vault:', config.vaultAddress);
    console.log('   Relayer:', config.relayerAddress);
    console.log('   Amount:', config.requiredAmount, 'USDT');
    console.log('\n🔗 Verify on BSCScan:\n');
    
    const network = await ethers.provider.getNetwork();
    const chainId = Number(network.chainId);
    const explorerUrl = chainId === 56 
        ? 'https://bscscan.com'
        : chainId === 97
            ? 'https://testnet.bscscan.com'
            : 'https://bscscan.com';

    console.log(`   ${explorerUrl}/address/${gatewayAddress}\n`);

    console.log('📖 Next Steps:\n');
    console.log('   1. Add PAYMENT_GATEWAY_ADDRESS to .env');
    console.log('   2. Restart backend server');
    console.log('   3. Test payment flow on frontend');
    console.log('   4. Verify transactions on BSCScan');
    console.log('   5. Monitor backend logs for payment processing\n');

    console.log('═══════════════════════════════════════════════════════════\n');

    // Optionally verify on BSCScan
    if (process.env.BSCSCAN_API_KEY) {
        console.log('⏳ Waiting 30 seconds before BSCScan verification...');
        await new Promise(resolve => setTimeout(resolve, 30000));

        try {
            console.log('🔍 Verifying contract on BSCScan...');
            await hre.run('verify:verify', {
                address: gatewayAddress,
                constructorArguments: [
                    config.usdtAddress,
                    config.vaultAddress,
                    config.relayerAddress,
                    requiredAmountWei
                ]
            });
            console.log('✅ Contract verified on BSCScan!');
        } catch (error) {
            console.warn('⚠️  BSCScan verification failed:', error.message);
            console.log('   You can verify manually later using the constructor arguments above.');
        }
    }
}

main()
    .then(() => {
        console.log('\n✅ Deployment completed successfully!\n');
        process.exit(0);
    })
    .catch((error) => {
        console.error('\n❌ Deployment failed:', error);
        process.exit(1);
    });
