-- backend/prisma/migrations/20261111170000_pin_auth_lifecycle/migration.sql
-- REVIEW-ONLY MIGRATION (NOT EXECUTED AGAINST SHARED NEON DATABASE)

-- CreateEnum
CREATE TYPE "PinAttemptStatus" AS ENUM ('RESERVED', 'FAILED', 'SUCCEEDED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "TokenPurpose" AS ENUM ('ACCOUNT_ACTIVATION', 'PIN_RECOVERY');

-- AlterTable "User"
ALTER TABLE "User" 
  ADD COLUMN "pinHash" TEXT,
  ADD COLUMN "isPinSet" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "isTempPin" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "tempPinExpiresAt" TIMESTAMP(3),
  ADD COLUMN "isEmailVerified" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "emailVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "pinFailedAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lockoutEpoch" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "pinLockedUntil" TIMESTAMP(3),
  ADD COLUMN "pinChangedAt" TIMESTAMP(3),
  ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 1;

-- CreateIndex
CREATE INDEX "User_role_isPinSet_idx" ON "User"("role", "isPinSet");
CREATE INDEX "User_pinLockedUntil_idx" ON "User"("pinLockedUntil");

-- CreateTable "SecurityToken"
CREATE TABLE "SecurityToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "purpose" "TokenPurpose" NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecurityToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SecurityToken_tokenHash_key" ON "SecurityToken"("tokenHash");
CREATE INDEX "SecurityToken_userId_purpose_consumedAt_idx" ON "SecurityToken"("userId", "purpose", "consumedAt");
CREATE INDEX "SecurityToken_expiresAt_idx" ON "SecurityToken"("expiresAt");

-- AddForeignKey
ALTER TABLE "SecurityToken" ADD CONSTRAINT "SecurityToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable "PinLoginAttempt"
CREATE TABLE "PinLoginAttempt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "epoch" INTEGER NOT NULL,
    "status" "PinAttemptStatus" NOT NULL DEFAULT 'RESERVED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseExpiresAt" TIMESTAMP(3) NOT NULL,
    "settledAt" TIMESTAMP(3),
    "ipAddress" TEXT,

    CONSTRAINT "PinLoginAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PinLoginAttempt_userId_epoch_status_idx" ON "PinLoginAttempt"("userId", "epoch", "status");
CREATE INDEX "PinLoginAttempt_leaseExpiresAt_idx" ON "PinLoginAttempt"("leaseExpiresAt");

-- AddForeignKey
ALTER TABLE "PinLoginAttempt" ADD CONSTRAINT "PinLoginAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
