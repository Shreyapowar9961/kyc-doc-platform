// backend/lib/providers/email/index.js
/**
 * Email Provider Factory.
 * Resolves active provider based on EMAIL_PROVIDER environment variable.
 * Enforces production provider validation:
 * - Mock provider is strictly prohibited in production.
 * - Missing or invalid credentials fail safely with descriptive errors.
 * - Zero secrets exposed in logs or errors.
 */

const mockEmail = require("./mock");
const BrevoEmailProvider = require("./brevo");
const ResendEmailProvider = require("./resend");

let activeProvider = null;

function getEmailProvider() {
  if (activeProvider) return activeProvider;

  const isProduction = process.env.NODE_ENV === "production";
  const providerName = (process.env.EMAIL_PROVIDER || (isProduction ? "" : "mock")).toLowerCase().trim();

  if (isProduction) {
    if (!providerName || providerName === "mock") {
      throw new Error(
        "Invalid configuration: Mock Email provider is strictly prohibited in production. Set EMAIL_PROVIDER=brevo or EMAIL_PROVIDER=resend."
      );
    }
    if (providerName === "resend") {
      if (!process.env.RESEND_API_KEY || !process.env.RESEND_API_KEY.trim()) {
        throw new Error(
          "Missing required credential: RESEND_API_KEY must be set in production."
        );
      }
      activeProvider = new ResendEmailProvider();
      return activeProvider;
    }
    if (providerName === "brevo") {
      if (!process.env.BREVO_API_KEY || !process.env.BREVO_API_KEY.trim()) {
        throw new Error(
          "Missing required credential: BREVO_API_KEY must be set in production."
        );
      }
      activeProvider = new BrevoEmailProvider();
      return activeProvider;
    }
    throw new Error(
      `Unsupported Email provider '${providerName}' in production. Supported providers: 'brevo', 'resend'.`
    );
  }

  // Non-production (development / test)
  if (providerName === "resend" && process.env.RESEND_API_KEY) {
    activeProvider = new ResendEmailProvider();
  } else if (providerName === "brevo" && process.env.BREVO_API_KEY) {
    activeProvider = new BrevoEmailProvider();
  } else {
    activeProvider = mockEmail;
  }

  return activeProvider;
}

function resetEmailProvider() {
  activeProvider = null;
}

module.exports = {
  getEmailProvider,
  resetEmailProvider,
  mockEmail,
};
