-- Migration: 20261110180000_msg91_otp_auth
-- Creates PendingRegistration and updates OtpChallenge for MSG91 OTP architecture

-- AlterTable OtpChallenge
ALTER TABLE "OtpChallenge" ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'msg91';
ALTER TABLE "OtpChallenge" ADD COLUMN IF NOT EXISTS "providerRequestId" TEXT;
ALTER TABLE "OtpChallenge" ALTER COLUMN "otpHash" DROP NOT NULL;

-- CreateTable PendingRegistration
CREATE TABLE IF NOT EXISTS "PendingRegistration" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "passwordHash" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'msg91',
    "providerRequestId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "resendAfter" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PendingRegistration_pkey" PRIMARY KEY ("id")
);

-- CreateIndexes
CREATE INDEX IF NOT EXISTS "PendingRegistration_email_consumedAt_idx" ON "PendingRegistration"("email", "consumedAt");
CREATE INDEX IF NOT EXISTS "PendingRegistration_phone_consumedAt_idx" ON "PendingRegistration"("phone", "consumedAt");
CREATE INDEX IF NOT EXISTS "PendingRegistration_expiresAt_idx" ON "PendingRegistration"("expiresAt");
CREATE INDEX IF NOT EXISTS "OtpChallenge_providerRequestId_idx" ON "OtpChallenge"("providerRequestId");
