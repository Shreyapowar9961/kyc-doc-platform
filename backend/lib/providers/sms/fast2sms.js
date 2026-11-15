// backend/lib/providers/sms/fast2sms.js
/**
 * Fast2SMS API Adapter for Indian Domestic SMS OTP Delivery.
 * References: https://docs.fast2sms.com/
 */

const https = require("https");

class Fast2SmsProvider {
  constructor() {
    this.name = "fast2sms";
    this.apiKey = process.env.FAST2SMS_API_KEY;
  }

  async sendOtp({ phone, otp, purpose = "LOGIN" }) {
    if (!this.apiKey) {
      throw new Error("FAST2SMS_API_KEY is not configured in the environment.");
    }

    // Strip leading '+' or non-digit characters for Indian 10-digit number format
    const cleanNumber = phone.replace(/\D/g, "").slice(-10);
    if (cleanNumber.length !== 10) {
      throw new Error(`Invalid recipient phone number format for Fast2SMS: ${phone}`);
    }

    const payload = JSON.stringify({
      route: "otp",
      variables_values: otp,
      numbers: cleanNumber,
    });

    return new Promise((resolve, reject) => {
      const options = {
        hostname: "www.fast2sms.com",
        port: 443,
        path: "/dev/bulkV2",
        method: "POST",
        headers: {
          authorization: this.apiKey,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
        },
        timeout: 10000,
      };

      const req = https.request(options, (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });

        res.on("end", () => {
          try {
            const parsed = JSON.parse(data);
            if (res.statusCode >= 200 && res.statusCode < 300 && parsed.return === true) {
              resolve({
                success: true,
                messageId: parsed.request_id || `f2s_${Date.now()}`,
                provider: "fast2sms",
              });
            } else {
              reject(new Error(parsed.message?.[0] || parsed.message || `Fast2SMS failed with status ${res.statusCode}`));
            }
          } catch (err) {
            reject(new Error(`Failed to parse Fast2SMS response: ${err.message}`));
          }
        });
      });

      req.on("timeout", () => {
        req.destroy();
        reject(new Error("Fast2SMS request timed out after 10000ms"));
      });

      req.on("error", (err) => {
        reject(new Error(`Fast2SMS network error: ${err.message}`));
      });

      req.write(payload);
      req.end();
    });
  }
}

module.exports = Fast2SmsProvider;
