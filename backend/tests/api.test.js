// backend/tests/api.test.js
/**
 * Comprehensive Automated Test Suite for KYC & Loan Document Platform.
 * Verifies Auth regression, Section 4 Permission Matrix, Mandatory Security Fixes, and Applications Lifecycle.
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

let mockUserAutoId = 1;
let mockDocAutoId = 1;
let mockAppAutoId = 1;
let mockReviewAutoId = 1;
let mockCheckAutoId = 1;
let mockOtpAutoId = 1;
let mockOutboxAutoId = 1;

// Mock Prisma client
jest.mock("../lib/prisma", () => ({
  user: {
    create: jest.fn(async ({ data }) => {
      if (mockUsers.some((u) => u.email === data.email)) {
        const err = new Error("Unique constraint failed");
        err.code = "P2002";
        throw err;
      }
      const user = {
        id: `usr_${mockUserAutoId++}`,
        email: data.email,
        name: data.name || null,
        passwordHash: data.passwordHash,
        role: "APPLICANT",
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
        if (where.NOT && where.NOT.id && u.id === where.NOT.id) return false;
        return true;
      }) || null;
    }),
    findMany: jest.fn(async () => mockUsers),
    count: jest.fn(async (args) => {
      if (args && args.where) {
        return mockUsers.filter((u) => {
          for (const [k, v] of Object.entries(args.where)) {
            if (u[k] !== v) return false;
          }
          return true;
        }).length;
      }
      return mockUsers.length;
    }),
    update: jest.fn(async ({ where, data }) => {
      const u = mockUsers.find((usr) => usr.id === where.id);
      if (!u) return null;
      Object.assign(u, data);
      return u;
    }),
  },
  application: {
    create: jest.fn(async ({ data }) => {
      const app = {
        id: `app_${mockAppAutoId++}`,
        applicantId: data.applicantId,
        title: data.title || "Untitled",
        status: data.status || "DRAFT",
        createdAt: new Date(),
        submittedAt: null,
        documents: [],
        checks: [],
        reviews: [],
      };
      mockApplications.push(app);
      return app;
    }),
    findUnique: jest.fn(async ({ where }) => {
      const app = mockApplications.find((a) => a.id === where.id);
      if (!app) return null;
      const docs = mockDocuments.filter((d) => d.applicationId === app.id);
      const checks = mockCheckResults.filter((c) => c.applicationId === app.id);
      const reviews = mockReviews.filter((r) => r.applicationId === app.id);
      return { ...app, documents: docs, checks, reviews };
    }),
    findMany: jest.fn(async ({ where }) => {
      return mockApplications.filter((a) => {
        if (where.applicantId && a.applicantId !== where.applicantId) return false;
        if (where.status?.in && !where.status.in.includes(a.status)) return false;
        return true;
      });
    }),
    count: jest.fn(async () => mockApplications.length),
    update: jest.fn(async ({ where, data }) => {
      const app = mockApplications.find((a) => a.id === where.id);
      if (!app) return null;
      Object.assign(app, data);
      return app;
    }),
  },
  document: {
    create: jest.fn(async ({ data }) => {
      const doc = {
        id: mockDocAutoId++,
        ...data,
        uploadDate: new Date(),
      };
      mockDocuments.push(doc);
      return doc;
    }),
    findFirst: jest.fn(async ({ where }) => {
      return mockDocuments.find((d) => d.id === where.id && d.applicationId === where.applicationId) || null;
    }),
    findUnique: jest.fn(async ({ where }) => {
      const d = mockDocuments.find((doc) => doc.id === where.id);
      if (!d) return null;
      const app = mockApplications.find((a) => a.id === d.applicationId);
      return { ...d, application: app || null };
    }),
    findMany: jest.fn(async () => mockDocuments),
    count: jest.fn(async () => mockDocuments.length),
    groupBy: jest.fn(async () => []),
    delete: jest.fn(async ({ where }) => {
      const idx = mockDocuments.findIndex((d) => d.id === where.id);
      if (idx !== -1) mockDocuments.splice(idx, 1);
      return { id: where.id };
    }),
  },
  auditLog: {
    create: jest.fn(async ({ data }) => {
      mockAuditLogs.push({ id: mockAuditLogs.length + 1, ...data, createdAt: new Date() });
    }),
    findMany: jest.fn(async () => mockAuditLogs),
    count: jest.fn(async () => mockAuditLogs.length),
  },
  checkResult: {
    create: jest.fn(async ({ data }) => {
      const cr = { id: mockCheckAutoId++, ...data, createdAt: new Date() };
      mockCheckResults.push(cr);
      return cr;
    }),
  },
  otpChallenge: {
    create: jest.fn(async ({ data }) => {
      const chal = {
        id: `chal_${mockOtpAutoId++}`,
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
      mockOtpChallenges.push(chal);
      return chal;
    }),
    findUnique: jest.fn(async ({ where }) => {
      return mockOtpChallenges.find((c) => c.id === where.id) || null;
    }),
    update: jest.fn(async ({ where, data }) => {
      const c = mockOtpChallenges.find((chal) => chal.id === where.id);
      if (!c) return null;
      Object.assign(c, data);
      return c;
    }),
    updateMany: jest.fn(async ({ where, data }) => {
      mockOtpChallenges.forEach((c) => {
        if (where.userId && c.userId !== where.userId) return;
        Object.assign(c, data);
      });
      return { count: 1 };
    }),
  },
  outboxJob: {
    create: jest.fn(async ({ data }) => {
      const job = { id: `job_${mockOutboxAutoId++}`, ...data, status: "PENDING", createdAt: new Date() };
      mockOutboxJobs.push(job);
      return job;
    }),
    findMany: jest.fn(async () => mockOutboxJobs),
    update: jest.fn(async ({ where, data }) => {
      const j = mockOutboxJobs.find((job) => job.id === where.id);
      if (j) Object.assign(j, data);
      return j;
    }),
    updateMany: jest.fn(async () => ({ count: 1 })),
  },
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
  review: {
    create: jest.fn(async ({ data }) => {
      const rev = { id: mockReviewAutoId++, ...data, createdAt: new Date() };
      mockReviews.push(rev);
      return rev;
    }),
  },
}));

// Mock ML Client and Storage
jest.mock("../lib/mlClient", () => ({
  classifyFile: jest.fn(async () => ({
    class: "pan_card",
    confidence: 0.94,
    outcome: "CLASSIFIED",
    ocr_chars: 120,
    text: "INCOME TAX DEPARTMENT PAN: ABCDE1234F Name: RAMESH KUMAR DOB: 12/04/1985",
  })),
  extractFields: jest.fn(async () => ({
    pan: "ABCDE1234F",
    name: "RAMESH KUMAR",
    dob: "1985-04-12",
  })),
}));

jest.mock("../lib/storage", () => ({
  putFile: jest.fn(async () => ({ path: "applications/app_1/mock.pdf" })),
  getStream: jest.fn(async () => {
    const stream = require("stream");
    return stream.Readable.from(Buffer.from("%PDF-1.4 mock pdf data"));
  }),
  deleteFile: jest.fn(async () => {}),
  isSupabaseConfigured: false,
}));

process.env.JWT_SECRET = "test-jwt-secret-at-least-32-chars-long";
process.env.NODE_ENV = "test";

const app = require("../server");

describe("KYC & Loan Platform - Comprehensive API Test Suite", () => {
  let applicantAToken;
  let applicantBToken;
  let officerToken;
  let auditorToken;
  let adminToken;
  let fraudAnalystToken;
  let applicantAId;
  let applicantBId;

  beforeAll(async () => {
    // 1. Create Applicant A with verified phone
    const resA = await request(app)
      .post("/auth/register")
      .send({ email: "applicant.a@example.com", name: "Applicant A", password: "Password1234!" });
    applicantAId = resA.body.user.id;

    // Enroll phone for Applicant A
    const enrollA = await request(app)
      .post("/auth/phone/enroll-request")
      .send({ email: "applicant.a@example.com", password: "Password1234!", phone: "+919876543211" });
    const { mockSms } = require("../lib/providers/sms");
    const sentOtpA = mockSms.getSentMessages().slice(-1)[0].otp;
    await request(app)
      .post("/auth/phone/enroll-verify")
      .send({ challengeId: enrollA.body.challengeId, otp: sentOtpA });

    // Activate Applicant A with valid PIN credentials
    const userA = mockUsers.find((u) => u.id === applicantAId);
    if (userA) {
      userA.isEmailVerified = true;
      userA.isPinSet = true;
      userA.tokenVersion = 1;
    }
    applicantAToken = jwt.sign(
      { scope: "FULL_ACCESS", tokenVersion: 1 },
      process.env.JWT_SECRET,
      { subject: applicantAId }
    );

    // 2. Create Applicant B with verified phone
    const resB = await request(app)
      .post("/auth/register")
      .send({ email: "applicant.b@example.com", name: "Applicant B", password: "Password1234!" });
    applicantBId = resB.body.user.id;

    // Enroll phone for Applicant B
    const enrollB = await request(app)
      .post("/auth/phone/enroll-request")
      .send({ email: "applicant.b@example.com", password: "Password1234!", phone: "+919876543212" });
    const sentOtpB = mockSms.getSentMessages().slice(-1)[0].otp;
    await request(app)
      .post("/auth/phone/enroll-verify")
      .send({ challengeId: enrollB.body.challengeId, otp: sentOtpB });

    // Activate Applicant B with valid PIN credentials
    const userB = mockUsers.find((u) => u.id === applicantBId);
    if (userB) {
      userB.isEmailVerified = true;
      userB.isPinSet = true;
      userB.tokenVersion = 1;
    }
    applicantBToken = jwt.sign(
      { scope: "FULL_ACCESS", tokenVersion: 1 },
      process.env.JWT_SECRET,
      { subject: applicantBId }
    );

    // 3. Create Officer User
    const officerHash = await bcrypt.hash("Password1234!", 10);
    const officerUser = {
      id: "usr_officer",
      email: "officer@example.com",
      name: "Loan Officer",
      passwordHash: officerHash,
      role: "OFFICER",
      isActive: true,
      createdAt: new Date(),
    };
    mockUsers.push(officerUser);
    officerToken = jwt.sign({}, process.env.JWT_SECRET, { subject: officerUser.id });

    // 4. Create Auditor User
    const auditorUser = {
      id: "usr_auditor",
      email: "auditor@example.com",
      name: "Compliance Auditor",
      passwordHash: officerHash,
      role: "AUDITOR",
      isActive: true,
      createdAt: new Date(),
    };
    mockUsers.push(auditorUser);
    auditorToken = jwt.sign({}, process.env.JWT_SECRET, { subject: auditorUser.id });

    // 5. Create Admin User
    const adminUser = {
      id: "usr_admin",
      email: "admin@example.com",
      name: "System Admin",
      passwordHash: officerHash,
      role: "ADMIN",
      isActive: true,
      createdAt: new Date(),
    };
    mockUsers.push(adminUser);
    adminToken = jwt.sign({}, process.env.JWT_SECRET, { subject: adminUser.id });

    // 6. Create Fraud Analyst User
    const fraudUser = {
      id: "usr_fraud",
      email: "fraud@example.com",
      name: "Fraud Analyst",
      passwordHash: officerHash,
      role: "FRAUD_ANALYST",
      isActive: true,
      createdAt: new Date(),
    };
    mockUsers.push(fraudUser);
    fraudAnalystToken = jwt.sign({}, process.env.JWT_SECRET, { subject: fraudUser.id });

    // Seed mock document for download testing
    mockDocuments.push({
      id: 1,
      filename: "test.pdf",
      originalName: "test.pdf",
      storagePath: "applications/app_seed/test.pdf",
      class: "pan_card",
      mimeType: "application/pdf",
      userId: "usr_other",
      applicationId: "app_seed",
    });
    mockApplications.push({
      id: "app_seed",
      applicantId: "usr_other",
      title: "Seed App",
      status: "SUBMITTED",
      createdAt: new Date(),
    });
  });

  describe("1. Authentication & Security Regressions", () => {
    it("register -> 201, role APPLICANT, never exposes passwordHash", async () => {
      const res = await request(app)
        .post("/auth/register")
        .send({ email: "test.reg@example.com", name: "Test User", password: "ValidPassword123" });
      expect(res.status).toBe(201);
      expect(res.body.user.role).toBe("APPLICANT");
      expect(res.body.user.passwordHash).toBeUndefined();
    });

    it("register with sneaky role ADMIN -> rejected with 403 Forbidden", async () => {
      const res = await request(app)
        .post("/auth/register")
        .send({ email: "sneaky@example.com", name: "Sneaky", password: "ValidPassword123", role: "ADMIN" });
      expect(res.status).toBe(403);
      expect(res.body.error).toMatch(/restricted to applicants/i);
    });

    it("duplicate registration email returns 409", async () => {
      const res = await request(app)
        .post("/auth/register")
        .send({ email: "applicant.a@example.com", password: "ValidPassword123" });
      expect(res.status).toBe(409);
    });

    it("weak password (< 10 chars) returns 400", async () => {
      const res = await request(app)
        .post("/auth/register")
        .send({ email: "weak@example.com", password: "short" });
      expect(res.status).toBe(400);
    });

    it("login with wrong password returns 401 for staff accounts", async () => {
      const res = await request(app)
        .post("/auth/login")
        .send({ email: "officer@example.com", password: "WrongPassword!" });
      expect(res.status).toBe(401);
    });

    it("applicant attempting password login returns 403 PIN_AUTHENTICATION_REQUIRED", async () => {
      const res = await request(app)
        .post("/auth/login")
        .send({ email: "applicant.a@example.com", password: "Password1234!" });
      expect(res.status).toBe(403);
      expect(res.body.error).toBe("PIN_AUTHENTICATION_REQUIRED");
    });

    it("/auth/me with valid token returns user profile", async () => {
      const res = await request(app)
        .get("/auth/me")
        .set("Authorization", `Bearer ${applicantAToken}`);
      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe("applicant.a@example.com");
    });

    it("/auth/me without token returns 401", async () => {
      const res = await request(app).get("/auth/me");
      expect(res.status).toBe(401);
    });

    it("/auth/me with invalid token returns 401", async () => {
      const res = await request(app)
        .get("/auth/me")
        .set("Authorization", "Bearer invalid-token-string");
      expect(res.status).toBe(401);
    });
  });

  describe("2. Mandatory Security Fixes (S3, S6, S8, S9)", () => {
    it("S3: Direct /uploads route must return 404 (No public static file serving)", async () => {
      const res = await request(app).get("/uploads/test.pdf");
      expect(res.status).toBe(404);
    });

    it("Public unauthenticated download from /documents/:id/file returns 401", async () => {
      const res = await request(app).get("/documents/1/file");
      expect(res.status).toBe(401);
    });

    it("Auditor attempting to download document file returns 403 (Permission Matrix)", async () => {
      const res = await request(app)
        .get("/documents/1/file")
        .set("Authorization", `Bearer ${auditorToken}`);
      expect(res.status).toBe(403);
    });

    it("Admin attempting to download document file returns 403 (Permission Matrix)", async () => {
      const res = await request(app)
        .get("/documents/1/file")
        .set("Authorization", `Bearer ${adminToken}`);
      expect(res.status).toBe(403);
    });
  });

  describe("3. Applications Lifecycle & RBAC Matrix", () => {
    let createdAppId;

    it("Applicant creates a new DRAFT application -> 201", async () => {
      const res = await request(app)
        .post("/applications")
        .set("Authorization", `Bearer ${applicantAToken}`)
        .send({ title: "Home Loan Application" });
      expect(res.status).toBe(201);
      expect(res.body.application.status).toBe("DRAFT");
      createdAppId = res.body.application.id;
    });

    it("Admin cannot create application -> 403", async () => {
      const res = await request(app)
        .post("/applications")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ title: "Admin Illegitimate App" });
      expect(res.status).toBe(403);
    });

    it("Applicant B cannot view Applicant A's application -> 404 (Isolation)", async () => {
      const res = await request(app)
        .get(`/applications/${createdAppId}`)
        .set("Authorization", `Bearer ${applicantBToken}`);
      expect(res.status).toBe(404);
    });

    it("Officer cannot view application while status is DRAFT -> 403", async () => {
      const res = await request(app)
        .get(`/applications/${createdAppId}`)
        .set("Authorization", `Bearer ${officerToken}`);
      expect(res.status).toBe(403);
    });

    it("Upload document with invalid extension (.exe) -> 415", async () => {
      const res = await request(app)
        .post(`/applications/${createdAppId}/documents`)
        .set("Authorization", `Bearer ${applicantAToken}`)
        .attach("files", Buffer.from("fake exe"), "malware.exe");
      expect(res.status).toBe(415);
    });

    it("Upload valid PDF document to DRAFT application -> 201, classified", async () => {
      // Valid PDF magic bytes: %PDF-1.4
      const pdfBuffer = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>%%EOF");
      const res = await request(app)
        .post(`/applications/${createdAppId}/documents`)
        .set("Authorization", `Bearer ${applicantAToken}`)
        .attach("files", pdfBuffer, "pan_card.pdf");

      expect(res.status).toBe(201);
      expect(res.body.documents).toHaveLength(1);
      expect(res.body.documents[0].class).toBe("pan_card");
      expect(res.body.documents[0].outcome).toBe("CLASSIFIED");
    });

    it("Admin cannot upload documents to application -> 403", async () => {
      const pdfBuffer = Buffer.from("%PDF-1.4\nadmin upload");
      const res = await request(app)
        .post(`/applications/${createdAppId}/documents`)
        .set("Authorization", `Bearer ${adminToken}`)
        .attach("files", pdfBuffer, "admin_doc.pdf");
      expect(res.status).toBe(403);
    });

    it("Admin cannot delete document from application -> 403", async () => {
      const res = await request(app)
        .delete(`/applications/${createdAppId}/documents/mock_doc_id`)
        .set("Authorization", `Bearer ${adminToken}`);
      expect(res.status).toBe(403);
    });

    it("Applicant submitting with fewer than 2 documents is rejected -> 400", async () => {
      const res = await request(app)
        .post(`/applications/${createdAppId}/submit`)
        .set("Authorization", `Bearer ${applicantAToken}`);
      expect(res.status).toBe(400);
      expect(res.body.error).toContain("at least 2 documents");
    });

    it("Applicant uploads second document and submits -> 200, status becomes SUBMITTED", async () => {
      const pdfBuffer = Buffer.from("%PDF-1.4\nsecond doc");
      const upRes = await request(app)
        .post(`/applications/${createdAppId}/documents`)
        .set("Authorization", `Bearer ${applicantAToken}`)
        .attach("files", pdfBuffer, "salary_slip.pdf");
      expect(upRes.status).toBe(201);

      const res = await request(app)
        .post(`/applications/${createdAppId}/submit`)
        .set("Authorization", `Bearer ${applicantAToken}`);
      expect(res.status).toBe(200);
      expect(res.body.application.status).toBe("SUBMITTED");
    });

    it("Applicant cannot upload documents after application is SUBMITTED -> 409", async () => {
      const pdfBuffer = Buffer.from("%PDF-1.4\nsecond doc");
      const res = await request(app)
        .post(`/applications/${createdAppId}/documents`)
        .set("Authorization", `Bearer ${applicantAToken}`)
        .attach("files", pdfBuffer, "extra.pdf");
      expect(res.status).toBe(409);
    });

    it("Officer can now view SUBMITTED application -> 200", async () => {
      const res = await request(app)
        .get(`/applications/${createdAppId}`)
        .set("Authorization", `Bearer ${officerToken}`);
      expect(res.status).toBe(200);
      expect(res.body.application.status).toBe("SUBMITTED");
    });

    it("Admin viewing application detail receives metadata but extractedFields are filtered -> null", async () => {
      const res = await request(app)
        .get(`/applications/${createdAppId}`)
        .set("Authorization", `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.application.title).toBe("Home Loan Application");
      expect(res.body.application.documents[0].extractedFields).toBeNull();
    });

    it("Officer records review recommendation APPROVE -> 201, status RECOMMENDED", async () => {
      const res = await request(app)
        .post(`/applications/${createdAppId}/review`)
        .set("Authorization", `Bearer ${officerToken}`)
        .send({ recommendation: "APPROVE", reason: "All documents verified" });

      expect(res.status).toBe(201);
      expect(res.body.review.recommendation).toBe("APPROVE");
      expect(res.body.status).toBe("RECOMMENDED");
    });

    it("Auditor can access /admin/audit and view audit logs -> 200", async () => {
      const res = await request(app)
        .get("/admin/audit")
        .set("Authorization", `Bearer ${auditorToken}`);
      expect(res.status).toBe(200);
      expect(res.body.logs.length).toBeGreaterThan(0);
    });

    it("Applicant cannot access /admin/audit -> 403", async () => {
      const res = await request(app)
        .get("/admin/audit")
        .set("Authorization", `Bearer ${applicantAToken}`);
      expect(res.status).toBe(403);
    });

    it("F9: Fraud Analyst cannot submit review recommendation -> 403", async () => {
      const res = await request(app)
        .post(`/applications/${createdAppId}/review`)
        .set("Authorization", `Bearer ${fraudAnalystToken}`)
        .send({ recommendation: "APPROVE", reason: "Fraud check looks fine" });
      expect(res.status).toBe(403);
    });

    it("F3: Demoting last active ADMIN is blocked -> 400", async () => {
      const res = await request(app)
        .patch("/admin/users/usr_admin/role")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ role: "OFFICER" });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain("last active ADMIN");
    });

    it("F3: Deactivating last active ADMIN is blocked -> 400", async () => {
      const res = await request(app)
        .patch("/admin/users/usr_admin/status")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ isActive: false });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain("last active ADMIN");
    });

    it("F7: Admin can deactivate and reactivate non-admin user -> 200", async () => {
      // Deactivate
      const deactRes = await request(app)
        .patch("/admin/users/usr_fraud/status")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ isActive: false });
      expect(deactRes.status).toBe(200);
      expect(deactRes.body.user.isActive).toBe(false);

      // Reactivate
      const reactRes = await request(app)
        .patch("/admin/users/usr_fraud/status")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ isActive: true });
      expect(reactRes.status).toBe(200);
      expect(reactRes.body.user.isActive).toBe(true);
    });

    it("F4: Oversized document upload returns 413 instead of 500", async () => {
      // Create a draft application
      const appRes = await request(app)
        .post("/applications")
        .set("Authorization", `Bearer ${applicantAToken}`)
        .send({ title: "Oversized Test App" });
      const testAppId = appRes.body.application.id;

      // 11MB buffer (exceeds default 10MB limit)
      const oversizedBuf = Buffer.alloc(11 * 1024 * 1024, "%PDF-1.4\nlarge-content");
      const uploadRes = await request(app)
        .post(`/applications/${testAppId}/documents`)
        .set("Authorization", `Bearer ${applicantAToken}`)
        .attach("files", oversizedBuf, "oversized.pdf");

      expect(uploadRes.status).toBe(413);
      expect(uploadRes.body.error).toMatch(/too large/i);
    });
  });
});
