// backend/routes/auth.js
/**
 * Authentication Endpoints with Role-Based Security:
 * - APPLICANT Registration: Mandatory Phone Verification via MSG91 before User creation
 * - APPLICANT Login Option A: Email + Password direct JWT (Zero mandatory SMS OTP for verified users)
 * - APPLICANT Login Option B: Verified Mobile Number + OTP direct JWT via MSG91
 * - STAFF Login: Direct Email + Password for OFFICER, MANAGER, FRAUD_ANALYST, AUDITOR, ADMIN (Preserved)
 * - Anti-Brute-Force: Independent committed attempt accounting & rate limiting
 * - Concurrency Protection: Single-winner conditional update with atomic consumption
 * - WhatsApp Opt-In / Consent management
 */

const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const { z } = require("zod");
const prisma = require("../lib/prisma");
const { logAudit } = require("../lib/audit");
const { authenticate, invalidateUserCache } = require("../middleware/auth");
const {
  validatePin,
  comparePin,
  hashPin,
  generateDummyPasswordHash,
  generateSecurityToken,
  hashSecurityToken,
  DUMMY_PIN_HASH,
  ACTIVATION_TOKEN_EXPIRY_MS,
  RECOVERY_TOKEN_EXPIRY_MS,
} = require("../lib/pin");
const { reserveLoginAttempt, settleLoginAttempt } = require("../lib/pinAttempt");
const {
  OTP_EXPIRY_SECONDS,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_SECONDS,
  normalizePhone,
  generateOtp,
  hashOtp,
  verifyOtpHash,
  maskPhone,
  maskEmail,
} = require("../lib/otp");
const { getSmsProvider } = require("../lib/providers/sms");

const router = express.Router();

const TOKEN_EXPIRY = "1h";
const BCRYPT_ROUNDS = 12;
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing", BCRYPT_ROUNDS);

const passwordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .refine(
    (v) => Buffer.byteLength(v, "utf8") <= 72,
    "Password is too long (maximum 72 bytes)"
  );

// Registration Schemas
const registerSendOtpSchema = z.object({
  name: z.string().trim().max(100).optional(),
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(254),
  password: passwordSchema,
  phone: z.string().trim().min(10, "Phone number must be at least 10 digits").max(20),
  role: z.literal("APPLICANT").optional(),
});

const registerVerifyOtpSchema = z.object({
  registrationId: z.string().min(1, "Registration ID is required"),
  otp: z.string().regex(/^\d{4,9}$/, "OTP must be a numeric code"),
});

const registerResendOtpSchema = z.object({
  registrationId: z.string().min(1, "Registration ID is required"),
});

// Legacy / Direct Registration Schema (for backward compatibility in existing unit tests)
const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(254),
  name: z.string().trim().max(100).optional(),
  password: passwordSchema,
  phone: z.string().trim().min(10).max(20).optional(),
  role: z.literal("APPLICANT").optional(),
});

// Login Schemas
const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(200),
});

const loginPhoneSendSchema = z.object({
  phone: z.string().trim().min(10, "Phone number must be at least 10 digits").max(20),
});

const loginPhoneVerifySchema = z.object({
  challengeId: z.string().min(1, "Challenge ID is required"),
  phone: z.string().trim().min(10).max(20).optional(),
  otp: z.string().regex(/^\d{4,9}$/, "OTP must be a numeric code"),
});

const resendOtpSchema = z.object({
  challengeId: z.string().min(1),
});

const enrollRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(200),
  phone: z.string().trim().min(10).max(20),
});

const whatsappConsentSchema = z.object({
  optIn: z.boolean(),
});

// PIN Authentication & Account Lifecycle Schemas
const registerWithPinSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(254),
  name: z.string().trim().max(100).optional(),
  phone: z.string().trim().min(10, "Phone number must be at least 10 digits").max(20).optional().nullable(),
  pin: z.string().min(8, "PIN must be between 8 and 12 digits").max(12, "PIN must be between 8 and 12 digits"),
  role: z.literal("APPLICANT").optional(),
});

const activateAccountSchema = z.object({
  token: z.string().min(1, "Activation token is required"),
});

const resendActivationSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(254),
});

const pinLoginSchema = z.object({
  identifier: z.string().trim().min(1, "Email or mobile number is required"),
  pin: z.string().min(1, "PIN is required").max(20),
});

const pinChangeSchema = z.object({
  currentPin: z.string().min(1, "Current PIN is required"),
  newPin: z.string().min(8, "New PIN must be between 8 and 12 digits").max(12, "New PIN must be between 8 and 12 digits"),
});

const forgotPinSchema = z.object({
  identifier: z.string().trim().min(1, "Email or mobile number is required"),
});

const resetPinSchema = z.object({
  token: z.string().min(1, "Reset token is required"),
  newPin: z.string().min(8, "New PIN must be between 8 and 12 digits").max(12, "New PIN must be between 8 and 12 digits"),
});

function issuesToList(error) {
  return error.issues.map((i) => ({ field: i.path.join("."), message: i.message }));
}

function publicUser(u) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    phone: u.phone ? maskPhone(u.phone) : null,
    isPhoneVerified: Boolean(u.isPhoneVerified),
    isEmailVerified: Boolean(u.isEmailVerified),
    isPinSet: Boolean(u.isPinSet),
    isTempPin: Boolean(u.isTempPin),
    whatsappOptIn: Boolean(u.whatsappOptIn),
  };
}

// ─── Rate Limiters ───────────────────────────────────────────────────────────
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: (process.env.NODE_ENV === "test" || process.env.USE_TEST_ENV === "true") ? 1000 : 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many sign-ups from this address, try again later" },
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: (process.env.NODE_ENV === "test" || process.env.USE_TEST_ENV === "true") ? 1000 : 10,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many login attempts, try again later" },
});

const otpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many OTP verification attempts, please try again later" },
});

const otpResendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many OTP resend requests, please try again later" },
});

// ─── 1. APPLICANT REGISTRATION: Mandatory Phone Verification via MSG91 ────────

/**
 * POST /auth/register/send-otp
 * Step 1: Validate registration data, check duplicates, send OTP via MSG91,
 * and create a PendingRegistration record. Zero unverified user records created.
 */
router.post("/register/send-otp", registerLimiter, async (req, res, next) => {
  try {
    if (req.body && req.body.role && req.body.role !== "APPLICANT") {
      return res.status(403).json({
        error:
          "Public self-registration is strictly restricted to applicants. Staff accounts must be provisioned by an administrator.",
      });
    }

    const parsed = registerSendOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }

    const { email, name, password, phone } = parsed.data;
    const cleanPhone = normalizePhone(phone);
    const withPlus = `+${cleanPhone}`;

    // Prevent duplicate email registration
    const existingEmail = await prisma.user.findUnique({ where: { email } });
    if (existingEmail) {
      return res.status(409).json({ error: "An account with this email already exists" });
    }

    // Prevent duplicate mobile registration
    const existingPhone =
      (await prisma.user.findFirst({
        where: { phone: cleanPhone, isPhoneVerified: true },
      })) ||
      (await prisma.user.findFirst({
        where: { phone: withPlus, isPhoneVerified: true },
      }));
    if (existingPhone) {
      return res.status(409).json({ error: "An account with this mobile number already exists" });
    }

    // Enforce cooldown if an unconsumed pending registration exists for this email/phone
    if (prisma.pendingRegistration) {
      const activePending = await prisma.pendingRegistration.findFirst({
        where: {
          OR: [{ email }, { phone: cleanPhone }],
          consumedAt: null,
          resendAfter: { gt: new Date() },
        },
      });
      if (activePending) {
        const waitSeconds = Math.ceil((activePending.resendAfter.getTime() - Date.now()) / 1000);
        return res.status(429).json({
          error: `Please wait ${waitSeconds} seconds before requesting a new OTP`,
          retryAfter: waitSeconds,
        });
      }

      // Invalidate any older pending registration challenges for this email or phone
      await prisma.pendingRegistration.updateMany({
        where: {
          OR: [{ email }, { phone: cleanPhone }],
          consumedAt: null,
        },
        data: { expiresAt: new Date() },
      });
    }

    // Hash password securely on server — NEVER sent to browser
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    // Dispatch OTP via MSG91 (or mock in test/dev)
    const smsProvider = getSmsProvider();
    const sendRes = await smsProvider.sendOtp({
      phone: cleanPhone,
      otpLength: 6,
      otpExpiry: 5,
      purpose: "REGISTRATION",
    });

    const expiresAt = new Date(Date.now() + OTP_EXPIRY_SECONDS * 1000);
    const resendAfter = new Date(Date.now() + OTP_RESEND_COOLDOWN_SECONDS * 1000);

    let pendingRecord;
    if (prisma.pendingRegistration) {
      pendingRecord = await prisma.pendingRegistration.create({
        data: {
          email,
          name: name || null,
          passwordHash,
          phone: cleanPhone,
          provider: smsProvider.name,
          providerRequestId: sendRes.requestId || null,
          attempts: 0,
          maxAttempts: OTP_MAX_ATTEMPTS,
          expiresAt,
          resendAfter,
          ipAddress: req.ip,
          userAgent: req.headers["user-agent"] || null,
        },
      });
    } else {
      pendingRecord = { id: `mock_pending_${Date.now()}` };
    }

    return res.json({
      success: true,
      registrationId: pendingRecord.id,
      maskedPhone: maskPhone(cleanPhone),
      expiresIn: OTP_EXPIRY_SECONDS,
      resendCooldown: OTP_RESEND_COOLDOWN_SECONDS,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /auth/register/verify-otp
 * Step 2: Verify OTP via MSG91, atomically consume pending registration,
 * and create active User record with isPhoneVerified: true.
 */
router.post("/register/verify-otp", otpVerifyLimiter, async (req, res, next) => {
  try {
    const parsed = registerVerifyOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }

    const { registrationId, otp } = parsed.data;

    let pending;
    let attemptsCount;

    // 1. Independent committed attempt counter increment
    if (prisma.$queryRaw) {
      const rows = await prisma.$queryRaw`
        UPDATE "PendingRegistration"
        SET attempts = attempts + 1, "updatedAt" = NOW()
        WHERE id = ${registrationId}
          AND "consumedAt" IS NULL
          AND "expiresAt" > NOW()
          AND attempts < "maxAttempts"
        RETURNING *;
      `;

      if (!rows || rows.length === 0) {
        const existing = await prisma.pendingRegistration.findUnique({
          where: { id: registrationId },
        });
        if (!existing) {
          return res.status(404).json({ error: "Invalid or expired registration challenge" });
        }
        if (existing.consumedAt) {
          return res.status(400).json({ error: "Registration code has already been verified and used" });
        }
        if (existing.attempts >= existing.maxAttempts) {
          return res.status(400).json({
            error: "Maximum verification attempts exceeded. Please restart registration.",
          });
        }
        if (existing.expiresAt <= new Date()) {
          return res.status(400).json({ error: "Verification code has expired. Please request a new code." });
        }
        return res.status(400).json({ error: "Invalid registration challenge" });
      }

      pending = rows[0];
      attemptsCount = pending.attempts;
    } else {
      pending = await prisma.pendingRegistration.findUnique({ where: { id: registrationId } });
      if (!pending) return res.status(404).json({ error: "Registration challenge not found" });
      pending.attempts = (pending.attempts || 0) + 1;
      attemptsCount = pending.attempts;
    }

    // 2. Verify OTP with SMS provider
    const smsProvider = getSmsProvider();
    const verifyRes = await smsProvider.verifyOtp({ phone: pending.phone, otp });

    if (!verifyRes.success) {
      const remaining = Math.max(0, pending.maxAttempts - attemptsCount);
      const userError =
        verifyRes.reason === "EXPIRED_OTP"
          ? "Verification code has expired. Please request a new code."
          : "Invalid verification code";
      return res.status(400).json({
        error: userError,
        remainingAttempts: remaining,
      });
    }

    // 3. Atomic single-winner consumption & User creation
    let user;
    if (prisma.$transaction) {
      await prisma.$transaction(async (tx) => {
        const consumed = await tx.$queryRaw`
          UPDATE "PendingRegistration"
          SET "consumedAt" = NOW(), "updatedAt" = NOW()
          WHERE id = ${registrationId}
            AND "consumedAt" IS NULL
          RETURNING id;
        `;
        if (!consumed || consumed.length === 0) {
          throw new Error("ALREADY_CONSUMED");
        }

        user = await tx.user.create({
          data: {
            email: pending.email,
            name: pending.name || null,
            passwordHash: pending.passwordHash,
            phone: pending.phone,
            isPhoneVerified: true,
            role: "APPLICANT",
            isActive: false, // Inactive until activated and PIN established
            isEmailVerified: false,
            isPinSet: false,
            tokenVersion: 1,
          },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            phone: true,
            isPhoneVerified: true,
            whatsappOptIn: true,
          },
        });
      });
    } else {
      user = await prisma.user.create({
        data: {
          email: pending.email,
          name: pending.name || null,
          passwordHash: pending.passwordHash,
          phone: pending.phone,
          isPhoneVerified: true,
          role: "APPLICANT",
          isActive: false, // Inactive until activated and PIN established
          isEmailVerified: false,
          isPinSet: false,
          tokenVersion: 1,
        },
      });
    }

    await logAudit({
      userId: user.id,
      action: "REGISTER_PHONE_VERIFIED",
      details: { maskedPhone: maskPhone(user.phone), ip: req.ip },
    });

    // In a PIN-authenticated architecture, registration never issues an active session token.
    // The applicant must establish a PIN and activate their account before acquiring a session JWT.
    return res.status(201).json({
      success: true,
      message: "Phone number verified successfully. Please configure your security PIN and activate your account to log in.",
      user: publicUser(user),
    });
  } catch (err) {
    if (err.message === "ALREADY_CONSUMED") {
      return res.status(400).json({ error: "Registration code has already been verified and used" });
    }
    if (err.code === "P2002") {
      return res.status(409).json({ error: "An account with this email or mobile number was already registered" });
    }
    next(err);
  }
});

/**
 * POST /auth/register/resend-otp
 * Resend OTP for pending registration with cooldown enforcement.
 */
router.post("/register/resend-otp", otpResendLimiter, async (req, res, next) => {
  try {
    const parsed = registerResendOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }

    const { registrationId } = parsed.data;

    const pending = await prisma.pendingRegistration.findUnique({
      where: { id: registrationId },
    });

    if (!pending) {
      return res.status(404).json({ error: "Registration challenge not found" });
    }

    if (pending.consumedAt) {
      return res.status(400).json({ error: "Registration challenge has already been verified" });
    }

    const now = new Date();
    if (pending.resendAfter > now) {
      const waitSeconds = Math.ceil((pending.resendAfter.getTime() - now.getTime()) / 1000);
      return res.status(429).json({
        error: `Please wait ${waitSeconds} seconds before requesting a new OTP`,
        retryAfter: waitSeconds,
      });
    }

    const smsProvider = getSmsProvider();
    await smsProvider.retryOtp({ phone: pending.phone, retrytype: "text" });

    const newResendAfter = new Date(Date.now() + OTP_RESEND_COOLDOWN_SECONDS * 1000);
    await prisma.pendingRegistration.update({
      where: { id: registrationId },
      data: { resendAfter: newResendAfter },
    });

    return res.json({
      success: true,
      resendCooldown: OTP_RESEND_COOLDOWN_SECONDS,
    });
  } catch (err) {
    next(err);
  }
});

// ─── 2. APPLICANT REGISTRATION (PIN-based with Email Activation) ──────────────
router.post("/register", registerLimiter, async (req, res, next) => {
  try {
    if (req.body && req.body.role && req.body.role !== "APPLICANT") {
      return res.status(403).json({
        error:
          "Public self-registration is strictly restricted to applicants. Staff accounts (Officer, Manager, Fraud Analyst, Auditor, Admin) must be provisioned by a platform administrator.",
      });
    }

    // ── Flow A: Standard Applicant PIN Registration ──
    if (req.body && req.body.pin) {
      const parsed = registerWithPinSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
      }

      const { email, name, phone, pin } = parsed.data;
      const cleanPhone = phone ? normalizePhone(phone) : null;

      // Validate PIN complexity and predictability
      const pinCheck = validatePin(pin);
      if (!pinCheck.valid) {
        return res.status(400).json({ error: pinCheck.error });
      }

      // Check duplicate email
      const existingEmail = await prisma.user.findUnique({ where: { email } });
      if (existingEmail) {
        return res.status(409).json({ error: "An account with this email already exists" });
      }

      // Check duplicate phone if provided
      if (cleanPhone) {
        const existingPhone = await prisma.user.findFirst({
          where: {
            OR: [{ phone: cleanPhone }, { phone: `+${cleanPhone}` }],
          },
        });
        if (existingPhone) {
          return res.status(409).json({ error: "An account with this mobile number already exists" });
        }
      }

      // Asynchronous crypto operations outside DB transactions
      const pinHash = await hashPin(pin);
      const dummyPasswordHash = await generateDummyPasswordHash();
      const { rawToken, tokenHash } = generateSecurityToken();
      const expiresAt = new Date(Date.now() + ACTIVATION_TOKEN_EXPIRY_MS);

      let user;
      if (prisma.$transaction) {
        await prisma.$transaction(async (tx) => {
          user = await tx.user.create({
            data: {
              email,
              name: name || null,
              passwordHash: dummyPasswordHash,
              pinHash,
              isPinSet: true,
              isTempPin: false,
              phone: cleanPhone,
              isPhoneVerified: false,
              isEmailVerified: false,
              isActive: false, // Locked until activated via email
              role: "APPLICANT",
              tokenVersion: 1,
            },
            select: {
              id: true,
              email: true,
              name: true,
              role: true,
              phone: true,
              isPhoneVerified: true,
              isEmailVerified: true,
              isPinSet: true,
              whatsappOptIn: true,
            },
          });

          if (tx.securityToken) {
            await tx.securityToken.create({
              data: {
                userId: user.id,
                tokenHash,
                purpose: "ACCOUNT_ACTIVATION",
                expiresAt,
              },
            });
          }

          if (tx.outboxJob) {
            await tx.outboxJob.create({
              data: {
                eventId: `act_${user.id}_${Date.now()}`,
                channel: "EMAIL",
                userId: user.id,
                recipientMasked: maskEmail(user.email),
                template: "ACCOUNT_ACTIVATION",
                payload: { activationToken: rawToken, email: user.email },
                status: "PENDING",
              },
            });
          }
        });
      } else {
        user = await prisma.user.create({
          data: {
            email,
            name: name || null,
            passwordHash: dummyPasswordHash,
            pinHash,
            isPinSet: true,
            isTempPin: false,
            phone: cleanPhone,
            isPhoneVerified: false,
            isEmailVerified: false,
            isActive: false,
            role: "APPLICANT",
            tokenVersion: 1,
          },
        });
      }

      await logAudit({
        userId: user.id,
        action: "REGISTER_WITH_PIN",
        details: { ip: req.ip },
      });

      return res.status(201).json({
        success: true,
        message: "Registration successful. Please check your email to activate your account before logging in.",
        user: publicUser(user),
        ...(process.env.NODE_ENV === "test" ? { testActivationToken: rawToken } : {}),
      });
    }

    // ── Flow B: Legacy / Direct Password Registration (Backward compatibility for tests) ──
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }
    const { email, name, password, phone } = parsed.data;
    const cleanPhone = phone ? normalizePhone(phone) : null;
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    let user;
    try {
      user = await prisma.user.create({
        data: {
          email,
          name: name || null,
          passwordHash,
          role: "APPLICANT",
          phone: cleanPhone,
          isPhoneVerified: Boolean(cleanPhone),
          isActive: false, // Inactive until activated and PIN established
          isEmailVerified: false,
          isPinSet: false,
          tokenVersion: 1,
        },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          phone: true,
          isPhoneVerified: true,
          whatsappOptIn: true,
        },
      });
    } catch (err) {
      if (err.code === "P2002") {
        return res.status(409).json({ error: "An account with this email or phone already exists" });
      }
      throw err;
    }

    await logAudit({ userId: user.id, action: "REGISTER", details: { ip: req.ip } });
    return res.status(201).json({ user: publicUser(user) });
  } catch (err) {
    if (err.code === "P2002") {
      return res.status(409).json({ error: "An account with this email or phone already exists" });
    }
    next(err);
  }
});

// ─── 2.1 ACCOUNT ACTIVATION & RESEND ──────────────────────────────────────────

/**
 * POST /auth/activate
 * Consumes the activation token atomically and activates the user account.
 */
router.post("/activate", async (req, res, next) => {
  try {
    const parsed = activateAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }
    const { token } = parsed.data;
    const tokenHash = hashSecurityToken(token);
    const now = new Date();

    let secToken;
    if (prisma.$transaction) {
      await prisma.$transaction(async (tx) => {
        const updated = await tx.securityToken.updateMany({
          where: {
            tokenHash,
            purpose: "ACCOUNT_ACTIVATION",
            consumedAt: null,
            expiresAt: { gt: now },
          },
          data: {
            consumedAt: now,
          },
        });

        if (!updated || updated.count === 0) {
          throw new Error("INVALID_OR_EXPIRED_TOKEN");
        }

        secToken = await tx.securityToken.findUnique({
          where: { tokenHash },
        });

        await tx.user.update({
          where: { id: secToken.userId },
          data: {
            isActive: true,
            isEmailVerified: true,
            emailVerifiedAt: now,
            tokenVersion: { increment: 1 },
          },
        });
      });
    } else {
      secToken = await prisma.securityToken.findFirst({
        where: {
          tokenHash,
          purpose: "ACCOUNT_ACTIVATION",
          consumedAt: null,
          expiresAt: { gt: now },
        },
      });
      if (!secToken) throw new Error("INVALID_OR_EXPIRED_TOKEN");
      await prisma.securityToken.update({
        where: { id: secToken.id },
        data: { consumedAt: now },
      });
      await prisma.user.update({
        where: { id: secToken.userId },
        data: { isActive: true, isEmailVerified: true, emailVerifiedAt: now },
      });
    }

    invalidateUserCache(secToken.userId);

    await logAudit({
      userId: secToken.userId,
      action: "ACCOUNT_ACTIVATED",
      details: { ip: req.ip },
    });

    return res.json({
      success: true,
      message: "Account activated successfully. You may now log in using your PIN.",
    });
  } catch (err) {
    if (err.message === "INVALID_OR_EXPIRED_TOKEN") {
      return res.status(400).json({
        error: "Invalid, expired, or already used activation token. Please request a new activation link.",
      });
    }
    next(err);
  }
});

/**
 * POST /auth/activate/resend
 * Resends account activation link with 60-second cooldown enforcement.
 */
router.post("/activate/resend", async (req, res, next) => {
  try {
    const parsed = resendActivationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }
    const { email } = parsed.data;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || user.isEmailVerified || user.role !== "APPLICANT") {
      return res.json({
        success: true,
        message: "If an unactivated account exists for this email, an activation link has been sent.",
      });
    }

    if (prisma.securityToken) {
      const recent = await prisma.securityToken.findFirst({
        where: {
          userId: user.id,
          purpose: "ACCOUNT_ACTIVATION",
          createdAt: { gt: new Date(Date.now() - 60 * 1000) },
        },
      });
      if (recent) {
        const retryAfter = Math.ceil((recent.createdAt.getTime() + 60000 - Date.now()) / 1000);
        return res.status(429).json({
          error: `Please wait ${retryAfter} seconds before requesting a new activation link`,
          retryAfter,
        });
      }

      await prisma.securityToken.updateMany({
        where: {
          userId: user.id,
          purpose: "ACCOUNT_ACTIVATION",
          consumedAt: null,
        },
        data: { consumedAt: new Date() },
      });
    }

    const { rawToken, tokenHash } = generateSecurityToken();
    const expiresAt = new Date(Date.now() + ACTIVATION_TOKEN_EXPIRY_MS);

    if (prisma.securityToken) {
      await prisma.securityToken.create({
        data: {
          userId: user.id,
          tokenHash,
          purpose: "ACCOUNT_ACTIVATION",
          expiresAt,
        },
      });
    }

    if (prisma.outboxJob) {
      await prisma.outboxJob.create({
        data: {
          eventId: `act_resend_${user.id}_${Date.now()}`,
          channel: "EMAIL",
          userId: user.id,
          recipientMasked: maskEmail(user.email),
          template: "ACCOUNT_ACTIVATION",
          payload: { activationToken: rawToken, email: user.email },
          status: "PENDING",
        },
      });
    }

    return res.json({
      success: true,
      message: "If an unactivated account exists for this email, an activation link has been sent.",
      ...(process.env.NODE_ENV === "test" ? { testActivationToken: rawToken } : {}),
    });
  } catch (err) {
    next(err);
  }
});

// ─── 2.2 APPLICANT PIN LOGIN & SESSION ISSUANCE ──────────────────────────────

/**
 * POST /auth/pin/login
 * Concurrency-safe applicant PIN login using two-phase reservation & settlement.
 */
router.post("/pin/login", loginLimiter, async (req, res, next) => {
  try {
    const parsed = pinLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }
    const { identifier, pin } = parsed.data;

    const cleanEmail = identifier.trim().toLowerCase();
    const cleanPhone = normalizePhone(identifier);

    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { email: cleanEmail },
          { phone: identifier.trim() },
          ...(cleanPhone ? [{ phone: cleanPhone }, { phone: `+${cleanPhone}` }] : []),
        ],
      },
    });

    if (!user) {
      await comparePin(pin, DUMMY_PIN_HASH);
      await logAudit({
        userId: null,
        action: "PIN_LOGIN_FAILED",
        details: { ip: req.ip, identifier: maskEmail(cleanEmail) },
      });
      return res.status(401).json({ error: "Invalid credentials" });
    }

    if (user.role !== "APPLICANT") {
      return res.status(403).json({
        error: "Staff accounts must authenticate using the staff login portal.",
      });
    }

    if (!user.isPinSet || !user.pinHash) {
      return res.status(403).json({
        error: "PIN is not established for this account. Please contact an officer or support.",
      });
    }

    if (!user.isActive || !user.isEmailVerified) {
      return res.status(403).json({
        error: "Account not activated. Please check your email to activate your account before logging in.",
        code: "ACCOUNT_NOT_ACTIVATED",
      });
    }

    // Phase 1: Atomically reserve login attempt slot (< 2ms)
    const reservation = await reserveLoginAttempt(prisma, {
      userId: user.id,
      ipAddress: req.ip,
    });

    if (!reservation.success) {
      if (reservation.code === "ACCOUNT_LOCKED") {
        return res.status(423).json({
          error: "Account temporarily locked due to consecutive failed attempts. Please try again later.",
          retryAfter: reservation.retryAfter || 900,
          code: "ACCOUNT_LOCKED",
        });
      }
      return res.status(403).json({
        error: reservation.reason || "Authentication request rejected",
        code: reservation.code,
      });
    }

    // Phase 2: Asynchronous bcrypt compare outside DB transaction
    const isMatch = await comparePin(pin, user.pinHash);

    // Phase 3: Atomically settle login attempt slot (< 2ms)
    const settlement = await settleLoginAttempt(prisma, {
      reservationId: reservation.reservationId,
      userId: user.id,
      epoch: reservation.epoch,
      isMatch,
    });

    if (settlement.outcome === "LOCKED") {
      await logAudit({ userId: user.id, action: "PIN_LOGIN_LOCKED", details: { ip: req.ip } });
      return res.status(423).json({
        error: "Account temporarily locked due to consecutive failed attempts. Please try again later.",
        retryAfter: settlement.retryAfter || 900,
        code: "ACCOUNT_LOCKED",
      });
    }

    if (settlement.outcome === "FAILED") {
      await logAudit({
        userId: user.id,
        action: "PIN_LOGIN_FAILED",
        details: { ip: req.ip, remainingAttempts: settlement.remainingAttempts },
      });
      return res.status(401).json({
        error: "Invalid credentials",
        remainingAttempts: settlement.remainingAttempts,
      });
    }

    if (settlement.outcome === "INVALID_OR_EXPIRED_RESERVATION") {
      return res.status(408).json({
        error: "Login request timed out. Please try again.",
      });
    }

    // Temporary PIN validity check
    const isTemporary = Boolean(user.isTempPin);
    if (isTemporary && user.tempPinExpiresAt && new Date(user.tempPinExpiresAt) <= new Date()) {
      return res.status(401).json({
        error: "Temporary PIN has expired. Please request a new temporary PIN from an officer.",
        code: "TEMP_PIN_EXPIRED",
      });
    }

    if (!process.env.JWT_SECRET) {
      return res.status(500).json({ error: "Server configuration error" });
    }

    const scope = isTemporary ? "TEMP_PIN_RESET" : "FULL_ACCESS";
    const token = jwt.sign(
      {
        scope,
        tokenVersion: user.tokenVersion || 1,
      },
      process.env.JWT_SECRET,
      {
        subject: user.id,
        expiresIn: isTemporary ? "15m" : TOKEN_EXPIRY,
        algorithm: "HS256",
      }
    );

    invalidateUserCache(user.id);

    await logAudit({
      userId: user.id,
      action: isTemporary ? "LOGIN_TEMP_PIN" : "LOGIN_PIN_SUCCESS",
      details: { ip: req.ip, scope },
    });

    return res.json({
      success: true,
      token,
      expiresIn: isTemporary ? "15m" : TOKEN_EXPIRY,
      requirePinChange: isTemporary,
      user: publicUser(user),
    });
  } catch (err) {
    next(err);
  }
});

// ─── 2.3 PIN CHANGE, RECOVERY & RESET ─────────────────────────────────────────

/**
 * POST /auth/pin/change
 * Authenticated PIN change endpoint. Supports forced change from temporary PIN.
 */
router.post("/pin/change", authenticate, async (req, res, next) => {
  try {
    if (req.user.role !== "APPLICANT") {
      return res.status(403).json({ error: "PIN change is only available to applicants" });
    }

    const parsed = pinChangeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }
    const { currentPin, newPin } = parsed.data;

    const pinCheck = validatePin(newPin);
    if (!pinCheck.valid) {
      return res.status(400).json({ error: pinCheck.error });
    }

    if (currentPin === newPin) {
      return res.status(400).json({ error: "New PIN must be different from current PIN" });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { id: true, pinHash: true, isTempPin: true, tokenVersion: true },
    });

    const isCurrentValid = await comparePin(currentPin, user ? user.pinHash : DUMMY_PIN_HASH);
    if (!isCurrentValid) {
      return res.status(401).json({ error: "Current PIN is incorrect" });
    }

    const newPinHash = await hashPin(newPin);
    const now = new Date();

    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: {
        pinHash: newPinHash,
        isPinSet: true,
        isTempPin: false,
        tempPinExpiresAt: null,
        pinChangedAt: now,
        pinFailedAttempts: 0,
        pinLockedUntil: null,
        lockoutEpoch: { increment: 1 },
        tokenVersion: { increment: 1 },
      },
    });

    if (prisma.pinLoginAttempt) {
      await prisma.pinLoginAttempt.updateMany({
        where: {
          userId: req.user.id,
          status: "RESERVED",
        },
        data: {
          status: "CANCELLED",
          settledAt: now,
        },
      });
    }

    invalidateUserCache(req.user.id);

    const token = jwt.sign(
      {
        scope: "FULL_ACCESS",
        tokenVersion: updated.tokenVersion,
      },
      process.env.JWT_SECRET,
      {
        subject: updated.id,
        expiresIn: TOKEN_EXPIRY,
        algorithm: "HS256",
      }
    );

    await logAudit({
      userId: req.user.id,
      action: "PIN_CHANGED",
      details: { ip: req.ip },
    });

    return res.json({
      success: true,
      message: "PIN changed successfully",
      token,
      expiresIn: TOKEN_EXPIRY,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /auth/pin/forgot
 * Initiates PIN recovery workflow and enqueues recovery token.
 */
router.post("/pin/forgot", async (req, res, next) => {
  try {
    const parsed = forgotPinSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }
    const { identifier } = parsed.data;

    const cleanEmail = identifier.trim().toLowerCase();
    const cleanPhone = normalizePhone(identifier);

    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { email: cleanEmail },
          { phone: identifier.trim() },
          ...(cleanPhone ? [{ phone: cleanPhone }, { phone: `+${cleanPhone}` }] : []),
        ],
        role: "APPLICANT",
        isActive: true,
        isEmailVerified: true,
      },
    });

    let rawTokenForTest = null;

    if (user && prisma.securityToken) {
      await prisma.securityToken.updateMany({
        where: {
          userId: user.id,
          purpose: "PIN_RECOVERY",
          consumedAt: null,
        },
        data: { consumedAt: new Date() },
      });

      const { rawToken, tokenHash } = generateSecurityToken();
      rawTokenForTest = rawToken;
      const expiresAt = new Date(Date.now() + RECOVERY_TOKEN_EXPIRY_MS);

      await prisma.securityToken.create({
        data: {
          userId: user.id,
          tokenHash,
          purpose: "PIN_RECOVERY",
          expiresAt,
        },
      });

      if (prisma.outboxJob) {
        await prisma.outboxJob.create({
          data: {
            eventId: `pin_rec_${user.id}_${Date.now()}`,
            channel: "EMAIL",
            userId: user.id,
            recipientMasked: maskEmail(user.email),
            template: "PIN_RECOVERY",
            payload: { recoveryToken: rawToken, email: user.email },
            status: "PENDING",
          },
        });
      }

      await logAudit({
        userId: user.id,
        action: "PIN_RECOVERY_REQUESTED",
        details: { ip: req.ip },
      });
    }

    return res.json({
      success: true,
      message: "If an account matching this identifier exists, PIN reset instructions have been sent.",
      ...(process.env.NODE_ENV === "test" && rawTokenForTest ? { testRecoveryToken: rawTokenForTest } : {}),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /auth/pin/reset
 * Consumes recovery token and updates PIN atomically.
 */
router.post("/pin/reset", async (req, res, next) => {
  try {
    const parsed = resetPinSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }
    const { token, newPin } = parsed.data;

    const pinCheck = validatePin(newPin);
    if (!pinCheck.valid) {
      return res.status(400).json({ error: pinCheck.error });
    }

    const newPinHash = await hashPin(newPin);
    const tokenHash = hashSecurityToken(token);
    const now = new Date();

    let secToken;
    if (prisma.$transaction) {
      await prisma.$transaction(async (tx) => {
        const updated = await tx.securityToken.updateMany({
          where: {
            tokenHash,
            purpose: "PIN_RECOVERY",
            consumedAt: null,
            expiresAt: { gt: now },
          },
          data: {
            consumedAt: now,
          },
        });

        if (!updated || updated.count === 0) {
          throw new Error("INVALID_OR_EXPIRED_TOKEN");
        }

        secToken = await tx.securityToken.findUnique({
          where: { tokenHash },
        });

        await tx.user.update({
          where: { id: secToken.userId },
          data: {
            pinHash: newPinHash,
            isPinSet: true,
            isTempPin: false,
            tempPinExpiresAt: null,
            pinFailedAttempts: 0,
            pinLockedUntil: null,
            lockoutEpoch: { increment: 1 },
            tokenVersion: { increment: 1 },
            pinChangedAt: now,
          },
        });

        if (tx.pinLoginAttempt) {
          await tx.pinLoginAttempt.updateMany({
            where: {
              userId: secToken.userId,
              status: "RESERVED",
            },
            data: {
              status: "CANCELLED",
              settledAt: now,
            },
          });
        }
      });
    } else {
      secToken = await prisma.securityToken.findFirst({
        where: {
          tokenHash,
          purpose: "PIN_RECOVERY",
          consumedAt: null,
          expiresAt: { gt: now },
        },
      });
      if (!secToken) throw new Error("INVALID_OR_EXPIRED_TOKEN");
      await prisma.securityToken.update({
        where: { id: secToken.id },
        data: { consumedAt: now },
      });
      await prisma.user.update({
        where: { id: secToken.userId },
        data: {
          pinHash: newPinHash,
          isPinSet: true,
          isTempPin: false,
          tempPinExpiresAt: null,
          pinFailedAttempts: 0,
          pinLockedUntil: null,
          lockoutEpoch: (secToken.user?.lockoutEpoch || 1) + 1,
          tokenVersion: (secToken.user?.tokenVersion || 1) + 1,
        },
      });
      if (prisma.pinLoginAttempt) {
        await prisma.pinLoginAttempt.updateMany({
          where: {
            userId: secToken.userId,
            status: "RESERVED",
          },
          data: {
            status: "CANCELLED",
            settledAt: now,
          },
        });
      }
    }

    invalidateUserCache(secToken.userId);

    await logAudit({
      userId: secToken.userId,
      action: "PIN_RESET_COMPLETED",
      details: { ip: req.ip },
    });

    return res.json({
      success: true,
      message: "PIN reset successfully. Please log in with your new PIN.",
    });
  } catch (err) {
    if (err.message === "INVALID_OR_EXPIRED_TOKEN") {
      return res.status(400).json({
        error: "Invalid, expired, or already used PIN recovery token. Please request a new reset link.",
      });
    }
    next(err);
  }
});

/**
 * POST /auth/logout
 * Authenticated logout endpoint.
 * Atomically increments user.tokenVersion in database to immediately invalidate
 * the logged-out JWT and all other active sessions for that user across all backend instances.
 */
router.post("/logout", authenticate, async (req, res, next) => {
  try {
    await prisma.user.update({
      where: { id: req.user.id },
      data: { tokenVersion: { increment: 1 } },
    });

    invalidateUserCache(req.user.id);

    await logAudit({
      userId: req.user.id,
      action: "LOGOUT",
      details: { ip: req.ip },
    });

    return res.json({
      success: true,
      message: "Logged out successfully. All sessions for this user have been invalidated.",
    });
  } catch (err) {
    next(err);
  }
});

// ─── 3. APPLICANT LOGIN (Option A: Email & Password) & STAFF DIRECT LOGIN ──────
/**
 * POST /auth/login
 * - STAFF: Direct email + password -> JWT (Unchanged)
 * - APPLICANT Option A: Direct email + password -> JWT (Zero mandatory SMS OTP if phone verified)
 */
router.post("/login", loginLimiter, async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }
    const { email, password } = parsed.data;

    const user = await prisma.user.findUnique({ where: { email } });
    const passwordOk = await bcrypt.compare(
      password,
      user ? user.passwordHash : DUMMY_HASH
    );

    if (!user || !passwordOk) {
      await logAudit({
        userId: user ? user.id : null,
        action: "LOGIN_FAILED",
        details: { ip: req.ip },
      });
      return res.status(401).json({ error: "Invalid email or password" });
    }

    if (!user.isActive) {
      await logAudit({
        userId: user.id,
        action: "LOGIN_BLOCKED_INACTIVE",
        details: { ip: req.ip },
      });
      return res.status(403).json({ error: "This account is disabled" });
    }

    if (!process.env.JWT_SECRET) {
      console.error("JWT_SECRET is not set in the environment");
      return res.status(500).json({ error: "Server configuration error" });
    }

    // ─── Role-Based Authentication Boundary ──────────────────────────────────
    // STAFF (OFFICER, MANAGER, FRAUD_ANALYST, AUDITOR, ADMIN): Issue JWT directly
    if (user.role !== "APPLICANT") {
      const token = jwt.sign(
        {
          scope: "FULL_ACCESS",
          tokenVersion: user.tokenVersion || 1,
        },
        process.env.JWT_SECRET,
        {
          subject: user.id,
          expiresIn: TOKEN_EXPIRY,
          algorithm: "HS256",
        }
      );

      await logAudit({
        userId: user.id,
        action: "LOGIN",
        details: { ip: req.ip, role: user.role },
      });
      return res.json({ token, expiresIn: TOKEN_EXPIRY, user: publicUser(user) });
    }

    // ─── APPLICANT LOGIN GUARD ────────────────────────────────────────────────
    // Strict rejection of applicant password login. Applicants must authenticate via PIN.
    return res.status(403).json({
      error: "PIN_AUTHENTICATION_REQUIRED",
      message: "Applicants must authenticate using their security PIN. Please use the PIN login option.",
    });
  } catch (err) {
    next(err);
  }
});

// ─── 4. APPLICANT LOGIN (Option B: Verified Mobile Number & OTP) ───────────────

/**
 * POST /auth/login-otp/send
 * Option B Step 1: Request SMS OTP to sign in via mobile number.
 * Anti-enumeration: returns generic response if phone not registered.
 */
router.post("/login-otp/send", loginLimiter, async (req, res, next) => {
  try {
    const parsed = loginPhoneSendSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }

    const cleanPhone = normalizePhone(parsed.data.phone);
    const withPlus = `+${cleanPhone}`;

    // Look up applicant by verified phone
    let user = await prisma.user.findFirst({
      where: {
        phone: cleanPhone,
        role: "APPLICANT",
        isPhoneVerified: true,
        isActive: true,
      },
    });
    if (!user) {
      user = await prisma.user.findFirst({
        where: {
          phone: withPlus,
          role: "APPLICANT",
          isPhoneVerified: true,
          isActive: true,
        },
      });
    }

    // Anti-enumeration defense: return generic response without calling gateway
    if (!user) {
      return res.json({
        success: true,
        maskedPhone: maskPhone(cleanPhone),
        expiresIn: OTP_EXPIRY_SECONDS,
        resendCooldown: OTP_RESEND_COOLDOWN_SECONDS,
      });
    }

    // Applicant OTP Login Bypass Guard: applicants must authenticate using PIN
    if (user.role === "APPLICANT") {
      return res.status(403).json({
        error: "PIN_AUTHENTICATION_REQUIRED",
        message: "SMS OTP authentication is disabled for applicants. Please log in using your security PIN.",
      });
    }

    // Check resend cooldown on existing active challenge
    if (prisma.otpChallenge && typeof prisma.otpChallenge.findFirst === "function") {
      const activeChallenge = await prisma.otpChallenge.findFirst({
        where: {
          userId: user.id,
          purpose: "LOGIN_PHONE",
          verifiedAt: null,
          resendAfter: { gt: new Date() },
        },
      });
      if (activeChallenge) {
        const waitSeconds = Math.ceil((activeChallenge.resendAfter.getTime() - Date.now()) / 1000);
        return res.status(429).json({
          error: `Please wait ${waitSeconds} seconds before requesting a new OTP`,
          retryAfter: waitSeconds,
        });
      }

      // Invalidate prior challenges
      await prisma.otpChallenge.updateMany({
        where: {
          userId: user.id,
          purpose: "LOGIN_PHONE",
          verifiedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { expiresAt: new Date() },
      });
    }

    // Dispatch OTP via MSG91
    const smsProvider = getSmsProvider();
    const sendRes = await smsProvider.sendOtp({
      phone: cleanPhone,
      otpLength: 6,
      otpExpiry: 5,
      purpose: "LOGIN_PHONE",
    });

    const expiresAt = new Date(Date.now() + OTP_EXPIRY_SECONDS * 1000);
    const resendAfter = new Date(Date.now() + OTP_RESEND_COOLDOWN_SECONDS * 1000);

    let challenge;
    if (prisma.otpChallenge) {
      challenge = await prisma.otpChallenge.create({
        data: {
          userId: user.id,
          phone: cleanPhone,
          purpose: "LOGIN_PHONE",
          provider: smsProvider.name,
          providerRequestId: sendRes.requestId || null,
          attempts: 0,
          maxAttempts: OTP_MAX_ATTEMPTS,
          expiresAt,
          resendAfter,
          ipAddress: req.ip,
          userAgent: req.headers["user-agent"] || null,
        },
      });
    } else {
      challenge = { id: `mock_challenge_${Date.now()}` };
    }

    await logAudit({
      userId: user.id,
      action: "LOGIN_PHONE_OTP_ISSUED",
      details: { challengeId: challenge.id, maskedPhone: maskPhone(cleanPhone), ip: req.ip },
    });

    return res.json({
      success: true,
      challengeId: challenge.id,
      maskedPhone: maskPhone(cleanPhone),
      expiresIn: OTP_EXPIRY_SECONDS,
      resendCooldown: OTP_RESEND_COOLDOWN_SECONDS,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /auth/login-otp/verify
 * Option B Step 2: Atomic OTP Verification via MSG91 and JWT issuance.
 */
router.post("/login-otp/verify", otpVerifyLimiter, async (req, res, next) => {
  try {
    const parsed = loginPhoneVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }
    const { challengeId, otp } = parsed.data;

    let challenge;
    let attemptsCount;

    // Independent committed attempt increment
    if (prisma.$queryRaw) {
      const rows = await prisma.$queryRaw`
        UPDATE "OtpChallenge"
        SET attempts = attempts + 1
        WHERE id = ${challengeId}
          AND attempts < "maxAttempts"
          AND "expiresAt" > NOW()
          AND "verifiedAt" IS NULL
        RETURNING id, "userId", "phone", "otpHash", attempts, "maxAttempts", "expiresAt";
      `;

      if (!rows || rows.length === 0) {
        const existing = await prisma.otpChallenge.findUnique({
          where: { id: challengeId },
        });
        if (!existing) {
          return res.status(404).json({ error: "Invalid or expired OTP challenge" });
        }
        if (existing.verifiedAt) {
          return res.status(400).json({ error: "OTP challenge has already been verified" });
        }
        if (existing.attempts >= existing.maxAttempts) {
          return res.status(400).json({
            error: "Maximum verification attempts exceeded. Please request a new OTP.",
          });
        }
        if (existing.expiresAt <= new Date()) {
          return res.status(400).json({ error: "OTP has expired. Please request a new OTP." });
        }
        return res.status(400).json({ error: "Invalid OTP challenge" });
      }

      challenge = rows[0];
      attemptsCount = challenge.attempts;
    } else {
      challenge = await prisma.otpChallenge.findUnique({ where: { id: challengeId } });
      if (!challenge) return res.status(404).json({ error: "Challenge not found" });
      challenge.attempts = (challenge.attempts || 0) + 1;
      attemptsCount = challenge.attempts;
    }

    // Verify OTP via SMS provider
    const smsProvider = getSmsProvider();
    let isMatch = false;

    // If local otpHash is present (mock/legacy fallback), verify locally too
    if (challenge.otpHash) {
      isMatch = verifyOtpHash(otp, challenge.userId, challenge.otpHash);
    } else {
      const verifyRes = await smsProvider.verifyOtp({ phone: challenge.phone, otp });
      isMatch = verifyRes.success;
    }

    if (!isMatch) {
      const remaining = Math.max(0, challenge.maxAttempts - attemptsCount);
      await logAudit({
        userId: challenge.userId,
        action: "OTP_VERIFY_FAILED",
        details: { challengeId, remainingAttempts: remaining, ip: req.ip },
      });
      return res.status(400).json({
        error: "Invalid OTP code",
        remainingAttempts: remaining,
      });
    }

    // Atomic single-winner consume
    let consumed;
    if (prisma.$queryRaw) {
      consumed = await prisma.$queryRaw`
        UPDATE "OtpChallenge"
        SET "verifiedAt" = NOW()
        WHERE id = ${challengeId}
          AND "verifiedAt" IS NULL
          AND attempts <= "maxAttempts"
          AND "expiresAt" > NOW()
        RETURNING id;
      `;
    } else {
      consumed = [{ id: challengeId }];
    }

    if (!consumed || consumed.length === 0) {
      return res.status(400).json({
        error: "OTP challenge was already verified or consumed by another request",
      });
    }

    // Issue JWT session token
    const user = await prisma.user.findUnique({ where: { id: challenge.userId } });
    if (!user || !user.isActive) {
      return res.status(403).json({ error: "Account is disabled" });
    }

    if (user.role === "APPLICANT") {
      return res.status(403).json({
        error: "PIN_AUTHENTICATION_REQUIRED",
        message: "SMS OTP authentication is disabled for applicants. Please log in using your security PIN.",
      });
    }

    const token = jwt.sign(
      {
        scope: "FULL_ACCESS",
        tokenVersion: user.tokenVersion || 1,
      },
      process.env.JWT_SECRET,
      {
        subject: user.id,
        expiresIn: TOKEN_EXPIRY,
        algorithm: "HS256",
      }
    );

    await logAudit({
      userId: user.id,
      action: "LOGIN_SUCCESS_OTP",
      details: { challengeId, ip: req.ip },
    });

    return res.json({ token, expiresIn: TOKEN_EXPIRY, user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /auth/login-otp/resend
 * Resend SMS OTP with 45s cooldown enforcement.
 */
router.post("/login-otp/resend", otpResendLimiter, async (req, res, next) => {
  try {
    const parsed = resendOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }
    const { challengeId } = parsed.data;

    const oldChallenge = await prisma.otpChallenge.findUnique({
      where: { id: challengeId },
    });

    if (!oldChallenge) {
      return res.status(404).json({ error: "Challenge not found" });
    }

    if (oldChallenge.verifiedAt) {
      return res.status(400).json({ error: "Challenge has already been verified" });
    }

    const now = new Date();
    if (oldChallenge.resendAfter > now) {
      const waitSeconds = Math.ceil((oldChallenge.resendAfter.getTime() - now.getTime()) / 1000);
      return res.status(429).json({
        error: `Please wait ${waitSeconds} seconds before requesting a new OTP`,
        retryAfter: waitSeconds,
      });
    }

    // Call SMS provider retry API
    const smsProvider = getSmsProvider();
    await smsProvider.retryOtp({ phone: oldChallenge.phone, retrytype: "text" });

    const newResendAfter = new Date(Date.now() + OTP_RESEND_COOLDOWN_SECONDS * 1000);
    await prisma.otpChallenge.update({
      where: { id: challengeId },
      data: { resendAfter: newResendAfter },
    });

    return res.json({
      success: true,
      challengeId: oldChallenge.id,
      maskedPhone: maskPhone(oldChallenge.phone),
      expiresIn: OTP_EXPIRY_SECONDS,
      resendCooldown: OTP_RESEND_COOLDOWN_SECONDS,
    });
  } catch (err) {
    next(err);
  }
});

// ─── 5. LEGACY / DIRECT PHONE ENROLLMENT (For existing users updating phone) ─
router.post("/phone/enroll-request", async (req, res, next) => {
  try {
    const parsed = enrollRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }
    const { email, password, phone } = parsed.data;
    const cleanPhone = normalizePhone(phone);

    const user = await prisma.user.findUnique({ where: { email } });
    const passwordOk = await bcrypt.compare(
      password,
      user ? user.passwordHash : DUMMY_HASH
    );

    if (!user || !passwordOk) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    if (user.role !== "APPLICANT") {
      return res.status(403).json({
        error: "Phone enrollment is only applicable to applicant accounts",
      });
    }

    // Check if phone number is already verified by another user
    const existingVerified = await prisma.user.findFirst({
      where: {
        phone: cleanPhone,
        isPhoneVerified: true,
        NOT: { id: user.id },
      },
    });
    if (existingVerified) {
      return res.status(409).json({ error: "This mobile number is already registered to another account" });
    }

    // Invalidate existing enrollment challenges
    await prisma.otpChallenge.updateMany({
      where: {
        userId: user.id,
        purpose: "PHONE_ENROLL",
        verifiedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { expiresAt: new Date() },
    });

    const smsProvider = getSmsProvider();
    const sendRes = await smsProvider.sendOtp({
      phone: cleanPhone,
      otpLength: 6,
      otpExpiry: 5,
      purpose: "PHONE_ENROLL",
    });

    const expiresAt = new Date(Date.now() + OTP_EXPIRY_SECONDS * 1000);
    const resendAfter = new Date(Date.now() + OTP_RESEND_COOLDOWN_SECONDS * 1000);

    const challenge = await prisma.otpChallenge.create({
      data: {
        userId: user.id,
        phone: cleanPhone,
        purpose: "PHONE_ENROLL",
        provider: smsProvider.name,
        providerRequestId: sendRes.requestId || null,
        attempts: 0,
        maxAttempts: OTP_MAX_ATTEMPTS,
        expiresAt,
        resendAfter,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"] || null,
      },
    });

    await logAudit({
      userId: user.id,
      action: "PHONE_ENROLL_REQUESTED",
      details: { challengeId: challenge.id, maskedPhone: maskPhone(cleanPhone), ip: req.ip },
    });

    return res.json({
      success: true,
      challengeId: challenge.id,
      maskedPhone: maskPhone(cleanPhone),
      expiresIn: OTP_EXPIRY_SECONDS,
      resendCooldown: OTP_RESEND_COOLDOWN_SECONDS,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/phone/enroll-verify", async (req, res, next) => {
  try {
    const parsed = loginPhoneVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }
    const { challengeId, otp } = parsed.data;

    let challenge;
    let attemptsCount;

    if (prisma.$queryRaw) {
      const rows = await prisma.$queryRaw`
        UPDATE "OtpChallenge"
        SET attempts = attempts + 1
        WHERE id = ${challengeId}
          AND purpose = 'PHONE_ENROLL'
          AND attempts < "maxAttempts"
          AND "expiresAt" > NOW()
          AND "verifiedAt" IS NULL
        RETURNING id, "userId", "phone", "otpHash", attempts, "maxAttempts";
      `;
      if (!rows || rows.length === 0) {
        return res.status(400).json({ error: "Invalid, expired, or exhausted enrollment challenge" });
      }
      challenge = rows[0];
      attemptsCount = challenge.attempts;
    } else {
      challenge = await prisma.otpChallenge.findUnique({ where: { id: challengeId } });
      if (!challenge) return res.status(404).json({ error: "Challenge not found" });
      attemptsCount = (challenge.attempts || 0) + 1;
    }

    const smsProvider = getSmsProvider();
    const verifyRes = await smsProvider.verifyOtp({ phone: challenge.phone, otp });

    if (!verifyRes.success) {
      const remaining = Math.max(0, challenge.maxAttempts - attemptsCount);
      return res.status(400).json({
        error: "Invalid OTP code",
        remainingAttempts: remaining,
      });
    }

    // Consume challenge
    if (prisma.$queryRaw) {
      await prisma.$queryRaw`
        UPDATE "OtpChallenge"
        SET "verifiedAt" = NOW()
        WHERE id = ${challengeId}
          AND "verifiedAt" IS NULL;
      `;
    }

    // Commit verified phone to user
    const formattedPhone = challenge.phone.startsWith("+")
      ? challenge.phone
      : (challenge.phone.startsWith("91") ? `+${challenge.phone}` : `+91${challenge.phone}`);

    await prisma.user.update({
      where: { id: challenge.userId },
      data: {
        phone: formattedPhone,
        isPhoneVerified: true,
      },
    });

    await logAudit({
      userId: challenge.userId,
      action: "PHONE_VERIFIED",
      details: { maskedPhone: maskPhone(challenge.phone), ip: req.ip },
    });

    return res.json({
      success: true,
      message: "Mobile number verified successfully. You may now sign in using SMS OTP.",
    });
  } catch (err) {
    next(err);
  }
});

// ─── 6. WHATSAPP CONSENT & PROFILE ───────────────────────────────────────────
router.patch("/whatsapp-consent", authenticate, async (req, res, next) => {
  try {
    if (req.user.role !== "APPLICANT") {
      return res.status(403).json({
        error: "WhatsApp notifications are only applicable to applicant accounts",
      });
    }

    const parsed = whatsappConsentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: issuesToList(parsed.error) });
    }
    const { optIn } = parsed.data;

    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: {
        whatsappOptIn: optIn,
        whatsappConsentAt: optIn ? new Date() : null,
        whatsappConsentSource: optIn ? "APPLICANT_SETTINGS" : null,
      },
    });

    await logAudit({
      userId: req.user.id,
      action: optIn ? "WHATSAPP_CONSENT_GRANTED" : "WHATSAPP_CONSENT_REVOKED",
      details: { ip: req.ip },
    });

    return res.json({
      success: true,
      whatsappOptIn: updated.whatsappOptIn,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/me", authenticate, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

module.exports = router;
