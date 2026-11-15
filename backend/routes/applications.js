// backend/routes/applications.js
/**
 * Applications API Endpoints.
 * Implements BRD v2.0 Section 14 (BR1, BR2, BR3, BR4, BR5, BR7, BR8, BR9, BR10).
 */

const express = require("express");
const multer = require("multer");
const path = require("path");
const { v4: uuidv4 } = require("uuid");
const { z } = require("zod");

const prisma = require("../lib/prisma");
const { logAudit } = require("../lib/audit");
const { authenticate } = require("../middleware/auth");
const {
  requireRole,
  requireApplicationAccess,
  requireDraftOwner,
} = require("../middleware/ownership");
const storage = require("../lib/storage");
const mlClient = require("../lib/mlClient");
const { performCrossChecks } = require("../lib/crossCheck");
const { verifyDocumentAuthenticity } = require("../lib/verification");
const { maskAadhaar, maskPAN, sanitizeSensitiveData } = require("../utils/sanitizeSensitiveData");
const {
  enqueueSubmissionNotifications,
  enqueueReviewNotifications,
  enqueueStatusChangeNotification,
  processOutboxBatch,
} = require("../lib/notifications");
const router = express.Router();

// ─── Multer configuration (Memory storage for direct pipeline processing) ────
const MAX_UPLOAD_MB = parseInt(process.env.MAX_UPLOAD_MB || "10", 10);
const ALLOWED_EXTS = [".pdf", ".png", ".jpg", ".jpeg", ".tiff", ".bmp"];
const ALLOWED_MIMES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/tiff",
  "image/bmp",
];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_MB * 1024 * 1024,
    files: 15,
  },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTS.includes(ext)) {
      const err = new Error(`File extension ${ext} is not supported. Use PDF, PNG, JPG, TIFF, BMP.`);
      err.status = 415;
      return cb(err);
    }
    if (!ALLOWED_MIMES.includes(file.mimetype)) {
      const err = new Error(`MIME type ${file.mimetype} is not permitted.`);
      err.status = 415;
      return cb(err);
    }
    cb(null, true);
  },
});

function validateMagicBytes(buffer, ext) {
  if (!buffer || buffer.length < 4) return false;
  // PDF: %PDF (25 50 44 46)
  if (ext === ".pdf") {
    return buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46;
  }
  // PNG: 89 50 4E 47
  if (ext === ".png") {
    return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47;
  }
  // JPEG: FF D8 FF
  if (ext === ".jpg" || ext === ".jpeg") {
    return buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF;
  }
  // BMP: 42 4D (BM)
  if (ext === ".bmp") {
    return buffer[0] === 0x42 && buffer[1] === 0x4D;
  }
  // TIFF: 49 49 2A 00 or 4D 4D 00 2A
  if (ext === ".tiff") {
    return (
      (buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2A) ||
      (buffer[0] === 0x4D && buffer[1] === 0x4D && buffer[2] === 0x2A)
    );
  }
  return true;
}

// ─── POST /applications — Create a new DRAFT application ─────────────────────
router.post("/", authenticate, requireRole("APPLICANT"), async (req, res, next) => {
  try {
    const title = req.body.title?.trim() || `Loan Application ${new Date().toLocaleDateString()}`;

    const application = await prisma.application.create({
      data: {
        applicantId: req.user.id,
        title,
        status: "DRAFT",
      },
    });

    await logAudit({
      userId: req.user.id,
      action: "APPLICATION_CREATE",
      details: { applicationId: application.id, title },
    });

    res.status(201).json({ application });
  } catch (err) {
    next(err);
  }
});

// ─── GET /applications — List applications based on role ─────────────────────
router.get("/", authenticate, async (req, res, next) => {
  try {
    const user = req.user;
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 10));
    const skip = (page - 1) * limit;

    let where = {};
    if (user.role === "APPLICANT") {
      where = { applicantId: user.id };
    } else if (["OFFICER"].includes(user.role)) {
      // Staff see submitted applications
      where = { status: { in: ["SUBMITTED", "UNDER_REVIEW", "RECOMMENDED"] } };
    } else if (["ADMIN", "AUDITOR"].includes(user.role)) {
      // Admins and Auditors have platform-wide oversight to view applications
      where = {};
    } else {
      return res.status(403).json({ error: "Access denied" });
    }

    const applications = await prisma.application.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
      include: {
        applicant: { select: { id: true, name: true, email: true } },
        reviews: {
          select: { id: true, recommendation: true, reason: true, createdAt: true },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
        _count: { select: { documents: true, checks: true, reviews: true } },
      },
    });
    const total = await prisma.application.count({ where });

    res.json({
      applications,
      pagination: { total, page, limit, pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    next(err);
  }
});

// ─── GET /applications/:id — Detail with documents & checks ──────────────────
router.get("/:id", authenticate, requireApplicationAccess, (req, res) => {
  const app = req.application;
  const isAdmin = req.user.role === "ADMIN";

  // Enrich documents with verification & mask internal storage paths
  const safeDocuments = app.documents.map((d) => {
    let extractedFields = (d.extractedFields && typeof d.extractedFields === "object") ? sanitizeSensitiveData(d.extractedFields) : {};
    let verification = extractedFields.verification;
    if (!verification) {
      verification = verifyDocumentAuthenticity({
        docClass: d.class,
        text: maskPAN(maskAadhaar(d.text || "")),
        confidence: d.confidence,
        ocrChars: d.ocrChars || 0,
        extractedFields,
      });
      extractedFields.verification = verification;
    }

    if (isAdmin) {
      // ADMIN access restriction: document content (text) and extracted fields are withheld
      return {
        id: d.id,
        applicationId: d.applicationId,
        originalName: d.originalName,
        class: d.class,
        confidence: d.confidence,
        outcome: d.outcome,
        ocrChars: d.ocrChars,
        fileSize: d.fileSize,
        mimeType: d.mimeType,
        uploadDate: d.uploadDate,
        extractedFields: null,
      };
    }

    return {
      id: d.id,
      applicationId: d.applicationId,
      originalName: d.originalName,
      class: d.class,
      confidence: d.confidence,
      outcome: d.outcome,
      ocrChars: d.ocrChars,
      extractedFields,
      verification,
      fileSize: d.fileSize,
      mimeType: d.mimeType,
      uploadDate: d.uploadDate,
    };
  });

  const totalDocs = safeDocuments.length;
  const avgScore = totalDocs > 0
    ? Math.round(safeDocuments.reduce((sum, d) => sum + (d.verification?.authenticityScore || 0), 0) / totalDocs)
    : 0;

  let dossierStatus = "INCOMPLETE";
  if (totalDocs > 0) {
    dossierStatus = avgScore >= 80 ? "AUTHENTIC" : avgScore >= 60 ? "NEEDS_REVIEW" : "UNVERIFIED";
  }

  const liveChecks = performCrossChecks(app.documents);

  res.json({
    application: {
      ...app,
      documents: safeDocuments,
      dossierVerification: {
        overallScore: avgScore,
        status: dossierStatus,
        totalDocuments: totalDocs,
        crossChecks: liveChecks,
      },
    },
  });
});

// ─── POST /applications/:id/documents — Multi-file upload ────────────────────
router.post(
  "/:id/documents",
  authenticate,
  requireApplicationAccess,
  requireDraftOwner,
  (req, res, next) => {
    upload.array("files", 15)(req, res, (err) => {
      if (err) {
        if (err.code === "LIMIT_FILE_SIZE") {
          err.status = 413;
          err.message = `File too large. Maximum allowed file size is ${MAX_UPLOAD_MB}MB.`;
        }
        return next(err);
      }
      next();
    });
  },
  async (req, res, next) => {
    try {
      if (!req.files || req.files.length === 0) {
        return res.status(400).json({ error: "No files uploaded" });
      }

      const results = [];
      const applicationId = req.application.id;

      for (const file of req.files) {
        const ext = path.extname(file.originalname).toLowerCase();

        // 1. Validate magic bytes against spoofing
        if (!validateMagicBytes(file.buffer, ext)) {
          return res.status(415).json({
            error: `File header mismatch for ${file.originalname}. Invalid magic bytes.`,
          });
        }

        // 2. Classify via Python ML Microservice
        let mlResult;
        try {
          mlResult = await mlClient.classifyFile(file.buffer, file.originalname, file.mimetype);
        } catch (mlErr) {
          console.error("ML classify error:", mlErr.message);
          mlResult = {
            class: "other_unknown",
            confidence: 0.0,
            outcome: "NEEDS_REVIEW",
            ocr_chars: 0,
            text: "",
          };
        }

        // 3. Extract KYC fields & verify authenticity (R1 + R2)
        let extracted = {};
        if (mlResult.text) {
          try {
            extracted = await mlClient.extractFields(mlResult.text, mlResult.class);
          } catch (_) {}
        }

        // Sanitize OCR text BEFORE writing to database or verification
        const sanitizedText = maskPAN(maskAadhaar(mlResult.text || ""));
        const sanitizedExtracted = sanitizeSensitiveData(extracted);

        const verification = verifyDocumentAuthenticity({
          docClass: mlResult.class || "other_unknown",
          text: sanitizedText,
          confidence: mlResult.confidence || 0,
          ocrChars: mlResult.ocr_chars || 0,
          extractedFields: sanitizedExtracted,
        });
        sanitizedExtracted.verification = verification;

        // 4. Save to Private Storage
        const fileUuid = uuidv4();
        const storagePath = `applications/${applicationId}/${fileUuid}${ext}`;
        await storage.putFile(file.buffer, storagePath, file.mimetype);

        // 5. Create Document database record
        const docRecord = await prisma.document.create({
          data: {
            filename: `${fileUuid}${ext}`,
            originalName: file.originalname,
            storagePath,
            class: mlResult.class || "other_unknown",
            confidence: mlResult.confidence || 0,
            outcome: mlResult.outcome || "NEEDS_REVIEW",
            ocrChars: mlResult.ocr_chars || 0,
            text: sanitizedText,
            extractedFields: Object.keys(sanitizedExtracted).length > 0 ? sanitizedExtracted : undefined,
            fileSize: file.size,
            mimeType: file.mimetype,
            userId: req.user.id,
            applicationId,
          },
        });

        await logAudit({
          userId: req.user.id,
          action: "DOCUMENT_UPLOAD",
          documentId: docRecord.id,
          details: {
            applicationId,
            originalName: file.originalname,
            class: docRecord.class,
            outcome: docRecord.outcome,
          },
        });

        results.push({
          id: docRecord.id,
          applicationId,
          originalName: docRecord.originalName,
          class: docRecord.class,
          confidence: docRecord.confidence,
          outcome: docRecord.outcome,
          extractedFields: docRecord.extractedFields,
        });
      }

      res.status(201).json({ documents: results });
    } catch (err) {
      next(err);
    }
  }
);

// ─── DELETE /applications/:id/documents/:docId ───────────────────────────────
router.delete(
  "/:id/documents/:docId",
  authenticate,
  requireApplicationAccess,
  requireDraftOwner,
  async (req, res, next) => {
    try {
      const docId = parseInt(req.params.docId, 10);
      if (isNaN(docId)) return res.status(400).json({ error: "Invalid document ID" });

      const doc = await prisma.document.findFirst({
        where: { id: docId, applicationId: req.application.id },
      });

      if (!doc) return res.status(404).json({ error: "Document not found in application" });

      // Delete from storage
      if (doc.storagePath) {
        await storage.deleteFile(doc.storagePath);
      }

      await prisma.document.delete({ where: { id: docId } });

      await logAudit({
        userId: req.user.id,
        action: "DOCUMENT_DELETE",
        documentId: docId,
        details: { applicationId: req.application.id, originalName: doc.originalName },
      });

      res.json({ success: true, message: "Document deleted" });
    } catch (err) {
      next(err);
    }
  }
);

// ─── POST /applications/:id/submit — Submit Application ──────────────────────
router.post(
  "/:id/submit",
  authenticate,
  requireApplicationAccess,
  requireDraftOwner,
  async (req, res, next) => {
    try {
      const app = req.application;
      if (!app.documents || app.documents.length < 2) {
        return res.status(400).json({ error: "Application must contain at least 2 documents to submit for verification" });
      }

      // 1. Calculate submission cycle and perform atomic submission update
      const currentCycle = app.submissionCycle || 1;
      const nextCycle = app.status === "DRAFT" ? currentCycle : currentCycle + 1;

      let updatedApp;
      if (prisma.$transaction) {
        updatedApp = await prisma.$transaction(async (tx) => {
          const updated = await tx.application.update({
            where: { id: app.id },
            data: {
              status: "SUBMITTED",
              submittedAt: new Date(),
              submissionCycle: nextCycle,
            },
          });

          // Perform Cross-Checks
          try {
            const checkResults = performCrossChecks(app.documents);
            for (const cr of checkResults) {
              await tx.checkResult.create({
                data: {
                  applicationId: app.id,
                  check: cr.check,
                  severity: cr.severity,
                  reasonCode: cr.reasonCode,
                  message: cr.message,
                  evidence: cr.evidence,
                },
              });
            }
          } catch (checkErr) {
            console.warn("Cross-check execution error (non-blocking for R1):", checkErr.message);
          }

          // Fetch applicant profile for contact and consent
          const applicant = await tx.user.findUnique({
            where: { id: req.user.id },
            select: { id: true, email: true, phone: true, isPhoneVerified: true, whatsappOptIn: true },
          });

          // Enqueue transactional outbox notifications
          if (tx.outboxJob && applicant) {
            await enqueueSubmissionNotifications(tx, { application: updated, applicant });
          }

          await tx.auditLog.create({
            data: {
              userId: req.user.id,
              action: "APPLICATION_SUBMIT",
              details: { applicationId: app.id, documentsCount: app.documents.length, cycle: nextCycle },
            },
          });

          return updated;
        });
      } else {
        updatedApp = await prisma.application.update({
          where: { id: app.id },
          data: {
            status: "SUBMITTED",
            submittedAt: new Date(),
            submissionCycle: nextCycle,
          },
        });
        await logAudit({
          userId: req.user.id,
          action: "APPLICATION_SUBMIT",
          details: { applicationId: app.id, documentsCount: app.documents.length, cycle: nextCycle },
        });
      }

      // Asynchronously process outbox batch post-commit (non-blocking)
      setImmediate(() => {
        processOutboxBatch().catch((err) =>
          console.error("Outbox background processor error:", err.message)
        );
      });

      res.json({ success: true, application: updatedApp });
    } catch (err) {
      next(err);
    }
  }
);

// ─── POST /applications/:id/review — Record Review Recommendation (R2) ────────
const reviewSchema = z.object({
  recommendation: z.enum(["APPROVE", "REJECT", "NEED_MORE_DOCUMENTS"]),
  reason: z.string().trim().min(3, "Reason must be provided"),
});

router.post(
  "/:id/review",
  authenticate,
  requireRole("OFFICER"),
  requireApplicationAccess,
  async (req, res, next) => {
    try {
      const parsed = reviewSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid review input", details: parsed.error.issues });
      }

      const { recommendation, reason } = parsed.data;
      const app = req.application;

      // Append-only review creation
      const review = await prisma.review.create({
        data: {
          applicationId: app.id,
          reviewerId: req.user.id,
          recommendation,
          reason,
        },
      });

      // Status update: APPROVE transitions to RECOMMENDED; others keep status
      let nextStatus = app.status;
      if (recommendation === "APPROVE") {
        nextStatus = "RECOMMENDED";
      } else if (app.status === "SUBMITTED") {
        nextStatus = "UNDER_REVIEW";
      }

      if (nextStatus !== app.status) {
        await prisma.application.update({
          where: { id: app.id },
          data: { status: nextStatus },
        });
      }

      await logAudit({
        userId: req.user.id,
        action: "REVIEW_RECOMMEND",
        details: { applicationId: app.id, recommendation, reason, nextStatus },
      });

      // Enqueue review notification for applicant
      try {
        const applicant = await prisma.user.findUnique({
          where: { id: app.applicantId },
          select: { id: true, email: true, phone: true, isPhoneVerified: true, whatsappOptIn: true },
        });
        if (applicant && prisma.outboxJob) {
          await enqueueReviewNotifications(prisma, { review, application: app, applicant });
          if (nextStatus === "UNDER_REVIEW" && app.status !== "UNDER_REVIEW") {
            await enqueueStatusChangeNotification(prisma, {
              application: { id: app.id },
              applicant,
              previousStatus: app.status,
              nextStatus: "UNDER_REVIEW",
            });
          }
          setImmediate(() => {
            processOutboxBatch().catch((err) =>
              console.error("Outbox background processor error:", err.message)
            );
          });
        }
      } catch (notifErr) {
        console.warn("Review notification enqueue error:", notifErr.message);
      }

      res.status(201).json({ review, status: nextStatus });
    } catch (err) {
      next(err);
    }
  }
);


/**
 * PATCH /applications/:id/status - Update Application Status
 * Officer/Manager/Admin can advance status (UNDER_REVIEW, RECOMMENDED, APPROVED, REJECTED)
 * Automatically triggers in-app status change notifications for the applicant.
 */
router.patch(
  "/:id/status",
  authenticate,
  requireRole("OFFICER", "ADMIN"),
  requireApplicationAccess,
  async (req, res, next) => {
    try {
      const { status, note } = req.body;
      const validStatuses = ["DRAFT", "SUBMITTED", "UNDER_REVIEW", "RECOMMENDED", "APPROVED", "REJECTED"];
      if (!status || !validStatuses.includes(status)) {
        return res.status(400).json({ error: `Invalid status '${status}'. Allowed values: ${validStatuses.join(", ")}` });
      }

      const app = req.application;
      const previousStatus = app.status;

      // Schema enum supports DRAFT, SUBMITTED, UNDER_REVIEW, RECOMMENDED
      const dbStatus = (status === "APPROVED" || status === "REJECTED") ? "RECOMMENDED" : status;

      const updated = await prisma.application.update({
        where: { id: app.id },
        data: { status: dbStatus },
      });

      await logAudit({
        userId: req.user.id,
        action: "APPLICATION_STATUS_UPDATE",
        details: { applicationId: app.id, previousStatus, requestedStatus: status, dbStatus, note },
      });

      const applicant = await prisma.user.findUnique({
        where: { id: app.applicantId },
        select: { id: true, email: true, name: true },
      });

      if (applicant) {
        await enqueueStatusChangeNotification(prisma, {
          application: updated,
          applicant,
          previousStatus,
          nextStatus: status,
          customMessage: note,
        });
      }

      res.json({
        success: true,
        applicationId: app.id,
        previousStatus,
        status,
        dbStatus,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ─── AI Officer Copilot Endpoints ──────────────────────────────────────────
function prepareCopilotApplicationData(app) {
  return {
    id: app.id,
    title: app.title,
    status: app.status,
    applicant: app.applicant
      ? {
          id: app.applicant.id,
          name: app.applicant.name,
          email: app.applicant.email,
        }
      : null,
    documents: (app.documents || []).map((d) => ({
      id: d.id,
      originalName: d.originalName,
      class: d.class,
      confidence: d.confidence,
      ocrChars: d.extractedText ? d.extractedText.length : 0,
      extractedData: d.extractedData ? sanitizeSensitiveData(d.extractedData) : null,
    })),
    checks: (app.checks || []).map((c) => ({
      check: c.check || c.checkName || "Check",
      severity: c.severity,
      message: c.message,
    })),
    reviews: (app.reviews || []).map((r) => ({
      recommendation: r.recommendation,
      notes: r.notes,
      reviewedAt: r.createdAt,
    })),
  };
}

/**
 * GET /applications/:id/copilot/summary
 * Generates automated application intelligence and verification recommendations.
 */
router.get(
  "/:id/copilot/summary",
  authenticate,
  requireRole("OFFICER", "ADMIN"),
  requireApplicationAccess,
  async (req, res, next) => {
    try {
      const sanitizedApp = prepareCopilotApplicationData(req.application);
      const copilotResult = await mlClient.analyzeCopilot(sanitizedApp);

      await logAudit({
        userId: req.user.id,
        action: "COPILOT_SUMMARY_ACCESSED",
        details: {
          applicationId: req.application.id,
          responseMode: copilotResult.responseMode,
          suggestedAction: copilotResult.suggestedAction,
        },
      });

      res.json(copilotResult);
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /applications/:id/copilot/query
 * Submits targeted verification questions to the Copilot for this application.
 */
router.post(
  "/:id/copilot/query",
  authenticate,
  requireRole("OFFICER", "ADMIN"),
  requireApplicationAccess,
  async (req, res, next) => {
    try {
      const { question } = req.body;
      if (!question || typeof question !== "string" || question.trim().length < 2) {
        return res.status(400).json({ error: "Question must be at least 2 characters" });
      }

      const sanitizedApp = prepareCopilotApplicationData(req.application);
      const copilotResult = await mlClient.analyzeCopilot(sanitizedApp, question.trim());

      await logAudit({
        userId: req.user.id,
        action: "COPILOT_QUERY_SUBMITTED",
        details: {
          applicationId: req.application.id,
          question: question.trim(),
          responseMode: copilotResult.responseMode,
        },
      });

      res.json(copilotResult);
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;

