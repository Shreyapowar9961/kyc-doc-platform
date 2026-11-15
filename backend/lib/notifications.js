// backend/lib/notifications.js
/**
 * Durable Transactional Notification Dispatcher & Outbox Processor.
 * Implements In-App Notification Delivery & Email Dispatch:
 * - Transactional insertion of OutboxJob alongside business events (ACID)
 * - Deterministic eventId deduplication via @@unique([eventId, channel])
 * - Replaces WhatsApp with In-App Notifications (bell, unread counts, mark-as-read, SSE)
 * - Preserves transactional Resend email dispatching
 * - Accurate review recommendation notification mapping:
 *     APPROVE -> KYC_RECOMMENDED (email) & APPLICATION_RECOMMENDED (in-app)
 *     NEED_MORE_DOCUMENTS -> KYC_ADDITIONAL_DOCUMENTS_REQUIRED (email) & ADDITIONAL_DOCUMENTS_REQUIRED (in-app)
 *     REJECT -> KYC_REVIEW_DECLINED (email) & APPLICATION_REJECTED (in-app)
 * - Application lifecycle events: SUBMITTED, UNDER_REVIEW, RECOMMENDED, APPROVED, REJECTED, STATUS_CHANGED
 * - In-process mutex (isProcessing) preventing overlapping worker executions
 * - Safe atomic job claiming (updateMany) protecting against concurrent worker duplicate dispatches
 * - Stale job recovery for jobs stuck in PROCESSING (> 5 min)
 * - Exponential backoff retry recovery for transient failures up to maxAttempts
 * - PII sanitization: Zero PAN, Aadhaar, financial data, or KYC documents in messages
 */

const os = require("os");
const EventEmitter = require("events");
const prisma = require("./prisma");
const { getEmailProvider } = require("./providers/email");
const { getWhatsAppProvider } = require("./providers/whatsapp");
const { maskEmail, maskPhone } = require("./otp");

const APP_PORTAL_URL = process.env.APP_PORTAL_URL || "http://localhost:3000";
const WORKER_ID = `worker_${process.pid}_${os.hostname()}`;

const notificationEmitter = new EventEmitter();
notificationEmitter.setMaxListeners(200);

let isProcessing = false;
let workerTimer = null;
let isWorkerActive = false;

/**
 * Reusable helper to enqueue in-app notifications with deterministic deduplication.
 * Updates are idempotent: duplicate eventId won't produce duplicate records.
 */
async function enqueueInAppNotification(tx, { userId, eventId, template, payload }) {
  const db = tx || prisma;
  if (!db || !db.outboxJob) return null;

  let inAppJob = null;
  const maskedUser = `User_${userId ? String(userId).slice(-6) : "UNKNOWN"}`;

  if (typeof db.outboxJob.upsert === "function") {
    inAppJob = await db.outboxJob.upsert({
      where: {
        eventId_channel: {
          eventId,
          channel: "IN_APP",
        },
      },
      update: {}, // Deduplicated; if already exists, do not overwrite
      create: {
        eventId,
        channel: "IN_APP",
        userId,
        recipientMasked: maskedUser,
        template,
        payload,
        status: "UNREAD",
      },
    });
  } else if (typeof db.outboxJob.create === "function") {
    inAppJob = await db.outboxJob.create({
      data: {
        eventId,
        channel: "IN_APP",
        userId,
        recipientMasked: maskedUser,
        template,
        payload,
        status: "UNREAD",
      },
    });
  }

  if (inAppJob && notificationEmitter) {
    notificationEmitter.emit("notification", {
      userId,
      notification: {
        id: inAppJob.id,
        template: inAppJob.template,
        title: payload.title || inAppJob.template,
        message: payload.message || "",
        applicationId: payload.applicationId || null,
        link: payload.link || (payload.applicationId ? `/applications/${payload.applicationId}` : null),
        status: inAppJob.status,
        isRead: false,
        createdAt: inAppJob.createdAt,
      },
    });
  }

  return inAppJob;
}

/**
 * Enqueue submission notifications inside an ACID Prisma transaction.
 * 1. Mandatory Email acknowledgement via Resend
 * 2. In-App Notification (replaces WhatsApp)
 */
async function enqueueSubmissionNotifications(tx, { application, applicant }) {
  const cycle = application.submissionCycle || 1;
  const eventId = `app_sub_${application.id}_cycle_${cycle}`;

  // 1. Mandatory Email Acknowledgement to Applicant (Idempotent via upsert)
  if (typeof tx.outboxJob.upsert === "function") {
    await tx.outboxJob.upsert({
      where: {
        eventId_channel: {
          eventId,
          channel: "EMAIL",
        },
      },
      update: {},
      create: {
        eventId,
        channel: "EMAIL",
        userId: applicant.id,
        recipientMasked: maskEmail(applicant.email),
        template: "APPLICATION_SUBMITTED",
        payload: {
          applicationId: application.id,
          submissionCycle: cycle,
          documentsCount: application.documents ? application.documents.length : 0,
        },
        status: "PENDING",
      },
    });
  } else {
    try {
      await tx.outboxJob.create({
        data: {
          eventId,
          channel: "EMAIL",
          userId: applicant.id,
          recipientMasked: maskEmail(applicant.email),
          template: "APPLICATION_SUBMITTED",
          payload: {
            applicationId: application.id,
            submissionCycle: cycle,
            documentsCount: application.documents ? application.documents.length : 0,
          },
          status: "PENDING",
        },
      });
    } catch (_) {}
  }

  // 2. In-App Notification for Application Submitted
  await enqueueInAppNotification(tx, {
    userId: applicant.id,
    eventId: `inapp_${eventId}`,
    template: "APPLICATION_SUBMITTED",
    payload: {
      title: "Application Submitted",
      message: `Application reference ${application.id} has been successfully submitted and is under verification.`,
      applicationId: application.id,
      applicationTitle: application.title || null,
      submissionCycle: cycle,
      status: "SUBMITTED",
      link: `/applications/${application.id}`,
    },
  });
}

/**
 * Enqueue review notifications inside an ACID Prisma transaction.
 * 1. Distinct Email notification
 * 2. In-App Notification tailored to review recommendation
 */
async function enqueueReviewNotifications(tx, { review, application, applicant }) {
  const eventId = `rev_dec_${review.id}_action_${review.recommendation}`;

  let emailTemplate = "KYC_ADDITIONAL_DOCUMENTS_REQUIRED";
  let inAppTemplate = "ADDITIONAL_DOCUMENTS_REQUIRED";
  let inAppTitle = "Additional Documents Required";
  let inAppMessage = `Additional documentation is required for application reference ${application.id}: ${review.reason}`;

  if (review.recommendation === "APPROVE") {
    emailTemplate = "KYC_RECOMMENDED";
    inAppTemplate = "APPLICATION_RECOMMENDED";
    inAppTitle = "KYC Verified & Recommended";
    inAppMessage = `KYC verification for application reference ${application.id} has been verified and recommended for credit underwriting.`;
  } else if (review.recommendation === "REJECT") {
    emailTemplate = "KYC_REVIEW_DECLINED";
    inAppTemplate = "APPLICATION_REJECTED";
    inAppTitle = "Review Declined";
    inAppMessage = `Verification for application reference ${application.id} was declined: ${review.reason}`;
  } else if (review.recommendation === "NEED_MORE_DOCUMENTS") {
    emailTemplate = "KYC_ADDITIONAL_DOCUMENTS_REQUIRED";
    inAppTemplate = "ADDITIONAL_DOCUMENTS_REQUIRED";
    inAppTitle = "Additional Documents Required";
    inAppMessage = `Additional documentation is required for application reference ${application.id}: ${review.reason}`;
  }

  // 1. Email Notification to Applicant (Idempotent via upsert)
  if (typeof tx.outboxJob.upsert === "function") {
    await tx.outboxJob.upsert({
      where: {
        eventId_channel: {
          eventId,
          channel: "EMAIL",
        },
      },
      update: {},
      create: {
        eventId,
        channel: "EMAIL",
        userId: applicant.id,
        recipientMasked: maskEmail(applicant.email),
        template: emailTemplate,
        payload: {
          applicationId: application.id,
          recommendation: review.recommendation,
          reason: review.reason,
        },
        status: "PENDING",
      },
    });
  } else {
    try {
      await tx.outboxJob.create({
        data: {
          eventId,
          channel: "EMAIL",
          userId: applicant.id,
          recipientMasked: maskEmail(applicant.email),
          template: emailTemplate,
          payload: {
            applicationId: application.id,
            recommendation: review.recommendation,
            reason: review.reason,
          },
          status: "PENDING",
        },
      });
    } catch (_) {}
  }

  // 2. In-App Notification (replaces WhatsApp)
  await enqueueInAppNotification(tx, {
    userId: applicant.id,
    eventId: `inapp_${eventId}`,
    template: inAppTemplate,
    payload: {
      title: inAppTitle,
      message: inAppMessage,
      applicationId: application.id,
      recommendation: review.recommendation,
      reason: review.reason,
      status: application.status,
      link: `/applications/${application.id}`,
    },
  });
}

/**
 * Enqueue notification for application status changes (e.g. UNDER_REVIEW, APPROVED, REJECTED).
 */
async function enqueueStatusChangeNotification(tx, { application, applicant, previousStatus, nextStatus, customMessage }) {
  let template = "APPLICATION_STATUS_CHANGED";
  let title = "Application Status Updated";
  let message = customMessage || `Status for application reference ${application.id} has changed from ${previousStatus || "previous"} to ${nextStatus}.`;

  if (nextStatus === "UNDER_REVIEW") {
    template = "DOCUMENTS_UNDER_REVIEW";
    title = "Documents Under Review";
    message = customMessage || `Your documents for application reference ${application.id} are currently under review by loan operations.`;
  } else if (nextStatus === "APPROVED") {
    template = "APPLICATION_APPROVED";
    title = "Application Approved";
    message = customMessage || `Congratulations! Application reference ${application.id} has been approved.`;
  } else if (nextStatus === "RECOMMENDED") {
    template = "APPLICATION_RECOMMENDED";
    title = "Application Recommended";
    message = customMessage || `Application reference ${application.id} has been recommended for underwriting.`;
  } else if (nextStatus === "REJECTED") {
    template = "APPLICATION_REJECTED";
    title = "Application Rejected";
    message = customMessage || `Application reference ${application.id} could not be approved.`;
  }

  const eventId = `inapp_status_${application.id}_${nextStatus}_${Date.now()}`;

  return await enqueueInAppNotification(tx, {
    userId: applicant.id,
    eventId,
    template,
    payload: {
      title,
      message,
      applicationId: application.id,
      previousStatus: previousStatus || null,
      status: nextStatus,
      link: `/applications/${application.id}`,
    },
  });
}

/**
 * Render templates for Email.
 * Ensures recommendation is never described as final loan approval.
 */
function renderMessage(template, payload, user) {
  const appId = payload.applicationId || "N/A";
  const portalUrl = `${APP_PORTAL_URL}/applications/${appId}`;
  const submissionDate = new Date().toLocaleDateString("en-IN", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  if (template === "ACCOUNT_ACTIVATION") {
    const activationUrl = `${APP_PORTAL_URL}/activate?token=${encodeURIComponent(payload.activationToken || "")}`;
    return {
      emailSubject: "Action Required – Activate Your KYC Platform Account",
      emailHtml: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
          <h2 style="color: #1e293b; margin-top: 0;">Activate Your Account</h2>
          <p>Dear Applicant,</p>
          <p>Thank you for registering with the Intelligent KYC &amp; Loan Document Platform.</p>
          <p>Please click the button below within 24 hours to activate your account and verify your email address:</p>
          <p style="margin: 24px 0;"><a href="${activationUrl}" style="background-color: #4f46e5; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block; font-weight: bold; font-size: 14px;">Activate Account</a></p>
          <p style="font-size: 13px; color: #64748b; margin-top: 20px; line-height: 1.5;">Or copy and paste this link into your browser:<br/><a href="${activationUrl}" style="color: #4f46e5; word-break: break-all;">${activationUrl}</a></p>
          <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
          <p style="font-size: 12px; color: #94a3b8; margin-bottom: 0;">If you did not request this account, please disregard this email.</p>
        </div>
      `,
      emailText: `Dear Applicant,\n\nThank you for registering with the Intelligent KYC & Loan Document Platform.\n\nPlease click the link below within 24 hours to activate your account and verify your email address:\n${activationUrl}\n\nIf you did not request this account, please disregard this email.\n\nThank you,\nKYC & Loan Document Platform`,
      whatsAppText: `Activate your KYC Platform account: ${activationUrl}`,
    };
  }

  if (template === "PIN_RECOVERY") {
    const resetUrl = `${APP_PORTAL_URL}/pin/reset?token=${encodeURIComponent(payload.recoveryToken || "")}`;
    return {
      emailSubject: "Security Notice – Reset Your Applicant PIN",
      emailHtml: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
          <h2 style="color: #1e293b; margin-top: 0;">PIN Reset Request</h2>
          <p>Dear Applicant,</p>
          <p>We received a request to reset the security PIN for your KYC Platform account.</p>
          <p>Please click the button below within 15 minutes to establish a new 8-digit PIN:</p>
          <p style="margin: 24px 0;"><a href="${resetUrl}" style="background-color: #4f46e5; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block; font-weight: bold; font-size: 14px;">Reset My PIN</a></p>
          <p style="font-size: 13px; color: #64748b; margin-top: 20px; line-height: 1.5;">Or copy and paste this link into your browser:<br/><a href="${resetUrl}" style="color: #4f46e5; word-break: break-all;">${resetUrl}</a></p>
          <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
          <p style="font-size: 12px; color: #94a3b8; margin-bottom: 0;">If you did not initiate this request, please contact an authorized loan officer immediately.</p>
        </div>
      `,
      emailText: `Dear Applicant,\n\nWe received a request to reset your security PIN.\n\nPlease click the link below within 15 minutes to establish a new 8-digit PIN:\n${resetUrl}\n\nIf you did not initiate this request, please contact an authorized loan officer immediately.\n\nThank you,\nKYC & Loan Document Platform`,
      whatsAppText: `Reset your KYC security PIN: ${resetUrl}`,
    };
  }

  if (template === "APPLICATION_SUBMITTED") {
    return {
      emailSubject: "Application Submitted Successfully – KYC & Loan Document Platform",
      emailHtml: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <h2 style="color: #1e293b;">Application Submitted Successfully</h2>
          <p>Dear Applicant,</p>
          <p>Your application has been successfully submitted.</p>
          <table style="border-collapse: collapse; margin: 16px 0;">
            <tr>
              <td style="padding: 6px 12px; font-weight: bold;">Application Reference:</td>
              <td style="padding: 6px 12px;">${appId}</td>
            </tr>
            <tr>
              <td style="padding: 6px 12px; font-weight: bold;">Submission Date:</td>
              <td style="padding: 6px 12px;">${submissionDate}</td>
            </tr>
          </table>
          <p>You can log in to your account to view your application details and track its progress:</p>
          <p><a href="${portalUrl}" style="background-color: #4f46e5; color: white; padding: 10px 20px; text-decoration: none; border-radius: 6px; display: inline-block;">View Application</a></p>
          <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
          <p style="font-size: 12px; color: #64748b;">Thank you,<br/>KYC &amp; Loan Document Platform</p>
        </div>
      `,
      emailText: `Dear Applicant,\n\nYour application has been successfully submitted.\n\nApplication Reference: ${appId}\nSubmission Date: ${submissionDate}\n\nYou can log in to your account to view your application details and track its progress:\n${portalUrl}\n\nThank you,\nKYC & Loan Document Platform`,
      whatsAppText: `Your application reference ${appId} has been successfully submitted and is under verification. View: ${portalUrl}`,
    };
  }

  if (template === "KYC_RECOMMENDED") {
    return {
      emailSubject: "KYC Documents Verified – Recommended for Underwriting",
      emailHtml: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <p>Dear Applicant,</p>
          <p>Your KYC documents for application reference <strong>${appId}</strong> have been verified and recommended for credit underwriting.</p>
          <p style="font-size: 13px; color: #475569;"><em>Notice: This confirmation reflects KYC document validation. Final loan approval remains subject to formal underwriting decision.</em></p>
          <p><a href="${portalUrl}">Track Application Status &rarr;</a></p>
          <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
          <p style="font-size: 12px; color: #64748b;">Thank you,<br/>KYC &amp; Loan Document Platform</p>
        </div>
      `,
      emailText: `Dear Applicant,\n\nYour KYC documents for application reference ${appId} have been verified and recommended for credit underwriting.\n\nNotice: This confirmation reflects KYC document validation. Final loan approval remains subject to formal underwriting decision.\n\nTrack status: ${portalUrl}\n\nThank you,\nKYC & Loan Document Platform`,
      whatsAppText: `Your application reference ${appId} has been verified and recommended for underwriting. Track status: ${portalUrl}`,
    };
  }

  if (template === "KYC_ADDITIONAL_DOCUMENTS_REQUIRED") {
    return {
      emailSubject: "Action Required – Additional Documentation Needed",
      emailHtml: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <p>Dear Applicant,</p>
          <p>Our verification team reviewed application reference <strong>${appId}</strong> and requires additional documentation to complete verification.</p>
          <p>Please log in to your portal to review requested items and upload fresh copies:</p>
          <p><a href="${portalUrl}" style="background-color: #d97706; color: white; padding: 10px 20px; text-decoration: none; border-radius: 6px; display: inline-block;">Upload Requested Documents</a></p>
          <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
          <p style="font-size: 12px; color: #64748b;">Thank you,<br/>KYC &amp; Loan Document Platform</p>
        </div>
      `,
      emailText: `Dear Applicant,\n\nOur verification team reviewed application reference ${appId} and requires additional documentation to complete verification.\n\nPlease log in to upload requested documents: ${portalUrl}\n\nThank you,\nKYC & Loan Document Platform`,
      whatsAppText: `Your application reference ${appId} requires additional documentation to complete verification. Please log in to upload requested files: ${portalUrl}`,
    };
  }

  if (template === "KYC_REVIEW_DECLINED") {
    return {
      emailSubject: "Status Update – Verification Review Decision",
      emailHtml: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <p>Dear Applicant,</p>
          <p>We regret to inform you that your KYC verification for application reference <strong>${appId}</strong> could not be approved by loan operations.</p>
          <p>You may log in to view the decision notes and consult support:</p>
          <p><a href="${portalUrl}">View Decision Details &rarr;</a></p>
          <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
          <p style="font-size: 12px; color: #64748b;">Thank you,<br/>KYC &amp; Loan Document Platform</p>
        </div>
      `,
      emailText: `Dear Applicant,\n\nWe regret to inform you that your KYC verification for application reference ${appId} could not be approved by credit operations.\n\nPlease log in to view decision details:\n${portalUrl}\n\nThank you,\nKYC & Loan Document Platform`,
      whatsAppText: `Your application reference ${appId} could not be approved by credit operations. Please log in to view decision details: ${portalUrl}`,
    };
  }

  // Fallback / Generic notification
  return {
    emailSubject: "Application Status Update – KYC & Loan Document Platform",
    emailHtml: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
        <p>Dear Applicant,</p>
        <p>Your application reference <strong>${appId}</strong> has received an update.</p>
        <p><a href="${portalUrl}">View Application Details &rarr;</a></p>
      </div>
    `,
    emailText: `Dear Applicant,\n\nYour application reference ${appId} has received an update.\n\nView details: ${portalUrl}`,
    whatsAppText: `Your application reference ${appId} has an updated status. Please log in to your account: ${portalUrl}`,
  };
}

/**
 * Process pending Outbox jobs (strictly EMAIL channel).
 * In-app notifications are directly accessible via /notifications API and don't need external polling dispatch.
 */
async function processOutboxBatch(limit = 10, options = {}) {
  const skipMutex = Boolean(options.skipMutex);
  if (!skipMutex && isProcessing) {
    return { processed: 0, skipped: true, reason: "ALREADY_PROCESSING" };
  }

  if (!skipMutex) {
    isProcessing = true;
  }

  try {
    const now = new Date();
    const staleLockThreshold = new Date(Date.now() - 5 * 60 * 1000); // 5 minutes stale lock

    // Only process external outbound channels (EMAIL, WHATSAPP), skip IN_APP jobs
    const jobs = await prisma.outboxJob.findMany({
      where: {
        channel: { in: ["EMAIL", "WHATSAPP"] },
        OR: [
          {
            status: "PENDING",
            OR: [
              { nextRetryAt: null },
              { nextRetryAt: { lte: now } },
            ],
          },
          {
            status: "PROCESSING",
            lockedAt: { not: null, lte: staleLockThreshold },
          },
        ],
      },
      take: limit,
      orderBy: { createdAt: "asc" },
    });

    if (!jobs || jobs.length === 0) return { processed: 0 };

    const emailProvider = getEmailProvider();
    let processedCount = 0;

    for (const job of jobs) {
      const claimWhere = {
        id: job.id,
      };

      if (job.status === "PENDING") {
        claimWhere.status = "PENDING";
      } else if (job.status === "PROCESSING" && job.lockedAt) {
        claimWhere.status = "PROCESSING";
        claimWhere.lockedAt = job.lockedAt;
        claimWhere.AND = [
          { lockedAt: { not: null } },
          { lockedAt: { lte: staleLockThreshold } },
        ];
      } else {
        continue;
      }

      const claimResult = await prisma.outboxJob.updateMany({
        where: claimWhere,
        data: {
          status: "PROCESSING",
          lockedAt: new Date(),
          lockedBy: WORKER_ID,
        },
      });

      if (claimResult.count === 0) {
        continue;
      }

      try {
        const user = await prisma.user.findUnique({
          where: { id: job.userId },
          select: { id: true, email: true, phone: true, isPhoneVerified: true },
        });

        if (!user) {
          throw new Error(`Target user ${job.userId} no longer exists`);
        }

        const rendered = renderMessage(job.template, job.payload, user);

        if (job.channel === "WHATSAPP") {
          const whatsAppProvider = getWhatsAppProvider();
          if (whatsAppProvider && typeof whatsAppProvider.sendMessage === "function") {
            const sendRes = await whatsAppProvider.sendMessage({
              to: user.phone,
              template: job.template,
              payload: job.payload,
              messageText: rendered.whatsAppText || rendered.emailText,
            });
            console.log(`[NotificationWorker] Dispatched WHATSAPP to ${maskPhone(user.phone || "")} via ${sendRes?.provider || "whatsapp"}`);
          }
        } else {
          const sendRes = await emailProvider.sendEmail({
            to: user.email,
            subject: rendered.emailSubject,
            htmlContent: rendered.emailHtml,
            textContent: rendered.emailText,
          });
          console.log(`[NotificationWorker] Dispatched EMAIL to ${maskEmail(user.email)} via ${sendRes?.provider || "email"}: messageId=${sendRes?.messageId || "ok"}`);
        }

        // Mark COMPLETED
        await prisma.outboxJob.update({
          where: { id: job.id },
          data: {
            status: "COMPLETED",
            lockedAt: null,
            lockedBy: null,
          },
        });
        processedCount++;
      } catch (err) {
        console.error(`Failed to process OutboxJob ${job.id}:`, err.message);
        const newAttempts = job.attempts + 1;
        const isFinal = newAttempts >= job.maxAttempts;
        const status = isFinal ? "FAILED" : "PENDING";
        const backoffMs = Math.min(1000 * Math.pow(2, newAttempts), 300000);
        await prisma.outboxJob.update({
          where: { id: job.id },
          data: {
            attempts: newAttempts,
            status,
            lastError: err.message,
            nextRetryAt: isFinal ? null : new Date(Date.now() + backoffMs),
            lockedAt: null,
            lockedBy: null,
          },
        });
      }
    }

    return { processed: processedCount };
  } finally {
    if (!skipMutex) {
      isProcessing = false;
    }
  }
}

/**
 * Start recurring background poller to process pending email jobs.
 */
function startOutboxWorker(intervalMs = 30000) {
  if (workerTimer) return;
  isWorkerActive = true;

  processOutboxBatch().catch((err) => {
    console.error("Outbox startup sweep error:", err.message);
  });

  workerTimer = setInterval(() => {
    processOutboxBatch().catch((err) => {
      console.error("Outbox background poll error:", err.message);
    });
  }, intervalMs);

  if (workerTimer.unref) {
    workerTimer.unref();
  }
}

/**
 * Gracefully stop outbox poller.
 */
async function stopOutboxWorker() {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
  isWorkerActive = false;
  let waitCount = 0;
  while (isProcessing && waitCount < 50) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    waitCount++;
  }
}

function isOutboxWorkerRunning() {
  return isWorkerActive;
}

module.exports = {
  APP_PORTAL_URL,
  notificationEmitter,
  renderMessage,
  enqueueInAppNotification,
  enqueueSubmissionNotifications,
  enqueueReviewNotifications,
  enqueueStatusChangeNotification,
  processOutboxBatch,
  startOutboxWorker,
  stopOutboxWorker,
  isOutboxWorkerRunning,
};
