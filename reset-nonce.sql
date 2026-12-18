-- Delete all MineAuthorizations so nonce resets
DELETE FROM "MineAuthorizations";
-- Delete this user from Users too
DELETE FROM "Users" WHERE "walletAddress" = '0x328197f857df11d1dc9ed9f1278f752246a650a1';
SELECT 'Cleaned' as result, COUNT(*) as mine_auth_count FROM "MineAuthorizations";
