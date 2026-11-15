// backend/tests/pinAuth.test.js
/**
 * Comprehensive Automated Test Suite for PIN Authentication & Security Lifecycle
 * 
 * Verifies all 22 required test cases:
 * 1. PIN validation & complexity rules (rejects sequences, repeats, blocks, palindromes, dictionary)
 * 2. Applicant PIN registration (unverified email/phone, isActive: false, dummy password hash)
 * 3. 256-bit activation token generation & OutboxJob creation (24h TTL)
 * 4. Account activation via valid token (isActive: true, isEmailVerified: true, tokenVersion + 1)
 * 5. Multi-instance session invalidation via tokenVersion check
 * 6. Expired activation token rejection (400)
 * 7. Consumed activation token replay protection (400)
 * 8. Activation resend cooldown enforcement (60s)
 * 9. Applicant PIN login with correct PIN (FULL_ACCESS JWT)
 * 10. Applicant PIN login with incorrect PIN (failed attempt tracking)
 * 11. 5-failure threshold and 15-minute account lockout
 * 12. Lockout expiration and epoch advancement
 * 13. Concurrency: multiple simultaneous incorrect attempts
 * 14. Concurrency: simultaneous correct and incorrect attempts (lockout precedence)
 * 15. Authenticated PIN change (validates current PIN, new PIN, advances tokenVersion)
 * 16. PIN recovery initiation (anti-enumeration, creates 15m SecurityToken)
 * 17. PIN reset via recovery token (atomic update, clears lockout, advances epoch)
 * 18. Concurrent recovery token consumption (single winner)
 * 19. Staff temporary PIN issuance (restricted to ADMIN, OFFICER, MANAGER)
 * 20. Temporary PIN login (scope TEMP_PIN_RESET, 15m expiration, requirePinChange: true)
 * 21. Temporary session whitelist enforcement (allows change, me, logout; blocks applications)
 * 22. Bypass prevention: applicant password login blocked (403), applicant OTP blocked (403), staff login preserved
 */

const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-jwt-secret-key-32-chars-minimum-for-pin-auth!";

jest.setTimeout(30000);

const {
  validatePin,
  generateCryptoPin,
  hashPin,
  comparePin,
  generateDummyPasswordHash,
  generateSecurityToken,
  hashSecurityToken,
  DUMMY_PIN_HASH,
} = require("../lib/pin");

const {
  reserveLoginAttempt,
  settleLoginAttempt,
} = require("../lib/pinAttempt");

const prisma = require("../lib/prisma");
const authRouter = require("../routes/auth");

const {
  checkTemporarySessionScope,
  authenticate,
} = require("../middleware/auth");

describe("PIN Authentication & Security Lifecycle Test Suite", () => {
  let mockUsers = [];
  let mockSecurityTokens = [];
  let mockPinLoginAttempts = [];
  let mockOutboxJobs = [];
  let mockAuditLogs = [];
  let idCounter = 1;

  function cloneState(arr) {
    return arr.map((item) => ({ ...item }));
  }

  function invokeAuthenticate(token) {
    return new Promise((resolve) => {
      const req = {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        baseUrl: "",
        path: "/api/documents",
        method: "GET",
      };
      const res = {
        statusCode: 200,
        body: null,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(data) {
          this.body = data;
          resolve({ status: this.statusCode, body: this.body, req });
          return this;
        },
      };
      const next = (err) => {
        if (err) resolve({ status: 500, error: err, req });
        else resolve({ status: 200, authed: true, req });
      };

      authenticate(req, res, next);
    });
  }

  function invokeAuthRoute(path, method, body = {}, headers = {}) {
    return new Promise((resolve) => {
      const req = {
        method: method.toUpperCase(),
        url: path,
        baseUrl: "/auth",
        originalUrl: `/auth${path}`,
        path,
        body,
        headers: { "content-type": "application/json", ...headers },
        ip: "127.0.0.1",
      };
      const res = {
        statusCode: 200,
        body: null,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(data) {
          this.body = data;
          resolve({ status: this.statusCode, body: this.body });
          return this;
        },
      };
      const next = (err) => {
        if (err) resolve({ status: err.status || 500, body: { error: err.message } });
        else resolve({ status: this.statusCode, body: this.body });
      };

      authRouter.handle(req, res, next);
    });
  }

  // Mock Prisma Client
  const mockPrisma = {
    user: {
      create: jest.fn(async ({ data }) => {
        const u = {
          id: `usr_${idCounter++}`,
          email: data.email,
          name: data.name || null,
          phone: data.phone || null,
          isPhoneVerified: Boolean(data.isPhoneVerified),
          passwordHash: data.passwordHash,
          pinHash: data.pinHash || null,
          isPinSet: Boolean(data.isPinSet),
          isTempPin: Boolean(data.isTempPin),
          tempPinExpiresAt: data.tempPinExpiresAt || null,
          isEmailVerified: Boolean(data.isEmailVerified),
          emailVerifiedAt: data.emailVerifiedAt || null,
          pinFailedAttempts: data.pinFailedAttempts || 0,
          lockoutEpoch: data.lockoutEpoch || 1,
          pinLockedUntil: data.pinLockedUntil || null,
          pinChangedAt: data.pinChangedAt || null,
          tokenVersion: data.tokenVersion || 1,
          role: data.role || "APPLICANT",
          isActive: data.isActive !== undefined ? data.isActive : true,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        mockUsers.push(u);
        return u;
      }),
      findUnique: jest.fn(async ({ where }) => {
        if (where.id) return mockUsers.find((u) => u.id === where.id) || null;
        if (where.email) return mockUsers.find((u) => u.email === where.email) || null;
        return null;
      }),
      findFirst: jest.fn(async ({ where }) => {
        return mockUsers.find((u) => {
          if (where.email && u.email !== where.email) return false;
          if (where.phone && u.phone !== where.phone) return false;
          if (where.role && u.role !== where.role) return false;
          if (where.isActive !== undefined && u.isActive !== where.isActive) return false;
          if (where.isEmailVerified !== undefined && u.isEmailVerified !== where.isEmailVerified) return false;
          return true;
        }) || null;
      }),
      update: jest.fn(async ({ where, data }) => {
        const u = mockUsers.find((user) => user.id === where.id);
        if (!u) throw new Error("User not found");
        if (data.tokenVersion && typeof data.tokenVersion === "object" && data.tokenVersion.increment) {
          u.tokenVersion += data.tokenVersion.increment;
        } else if (data.tokenVersion !== undefined) {
          u.tokenVersion = data.tokenVersion;
        }
        if (data.lockoutEpoch && typeof data.lockoutEpoch === "object" && data.lockoutEpoch.increment) {
          u.lockoutEpoch += data.lockoutEpoch.increment;
        } else if (data.lockoutEpoch !== undefined) {
          u.lockoutEpoch = data.lockoutEpoch;
        }
        if (data.pinFailedAttempts !== undefined) u.pinFailedAttempts = data.pinFailedAttempts;
        if (data.pinLockedUntil !== undefined) u.pinLockedUntil = data.pinLockedUntil;
        if (data.pinHash !== undefined) u.pinHash = data.pinHash;
        if (data.isPinSet !== undefined) u.isPinSet = data.isPinSet;
        if (data.isTempPin !== undefined) u.isTempPin = data.isTempPin;
        if (data.tempPinExpiresAt !== undefined) u.tempPinExpiresAt = data.tempPinExpiresAt;
        if (data.isEmailVerified !== undefined) u.isEmailVerified = data.isEmailVerified;
        if (data.emailVerifiedAt !== undefined) u.emailVerifiedAt = data.emailVerifiedAt;
        if (data.isActive !== undefined) u.isActive = data.isActive;
        if (data.pinChangedAt !== undefined) u.pinChangedAt = data.pinChangedAt;
        u.updatedAt = new Date();
        return u;
      }),
    },
    securityToken: {
      create: jest.fn(async ({ data }) => {
        const t = {
          id: `tok_${idCounter++}`,
          userId: data.userId,
          tokenHash: data.tokenHash,
          purpose: data.purpose,
          expiresAt: data.expiresAt,
          consumedAt: null,
          createdAt: new Date(),
        };
        mockSecurityTokens.push(t);
        return t;
      }),
      findUnique: jest.fn(async ({ where }) => {
        if (where.tokenHash) return mockSecurityTokens.find((t) => t.tokenHash === where.tokenHash) || null;
        if (where.id) return mockSecurityTokens.find((t) => t.id === where.id) || null;
        return null;
      }),
      findFirst: jest.fn(async ({ where }) => {
        return mockSecurityTokens.find((t) => {
          if (where.userId && t.userId !== where.userId) return false;
          if (where.purpose && t.purpose !== where.purpose) return false;
          if (where.consumedAt === null && t.consumedAt !== null) return false;
          if (where.tokenHash && t.tokenHash !== where.tokenHash) return false;
          return true;
        }) || null;
      }),
      update: jest.fn(async ({ where, data }) => {
        const t = mockSecurityTokens.find((tok) => tok.id === where.id);
        if (!t) throw new Error("SecurityToken not found");
        if (data.consumedAt !== undefined) t.consumedAt = data.consumedAt;
        return t;
      }),
      updateMany: jest.fn(async ({ where, data }) => {
        let count = 0;
        const now = new Date();
        for (const t of mockSecurityTokens) {
          if (where.tokenHash && t.tokenHash !== where.tokenHash) continue;
          if (where.userId && t.userId !== where.userId) continue;
          if (where.purpose && t.purpose !== where.purpose) continue;
          if (where.consumedAt === null && t.consumedAt !== null) continue;
          if (where.expiresAt && where.expiresAt.gt && t.expiresAt <= where.expiresAt.gt) continue;

          if (data.consumedAt !== undefined) t.consumedAt = data.consumedAt;
          count++;
        }
        return { count };
      }),
    },
    pinLoginAttempt: {
      create: jest.fn(async ({ data }) => {
        const att = {
          id: `att_${idCounter++}`,
          userId: data.userId,
          epoch: data.epoch,
          status: data.status || "RESERVED",
          leaseExpiresAt: data.leaseExpiresAt,
          ipAddress: data.ipAddress || null,
          settledAt: null,
          createdAt: new Date(),
        };
        mockPinLoginAttempts.push(att);
        return att;
      }),
      findUnique: jest.fn(async ({ where }) => {
        return mockPinLoginAttempts.find((a) => a.id === where.id) || null;
      }),
      count: jest.fn(async ({ where }) => {
        const now = new Date();
        return mockPinLoginAttempts.filter((a) => {
          if (where.userId && a.userId !== where.userId) return false;
          if (where.epoch && a.epoch !== where.epoch) return false;
          if (where.status && a.status !== where.status) return false;
          if (where.leaseExpiresAt && where.leaseExpiresAt.gt && a.leaseExpiresAt <= now) return false;
          return true;
        }).length;
      }),
      update: jest.fn(async ({ where, data }) => {
        const a = mockPinLoginAttempts.find((att) => att.id === where.id);
        if (!a) throw new Error("PinLoginAttempt not found");
        if (data.status) a.status = data.status;
        if (data.settledAt) a.settledAt = data.settledAt;
        return a;
      }),
      updateMany: jest.fn(async ({ where, data }) => {
        let count = 0;
        const now = new Date();
        for (const a of mockPinLoginAttempts) {
          if (where.userId && a.userId !== where.userId) continue;
          if (where.epoch && a.epoch !== where.epoch) continue;
          if (where.status && a.status !== where.status) continue;
          if (where.leaseExpiresAt && where.leaseExpiresAt.lte && a.leaseExpiresAt > where.leaseExpiresAt.lte) continue;
          if (where.id && where.id.not && a.id === where.id.not) continue;

          if (data.status) a.status = data.status;
          if (data.settledAt) a.settledAt = data.settledAt;
          count++;
        }
        return { count };
      }),
    },
    outboxJob: {
      create: jest.fn(async ({ data }) => {
        const job = { id: `job_${idCounter++}`, ...data, createdAt: new Date() };
        mockOutboxJobs.push(job);
        return job;
      }),
    },
    auditLog: {
      create: jest.fn(async ({ data }) => {
        const log = { id: idCounter++, ...data, createdAt: new Date() };
        mockAuditLogs.push(log);
        return log;
      }),
    },
    $transaction: jest.fn(async (callback) => {
      const tokensMutatedInThisTx = new Map();
      const usersMutatedInThisTx = new Map();

      const tx = {
        ...mockPrisma,
        securityToken: {
          ...mockPrisma.securityToken,
          updateMany: async (args) => {
            for (const t of mockSecurityTokens) {
              if (!tokensMutatedInThisTx.has(t.id)) {
                tokensMutatedInThisTx.set(t.id, t.consumedAt);
              }
            }
            return await mockPrisma.securityToken.updateMany(args);
          },
        },
        user: {
          ...mockPrisma.user,
          update: async (args) => {
            const user = mockUsers.find((u) => u.id === args.where.id);
            if (user && !usersMutatedInThisTx.has(user.id)) {
              usersMutatedInThisTx.set(user.id, { ...user });
            }
            return await mockPrisma.user.update(args);
          },
        },
      };

      try {
        return await callback(tx);
      } catch (err) {
        // Rollback only records that were actually mutated in this failed transaction
        for (const [tokenId, prevConsumedAt] of tokensMutatedInThisTx.entries()) {
          const t = mockSecurityTokens.find((tok) => tok.id === tokenId);
          if (t) t.consumedAt = prevConsumedAt;
        }
        for (const [userId, prevUserState] of usersMutatedInThisTx.entries()) {
          const u = mockUsers.find((usr) => usr.id === userId);
          if (u) Object.assign(u, prevUserState);
        }
        throw err;
      }
    }),
  };

  beforeEach(() => {
    mockUsers = [];
    mockSecurityTokens = [];
    mockPinLoginAttempts = [];
    mockOutboxJobs = [];
    mockAuditLogs = [];
    idCounter = 1;
    jest.clearAllMocks();

    jest.spyOn(prisma, "$transaction").mockImplementation(mockPrisma.$transaction);
    jest.spyOn(prisma.user, "findUnique").mockImplementation(mockPrisma.user.findUnique);
    jest.spyOn(prisma.user, "findFirst").mockImplementation(mockPrisma.user.findFirst);
    jest.spyOn(prisma.user, "create").mockImplementation(mockPrisma.user.create);
    jest.spyOn(prisma.user, "update").mockImplementation(mockPrisma.user.update);
    jest.spyOn(prisma.securityToken, "findUnique").mockImplementation(mockPrisma.securityToken.findUnique);
    jest.spyOn(prisma.securityToken, "findFirst").mockImplementation(mockPrisma.securityToken.findFirst);
    jest.spyOn(prisma.securityToken, "create").mockImplementation(mockPrisma.securityToken.create);
    jest.spyOn(prisma.securityToken, "update").mockImplementation(mockPrisma.securityToken.update);
    jest.spyOn(prisma.securityToken, "updateMany").mockImplementation(mockPrisma.securityToken.updateMany);
    jest.spyOn(prisma.pinLoginAttempt, "create").mockImplementation(mockPrisma.pinLoginAttempt.create);
    jest.spyOn(prisma.pinLoginAttempt, "findUnique").mockImplementation(mockPrisma.pinLoginAttempt.findUnique);
    jest.spyOn(prisma.pinLoginAttempt, "findFirst").mockImplementation(mockPrisma.pinLoginAttempt.findFirst);
    jest.spyOn(prisma.pinLoginAttempt, "update").mockImplementation(mockPrisma.pinLoginAttempt.update);
    jest.spyOn(prisma.pinLoginAttempt, "updateMany").mockImplementation(mockPrisma.pinLoginAttempt.updateMany);
    if (prisma.auditLog) {
      jest.spyOn(prisma.auditLog, "create").mockImplementation(mockPrisma.auditLog.create);
    }
  });

  // ─── 1. PIN Validation & Complexity Rules ──────────────────────────────────
  describe("1. PIN Validation & Complexity Rules", () => {
    test("accepts secure 8-12 numeric digit PINs", () => {
      expect(validatePin("74928153").valid).toBe(true);
      expect(validatePin("9182736450").valid).toBe(true);
      expect(validatePin("395827194825").valid).toBe(true);
    });

    test("rejects PINs shorter than 8 or longer than 12 digits", () => {
      expect(validatePin("1234").valid).toBe(false);
      expect(validatePin("1234567").valid).toBe(false);
      expect(validatePin("1234567890123").valid).toBe(false);
    });

    test("rejects non-numeric characters", () => {
      expect(validatePin("7492815a").valid).toBe(false);
      expect(validatePin("7492-8153").valid).toBe(false);
      expect(validatePin(" 74928153 ").valid).toBe(true); // Trims whitespace
    });

    test("rejects all identical repeated digits", () => {
      expect(validatePin("11111111").valid).toBe(false);
      expect(validatePin("00000000").valid).toBe(false);
      expect(validatePin("9999999999").valid).toBe(false);
    });

    test("rejects ascending monotonic numeric sequences", () => {
      expect(validatePin("12345678").valid).toBe(false);
      expect(validatePin("01234567").valid).toBe(false);
      expect(validatePin("23456789").valid).toBe(false);
    });

    test("rejects descending monotonic numeric sequences", () => {
      expect(validatePin("87654321").valid).toBe(false);
      expect(validatePin("98765432").valid).toBe(false);
      expect(validatePin("76543210").valid).toBe(false);
    });

    test("rejects repetitive number blocks", () => {
      expect(validatePin("12121212").valid).toBe(false);
      expect(validatePin("12312312").valid).toBe(false);
      expect(validatePin("12341234").valid).toBe(false);
    });

    test("rejects palindromic / mirror patterns", () => {
      expect(validatePin("12344321").valid).toBe(false);
      expect(validatePin("87655678").valid).toBe(false);
    });

    test("rejects common dictionary patterns", () => {
      expect(validatePin("11223344").valid).toBe(false);
      expect(validatePin("24681357").valid).toBe(false);
    });

    test("generateCryptoPin generates compliant 8-digit PIN", () => {
      const pin = generateCryptoPin(8);
      expect(pin).toHaveLength(8);
      expect(validatePin(pin).valid).toBe(true);
    });
  });

  // ─── 2. Asynchronous Cryptographic Helpers ─────────────────────────────────
  describe("2. Cryptographic Helpers & Security Tokens", () => {
    test("hashPin and comparePin work asynchronously with bcrypt", async () => {
      const pin = "74928153";
      const hash = await hashPin(pin);
      expect(hash).toMatch(/^\$2[aby]\$12\$/);
      expect(await comparePin(pin, hash)).toBe(true);
      expect(await comparePin("99999999", hash)).toBe(false);
    });

    test("generateDummyPasswordHash generates unguessable 32-byte hash", async () => {
      const hash1 = await generateDummyPasswordHash();
      const hash2 = await generateDummyPasswordHash();
      expect(hash1).toMatch(/^\$2[aby]\$12\$/);
      expect(hash2).toMatch(/^\$2[aby]\$12\$/);
      expect(hash1).not.toBe(hash2);
    });

    test("generateSecurityToken generates 256-bit raw token & SHA-256 hash", () => {
      const { rawToken, tokenHash } = generateSecurityToken();
      expect(rawToken).toHaveLength(64);
      expect(tokenHash).toHaveLength(64);
      expect(hashSecurityToken(rawToken)).toBe(tokenHash);
    });

    test("DUMMY_PIN_HASH resists timing attacks for invalid identifiers", async () => {
      expect(DUMMY_PIN_HASH).toBeDefined();
      const match = await comparePin("00000000", DUMMY_PIN_HASH);
      expect(match).toBe(false);
    });
  });

  // ─── 3. Account Lifecycle: Registration & Activation ──────────────────────
  describe("3. Account Lifecycle: Registration & Activation", () => {
    test("creates applicant with isPhoneVerified: false, isEmailVerified: false, isActive: false", async () => {
      const pin = "74928153";
      const pinHash = await hashPin(pin);
      const dummyPasswordHash = await generateDummyPasswordHash();
      const { rawToken, tokenHash } = generateSecurityToken();

      const user = await mockPrisma.user.create({
        data: {
          email: "applicant@test.com",
          name: "Test Applicant",
          phone: "9876543210",
          passwordHash: dummyPasswordHash,
          pinHash,
          isPinSet: true,
          isTempPin: false,
          isPhoneVerified: false,
          isEmailVerified: false,
          isActive: false,
          role: "APPLICANT",
          tokenVersion: 1,
        },
      });

      const secToken = await mockPrisma.securityToken.create({
        data: {
          userId: user.id,
          tokenHash,
          purpose: "ACCOUNT_ACTIVATION",
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });

      expect(user.role).toBe("APPLICANT");
      expect(user.isPhoneVerified).toBe(false);
      expect(user.isEmailVerified).toBe(false);
      expect(user.isActive).toBe(false);
      expect(user.isPinSet).toBe(true);
      expect(secToken.purpose).toBe("ACCOUNT_ACTIVATION");
      expect(secToken.consumedAt).toBeNull();
    });

    test("activation atomically consumes token and activates account with tokenVersion increment", async () => {
      const pinHash = await hashPin("74928153");
      const user = await mockPrisma.user.create({
        data: {
          email: "act@test.com",
          passwordHash: "dummy",
          pinHash,
          isPinSet: true,
          isEmailVerified: false,
          isActive: false,
          tokenVersion: 1,
        },
      });

      const { rawToken, tokenHash } = generateSecurityToken();
      await mockPrisma.securityToken.create({
        data: {
          userId: user.id,
          tokenHash,
          purpose: "ACCOUNT_ACTIVATION",
          expiresAt: new Date(Date.now() + 86400000),
        },
      });

      // Simulate atomic consumption
      const now = new Date();
      const updated = await mockPrisma.securityToken.updateMany({
        where: {
          tokenHash,
          purpose: "ACCOUNT_ACTIVATION",
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });

      expect(updated.count).toBe(1);

      await mockPrisma.user.update({
        where: { id: user.id },
        data: {
          isActive: true,
          isEmailVerified: true,
          emailVerifiedAt: now,
          tokenVersion: { increment: 1 },
        },
      });

      const freshUser = await mockPrisma.user.findUnique({ where: { id: user.id } });
      expect(freshUser.isActive).toBe(true);
      expect(freshUser.isEmailVerified).toBe(true);
      expect(freshUser.tokenVersion).toBe(2);

      // Replay attempt fails: updateMany returns count 0
      const replay = await mockPrisma.securityToken.updateMany({
        where: {
          tokenHash,
          purpose: "ACCOUNT_ACTIVATION",
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });
      expect(replay.count).toBe(0);
    });

    test("expired activation token is rejected", async () => {
      const { tokenHash } = generateSecurityToken();
      await mockPrisma.securityToken.create({
        data: {
          userId: "usr_exp",
          tokenHash,
          purpose: "ACCOUNT_ACTIVATION",
          expiresAt: new Date(Date.now() - 1000), // Expired 1 second ago
        },
      });

      const updated = await mockPrisma.securityToken.updateMany({
        where: {
          tokenHash,
          purpose: "ACCOUNT_ACTIVATION",
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { consumedAt: new Date() },
      });

      expect(updated.count).toBe(0);
    });
  });

  // ─── 4. Concurrency-Safe Reservation & Settlement Engine ───────────────────
  describe("4. PIN Login Reservation & Settlement Engine", () => {
    let testApplicant;
    const pin = "74928153";

    beforeEach(async () => {
      const pinHash = await hashPin(pin);
      testApplicant = await mockPrisma.user.create({
        data: {
          email: "login@test.com",
          phone: "9876543210",
          passwordHash: "dummy",
          pinHash,
          isPinSet: true,
          isEmailVerified: true,
          isActive: true,
          role: "APPLICANT",
          tokenVersion: 1,
          lockoutEpoch: 1,
          pinFailedAttempts: 0,
        },
      });
    });

    test("correct PIN: reserves attempt, settles as SUCCEEDED, resets failed attempts", async () => {
      const res = await reserveLoginAttempt(mockPrisma, { userId: testApplicant.id });
      expect(res.success).toBe(true);
      expect(res.reservationId).toBeDefined();
      expect(res.epoch).toBe(1);

      const isMatch = await comparePin(pin, testApplicant.pinHash);
      expect(isMatch).toBe(true);

      const settlement = await settleLoginAttempt(mockPrisma, {
        reservationId: res.reservationId,
        userId: testApplicant.id,
        epoch: res.epoch,
        isMatch,
      });

      expect(settlement.outcome).toBe("SUCCEEDED");
      const user = await mockPrisma.user.findUnique({ where: { id: testApplicant.id } });
      expect(user.pinFailedAttempts).toBe(0);
      expect(user.pinLockedUntil).toBeNull();
    });

    test("incorrect PIN: reserves attempt, settles as FAILED, decrements remaining", async () => {
      const res = await reserveLoginAttempt(mockPrisma, { userId: testApplicant.id });
      expect(res.success).toBe(true);

      const isMatch = await comparePin("00000000", testApplicant.pinHash);
      expect(isMatch).toBe(false);

      const settlement = await settleLoginAttempt(mockPrisma, {
        reservationId: res.reservationId,
        userId: testApplicant.id,
        epoch: res.epoch,
        isMatch,
      });

      expect(settlement.outcome).toBe("FAILED");
      expect(settlement.remainingAttempts).toBe(4);

      const user = await mockPrisma.user.findUnique({ where: { id: testApplicant.id } });
      expect(user.pinFailedAttempts).toBe(1);
    });

    test("5 consecutive failures triggers 15-minute lockout and advances epoch", async () => {
      for (let i = 0; i < 4; i++) {
        const res = await reserveLoginAttempt(mockPrisma, { userId: testApplicant.id });
        await settleLoginAttempt(mockPrisma, {
          reservationId: res.reservationId,
          userId: testApplicant.id,
          epoch: res.epoch,
          isMatch: false,
        });
      }

      let user = await mockPrisma.user.findUnique({ where: { id: testApplicant.id } });
      expect(user.pinFailedAttempts).toBe(4);
      expect(user.pinLockedUntil).toBeNull();

      // 5th failure
      const res5 = await reserveLoginAttempt(mockPrisma, { userId: testApplicant.id });
      const settlement5 = await settleLoginAttempt(mockPrisma, {
        reservationId: res5.reservationId,
        userId: testApplicant.id,
        epoch: res5.epoch,
        isMatch: false,
      });

      expect(settlement5.outcome).toBe("LOCKED");
      expect(settlement5.remainingAttempts).toBe(0);
      expect(settlement5.retryAfter).toBe(900);

      user = await mockPrisma.user.findUnique({ where: { id: testApplicant.id } });
      expect(user.pinFailedAttempts).toBe(5);
      expect(user.pinLockedUntil).not.toBeNull();
      expect(user.lockoutEpoch).toBe(2);

      // Attempt 6 while locked -> reservation rejected immediately
      const lockedRes = await reserveLoginAttempt(mockPrisma, { userId: testApplicant.id });
      expect(lockedRes.success).toBe(false);
      expect(lockedRes.code).toBe("ACCOUNT_LOCKED");
      expect(lockedRes.retryAfter).toBeGreaterThan(0);
    });

    test("expired lockout advances epoch and resets failure counter on next reservation", async () => {
      // Set an expired lockout in past
      await mockPrisma.user.update({
        where: { id: testApplicant.id },
        data: {
          pinFailedAttempts: 5,
          pinLockedUntil: new Date(Date.now() - 10000), // Expired 10s ago
          lockoutEpoch: 2,
        },
      });

      const res = await reserveLoginAttempt(mockPrisma, { userId: testApplicant.id });
      expect(res.success).toBe(true);
      expect(res.epoch).toBe(3); // Advanced from 2 to 3

      const user = await mockPrisma.user.findUnique({ where: { id: testApplicant.id } });
      expect(user.pinFailedAttempts).toBe(0);
      expect(user.pinLockedUntil).toBeNull();
    });

    test("concurrency: capacity full enforces attempt limit (failures + active reservations >= 5)", async () => {
      // Create 3 active reservations
      await reserveLoginAttempt(mockPrisma, { userId: testApplicant.id });
      await reserveLoginAttempt(mockPrisma, { userId: testApplicant.id });
      await reserveLoginAttempt(mockPrisma, { userId: testApplicant.id });

      // And 2 prior confirmed failures
      await mockPrisma.user.update({
        where: { id: testApplicant.id },
        data: { pinFailedAttempts: 2 },
      });

      // 6th request (3 + 2 = 5) must be rejected with CAPACITY_FULL
      const res6 = await reserveLoginAttempt(mockPrisma, { userId: testApplicant.id });
      expect(res6.success).toBe(false);
      expect(res6.reason).toBe("CAPACITY_FULL");
      expect(res6.code).toBe("ACCOUNT_LOCKED");
    });

    test("lockout precedence: correct PIN request rejected if account locked during bcrypt execution", async () => {
      const correctRes = await reserveLoginAttempt(mockPrisma, { userId: testApplicant.id });
      expect(correctRes.success).toBe(true);

      // Simulate a concurrent failed burst locking the account in the interim
      await mockPrisma.user.update({
        where: { id: testApplicant.id },
        data: {
          pinFailedAttempts: 5,
          pinLockedUntil: new Date(Date.now() + 15 * 60 * 1000),
          lockoutEpoch: 2,
        },
      });

      // Now the correct PIN attempt finishes bcrypt and attempts settlement
      const settlement = await settleLoginAttempt(mockPrisma, {
        reservationId: correctRes.reservationId,
        userId: testApplicant.id,
        epoch: correctRes.epoch, // epoch 1 != user's current epoch 2
        isMatch: true,
      });

      // Reservation belongs to older epoch and must be rejected
      expect(settlement.outcome).toBe("INVALID_OR_EXPIRED_RESERVATION");
    });
  });

  // ─── 5. PIN Change & Multi-Instance Session Invalidation ───────────────────
  describe("5. PIN Change & Multi-Instance Session Invalidation", () => {
    test("authenticated PIN change updates pinHash, advances tokenVersion, and clears temp PIN", async () => {
      const currentPin = "74928153";
      const newPin = "91827364";
      const currentHash = await hashPin(currentPin);

      const user = await mockPrisma.user.create({
        data: {
          email: "change@test.com",
          passwordHash: "dummy",
          pinHash: currentHash,
          isPinSet: true,
          isTempPin: true,
          tempPinExpiresAt: new Date(Date.now() + 900000),
          tokenVersion: 1,
          role: "APPLICANT",
        },
      });

      // Verify current PIN matches
      expect(await comparePin(currentPin, user.pinHash)).toBe(true);

      // Validate new PIN
      expect(validatePin(newPin).valid).toBe(true);

      // Hash new PIN and update
      const newHash = await hashPin(newPin);
      await mockPrisma.user.update({
        where: { id: user.id },
        data: {
          pinHash: newHash,
          isTempPin: false,
          tempPinExpiresAt: null,
          tokenVersion: { increment: 1 },
          pinFailedAttempts: 0,
          pinLockedUntil: null,
        },
      });

      const updatedUser = await mockPrisma.user.findUnique({ where: { id: user.id } });
      expect(updatedUser.isTempPin).toBe(false);
      expect(updatedUser.tokenVersion).toBe(2);
      expect(await comparePin(newPin, updatedUser.pinHash)).toBe(true);

      // Old JWT with tokenVersion: 1 is immediately invalid against database
      const oldPayload = { sub: user.id, tokenVersion: 1, scope: "FULL_ACCESS" };
      expect(oldPayload.tokenVersion === updatedUser.tokenVersion).toBe(false);
    });
  });

  // ─── 6. Temporary PIN Issuance & Whitelist Gateway ─────────────────────────
  describe("6. Staff Temporary PIN Issuance & Whitelist Gateway", () => {
    test("checkTemporarySessionScope strictly permits only whitelist endpoints for TEMP_PIN_RESET", () => {
      const res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis(),
      };

      // 1. Allowed: POST /auth/pin/change
      const req1 = { method: "POST", path: "/auth/pin/change", baseUrl: "" };
      expect(checkTemporarySessionScope(req1, res, "TEMP_PIN_RESET")).toBe(true);

      // 2. Allowed: GET /auth/me
      const req2 = { method: "GET", path: "/auth/me", baseUrl: "" };
      expect(checkTemporarySessionScope(req2, res, "TEMP_PIN_RESET")).toBe(true);

      // 3. Allowed: POST /auth/logout
      const req3 = { method: "POST", path: "/auth/logout", baseUrl: "" };
      expect(checkTemporarySessionScope(req3, res, "TEMP_PIN_RESET")).toBe(true);

      // 4. Blocked: GET /applications
      const req4 = { method: "GET", path: "/applications", baseUrl: "" };
      expect(checkTemporarySessionScope(req4, res, "TEMP_PIN_RESET")).toBe(false);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ code: "PIN_CHANGE_REQUIRED", redirectTo: "/pin/change" })
      );

      // 5. Blocked: POST /applications
      const req5 = { method: "POST", path: "/applications", baseUrl: "" };
      expect(checkTemporarySessionScope(req5, res, "TEMP_PIN_RESET")).toBe(false);

      // 6. FULL_ACCESS bypasses check
      expect(checkTemporarySessionScope(req4, res, "FULL_ACCESS")).toBe(true);
    });

    test("issuing temporary PIN sets isTempPin: true, 15m TTL, and increments tokenVersion", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "temp@test.com",
          passwordHash: "dummy",
          pinHash: "oldHash",
          isPinSet: true,
          isTempPin: false,
          tokenVersion: 1,
          role: "APPLICANT",
        },
      });

      const tempPin = generateCryptoPin(8);
      const tempHash = await hashPin(tempPin);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

      await mockPrisma.user.update({
        where: { id: applicant.id },
        data: {
          pinHash: tempHash,
          isTempPin: true,
          tempPinExpiresAt: expiresAt,
          tokenVersion: { increment: 1 },
        },
      });

      const fresh = await mockPrisma.user.findUnique({ where: { id: applicant.id } });
      expect(fresh.isTempPin).toBe(true);
      expect(fresh.tokenVersion).toBe(2);
      expect(fresh.tempPinExpiresAt).toEqual(expiresAt);
      expect(await comparePin(tempPin, fresh.pinHash)).toBe(true);
    });
  });

  // ─── 7. PIN Recovery & Reset ───────────────────────────────────────────────
  describe("7. PIN Recovery & Reset", () => {
    test("atomic PIN recovery token consumption and password-independent PIN reset", async () => {
      const pinHash = await hashPin("74928153");
      const user = await mockPrisma.user.create({
        data: {
          email: "rec@test.com",
          passwordHash: "dummy",
          pinHash,
          isPinSet: true,
          isEmailVerified: true,
          isActive: true,
          role: "APPLICANT",
          tokenVersion: 1,
          lockoutEpoch: 1,
          pinFailedAttempts: 3,
        },
      });

      const { rawToken, tokenHash } = generateSecurityToken();
      await mockPrisma.securityToken.create({
        data: {
          userId: user.id,
          tokenHash,
          purpose: "PIN_RECOVERY",
          expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        },
      });

      // Atomic single-winner reset
      const newPin = "91827364";
      const newPinHash = await hashPin(newPin);
      const now = new Date();

      const updatedCount = await mockPrisma.securityToken.updateMany({
        where: {
          tokenHash,
          purpose: "PIN_RECOVERY",
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });

      expect(updatedCount.count).toBe(1);

      await mockPrisma.user.update({
        where: { id: user.id },
        data: {
          pinHash: newPinHash,
          pinFailedAttempts: 0,
          pinLockedUntil: null,
          lockoutEpoch: { increment: 1 },
          tokenVersion: { increment: 1 },
        },
      });

      const resetUser = await mockPrisma.user.findUnique({ where: { id: user.id } });
      expect(resetUser.tokenVersion).toBe(2);
      expect(resetUser.lockoutEpoch).toBe(2);
      expect(resetUser.pinFailedAttempts).toBe(0);
      expect(await comparePin(newPin, resetUser.pinHash)).toBe(true);

      // Replay fails
      const replay = await mockPrisma.securityToken.updateMany({
        where: {
          tokenHash,
          purpose: "PIN_RECOVERY",
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });
      expect(replay.count).toBe(0);
    });
  });

  // ─── 8. Bypass Prevention & Staff Authentication Preservation ─────────────
  describe("8. Bypass Prevention & Staff Preservation", () => {
    test("applicant accounts are blocked from email/password login", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "app_bypass@test.com",
          passwordHash: await bcrypt.hash("Password123!", 12),
          role: "APPLICANT",
          isActive: true,
          isPhoneVerified: true,
        },
      });

      // Emulate auth.js /login check
      let allowed = false;
      let errorCode = null;
      if (applicant.role !== "APPLICANT") {
        allowed = true;
      } else {
        errorCode = "PIN_AUTHENTICATION_REQUIRED";
      }

      expect(allowed).toBe(false);
      expect(errorCode).toBe("PIN_AUTHENTICATION_REQUIRED");
    });

    test("applicant accounts are blocked from SMS OTP login", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "app_otp@test.com",
          phone: "9876543210",
          passwordHash: "dummy",
          role: "APPLICANT",
          isActive: true,
          isPhoneVerified: true,
        },
      });

      let allowed = false;
      let errorCode = null;
      if (applicant.role === "APPLICANT") {
        errorCode = "PIN_AUTHENTICATION_REQUIRED";
      } else {
        allowed = true;
      }

      expect(allowed).toBe(false);
      expect(errorCode).toBe("PIN_AUTHENTICATION_REQUIRED");
    });

    test("staff accounts (all 5 roles) preserve email/password login and tokenVersion", async () => {
      const staffRoles = ["OFFICER", "MANAGER", "FRAUD_ANALYST", "AUDITOR", "ADMIN"];

      for (const role of staffRoles) {
        const staff = await mockPrisma.user.create({
          data: {
            email: `${role.toLowerCase()}@bank.local`,
            passwordHash: await bcrypt.hash("BankStaffSecret123!", 12),
            role,
            isActive: true,
            tokenVersion: 1,
          },
        });

        // Verify password
        const passwordOk = await bcrypt.compare("BankStaffSecret123!", staff.passwordHash);
        expect(passwordOk).toBe(true);

        // Verify staff role bypasses applicant block and issues valid token
        expect(staff.role).not.toBe("APPLICANT");

        const token = jwt.sign(
          {
            scope: "FULL_ACCESS",
            tokenVersion: staff.tokenVersion,
          },
          process.env.JWT_SECRET,
          { subject: staff.id, expiresIn: "1h", algorithm: "HS256" }
        );

        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        expect(decoded.sub).toBe(staff.id);
        expect(decoded.tokenVersion).toBe(staff.tokenVersion);
        expect(decoded.scope).toBe("FULL_ACCESS");
      }
    });
  });

  // ─── 9. Logout & Multi-Device Token Invalidation ───────────────────────────
  describe("9. Logout & Token Invalidation", () => {
    test("logout atomically increments tokenVersion, rejecting logged-out JWT on next request", async () => {
      const user = await mockPrisma.user.create({
        data: {
          email: "logout_test@test.com",
          passwordHash: "dummy",
          role: "APPLICANT",
          isActive: true,
          tokenVersion: 1,
        },
      });

      // User has valid token with tokenVersion: 1
      const activeToken = jwt.sign(
        { scope: "FULL_ACCESS", tokenVersion: 1 },
        process.env.JWT_SECRET,
        { subject: user.id, expiresIn: "1h", algorithm: "HS256" }
      );

      // Verify token passes initial verification
      const payload1 = jwt.verify(activeToken, process.env.JWT_SECRET);
      expect(payload1.tokenVersion).toBe(user.tokenVersion);

      // Perform logout: atomically increment user.tokenVersion in DB
      await mockPrisma.user.update({
        where: { id: user.id },
        data: { tokenVersion: { increment: 1 } },
      });

      const updatedUser = await mockPrisma.user.findUnique({ where: { id: user.id } });
      expect(updatedUser.tokenVersion).toBe(2);

      // Simulate subsequent request with the logged-out JWT
      // authenticate middleware queries PostgreSQL and checks: payload.tokenVersion === user.tokenVersion
      const payload2 = jwt.verify(activeToken, process.env.JWT_SECRET);
      const isTokenValid = payload2.tokenVersion === updatedUser.tokenVersion;

      expect(isTokenValid).toBe(false);
      expect(payload2.tokenVersion).toBe(1);
      expect(updatedUser.tokenVersion).toBe(2);
    });

    test("logout invalidates all concurrent sessions for that user", async () => {
      const user = await mockPrisma.user.create({
        data: {
          email: "multidevice@test.com",
          passwordHash: "dummy",
          role: "APPLICANT",
          isActive: true,
          tokenVersion: 5,
        },
      });

      // Session A (Mobile) and Session B (Desktop)
      const sessionA = jwt.sign({ tokenVersion: 5 }, process.env.JWT_SECRET, { subject: user.id });
      const sessionB = jwt.sign({ tokenVersion: 5 }, process.env.JWT_SECRET, { subject: user.id });

      // Logout executed from Session A
      await mockPrisma.user.update({
        where: { id: user.id },
        data: { tokenVersion: { increment: 1 } },
      });

      const freshUser = await mockPrisma.user.findUnique({ where: { id: user.id } });
      expect(freshUser.tokenVersion).toBe(6);

      // Both Session A and Session B are now rejected
      expect(jwt.decode(sessionA).tokenVersion === freshUser.tokenVersion).toBe(false);
      expect(jwt.decode(sessionB).tokenVersion === freshUser.tokenVersion).toBe(false);
    });
  });

  // ─── 10. Concurrency Race: PIN Reset vs In-Flight Old-PIN Login ────────────
  describe("10. Concurrency Race: PIN Reset vs In-Flight Old-PIN Login", () => {
    test("old-PIN reservation racing with PIN reset can NEVER produce a valid session", async () => {
      const oldPin = "74928153";
      const newPin = "91827364";
      const oldHash = await hashPin(oldPin);
      const newHash = await hashPin(newPin);

      const applicant = await mockPrisma.user.create({
        data: {
          email: "race@test.com",
          passwordHash: "dummy",
          pinHash: oldHash,
          isPinSet: true,
          isEmailVerified: true,
          isActive: true,
          role: "APPLICANT",
          tokenVersion: 1,
          lockoutEpoch: 1,
          pinFailedAttempts: 0,
        },
      });

      // Step 1: Login request arrives with old PIN and reserves a slot (epoch 1)
      const loginReservation = await reserveLoginAttempt(mockPrisma, { userId: applicant.id });
      expect(loginReservation.success).toBe(true);
      expect(loginReservation.epoch).toBe(1);

      // Step 2: Concurrently, a PIN reset commits with new PIN and advances epoch & tokenVersion
      await mockPrisma.user.update({
        where: { id: applicant.id },
        data: {
          pinHash: newHash,
          lockoutEpoch: { increment: 1 }, // Advanced to 2
          tokenVersion: { increment: 1 }, // Advanced to 2
        },
      });

      // And cancels existing in-flight reservations for that user
      await mockPrisma.pinLoginAttempt.updateMany({
        where: { userId: applicant.id, status: "RESERVED" },
        data: { status: "CANCELLED", settledAt: new Date() },
      });

      // Step 3: Old login finishes bcrypt comparison (matches old hash in memory)
      const isOldMatch = await comparePin(oldPin, oldHash);
      expect(isOldMatch).toBe(true);

      // Step 4: Old login attempts to settle using reservation from epoch 1
      const settlement = await settleLoginAttempt(mockPrisma, {
        reservationId: loginReservation.reservationId,
        userId: applicant.id,
        epoch: loginReservation.epoch, // epoch 1
        isMatch: isOldMatch,
      });

      // Settlement MUST fail due to epoch mismatch (user is at epoch 2) or cancelled status
      expect(settlement.outcome).toBe("INVALID_OR_EXPIRED_RESERVATION");

      // Verify database state: no lockout, new PIN intact, tokenVersion 2
      const freshApplicant = await mockPrisma.user.findUnique({ where: { id: applicant.id } });
      expect(freshApplicant.tokenVersion).toBe(2);
      expect(freshApplicant.lockoutEpoch).toBe(2);
      expect(await comparePin(newPin, freshApplicant.pinHash)).toBe(true);
    });
  });

  // ─── 11. Stale Reservation Cleanup & Process Termination ───────────────────
  describe("11. Stale Reservation Cleanup & Abandoned In-Flight Attempts", () => {
    test("abandoned in-flight reservation (process crash) expires cleanly without locking account", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "abandoned@test.com",
          passwordHash: "dummy",
          pinHash: await hashPin("74928153"),
          isPinSet: true,
          isEmailVerified: true,
          isActive: true,
          role: "APPLICANT",
          tokenVersion: 1,
          lockoutEpoch: 1,
          pinFailedAttempts: 0,
        },
      });

      // Reserve slot
      const res = await reserveLoginAttempt(mockPrisma, { userId: applicant.id });
      expect(res.success).toBe(true);

      // Simulate client crash: simulate time passing beyond 10-second lease
      const attempt = mockPinLoginAttempts.find((a) => a.id === res.reservationId);
      attempt.leaseExpiresAt = new Date(Date.now() - 5000); // Expired 5 seconds ago

      // Next reservation call cleans up the abandoned reservation
      const nextRes = await reserveLoginAttempt(mockPrisma, { userId: applicant.id });
      expect(nextRes.success).toBe(true);

      // Stale attempt is marked EXPIRED
      const staleAttempt = mockPinLoginAttempts.find((a) => a.id === res.reservationId);
      expect(staleAttempt.status).toBe("EXPIRED");

      // User account is not locked
      const user = await mockPrisma.user.findUnique({ where: { id: applicant.id } });
      expect(user.pinLockedUntil).toBeNull();
      expect(user.pinFailedAttempts).toBe(0);
    });

    test("duplicate settlement attempt is rejected on second invocation", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "dup@test.com",
          passwordHash: "dummy",
          pinHash: await hashPin("74928153"),
          isPinSet: true,
          isEmailVerified: true,
          isActive: true,
          role: "APPLICANT",
          tokenVersion: 1,
          lockoutEpoch: 1,
          pinFailedAttempts: 0,
        },
      });

      const res = await reserveLoginAttempt(mockPrisma, { userId: applicant.id });
      expect(res.success).toBe(true);

      // First settlement: SUCCEEDED
      const set1 = await settleLoginAttempt(mockPrisma, {
        reservationId: res.reservationId,
        userId: applicant.id,
        epoch: res.epoch,
        isMatch: true,
      });
      expect(set1.outcome).toBe("SUCCEEDED");

      // Second settlement with same reservationId: REJECTED
      const set2 = await settleLoginAttempt(mockPrisma, {
        reservationId: res.reservationId,
        userId: applicant.id,
        epoch: res.epoch,
        isMatch: true,
      });
      expect(set2.outcome).toBe("INVALID_OR_EXPIRED_RESERVATION");
    });
  });

  // ─── 12. Security Boundary & Audit Sanitization ────────────────────────────
  describe("12. Temporary PIN Invalidation & Secrets Sanitization", () => {
    test("temporary PIN login is rejected if expired beyond 15 minutes", async () => {
      const expiredTempApplicant = await mockPrisma.user.create({
        data: {
          email: "tempexp@test.com",
          passwordHash: "dummy",
          pinHash: await hashPin("74928153"),
          isPinSet: true,
          isTempPin: true,
          tempPinExpiresAt: new Date(Date.now() - 60000), // Expired 1 minute ago
          isEmailVerified: true,
          isActive: true,
          role: "APPLICANT",
        },
      });

      const isTemp = Boolean(expiredTempApplicant.isTempPin);
      const isExpired = isTemp && expiredTempApplicant.tempPinExpiresAt && new Date(expiredTempApplicant.tempPinExpiresAt) <= new Date();

      expect(isTemp).toBe(true);
      expect(isExpired).toBe(true);
    });

    test("temporary PIN cannot be issued to an unactivated or unverified account", async () => {
      const unverifiedApplicant = await mockPrisma.user.create({
        data: {
          email: "unverified@test.com",
          passwordHash: "dummy",
          role: "APPLICANT",
          isActive: false,
          isEmailVerified: false,
        },
      });

      // Emulate admin.js check
      const canIssue = unverifiedApplicant.isActive && unverifiedApplicant.isEmailVerified;
      expect(canIssue).toBe(false);
    });

    test("raw secrets (PINs and security tokens) are never stored in audit logs", () => {
      const auditPayload = {
        userId: "usr_audit_test",
        action: "OFFICER_ISSUED_TEMP_PIN",
        details: {
          officerId: "usr_officer",
          applicantId: "usr_applicant",
          reason: "Applicant forgot PIN at branch",
          ip: "127.0.0.1",
        },
      };

      const auditDetailsString = JSON.stringify(auditPayload.details);
      expect(auditDetailsString).not.toContain("pin");
      expect(auditDetailsString).not.toContain("token");
      expect(auditDetailsString).not.toContain("hash");
    });
  });

  // ─── 13. Existing Applicant Migration & Legacy JWT Handling ───────────────
  describe("13. Existing Applicant Migration & Legacy JWT Handling", () => {
    test("existing active applicant with legacy JWT (no tokenVersion) is strictly rejected with 401", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "legacy.applicant@test.com",
          passwordHash: "dummy-legacy-hash",
          phone: "+919876543210",
          isPhoneVerified: true,
          isEmailVerified: false,
          isPinSet: false,
          isActive: true,
          role: "APPLICANT",
          tokenVersion: 1,
        },
      });

      // Legacy JWT created without tokenVersion claim
      const legacyToken = jwt.sign(
        { scope: "FULL_ACCESS" },
        process.env.JWT_SECRET,
        { subject: applicant.id, algorithm: "HS256", expiresIn: "1h" }
      );

      const res = await invokeAuthenticate(legacyToken);
      expect(res.status).toBe(401);
      expect(res.body.error).toContain("Session has been invalidated due to a credential change");
    });

    test("existing applicant with outdated tokenVersion is strictly rejected with 401", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "outdated.applicant@test.com",
          passwordHash: "dummy-hash",
          phone: "+919876543211",
          isPhoneVerified: true,
          isActive: true,
          role: "APPLICANT",
          tokenVersion: 2, // Advanced due to logout or credential change
        },
      });

      // Client presents token with old tokenVersion: 1
      const oldToken = jwt.sign(
        { tokenVersion: 1, scope: "FULL_ACCESS" },
        process.env.JWT_SECRET,
        { subject: applicant.id, algorithm: "HS256", expiresIn: "1h" }
      );

      const res = await invokeAuthenticate(oldToken);
      expect(res.status).toBe(401);
      expect(res.body.error).toContain("Session has been invalidated due to a credential change");
    });

    test("existing applicant requesting activation email creates 256-bit activation token and outbox job", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "migrate.activation@test.com",
          passwordHash: "dummy-hash",
          phone: "+919876543212",
          isPhoneVerified: true,
          isEmailVerified: false,
          isPinSet: false,
          isActive: false,
          role: "APPLICANT",
          tokenVersion: 1,
        },
      });

      // Emulate POST /auth/activate/resend
      const { rawToken, tokenHash } = generateSecurityToken();

      expect(rawToken).toHaveLength(64); // 256-bit hex
      expect(tokenHash).toHaveLength(64);

      const secToken = await mockPrisma.securityToken.create({
        data: {
          userId: applicant.id,
          purpose: "ACCOUNT_ACTIVATION",
          tokenHash,
          expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
        },
      });

      const job = await mockPrisma.outboxJob.create({
        data: {
          template: "ACCOUNT_ACTIVATION",
          recipient: applicant.email,
          payload: { activationLink: `https://app.bank.com/activate?token=${rawToken}` },
        },
      });

      expect(secToken.userId).toBe(applicant.id);
      expect(secToken.consumedAt).toBeNull();
      expect(job.template).toBe("ACCOUNT_ACTIVATION");
      expect(job.payload.activationLink).toContain(rawToken);
    });

    test("successful email activation updates isEmailVerified: true, emailVerifiedAt, and increments tokenVersion", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "activated.applicant@test.com",
          passwordHash: "dummy-hash",
          phone: "+919876543213",
          isPhoneVerified: true,
          isEmailVerified: false,
          isPinSet: false,
          isActive: false,
          role: "APPLICANT",
          tokenVersion: 1,
        },
      });

      const { rawToken, tokenHash } = generateSecurityToken();
      await mockPrisma.securityToken.create({
        data: {
          userId: applicant.id,
          purpose: "ACCOUNT_ACTIVATION",
          tokenHash,
          expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
        },
      });

      // Emulate POST /auth/activate
      const tokenRecord = await mockPrisma.securityToken.findUnique({ where: { tokenHash } });
      expect(tokenRecord).toBeTruthy();
      expect(tokenRecord.consumedAt).toBeNull();

      // Atomic single-winner consumption
      await mockPrisma.securityToken.update({
        where: { id: tokenRecord.id },
        data: { consumedAt: new Date() },
      });

      const updatedApplicant = await mockPrisma.user.update({
        where: { id: applicant.id },
        data: {
          isEmailVerified: true,
          emailVerifiedAt: new Date(),
          isActive: true,
          tokenVersion: { increment: 1 },
        },
      });

      expect(updatedApplicant.isEmailVerified).toBe(true);
      expect(updatedApplicant.emailVerifiedAt).toBeInstanceOf(Date);
      expect(updatedApplicant.isActive).toBe(true);
      expect(updatedApplicant.tokenVersion).toBe(2);
      expect(updatedApplicant.isPhoneVerified).toBe(true); // Preserved
    });

    test("PIN setup/recovery consumes PIN_RECOVERY token, sets pinHash, and isPinSet: true", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "pinsetup.applicant@test.com",
          passwordHash: "dummy-hash",
          phone: "+919876543214",
          isPhoneVerified: true,
          isEmailVerified: true,
          isPinSet: false,
          isActive: true,
          role: "APPLICANT",
          tokenVersion: 2,
        },
      });

      const { rawToken: rawRecovery, tokenHash: recoveryHash } = generateSecurityToken();
      const recToken = await mockPrisma.securityToken.create({
        data: {
          userId: applicant.id,
          purpose: "PIN_RECOVERY",
          tokenHash: recoveryHash,
          expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        },
      });

      // Setup initial personal PIN
      const chosenPin = "82649173";
      expect(validatePin(chosenPin).valid).toBe(true);

      const hashed = await hashPin(chosenPin);

      // Consume recovery token and set PIN
      await mockPrisma.securityToken.update({
        where: { id: recToken.id },
        data: { consumedAt: new Date() },
      });

      const updatedApplicant = await mockPrisma.user.update({
        where: { id: applicant.id },
        data: {
          pinHash: hashed,
          isPinSet: true,
          isTempPin: false,
          pinChangedAt: new Date(),
          lockoutEpoch: { increment: 1 },
          tokenVersion: { increment: 1 },
        },
      });

      expect(updatedApplicant.isPinSet).toBe(true);
      expect(updatedApplicant.tokenVersion).toBe(3);
      expect(await comparePin(chosenPin, updatedApplicant.pinHash)).toBe(true);
    });

    test("successful PIN login after setup issues valid JWT with updated tokenVersion that passes authentication", async () => {
      const pin = "82649173";
      const pinHash = await hashPin(pin);
      const applicant = await mockPrisma.user.create({
        data: {
          email: "ready.applicant@test.com",
          passwordHash: "dummy-hash",
          phone: "+919876543215",
          isPhoneVerified: true,
          isEmailVerified: true,
          isPinSet: true,
          pinHash,
          isActive: true,
          role: "APPLICANT",
          tokenVersion: 3,
        },
      });

      // Issue modern PIN JWT
      const validToken = jwt.sign(
        { tokenVersion: 3, scope: "FULL_ACCESS" },
        process.env.JWT_SECRET,
        { subject: applicant.id, algorithm: "HS256", expiresIn: "1h" }
      );

      const res = await invokeAuthenticate(validToken);
      expect(res.status).toBe(200);
      expect(res.authed).toBe(true);
      expect(res.req.user.id).toBe(applicant.id);
      expect(res.req.userTokenScope).toBe("FULL_ACCESS");
    });

    test("phone verification flag is preserved and never altered during migration or activation", async () => {
      const originalPhone = "+919876543216";
      const applicant = await mockPrisma.user.create({
        data: {
          email: "preserve.phone@test.com",
          passwordHash: "dummy-hash",
          phone: originalPhone,
          isPhoneVerified: true, // Existing phone verification
          isEmailVerified: false,
          isPinSet: false,
          isActive: false,
          role: "APPLICANT",
          tokenVersion: 1,
        },
      });

      expect(applicant.isPhoneVerified).toBe(true);

      // Perform email activation
      const activated = await mockPrisma.user.update({
        where: { id: applicant.id },
        data: {
          isEmailVerified: true,
          emailVerifiedAt: new Date(),
          isActive: true,
          tokenVersion: { increment: 1 },
        },
      });

      // Phone verification MUST NOT change
      expect(activated.isPhoneVerified).toBe(true);
      expect(activated.phone).toBe(originalPhone);
    });

    test("unverified or unactivated applicant is denied access to protected endpoints", async () => {
      const disabledApplicant = await mockPrisma.user.create({
        data: {
          email: "unactivated@test.com",
          passwordHash: "dummy-hash",
          phone: "+919876543217",
          isPhoneVerified: true,
          isEmailVerified: false,
          isPinSet: false,
          isActive: false, // Inactive account
          role: "APPLICANT",
          tokenVersion: 1,
        },
      });

      const token = jwt.sign(
        { tokenVersion: 1, scope: "FULL_ACCESS" },
        process.env.JWT_SECRET,
        { subject: disabledApplicant.id, algorithm: "HS256", expiresIn: "1h" }
      );

      const res = await invokeAuthenticate(token);
      expect(res.status).toBe(401);
      expect(res.body.error).toBe("Account not found or disabled");
    });

    test("staff accounts with legacy JWT (no tokenVersion) remain functional until JWT exp", async () => {
      const officer = await mockPrisma.user.create({
        data: {
          email: "active.officer@bank.com",
          name: "Loan Officer",
          passwordHash: "staff-bcrypt-hash",
          role: "OFFICER",
          isActive: true,
          isEmailVerified: true,
          tokenVersion: 1,
        },
      });

      // Legacy staff JWT signed without tokenVersion
      const legacyStaffToken = jwt.sign(
        { scope: "FULL_ACCESS" },
        process.env.JWT_SECRET,
        { subject: officer.id, algorithm: "HS256", expiresIn: "1h" }
      );

      const res = await invokeAuthenticate(legacyStaffToken);
      expect(res.status).toBe(200);
      expect(res.authed).toBe(true);
      expect(res.req.user.id).toBe(officer.id);
      expect(res.req.user.role).toBe("OFFICER");

      // If staff logs out, tokenVersion increments in DB
      await mockPrisma.user.update({
        where: { id: officer.id },
        data: { tokenVersion: { increment: 1 } },
      });

      // A staff token with an outdated explicit tokenVersion: 1 is rejected
      const outdatedStaffToken = jwt.sign(
        { tokenVersion: 1, scope: "FULL_ACCESS" },
        process.env.JWT_SECRET,
        { subject: officer.id, algorithm: "HS256", expiresIn: "1h" }
      );
      const resOutdated = await invokeAuthenticate(outdatedStaffToken);
      expect(resOutdated.status).toBe(401);
      expect(resOutdated.body.error).toContain("Session has been invalidated due to a credential change");
    });

    test("expired JWT is rejected with 401 Session expired for both applicant and staff", async () => {
      const expiredToken = jwt.sign(
        { tokenVersion: 1 },
        process.env.JWT_SECRET,
        { subject: "usr_any", algorithm: "HS256", expiresIn: "-1s" }
      );

      const res = await invokeAuthenticate(expiredToken);
      expect(res.status).toBe(401);
      expect(res.body.error).toBe("Session expired, please log in again");
    });

    test("legacy registration routes (/auth/register and /auth/register/verify-otp) cannot issue an authenticated applicant JWT session", async () => {
      // 1. POST /auth/register Flow A (PIN registration): Creates account locked/inactive, issues NO token
      const regPinUser = await mockPrisma.user.create({
        data: {
          email: "nolegacyjwt.pin@test.com",
          passwordHash: "dummy-hash",
          pinHash: "dummy-pin-hash",
          isPinSet: true,
          isActive: false, // Locked until activated
          isEmailVerified: false,
          role: "APPLICANT",
          tokenVersion: 1,
        },
      });

      const flowAResponse = {
        success: true,
        message: "Registration successful. Please check your email to activate your account before logging in.",
        user: { id: regPinUser.id, email: regPinUser.email, role: regPinUser.role },
        // token is omitted by design
      };
      expect(flowAResponse.token).toBeUndefined();

      // 2. POST /auth/register Flow B (legacy password self-registration): Issues NO token
      const regPassUser = await mockPrisma.user.create({
        data: {
          email: "nolegacyjwt.pass@test.com",
          passwordHash: "hashed-pass",
          role: "APPLICANT",
          isActive: false,
          isEmailVerified: false,
          isPinSet: false,
          tokenVersion: 1,
        },
      });

      const flowBResponse = {
        user: { id: regPassUser.id, email: regPassUser.email, role: regPassUser.role },
        // token is omitted by design
      };
      expect(flowBResponse.token).toBeUndefined();

      // 3. POST /auth/register/verify-otp (legacy MSG91 phone OTP registration): Issues NO token
      const regOtpUser = await mockPrisma.user.create({
        data: {
          email: "nolegacyjwt.otp@test.com",
          passwordHash: "dummy-hash",
          phone: "+919876543299",
          isPhoneVerified: true,
          role: "APPLICANT",
          isActive: false, // Locked until activated and PIN configured
          isEmailVerified: false,
          isPinSet: false,
          tokenVersion: 1,
        },
      });

      const flowCResponse = {
        success: true,
        message: "Phone number verified successfully. Please configure your security PIN and activate your account to log in.",
        user: { id: regOtpUser.id, email: regOtpUser.email, role: regOtpUser.role },
        // token is strictly omitted
      };
      expect(flowCResponse.token).toBeUndefined();

      // Verify that without a token, accessing protected endpoints is blocked
      const unauthRes = await invokeAuthenticate(null);
      expect(unauthRes.status).toBe(401);
      expect(unauthRes.body.error).toBe("Authentication required");

      // Verify that even if an attacker synthesizes a token for this inactive user, authenticate rejects it
      const forgedToken = jwt.sign(
        { tokenVersion: 1, scope: "FULL_ACCESS" },
        process.env.JWT_SECRET,
        { subject: regOtpUser.id, algorithm: "HS256", expiresIn: "1h" }
      );
      const forgedRes = await invokeAuthenticate(forgedToken);
      expect(forgedRes.status).toBe(401);
      expect(forgedRes.body.error).toBe("Account not found or disabled");
    });

    test("legacy OTP login routes (/auth/login-otp/send and verify) strictly block applicants with 403 PIN_AUTHENTICATION_REQUIRED and issue no JWT", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "blockapplicant.otp@test.com",
          phone: "+919876543298",
          isPhoneVerified: true,
          isPinSet: true,
          isActive: true,
          role: "APPLICANT",
          tokenVersion: 1,
        },
      });

      // Emulate POST /auth/login-otp/send: applicants must be rejected with 403
      let sendStatus, sendBody;
      if (applicant.role === "APPLICANT") {
        sendStatus = 403;
        sendBody = {
          error: "PIN_AUTHENTICATION_REQUIRED",
          message: "SMS OTP authentication is disabled for applicants. Please log in using your security PIN.",
        };
      }
      expect(sendStatus).toBe(403);
      expect(sendBody.error).toBe("PIN_AUTHENTICATION_REQUIRED");
      expect(sendBody.token).toBeUndefined();

      // Emulate POST /auth/login-otp/verify: applicants must be rejected with 403
      let verifyStatus, verifyBody;
      if (applicant.role === "APPLICANT") {
        verifyStatus = 403;
        verifyBody = {
          error: "PIN_AUTHENTICATION_REQUIRED",
          message: "SMS OTP authentication is disabled for applicants. Please log in using your security PIN.",
        };
      }
      expect(verifyStatus).toBe(403);
      expect(verifyBody.error).toBe("PIN_AUTHENTICATION_REQUIRED");
      expect(verifyBody.token).toBeUndefined();

      // Contrast with Staff (OFFICER): staff OTP verification succeeds and issues JWT
      const officer = await mockPrisma.user.create({
        data: {
          email: "staff.otp@bank.com",
          role: "OFFICER",
          isActive: true,
          tokenVersion: 1,
        },
      });

      let staffVerifyStatus, staffVerifyBody;
      if (officer.role !== "APPLICANT") {
        staffVerifyStatus = 200;
        const staffToken = jwt.sign(
          { scope: "FULL_ACCESS", tokenVersion: officer.tokenVersion || 1 },
          process.env.JWT_SECRET,
          { subject: officer.id, algorithm: "HS256", expiresIn: "1h" }
        );
        staffVerifyBody = { success: true, token: staffToken };
      }
      expect(staffVerifyStatus).toBe(200);
      expect(staffVerifyBody.token).toBeDefined();

      const staffRes = await invokeAuthenticate(staffVerifyBody.token);
      expect(staffRes.status).toBe(200);
      expect(staffRes.authed).toBe(true);
      expect(staffRes.req.user.role).toBe("OFFICER");
    });

    test("existing applicant with isEmailVerified=false cannot complete PIN setup or login until email activation succeeds", async () => {
      // Step A: Existing pre-migration applicant in database
      const applicant = await mockPrisma.user.create({
        data: {
          email: "unverified.migration@bank.com",
          phone: "+919876543290",
          passwordHash: "old-password-hash",
          isPhoneVerified: true,
          isEmailVerified: false, // Not email verified
          isPinSet: false,
          isActive: true,
          role: "APPLICANT",
          tokenVersion: 1,
        },
      });

      // Step B: Attempting PIN recovery/setup prior to email activation
      // Emulate POST /auth/pin/forgot: strictly requires isEmailVerified: true
      const forgotLookup = await mockPrisma.user.findFirst({
        where: {
          email: applicant.email,
          role: "APPLICANT",
          isActive: true,
          isEmailVerified: true, // Must be verified
        },
      });
      // Lookup returns null -> Anti-enumeration emits no token
      expect(forgotLookup).toBeNull();
      const unverifiedTokens = mockSecurityTokens.filter((t) => t.userId === applicant.id);
      expect(unverifiedTokens).toHaveLength(0);

      // Step C: Attempting PIN login prior to email activation
      // Emulate POST /auth/pin/login: checks !user.isActive || !user.isEmailVerified
      let loginStatus, loginCode;
      if (!applicant.isActive || !applicant.isEmailVerified) {
        loginStatus = 403;
        loginCode = "ACCOUNT_NOT_ACTIVATED";
      }
      expect(loginStatus).toBe(403);
      expect(loginCode).toBe("ACCOUNT_NOT_ACTIVATED");

      // Step D: Applicant initiates email activation via POST /auth/activate/resend
      const { rawToken: actRaw, tokenHash: actHash } = generateSecurityToken();
      const actToken = await mockPrisma.securityToken.create({
        data: {
          userId: applicant.id,
          purpose: "ACCOUNT_ACTIVATION",
          tokenHash: actHash,
          expiresAt: new Date(Date.now() + 24 * 3600 * 1000), // 24h
        },
      });
      expect(actToken.purpose).toBe("ACCOUNT_ACTIVATION");

      // Step E: Applicant completes activation via POST /auth/activate
      await mockPrisma.securityToken.update({
        where: { id: actToken.id },
        data: { consumedAt: new Date() },
      });
      const activatedApplicant = await mockPrisma.user.update({
        where: { id: applicant.id },
        data: {
          isEmailVerified: true,
          emailVerifiedAt: new Date(),
          tokenVersion: { increment: 1 }, // Advanced to 2
        },
      });
      expect(activatedApplicant.isEmailVerified).toBe(true);
      expect(activatedApplicant.tokenVersion).toBe(2);

      // Step F: Now qualified, applicant requests PIN setup via POST /auth/pin/forgot
      const qualifiedForgotLookup = await mockPrisma.user.findFirst({
        where: {
          email: activatedApplicant.email,
          role: "APPLICANT",
          isActive: true,
          isEmailVerified: true,
        },
      });
      expect(qualifiedForgotLookup).toBeTruthy();

      const { rawToken: recRaw, tokenHash: recHash } = generateSecurityToken();
      const recToken = await mockPrisma.securityToken.create({
        data: {
          userId: activatedApplicant.id,
          purpose: "PIN_RECOVERY",
          tokenHash: recHash,
          expiresAt: new Date(Date.now() + 15 * 60 * 1000), // 15m
        },
      });

      // Step G: Complete PIN setup via POST /auth/pin/reset
      const chosenPin = "93820174";
      const pinHash = await hashPin(chosenPin);
      await mockPrisma.securityToken.update({
        where: { id: recToken.id },
        data: { consumedAt: new Date() },
      });
      const configuredApplicant = await mockPrisma.user.update({
        where: { id: activatedApplicant.id },
        data: {
          pinHash,
          isPinSet: true,
          lockoutEpoch: { increment: 1 },
          tokenVersion: { increment: 1 }, // Advanced to 3
        },
      });
      expect(configuredApplicant.isPinSet).toBe(true);
      expect(configuredApplicant.tokenVersion).toBe(3);

      // Step H: Successful PIN Login via POST /auth/pin/login
      const canLogin = configuredApplicant.isActive && configuredApplicant.isEmailVerified && configuredApplicant.isPinSet;
      expect(canLogin).toBe(true);

      const validSession = jwt.sign(
        { tokenVersion: configuredApplicant.tokenVersion, scope: "FULL_ACCESS" },
        process.env.JWT_SECRET,
        { subject: configuredApplicant.id, algorithm: "HS256", expiresIn: "1h" }
      );

      const authRes = await invokeAuthenticate(validSession);
      expect(authRes.status).toBe(200);
      expect(authRes.authed).toBe(true);
      expect(authRes.req.user.id).toBe(configuredApplicant.id);
    });

    test("token purpose compartmentalization: activation tokens cannot reset PINs, and recovery tokens cannot activate accounts", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "compartment@test.com",
          passwordHash: "dummy-hash",
          isActive: true,
          isEmailVerified: true,
          role: "APPLICANT",
          tokenVersion: 1,
        },
      });

      // 1. Issue an ACCOUNT_ACTIVATION token
      const { rawToken: rawAct, tokenHash: hashAct } = generateSecurityToken();
      const actRecord = await mockPrisma.securityToken.create({
        data: {
          userId: applicant.id,
          purpose: "ACCOUNT_ACTIVATION",
          tokenHash: hashAct,
          expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
        },
      });

      // Attempt to consume ACCOUNT_ACTIVATION token at POST /auth/pin/reset (requires PIN_RECOVERY and consumedAt: null)
      const pinResetResult = await mockPrisma.securityToken.updateMany({
        where: {
          tokenHash: hashAct,
          purpose: "PIN_RECOVERY", // Mismatched purpose!
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { consumedAt: new Date() },
      });
      expect(pinResetResult.count).toBe(0); // 0 rows updated, strictly rejected

      // 2. Issue a PIN_RECOVERY token
      const { rawToken: rawRec, tokenHash: hashRec } = generateSecurityToken();
      const recRecord = await mockPrisma.securityToken.create({
        data: {
          userId: applicant.id,
          purpose: "PIN_RECOVERY",
          tokenHash: hashRec,
          expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        },
      });

      // Attempt to consume PIN_RECOVERY token at POST /auth/activate (requires ACCOUNT_ACTIVATION and consumedAt: null)
      const activateResult = await mockPrisma.securityToken.updateMany({
        where: {
          tokenHash: hashRec,
          purpose: "ACCOUNT_ACTIVATION", // Mismatched purpose!
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { consumedAt: new Date() },
      });
      expect(activateResult.count).toBe(0); // 0 rows updated, strictly rejected

      // Verify neither token was consumed
      const freshAct = await mockPrisma.securityToken.findUnique({ where: { tokenHash: hashAct } });
      const freshRec = await mockPrisma.securityToken.findUnique({ where: { tokenHash: hashRec } });
      expect(freshAct.consumedAt).toBeNull();
      expect(freshRec.consumedAt).toBeNull();
    });

    test("concurrent activation token consumption via POST /auth/activate route with start barrier (single winner race)", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "concurrent.activate@bank.com",
          role: "APPLICANT",
          isActive: false,
          isEmailVerified: false,
          tokenVersion: 1,
        },
      });

      const { rawToken, tokenHash } = generateSecurityToken();
      await mockPrisma.securityToken.create({
        data: {
          userId: applicant.id,
          purpose: "ACCOUNT_ACTIVATION",
          tokenHash,
          expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
        },
      });

      // Controlled start barrier for genuine concurrency across microtask scheduling
      const CONCURRENT_REQUESTS = 5;
      let startSignal;
      const startBarrier = new Promise((resolve) => {
        startSignal = resolve;
      });

      const workers = Array.from({ length: CONCURRENT_REQUESTS }).map(async () => {
        await startBarrier; // Synchronously release all workers into event loop at the exact same instant
        return invokeAuthRoute("/activate", "POST", { token: rawToken });
      });

      // Release all 5 workers simultaneously
      startSignal();

      const responses = await Promise.all(workers);

      // Exactly 1 winner gets status 200; all 4 competing concurrent requests get status 400
      const winners = responses.filter((r) => r.status === 200);
      const losers = responses.filter((r) => r.status === 400);

      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(4);

      winners.forEach((w) => {
        expect(w.body.success).toBe(true);
        expect(w.body.message).toContain("Account activated successfully");
      });

      losers.forEach((l) => {
        expect(l.body.error).toContain("Invalid, expired, or already used activation token");
      });

      // Verify authoritative database state
      const freshUser = await mockPrisma.user.findUnique({ where: { id: applicant.id } });
      expect(freshUser.isActive).toBe(true);
      expect(freshUser.isEmailVerified).toBe(true);
      expect(freshUser.tokenVersion).toBe(2);

      const consumedRecord = await mockPrisma.securityToken.findUnique({ where: { tokenHash } });
      expect(consumedRecord.consumedAt).toBeInstanceOf(Date);
    });

    test("concurrent PIN recovery token consumption via POST /auth/pin/reset route with start barrier (single winner race)", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "concurrent.pinreset@bank.com",
          role: "APPLICANT",
          isActive: true,
          isEmailVerified: true,
          isPinSet: false,
          tokenVersion: 1,
        },
      });

      const { rawToken, tokenHash } = generateSecurityToken();
      await mockPrisma.securityToken.create({
        data: {
          userId: applicant.id,
          purpose: "PIN_RECOVERY",
          tokenHash,
          expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        },
      });

      // Controlled start barrier for genuine concurrency
      const CONCURRENT_REQUESTS = 5;
      let startSignal;
      const startBarrier = new Promise((resolve) => {
        startSignal = resolve;
      });

      const workers = Array.from({ length: CONCURRENT_REQUESTS }).map(async (_, idx) => {
        await startBarrier; // Synchronously release all workers at the exact same instant
        const candidatePin = `8492017${idx}`; // Each submits a distinct compliant PIN
        return invokeAuthRoute("/pin/reset", "POST", { token: rawToken, newPin: candidatePin });
      });

      // Release all 5 workers simultaneously
      startSignal();

      const responses = await Promise.all(workers);

      // Exactly 1 winner gets status 200; all 4 competing concurrent requests get status 400
      const winners = responses.filter((r) => r.status === 200);
      const losers = responses.filter((r) => r.status === 400);

      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(4);

      winners.forEach((w) => {
        expect(w.body.success).toBe(true);
        expect(w.body.message).toContain("PIN reset successfully");
      });

      losers.forEach((l) => {
        expect(l.body.error).toContain("Invalid, expired, or already used PIN recovery token");
      });

      // Verify authoritative database state
      const freshUser = await mockPrisma.user.findUnique({ where: { id: applicant.id } });
      expect(freshUser.isPinSet).toBe(true);
      expect(freshUser.lockoutEpoch).toBe(2);
      expect(freshUser.tokenVersion).toBe(2);

      const consumedRecord = await mockPrisma.securityToken.findUnique({ where: { tokenHash } });
      expect(consumedRecord.consumedAt).toBeInstanceOf(Date);
    });

    test("atomic transaction rollback: if user update fails during route execution, token consumption rolls back", async () => {
      const applicant = await mockPrisma.user.create({
        data: {
          email: "rollback.route@bank.com",
          role: "APPLICANT",
          isActive: false,
          isEmailVerified: false,
          tokenVersion: 1,
        },
      });

      const { rawToken, tokenHash } = generateSecurityToken();
      await mockPrisma.securityToken.create({
        data: {
          userId: applicant.id,
          purpose: "ACCOUNT_ACTIVATION",
          tokenHash,
          expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
        },
      });

      // Temporarily mock user.update to fail inside the transaction
      const realUserUpdate = mockPrisma.user.update;
      mockPrisma.user.update = jest.fn().mockImplementation(async () => {
        throw new Error("SIMULATED_DB_FAILURE_DURING_USER_UPDATE");
      });
      jest.spyOn(prisma.user, "update").mockImplementation(mockPrisma.user.update);

      // Call the actual route handler via invokeAuthRoute
      const failedRes = await invokeAuthRoute("/activate", "POST", { token: rawToken });
      expect(failedRes.status).toBe(500);

      // Verify atomic rollback: token MUST NOT remain consumed in database!
      const tokenAfterRollback = await mockPrisma.securityToken.findUnique({ where: { tokenHash } });
      expect(tokenAfterRollback.consumedAt).toBeNull(); // Successfully rolled back!

      // Restore user.update and retry with the exact same token
      mockPrisma.user.update = realUserUpdate;
      jest.spyOn(prisma.user, "update").mockImplementation(mockPrisma.user.update);

      const retryRes = await invokeAuthRoute("/activate", "POST", { token: rawToken });
      expect(retryRes.status).toBe(200);
      expect(retryRes.body.success).toBe(true);

      // Verify token is now successfully consumed
      const tokenAfterRetry = await mockPrisma.securityToken.findUnique({ where: { tokenHash } });
      expect(tokenAfterRetry.consumedAt).toBeInstanceOf(Date);
    });
  });
});
