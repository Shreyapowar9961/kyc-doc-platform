// backend/lib/providers/sms/msg91.js
/**
 * Official MSG91 OTP V5 API Adapter.
 * Integrates with:
 * - Send OTP:   POST https://control.msg91.com/api/v5/otp
 * - Verify OTP: GET  https://control.msg91.com/api/v5/otp/verify
 * - Retry OTP:  GET  https://control.msg91.com/api/v5/otp/retry
 *
 * Implements strict security:
 * - Checks response body `type === "success"` (MSG91 returns HTTP 200 on errors)
 * - Sanitizes errors: zero authkeys or OTPs in logs/errors
 * - Handles timeouts (10s) and network failures gracefully
 * - Formats recipient to clean international format (e.g. 919876543210)
 */

const https = require("https");

class Msg91Provider {
  constructor() {
    this.name = "msg91";
    this.authKey = process.env.MSG91_AUTH_KEY;
    this.templateId = process.env.MSG91_OTP_TEMPLATE_ID;
  }

  /**
   * Normalize phone number to clean digits format for MSG91 (e.g., 919876543210).
   */
  normalizePhone(phone) {
    if (!phone) return "";
    const digits = String(phone).replace(/\D/g, "");
    if (digits.length === 10) return `91${digits}`;
    if (digits.length === 12 && digits.startsWith("91")) return digits;
    return digits;
  }

  /**
   * 1. Send OTP: POST /api/v5/otp
   */
  async sendOtp({ phone, otpLength = 6, otpExpiry = 5 }) {
    if (!this.authKey || !this.templateId) {
      throw new Error(
        "MSG91 configuration missing: MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID must be set in environment."
      );
    }

    const mobile = this.normalizePhone(phone);
    if (!mobile || mobile.length < 10) {
      throw new Error(`Invalid mobile number format for MSG91: ${phone}`);
    }

    const query = new URLSearchParams({
      template_id: this.templateId,
      mobile,
      otp_length: String(otpLength),
      otp_expiry: String(otpExpiry),
    });

    const res = await this._request("POST", `/api/v5/otp?${query.toString()}`, {});

    if (res.type !== "success") {
      const errMsg = res.message || "MSG91 failed to dispatch OTP";
      throw new Error(errMsg);
    }

    return {
      success: true,
      requestId: res.message, // MSG91 returns alphanumeric request ID in message
      provider: "msg91",
    };
  }

  /**
   * 2. Verify OTP: GET /api/v5/otp/verify
   */
  async verifyOtp({ phone, otp }) {
    if (!this.authKey) {
      throw new Error("MSG91_AUTH_KEY is not configured.");
    }

    const mobile = this.normalizePhone(phone);
    const cleanOtp = String(otp || "").trim();

    if (!cleanOtp) {
      return { success: false, reason: "INVALID_OTP", message: "OTP code cannot be empty" };
    }

    const query = new URLSearchParams({
      mobile,
      otp: cleanOtp,
    });

    const res = await this._request("GET", `/api/v5/otp/verify?${query.toString()}`);

    // Critical: MSG91 returns HTTP 200 even for wrong OTP; verify body type
    if (res.type === "success") {
      return {
        success: true,
        message: res.message || "OTP verified successfully",
      };
    }

    const rawMsg = String(res.message || "").toLowerCase();
    if (rawMsg.includes("not match") || rawMsg.includes("invalid") || rawMsg.includes("wrong")) {
      return { success: false, reason: "INVALID_OTP", message: "Invalid OTP code" };
    }
    if (rawMsg.includes("expired")) {
      return { success: false, reason: "EXPIRED_OTP", message: "OTP has expired" };
    }
    if (rawMsg.includes("already verified")) {
      return { success: false, reason: "ALREADY_VERIFIED", message: "OTP has already been verified" };
    }

    return {
      success: false,
      reason: "PROVIDER_ERROR",
      message: res.message || "OTP verification failed",
    };
  }

  /**
   * 3. Retry / Resend OTP: GET /api/v5/otp/retry
   */
  async retryOtp({ phone, retrytype = "text" }) {
    if (!this.authKey) {
      throw new Error("MSG91_AUTH_KEY is not configured.");
    }

    const mobile = this.normalizePhone(phone);
    const query = new URLSearchParams({
      mobile,
      retrytype: retrytype === "voice" ? "voice" : "text",
    });

    const res = await this._request("GET", `/api/v5/otp/retry?${query.toString()}`);

    if (res.type === "success") {
      return {
        success: true,
        message: res.message || "OTP resent successfully",
      };
    }

    const rawMsg = String(res.message || "").toLowerCase();
    if (rawMsg.includes("max retry")) {
      return {
        success: false,
        reason: "MAX_RETRIES_EXCEEDED",
        message: "Maximum OTP resend attempts exceeded on provider",
      };
    }

    throw new Error(res.message || "Failed to resend OTP via MSG91");
  }

  /**
   * Internal HTTPS Request with 10s Timeout & Safe Error Handling
   */
  _request(method, path, body = null) {
    return new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : "";
      const req = https.request(
        {
          hostname: "control.msg91.com",
          port: 443,
          path,
          method,
          headers: {
            authkey: this.authKey,
            "Content-Type": "application/json",
            ...(body && { "Content-Length": Buffer.byteLength(payload) }),
          },
          timeout: 10000,
        },
        (res) => {
          let raw = "";
          res.on("data", (chunk) => (raw += chunk));
          res.on("end", () => {
            try {
              const parsed = JSON.parse(raw);
              resolve(parsed);
            } catch (err) {
              reject(new Error(`Failed to parse MSG91 gateway response: ${raw.slice(0, 80)}`));
            }
          });
        }
      );

      req.on("timeout", () => {
        req.destroy();
        reject(new Error("MSG91 request timed out after 10000ms"));
      });

      req.on("error", (err) => {
        reject(new Error(`MSG91 network connection error: ${err.message}`));
      });

      if (payload) {
        req.write(payload);
      }
      req.end();
    });
  }
}

module.exports = Msg91Provider;
