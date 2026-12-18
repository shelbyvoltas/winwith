UPDATE "Users" SET "approvalStatus" = 'approved', "status" = 'confirmed' WHERE "approvalStatus" != 'approved';
SELECT COUNT(*) as approved_count FROM "Users" WHERE "approvalStatus" = 'approved';
