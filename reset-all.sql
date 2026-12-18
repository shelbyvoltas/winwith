DELETE FROM "MineAuthorizations";
DELETE FROM "Users" WHERE "walletAddress" != '0xc35e4087897afd89d66c089a54226c2babff3133';
SELECT 'MineAuthorizations', COUNT(*) FROM "MineAuthorizations"
UNION ALL SELECT 'Users', COUNT(*) FROM "Users";
