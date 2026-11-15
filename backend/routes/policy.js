// backend/routes/policy.js
/**
 * RAG-Based KYC Policy Assistant Endpoints.
 * Grounded query interface for RBI KYC Master Direction & UIDAI Masked Aadhaar regulations.
 */

const express = require("express");
const { authenticate } = require("../middleware/auth");
const { requireRole } = require("../middleware/ownership");
const { queryPolicy } = require("../lib/mlClient");
const { logAudit } = require("../lib/audit");

const router = express.Router();

/**
 * POST /policy/ask
 * Queries the RAG policy assistant with regulatory grounding.
 * Allowed: AUDITOR, ADMIN, OFFICER
 */
router.post("/ask", authenticate, requireRole("AUDITOR", "ADMIN", "OFFICER"), async (req, res, next) => {
  try {
    const { question } = req.body;
    if (!question || typeof question !== "string" || question.trim().length < 3) {
      return res.status(400).json({ error: "A valid question with at least 3 characters is required" });
    }

    const cleanQuestion = question.trim();
    const result = await queryPolicy(cleanQuestion);

    await logAudit({
      userId: req.user.id,
      action: "POLICY_ASSISTANT_QUERY",
      details: {
        question: cleanQuestion,
        responseMode: result.responseMode,
        citationsCount: Array.isArray(result.citations) ? result.citations.length : 0,
      },
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
