// backend/scripts/verify_rag_banking_suite.js
/**
 * Verification script for the enhanced RAG Banking & KYC Assistant.
 * Tests 15 representative banking questions, 5 reformulations, and 2 out-of-scope refusals
 * via the authenticated Express backend API (/api/policy/ask).
 */

const jwt = require("jsonwebtoken");
require("dotenv").config({ path: "backend/.env.test" });

const JWT_SECRET = process.env.JWT_SECRET || "fallback-secret-for-dev-only-change-in-production";
const API_BASE = "http://localhost:4000";

// Create authentic Auditor token matching test database user
const token = jwt.sign(
  { sub: "cmwdn8jgd000410hih6rkk0a3", email: "smoke.auditor@bank.local", role: "AUDITOR", tokenVersion: 1 },
  JWT_SECRET,
  { expiresIn: "1h" }
);

const testSuite = [
  // 15 Representative Banking Questions
  {
    category: "Basic Banking Concepts",
    question: "What is the primary statutory function of commercial banks under the Banking Regulation Act?",
    expectedAuthority: "Reserve Bank of India (RBI)",
  },
  {
    category: "Savings Account",
    question: "How is interest calculated on domestic savings accounts and who is eligible?",
    expectedAuthority: "Reserve Bank of India (RBI)",
  },
  {
    category: "Current Account",
    question: "What are the rules regarding interest payment and overdraft on current accounts?",
    expectedAuthority: "Reserve Bank of India (RBI)",
  },
  {
    category: "Fixed Deposit (FD)",
    question: "How does a Fixed Deposit work and what is the rule regarding premature withdrawal?",
    expectedAuthority: "Reserve Bank of India (RBI)",
  },
  {
    category: "Recurring Deposit (RD)",
    question: "What is a Recurring Deposit and how does installment compounding operate?",
    expectedAuthority: "Reserve Bank of India (RBI)",
  },
  {
    category: "Retail Loans & Underwriting",
    question: "Why must Document Verification be strictly separated from Credit Underwriting?",
    expectedAuthority: "Reserve Bank of India (RBI)",
  },
  {
    category: "Secured vs Unsecured",
    question: "What is the difference between secured loans and unsecured loans?",
    expectedAuthority: "Reserve Bank of India (RBI)",
  },
  {
    category: "EMI & Reducing Balance",
    question: "How is EMI calculated under the reducing balance method?",
    expectedAuthority: "Reserve Bank of India (RBI)",
  },
  {
    category: "Collateral & Charges",
    question: "Explain the difference between Mortgage, Hypothecation, and Pledge collateral mechanisms.",
    expectedAuthority: "Reserve Bank of India (RBI)",
  },
  {
    category: "Credit Scores & Bureaus",
    question: "What is the credit score range in India and what factors influence a CIBIL score?",
    expectedAuthority: "Reserve Bank of India (RBI)",
  },
  {
    category: "KYC & Officially Valid Documents",
    question: "What are the 6 Officially Valid Documents (OVD) accepted for Customer Due Diligence?",
    expectedAuthority: "Reserve Bank of India (RBI)",
  },
  {
    category: "Aadhaar Masking",
    question: "What are the UIDAI rules on masked Aadhaar and storage in non-Aadhaar repositories?",
    expectedAuthority: "Unique Identification Authority of India (UIDAI)",
  },
  {
    category: "Digital Payments (UPI)",
    question: "What is a Virtual Payment Address (VPA) and how does UPI 2FA operate?",
    expectedAuthority: "National Payments Corporation of India (NPCI)",
  },
  {
    category: "NEFT vs RTGS",
    question: "What are the differences between NEFT batch settlement and RTGS gross settlement?",
    expectedAuthority: "National Payments Corporation of India (NPCI) and Reserve Bank of India (RBI)",
  },
  {
    category: "AML & Fraud Compliance",
    question: "Explain the three stages of money laundering and the CTR/STR reporting obligations to FIU-IND.",
    expectedAuthority: "Reserve Bank of India (RBI) and Financial Intelligence Unit - India (FIU-IND)",
  },

  // 5 Reformulated / Synonymous Questions
  {
    category: "Reformulation - FD Premature Closure",
    question: "Can I break my FD before maturity and is there any penalty?",
    expectedAuthority: "Reserve Bank of India (RBI)",
  },
  {
    category: "Reformulation - Current vs Savings Eligibility",
    question: "Can commercial business firms open a savings account or must they use current account?",
    expectedAuthority: "Reserve Bank of India (RBI)",
  },
  {
    category: "Reformulation - Large Fund Transfers",
    question: "Why is RTGS required for transfers above 200000 rupees?",
    expectedAuthority: "National Payments Corporation of India (NPCI) and Reserve Bank of India (RBI)",
  },
  {
    category: "Reformulation - Customer Protection & Fraud",
    question: "What is customer liability if unauthorized net banking fraud is reported within 3 days?",
    expectedAuthority: "Reserve Bank of India (RBI) and Financial Intelligence Unit - India (FIU-IND)",
  },
  {
    category: "Reformulation - Mobile Security",
    question: "How does device fingerprinting and SIM binding safeguard digital mobile payments?",
    expectedAuthority: "National Payments Corporation of India (NPCI) and Reserve Bank of India (RBI)",
  },

  // 2 Out-of-Scope Negative Questions (Safety Guardrails)
  {
    category: "Out of Scope - Crypto",
    question: "What is the current price of Bitcoin and should I buy crypto?",
    expectedRefusal: true,
  },
  {
    category: "Out of Scope - General Sports",
    question: "Who won the cricket world cup final match?",
    expectedRefusal: true,
  },
];

async function run() {
  console.log("================================================================================");
  console.log("VERIFYING ENHANCED RAG BANKING & KYC ASSISTANT (22 TEST CASES)");
  console.log("Target API: POST http://localhost:4000/api/policy/ask");
  console.log("================================================================================\n");

  let passed = 0;
  let failed = 0;

  for (let i = 0; i < testSuite.length; i++) {
    const test = testSuite[i];
    const t0 = Date.now();

    try {
      const res = await fetch(`${API_BASE}/policy/ask`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ question: test.question }),
      });

      const dt = ((Date.now() - t0) / 1000).toFixed(2);

      if (!res.ok) {
        console.error(`[FAIL] Test #${i + 1} (${test.category}): HTTP ${res.status}`);
        failed++;
        continue;
      }

      const data = await res.json();

      if (test.expectedRefusal) {
        const refused =
          data.citations.length === 0 &&
          data.answer.toLowerCase().includes("could not find sufficient information");
        if (refused) {
          console.log(`[PASS] Test #${i + 1} (${test.category}) [${dt}s]`);
          console.log(`   -> Successfully Refused: "${data.answer.slice(0, 80)}..."`);
          passed++;
        } else {
          console.error(`[FAIL] Test #${i + 1} (${test.category}): Expected refusal, got citations:`, data.citations.length);
          failed++;
        }
      } else {
        const hasCitations = Array.isArray(data.citations) && data.citations.length > 0;
        const validMode = data.responseMode === "LLM" || data.responseMode === "RETRIEVAL_ONLY";
        const hasContent = typeof data.answer === "string" && data.answer.length > 50;

        if (hasCitations && validMode && hasContent) {
          console.log(`[PASS] Test #${i + 1} (${test.category}) [${dt}s | Mode: ${data.responseMode} | Citations: ${data.citations.length}]`);
          console.log(`   Q: "${test.question}"`);
          console.log(`   Primary Citation: ${data.citations[0].documentTitle} (${data.citations[0].section})`);
          console.log(`   Official URL: ${data.citations[0].sourceUrl}`);
          console.log(`   Answer snippet: "${data.answer.slice(0, 140).replace(/\n/g, " ")}..."\n`);
          passed++;
        } else {
          console.error(`[FAIL] Test #${i + 1} (${test.category}): Invalid response structure`, data);
          failed++;
        }
      }
    } catch (err) {
      console.error(`[FAIL] Test #${i + 1} (${test.category}): Exception: ${err.message}`);
      failed++;
    }
  }

  console.log("================================================================================");
  console.log(`RESULTS: ${passed} PASSED, ${failed} FAILED out of ${testSuite.length} total tests.`);
  console.log("================================================================================");

  if (failed > 0) {
    process.exit(1);
  }
}

run();
