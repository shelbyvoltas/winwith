-- Check MineAuthorizations
SELECT 'MineAuthorizations' as table_name, COUNT(*) as count FROM "MineAuthorizations"
UNION ALL
SELECT 'Users', COUNT(*) FROM "Users";

-- Show all users
SELECT "walletAddress", "usdtBalance", "approvalStatus" FROM "Users" ORDER BY "createdAt" DESC;
