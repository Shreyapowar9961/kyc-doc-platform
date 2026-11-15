// backend/middleware/auth.js
/**
 * Authoritative Authentication & Temporary-Session Gateway Middleware.
 * 
 * Guarantees:
 * - Direct authoritative Neon PostgreSQL verification for tokenVersion and isActive
 * - Strict multi-instance session revocation on credential change
 * - Whitelist-based temporary-session restriction enforcement (TEMP_PIN_RESET)
 * - Safe fail-closed error behavior on database timeout or connection failure
 * - Complete preservation of staff roles and existing RBAC
 */

const jwt = require("jsonwebtoken");
const prisma = require("../lib/prisma");

function sendError(res, status, message, extra = {}) {
  return res.status(status).json({ error: message, ...extra });
}

// In-memory cache retained solely for non-security profile metadata during warm requests
const userCache = new Map();
const USER_CACHE_TTL_MS = 30000; // 30 seconds

function invalidateUserCache(userId) {
  if (userId) userCache.delete(userId);
  else userCache.clear();
}

function getToken(req) {
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");
  if (scheme === "Bearer" && token) return token;
  return null;
}

/**
 * Normalizes request paths for strict allowlist matching.
 * Handles trailing slashes, URL casing, and route prefixes.
 * @param {import("express").Request} req 
 * @returns {string} Normalized path (e.g. "/auth/pin/change")
 */
function getNormalizedPath(req) {
  const base = req.baseUrl || "";
  const sub = req.path || "";
  let full = (base + sub).replace(/\/+$/, "").toLowerCase();
  return full || "/";
}

/**
 * Enforces temporary session restrictions for tokens with scope === "TEMP_PIN_RESET".
 * Strict allowlist: only POST /auth/pin/change, GET /auth/me, POST /auth/logout are permitted.
 * Every other route and HTTP method is rejected with 403 PIN_CHANGE_REQUIRED.
 */
function checkTemporarySessionScope(req, res, scope) {
  if (scope !== "TEMP_PIN_RESET") {
    return true; // Full access or staff
  }

  const normalizedPath = getNormalizedPath(req);
  const method = req.method.toUpperCase();

  const isAllowed =
    (method === "POST" && normalizedPath === "/auth/pin/change") ||
    (method === "GET" && normalizedPath === "/auth/me") ||
    (method === "POST" && normalizedPath === "/auth/logout");

  if (!isAllowed) {
    sendError(
      res,
      403,
      "A temporary PIN is active. You must establish a permanent personal PIN before accessing platform features.",
      {
        code: "PIN_CHANGE_REQUIRED",
        redirectTo: "/pin/change",
      }
    );
    return false;
  }

  return true;
}

/**
 * Primary Authentication Middleware.
 * Directly queries PostgreSQL to validate tokenVersion and account status on every request.
 */
async function authenticate(req, res, next) {
  try {
    const token = getToken(req);
    if (!token) return sendError(res, 401, "Authentication required");

    if (!process.env.JWT_SECRET) {
      console.error("JWT_SECRET is not set in the environment");
      return sendError(res, 500, "Server configuration error");
    }

    let payload;
    try {
      payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
    } catch (err) {
      const message =
        err.name === "TokenExpiredError"
          ? "Session expired, please log in again"
          : "Invalid token";
      return sendError(res, 401, message);
    }

    if (!payload.sub) return sendError(res, 401, "Invalid token");

    // Authoritative Database Query (Primary PostgreSQL Connection)
    // Directly checks tokenVersion and isActive without relying on process-local cache for security claims
    let user;
    try {
      user = await prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          isActive: true,
          isEmailVerified: true,
          tokenVersion: true,
          isTempPin: true,
        },
      });
    } catch (dbErr) {
      console.error("Database query failed during authenticate:", dbErr.message);
      // Strictly fail-closed on database timeout or connection error
      return sendError(
        res,
        503,
        "Authentication service temporarily unavailable. Please retry in a few moments."
      );
    }

    // A disabled or non-existent account stops working immediately
    if (!user || !user.isActive) {
      return sendError(res, 401, "Account not found or disabled");
    }

    // Authoritative tokenVersion validation:
    // Enforce strict tokenVersion requirement for APPLICANT accounts:
    // Legacy applicant JWTs lacking tokenVersion or tokens with mismatched tokenVersion
    // must be rejected immediately to guarantee that password/PIN/logout invalidations take effect.
    if (user.role === "APPLICANT") {
      if (payload.tokenVersion === undefined || payload.tokenVersion === null) {
        return sendError(
          res,
          401,
          "Session has been invalidated due to a credential change. Please log in again."
        );
      }
      if (payload.tokenVersion !== user.tokenVersion) {
        return sendError(
          res,
          401,
          "Session has been invalidated due to a credential change. Please log in again."
        );
      }
    } else {
      // Staff accounts (OFFICER, VERIFIER, CREDIT_ANALYST, MANAGER, ADMIN, FRAUD_ANALYST, AUDITOR):
      // If tokenVersion is present in the JWT, it must match user.tokenVersion in DB.
      // If tokenVersion is absent (legacy staff token issued prior to migration), allow until JWT exp
      // provided cryptographic signature is valid and user is active.
      if (payload.tokenVersion !== undefined && payload.tokenVersion !== null) {
        if (payload.tokenVersion !== user.tokenVersion) {
          return sendError(
            res,
            401,
            "Session has been invalidated due to a credential change. Please log in again."
          );
        }
      }
    }

    // Attach verified user and token scope to request
    req.user = user;
    req.userTokenScope = payload.scope || (user.isTempPin ? "TEMP_PIN_RESET" : "FULL_ACCESS");

    // Enforce temporary-session whitelist restrictions
    if (!checkTemporarySessionScope(req, res, req.userTokenScope)) {
      return; // Response already written with 403 PIN_CHANGE_REQUIRED
    }

    next();
  } catch (err) {
    if (err.message && err.message.includes("Timed out fetching a new connection")) {
      console.error("⚠️ Database connection pool busy:", err.message);
      return sendError(res, 503, "Database is currently warming up. Please refresh in a few seconds.");
    }
    next(err);
  }
}

// Role authorization helper
function allowRoles(...roles) {
  return (req, res, next) => {
    if (!req.user) return sendError(res, 401, "Authentication required");
    if (!roles.includes(req.user.role)) {
      return sendError(res, 403, "You do not have permission to do this");
    }
    next();
  };
}

module.exports = {
  authenticate,
  allowRoles,
  invalidateUserCache,
  checkTemporarySessionScope,
  getNormalizedPath,
};
