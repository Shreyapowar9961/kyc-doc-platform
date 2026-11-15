// backend/lib/providers/whatsapp/index.js
/**
 * WhatsApp Provider Factory.
 * Resolves active provider based on WHATSAPP_PROVIDER environment variable.
 * Enforces production provider validation:
 * - Mock provider is strictly prohibited in production.
 * - Missing or invalid credentials fail safely with descriptive errors.
 * - Zero secrets exposed in logs or errors.
 */

const mockWhatsApp = require("./mock");
const MetaWhatsAppProvider = require("./meta");

let activeProvider = null;

function getWhatsAppProvider() {
  if (activeProvider) return activeProvider;

  const isProduction = process.env.NODE_ENV === "production";
  const providerName = (process.env.WHATSAPP_PROVIDER || (isProduction ? "" : "mock")).toLowerCase().trim();

  if (isProduction) {
    if (!providerName || providerName === "mock") {
      throw new Error(
        "Invalid configuration: Mock WhatsApp provider is strictly prohibited in production. Set WHATSAPP_PROVIDER=meta and provide WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID."
      );
    }
    if (providerName !== "meta") {
      throw new Error(
        `Unsupported WhatsApp provider '${providerName}' in production. Supported provider: 'meta'.`
      );
    }
    if (
      !process.env.WHATSAPP_ACCESS_TOKEN ||
      !process.env.WHATSAPP_ACCESS_TOKEN.trim() ||
      !process.env.WHATSAPP_PHONE_NUMBER_ID ||
      !process.env.WHATSAPP_PHONE_NUMBER_ID.trim()
    ) {
      throw new Error(
        "Missing required credentials: WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID must be set in production."
      );
    }
    activeProvider = new MetaWhatsAppProvider();
    return activeProvider;
  }

  // Non-production (development / test)
  if (providerName === "meta" && process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID) {
    activeProvider = new MetaWhatsAppProvider();
  } else {
    activeProvider = mockWhatsApp;
  }

  return activeProvider;
}

function resetWhatsAppProvider() {
  activeProvider = null;
}

module.exports = {
  getWhatsAppProvider,
  resetWhatsAppProvider,
  mockWhatsApp,
};
