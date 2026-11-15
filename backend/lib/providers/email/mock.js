// backend/lib/providers/email/mock.js
/**
 * Mock Email Provider for local development and automated testing.
 * Records dispatched emails in an in-memory queue.
 */

const sentEmails = [];

class MockEmailProvider {
  constructor() {
    this.name = "mock";
  }

  async sendEmail({ to, subject, htmlContent, textContent }) {
    const record = {
      to,
      subject,
      htmlContent,
      textContent,
      sentAt: new Date(),
    };
    sentEmails.push(record);
    if (process.env.NODE_ENV !== "test") {
      console.log(`[MockEmail] Sent to ${to}: "${subject}"`);
    }
    return {
      success: true,
      messageId: `mock_email_${Date.now()}_${Math.random().toString(36).substring(7)}`,
      provider: "mock",
    };
  }

  getSentEmails() {
    return [...sentEmails];
  }

  clear() {
    sentEmails.length = 0;
  }
}

module.exports = new MockEmailProvider();
