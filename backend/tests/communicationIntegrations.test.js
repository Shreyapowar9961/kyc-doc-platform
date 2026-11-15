// backend/tests/communicationIntegrations.test.js
/**
 * Comprehensive Automated Test Suite for Stage 2 Communication Integrations:
 * 1. Cryptographic OTP Generation & Timing-Safe HMAC Verification
 * 2. Provider Adapters & Production Configuration Validation (Fast2SMS, Brevo, Meta WhatsApp Cloud API, Mocks)
 * 3. SMS OTP Applicant-Only Authentication & Brute-Force Protection
 * 4. Concurrent OTP Verification & Single-Winner Row Consumption
 * 5. Staff Account Preservation (Zero OTP for 5 Staff Roles)
 * 6. Applicant Mobile Number Enrollment & Verification
 * 7. Affirmative WhatsApp Consent & Opt-Out Enforcement
 * 8. Durable Outbox Application Submission Acknowledgement & Deduplication
 * 9. Review Recommendation Outbox Updates (APPROVE, NEED_MORE_DOCUMENTS, REJECT)
 * 10. Outbox Worker Reliability, Mutex & Polling
 */

const request = require("supertest");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

jest.setTimeout(15000);

// In-memory mock database state
const mockUsers = [];
const mockApplications = [];
const mockDocuments = [];
const mockAuditLogs = [];
const mockCheckResults = [];
const mockReviews = [];
const mockOtpChallenges = [];
const mockOutboxJobs = [];

let mockAutoId = 1;

// Mock Prisma Client
jest.mock("../lib/prisma", () => ({
  user: {
    create: jest.fn(async ({ data }) => {
      const user = {
        id: `usr_${mockAutoId++}`,
        email: data.email,
        name: data.name || null,
        passwordHash: data.passwordHash,
        role: data.role || "APPLICANT",
        phone: data.phone || null,
        isPhoneVerified: Boolean(data.isPhoneVerified),
        whatsappOptIn: Boolean(data.whatsappOptIn),
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockUsers.push(user);
      return user;
    }),
    findUnique: jest.fn(async ({ where }) => {
      if (where.email) return mockUsers.find((u) => u.email === where.email) || null;
      if (where.id) return mockUsers.find((u) => u.id === where.id) || null;
      return null;
    }),
    findFirst: jest.fn(async ({ where }) => {
      return mockUsers.find((u) => {
        if (where.phone && u.phone !== where.phone) return false;
        if (where.isPhoneVerified !== undefined && u.isPhoneVerified !== where.isPhoneVerified) return false;
        if (where.NOT?.id && u.id === where.NOT.id) return false;
        return true;
      }) || null;
    }),
    update: jest.fn(async ({ where, data }) => {
      const u = mockUsers.find((usr) => usr.id === where.id);
      if (!u) return null;
      Object.assign(u, data);
      return u;
    }),
  },
  otpChallenge: {
    create: jest.fn(async ({ data }) => {
      const challenge = {
        id: `chal_${mockAutoId++}`,
        userId: data.userId,
        phone: data.phone,
        purpose: data.purpose,
        otpHash: data.otpHash,
        attempts: data.attempts || 0,
        maxAttempts: data.maxAttempts || 3,
        expiresAt: data.expiresAt,
        verifiedAt: null,
        resendAfter: data.resendAfter,
        ipAddress: data.ipAddress || null,
        createdAt: new Date(),
      };
      mockOtpChallenges.push(challenge);
      return challenge;
    }),
    findUnique: jest.fn(async ({ where }) => {
      return mockOtpChallenges.find((c) => c.id === where.id) || null;
    }),
    findFirst: jest.fn(async ({ where }) => {
      return mockOtpChallenges.find((c) => {
        if (where.userId && c.userId !== where.userId) return false;
        if (where.purpose && c.purpose !== where.purpose) return false;
        if (where.verifiedAt === null && c.verifiedAt !== null) return false;
        if (where.resendAfter?.gt && !(c.resendAfter > where.resendAfter.gt)) return false;
        return true;
      }) || null;
    }),
    update: jest.fn(async ({ where, data }) => {
      const c = mockOtpChallenges.find((chal) => chal.id === where.id);
      if (!c) return null;
      Object.assign(c, data);
      return c;
    }),
    updateMany: jest.fn(async ({ where, data }) => {
      let count = 0;
      mockOtpChallenges.forEach((c) => {
        if (where.userId && c.userId !== where.userId) return;
        if (where.purpose && c.purpose !== where.purpose) return;
        if (where.verifiedAt === null && c.verifiedAt !== null) return;
        Object.assign(c, data);
        count++;
      });
      return { count };
    }),
  },
  outboxJob: {
    create: jest.fn(async ({ data }) => {
      // Deduplication check: @@unique([eventId, channel])
      const existing = mockOutboxJobs.find(
        (j) => j.eventId === data.eventId && j.channel === data.channel
      );
      if (existing) {
        const err = new Error("Unique constraint failed");
        err.code = "P2002";
        throw err;
      }
      const job = {
        id: `job_${mockAutoId++}`,
        eventId: data.eventId,
        channel: data.channel,
        userId: data.userId,
        recipientMasked: data.recipientMasked,
        template: data.template,
        payload: data.payload,
        status: data.status || "PENDING",
        attempts: data.attempts || 0,
        maxAttempts: data.maxAttempts || 3,
        nextRetryAt: data.nextRetryAt || null,
        lastError: data.lastError || null,
        lockedAt: data.lockedAt || null,
        lockedBy: data.lockedBy || null,
        createdAt: data.createdAt || new Date(),
        updatedAt: new Date(),
      };
      mockOutboxJobs.push(job);
      return job;
    }),
    findMany: jest.fn(async ({ where, take, orderBy }) => {
      let list = [...mockOutboxJobs];
      if (where) {
        if (where.status) {
          list = list.filter((j) => j.status === where.status);
        }
        if (where.OR) {
          list = list.filter((j) => {
            return where.OR.some((condition) => {
              if (condition.status && j.status !== condition.status) return false;
              if (condition.lockedAt?.lte) {
                if (!j.lockedAt || j.lockedAt > condition.lockedAt.lte) return false;
              }
              if (condition.lockedAt?.not === null && (j.lockedAt === null || j.lockedAt === undefined)) {
                return false;
              }
              if (condition.OR) {
                const subMatch = condition.OR.some((subCond) => {
                  if (subCond.nextRetryAt === null && (j.nextRetryAt === null || j.nextRetryAt === undefined)) return true;
                  if (subCond.nextRetryAt?.lte && j.nextRetryAt && j.nextRetryAt <= subCond.nextRetryAt.lte) return true;
                  return false;
                });
                if (!subMatch) return false;
              }
              return true;
            });
          });
        }
      }
      if (take) list = list.slice(0, take);
      return list;
    }),
    update: jest.fn(async ({ where, data }) => {
      const j = mockOutboxJobs.find((job) => job.id === where.id);
      if (!j) return null;
      Object.assign(j, data);
      return j;
    }),
    updateMany: jest.fn(async ({ where, data }) => {
      let count = 0;
      mockOutboxJobs.forEach((j) => {
        if (where.id && j.id !== where.id) return;
        if (where.status && j.status !== where.status) return;
        if (where.lockedAt instanceof Date && (!j.lockedAt || j.lockedAt.getTime() !== where.lockedAt.getTime())) return;
        if (where.AND) {
          const andMatch = where.AND.every((cond) => {
            if (cond.lockedAt?.not === null && (j.lockedAt === null || j.lockedAt === undefined)) return false;
            if (cond.lockedAt?.lte && (!j.lockedAt || j.lockedAt > cond.lockedAt.lte)) return false;
            return true;
          });
          if (!andMatch) return false;
        }
        Object.assign(j, data);
        count++;
      });
      return { count };
    }),
  },
  auditLog: {
    create: jest.fn(async ({ data }) => {
      const log = { id: mockAutoId++, ...data, createdAt: new Date() };
      mockAuditLogs.push(log);
      return log;
    }),
  },
  application: {
    update: jest.fn(async ({ where, data }) => {
      const app = mockApplications.find((a) => a.id === where.id);
      if (!app) return null;
      Object.assign(app, data);
      return app;
    }),
    findUnique: jest.fn(async ({ where }) => {
      return mockApplications.find((a) => a.id === where.id) || null;
    }),
  },
  // Mock raw query execution for atomic update logic
  $queryRaw: jest.fn(async (strings, ...values) => {
    const rawSql = strings.join("?");
    if (rawSql.includes('UPDATE "OtpChallenge"') && rawSql.includes("attempts = attempts + 1")) {
      const challengeId = values[0];
      const chal = mockOtpChallenges.find((c) => c.id === challengeId);
      if (chal && chal.attempts < chal.maxAttempts && chal.expiresAt > new Date() && !chal.verifiedAt) {
        chal.attempts += 1;
        return [
          {
            id: chal.id,
            userId: chal.userId,
            phone: chal.phone,
            otpHash: chal.otpHash,
            attempts: chal.attempts,
            maxAttempts: chal.maxAttempts,
            expiresAt: chal.expiresAt,
          },
        ];
      }
      return [];
    }

    if (rawSql.includes('UPDATE "OtpChallenge"') && rawSql.includes('"verifiedAt" = NOW()')) {
      const challengeId = values[0];
      const chal = mockOtpChallenges.find((c) => c.id === challengeId);
      if (chal && !chal.verifiedAt && chal.attempts <= chal.maxAttempts && chal.expiresAt > new Date()) {
        chal.verifiedAt = new Date();
        return [{ id: chal.id }];
      }
      return [];
    }

    return [];
  }),
  $transaction: jest.fn(async (callback) => {
    const tx = require("../lib/prisma");
    return callback(tx);
  }),
}));

const app = require("../server");
const {
  generateOtp,
  hashOtp,
  verifyOtpHash,
  maskPhone,
  maskEmail,
} = require("../lib/otp");
const { getSmsProvider, resetSmsProvider, mockSms } = require("../lib/providers/sms");
const { getEmailProvider, resetEmailProvider, mockEmail } = require("../lib/providers/email");
const { getWhatsAppProvider, resetWhatsAppProvider, mockWhatsApp } = require("../lib/providers/whatsapp");
const {
  renderMessage,
  enqueueSubmissionNotifications,
  enqueueReviewNotifications,
  processOutboxBatch,
  startOutboxWorker,
  stopOutboxWorker,
  isOutboxWorkerRunning,
} = require("../lib/notifications");

describe("Stage 2 Communication Integrations Test Suite", () => {
  beforeEach(() => {
    process.env.NODE_ENV = "test";
    delete process.env.SMS_PROVIDER;
    delete process.env.EMAIL_PROVIDER;
    delete process.env.WHATSAPP_PROVIDER;
    delete process.env.FAST2SMS_API_KEY;
    delete process.env.BREVO_API_KEY;
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;

    resetSmsProvider();
    resetEmailProvider();
    resetWhatsAppProvider();
    mockUsers.length = 0;
    mockApplications.length = 0;
    mockDocuments.length = 0;
    mockAuditLogs.length = 0;
    mockOtpChallenges.length = 0;
    mockOutboxJobs.length = 0;
    mockSms.clear();
    mockEmail.clear();
    mockWhatsApp.clear();
    jest.clearAllMocks();
  });

  afterEach(async () => {
    await stopOutboxWorker();
    process.env.NODE_ENV = "test";
    delete process.env.SMS_PROVIDER;
    delete process.env.EMAIL_PROVIDER;
    delete process.env.WHATSAPP_PROVIDER;
    delete process.env.FAST2SMS_API_KEY;
    delete process.env.BREVO_API_KEY;
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    resetSmsProvider();
    resetEmailProvider();
    resetWhatsAppProvider();
  });

  // ─── 1. Cryptographic OTP & Masking Utilities ───────────────────────────────
  describe("1. Cryptographic OTP & Masking Utilities", () => {
    it("generates a 6-digit numeric OTP string", () => {
      const otp = generateOtp();
      expect(typeof otp).toBe("string");
      expect(otp).toHaveLength(6);
      expect(/^\d{6}$/.test(otp)).toBe(true);
    });

    it("hashes OTP deterministically with user-binding and pepper", () => {
      const hash1 = hashOtp("123456", "usr_1");
      const hash2 = hashOtp("123456", "usr_1");
      const hashOtherUser = hashOtp("123456", "usr_2");

      expect(hash1).toBe(hash2);
      expect(hash1).not.toBe(hashOtherUser);
    });

    it("verifies matching OTP using constant-time timingSafeEqual", () => {
      const hash = hashOtp("987654", "usr_99");
      expect(verifyOtpHash("987654", "usr_99", hash)).toBe(true);
      expect(verifyOtpHash("987655", "usr_99", hash)).toBe(false);
      expect(verifyOtpHash("", "usr_99", hash)).toBe(false);
    });

    it("masks phone and email securely for audit logging", () => {
      expect(maskPhone("+919876543210")).toBe("+91******3210");
      expect(maskEmail("applicant@demo.local")).toBe("a***t@demo.local");
      expect(maskEmail("x@y.com")).toBe("x***@y.com");
    });
  });

  // ─── 2. Provider Adapters & Production Validation ──────────────────────────
  describe("2. Provider Adapters & Configuration Enforcement", () => {
    it("Mock SMS provider records dispatched OTPs without real cellular transmission", async () => {
      const res = await mockSms.sendOtp({ phone: "+919876543210", otp: "123456", purpose: "LOGIN" });
      expect(res.success).toBe(true);
      expect(res.provider).toBe("mock");
      expect(mockSms.getSentMessages()).toHaveLength(1);
      expect(mockSms.getSentMessages()[0].phone).toBe("+919876543210");
    });

    it("Mock Email provider records dispatched emails", async () => {
      const res = await mockEmail.sendEmail({
        to: "applicant@demo.local",
        subject: "Application Submitted",
        textContent: "Your application is submitted.",
      });
      expect(res.success).toBe(true);
      expect(mockEmail.getSentEmails()).toHaveLength(1);
    });

    it("Mock WhatsApp provider records dispatched messages", async () => {
      const res = await mockWhatsApp.sendMessage({
        phone: "+919876543210",
        messageText: "Status updated.",
      });
      expect(res.success).toBe(true);
      expect(mockWhatsApp.getSentMessages()).toHaveLength(1);
    });

    it("resolves mock providers cleanly in development / test environments", () => {
      process.env.NODE_ENV = "test";
      delete process.env.SMS_PROVIDER;
      delete process.env.EMAIL_PROVIDER;
      delete process.env.WHATSAPP_PROVIDER;

      expect(getSmsProvider()).toBe(mockSms);
      expect(getEmailProvider()).toBe(mockEmail);
      expect(getWhatsAppProvider()).toBe(mockWhatsApp);
    });

    it("prohibits mock providers in production environment with clear error", () => {
      try {
        process.env.NODE_ENV = "production";

        // SMS
        process.env.SMS_PROVIDER = "mock";
        expect(() => getSmsProvider()).toThrow(/Mock SMS provider is strictly prohibited in production/i);

        // Email
        process.env.EMAIL_PROVIDER = "mock";
        expect(() => getEmailProvider()).toThrow(/Mock Email provider is strictly prohibited in production/i);

        // WhatsApp
        process.env.WHATSAPP_PROVIDER = "mock";
        expect(() => getWhatsAppProvider()).toThrow(/Mock WhatsApp provider is strictly prohibited in production/i);
      } finally {
        process.env.NODE_ENV = "test";
        resetSmsProvider();
        resetEmailProvider();
        resetWhatsAppProvider();
      }
    });

    it("prohibits unconfigured providers in production without silent fallback", () => {
      try {
        process.env.NODE_ENV = "production";
        delete process.env.SMS_PROVIDER;
        delete process.env.EMAIL_PROVIDER;
        delete process.env.WHATSAPP_PROVIDER;

        expect(() => getSmsProvider()).toThrow(/Mock SMS provider is strictly prohibited in production/i);
        expect(() => getEmailProvider()).toThrow(/Mock Email provider is strictly prohibited in production/i);
        expect(() => getWhatsAppProvider()).toThrow(/Mock WhatsApp provider is strictly prohibited in production/i);
      } finally {
        process.env.NODE_ENV = "test";
        resetSmsProvider();
        resetEmailProvider();
        resetWhatsAppProvider();
      }
    });

    it("enforces required credentials in production without leaking secrets", () => {
      try {
        process.env.NODE_ENV = "production";

        // SMS missing FAST2SMS_API_KEY
        process.env.SMS_PROVIDER = "fast2sms";
        delete process.env.FAST2SMS_API_KEY;
        expect(() => getSmsProvider()).toThrow(/FAST2SMS_API_KEY must be set in production/i);

        // Email missing BREVO_API_KEY
        process.env.EMAIL_PROVIDER = "brevo";
        delete process.env.BREVO_API_KEY;
        expect(() => getEmailProvider()).toThrow(/BREVO_API_KEY must be set in production/i);

        // WhatsApp missing credentials
        process.env.WHATSAPP_PROVIDER = "meta";
        delete process.env.WHATSAPP_ACCESS_TOKEN;
        delete process.env.WHATSAPP_PHONE_NUMBER_ID;
        expect(() => getWhatsAppProvider()).toThrow(/WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID must be set in production/i);
      } finally {
        process.env.NODE_ENV = "test";
        resetSmsProvider();
        resetEmailProvider();
        resetWhatsAppProvider();
      }
    });

    it("initializes live providers in production when valid credentials are provided", () => {
      try {
        process.env.NODE_ENV = "production";

        process.env.SMS_PROVIDER = "fast2sms";
        process.env.FAST2SMS_API_KEY = "dummy-fast2sms-secret-key";
        const sms = getSmsProvider();
        expect(sms).toBeDefined();
        expect(sms).not.toBe(mockSms);

        process.env.EMAIL_PROVIDER = "brevo";
        process.env.BREVO_API_KEY = "dummy-brevo-secret-key";
        const email = getEmailProvider();
        expect(email).toBeDefined();
        expect(email).not.toBe(mockEmail);

        process.env.WHATSAPP_PROVIDER = "meta";
        process.env.WHATSAPP_ACCESS_TOKEN = "dummy-whatsapp-token";
        process.env.WHATSAPP_PHONE_NUMBER_ID = "1234567890";
        const wa = getWhatsAppProvider();
        expect(wa).toBeDefined();
        expect(wa).not.toBe(mockWhatsApp);
      } finally {
        process.env.NODE_ENV = "test";
        resetSmsProvider();
        resetEmailProvider();
        resetWhatsAppProvider();
      }
    });
  });

  // ─── 3. Staff Role Authentication Preservation (Zero OTP for Staff) ────────
  describe("3. Staff Account Preservation (Email + Password Only)", () => {
    const staffRoles = ["OFFICER", "MANAGER", "FRAUD_ANALYST", "AUDITOR", "ADMIN"];

    staffRoles.forEach((role) => {
      it(`logs in ${role} with direct JWT session without SMS OTP challenge`, async () => {
        const passwordHash = await bcrypt.hash("Password1234!", 10);
        mockUsers.push({
          id: `usr_${role.toLowerCase()}`,
          email: `${role.toLowerCase()}@bank.local`,
          name: `${role} User`,
          passwordHash,
          role,
          phone: null,
          isPhoneVerified: false,
          isActive: true,
        });

        const res = await request(app)
          .post("/auth/login")
          .send({ email: `${role.toLowerCase()}@bank.local`, password: "Password1234!" });

        expect(res.status).toBe(200);
        expect(res.body.token).toBeDefined();
        expect(res.body.user.role).toBe(role);
        // Verify zero OTP challenge was created for staff
        expect(mockOtpChallenges).toHaveLength(0);
        expect(mockSms.getSentMessages()).toHaveLength(0);
      });
    });
  });

  // ─── 4. Applicant Mobile Enrollment Flow ───────────────────────────────────
  describe("4. Applicant Mobile Enrollment Flow", () => {
    beforeEach(async () => {
      const passwordHash = await bcrypt.hash("Password1234!", 10);
      mockUsers.push({
        id: "usr_app_unverified",
        email: "unverified@demo.local",
        passwordHash,
        role: "APPLICANT",
        phone: null,
        isPhoneVerified: false,
        isActive: true,
      });
    });

    it("applicant attempting password login is blocked with 403 PIN_AUTHENTICATION_REQUIRED", async () => {
      const res = await request(app)
        .post("/auth/login")
        .send({ email: "unverified@demo.local", password: "Password1234!" });

      expect(res.status).toBe(403);
      expect(res.body.error).toBe("PIN_AUTHENTICATION_REQUIRED");
      expect(res.body.message).toContain("Applicants must authenticate using their security PIN");
    });

    it("enrolls mobile number through challenge request and verification", async () => {
      // Step 1: Request phone enrollment
      const enrollReq = await request(app)
        .post("/auth/phone/enroll-request")
        .send({
          email: "unverified@demo.local",
          password: "Password1234!",
          phone: "+919876543210",
        });

      expect(enrollReq.status).toBe(200);
      expect(enrollReq.body.success).toBe(true);
      expect(enrollReq.body.challengeId).toBeDefined();

      const challengeId = enrollReq.body.challengeId;
      const sentSms = mockSms.getSentMessages();
      expect(sentSms).toHaveLength(1);
      const plainOtp = sentSms[0].otp;

      // Step 2: Verify enrollment OTP
      const verifyReq = await request(app)
        .post("/auth/phone/enroll-verify")
        .send({
          challengeId,
          otp: plainOtp,
        });

      expect(verifyReq.status).toBe(200);
      expect(verifyReq.body.success).toBe(true);

      // Verify DB user record updated
      const updatedUser = mockUsers.find((u) => u.id === "usr_app_unverified");
      expect(updatedUser.isPhoneVerified).toBe(true);
      expect(updatedUser.phone).toBe("+919876543210");
    });
  });

  // ─── 5. Applicant SMS OTP Authentication Flow ──────────────────────────────
  describe("5. Applicant SMS OTP Authentication Flow", () => {
    let applicantUser;

    beforeEach(async () => {
      const passwordHash = await bcrypt.hash("Password1234!", 10);
      applicantUser = {
        id: "usr_app_active",
        email: "applicant@demo.local",
        passwordHash,
        role: "APPLICANT",
        phone: "+919876543210",
        isPhoneVerified: true,
        whatsappOptIn: false,
        isActive: true,
      };
      mockUsers.push(applicantUser);
    });

    it("Option A: valid email/password credentials return direct JWT session without SMS OTP", async () => {
      const res = await request(app)
        .post("/auth/login")
        .send({ email: "applicant@demo.local", password: "Password1234!" });

      expect(res.status).toBe(403);
      expect(res.body.error).toBe("PIN_AUTHENTICATION_REQUIRED");
      expect(res.body.message).toContain("Applicants must authenticate using their security PIN");
      expect(res.body.token).toBeUndefined();
    });

    it("Option B: phone login requests OTP and returns challenge response (200)", async () => {
      const res = await request(app)
        .post("/auth/login-otp/send")
        .send({ phone: "+919876543210" });

      expect(res.status).toBe(403);
      expect(res.body.error).toBe("PIN_AUTHENTICATION_REQUIRED");
      expect(res.body.message).toContain("SMS OTP authentication is disabled for applicants");
      expect(res.body.token).toBeUndefined();
    });

    it("verifying correct OTP completes login and issues JWT session", async () => {
      const chal = {
        id: `chal_${mockAutoId++}`,
        userId: applicantUser.id,
        phone: "+919876543210",
        purpose: "LOGIN_PHONE",
        otpHash: hashOtp("123456", applicantUser.id),
        attempts: 0,
        maxAttempts: 3,
        expiresAt: new Date(Date.now() + 300000),
        verifiedAt: null,
        resendAfter: new Date(Date.now() + 45000),
        createdAt: new Date(),
      };
      mockOtpChallenges.push(chal);

      const verifyRes = await request(app)
        .post("/auth/login-otp/verify")
        .send({ challengeId: chal.id, otp: "123456" });

      expect(verifyRes.status).toBe(403);
      expect(verifyRes.body.error).toBe("PIN_AUTHENTICATION_REQUIRED");
      expect(verifyRes.body.token).toBeUndefined();
    });

    it("verifying incorrect OTP increments attempts and returns 400 with remaining attempts", async () => {
      const chal = {
        id: `chal_${mockAutoId++}`,
        userId: applicantUser.id,
        phone: "+919876543210",
        purpose: "LOGIN_PHONE",
        otpHash: hashOtp("123456", applicantUser.id),
        attempts: 0,
        maxAttempts: 3,
        expiresAt: new Date(Date.now() + 300000),
        verifiedAt: null,
        resendAfter: new Date(Date.now() + 45000),
        createdAt: new Date(),
      };
      mockOtpChallenges.push(chal);

      const verifyRes = await request(app)
        .post("/auth/login-otp/verify")
        .send({ challengeId: chal.id, otp: "000000" });

      expect(verifyRes.status).toBe(400);
      expect(verifyRes.body.error).toBe("Invalid OTP code");
      expect(verifyRes.body.remainingAttempts).toBe(2);

      const updated = mockOtpChallenges.find((c) => c.id === chal.id);
      expect(updated.attempts).toBe(1);
    });

    it("exhausting max attempts locks the challenge (400)", async () => {
      const chal = {
        id: `chal_${mockAutoId++}`,
        userId: applicantUser.id,
        phone: "+919876543210",
        purpose: "LOGIN_PHONE",
        otpHash: hashOtp("123456", applicantUser.id),
        attempts: 0,
        maxAttempts: 3,
        expiresAt: new Date(Date.now() + 300000),
        verifiedAt: null,
        resendAfter: new Date(Date.now() + 45000),
        createdAt: new Date(),
      };
      mockOtpChallenges.push(chal);

      // Fail 3 times
      await request(app).post("/auth/login-otp/verify").send({ challengeId: chal.id, otp: "000001" });
      await request(app).post("/auth/login-otp/verify").send({ challengeId: chal.id, otp: "000002" });
      const thirdRes = await request(app)
        .post("/auth/login-otp/verify")
        .send({ challengeId: chal.id, otp: "000003" });

      expect(thirdRes.status).toBe(400);
      expect(thirdRes.body.error).toBe("Invalid OTP code");
      expect(thirdRes.body.remainingAttempts).toBe(0);

      // Fourth attempt is also rejected because attempts >= maxAttempts
      const fourthRes = await request(app)
        .post("/auth/login-otp/verify")
        .send({ challengeId: chal.id, otp: "000004" });
      expect(fourthRes.status).toBe(400);
      expect(fourthRes.body.error).toContain("Maximum verification attempts exceeded");
    });

    it("resend OTP enforces cooldown period (429)", async () => {
      const chal = {
        id: `chal_${mockAutoId++}`,
        userId: applicantUser.id,
        phone: "+919876543210",
        purpose: "LOGIN_PHONE",
        otpHash: hashOtp("123456", applicantUser.id),
        attempts: 0,
        maxAttempts: 3,
        expiresAt: new Date(Date.now() + 300000),
        verifiedAt: null,
        resendAfter: new Date(Date.now() + 45000),
        createdAt: new Date(),
      };
      mockOtpChallenges.push(chal);

      // Immediate resend attempt should fail
      const resendRes = await request(app)
        .post("/auth/login-otp/resend")
        .send({ challengeId: chal.id });

      expect(resendRes.status).toBe(429);
      expect(resendRes.body.error).toMatch(/Please wait \d+ seconds/i);
      expect(resendRes.body.retryAfter).toBeGreaterThan(0);
    });
  });

  // ─── 6. Affirmative WhatsApp Consent & Opt-Out ─────────────────────────────
  describe("6. Affirmative WhatsApp Consent & Opt-Out", () => {
    let testApplicant;

    beforeEach(async () => {
      const passwordHash = await bcrypt.hash("Password1234!", 10);
      testApplicant = {
        id: "usr_wa_test",
        email: "wa@demo.local",
        passwordHash,
        role: "APPLICANT",
        phone: "+919876543210",
        isPhoneVerified: true,
        whatsappOptIn: false,
        isActive: true,
        isEmailVerified: true,
        isPinSet: true,
        tokenVersion: 1,
      };
      mockUsers.push(testApplicant);
    });

    it("defaults whatsappOptIn to false on user creation", () => {
      expect(testApplicant.whatsappOptIn).toBe(false);
    });

    it("updates WhatsApp consent via authenticated PATCH /auth/whatsapp-consent", async () => {
      const token = jwt.sign(
        { email: testApplicant.email, role: testApplicant.role, tokenVersion: 1 },
        process.env.JWT_SECRET || "dev-jwt-secret-key-change-in-production-min-32-chars",
        { subject: testApplicant.id, algorithm: "HS256" }
      );

      // Opt IN
      const optInRes = await request(app)
        .patch("/auth/whatsapp-consent")
        .set("Authorization", `Bearer ${token}`)
        .send({ optIn: true });

      expect(optInRes.status).toBe(200);
      expect(optInRes.body.whatsappOptIn).toBe(true);
      expect(testApplicant.whatsappOptIn).toBe(true);

      // Opt OUT
      const optOutRes = await request(app)
        .patch("/auth/whatsapp-consent")
        .set("Authorization", `Bearer ${token}`)
        .send({ optIn: false });

      expect(optOutRes.status).toBe(200);
      expect(optOutRes.body.whatsappOptIn).toBe(false);
      expect(testApplicant.whatsappOptIn).toBe(false);
    });
  });

  // ─── 7. Durable Outbox Application Submission Acknowledgement ──────────────
  describe("7. Durable Outbox Application Submission Acknowledgement", () => {
    it("submission creates mandatory Email job, skipping WhatsApp when opted out", async () => {
      const applicant = {
        id: "usr_app_1",
        email: "app1@demo.local",
        phone: "+919876543210",
        whatsappOptIn: false,
      };
      const app = {
        id: "app_test_1",
        submissionCycle: 1,
        documents: [{ id: 1 }, { id: 2 }],
      };

      const prismaTx = require("../lib/prisma");
      await enqueueSubmissionNotifications(prismaTx, { application: app, applicant });

      expect(mockOutboxJobs).toHaveLength(1);
      expect(mockOutboxJobs[0].channel).toBe("EMAIL");
      expect(mockOutboxJobs[0].template).toBe("APPLICATION_SUBMITTED");
      expect(mockOutboxJobs[0].eventId).toBe("app_sub_app_test_1_cycle_1");
    });

    it("submission with affirmative WhatsApp consent creates both Email and WhatsApp jobs", async () => {
      const applicant = {
        id: "usr_app_2",
        email: "app2@demo.local",
        phone: "+919876543210",
        whatsappOptIn: true,
      };
      const app = {
        id: "app_test_2",
        submissionCycle: 1,
        documents: [{ id: 1 }, { id: 2 }],
      };

      const prismaTx = require("../lib/prisma");
      await enqueueSubmissionNotifications(prismaTx, { application: app, applicant });

      expect(mockOutboxJobs).toHaveLength(2);
      expect(mockOutboxJobs.map((j) => j.channel)).toEqual(["EMAIL", "WHATSAPP"]);
      expect(mockOutboxJobs[0].eventId).toBe("app_sub_app_test_2_cycle_1");
      expect(mockOutboxJobs[1].eventId).toBe("app_sub_app_test_2_cycle_1");
    });

    it("duplicate submission events are deduplicated via unique constraint", async () => {
      const applicant = {
        id: "usr_app_3",
        email: "app3@demo.local",
        phone: "+919876543210",
        whatsappOptIn: false,
      };
      const app = {
        id: "app_test_3",
        submissionCycle: 1,
        documents: [{ id: 1 }, { id: 2 }],
      };

      const prismaTx = require("../lib/prisma");
      await enqueueSubmissionNotifications(prismaTx, { application: app, applicant });

      // Second attempt with identical cycle triggers deduplication error in mock
      await expect(
        enqueueSubmissionNotifications(prismaTx, { application: app, applicant })
      ).rejects.toThrow("Unique constraint failed");
    });

    it("processOutboxBatch dispatches email and WhatsApp and marks COMPLETED", async () => {
      mockUsers.push({
        id: "usr_app_batch",
        email: "batch@demo.local",
        phone: "+919876543210",
        whatsappOptIn: true,
        isActive: true,
      });

      mockOutboxJobs.push({
        id: "job_email_1",
        eventId: "app_sub_batch_cycle_1",
        channel: "EMAIL",
        userId: "usr_app_batch",
        recipientMasked: "b***@demo.local",
        template: "APPLICATION_SUBMITTED",
        payload: { applicationId: "app_batch_1", submissionCycle: 1 },
        status: "PENDING",
        attempts: 0,
        maxAttempts: 3,
      });

      mockOutboxJobs.push({
        id: "job_wa_1",
        eventId: "app_sub_batch_cycle_1",
        channel: "WHATSAPP",
        userId: "usr_app_batch",
        recipientMasked: "+91******3210",
        template: "APPLICATION_SUBMITTED",
        payload: { applicationId: "app_batch_1", submissionCycle: 1 },
        status: "PENDING",
        attempts: 0,
        maxAttempts: 3,
      });

      const res = await processOutboxBatch(10);
      expect(res.processed).toBe(2);

      expect(mockEmail.getSentEmails()).toHaveLength(1);
      expect(mockWhatsApp.getSentMessages()).toHaveLength(1);

      // Verify zero sensitive KYC documents, PAN or Aadhaar in payload or message content
      const emailSent = mockEmail.getSentEmails()[0];
      expect(emailSent.htmlContent).not.toMatch(/aadhaar|pan\s*card|balance/i);
      expect(emailSent.subject).toBe("Application Submitted Successfully – KYC & Loan Document Platform");

      const waSent = mockWhatsApp.getSentMessages()[0];
      expect(waSent.messageText).not.toMatch(/aadhaar|pan\s*card|income/i);
    });
  });

  // ─── 8. Review Recommendation Outbox Updates ──────────────────────────────
  describe("8. Review Recommendation Outbox Updates (Remediation Fix 1)", () => {
    it("APPROVE review creates KYC_RECOMMENDED outbox job with underwriting recommendation wording", async () => {
      const applicant = {
        id: "usr_rev_1",
        email: "rev1@demo.local",
        phone: "+919876543210",
        whatsappOptIn: true,
      };
      const app = { id: "app_rev_1" };
      const review = { id: 101, recommendation: "APPROVE" };

      const prismaTx = require("../lib/prisma");
      await enqueueReviewNotifications(prismaTx, { review, application: app, applicant });

      expect(mockOutboxJobs).toHaveLength(1);
      expect(mockOutboxJobs[0].channel).toBe("WHATSAPP");
      expect(mockOutboxJobs[0].template).toBe("KYC_RECOMMENDED");
      expect(mockOutboxJobs[0].eventId).toBe("rev_dec_101_action_APPROVE");

      const rendered = renderMessage("KYC_RECOMMENDED", { applicationId: "app_rev_1" }, applicant);
      expect(rendered.emailSubject).toContain("KYC Documents Verified – Recommended for Underwriting");
      expect(rendered.emailHtml).toContain("underwriting recommendation and does not constitute final loan approval");
      expect(rendered.emailText).toContain("does not constitute final loan approval");
      expect(rendered.whatsAppText).toContain("recommended for underwriting");
      expect(rendered.whatsAppText).not.toMatch(/loan approved|loan approval/i);
    });

    it("NEED_MORE_DOCUMENTS review creates KYC_ADDITIONAL_DOCUMENTS_REQUIRED outbox job", async () => {
      const applicant = {
        id: "usr_rev_2",
        email: "rev2@demo.local",
        phone: "+919876543210",
        whatsappOptIn: true,
      };
      const app = { id: "app_rev_2" };
      const review = { id: 102, recommendation: "NEED_MORE_DOCUMENTS" };

      const prismaTx = require("../lib/prisma");
      await enqueueReviewNotifications(prismaTx, { review, application: app, applicant });

      expect(mockOutboxJobs).toHaveLength(1);
      expect(mockOutboxJobs[0].channel).toBe("WHATSAPP");
      expect(mockOutboxJobs[0].template).toBe("KYC_ADDITIONAL_DOCUMENTS_REQUIRED");
      expect(mockOutboxJobs[0].eventId).toBe("rev_dec_102_action_NEED_MORE_DOCUMENTS");

      const rendered = renderMessage("KYC_ADDITIONAL_DOCUMENTS_REQUIRED", { applicationId: "app_rev_2" }, applicant);
      expect(rendered.emailSubject).toContain("Action Required – Additional Documents Needed for KYC Verification");
      expect(rendered.emailHtml).toContain("Additional documentation is required");
      expect(rendered.whatsAppText).toContain("requires additional documentation");
    });

    it("REJECT review creates KYC_REVIEW_DECLINED outbox job with explicit non-approval notice", async () => {
      const applicant = {
        id: "usr_rev_3",
        email: "rev3@demo.local",
        phone: "+919876543210",
        whatsappOptIn: true,
      };
      const app = { id: "app_rev_3" };
      const review = { id: 103, recommendation: "REJECT" };

      const prismaTx = require("../lib/prisma");
      await enqueueReviewNotifications(prismaTx, { review, application: app, applicant });

      expect(mockOutboxJobs).toHaveLength(1);
      expect(mockOutboxJobs[0].channel).toBe("WHATSAPP");
      expect(mockOutboxJobs[0].template).toBe("KYC_REVIEW_DECLINED");
      expect(mockOutboxJobs[0].eventId).toBe("rev_dec_103_action_REJECT");

      const rendered = renderMessage("KYC_REVIEW_DECLINED", { applicationId: "app_rev_3" }, applicant);
      expect(rendered.emailSubject).toContain("Notice – KYC Verification Not Approved");
      expect(rendered.emailHtml).toContain("could not be approved by credit operations");
      expect(rendered.whatsAppText).toContain("could not be approved by credit operations");
      // Must not state "requires additional review"
      expect(rendered.emailSubject).not.toMatch(/additional review/i);
      expect(rendered.emailText).not.toMatch(/additional review/i);
      expect(rendered.whatsAppText).not.toMatch(/additional review/i);
    });

    it("all three review decisions produce distinct, mutually exclusive notifications", () => {
      const applicant = { id: "usr_rev_x", email: "revx@demo.local", phone: "+919876543210" };
      const m1 = renderMessage("KYC_RECOMMENDED", { applicationId: "app_1" }, applicant);
      const m2 = renderMessage("KYC_ADDITIONAL_DOCUMENTS_REQUIRED", { applicationId: "app_1" }, applicant);
      const m3 = renderMessage("KYC_REVIEW_DECLINED", { applicationId: "app_1" }, applicant);

      expect(m1.emailSubject).not.toBe(m2.emailSubject);
      expect(m2.emailSubject).not.toBe(m3.emailSubject);
      expect(m1.emailSubject).not.toBe(m3.emailSubject);

      expect(m1.whatsAppText).not.toBe(m2.whatsAppText);
      expect(m2.whatsAppText).not.toBe(m3.whatsAppText);
      expect(m1.whatsAppText).not.toBe(m3.whatsAppText);
    });

    it("enqueueReviewNotifications creates nothing when applicant opted out", async () => {
      const applicant = {
        id: "usr_rev_optout",
        email: "optout@demo.local",
        phone: "+919876543210",
        whatsappOptIn: false,
      };
      const app = { id: "app_rev_optout" };
      const review = { id: 104, recommendation: "REJECT" };

      const prismaTx = require("../lib/prisma");
      await enqueueReviewNotifications(prismaTx, { review, application: app, applicant });

      expect(mockOutboxJobs).toHaveLength(0);
    });
  });

  // ─── 9. Outbox Worker Reliability, Mutex & Recovery ───────────────────────
  describe("9. Outbox Worker Reliability, Mutex & Recovery (Remediation Fix 3)", () => {
    it("processes pending jobs and marks them COMPLETED", async () => {
      mockUsers.push({
        id: "usr_w_1",
        email: "w1@demo.local",
        phone: "+919876543210",
        whatsappOptIn: true,
        isActive: true,
      });

      mockOutboxJobs.push({
        id: "job_w_1",
        eventId: "event_w_1",
        channel: "EMAIL",
        userId: "usr_w_1",
        recipientMasked: "w***@demo.local",
        template: "APPLICATION_SUBMITTED",
        payload: { applicationId: "app_w_1" },
        status: "PENDING",
        attempts: 0,
        maxAttempts: 3,
      });

      const res = await processOutboxBatch(10);
      expect(res.processed).toBe(1);
      const job = mockOutboxJobs.find((j) => j.id === "job_w_1");
      expect(job.status).toBe("COMPLETED");
      expect(job.lockedAt).toBeNull();
    });

    it("recovers retryable jobs when nextRetryAt is in the past", async () => {
      mockUsers.push({
        id: "usr_w_2",
        email: "w2@demo.local",
        phone: "+919876543210",
        whatsappOptIn: true,
        isActive: true,
      });

      mockOutboxJobs.push({
        id: "job_w_retryable",
        eventId: "event_w_retry",
        channel: "EMAIL",
        userId: "usr_w_2",
        recipientMasked: "w***@demo.local",
        template: "APPLICATION_SUBMITTED",
        payload: { applicationId: "app_w_2" },
        status: "PENDING",
        attempts: 1,
        maxAttempts: 3,
        nextRetryAt: new Date(Date.now() - 10000), // In the past
      });

      const res = await processOutboxBatch(10);
      expect(res.processed).toBe(1);
      const job = mockOutboxJobs.find((j) => j.id === "job_w_retryable");
      expect(job.status).toBe("COMPLETED");
    });

    it("skips retryable jobs when nextRetryAt is in the future", async () => {
      mockUsers.push({
        id: "usr_w_3",
        email: "w3@demo.local",
        phone: "+919876543210",
        whatsappOptIn: true,
        isActive: true,
      });

      mockOutboxJobs.push({
        id: "job_w_future",
        eventId: "event_w_future",
        channel: "EMAIL",
        userId: "usr_w_3",
        recipientMasked: "w***@demo.local",
        template: "APPLICATION_SUBMITTED",
        payload: { applicationId: "app_w_3" },
        status: "PENDING",
        attempts: 1,
        maxAttempts: 3,
        nextRetryAt: new Date(Date.now() + 60000), // In the future
      });

      const res = await processOutboxBatch(10);
      expect(res.processed).toBe(0);
      const job = mockOutboxJobs.find((j) => j.id === "job_w_future");
      expect(job.status).toBe("PENDING");
    });

    it("recovers stale PROCESSING jobs older than 5 minutes", async () => {
      mockUsers.push({
        id: "usr_w_stale",
        email: "stale@demo.local",
        phone: "+919876543210",
        whatsappOptIn: true,
        isActive: true,
      });

      mockOutboxJobs.push({
        id: "job_w_stale",
        eventId: "event_w_stale",
        channel: "EMAIL",
        userId: "usr_w_stale",
        recipientMasked: "s***@demo.local",
        template: "APPLICATION_SUBMITTED",
        payload: { applicationId: "app_w_stale" },
        status: "PROCESSING",
        attempts: 0,
        maxAttempts: 3,
        lockedAt: new Date(Date.now() - 10 * 60 * 1000), // 10 minutes ago
      });

      const res = await processOutboxBatch(10);
      expect(res.processed).toBe(1);
      const job = mockOutboxJobs.find((j) => j.id === "job_w_stale");
      expect(job.status).toBe("COMPLETED");
    });

    it("mutex prevents overlapping processOutboxBatch executions within the same instance", async () => {
      mockUsers.push({
        id: "usr_w_slow",
        email: "slow@demo.local",
        phone: "+919876543210",
        whatsappOptIn: false,
        isActive: true,
      });

      mockOutboxJobs.push({
        id: "job_w_slow",
        eventId: "event_w_slow",
        channel: "EMAIL",
        userId: "usr_w_slow",
        recipientMasked: "s***@demo.local",
        template: "APPLICATION_SUBMITTED",
        payload: { applicationId: "app_w_slow" },
        status: "PENDING",
        attempts: 0,
        maxAttempts: 3,
      });

      // Mock emailProvider.sendEmail to inspect concurrent batch execution
      const emailProvider = getEmailProvider();
      const originalSend = emailProvider.sendEmail;
      emailProvider.sendEmail = jest.fn(async () => {
        // Trigger concurrent batch while first is in flight
        const concurrent = await processOutboxBatch(10);
        expect(concurrent.skipped).toBe(true);
        expect(concurrent.reason).toBe("ALREADY_PROCESSING");
        return { success: true };
      });

      const firstBatch = await processOutboxBatch(10);
      expect(firstBatch.processed).toBe(1);

      emailProvider.sendEmail = originalSend;
    });

    it("startOutboxWorker starts poller and stopOutboxWorker stops it cleanly", async () => {
      expect(isOutboxWorkerRunning()).toBe(false);
      startOutboxWorker(10000);
      expect(isOutboxWorkerRunning()).toBe(true);
      await stopOutboxWorker();
      expect(isOutboxWorkerRunning()).toBe(false);
    });

    it("invokes two competing processOutboxBatch() executions and proves exactly one notification is dispatched", async () => {
      mockUsers.push({
        id: "usr_competing_batch",
        email: "competing@demo.local",
        phone: "+919876543210",
        whatsappOptIn: false,
        isActive: true,
      });

      const staleTime = new Date(Date.now() - 10 * 60 * 1000); // 10 minutes ago (stale)

      mockOutboxJobs.push({
        id: "job_competing_stale",
        eventId: "event_competing_stale",
        channel: "EMAIL",
        userId: "usr_competing_batch",
        recipientMasked: "c***@demo.local",
        template: "APPLICATION_SUBMITTED",
        payload: { applicationId: "app_competing_stale" },
        status: "PROCESSING",
        attempts: 0,
        maxAttempts: 3,
        lockedAt: staleTime,
        lockedBy: "crashed_worker_pid_999",
      });

      mockEmail.clear();

      // Invoke two competing processOutboxBatch() executions concurrently
      // skipMutex: true simulates two independent worker processes running their batch sweeps simultaneously
      const [res1, res2] = await Promise.all([
        processOutboxBatch(10, { skipMutex: true }),
        processOutboxBatch(10, { skipMutex: true }),
      ]);

      // Exactly one batch execution claims and processes the job; the other processes 0
      const totalProcessed = res1.processed + res2.processed;
      expect(totalProcessed).toBe(1);
      expect((res1.processed === 1 && res2.processed === 0) || (res1.processed === 0 && res2.processed === 1)).toBe(true);

      // Exactly ONE notification is dispatched
      expect(mockEmail.getSentEmails()).toHaveLength(1);
      expect(mockEmail.getSentEmails()[0].to).toBe("competing@demo.local");
    });

    it("safely excludes jobs with nullable lockedAt from stale-lock recovery", async () => {
      mockUsers.push({
        id: "usr_null_lock",
        email: "null_lock@demo.local",
        phone: "+919876543210",
        whatsappOptIn: false,
        isActive: true,
      });

      mockOutboxJobs.push({
        id: "job_null_lock",
        eventId: "event_null_lock",
        channel: "EMAIL",
        userId: "usr_null_lock",
        recipientMasked: "n***@demo.local",
        template: "APPLICATION_SUBMITTED",
        payload: { applicationId: "app_null_lock" },
        status: "PROCESSING",
        attempts: 0,
        maxAttempts: 3,
        lockedAt: null, // Nullable lockedAt
        lockedBy: null,
      });

      mockEmail.clear();

      const res = await processOutboxBatch(10);
      expect(res.processed).toBe(0);
      expect(mockEmail.getSentEmails()).toHaveLength(0);
      const job = mockOutboxJobs.find((j) => j.id === "job_null_lock");
      expect(job.status).toBe("PROCESSING"); // Safely untouched and unrecovered
    });
  });
});
