// backend/routes/admin.js
/**
 * Admin & Audit Endpoints.
 * Strictly enforces ADMIN and AUDITOR roles per Section 4 Permission Matrix.
 */

const express = require("express");
const bcrypt = require("bcryptjs");
const { z } = require("zod");
const prisma = require("../lib/prisma");
const { logAudit } = require("../lib/audit");
const { authenticate, invalidateUserCache } = require("../middleware/auth");
const { requireRole } = require("../middleware/ownership");
const { generateCryptoPin, hashPin, TEMP_PIN_EXPIRY_MS } = require("../lib/pin");

const router = express.Router();

const roleSchema = z.object({
  role: z.enum(["APPLICANT", "OFFICER", "AUDITOR", "ADMIN"]),
});

const statusSchema = z.object({
  isActive: z.boolean(),
});

const provisionUserSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().max(100).optional(),
  password: z.string().min(10, "Password must be at least 10 characters"),
  role: z.enum(["OFFICER", "AUDITOR", "ADMIN", "APPLICANT"]),
});

// ─── GET /admin/users — List all registered users (ADMIN only) ───────────────
router.get("/users", authenticate, requireRole("ADMIN"), async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 20));
    const skip = (page - 1) * limit;

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          isActive: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.user.count(),
    ]);

    res.json({
      users,
      pagination: { total, page, limit, pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    next(err);
  }
});

// ─── POST /admin/users — Provision a new staff user (ADMIN only) ─────────────
router.post("/users", authenticate, requireRole("ADMIN"), async (req, res, next) => {
  try {
    const parsed = provisionUserSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid user data", details: parsed.error.issues });
    }
    const { email, name, password, role } = parsed.data;
    const passwordHash = await bcrypt.hash(password, 12);

    const user = await prisma.user.create({
      data: {
        email,
        name: name || null,
        passwordHash,
        role,
      },
      select: { id: true, email: true, name: true, role: true, isActive: true, createdAt: true },
    });

    await logAudit({
      userId: req.user.id,
      action: "STAFF_PROVISION",
      details: { targetUserId: user.id, email: user.email, role: user.role },
    });

    res.status(201).json({ user });
  } catch (err) {
    if (err.code === "P2002") {
      return res.status(409).json({ error: "An account with this email already exists" });
    }
    next(err);
  }
});

// ─── PATCH /admin/users/:id/role — Update role (ADMIN only) ──────────────────
router.patch("/users/:id/role", authenticate, requireRole("ADMIN"), async (req, res, next) => {
  try {
    const targetUserId = req.params.id;
    const parsed = roleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid role value", details: parsed.error.issues });
    }

    const { role } = parsed.data;

    const targetUser = await prisma.user.findUnique({ where: { id: targetUserId } });
    if (!targetUser) return res.status(404).json({ error: "User not found" });

    const previousRole = targetUser.role;

    // F3: Block demoting the last active ADMIN with an audit entry
    if (role !== "ADMIN" && targetUser.role === "ADMIN" && targetUser.isActive) {
      const activeAdminCount = await prisma.user.count({
        where: { role: "ADMIN", isActive: true },
      });
      if (activeAdminCount <= 1) {
        await logAudit({
          userId: req.user.id,
          action: "LAST_ADMIN_PROTECTION_BLOCKED",
          details: { targetUserId, attemptedAction: "DEMOTE", currentRole: targetUser.role, targetRole: role },
        });
        return res.status(400).json({
          error: "Cannot demote the last active ADMIN. At least one active administrator must remain.",
        });
      }
    }

    const updatedUser = await prisma.user.update({
      where: { id: targetUserId },
      data: { role },
      select: { id: true, email: true, name: true, role: true, isActive: true },
    });

    invalidateUserCache(targetUserId);

    await logAudit({
      userId: req.user.id,
      action: "ROLE_CHANGE",
      details: { targetUserId, previousRole, newRole: role },
    });

    res.json({ user: updatedUser });
  } catch (err) {
    next(err);
  }
});

// ─── PATCH /admin/users/:id/status — Deactivate / Reactivate user (ADMIN only) ──
router.patch("/users/:id/status", authenticate, requireRole("ADMIN"), async (req, res, next) => {
  try {
    const targetUserId = req.params.id;
    const parsed = statusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid status value", details: parsed.error.issues });
    }

    const { isActive } = parsed.data;
    const targetUser = await prisma.user.findUnique({ where: { id: targetUserId } });
    if (!targetUser) return res.status(404).json({ error: "User not found" });

    // F3: Block deactivating the last active ADMIN with an audit entry
    if (!isActive && targetUser.role === "ADMIN" && targetUser.isActive) {
      const activeAdminCount = await prisma.user.count({
        where: { role: "ADMIN", isActive: true },
      });
      if (activeAdminCount <= 1) {
        await logAudit({
          userId: req.user.id,
          action: "LAST_ADMIN_PROTECTION_BLOCKED",
          details: { targetUserId, attemptedAction: "DEACTIVATE", role: targetUser.role },
        });
        return res.status(400).json({
          error: "Cannot deactivate the last active ADMIN. At least one active administrator must remain.",
        });
      }
    }

    const updatedUser = await prisma.user.update({
      where: { id: targetUserId },
      data: { isActive },
      select: { id: true, email: true, name: true, role: true, isActive: true },
    });

    invalidateUserCache(targetUserId);

    await logAudit({
      userId: req.user.id,
      action: isActive ? "USER_REACTIVATE" : "USER_DEACTIVATE",
      details: { targetUserId, email: targetUser.email, role: targetUser.role, isActive },
    });

    res.json({ user: updatedUser });
  } catch (err) {
    next(err);
  }
});

// Canonical mapping for audit log filter categories to actual database actions
const AUDIT_ACTION_MAP = {
  LOGIN: ["LOGIN", "LOGIN_PIN_SUCCESS", "LOGIN_FAILED", "PIN_LOGIN_FAILED", "PIN_LOGIN_LOCKED", "LOGIN_TEMP_PIN"],
  REGISTER: ["REGISTER", "REGISTER_WITH_PIN", "REGISTER_PHONE_VERIFIED", "ACCOUNT_ACTIVATED"],
  APP_CREATE: ["APPLICATION_CREATE", "APP_CREATE"],
  DOC_UPLOAD: ["DOCUMENT_UPLOAD", "DOC_UPLOAD"],
  DOC_DELETE: ["DOCUMENT_DELETE", "DOC_DELETE"],
  DOC_DOWNLOAD: ["FILE_DOWNLOAD", "DOCUMENT_DOWNLOAD", "DOC_DOWNLOAD"],
  APP_SUBMIT: ["APPLICATION_SUBMIT", "APP_SUBMIT"],
  APP_REVIEW: ["REVIEW_RECOMMEND", "APP_REVIEW", "APPLICATION_STATUS_UPDATE"],
  ROLE_CHANGE: ["ROLE_CHANGE", "STAFF_PROVISION", "USER_REACTIVATE", "USER_DEACTIVATE", "LAST_ADMIN_PROTECTION_BLOCKED"],
};

// ─── GET /admin/audit — View audit trail (AUDITOR, ADMIN) ────────────────────
router.get("/audit", authenticate, requireRole("AUDITOR", "ADMIN"), async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 25));
    const skip = (page - 1) * limit;

    const actionFilter = req.query.action ? req.query.action.trim() : undefined;

    const where = {};
    if (actionFilter && actionFilter !== "ALL") {
      if (AUDIT_ACTION_MAP[actionFilter]) {
        where.action = { in: AUDIT_ACTION_MAP[actionFilter] };
      } else {
        where.action = actionFilter;
      }
    }

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        include: {
          user: { select: { id: true, email: true, name: true, role: true } },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.auditLog.count({ where }),
    ]);

    res.json({
      logs,
      pagination: { total, page, limit, pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    next(err);
  }
});

// ─── POST /admin/applicants/:id/temp-pin — Officer-assisted temporary PIN issuance ──
router.post(
  "/applicants/:id/temp-pin",
  authenticate,
  requireRole("ADMIN", "OFFICER"),
  async (req, res, next) => {
    try {
      const applicantId = req.params.id;
      const reason = req.body.reason?.trim();

      if (!reason) {
        return res.status(400).json({ error: "Verification reason is required to issue a temporary PIN" });
      }

      const applicant = await prisma.user.findUnique({
        where: { id: applicantId },
      });

      if (!applicant) {
        return res.status(404).json({ error: "Applicant not found" });
      }

      if (applicant.role !== "APPLICANT") {
        return res.status(400).json({ error: "Temporary PINs can only be issued to applicant accounts" });
      }

      // Temporary PIN issuance must NEVER activate a pending unverified account
      if (!applicant.isActive || !applicant.isEmailVerified) {
        return res.status(400).json({
          error: "Cannot issue temporary PIN to an unactivated account. Applicant must verify their email address first.",
        });
      }

      // Generate cryptographically random 8-digit temporary PIN
      const tempPin = generateCryptoPin(8);
      const tempPinHash = await hashPin(tempPin);
      const expiresAt = new Date(Date.now() + TEMP_PIN_EXPIRY_MS);
      const nextTokenVersion = (applicant.tokenVersion || 1) + 1;

      // Update applicant credentials and invalidate prior sessions
      await prisma.user.update({
        where: { id: applicant.id },
        data: {
          pinHash: tempPinHash,
          isPinSet: true,
          isTempPin: true,
          tempPinExpiresAt: expiresAt,
          pinFailedAttempts: 0,
          pinLockedUntil: null,
          lockoutEpoch: (applicant.lockoutEpoch || 1) + 1,
          tokenVersion: nextTokenVersion,
        },
      });

      // Invalidate outstanding reservations
      if (prisma.pinLoginAttempt) {
        await prisma.pinLoginAttempt.updateMany({
          where: {
            userId: applicant.id,
            status: "RESERVED",
          },
          data: {
            status: "CANCELLED",
            settledAt: new Date(),
          },
        });
      }

      invalidateUserCache(applicant.id);

      // Audit log: Plaintext PIN is NEVER included in audit details
      await logAudit({
        userId: req.user.id,
        action: "OFFICER_ISSUED_TEMP_PIN",
        details: {
          officerId: req.user.id,
          applicantId: applicant.id,
          reason,
          ip: req.ip,
        },
      });

      // Plaintext PIN returned ONCE to the authorized officer
      return res.json({
        success: true,
        temporaryPin: tempPin,
        expiresInMinutes: 15,
        applicantEmail: applicant.email,
      });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
