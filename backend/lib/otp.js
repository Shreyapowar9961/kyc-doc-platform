// backend/lib/otp.js
/**
 * Cryptographic OTP Generation, HMAC-SHA256 Hashing, and Verification Utilities.
 * Implements Stage 2 Security Requirements:
 * - 6-digit cryptographically secure OTP
 * - HMAC-SHA256 hashing with server-side pepper
 * - Constant-time comparison (timingSafeEqual)
 * - PII Masking utilities for audit and logging
 */

const crypto = require("crypto");

const OTP_PEPPER = process.env.OTP_PEPPER || "kyc-platform-secure-otp-pepper-default-v2";
const OTP_EXPIRY_SECONDS = parseInt(process.env.OTP_EXPIRY_SECONDS || "300", 10);
const OTP_MAX_ATTEMPTS = parseInt(process.env.OTP_MAX_ATTEMPTS || "3", 10);
const OTP_RESEND_COOLDOWN_SECONDS = parseInt(process.env.OTP_RESEND_COOLDOWN_SECONDS || "45", 10);

/**
 * Generate a cryptographically secure 6-digit numeric OTP.
 */
function generateOtp() {
  return crypto.randomInt(100000, 1000000).toString();
}

/**
 * Compute HMAC-SHA256 hash of OTP bound to userId and pepper.
 */
function hashOtp(otp, userId) {
  return crypto
    .createHmac("sha256", OTP_PEPPER)
    .update(`${userId}:${otp}`)
    .digest("hex");
}

/**
 * Verify input OTP against stored HMAC hash using constant-time comparison.
 */
function verifyOtpHash(inputOtp, userId, storedHash) {
  if (!inputOtp || !storedHash || typeof inputOtp !== "string") {
    return false;
  }
  const inputHash = hashOtp(inputOtp.trim(), userId);
  const inputBuf = Buffer.from(inputHash, "hex");
  const storedBuf = Buffer.from(storedHash, "hex");

  if (inputBuf.length !== storedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(inputBuf, storedBuf);
}

/**
 * Normalize phone to clean E.164 without leading '+' (e.g. +91 98765 43210 -> 919876543210)
 */
function normalizePhone(phone) {
  if (!phone) return "";
  const digits = String(phone).replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return digits;
}

/**
 * Mask a phone number (e.g., +919876543210 or 919876543210 -> +91******3210)
 */
function maskPhone(phone) {
  if (!phone || typeof phone !== "string") return "******";
  const clean = phone.trim().replace(/^\+/, "");
  if (clean.length < 8) return "******";
  const start = clean.startsWith("91") ? `+91` : clean.slice(0, 3);
  const end = clean.slice(-4);
  return `${start}******${end}`;
}

/**
 * Mask an email address (e.g., applicant@demo.local -> a***@demo.local)
 */
function maskEmail(email) {
  if (!email || typeof email !== "string") return "***@***";
  const [local, domain] = email.trim().split("@");
  if (!domain) return "***";
  const maskedLocal = local.length > 2 ? `${local[0]}***${local.slice(-1)}` : `${local[0]}***`;
  return `${maskedLocal}@${domain}`;
}

module.exports = {
  OTP_EXPIRY_SECONDS,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_SECONDS,
  normalizePhone,
  generateOtp,
  hashOtp,
  verifyOtpHash,
  maskPhone,
  maskEmail,
};
