// backend/lib/pinAttempt.js
/**
 * PostgreSQL-Backed PIN Login Reservation and Settlement Engine.
 * 
 * Implements Phase 1 Concurrency Architecture:
 * - Two-phase decoupled transaction protocol
 * - Phase 1: Short reservation transaction (< 2ms) with row locking on User
 * - Asynchronous bcrypt execution outside DB locks
 * - Phase 2: Short settlement transaction (< 2ms) with epoch validation and lockout enforcement
 * - Individual 10-second reservation lease tracking
 * - Strict separation of in-flight reservations vs confirmed failures
 */

const {
  PIN_LOCKOUT_MAX_ATTEMPTS,
  PIN_LOCKOUT_DURATION_MS,
  PIN_RESERVATION_LEASE_MS,
} = require("./pin");

/**
 * Phase 1: Atomically reserve an in-flight authentication attempt slot.
 * Runs in a short ACID transaction (< 2ms) using row-level locking.
 * 
 * @param {object} prisma - Prisma Client instance
 * @param {{ userId: string, ipAddress?: string }} params
 * @returns {Promise<{ success: boolean, reservationId?: string, epoch?: number, user?: object, reason?: string, retryAfter?: number, code?: string }>}
 */
async function reserveLoginAttempt(prisma, { userId, ipAddress = null }) {
  const now = new Date();

  // If prisma.$transaction is available (real DB or integration mock)
  const txRunner = prisma.$transaction ? (fn) => prisma.$transaction(fn) : async (fn) => fn(prisma);

  return txRunner(async (tx) => {
    // 1. Fetch and lock user row to serialize concurrent reservations for this user
    let user;
    if (tx.$queryRaw) {
      const rows = await tx.$queryRaw`
        SELECT id, email, name, role, "isActive", "isEmailVerified", "pinHash", "isPinSet", "isTempPin", "tempPinExpiresAt", "pinFailedAttempts", "lockoutEpoch", "pinLockedUntil", "tokenVersion"
        FROM "User"
        WHERE id = ${userId}
        FOR UPDATE;
      `;
      user = rows && rows.length > 0 ? rows[0] : null;
    } else {
      user = await tx.user.findUnique({ where: { id: userId } });
    }

    if (!user) {
      return { success: false, reason: "NOT_FOUND", code: "USER_NOT_FOUND" };
    }

    // 2. Check applicant eligibility
    if (user.role !== "APPLICANT") {
      return { success: false, reason: "FORBIDDEN_ROLE", code: "APPLICANT_ONLY" };
    }

    if (!user.isPinSet || !user.pinHash) {
      return { success: false, reason: "PIN_NOT_SET", code: "PIN_SETUP_REQUIRED" };
    }

    if (!user.isEmailVerified || !user.isActive) {
      return { success: false, reason: "UNACTIVATED", code: "ACCOUNT_PENDING_ACTIVATION" };
    }

    // 3. Check active lockout
    if (user.pinLockedUntil && new Date(user.pinLockedUntil) > now) {
      const retryAfter = Math.ceil((new Date(user.pinLockedUntil).getTime() - now.getTime()) / 1000);
      return {
        success: false,
        reason: "ACCOUNT_LOCKED",
        code: "ACCOUNT_LOCKED",
        retryAfter,
      };
    }

    // 4. If an existing lockout has expired, start a new authentication epoch & reset counters
    let currentEpoch = user.lockoutEpoch || 1;
    let failedAttempts = user.pinFailedAttempts || 0;

    if (user.pinLockedUntil && new Date(user.pinLockedUntil) <= now) {
      currentEpoch += 1;
      failedAttempts = 0;
      await tx.user.update({
        where: { id: user.id },
        data: {
          pinFailedAttempts: 0,
          pinLockedUntil: null,
          lockoutEpoch: currentEpoch,
        },
      });
      user.pinFailedAttempts = 0;
      user.pinLockedUntil = null;
      user.lockoutEpoch = currentEpoch;
    }

    // 5. Expire genuinely abandoned reservations individually
    if (tx.pinLoginAttempt) {
      await tx.pinLoginAttempt.updateMany({
        where: {
          userId: user.id,
          status: "RESERVED",
          leaseExpiresAt: { lte: now },
        },
        data: {
          status: "EXPIRED",
          settledAt: now,
        },
      });
    }

    // 6. Count active unexpired reservations for the current epoch
    let activeReservations = 0;
    if (tx.pinLoginAttempt) {
      activeReservations = await tx.pinLoginAttempt.count({
        where: {
          userId: user.id,
          epoch: currentEpoch,
          status: "RESERVED",
          leaseExpiresAt: { gt: now },
        },
      });
    }

    // 7. Enforce configured attempt threshold
    if (failedAttempts + activeReservations >= PIN_LOCKOUT_MAX_ATTEMPTS) {
      const retryAfter = user.pinLockedUntil
        ? Math.ceil((new Date(user.pinLockedUntil).getTime() - now.getTime()) / 1000)
        : 900;
      return {
        success: false,
        reason: "CAPACITY_FULL",
        code: "ACCOUNT_LOCKED",
        retryAfter,
      };
    }

    // 8. Create a unique reservation record with individual 10-second lease
    const leaseExpiresAt = new Date(now.getTime() + PIN_RESERVATION_LEASE_MS);
    let attemptRecord;

    if (tx.pinLoginAttempt) {
      attemptRecord = await tx.pinLoginAttempt.create({
        data: {
          userId: user.id,
          epoch: currentEpoch,
          status: "RESERVED",
          leaseExpiresAt,
          ipAddress,
        },
      });
    } else {
      attemptRecord = { id: `res_${Date.now()}_${Math.random().toString(36).substring(2, 7)}` };
    }

    return {
      success: true,
      reservationId: attemptRecord.id,
      epoch: currentEpoch,
      user,
    };
  });
}

/**
 * Phase 2: Settle an attempt reservation atomically in PostgreSQL.
 * Evaluated after bcrypt.compare completes outside the database.
 * 
 * @param {object} prisma - Prisma Client instance
 * @param {{ reservationId: string, userId: string, epoch: number, isMatch: boolean }} params
 * @returns {Promise<{ outcome: "SUCCEEDED" | "FAILED" | "LOCKED" | "INVALID_OR_EXPIRED_RESERVATION", remainingAttempts?: number, retryAfter?: number, message?: string }>}
 */
async function settleLoginAttempt(prisma, { reservationId, userId, epoch, isMatch }) {
  const now = new Date();
  const txRunner = prisma.$transaction ? (fn) => prisma.$transaction(fn) : async (fn) => fn(prisma);

  return txRunner(async (tx) => {
    // 1. Lock user row to serialize settlement
    let user;
    if (tx.$queryRaw) {
      const rows = await tx.$queryRaw`
        SELECT id, "pinFailedAttempts", "lockoutEpoch", "pinLockedUntil", "tokenVersion"
        FROM "User"
        WHERE id = ${userId}
        FOR UPDATE;
      `;
      user = rows && rows.length > 0 ? rows[0] : null;
    } else {
      user = await tx.user.findUnique({ where: { id: userId } });
    }

    if (!user) {
      return { outcome: "INVALID_OR_EXPIRED_RESERVATION" };
    }

    // 2. Fetch reservation record
    let reservation = null;
    if (tx.pinLoginAttempt) {
      reservation = await tx.pinLoginAttempt.findUnique({
        where: { id: reservationId },
      });
    } else {
      reservation = { id: reservationId, status: "RESERVED", epoch, userId, leaseExpiresAt: new Date(now.getTime() + 10000) };
    }

    // 3. Verify reservation validity: must be RESERVED, same epoch, not expired, same user
    if (
      !reservation ||
      reservation.status !== "RESERVED" ||
      reservation.userId !== userId ||
      reservation.epoch !== user.lockoutEpoch ||
      new Date(reservation.leaseExpiresAt) <= now
    ) {
      return { outcome: "INVALID_OR_EXPIRED_RESERVATION" };
    }

    // 4. Settlement based on PIN comparison result
    if (!isMatch) {
      // ─── Case A: Incorrect PIN ─────────────────────────────────────────────
      // Settle reservation as FAILED
      if (tx.pinLoginAttempt) {
        await tx.pinLoginAttempt.update({
          where: { id: reservationId },
          data: { status: "FAILED", settledAt: now },
        });
      }

      // Increment confirmed failed attempts
      const newFailed = (user.pinFailedAttempts || 0) + 1;

      if (newFailed >= PIN_LOCKOUT_MAX_ATTEMPTS) {
        // Threshold reached -> Lock account for 15 minutes, advance epoch, cancel outstanding reservations
        const lockedUntil = new Date(now.getTime() + PIN_LOCKOUT_DURATION_MS);
        const nextEpoch = (user.lockoutEpoch || 1) + 1;

        await tx.user.update({
          where: { id: user.id },
          data: {
            pinFailedAttempts: newFailed,
            pinLockedUntil: lockedUntil,
            lockoutEpoch: nextEpoch,
          },
        });

        // Invalidate any other outstanding reservations for this now-locked epoch
        if (tx.pinLoginAttempt) {
          await tx.pinLoginAttempt.updateMany({
            where: {
              userId: user.id,
              epoch,
              status: "RESERVED",
            },
            data: {
              status: "CANCELLED",
              settledAt: now,
            },
          });
        }

        return {
          outcome: "LOCKED",
          remainingAttempts: 0,
          retryAfter: 900,
          message: "Account locked due to consecutive failed attempts.",
        };
      }

      // If under threshold: update failure count
      await tx.user.update({
        where: { id: user.id },
        data: { pinFailedAttempts: newFailed },
      });

      return {
        outcome: "FAILED",
        remainingAttempts: Math.max(0, PIN_LOCKOUT_MAX_ATTEMPTS - newFailed),
      };
    }

    // ─── Case B: Correct PIN ─────────────────────────────────────────────────
    // Check if concurrent requests from this epoch triggered an active lockout in the interim
    if (user.pinLockedUntil && new Date(user.pinLockedUntil) > now) {
      if (tx.pinLoginAttempt) {
        await tx.pinLoginAttempt.update({
          where: { id: reservationId },
          data: { status: "FAILED", settledAt: now },
        });
      }
      return {
        outcome: "LOCKED",
        remainingAttempts: 0,
        retryAfter: Math.ceil((new Date(user.pinLockedUntil).getTime() - now.getTime()) / 1000),
        message: "Account was locked due to concurrent failed attempts.",
      };
    }

    // Settle reservation as SUCCEEDED
    if (tx.pinLoginAttempt) {
      await tx.pinLoginAttempt.update({
        where: { id: reservationId },
        data: { status: "SUCCEEDED", settledAt: now },
      });

      // Invalidate any other competing reservations from this epoch
      await tx.pinLoginAttempt.updateMany({
        where: {
          userId: user.id,
          epoch,
          status: "RESERVED",
          id: { not: reservationId },
        },
        data: {
          status: "CANCELLED",
          settledAt: now,
        },
      });
    }

    // Reset failure counter and clear any residual lockout state
    await tx.user.update({
      where: { id: user.id },
      data: {
        pinFailedAttempts: 0,
        pinLockedUntil: null,
      },
    });

    return { outcome: "SUCCEEDED" };
  });
}

module.exports = {
  reserveLoginAttempt,
  settleLoginAttempt,
};
