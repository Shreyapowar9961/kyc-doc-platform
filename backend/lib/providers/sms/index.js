// backend/lib/providers/sms/index.js
/**
 * SMS Provider Factory.
 * Resolves active provider based on SMS_PROVIDER environment variable.
 * Enforces production provider validation:
 * - Mock provider is strictly prohibited in production.
 * - Missing or invalid credentials fail safely with descriptive errors.
 * - Zero secrets exposed in logs or errors.
 */

const mockSms = require("./mock");
const Msg91Provider = require("./msg91");
const Fast2SmsProvider = require("./fast2sms");

let activeProvider = null;

function getSmsProvider() {
  if (activeProvider) return activeProvider;

  const isProduction = process.env.NODE_ENV === "production";
  const providerName = (process.env.SMS_PROVIDER || (isProduction ? "" : "mock")).toLowerCase().trim();

  if (isProduction) {
    if (!providerName || providerName === "mock") {
      throw new Error(
        "Invalid configuration: Mock SMS provider is strictly prohibited in production. Set SMS_PROVIDER=msg91 (or fast2sms) and provide credentials."
      );
    }
    if (providerName === "msg91") {
      if (!process.env.MSG91_AUTH_KEY || !process.env.MSG91_AUTH_KEY.trim()) {
        throw new Error(
          "Missing required credential: MSG91_AUTH_KEY must be set in production."
        );
      }
      if (!process.env.MSG91_OTP_TEMPLATE_ID || !process.env.MSG91_OTP_TEMPLATE_ID.trim()) {
        throw new Error(
          "Missing required configuration: MSG91_OTP_TEMPLATE_ID must be set in production."
        );
      }
      activeProvider = new Msg91Provider();
      return activeProvider;
    }
    if (providerName === "fast2sms") {
      if (!process.env.FAST2SMS_API_KEY || !process.env.FAST2SMS_API_KEY.trim()) {
        throw new Error(
          "Missing required credential: FAST2SMS_API_KEY must be set in production."
        );
      }
      activeProvider = new Fast2SmsProvider();
      return activeProvider;
    }
    throw new Error(
      `Unsupported SMS provider '${providerName}' in production. Supported providers: 'msg91', 'fast2sms'.`
    );
  }

  // Non-production (development / test)
  if (providerName === "msg91" && process.env.MSG91_AUTH_KEY && process.env.MSG91_OTP_TEMPLATE_ID) {
    activeProvider = new Msg91Provider();
  } else if (providerName === "fast2sms" && process.env.FAST2SMS_API_KEY) {
    activeProvider = new Fast2SmsProvider();
  } else {
    activeProvider = mockSms;
  }

  return activeProvider;
}

function resetSmsProvider() {
  activeProvider = null;
}

module.exports = {
  getSmsProvider,
  resetSmsProvider,
  mockSms,
  Msg91Provider,
  Fast2SmsProvider,
};
