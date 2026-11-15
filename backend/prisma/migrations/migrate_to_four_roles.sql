-- ATOMIC REVERSIBLE MIGRATION: 6 ROLES -> 4 ROLES
-- Target DB: 127.0.0.1:5432/kyc_doc_platform_test
BEGIN;

-- 1. Create a durable pre-migration audit backup table
CREATE TABLE IF NOT EXISTS "_RoleMigrationBackup" (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  "originalRole" TEXT NOT NULL,
  "migratedAt" TIMESTAMP NOT NULL DEFAULT NOW()
);

-- 2. Backup the exact state before touching anything
INSERT INTO "_RoleMigrationBackup" (id, email, "originalRole")
SELECT id, email, role::text FROM "User"
WHERE id IN ('cmwdn8j8f000210hizudcxgqb', 'cmwdn8jcg000310hiftra2js4')
ON CONFLICT (id) DO UPDATE SET "originalRole" = EXCLUDED."originalRole", "migratedAt" = NOW();

-- 3. Invalidate existing sessions by incrementing tokenVersion
UPDATE "User"
SET "tokenVersion" = "tokenVersion" + 1
WHERE id IN ('cmwdn8j8f000210hizudcxgqb', 'cmwdn8jcg000310hiftra2js4');

-- 4. Reassign target synthetic accounts to OFFICER
UPDATE "User"
SET "role" = 'OFFICER'
WHERE id IN ('cmwdn8j8f000210hizudcxgqb', 'cmwdn8jcg000310hiftra2js4');

-- 5. Safety Assertion: Verify no accounts remain with MANAGER or FRAUD_ANALYST
DO $$
DECLARE
  rem_count INT;
BEGIN
  SELECT COUNT(*) INTO rem_count FROM "User" WHERE role::text IN ('MANAGER', 'FRAUD_ANALYST');
  IF rem_count > 0 THEN
    RAISE EXCEPTION 'Safety check failed: % accounts still hold legacy roles', rem_count;
  END IF;
END $$;

-- 6. Replace PostgreSQL Enum
CREATE TYPE "Role_new" AS ENUM ('APPLICANT', 'OFFICER', 'AUDITOR', 'ADMIN');

ALTER TABLE "User" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "User" ALTER COLUMN "role" TYPE "Role_new" USING ("role"::text::"Role_new");
ALTER TABLE "User" ALTER COLUMN "role" SET DEFAULT 'APPLICANT'::"Role_new";

DROP TYPE "Role";
ALTER TYPE "Role_new" RENAME TO "Role";

COMMIT;
