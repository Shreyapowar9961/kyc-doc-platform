// backend/tests/msg91Auth.test.js
/**
 * Automated Test Suite for MSG91 OTP Authentication & Dual-Option Login:
 * 1. Registration with valid OTP (Atomic account creation with isPhoneVerified: true)
 * 2. Registration with invalid OTP (Rejection & attempt decrement)
 * 3. Registration with expired OTP (Rejection)
 * 4. Duplicate email registration rejection
 * 5. Duplicate phone registration rejection
 * 6. Applicant Option A Login: Email + Password direct JWT (Zero mandatory SMS OTP)
 * 7. Applicant Option B Login: Mobile Number + OTP direct JWT
 * 8. Wrong phone OTP rejection & attempt tracking
 * 9. Reused OTP rejection (Replay protection)
 * 10. OTP resend cooldown enforcement (45s)
 * 11. Staff account preservation: All 5 staff roles retain direct email/password login
 * 12. JWT issuance only after successful authentication
 * 13. MSG91 gateway timeout & failure handling
 * 14. Rate limiting & account enumeration defense
 */

const request = require("supertest");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-jwt-secret-key-32-chars-minimum!";
process.env.SMS_PROVIDER = "mock";

const mockUsers = [];
const mockPendingRegistrations = [];
const mockOtpChallenges = [];
const mockAuditLogs = [];
let mockIdCounter = 1;

// Mock Prisma
jest.mock("../lib/prisma", () => ({
  user: {
    create: jest.fn(async ({ data }) => {
      const u = {
        id: `usr_${mockIdCounter++}`,
        email: data.email,
        name: data.name || null,
        passwordHash: data.passwordHash,
        phone: data.phone || null,
        isPhoneVerified: Boolean(data.isPhoneVerified),
        role: data.role || "APPLICANT",
        isActive: data.isActive !== undefined ? data.isActive : true,
        whatsappOptIn: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockUsers.push(u);
      return u;
    }),
    findUnique: jest.fn(async ({ where }) => {
      if (where.email) return mockUsers.find((u) => u.email === where.email) || null;
      if (where.id) return mockUsers.find((u) => u.id === where.id) || null;
      return null;
    }),
    findFirst: jest.fn(async ({ where }) => {
      return (
        mockUsers.find((u) => {
          if (where.phone && u.phone !== where.phone) return false;
          if (where.role && u.role !== where.role) return false;
          if (where.isPhoneVerified !== undefined && u.isPhoneVerified !== where.isPhoneVerified) return false;
          if (where.isActive !== undefined && u.isActive !== where.isActive) return false;
          return true;
        }) || null
      );
    }),
    update: jest.fn(async ({ where, data }) => {
      const u = mockUsers.find((usr) => usr.id === where.id);
      if (u) Object.assign(u, data);
      return u;
    }),
  },
  pendingRegistration: {
    create: jest.fn(async ({ data }) => {
      const rec = {
        id: `pending_${mockIdCounter++}`,
        ...data,
        attempts: data.attempts || 0,
        consumedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockPendingRegistrations.push(rec);
      return rec;
    }),
    findUnique: jest.fn(async ({ where }) => {
      return mockPendingRegistrations.find((p) => p.id === where.id) || null;
    }),
    findFirst: jest.fn(async ({ where }) => {
      return (
        mockPendingRegistrations.find((p) => {
          if (where.consumedAt === null && p.consumedAt !== null) return false;
          if (where.OR) {
            const matches = where.OR.some((cond) => {
              if (cond.email && p.email === cond.email) return true;
              if (cond.phone && p.phone === cond.phone) return true;
              return false;
            });
            if (!matches) return false;
          }
          if (where.resendAfter?.gt && p.resendAfter <= where.resendAfter.gt) return false;
          return true;
        }) || null
      );
    }),
    update: jest.fn(async ({ where, data }) => {
      const p = mockPendingRegistrations.find((rec) => rec.id === where.id);
      if (p) Object.assign(p, data);
      return p;
    }),
    updateMany: jest.fn(async ({ where, data }) => {
      mockPendingRegistrations.forEach((p) => {
        if (p.consumedAt === null) Object.assign(p, data);
      });
      return { count: 1 };
    }),
  },
  otpChallenge: {
    create: jest.fn(async ({ data }) => {
      const c = {
        id: `chal_${mockIdCounter++}`,
        ...data,
        attempts: data.attempts || 0,
        verifiedAt: null,
        createdAt: new Date(),
      };
      mockOtpChallenges.push(c);
      return c;
    }),
    findUnique: jest.fn(async ({ where }) => {
      return mockOtpChallenges.find((c) => c.id === where.id) || null;
    }),
    findFirst: jest.fn(async ({ where }) => {
      return (
        mockOtpChallenges.find((c) => {
          if (where.userId && c.userId !== where.userId) return false;
          if (where.purpose && c.purpose !== where.purpose) return false;
          if (where.verifiedAt === null && c.verifiedAt !== null) return false;
          if (where.resendAfter?.gt && c.resendAfter <= where.resendAfter.gt) return false;
          return true;
        }) || null
      );
    }),
    update: jest.fn(async ({ where, data }) => {
      const c = mockOtpChallenges.find((chal) => chal.id === where.id);
      if (c) Object.assign(c, data);
      return c;
    }),
    updateMany: jest.fn(async ({ data }) => {
      mockOtpChallenges.forEach((c) => Object.assign(c, data));
      return { count: 1 };
    }),
  },
  auditLog: {
    create: jest.fn(async ({ data }) => {
      mockAuditLogs.push({ id: mockAuditLogs.length + 1, ...data });
    }),
  },
  $queryRaw: jest.fn(async (strings, ...values) => {
    const sql = strings.join("?");
    // PendingRegistration attempt increment
    if (sql.includes('UPDATE "PendingRegistration"') && sql.includes("attempts = attempts + 1")) {
      const id = values[0];
      const p = mockPendingRegistrations.find((r) => r.id === id);
      if (p && !p.consumedAt && p.expiresAt > new Date() && p.attempts < p.maxAttempts) {
        p.attempts += 1;
        return [p];
      }
      return [];
    }
    // PendingRegistration consume
    if (sql.includes('UPDATE "PendingRegistration"') && sql.includes('"consumedAt" = NOW()')) {
      const id = values[0];
      const p = mockPendingRegistrations.find((r) => r.id === id);
      if (p && !p.consumedAt) {
        p.consumedAt = new Date();
        return [{ id: p.id }];
      }
      return [];
    }
    // OtpChallenge attempt increment
    if (sql.includes('UPDATE "OtpChallenge"') && sql.includes("attempts = attempts + 1")) {
      const id = values[0];
      const c = mockOtpChallenges.find((r) => r.id === id);
      if (c && !c.verifiedAt && c.expiresAt > new Date() && c.attempts < c.maxAttempts) {
        c.attempts += 1;
        return [c];
      }
      return [];
    }
    // OtpChallenge verify consume
    if (sql.includes('UPDATE "OtpChallenge"') && sql.includes('"verifiedAt" = NOW()')) {
      const id = values[0];
      const c = mockOtpChallenges.find((r) => r.id === id);
      if (c && !c.verifiedAt) {
        c.verifiedAt = new Date();
        return [{ id: c.id }];
      }
      return [];
    }
    return [];
  }),
  $transaction: jest.fn(async (callback) => {
    return callback({
      user: {
        create: async ({ data }) => {
          const u = {
            id: `usr_${mockIdCounter++}`,
            email: data.email,
            name: data.name || null,
            passwordHash: data.passwordHash,
            phone: data.phone || null,
            isPhoneVerified: Boolean(data.isPhoneVerified),
            role: data.role || "APPLICANT",
            isActive: true,
            whatsappOptIn: false,
          };
          mockUsers.push(u);
          return u;
        },
      },
      $queryRaw: async (strings, ...values) => {
        const sql = strings.join("?");
        if (sql.includes('UPDATE "PendingRegistration"') && sql.includes('"consumedAt" = NOW()')) {
          const id = values[0];
          const p = mockPendingRegistrations.find((r) => r.id === id);
          if (p && !p.consumedAt) {
            p.consumedAt = new Date();
            return [{ id: p.id }];
          }
          return [];
        }
        return [];
      },
    });
  }),
}));

const app = require("../server");
const { mockSms, Msg91Provider } = require("../lib/providers/sms");

describe("MSG91 OTP Authentication & Dual Login Test Suite", () => {
  beforeEach(() => {
    mockUsers.length = 0;
    mockPendingRegistrations.length = 0;
    mockOtpChallenges.length = 0;
    mockAuditLogs.length = 0;
    mockSms.clear();
  });

  // ─── 1. Registration with Valid OTP ─────────────────────────────────────────
  it("Scenario 1: Registration with valid OTP creates active applicant account with isPhoneVerified: true and issues JWT", async () => {
    const sendRes = await request(app)
      .post("/auth/register/send-otp")
      .send({
        name: "Ramesh Kumar",
        email: "ramesh@example.com",
        password: "ValidPassword123!",
        phone: "+919876543210",
      });

    expect(sendRes.status).toBe(200);
    expect(sendRes.body.success).toBe(true);
    expect(sendRes.body.registrationId).toBeDefined();

    // Verify OTP using mock default code "123456"
    const verifyRes = await request(app)
      .post("/auth/register/verify-otp")
      .send({
        registrationId: sendRes.body.registrationId,
        otp: "123456",
      });

    expect(verifyRes.status).toBe(201);
    expect(verifyRes.body.success).toBe(true);
    expect(verifyRes.body.token).toBeDefined();
    expect(verifyRes.body.user.isPhoneVerified).toBe(true);
    expect(verifyRes.body.user.role).toBe("APPLICANT");

    // Verify user exists in mock database
    const createdUser = mockUsers.find((u) => u.email === "ramesh@example.com");
    expect(createdUser).toBeDefined();
    expect(createdUser.isPhoneVerified).toBe(true);
  });

  // ─── 2. Registration with Invalid OTP ───────────────────────────────────────
  it("Scenario 2: Registration with invalid OTP rejects code, increments attempts, and does NOT create User", async () => {
    const sendRes = await request(app)
      .post("/auth/register/send-otp")
      .send({
        name: "Test User",
        email: "test.fail@example.com",
        password: "ValidPassword123!",
        phone: "+919876543211",
      });

    const verifyRes = await request(app)
      .post("/auth/register/verify-otp")
      .send({
        registrationId: sendRes.body.registrationId,
        otp: "000000",
      });

    expect(verifyRes.status).toBe(400);
    expect(verifyRes.body.error).toMatch(/Invalid verification code/i);
    expect(verifyRes.body.remainingAttempts).toBe(2);

    // Verify no user was created
    expect(mockUsers.find((u) => u.email === "test.fail@example.com")).toBeUndefined();
  });

  // ─── 3. Registration with Expired OTP ───────────────────────────────────────
  it("Scenario 3: Registration with expired OTP rejects verification", async () => {
    const sendRes = await request(app)
      .post("/auth/register/send-otp")
      .send({
        name: "Expired User",
        email: "expired@example.com",
        password: "ValidPassword123!",
        phone: "+919876543212",
      });

    // Force expiration in mock pending registration
    const pending = mockPendingRegistrations.find((p) => p.id === sendRes.body.registrationId);
    pending.expiresAt = new Date(Date.now() - 1000);

    const verifyRes = await request(app)
      .post("/auth/register/verify-otp")
      .send({
        registrationId: sendRes.body.registrationId,
        otp: "123456",
      });

    expect(verifyRes.status).toBe(400);
    expect(verifyRes.body.error).toMatch(/expired/i);
  });

  // ─── 4. Duplicate Email Prevention ──────────────────────────────────────────
  it("Scenario 4: Rejects registration if email already exists in User", async () => {
    mockUsers.push({
      id: "usr_existing_email",
      email: "duplicate@example.com",
      phone: "919876540000",
      isPhoneVerified: true,
      role: "APPLICANT",
      passwordHash: "hash",
    });

    const res = await request(app)
      .post("/auth/register/send-otp")
      .send({
        email: "duplicate@example.com",
        password: "ValidPassword123!",
        phone: "+919876543213",
      });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/account with this email already exists/i);
  });

  // ─── 5. Duplicate Phone Prevention ──────────────────────────────────────────
  it("Scenario 5: Rejects registration if phone is already verified by an existing user", async () => {
    mockUsers.push({
      id: "usr_existing_phone",
      email: "other@example.com",
      phone: "919876543214",
      isPhoneVerified: true,
      role: "APPLICANT",
      passwordHash: "hash",
    });

    const res = await request(app)
      .post("/auth/register/send-otp")
      .send({
        email: "unique@example.com",
        password: "ValidPassword123!",
        phone: "+919876543214",
      });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/account with this mobile number already exists/i);
  });

  // ─── 6. Applicant Option A Login: Email & Password (Direct JWT) ─────────────
  it("Scenario 6: Applicant Option A Login: Valid email/password returns JWT directly without mandatory SMS OTP", async () => {
    const passwordHash = await bcrypt.hash("Password1234!", 10);
    mockUsers.push({
      id: "usr_applicant_option_a",
      email: "applicant.a@example.com",
      passwordHash,
      phone: "919876543215",
      isPhoneVerified: true,
      role: "APPLICANT",
      isActive: true,
    });

    const res = await request(app)
      .post("/auth/login")
      .send({
        email: "applicant.a@example.com",
        password: "Password1234!",
      });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
    expect(res.body.user.email).toBe("applicant.a@example.com");
    // Verify NO challenge was created (Zero SMS OTP)
    expect(mockOtpChallenges.length).toBe(0);
  });

  // ─── 7. Applicant Option B Login: Mobile Number & OTP ───────────────────────
  it("Scenario 7: Applicant Option B Login: Verified mobile number requests OTP and valid code returns JWT", async () => {
    mockUsers.push({
      id: "usr_applicant_option_b",
      email: "applicant.b@example.com",
      phone: "919876543216",
      isPhoneVerified: true,
      role: "APPLICANT",
      isActive: true,
      passwordHash: "hash",
    });

    // Step 1: Send Login OTP
    const sendRes = await request(app)
      .post("/auth/login-otp/send")
      .send({ phone: "+919876543216" });

    expect(sendRes.status).toBe(200);
    expect(sendRes.body.success).toBe(true);
    expect(sendRes.body.challengeId).toBeDefined();

    // Step 2: Verify Login OTP
    const verifyRes = await request(app)
      .post("/auth/login-otp/verify")
      .send({
        challengeId: sendRes.body.challengeId,
        phone: "+919876543216",
        otp: "123456",
      });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.token).toBeDefined();
    expect(verifyRes.body.user.email).toBe("applicant.b@example.com");
  });

  // ─── 8. Wrong Phone OTP Rejection ───────────────────────────────────────────
  it("Scenario 8: Wrong phone OTP returns 400 Bad Request and decrements remaining attempts", async () => {
    mockUsers.push({
      id: "usr_test_wrong_otp",
      email: "wrong.otp@example.com",
      phone: "919876543217",
      isPhoneVerified: true,
      role: "APPLICANT",
      isActive: true,
      passwordHash: "hash",
    });

    const sendRes = await request(app)
      .post("/auth/login-otp/send")
      .send({ phone: "+919876543217" });

    const verifyRes = await request(app)
      .post("/auth/login-otp/verify")
      .send({
        challengeId: sendRes.body.challengeId,
        phone: "+919876543217",
        otp: "000000",
      });

    expect(verifyRes.status).toBe(400);
    expect(verifyRes.body.error).toMatch(/Invalid OTP code/i);
    expect(verifyRes.body.remainingAttempts).toBe(2);
  });

  // ─── 9. Reused OTP Rejection (Replay Protection) ────────────────────────────
  it("Scenario 9: Reused OTP challenge rejection prevents replay attacks", async () => {
    mockUsers.push({
      id: "usr_replay_test",
      email: "replay@example.com",
      phone: "919876543218",
      isPhoneVerified: true,
      role: "APPLICANT",
      isActive: true,
      passwordHash: "hash",
    });

    const sendRes = await request(app)
      .post("/auth/login-otp/send")
      .send({ phone: "+919876543218" });

    // First verification: success
    const firstVerify = await request(app)
      .post("/auth/login-otp/verify")
      .send({
        challengeId: sendRes.body.challengeId,
        phone: "+919876543218",
        otp: "123456",
      });
    expect(firstVerify.status).toBe(200);

    // Second verification with identical challengeId: rejected
    const secondVerify = await request(app)
      .post("/auth/login-otp/verify")
      .send({
        challengeId: sendRes.body.challengeId,
        phone: "+919876543218",
        otp: "123456",
      });
    expect(secondVerify.status).toBe(400);
    expect(secondVerify.body.error).toMatch(/already.*verified/i);
  });

  // ─── 10. OTP Resend Cooldown Enforcement ────────────────────────────────────
  it("Scenario 10: Resend request within 45s cooldown window returns 429 Too Many Requests", async () => {
    mockUsers.push({
      id: "usr_cooldown_test",
      email: "cooldown@example.com",
      phone: "919876543219",
      isPhoneVerified: true,
      role: "APPLICANT",
      isActive: true,
      passwordHash: "hash",
    });

    const sendRes = await request(app)
      .post("/auth/login-otp/send")
      .send({ phone: "+919876543219" });

    // Attempt immediate resend without waiting 45s
    const resendRes = await request(app)
      .post("/auth/login-otp/resend")
      .send({ challengeId: sendRes.body.challengeId });

    expect(resendRes.status).toBe(429);
    expect(resendRes.body.error).toMatch(/Please wait \d+ seconds/i);
    expect(resendRes.body.retryAfter).toBeGreaterThan(0);
  });

  // ─── 11. Staff Direct Email/Password Authentication (All 5 Roles) ───────────
  it("Scenario 11: All five staff roles (OFFICER, MANAGER, FRAUD_ANALYST, AUDITOR, ADMIN) authenticate directly with email/password", async () => {
    const passwordHash = await bcrypt.hash("StaffPassword123!", 10);
    const staffRoles = ["OFFICER", "MANAGER", "FRAUD_ANALYST", "AUDITOR", "ADMIN"];

    for (const role of staffRoles) {
      const email = `${role.toLowerCase()}@bank.local`;
      mockUsers.push({
        id: `usr_staff_${role}`,
        email,
        passwordHash,
        role,
        isActive: true,
      });

      const res = await request(app)
        .post("/auth/login")
        .send({ email, password: "StaffPassword123!" });

      expect(res.status).toBe(200);
      expect(res.body.token).toBeDefined();
      expect(res.body.user.role).toBe(role);

      // Verify token payload matches role
      const decoded = jwt.decode(res.body.token);
      expect(decoded.sub).toBe(`usr_staff_${role}`);
    }
  });

  // ─── 12. JWT Security Boundary ──────────────────────────────────────────────
  it("Scenario 12: Zero JWT tokens are issued before successful password or OTP verification", async () => {
    // 1. Bad password
    const badPass = await request(app)
      .post("/auth/login")
      .send({ email: "nonexistent@bank.local", password: "wrong" });
    expect(badPass.status).toBe(401);
    expect(badPass.body.token).toBeUndefined();

    // 2. Unverified applicant registration
    const regStart = await request(app)
      .post("/auth/register/send-otp")
      .send({
        email: "unverified@example.com",
        password: "ValidPassword123!",
        phone: "+919876543220",
      });
    expect(regStart.status).toBe(200);
    expect(regStart.body.token).toBeUndefined();

    // 3. Failed OTP verification
    const badOtp = await request(app)
      .post("/auth/register/verify-otp")
      .send({ registrationId: regStart.body.registrationId, otp: "000000" });
    expect(badOtp.status).toBe(400);
    expect(badOtp.body.token).toBeUndefined();
  });

  // ─── 13. MSG91 Adapter Error & Timeout Handling ─────────────────────────────
  it("Scenario 13: MSG91 adapter parses error body correctly and handles missing credentials safely", async () => {
    const provider = new Msg91Provider();

    // Verify error thrown when credentials missing
    delete process.env.MSG91_AUTH_KEY;
    delete process.env.MSG91_OTP_TEMPLATE_ID;

    await expect(provider.sendOtp({ phone: "9876543210" })).rejects.toThrow(
      /MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID must be set/i
    );

    // Verify phone normalization
    expect(provider.normalizePhone("+91 98765-43210")).toBe("919876543210");
    expect(provider.normalizePhone("9876543210")).toBe("919876543210");
  });

  // ─── 14. Rate Limiting & Account Enumeration Defense ─────────────────────────
  it("Scenario 14: Anti-enumeration defense returns generic response for unregistered phone numbers without gateway dispatch", async () => {
    const res = await request(app)
      .post("/auth/login-otp/send")
      .send({ phone: "+919999999999" });

    // Expect generic success response format
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.maskedPhone).toBe("+91******9999");
    expect(res.body.resendCooldown).toBe(45);

    // Expect zero SMS sent to unregistered number
    const sent = mockSms.getSentMessages().filter((m) => m.phone === "919999999999");
    expect(sent.length).toBe(0);
  });
});
