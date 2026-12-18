-- Check system is ready for testing
SELECT 
    'User deleted' as status,
    COUNT(*) as count
FROM "MineAuthorizations" 
WHERE LOWER("walletAddress") = '0x4ce3a44048808cef1aa3525bfa38f2be6f058211';

-- Check if any other users exist
SELECT 
    'Total users' as status,
    COUNT(*) as count
FROM "MineAuthorizations";
