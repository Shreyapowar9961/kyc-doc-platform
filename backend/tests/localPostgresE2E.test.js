/**
 * Local PostgreSQL End-to-End Test Suite
 * Strictly connects ONLY to dedicated local PostgreSQL: 127.0.0.1 / kyc_doc_platform_test
 * Verifies all Applicant authentication flows, Staff RBAC, and KYC application/review workflows.
 */

const request = require("supertest");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const path = require("path");

// ─── 0. MANDATORY SAFETY ASSERTION ───────────────────────────────────────────
const localDbUrl = process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:5432/kyc_doc_platform_test?sslmode=disable";
const parsedDbUrl = new URL(localDbUrl);

if (!["localhost", "127.0.0.1"].includes(parsedDbUrl.hostname) || parsedDbUrl.pathname.replace(/^\//, "") !== "kyc_doc_platform_test") {
  throw new Error(`CRITICAL SAFETY ABORT: Database must be localhost/127.0.0.1 and kyc_doc_platform_test. Current: host=${parsedDbUrl.hostname}, db=${parsedDbUrl.pathname}`);
}

process.env.DATABASE_URL = localDbUrl;
process.env.DIRECT_URL = localDbUrl;
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-jwt-secret-at-least-32-chars-long";
process.env.SMS_PROVIDER = "mock";
process.env.EMAIL_PROVIDER = "mock";
process.env.WHATSAPP_PROVIDER = "mock";

const prisma = require("../lib/prisma");
const app = require("../server");
const { hashPin } = require("../lib/pin");

jest.setTimeout(45000);

describe("KYC & Loan Document Platform — Local PostgreSQL E2E Suite", () => {
  // Test run prefix to prevent collision
  const runId = Date.now();
  const applicantEmail = `applicant_${runId}@local.test`;
  const applicantPhone = `+9198${String(runId).slice(-8)}`;
  const initialPin = "84920173";
  const updatedPin = "93820174";
  const wrongPin = "19283746";

  let applicantId;
  let applicantJwt;
  let staffTokens = {};
  let createdAppId;

  const staffCredentials = {
    ADMIN: { email: `admin_${runId}@bank.local`, password: "AdminPassword123!" },
    OFFICER: { email: `officer_${runId}@bank.local`, password: "OfficerPassword123!" },
    MANAGER: { email: `manager_${runId}@bank.local`, password: "ManagerPassword123!" },
    FRAUD_ANALYST: { email: `analyst_${runId}@bank.local`, password: "AnalystPassword123!" },
    AUDITOR: { email: `auditor_${runId}@bank.local`, password: "AuditorPassword123!" },
  };

  beforeAll(async () => {
    // Confirm connection to local database
    const connCheck = await prisma.$queryRaw`SELECT current_database() as db, inet_server_addr()::text as addr`;
    expect(connCheck[0].db).toBe("kyc_doc_platform_test");

    // Seed synthetic staff accounts with distinct roles
    for (const [role, creds] of Object.entries(staffCredentials)) {
      const passwordHash = await bcrypt.hash(creds.password, 10);
      const user = await prisma.user.create({
        data: {
          email: creds.email,
          name: `${role} User`,
          passwordHash,
          role,
          isActive: true,
          isEmailVerified: true,
          tokenVersion: 1,
        },
      });
      staffCredentials[role].id = user.id;
    }
  });

  afterAll(async () => {
    try {
      // Clean up synthetic test records
      if (createdAppId) {
        await prisma.review.deleteMany({ where: { applicationId: createdAppId } });
        await prisma.checkResult.deleteMany({ where: { applicationId: createdAppId } });
        await prisma.document.deleteMany({ where: { applicationId: createdAppId } });
        await prisma.application.deleteMany({ where: { id: createdAppId } });
      }
      if (applicantId) {
        await prisma.pinLoginAttempt.deleteMany({ where: { userId: applicantId } });
        await prisma.securityToken.deleteMany({ where: { userId: applicantId } });
        await prisma.outboxJob.deleteMany({ where: { userId: applicantId } });
        await prisma.auditLog.deleteMany({ where: { userId: applicantId } });
        await prisma.user.delete({ where: { id: applicantId } });
      }
      for (const creds of Object.values(staffCredentials)) {
        if (creds.id) {
          await prisma.auditLog.deleteMany({ where: { userId: creds.id } });
          await prisma.user.delete({ where: { id: creds.id } });
        }
      }
    } catch (_) {}
    await prisma.$disconnect();
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 1. APPLICANT AUTHENTICATION LIFECYCLE
  // ─────────────────────────────────────────────────────────────────────────────
  describe("1. Applicant Authentication Lifecycle", () => {
    test("1.1 Registration: creates unactivated applicant with PIN setup in PostgreSQL", async () => {
      const res = await request(app)
        .post("/auth/register")
        .send({
          email: applicantEmail,
          name: "Synthetic Applicant",
          phone: applicantPhone,
          pin: initialPin,
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.user).toBeDefined();
      expect(res.body.user.email).toBe(applicantEmail);
      expect(res.body.user.role).toBe("APPLICANT");

      applicantId = res.body.user.id;

      // Verify authoritative state in local PostgreSQL
      const dbUser = await prisma.user.findUnique({ where: { id: applicantId } });
      expect(dbUser).not.toBeNull();
      expect(dbUser.isActive).toBe(false);
      expect(dbUser.isEmailVerified).toBe(false);
      expect(dbUser.isPinSet).toBe(true);
      expect(dbUser.tokenVersion).toBe(1);
      expect(dbUser.pinHash).toMatch(/^\$2[aby]\$\d+\$/);

      // Verify Outbox activation job was generated
      const outbox = await prisma.outboxJob.findFirst({
        where: { userId: applicantId, template: "ACCOUNT_ACTIVATION" },
      });
      expect(outbox).not.toBeNull();
      expect(outbox.payload.activationToken).toBeDefined();
    });

    test("1.2 Unactivated applicant login is strictly rejected", async () => {
      const res = await request(app)
        .post("/auth/pin/login")
        .send({ identifier: applicantEmail, pin: initialPin });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe("ACCOUNT_NOT_ACTIVATED");
    });

    test("1.3 Account activation: consumes token and enables account in PostgreSQL", async () => {
      const outbox = await prisma.outboxJob.findFirst({
        where: { userId: applicantId, template: "ACCOUNT_ACTIVATION" },
      });
      const activationToken = outbox.payload.activationToken;

      const res = await request(app)
        .post("/auth/activate")
        .send({ token: activationToken });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      // Verify PostgreSQL state
      const dbUser = await prisma.user.findUnique({ where: { id: applicantId } });
      expect(dbUser.isActive).toBe(true);
      expect(dbUser.isEmailVerified).toBe(true);
      expect(dbUser.tokenVersion).toBe(2);

      // Verify token single-use: second consumption attempt fails
      const duplicateRes = await request(app)
        .post("/auth/activate")
        .send({ token: activationToken });
      expect(duplicateRes.status).toBe(400);
    });

    test("1.4 PIN login: logs in activated applicant and issues session JWT", async () => {
      const res = await request(app)
        .post("/auth/pin/login")
        .send({ identifier: applicantEmail, pin: initialPin });

      expect(res.status).toBe(200);
      expect(res.body.token).toBeDefined();
      expect(res.body.user.role).toBe("APPLICANT");

      applicantJwt = res.body.token;

      // Verify JWT gives access to protected route
      const meRes = await request(app)
        .get("/auth/me")
        .set("Authorization", `Bearer ${applicantJwt}`);

      expect(meRes.status).toBe(200);
      expect(meRes.body.user.email).toBe(applicantEmail);
    });

    test("1.5 Incorrect PIN and Lockout: 5 failed attempts trigger 15-minute lockout", async () => {
      // First 4 failed attempts decrement attempts remaining
      for (let i = 1; i <= 4; i++) {
        const res = await request(app)
          .post("/auth/pin/login")
          .send({ identifier: applicantEmail, pin: wrongPin });

        expect(res.status).toBe(401);
        expect(res.body.remainingAttempts).toBe(5 - i);
      }

      // 5th failed attempt triggers 15-minute lockout
      const lockRes = await request(app)
        .post("/auth/pin/login")
        .send({ identifier: applicantEmail, pin: wrongPin });

      expect(lockRes.status).toBe(423);
      expect(lockRes.body.code).toBe("ACCOUNT_LOCKED");
      expect(lockRes.body.retryAfter).toBeGreaterThan(0);

      // Verify lockout state in local PostgreSQL
      const dbUser = await prisma.user.findUnique({ where: { id: applicantId } });
      expect(dbUser.pinFailedAttempts).toBe(5);
      expect(new Date(dbUser.pinLockedUntil).getTime()).toBeGreaterThan(Date.now());
      expect(dbUser.lockoutEpoch).toBe(2);

      // Attempting correct PIN while locked is rejected with 423
      const correctWhileLocked = await request(app)
        .post("/auth/pin/login")
        .send({ identifier: applicantEmail, pin: initialPin });

      expect(correctWhileLocked.status).toBe(423);
      expect(correctWhileLocked.body.code).toBe("ACCOUNT_LOCKED");
    });

    test("1.6 PIN reset flow: recovery token clears lockout and updates PIN", async () => {
      // Step A: Request PIN reset
      const forgotRes = await request(app)
        .post("/auth/pin/forgot")
        .send({ identifier: applicantEmail });

      expect(forgotRes.status).toBe(200);

      // Retrieve recovery token from PostgreSQL Outbox
      const outbox = await prisma.outboxJob.findFirst({
        where: { userId: applicantId, template: "PIN_RECOVERY" },
        orderBy: { createdAt: "desc" },
      });
      expect(outbox).not.toBeNull();
      const recoveryToken = outbox.payload.recoveryToken;

      // Step B: Reset PIN
      const resetRes = await request(app)
        .post("/auth/pin/reset")
        .send({ token: recoveryToken, newPin: updatedPin });

      expect(resetRes.status).toBe(200);
      expect(resetRes.body.success).toBe(true);

      // Verify PostgreSQL state: lockout cleared, attempts reset to 0, tokenVersion incremented
      const dbUser = await prisma.user.findUnique({ where: { id: applicantId } });
      expect(dbUser.pinFailedAttempts).toBe(0);
      expect(dbUser.pinLockedUntil).toBeNull();
      expect(dbUser.tokenVersion).toBeGreaterThan(2);

      // Verify login with new PIN succeeds
      const newLoginRes = await request(app)
        .post("/auth/pin/login")
        .send({ identifier: applicantEmail, pin: updatedPin });

      expect(newLoginRes.status).toBe(200);
      applicantJwt = newLoginRes.body.token;
    });

    test("1.7 PIN change: updates PIN and invalidates prior session JWTs", async () => {
      const priorJwt = applicantJwt;

      const changeRes = await request(app)
        .post("/auth/pin/change")
        .set("Authorization", `Bearer ${priorJwt}`)
        .send({ currentPin: updatedPin, newPin: "74839201" });

      expect(changeRes.status).toBe(200);
      expect(changeRes.body.token).toBeDefined();
      const nextJwt = changeRes.body.token;

      // Verify prior JWT is now rejected with 401
      const staleRes = await request(app)
        .get("/auth/me")
        .set("Authorization", `Bearer ${priorJwt}`);

      expect(staleRes.status).toBe(401);

      // Verify new JWT succeeds
      const freshRes = await request(app)
        .get("/auth/me")
        .set("Authorization", `Bearer ${nextJwt}`);

      expect(freshRes.status).toBe(200);
      applicantJwt = nextJwt;
    });

    test("1.8 Logout: atomically increments tokenVersion, rejecting logged-out JWT", async () => {
      const logoutRes = await request(app)
        .post("/auth/logout")
        .set("Authorization", `Bearer ${applicantJwt}`);

      expect(logoutRes.status).toBe(200);

      // Verify immediate rejection of the logged-out JWT on protected route
      const checkRes = await request(app)
        .get("/auth/me")
        .set("Authorization", `Bearer ${applicantJwt}`);

      expect(checkRes.status).toBe(401);

      // Log back in to obtain active session for subsequent KYC tests
      const loginAgain = await request(app)
        .post("/auth/pin/login")
        .send({ identifier: applicantEmail, pin: "74839201" });

      expect(loginAgain.status).toBe(200);
      applicantJwt = loginAgain.body.token;
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 2. STAFF AUTHENTICATION & RBAC PRESERVATION
  // ─────────────────────────────────────────────────────────────────────────────
  describe("2. Staff Authentication & RBAC Preservation", () => {
    test("2.1 All 5 staff roles authenticate directly via email & password", async () => {
      for (const [role, creds] of Object.entries(staffCredentials)) {
        const res = await request(app)
          .post("/auth/login")
          .send({ email: creds.email, password: creds.password });

        expect(res.status).toBe(200);
        expect(res.body.token).toBeDefined();
        expect(res.body.user.role).toBe(role);

        staffTokens[role] = res.body.token;
      }
    });

    test("2.2 RBAC: Admin route /admin/users accessible only by ADMIN", async () => {
      // ADMIN succeeds
      const adminRes = await request(app)
        .get("/admin/users")
        .set("Authorization", `Bearer ${staffTokens.ADMIN}`);
      expect(adminRes.status).toBe(200);

      // OFFICER blocked (403)
      const officerRes = await request(app)
        .get("/admin/users")
        .set("Authorization", `Bearer ${staffTokens.OFFICER}`);
      expect(officerRes.status).toBe(403);

      // APPLICANT blocked (403)
      const applicantRes = await request(app)
        .get("/admin/users")
        .set("Authorization", `Bearer ${applicantJwt}`);
      expect(applicantRes.status).toBe(403);
    });

    test("2.3 RBAC: Audit log inspection /admin/audit accessible by AUDITOR & ADMIN", async () => {
      // AUDITOR succeeds
      const auditorRes = await request(app)
        .get("/admin/audit")
        .set("Authorization", `Bearer ${staffTokens.AUDITOR}`);
      expect(auditorRes.status).toBe(200);

      // ADMIN succeeds
      const adminRes = await request(app)
        .get("/admin/audit")
        .set("Authorization", `Bearer ${staffTokens.ADMIN}`);
      expect(adminRes.status).toBe(200);

      // APPLICANT blocked (403)
      const appRes = await request(app)
        .get("/admin/audit")
        .set("Authorization", `Bearer ${applicantJwt}`);
      expect(appRes.status).toBe(403);
    });

    test("2.4 Officer temporary PIN issuance to active applicant", async () => {
      const res = await request(app)
        .post(`/admin/applicants/${applicantId}/temp-pin`)
        .set("Authorization", `Bearer ${staffTokens.OFFICER}`)
        .send({ reason: "Applicant phone verification desk assistance" });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.temporaryPin).toBeDefined();
      expect(res.body.temporaryPin).toMatch(/^\d{8}$/);

      // Verify PostgreSQL state: isTempPin is true
      const dbUser = await prisma.user.findUnique({ where: { id: applicantId } });
      expect(dbUser.isTempPin).toBe(true);
      expect(new Date(dbUser.tempPinExpiresAt).getTime()).toBeGreaterThan(Date.now());

      // Applicant logs in with temporary PIN -> requirePinChange flag returned
      const tempLoginRes = await request(app)
        .post("/auth/pin/login")
        .send({ identifier: applicantEmail, pin: res.body.temporaryPin });

      expect(tempLoginRes.status).toBe(200);
      expect(tempLoginRes.body.requirePinChange).toBe(true);

      // Update PIN to permanent
      const permRes = await request(app)
        .post("/auth/pin/change")
        .set("Authorization", `Bearer ${tempLoginRes.body.token}`)
        .send({ currentPin: res.body.temporaryPin, newPin: "99887766" });

      expect(permRes.status).toBe(200);
      applicantJwt = permRes.body.token;
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 3. KYC APPLICATION & DOCUMENT LIFECYCLE
  // ─────────────────────────────────────────────────────────────────────────────
  describe("3. KYC Application & Document Lifecycle", () => {
    test("3.1 Applicant creates new loan application draft", async () => {
      const res = await request(app)
        .post("/applications")
        .set("Authorization", `Bearer ${applicantJwt}`)
        .send({ title: "Home Loan Application - Test" });

      expect(res.status).toBe(201);
      expect(res.body.application).toBeDefined();
      expect(res.body.application.status).toBe("DRAFT");
      expect(res.body.application.applicantId).toBe(applicantId);

      createdAppId = res.body.application.id;

      // Verify in local PostgreSQL
      const dbApp = await prisma.application.findUnique({ where: { id: createdAppId } });
      expect(dbApp.status).toBe("DRAFT");
    });

    test("3.2 Applicant uploads synthetic documents (PDF and PNG) with valid magic bytes", async () => {
      // Synthetic PDF buffer with valid %PDF magic bytes
      const syntheticPdf = Buffer.concat([
        Buffer.from("%PDF-1.4\n%synthetic test content for KYC PAN card\n"),
        Buffer.alloc(1024, 0x20),
      ]);

      // Synthetic PNG buffer with valid \x89PNG magic bytes
      const syntheticPng = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
        Buffer.alloc(512, 0x00),
      ]);

      const res = await request(app)
        .post(`/applications/${createdAppId}/documents`)
        .set("Authorization", `Bearer ${applicantJwt}`)
        .attach("files", syntheticPdf, { filename: "pan_card.pdf", contentType: "application/pdf" })
        .attach("files", syntheticPng, { filename: "aadhaar_card.png", contentType: "image/png" });

      expect(res.status).toBe(201);
      expect(res.body.documents).toHaveLength(2);

      // Verify Document records created in local PostgreSQL
      const dbDocs = await prisma.document.findMany({ where: { applicationId: createdAppId } });
      expect(dbDocs).toHaveLength(2);
      expect(dbDocs.map((d) => d.originalName)).toEqual(expect.arrayContaining(["pan_card.pdf", "aadhaar_card.png"]));
    });

    test("3.3 Applicant retrieves application details with documents", async () => {
      const res = await request(app)
        .get(`/applications/${createdAppId}`)
        .set("Authorization", `Bearer ${applicantJwt}`);

      expect(res.status).toBe(200);
      expect(res.body.application.id).toBe(createdAppId);
      expect(res.body.application.documents).toHaveLength(2);
    });

    test("3.4 Applicant submits application for verification", async () => {
      const res = await request(app)
        .post(`/applications/${createdAppId}/submit`)
        .set("Authorization", `Bearer ${applicantJwt}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.application.status).toBe("SUBMITTED");

      // Verify in local PostgreSQL
      const dbApp = await prisma.application.findUnique({ where: { id: createdAppId } });
      expect(dbApp.status).toBe("SUBMITTED");
      expect(dbApp.submittedAt).toBeInstanceOf(Date);
    });

    test("3.5 Officer reviews submitted application and records decision", async () => {
      const res = await request(app)
        .post(`/applications/${createdAppId}/review`)
        .set("Authorization", `Bearer ${staffTokens.OFFICER}`)
        .send({
          recommendation: "APPROVE",
          reason: "All synthetic KYC documents verified against underwriting standards.",
        });

      expect(res.status).toBe(201);
      expect(res.body.review).toBeDefined();
      expect(res.body.status).toBe("RECOMMENDED");

      // Verify Review in local PostgreSQL
      const dbReviews = await prisma.review.findMany({ where: { applicationId: createdAppId } });
      expect(dbReviews).toHaveLength(1);
      expect(dbReviews[0].recommendation).toBe("APPROVE");
      expect(dbReviews[0].reviewerId).toBe(staffCredentials.OFFICER.id);

      // Verify application status updated to RECOMMENDED in local PostgreSQL
      const dbApp = await prisma.application.findUnique({ where: { id: createdAppId } });
      expect(dbApp.status).toBe("RECOMMENDED");
    });

    test("3.6 AuditLog entries are persisted in local PostgreSQL", async () => {
      const logs = await prisma.auditLog.findMany({
        where: {
          OR: [
            { userId: applicantId },
            { userId: staffCredentials.OFFICER.id },
          ],
        },
      });

      expect(logs.length).toBeGreaterThanOrEqual(1);
    });
  });
});
