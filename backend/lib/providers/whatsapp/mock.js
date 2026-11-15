// backend/lib/providers/whatsapp/mock.js
/**
 * Mock WhatsApp Provider for local development and automated testing.
 * Records dispatched WhatsApp messages in an in-memory queue.
 */

const sentWhatsAppMessages = [];

class MockWhatsAppProvider {
  constructor() {
    this.name = "mock";
  }

  async sendMessage({ phone, messageText, templateName, templateParams }) {
    const record = {
      phone,
      messageText,
      templateName,
      templateParams,
      sentAt: new Date(),
    };
    sentWhatsAppMessages.push(record);
    if (process.env.NODE_ENV !== "test") {
      console.log(`[MockWhatsApp] Sent to ${phone.slice(0, 3)}******${phone.slice(-4)}: "${messageText}"`);
    }
    return {
      success: true,
      messageId: `mock_wa_${Date.now()}_${Math.random().toString(36).substring(7)}`,
      provider: "mock",
    };
  }

  getSentMessages() {
    return [...sentWhatsAppMessages];
  }

  clear() {
    sentWhatsAppMessages.length = 0;
  }
}

module.exports = new MockWhatsAppProvider();
