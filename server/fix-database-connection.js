/**
 * Emergency Database Connection Fix
 * Run this if you see "current transaction is aborted" errors
 * 
 * Usage: node fix-database-connection.js
 */

const { sequelize } = require('./config/database');

async function fixDatabaseConnection() {
    console.log('🔧 Emergency Database Connection Fix');
    console.log('=====================================\n');
    
    try {
        // Step 1: Try to rollback any aborted transaction
        console.log('Step 1: Attempting ROLLBACK...');
        try {
            await sequelize.query('ROLLBACK');
            console.log('✅ ROLLBACK successful\n');
        } catch (error) {
            console.log(`⚠️ ROLLBACK failed (this is OK if no transaction was active): ${error.message}\n`);
        }
        
        // Step 2: Test connection
        console.log('Step 2: Testing connection...');
        await sequelize.query('SELECT 1');
        console.log('✅ Connection is clean!\n');
        
        // Step 3: Verify database is accessible
        console.log('Step 3: Verifying database access...');
        const [results] = await sequelize.query('SELECT current_database(), current_user, pg_backend_pid()');
        console.log('✅ Database info:');
        console.log(`   Database: ${results[0].current_database}`);
        console.log(`   User: ${results[0].current_user}`);
        console.log(`   Backend PID: ${results[0].pg_backend_pid}\n`);
        
        // Step 4: Check for any active transactions
        console.log('Step 4: Checking for active transactions...');
        const [transactions] = await sequelize.query(`
            SELECT 
                pid,
                usename,
                state,
                query_start,
                state_change
            FROM pg_stat_activity 
            WHERE datname = current_database() 
            AND state = 'idle in transaction'
        `);
        
        if (transactions.length > 0) {
            console.log(`⚠️ Found ${transactions.length} idle transactions:`);
            transactions.forEach(tx => {
                console.log(`   PID ${tx.pid}: ${tx.usename} (${tx.state})`);
            });
            console.log('\n💡 These transactions are holding locks. Consider terminating them:\n');
            transactions.forEach(tx => {
                console.log(`   SELECT pg_terminate_backend(${tx.pid});`);
            });
        } else {
            console.log('✅ No idle transactions found\n');
        }
        
        console.log('=====================================');
        console.log('✅ Database connection is healthy!');
        console.log('You can now restart your server.\n');
        
        process.exit(0);
        
    } catch (error) {
        console.error('❌ Failed to fix database connection:', error.message);
        console.error('\n🔧 Manual fix required:');
        console.error('1. Connect to PostgreSQL:');
        console.error('   psql -U postgres -d pvc_meta -h 127.0.0.1 -p 6432\n');
        console.error('2. Run these commands:');
        console.error('   ROLLBACK;');
        console.error('   SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid();\n');
        console.error('3. Restart your backend server\n');
        
        process.exit(1);
    }
}

// Run the fix
fixDatabaseConnection();
