// STATUS: NOT RUN - Local PostgreSQL daemon unavailable and Neon connection prohibited
/**
 * Real PostgreSQL Concurrency Integration Test Suite
 * 
 * Environment Requirements:
 * - Dedicated isolated local PostgreSQL container/daemon (NOT RUN against shared/Neon database)
 * - Environment variable TEST_DATABASE_URL must be explicitly configured
 * - Database must have migrations applied: npx prisma migrate deploy
 * 
 * Test Scenarios:
 * 1. 5+ concurrent workers attempting simultaneous PIN reservations on the same user account
 * 2. Real row-level locking (SELECT ... FOR UPDATE) and lockout threshold serialization
 * 3. Atomic transition from RESERVED to SETTLED with strict single-winner resolution
 * 4. Concurrent lockout epoch advancement invalidating in-flight reservations
 * 
 * Execution Guard:
 * When RUN_LIVE_POSTGRES_TESTS is not "true" or TEST_DATABASE_URL is absent,
 * the entire suite is safely skipped.
 */

const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcryptjs");
const { validatePin, hashPin } = require("../lib/pin");

const shouldRunLive =
  process.env.RUN_LIVE_POSTGRES_TESTS === "true" &&
  Boolean(process.env.TEST_DATABASE_URL) &&
  !process.env.TEST_DATABASE_URL.includes("neon.tech");

const describeOrSkip = shouldRunLive ? describe : describe.skip;

describeOrSkip("Real PostgreSQL PIN Concurrency Integration Suite [LOCAL DB ONLY]", () => {
  let prisma;
  let testUserId;
  const TEST_PIN = "84920173";
  const INCORRECT_PIN = "19283746";

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: {
        db: { url: process.env.TEST_DATABASE_URL },
      },
    });

    // Verify connection to local test DB
    await prisma.$queryRaw`SELECT 1 as connected`;

    // Seed dedicated test user in local test DB
    const pinHash = await hashPin(TEST_PIN);
    const user = await prisma.user.create({
      data: {
        email: `concurrency_test_${Date.now()}@test.local`,
        passwordHash: "dummy-local-password-hash",
        pinHash,
        isPinSet: true,
        isEmailVerified: true,
        isPhoneVerified: true,
        isActive: true,
        role: "APPLICANT",
        tokenVersion: 1,
        lockoutEpoch: 1,
        pinFailedAttempts: 0,
      },
    });
    testUserId = user.id;
  });

  afterAll(async () => {
    if (prisma) {
      if (testUserId) {
        // Clean up test data
        await prisma.pinLoginAttempt.deleteMany({ where: { userId: testUserId } }).catch(() => {});
        await prisma.securityToken.deleteMany({ where: { userId: testUserId } }).catch(() => {});
        await prisma.user.delete({ where: { id: testUserId } }).catch(() => {});
      }
      await prisma.$disconnect();
    }
  });

  test("5 concurrent incorrect PIN attempts atomically increment failed count and trigger lockout", async () => {
    const WORKER_COUNT = 5;

    // Simulate 5 simultaneous worker clients reserving and failing attempts
    const workerPromises = Array.from({ length: WORKER_COUNT }).map(async (_, idx) => {
      // Step 1: Atomic Reservation via single-row transaction with SELECT ... FOR UPDATE
      return await prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw`
            SELECT id, "pinFailedAttempts", "lockoutEpoch", "pinLockedUntil"
            FROM "User"
            WHERE id = ${testUserId}
            FOR UPDATE;
          `;
          const user = rows[0];
          if (!user) throw new Error("User not found");

          const now = new Date();
          if (user.pinLockedUntil && new Date(user.pinLockedUntil) > now) {
            return { workerId: idx, status: "LOCKED_OUT", attemptId: null };
          }

          const leaseExpiry = new Date(Date.now() + 10000); // 10s individual lease
          const attemptRows = await tx.$queryRaw`
            INSERT INTO "PinLoginAttempt" ("id", "userId", "epoch", "status", "leaseExpiresAt", "ipAddress", "createdAt")
            VALUES (gen_random_uuid()::text, ${testUserId}, ${user.lockoutEpoch}, 'RESERVED', ${leaseExpiry}, '127.0.0.1', NOW())
            RETURNING id, epoch;
          `;

          return { workerId: idx, status: "RESERVED", attempt: attemptRows[0] };
        },
        { timeout: 10000 }
      );
    });

    const reservations = await Promise.all(workerPromises);
    const reservedAttempts = reservations.filter((r) => r.status === "RESERVED");

    expect(reservedAttempts.length).toBeGreaterThanOrEqual(1);

    // Step 2: Concurrently settle all reserved attempts as FAILED
    const settlementPromises = reservedAttempts.map(async ({ attempt }) => {
      return await prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw`
            SELECT id, "pinFailedAttempts", "lockoutEpoch"
            FROM "User"
            WHERE id = ${testUserId}
            FOR UPDATE;
          `;
          const user = rows[0];

          // Check if reservation is still valid for this epoch
          if (attempt.epoch !== user.lockoutEpoch) {
            return { outcome: "EPOCH_MISMATCH" };
          }

          // Consume reservation atomically
          const consumed = await tx.$queryRaw`
            UPDATE "PinLoginAttempt"
            SET status = 'FAILED'
            WHERE id = ${attempt.id}
              AND status = 'RESERVED'
              AND "leaseExpiresAt" > NOW()
            RETURNING id;
          `;

          if (!consumed || consumed.length === 0) {
            return { outcome: "ALREADY_SETTLED_OR_EXPIRED" };
          }

          const newFailed = user.pinFailedAttempts + 1;
          const isLockout = newFailed >= 5;
          const lockedUntil = isLockout ? new Date(Date.now() + 15 * 60 * 1000) : null;

          await tx.$queryRaw`
            UPDATE "User"
            SET "pinFailedAttempts" = ${newFailed},
                "pinLockedUntil" = ${lockedUntil},
                "updatedAt" = NOW()
            WHERE id = ${testUserId};
          `;

          return { outcome: "SETTLED_FAILED", newFailed, isLockout };
        },
        { timeout: 10000 }
      );
    });

    const settlementResults = await Promise.all(settlementPromises);
    const settledCount = settlementResults.filter((s) => s.outcome === "SETTLED_FAILED").length;
    expect(settledCount).toBe(reservedAttempts.length);

    // Verify final database state
    const finalUser = await prisma.user.findUnique({ where: { id: testUserId } });
    expect(finalUser.pinFailedAttempts).toBe(settledCount);
    if (settledCount >= 5) {
      expect(finalUser.pinLockedUntil).toBeTruthy();
      expect(new Date(finalUser.pinLockedUntil).getTime()).toBeGreaterThan(Date.now());
    }
  });

  test("a concurrent PIN reset advances lockoutEpoch and rejects in-flight settlements", async () => {
    // Worker A reserves attempt at current epoch
    const reservationA = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw`
        SELECT id, "lockoutEpoch" FROM "User" WHERE id = ${testUserId} FOR UPDATE;
      `;
      const user = rows[0];
      const attemptRows = await tx.$queryRaw`
        INSERT INTO "PinLoginAttempt" ("id", "userId", "epoch", "status", "leaseExpiresAt", "ipAddress", "createdAt")
        VALUES (gen_random_uuid()::text, ${testUserId}, ${user.lockoutEpoch}, 'RESERVED', ${new Date(Date.now() + 10000)}, '127.0.0.1', NOW())
        RETURNING id, epoch;
      `;
      return attemptRows[0];
    });

    expect(reservationA).toBeTruthy();

    // Concurrently, an authenticated PIN reset occurs: advances lockoutEpoch, resets attempts, cancels in-flight reservations
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        UPDATE "PinLoginAttempt"
        SET status = 'CANCELLED'
        WHERE "userId" = ${testUserId} AND status = 'RESERVED';
      `;
      await tx.$queryRaw`
        UPDATE "User"
        SET "lockoutEpoch" = "lockoutEpoch" + 1,
            "pinFailedAttempts" = 0,
            "pinLockedUntil" = NULL,
            "tokenVersion" = "tokenVersion" + 1,
            "updatedAt" = NOW()
        WHERE id = ${testUserId};
      `;
    });

    // Worker A now attempts to settle: must fail because status is no longer RESERVED and epoch has advanced
    const settlementA = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw`
        SELECT "lockoutEpoch" FROM "User" WHERE id = ${testUserId} FOR UPDATE;
      `;
      const currentEpoch = rows[0].lockoutEpoch;

      if (reservationA.epoch !== currentEpoch) {
        return { outcome: "REJECTED_STALE_EPOCH" };
      }

      const consumed = await tx.$queryRaw`
        UPDATE "PinLoginAttempt"
        SET status = 'FAILED'
        WHERE id = ${reservationA.id} AND status = 'RESERVED'
        RETURNING id;
      `;

      return { outcome: consumed.length > 0 ? "SETTLED" : "REJECTED_NOT_RESERVED" };
    });

    expect(settlementA.outcome).toBe("REJECTED_STALE_EPOCH");
  });
});
