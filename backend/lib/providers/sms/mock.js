// backend/lib/providers/sms/mock.js
/**
 * Mock SMS Provider for local development and automated testing.
 * Implements the full MSG91 OTP V5 interface:
 * - sendOtp({ phone, otpLength, otpExpiry })
 * - verifyOtp({ phone, otp })
 * - retryOtp({ phone, retrytype })
 *
 * Tracks sent messages and in-memory OTP states without external network dependencies.
 */

const sentMessages = [];
const activeOtps = new Map();

class MockSmsProvider {
  constructor() {
    this.name = "mock";
    this.nextOtp = null;
  }

  normalizePhone(phone) {
    if (!phone) return "";
    const digits = String(phone).replace(/\D/g, "");
    if (digits.length === 10) return `91${digits}`;
    if (digits.length === 12 && digits.startsWith("91")) return digits;
    return digits;
  }

  setNextOtp(otp) {
    this.nextOtp = otp;
  }

  async sendOtp({ phone, otp, otpLength = 6, otpExpiry = 5, purpose = "LOGIN" }) {
    const cleanPhone = this.normalizePhone(phone);
    const otpValue = otp || this.nextOtp || "123456";
    this.nextOtp = null; // Reset after single use

    const record = {
      phone,
      cleanPhone,
      otp: otpValue,
      purpose,
      sentAt: new Date(),
      expiresAt: Date.now() + otpExpiry * 60 * 1000,
      attempts: 0,
      maxAttempts: 3,
      retries: 0,
      verified: false,
    };

    activeOtps.set(cleanPhone, record);
    sentMessages.push({ ...record });

    if (process.env.NODE_ENV !== "test") {
      const masked = cleanPhone.length >= 8 ? `${cleanPhone.slice(0, 4)}******${cleanPhone.slice(-2)}` : "******";
      console.log(`[MockSMS:MSG91] OTP generated for ${masked} (code: ${otpValue})`);
    }

    return {
      success: true,
      requestId: `mock_req_${Date.now()}_${Math.random().toString(36).substring(7)}`,
      provider: "mock",
    };
  }

  async verifyOtp({ phone, otp }) {
    const cleanPhone = this.normalizePhone(phone);
    const record = activeOtps.get(cleanPhone);

    if (!record) {
      return { success: false, reason: "INVALID_OTP", message: "OTP not match" };
    }

    if (record.verified) {
      return { success: false, reason: "ALREADY_VERIFIED", message: "Already Verified" };
    }

    if (Date.now() > record.expiresAt) {
      return { success: false, reason: "EXPIRED_OTP", message: "OTP expired" };
    }

    record.attempts++;

    if (String(otp).trim() === record.otp) {
      record.verified = true;
      return { success: true, message: "OTP verified successfully" };
    }

    return { success: false, reason: "INVALID_OTP", message: "OTP not match" };
  }

  async retryOtp({ phone, retrytype = "text" }) {
    const cleanPhone = this.normalizePhone(phone);
    const record = activeOtps.get(cleanPhone);

    if (!record) {
      return { success: false, reason: "PROVIDER_ERROR", message: "No active OTP found" };
    }

    if (record.retries >= 2) {
      return {
        success: false,
        reason: "MAX_RETRIES_EXCEEDED",
        message: "Max Retry Attempted",
      };
    }

    record.retries++;
    record.expiresAt = Date.now() + 5 * 60 * 1000;
    sentMessages.push({
      phone: cleanPhone,
      otp: record.otp,
      purpose: "RESEND",
      sentAt: new Date(),
    });

    return {
      success: true,
      message: "retry send successfully",
    };
  }

  forceExpire(phone) {
    const cleanPhone = this.normalizePhone(phone);
    const record = activeOtps.get(cleanPhone);
    if (record) {
      record.expiresAt = Date.now() - 1000;
    }
  }

  getLatestOtp(phone) {
    const cleanPhone = this.normalizePhone(phone);
    return activeOtps.get(cleanPhone)?.otp || null;
  }

  getSentMessages() {
    return [...sentMessages];
  }

  clear() {
    sentMessages.length = 0;
    activeOtps.clear();
    this.nextOtp = null;
  }
}

module.exports = new MockSmsProvider();
