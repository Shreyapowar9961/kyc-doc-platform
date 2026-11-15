// backend/lib/providers/email/brevo.js
/**
 * Brevo (formerly Sendinblue) Transactional Email Adapter.
 * References: https://developers.brevo.com/reference/sendtransacemail
 */

const https = require("https");

class BrevoEmailProvider {
  constructor() {
    this.name = "brevo";
    this.apiKey = process.env.BREVO_API_KEY;
    this.fromEmail = process.env.EMAIL_FROM_ADDRESS || "no-reply@kycplatform.com";
    this.fromName = process.env.EMAIL_FROM_NAME || "KYC & Loan Document Platform";
  }

  async sendEmail({ to, subject, htmlContent, textContent }) {
    if (!this.apiKey) {
      throw new Error("BREVO_API_KEY is not configured in the environment.");
    }

    const payload = JSON.stringify({
      sender: {
        name: this.fromName,
        email: this.fromEmail,
      },
      to: [
        {
          email: to,
        },
      ],
      subject,
      htmlContent: htmlContent || textContent,
      textContent: textContent || "",
    });

    return new Promise((resolve, reject) => {
      const options = {
        hostname: "api.brevo.com",
        port: 443,
        path: "/v3/smtp/email",
        method: "POST",
        headers: {
          "api-key": this.apiKey,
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
            if (res.statusCode >= 200 && res.statusCode < 300) {
              resolve({
                success: true,
                messageId: parsed.messageId || `brevo_${Date.now()}`,
                provider: "brevo",
              });
            } else {
              reject(new Error(parsed.message || `Brevo API failed with status ${res.statusCode}`));
            }
          } catch (err) {
            reject(new Error(`Failed to parse Brevo response: ${err.message}`));
          }
        });
      });

      req.on("timeout", () => {
        req.destroy();
        reject(new Error("Brevo request timed out after 10000ms"));
      });

      req.on("error", (err) => {
        reject(new Error(`Brevo network error: ${err.message}`));
      });

      req.write(payload);
      req.end();
    });
  }
}

module.exports = BrevoEmailProvider;
