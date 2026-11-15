// backend/lib/dbGuard.js
// Centralized Environment Loader & Fail-Fast Local Database Safety Guard

const path = require("path");

function initEnvironmentAndGuard() {
  const isTestMode = process.env.NODE_ENV === "test" || process.env.USE_TEST_ENV === "true";
  const envFileName = isTestMode ? ".env.test" : ".env";
  const envPath = path.resolve(__dirname, "..", envFileName);

  // Load environment variables (override if in explicit test mode)
  require("dotenv").config({ path: envPath, override: Boolean(process.env.USE_TEST_ENV === "true") });

  const rawUrl = process.env.DATABASE_URL;

  // If in Jest or test mode and URL is provided, enforce local database safety guard
  if (isTestMode && rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const isLocalHost = ["localhost", "127.0.0.1"].includes(parsed.hostname);
      const port = parsed.port || "5432";
      const dbName = parsed.pathname.replace(/^\//, "");

      if (!isLocalHost || port !== "5432" || dbName !== "kyc_doc_platform_test") {
        const sanitizedTarget = `${parsed.protocol}//${parsed.username}:***@${parsed.hostname}:${port}/${dbName}`;
        const errMsg = `[CRITICAL SAFETY ABORT] Non-local database target detected in test environment!\nTarget: ${sanitizedTarget}\nExecution aborted to protect remote database (Neon).`;
        console.error(errMsg);
        throw new Error(errMsg);
      }
    } catch (err) {
      if (err.message.includes("CRITICAL SAFETY ABORT")) {
        throw err;
      }
      // If URL parsing fails, throw safety abort
      throw new Error(`[CRITICAL SAFETY ABORT] Invalid DATABASE_URL structure: ${err.message}`);
    }
  }

  return { isTestMode, envFileName };
}

// Execute immediately when imported
const envInfo = initEnvironmentAndGuard();

module.exports = {
  initEnvironmentAndGuard,
  envInfo,
};
