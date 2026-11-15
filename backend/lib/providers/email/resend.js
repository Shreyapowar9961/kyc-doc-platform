// backend/lib/providers/email/resend.js
/**
 * Resend Transactional Email Provider Adapter.
 * References: https://resend.com/docs/api-reference/emails/send-email
 */

const https = require("https");

class ResendEmailProvider {
  constructor() {
    this.name = "resend";
    this.apiKey = process.env.RESEND_API_KEY;
    const fromAddress = process.env.EMAIL_FROM_ADDRESS;
    const fromName = process.env.EMAIL_FROM_NAME || "KYC & Loan Document Platform";
    if (fromAddress) {
      this.from = fromName ? `${fromName} <${fromAddress}>` : fromAddress;
    } else {
      this.from = process.env.EMAIL_FROM || "KYC & Loan Document Platform <onboarding@resend.dev>";
    }
  }

  async sendEmail({ to, subject, htmlContent, textContent }) {
    if (!this.apiKey || !this.apiKey.trim()) {
      throw new Error("RESEND_API_KEY is not configured in the environment.");
    }

    const payload = JSON.stringify({
      from: this.from,
      to: [to],
      subject,
      html: htmlContent || textContent,
      text: textContent || "",
    });

    return new Promise((resolve, reject) => {
      const options = {
        hostname: "api.resend.com",
        port: 443,
        path: "/emails",
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
          "User-Agent": "kyc-platform",
        },
        timeout: 15000,
      };

      const req = https.request(options, (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });

        res.on("end", () => {
          try {
            const parsed = JSON.parse(data);
            if (res.statusCode >= 200 && res.statusCode < 300) {
              resolve({
                success: true,
                messageId: parsed.id || `resend_${Date.now()}`,
                provider: "resend",
              });
            } else {
              const errMsg = parsed.message || `Resend API failed with status ${res.statusCode}`;
              reject(new Error(errMsg));
            }
          } catch (err) {
            reject(new Error(`Failed to parse Resend response: ${err.message}`));
          }
        });
      });

      req.on("timeout", () => {
        req.destroy();
        reject(new Error("Resend request timed out after 15000ms"));
      });

      req.on("error", (err) => {
        reject(new Error(`Resend network error: ${err.message}`));
      });

      req.write(payload);
      req.end();
    });
  }
}

module.exports = ResendEmailProvider;
