// backend/lib/providers/whatsapp/meta.js
/**
 * Official Meta WhatsApp Business Cloud API Adapter.
 * References: https://developers.facebook.com/docs/whatsapp/cloud-api
 */

const https = require("https");

class MetaWhatsAppProvider {
  constructor() {
    this.name = "meta";
    this.accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
    this.phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    this.apiVersion = process.env.WHATSAPP_API_VERSION || "v21.0";
  }

  async sendMessage({ phone, messageText, templateName, templateParams }) {
    if (!this.accessToken || !this.phoneNumberId) {
      throw new Error("WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID is not configured in the environment.");
    }

    // Sanitize phone to E.164 digits without '+'
    const cleanPhone = phone.replace(/\D/g, "");

    let payloadObj;
    if (templateName) {
      payloadObj = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: cleanPhone,
        type: "template",
        template: {
          name: templateName,
          language: { code: "en_US" },
          components: templateParams || [],
        },
      };
    } else {
      payloadObj = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: cleanPhone,
        type: "text",
        text: {
          preview_url: false,
          body: messageText,
        },
      };
    }

    const payload = JSON.stringify(payloadObj);

    return new Promise((resolve, reject) => {
      const options = {
        hostname: "graph.facebook.com",
        port: 443,
        path: `/${this.apiVersion}/${this.phoneNumberId}/messages`,
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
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
            if (res.statusCode >= 200 && res.statusCode < 300 && parsed.messages?.[0]?.id) {
              resolve({
                success: true,
                messageId: parsed.messages[0].id,
                provider: "meta",
              });
            } else {
              reject(new Error(parsed.error?.message || `Meta WhatsApp API failed with status ${res.statusCode}`));
            }
          } catch (err) {
            reject(new Error(`Failed to parse Meta WhatsApp response: ${err.message}`));
          }
        });
      });

      req.on("timeout", () => {
        req.destroy();
        reject(new Error("Meta WhatsApp API request timed out after 10000ms"));
      });

      req.on("error", (err) => {
        reject(new Error(`Meta WhatsApp network error: ${err.message}`));
      });

      req.write(payload);
      req.end();
    });
  }
}

module.exports = MetaWhatsAppProvider;
