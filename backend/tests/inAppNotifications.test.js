/**
 * In-App Notification System & WhatsApp Removal Verification Suite
 * Strictly connects ONLY to dedicated local PostgreSQL: 127.0.0.1 / kyc_doc_platform_test
 * 
 * Verifies:
 * 1. Removal of WhatsApp from active workflows (zero WhatsApp jobs created on submission/review).
 * 2. In-App notification creation for all required events:
 *    - APPLICATION_SUBMITTED
 *    - DOCUMENTS_UNDER_REVIEW
 *    - ADDITIONAL_DOCUMENTS_REQUIRED
 *    - APPLICATION_RECOMMENDED
 *    - APPLICATION_APPROVED
 *    - APPLICATION_REJECTED
 *    - APPLICATION_STATUS_CHANGED
 * 3. Notification API endpoints:
 *    - GET /notifications (feed with status filter, unreadCount, application ref, link)
 *    - GET /notifications/unread-count (accurate counter)
 *    - PATCH /notifications/:id/read (individual mark-as-read, updates readAt, decrements unread)
 *    - PATCH /notifications/read-all (bulk mark-all-read)
 * 4. Authorization & Security:
 *    - Staff roles (OFFICER, MANAGER, ADMIN) are denied access (403 Forbidden)
 *    - Cross-applicant isolation (Applicant A cannot access or mark Applicant B's notification)
 *    - Unauthenticated requests rejected (401 Unauthorized)
 * 5. Deduplication & Idempotency:
 *    - Duplicate submission events deduplicated via @@unique([eventId, channel])
 * 6. Outbox Worker Compatibility:
 *    - Worker processes EMAIL outbox jobs without touching or corrupting IN_APP notification records
 */

const request = require("supertest");
const jwt = require("jsonwebtoken");

// Mandatory local PostgreSQL safety check
const localDbUrl = process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:5432/kyc_doc_platform_test?sslmode=disable";
const parsedDbUrl = new URL(localDbUrl);

if (!["localhost", "127.0.0.1"].includes(parsedDbUrl.hostname) || parsedDbUrl.pathname.replace(/^\//, "") !== "kyc_doc_platform_test") {
  throw new Error(`CRITICAL SAFETY ABORT: Database must be localhost/127.0.0.1 and kyc_doc_platform_test. Current: host=${parsedDbUrl.hostname}, db=${parsedDbUrl.pathname}`);
}

process.env.DATABASE_URL = localDbUrl;
process.env.DIRECT_URL = localDbUrl;
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-test-jwt-secret-at-least-32-chars-long";
process.env.EMAIL_PROVIDER = "mock";
process.env.SMS_PROVIDER = "mock";
process.env.WHATSAPP_PROVIDER = "mock";

const prisma = require("../lib/prisma");
const app = require("../server");
const { hashPin } = require("../lib/pin");
const { processOutboxBatch } = require("../lib/notifications");

jest.setTimeout(35000);

describe("In-App Notifications & WhatsApp Replacement Suite [Local PostgreSQL]", () => {
  const runId = Date.now();
  const applicantEmailA = `applicant_a_${runId}@local.test`;
  const applicantEmailB = `applicant_b_${runId}@local.test`;
  const officerEmail = `officer_${runId}@bank.local`;
  const adminEmail = `admin_${runId}@bank.local`;
  const pin = "84920173";

  let applicantA;
  let applicantB;
  let officer;
  let admin;

  let tokenApplicantA;
  let tokenApplicantB;
  let tokenOfficer;
  let tokenAdmin;

  let applicationA;

  beforeAll(async () => {
    // Verify connection to local test DB
    await prisma.$queryRaw`SELECT 1 as connected`;

    const pinHash = await hashPin(pin);

    // Create Applicant A
    applicantA = await prisma.user.create({
      data: {
        email: applicantEmailA,
        name: "Test Applicant A",
        passwordHash: pinHash,
        role: "APPLICANT",
        isPinSet: true,
        isActive: true,
        isEmailVerified: true,
        tokenVersion: 1,
        phone: `+9198${String(runId).slice(-8)}`,
        isPhoneVerified: true,
        whatsappOptIn: false,
      },
    });
    tokenApplicantA = jwt.sign(
      { scope: "FULL_ACCESS", tokenVersion: applicantA.tokenVersion },
      process.env.JWT_SECRET,
      { subject: applicantA.id, expiresIn: "1h", algorithm: "HS256" }
    );

    // Create Applicant B (for cross-user isolation tests)
    applicantB = await prisma.user.create({
      data: {
        email: applicantEmailB,
        name: "Test Applicant B",
        passwordHash: pinHash,
        role: "APPLICANT",
        isPinSet: true,
        isActive: true,
        isEmailVerified: true,
        tokenVersion: 1,
        phone: `+9197${String(runId).slice(-8)}`,
        isPhoneVerified: true,
      },
    });
    tokenApplicantB = jwt.sign(
      { scope: "FULL_ACCESS", tokenVersion: applicantB.tokenVersion },
      process.env.JWT_SECRET,
      { subject: applicantB.id, expiresIn: "1h", algorithm: "HS256" }
    );

    // Create Officer
    officer = await prisma.user.create({
      data: {
        email: officerEmail,
        name: "Loan Officer",
        passwordHash: pinHash,
        role: "OFFICER",
        isActive: true,
        isEmailVerified: true,
        tokenVersion: 1,
      },
    });
    tokenOfficer = jwt.sign(
      { scope: "FULL_ACCESS", tokenVersion: officer.tokenVersion },
      process.env.JWT_SECRET,
      { subject: officer.id, expiresIn: "1h", algorithm: "HS256" }
    );

    // Create Admin
    admin = await prisma.user.create({
      data: {
        email: adminEmail,
        name: "System Admin",
        passwordHash: pinHash,
        role: "ADMIN",
        isActive: true,
        isEmailVerified: true,
        tokenVersion: 1,
      },
    });
    tokenAdmin = jwt.sign(
      { scope: "FULL_ACCESS", tokenVersion: admin.tokenVersion },
      process.env.JWT_SECRET,
      { subject: admin.id, expiresIn: "1h", algorithm: "HS256" }
    );

    // Create Application for Applicant A with 2 mock documents
    applicationA = await prisma.application.create({
      data: {
        applicantId: applicantA.id,
        title: "Home Loan Dossier 2026",
        status: "DRAFT",
        documents: {
          create: [
            {
              filename: "pan.pdf",
              originalName: "PAN_Card.pdf",
              storagePath: "test/pan.pdf",
              class: "pan_card",
              confidence: 0.98,
              outcome: "CLASSIFIED",
              fileSize: 1024,
            },
            {
              filename: "aadhaar.pdf",
              originalName: "Aadhaar.pdf",
              storagePath: "test/aadhaar.pdf",
              class: "aadhaar_front",
              confidence: 0.95,
              outcome: "CLASSIFIED",
              fileSize: 2048,
            },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    // Cleanup created records
    try {
      if (applicationA?.id) {
        await prisma.outboxJob.deleteMany({ where: { userId: { in: [applicantA.id, applicantB.id] } } });
        await prisma.review.deleteMany({ where: { applicationId: applicationA.id } });
        await prisma.checkResult.deleteMany({ where: { applicationId: applicationA.id } });
        await prisma.document.deleteMany({ where: { applicationId: applicationA.id } });
        await prisma.application.deleteMany({ where: { id: applicationA.id } });
      }
      await prisma.user.deleteMany({
        where: { id: { in: [applicantA.id, applicantB.id, officer.id, admin.id] } },
      });
    } catch (_) {}
    await prisma.$disconnect();
  });

  // ────────────────────────────────────────────────────────────────────────────
  describe("1. Removal of WhatsApp & Initial State", () => {
    it("starts with 0 unread in-app notifications for Applicant A", async () => {
      const res = await request(app)
        .get("/notifications")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(res.status).toBe(200);
      expect(res.body.notifications).toEqual([]);
      expect(res.body.unreadCount).toBe(0);
    });

    it("returns 0 unread on /notifications/unread-count", async () => {
      const res = await request(app)
        .get("/notifications/unread-count")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(res.status).toBe(200);
      expect(res.body.unreadCount).toBe(0);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  describe("2. Application Lifecycle In-App Notifications", () => {
    it("creates APPLICATION_SUBMITTED in-app notification upon submission and NO WhatsApp job", async () => {
      const submitRes = await request(app)
        .post(`/applications/${applicationA.id}/submit`)
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(submitRes.status).toBe(200);
      expect(submitRes.body.application.status).toBe("SUBMITTED");

      // Verify Outbox: IN_APP job exists, EMAIL exists, but WHATSAPP job is ABSENT
      const jobs = await prisma.outboxJob.findMany({
        where: { userId: applicantA.id },
      });

      const inAppJob = jobs.find((j) => j.channel === "IN_APP" && j.template === "APPLICATION_SUBMITTED");
      const waJob = jobs.find((j) => j.channel === "WHATSAPP");

      expect(inAppJob).toBeDefined();
      expect(inAppJob.status).toBe("UNREAD");
      expect(inAppJob.payload).toMatchObject({
        title: "Application Submitted",
        applicationId: applicationA.id,
        status: "SUBMITTED",
        link: `/applications/${applicationA.id}`,
      });

      // Crucial: No WhatsApp job created
      expect(waJob).toBeUndefined();

      // Check /notifications endpoint
      const notifRes = await request(app)
        .get("/notifications")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(notifRes.status).toBe(200);
      expect(notifRes.body.unreadCount).toBe(1);
      expect(notifRes.body.notifications).toHaveLength(1);
      expect(notifRes.body.notifications[0].template).toBe("APPLICATION_SUBMITTED");
      expect(notifRes.body.notifications[0].isRead).toBe(false);
      expect(notifRes.body.notifications[0].applicationId).toBe(applicationA.id);
    });

    it("creates DOCUMENTS_UNDER_REVIEW when status transitions to UNDER_REVIEW", async () => {
      const res = await request(app)
        .patch(`/applications/${applicationA.id}/status`)
        .set("Authorization", `Bearer ${tokenOfficer}`)
        .send({ status: "UNDER_REVIEW", note: "Documents undergoing secondary officer review" });

      expect(res.status).toBe(200);

      // Verify in-app notifications
      const notifRes = await request(app)
        .get("/notifications")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(notifRes.status).toBe(200);
      expect(notifRes.body.unreadCount).toBe(2);

      const reviewNotif = notifRes.body.notifications.find((n) => n.template === "DOCUMENTS_UNDER_REVIEW");
      expect(reviewNotif).toBeDefined();
      expect(reviewNotif.title).toBe("Documents Under Review");
      expect(reviewNotif.message).toContain("Documents undergoing secondary officer review");
    });

    it("creates ADDITIONAL_DOCUMENTS_REQUIRED on review recommendation NEED_MORE_DOCUMENTS", async () => {
      const reviewRes = await request(app)
        .post(`/applications/${applicationA.id}/review`)
        .set("Authorization", `Bearer ${tokenOfficer}`)
        .send({
          recommendation: "NEED_MORE_DOCUMENTS",
          reason: "Clear colored scan of electricity bill required",
        });

      expect(reviewRes.status).toBe(201);

      const notifRes = await request(app)
        .get("/notifications")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(notifRes.status).toBe(200);
      expect(notifRes.body.unreadCount).toBe(3);

      const docReqNotif = notifRes.body.notifications.find((n) => n.template === "ADDITIONAL_DOCUMENTS_REQUIRED");
      expect(docReqNotif).toBeDefined();
      expect(docReqNotif.title).toBe("Additional Documents Required");
      expect(docReqNotif.message).toContain("Clear colored scan of electricity bill required");
    });

    it("creates APPLICATION_RECOMMENDED on review recommendation APPROVE", async () => {
      const reviewRes = await request(app)
        .post(`/applications/${applicationA.id}/review`)
        .set("Authorization", `Bearer ${tokenOfficer}`)
        .send({
          recommendation: "APPROVE",
          reason: "All identity documents verified against live registry",
        });

      expect(reviewRes.status).toBe(201);

      const notifRes = await request(app)
        .get("/notifications")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(notifRes.status).toBe(200);
      expect(notifRes.body.unreadCount).toBe(4);

      const recNotif = notifRes.body.notifications.find((n) => n.template === "APPLICATION_RECOMMENDED");
      expect(recNotif).toBeDefined();
      expect(recNotif.title).toBe("KYC Verified & Recommended");
      expect(recNotif.message).toContain("recommended for credit underwriting");
    });

    it("creates APPLICATION_APPROVED when final status transitions to APPROVED", async () => {
      const res = await request(app)
        .patch(`/applications/${applicationA.id}/status`)
        .set("Authorization", `Bearer ${tokenAdmin}`)
        .send({ status: "APPROVED", note: "Final underwriting verification completed successfully." });

      expect(res.status).toBe(200);

      const notifRes = await request(app)
        .get("/notifications")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(notifRes.status).toBe(200);
      expect(notifRes.body.unreadCount).toBe(5);

      const approvedNotif = notifRes.body.notifications.find((n) => n.template === "APPLICATION_APPROVED");
      expect(approvedNotif).toBeDefined();
      expect(approvedNotif.title).toBe("Application Approved");
      expect(approvedNotif.message).toContain("Final underwriting verification completed successfully");
    });

    it("creates APPLICATION_REJECTED on review recommendation REJECT", async () => {
      const reviewRes = await request(app)
        .post(`/applications/${applicationA.id}/review`)
        .set("Authorization", `Bearer ${tokenOfficer}`)
        .send({
          recommendation: "REJECT",
          reason: "Identity verification mismatch in photo ID",
        });

      expect(reviewRes.status).toBe(201);

      const notifRes = await request(app)
        .get("/notifications")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(notifRes.status).toBe(200);
      expect(notifRes.body.unreadCount).toBe(6);

      const rejNotif = notifRes.body.notifications.find((n) => n.template === "APPLICATION_REJECTED");
      expect(rejNotif).toBeDefined();
      expect(rejNotif.title).toBe("Review Declined");
      expect(rejNotif.message).toContain("Identity verification mismatch in photo ID");
    });

    it("creates APPLICATION_STATUS_CHANGED on general status update", async () => {
      const res = await request(app)
        .patch(`/applications/${applicationA.id}/status`)
        .set("Authorization", `Bearer ${tokenOfficer}`)
        .send({ status: "DRAFT", note: "Application reopened for applicant edits" });

      expect(res.status).toBe(200);

      const notifRes = await request(app)
        .get("/notifications")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(notifRes.status).toBe(200);
      expect(notifRes.body.unreadCount).toBe(7);

      const statusChangedNotif = notifRes.body.notifications.find((n) => n.template === "APPLICATION_STATUS_CHANGED");
      expect(statusChangedNotif).toBeDefined();
      expect(statusChangedNotif.title).toBe("Application Status Updated");
      expect(statusChangedNotif.message).toContain("Application reopened for applicant edits");
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  describe("3. Mark-As-Read & Filtering Operations", () => {
    let targetNotifId;

    it("allows filtering notifications by status (UNREAD vs READ)", async () => {
      const unreadRes = await request(app)
        .get("/notifications?status=UNREAD")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(unreadRes.status).toBe(200);
      expect(unreadRes.body.notifications.length).toBe(7);
      targetNotifId = unreadRes.body.notifications[0].id;

      const readRes = await request(app)
        .get("/notifications?status=READ")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(readRes.status).toBe(200);
      expect(readRes.body.notifications.length).toBe(0);
    });

    it("marks an individual notification as read via PATCH /notifications/:id/read", async () => {
      const res = await request(app)
        .patch(`/notifications/${targetNotifId}/read`)
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.notification.status).toBe("READ");
      expect(res.body.notification.isRead).toBe(true);
      expect(res.body.notification.readAt).toBeDefined();

      // Verify unread count decremented to 6
      const countRes = await request(app)
        .get("/notifications/unread-count")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(countRes.status).toBe(200);
      expect(countRes.body.unreadCount).toBe(6);
    });

    it("marks all unread notifications as read via PATCH /notifications/read-all", async () => {
      const res = await request(app)
        .patch("/notifications/read-all")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.markedCount).toBe(6); // 6 remaining unread

      // Verify unread count is now 0
      const countRes = await request(app)
        .get("/notifications/unread-count")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(countRes.status).toBe(200);
      expect(countRes.body.unreadCount).toBe(0);

      // Verify /notifications returns all 7 as read
      const notifRes = await request(app)
        .get("/notifications")
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(notifRes.body.notifications.every((n) => n.isRead === true)).toBe(true);
      expect(notifRes.body.unreadCount).toBe(0);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  describe("4. Strict Role-Based Access Control & Applicant Isolation", () => {
    it("denies access to staff roles (OFFICER, MANAGER, ADMIN)", async () => {
      const officerRes = await request(app)
        .get("/notifications")
        .set("Authorization", `Bearer ${tokenOfficer}`);

      expect(officerRes.status).toBe(403);
      expect(officerRes.body.error).toContain("restricted to applicants");

      const adminRes = await request(app)
        .get("/notifications/unread-count")
        .set("Authorization", `Bearer ${tokenAdmin}`);

      expect(adminRes.status).toBe(403);

      const staffMarkRes = await request(app)
        .patch("/notifications/read-all")
        .set("Authorization", `Bearer ${tokenOfficer}`);

      expect(staffMarkRes.status).toBe(403);
    });

    it("prevents Applicant B from accessing or modifying Applicant A's notifications", async () => {
      // Applicant B has 0 notifications
      const resB = await request(app)
        .get("/notifications")
        .set("Authorization", `Bearer ${tokenApplicantB}`);

      expect(resB.status).toBe(200);
      expect(resB.body.notifications).toHaveLength(0);
      expect(resB.body.unreadCount).toBe(0);

      // Applicant B attempting to mark Applicant A's notification returns 404
      const existingJob = await prisma.outboxJob.findFirst({
        where: { userId: applicantA.id, channel: "IN_APP" },
      });
      expect(existingJob).toBeDefined();

      const crossRes = await request(app)
        .patch(`/notifications/${existingJob.id}/read`)
        .set("Authorization", `Bearer ${tokenApplicantB}`);

      expect(crossRes.status).toBe(404);
    });

    it("rejects unauthenticated requests with 401 Unauthorized", async () => {
      const res = await request(app).get("/notifications");
      expect(res.status).toBe(401);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  describe("5. Outbox Worker Deduplication & Worker Independence", () => {
    it("deduplicates identical in-app notification eventId via unique constraint", async () => {
      const countBefore = await prisma.outboxJob.count({
        where: { userId: applicantA.id, channel: "IN_APP" },
      });

      // Submit identical application submission event
      const res = await request(app)
        .post(`/applications/${applicationA.id}/submit`)
        .set("Authorization", `Bearer ${tokenApplicantA}`);

      expect(res.status).toBe(200);

      const countAfter = await prisma.outboxJob.count({
        where: { userId: applicantA.id, channel: "IN_APP" },
      });

      // No duplicate job inserted for same eventId + channel
      expect(countAfter).toBe(countBefore);
    });

    it("ensures processOutboxBatch processes EMAIL jobs while keeping IN_APP jobs in DB", async () => {
      const batchRes = await processOutboxBatch(50);
      expect(batchRes).toBeDefined();

      // IN_APP jobs are intact and not modified to COMPLETED
      const inAppJobs = await prisma.outboxJob.findMany({
        where: { userId: applicantA.id, channel: "IN_APP" },
      });

      expect(inAppJobs.length).toBeGreaterThanOrEqual(7);
      // All IN_APP statuses remain either READ or UNREAD (never COMPLETED or FAILED)
      expect(inAppJobs.every((j) => ["READ", "UNREAD"].includes(j.status))).toBe(true);
    });
  });
});
