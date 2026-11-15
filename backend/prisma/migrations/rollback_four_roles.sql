-- ATOMIC ROLLBACK: 4 ROLES -> 6 ROLES
-- Target DB: 127.0.0.1:5432/kyc_doc_platform_test
BEGIN;

CREATE TYPE "Role_old" AS ENUM ('APPLICANT', 'OFFICER', 'MANAGER', 'FRAUD_ANALYST', 'AUDITOR', 'ADMIN');

ALTER TABLE "User" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "User" ALTER COLUMN "role" TYPE "Role_old" USING ("role"::text::"Role_old");
ALTER TABLE "User" ALTER COLUMN "role" SET DEFAULT 'APPLICANT'::"Role_old";

DROP TYPE "Role";
ALTER TYPE "Role_old" RENAME TO "Role";

-- Restore original role assignments from backup table
UPDATE "User" u
SET "role" = b."originalRole"::"Role",
    "tokenVersion" = u."tokenVersion" + 1
FROM "_RoleMigrationBackup" b
WHERE u.id = b.id;

COMMIT;
