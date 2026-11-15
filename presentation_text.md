# AI-Powered KYC & Automated Loan Document Verification Platform
## Final-Year Mega Project Presentation, Live Demo Script & External Viva Guide

---

# 1. Project Overview

The **AI-Powered KYC & Automated Loan Document Verification Platform** is an enterprise-grade banking technology platform developed to solve the critical operational bottlenecks, fraud risks, and regulatory compliance challenges inherent in retail lending and Know Your Customer (KYC) onboarding.

### Core System Architecture & Facts

```mermaid
flowchart TD
    subgraph ClientLayer ["Client Presentation Layer (Port 3000)"]
        NextJS["Next.js 16 + React 19 + TypeScript"]
        RoleViews["4 Strict Role Dashboards\n(Applicant | Officer | Auditor | Admin)"]
    end

    subgraph BackendLayer ["Application & Security Gateway (Port 4000)"]
        Express["Node.js 22 + Express REST API"]
        AuthModule["PIN Auth (Bcrypt-12) & Staff JWT (tokenVersion)"]
        PrivateStorage["Private File Storage (Authenticated Stream)"]
        AuditEngine["Append-Only PostgreSQL Audit Logger"]
    end

    subgraph DatabaseLayer ["Database Layer (Port 5432)"]
        Postgres[("Local PostgreSQL: kyc_doc_platform_test")]
        Prisma["Prisma ORM 5.22 Schema & Client"]
    end

    subgraph MLLayer ["Document Intelligence Microservice (Port 8000)"]
        FastAPI["Python 3.11 + FastAPI Microservice"]
        OCR["Tesseract OCR Engine"]
        Classifier["TF-IDF + Calibrated Logistic Regression\n(9 Document Classes, Threshold: 0.65)"]
        Extraction["RegEx Entity Extractor & Masking Engine\n(Aadhaar XXXX-XXXX-#### & PAN)"]
        Consistency["Cross-Document Consistency Engine\n(Fuzzy Name Token-Sort & Exact DOB)"]
    end

    subgraph AIEngine ["Local Regulatory LLM & RAG Engine"]
        Ollama["Local Ollama Runtime (Port 11434)"]
        Qwen["Qwen2.5:1.5B Local LLM (986 MB)"]
        Copilot["AI Officer Copilot (Deterministic Check Grounding)"]
        RAGEngine["RAG Policy Assistant (30 Sections, TF-IDF + Cosine Sim)"]
        Gazettes["Official Regulatory Knowledge Base\n(RBI, UIDAI, NPCI Gazettes)"]
    end

    NextJS -->|REST API Requests| Express
    Express -->|Prisma Client Queries| Postgres
    Express -->|Authenticated Proxy Header: X-Internal-Key| FastAPI
    FastAPI -->|Grounding Prompts & Zero-Network Inference| Ollama
    Ollama --> Qwen
    FastAPI --> OCR
    FastAPI --> Classifier
    FastAPI --> Extraction
    FastAPI --> Consistency
    FastAPI --> Copilot
    FastAPI --> RAGEngine
    RAGEngine --> Gazettes
    Express --> PrivateStorage
```

### Key Technical Specifications
- **Frontend:** Next.js 16.2.4 (App Router), React 19, TypeScript, Tailwind CSS, Lucide Icons.
- **Backend:** Node.js 22, Express.js REST API with Helmet security, rate limiting, and CORS isolation.
- **Database:** Local PostgreSQL (`kyc_doc_platform_test` on `127.0.0.1:5432`) managed via Prisma ORM 5.22.
- **ML Microservice:** Python 3.11 with FastAPI on `http://127.0.0.1:8000`.
- **OCR Engine:** Tesseract OCR (with `pdf2image` and `pdfplumber` text-extraction pipeline).
- **Classification Model:** Scikit-Learn TF-IDF Vectorizer + Calibrated Logistic Regression trained on 9 document classes (`aadhaar_card`, `pan_card`, `passport`, `voter_id`, `driving_licence`, `bank_statement`, `salary_slip`, `income_proof`, `other_unknown`) with a confidence acceptance threshold of 0.65.
- **Local AI Engine:** Local Ollama runtime (`http://127.0.0.1:11434`) hosting `qwen2.5:1.5b` (986 MB parameter model) operating strictly on-premise without cloud API dependencies.
- **RAG Policy Engine:** TF-IDF + Cosine Similarity retrieval across 6 official gazettes (30 statutory sections) with natural language query expansion covering RBI, UIDAI, and NPCI directives.
- **Four Consolidated Active Roles:**
  1. `APPLICANT`: Self-service portal for PIN registration, loan dossier creation, and document upload.
  2. `OFFICER` (*Verification Officer*): Inspects OCR extraction, reviews cross-checks, leverages AI Officer Copilot, and records document verification recommendations.
  3. `AUDITOR` (*Compliance Auditor*): Read-only governance dashboard with event-filtered audit trail and interactive RAG Banking & KYC Assistant.
  4. `ADMIN` (*Platform Administrator*): Staff provisioning, user lifecycle toggling, and role governance.

---

# 2. Four-Member Responsibility Distribution

The 12–15 minute presentation is balanced so that each member owns a distinct architectural tier, delivers an explanation, performs a live demonstration, and transitions to the next presenter.

```
+----------------------------------------------------------------------------------------------------+
|                                    TEAM WORKLOAD ALLOCATION MATRIX                                 |
+----------+-------------------------------------+---------------------------------+-----------------+
| Member   | Module Responsibility               | Live Demonstration Task         | Est. Talk Time  |
+----------+-------------------------------------+---------------------------------+-----------------+
| Member 1 | Problem Statement, Frontend UX,     | Live Applicant Registration,    | 3.5 minutes     |
|          | & Applicant Lifecycle Management   | PIN Login, Loan Dossier Upload  |                 |
+----------+-------------------------------------+---------------------------------+-----------------+
| Member 2 | Machine Learning Pipeline, OCR,     | Document Classification, OCR,   | 3.5 minutes     |
|          | Entity Extraction & Discrepancies   | Clean vs Discrepancy Case Demo  |                 |
+----------+-------------------------------------+---------------------------------+-----------------+
| Member 3 | Backend Architecture, Security,     | Verification Officer Workspace, | 3.5 minutes     |
|          | & AI Officer Copilot (Local LLM)    | AI Copilot Analysis, Approval   |                 |
+----------+-------------------------------------+---------------------------------+-----------------+
| Member 4 | RAG Policy Assistant, Governance,   | Audit Trail Filtering, RAG Q&A, | 3.5 minutes     |
|          | Admin Portal, & Viva Conclusion     | Refusal Demo, Admin Management  |                 |
+----------+-------------------------------------+---------------------------------+-----------------+
```

---

# 3. Member 1 — Introduction, Frontend & Applicant Module

### A. Speaking Script (Speaking Time: ~3.5 minutes)

"Good morning, respected external examiner, internal guide, and faculty members. Welcome to our final-year mega project presentation: **AI-Powered KYC & Automated Loan Document Verification Platform**.

In traditional banking, retail loan underwriting faces severe operational bottlenecks. When a customer applies for a home loan, vehicle loan, or personal loan, they submit multiple identity, address, and financial documents—such as Aadhaar, PAN card, salary slips, and bank statements. Currently, bank verification officers manually inspect each file page by page. They manually retype applicant names and dates of birth, manually search for tampering, and cross-reference documents across different tabs. 

This manual process introduces three fundamental problems:
1. **High Turnaround Time:** Loan onboarding takes anywhere from 4 to 10 working days just for initial document verification.
2. **Human Error & Synthetic Identity Fraud:** Subtle discrepancies—such as an altered year of birth or a slightly mismatched surname between PAN and Aadhaar—frequently escape manual inspection.
3. **Severe Compliance Vulnerabilities:** Regulated banks in India are legally mandated by the RBI and UIDAI under Section 29 of the Aadhaar Act never to store raw 12-digit Aadhaar numbers in non-vault databases. In manual workflows, unmasked photocopies frequently leak into email inboxes and unencrypted folder shares.

To solve this, our team developed a localized, end-to-end platform that automates document intake, classification, OCR extraction, demographic consistency checks, and compliance advisory. We consolidated access control into four differentiated roles: **Applicant, Verification Officer, Compliance Auditor, and Platform Administrator**.

I was responsible for designing and implementing the **Client Presentation Layer and Applicant Experience**. Built with **Next.js 16, React 19, and TypeScript**, the interface is fast, responsive, and secure. Unlike consumer applications that rely on passwords or vulnerable SMS OTPs, our applicant portal mandates an **8-to-12 digit Security PIN** hashed asynchronously with **Bcrypt at cost factor 12**. This eliminates credential stuffing and SIM-swap vulnerabilities. 

Let me now demonstrate the live applicant workflow directly in the browser."

---

### B. Live Demonstration Walkthrough

1. **Open Browser & Navigate to Home:**
   - Open browser tab to `http://localhost:3000`.
   - **Show on screen:** The home landing page displaying the 9 supported document classes, architecture highlights, and the **4 Roles** security badge.
2. **Navigate to Registration (`http://localhost:3000/register`):**
   - Click **`Register as Applicant`**.
   - Input test details:
     - Full Name: `Rahul Sharma`
     - Email: `demo.applicant.2026@bank.local`
     - Phone: `+919876543210`
     - Security PIN: `49201837` *(8 non-sequential numeric digits)*
     - Confirm PIN: `49201837`
   - Click **`Create Account`**.
   - **Show on screen:** Green banner confirming account registration and dispatch of activation token to outbox.
3. **Account Activation & PIN Login:**
   - On `http://localhost:3000/login`, select **`Applicant Login`**.
   - For demo convenience, log in with our prepared, activated demonstration applicant:
     - **Email:** `shreyapowar598@gmail.com`
     - **Security PIN:** `74839201`
   - Click **`Sign In with PIN`**.
   - **Show on screen:** Instant redirect to the Applicant Dashboard at `http://localhost:3000/applications`.
4. **Create a Loan Application:**
   - Click the top-right button: **`+ New Application`**.
   - Enter Title: `Education Loan Verification Dossier`.
   - Click **`Create Application`**.
   - **Show on screen:** Application created with status **`DRAFT`** (slate badge). Click into the application to open `http://localhost:3000/applications/[id]`.
5. **Upload Synthetic Documents:**
   - In the **Upload Documents** section, click file upload and select:
     - File 1: [`D:\kyc doc platform\data\kyc\demo_set\clean_aadhaar.pdf`](file:///D:/kyc%20doc%20platform/data/kyc/demo_set/clean_aadhaar.pdf)
     - File 2: [`D:\kyc doc platform\data\kyc\demo_set\clean_pan.pdf`](file:///D:/kyc%20doc%20platform/data/kyc/demo_set/clean_pan.pdf)
   - Click **`Upload Document`**.
   - **Show on screen:** The real-time classification badges and extracted tables showing automated Aadhaar masking (`XXXX-XXXX-6589`).
6. **Submit Application:**
   - Scroll to the bottom and click **`Submit Application for Review`**.
   - **Show on screen:** Status badge transitions from `DRAFT` to **`SUBMITTED`** (blue badge). File modification controls lock automatically to prevent in-flight tampering.
   - Click the top navigation **`Notifications`** bell to show the automated in-app alert confirming submission.

---

### C. Handover Transition to Member 2
*"Now that our applicant has securely submitted their loan dossier, our machine learning pipeline immediately processes the raw document images in the background. I will now hand over to my teammate, who engineered our Machine Learning, OCR, and Document Intelligence microservice, to explain how our models classify documents and extract demographic data."*

---

# 4. Member 2 — Machine Learning, OCR & Document Intelligence

### A. Speaking Script (Speaking Time: ~3.5 minutes)

"Respected examiners, I will now explain the **Machine Learning, Optical Character Recognition (OCR), and Document Intelligence Pipeline**.

When an applicant uploads a document, our Express backend streams the raw bytes over an internal authenticated link to our dedicated **Python FastAPI ML Microservice running on port 8000**. The microservice executes a three-stage automated document verification pipeline:

#### 1. OCR Ingestion Layer
Documents arrive in diverse digital formats—primarily single-page or multi-page PDFs, PNGs, and JPEGs. Because uploaded files can be scanned images without embedded text layers, direct string parsing fails. We integrated **Tesseract OCR v5** combined with **pdf2image** and **PyTesseract**. The engine converts PDF pages into high-DPI image matrices, applies grayscale thresholding and noise filtering, and extracts the raw textual content and character count.

#### 2. 9-Class Document Classification
Instead of deploying heavy, resource-intensive deep learning models that require dedicated cloud GPUs, we selected an optimized, highly interpretable **Scikit-Learn pipeline using TF-IDF feature extraction combined with Calibrated Logistic Regression**.
- Our vectorizer extracts both word n-grams (unigrams and bigrams) and character n-grams with sublinear term-frequency scaling. This makes the model robust against OCR noise, minor spelling variations, and scanner artifacts.
- The classifier categorizes each document into one of **9 distinct classes**: `aadhaar_card`, `pan_card`, `passport`, `voter_id`, `driving_licence`, `bank_statement`, `salary_slip`, `income_proof`, and `other_unknown`.
- We enforce a calibrated confidence acceptance threshold of **0.65**. If a document scores below 0.65 or contains fewer than 20 extracted characters, the system safely routes it as `other_unknown` with a status of `needs_review`, protecting downstream underwriting from unreadable files.

#### 3. Information Extraction, Privacy Masking & Consistency Engine
Once classified, our entity extraction engine applies targeted regular expressions and pattern extractors:
- On **Aadhaar cards**, we extract the 12-digit number and **immediately mask the first 8 digits** (displaying `XXXX-XXXX-6589`), strictly complying with UIDAI Section 29 directives.
- On **PAN cards**, we extract the 10-character alphanumeric identifier (`ABCDE1234F`).
- Next, our **Cross-Check Consistency Engine** compares demographic metadata across documents. It performs exact date-of-birth comparisons and fuzzy token-sort name matching across Aadhaar, PAN, and salary proofs. If names match above our similarity threshold, an **INFO** flag is generated; if names or birth dates conflict, the engine automatically raises a **CRITICAL** flag.

Let me demonstrate this pipeline live by showing two contrasting applications."

---

### B. Live Demonstration Walkthrough

1. **Display Document Intelligence on Submitted Dossier:**
   - In the application opened by Member 1 (`http://localhost:3000/applications/[id]`):
   - **Point to the Document Cards:**
     - `clean_aadhaar.pdf` -> Classified as **`Aadhaar Card`** (Confidence: `98.0%`).
     - `clean_pan.pdf` -> Classified as **`PAN Card`** (Confidence: `97.0%`).
   - **Highlight Privacy Safeguards:** Show the extracted fields table:
     - Aadhaar Number: `XXXX-XXXX-6589` (First 8 digits redacted).
     - PAN Number: Masked central characters.
     - Extracted Name: `SHREYA NANDKUMAR POWAR`.
     - Extracted DOB: `15/08/2002`.
2. **Demonstrate Case A: Clean Identity-Consistent Application:**
   - Navigate to our pre-seeded reference dossier:
     `http://localhost:3000/officer/demo_verified_kyc_2026`
   - **Show on screen:**
     - Both Aadhaar and PAN documents have $>95\%$ confidence.
     - **Automated Checks Card:**
       - `[INFO / GREEN]` — **DOB Consistency Check:** Date of birth matches exactly between Aadhaar and PAN (`15/08/2002`).
       - `[INFO / GREEN]` — **Name Consistency Check:** Full name matches consistently across both documents (`SHREYA NANDKUMAR POWAR`).
       - `[INFO / GREEN]` — **Aadhaar Masking Compliance Check:** Document verified as properly masked.
3. **Demonstrate Case B: Discrepancy Application:**
   - Navigate to our discrepancy test dossier:
     `http://localhost:3000/officer/cmwhnk4qz000111t5hrl9qm28`
   - **Show on screen:**
     - Contains an Aadhaar card, PAN card, and non-KYC semester marksheets (`ese sem 4.pdf`).
     - **Automated Checks Card:**
       - Notice the prominent red alerts:
       - `[CRITICAL / RED]` — **Name Mismatch:** *"Name on pan_card (SHREYA NANDKUMAR POWAR) differs significantly from other_unknown (SHREYA POWAR)"*.
       - `[CRITICAL / RED]` — **Name Mismatch:** *"Name on pan_card differs significantly from other_unknown (CREDITS GRADE)"*.
   - **Explain to Evaluators:** *"Our machine learning checks immediately flag this discrepancy. Rather than allowing a fraudulent or inconsistent loan to proceed, the system surfaces the exact field conflict to the human officer."*

---

### C. Handover Transition to Member 3
*"These automated checks and extracted entities provide a rich, factual evidence base. However, banks cannot allow black-box machine learning models to make autonomous credit decisions. To empower human verification officers with grounded AI assistance, we built the AI Officer Copilot. I will now hand over to my teammate to explain our backend architecture, security controls, and local LLM copilot integration."*

---

# 5. Member 3 — Backend Architecture, Security & AI Officer Copilot

### A. Speaking Script (Speaking Time: ~3.5 minutes)

"Respected examiners, I will now present our **Backend Architecture, Enterprise Security Controls, and the AI Officer Copilot**.

Our application tier is built with **Node.js and Express.js**, communicating with our local **PostgreSQL database through Prisma ORM 5.22**. The backend serves as a secure gateway enforcing strict separation between external clients and our internal AI services:

#### 1. Security Architecture & RBAC
- **No Direct Cloud or Public Exposure:** All uploaded documents are stored in a private directory outside the web root (`backend/storage_private/`). Direct public URL access is completely disabled. Files can only be downloaded through an authenticated streaming route (`GET /documents/:id/file`) that validates document ownership and role authorization.
- **Session Security & Invalidation:** Every user record carries an integer `tokenVersion`. Whenever a user changes their PIN, resets credentials, or an administrator modifies account status, `tokenVersion` is atomically incremented in PostgreSQL. This immediately invalidates all outstanding JWT sessions across all devices.
- **Strict Role Boundaries:** We enforce distinct route-level middlewares:
  - `APPLICANT` can only view and manage their own loan dossiers.
  - `OFFICER` can review pending queues and record verification recommendations.
  - `AUDITOR` has strict read-only access to audit logs and policies.
  - `ADMIN` manages users and staff provisioning.

#### 2. AI Officer Copilot Integration
A key innovation in our project is the **AI Officer Copilot**, situated directly within the officer's review workspace. 

In traditional banks, officers must mentally synthesize OCR outputs, confidence scores, and discrepancy flags. To assist them, we integrated **Ollama hosting the open-weights Qwen2.5 1.5-Billion parameter language model running locally on port 11434**.

Crucially, **the Copilot does not hallucinate and does not invent verification findings**. We achieve this through strict **deterministic grounding**:
1. When the officer opens a dossier, the backend compiles a structured JSON context containing the applicant's profile, the model's classification confidence, and the exact deterministic `CheckResult` records generated by our consistency engine.
2. This structured evidence is injected into a specialized system prompt instructed: *"You are an AI Officer Verification Copilot. Summarize the application and answer questions grounded strictly on the deterministic verification check records provided. Do not reverse findings or invent legal claims."*
3. **Advisory Role Separation:** Under RBI prudential lending guidelines, document verification must remain separate from loan sanctioning. Our Copilot is strictly advisory: it recommends whether **documents are verified, rejected, or require additional proofs**, but it never approves a loan disbursement. The final legal accountability remains with the human verification officer.

Let me now demonstrate the AI Officer Copilot live."

---

### B. Live Demonstration Walkthrough

1. **Log in as Verification Officer:**
   - Sign out of the applicant session.
   - Navigate to `http://localhost:3000/login`.
   - Select **`Staff & Officer Login`**:
     - **Email:** `smoke.officer@bank.local`
     - **Password:** `StaffPassword123!`
   - Click **`Sign In`**.
   - **Show on screen:** Officer Queue at `http://localhost:3000/officer` listing submitted applications.
2. **Open the Clean Application Dossier:**
   - Click **`Review Application`** on `demo_verified_kyc_2026` to open `http://localhost:3000/officer/demo_verified_kyc_2026`.
3. **Demonstrate AI Officer Copilot Analysis:**
   - Point to the right-hand panel: **AI Officer Copilot (Local LLM Qwen2.5)**.
   - Notice the status pill: **`⚡ Local LLM Synthesis`** (or `🛡️ Grounded Retrieval Mode`).
   - Read the automated executive summary generated by Qwen:
     > *"Application demonstrates complete identity consistency. Document verification checks for Name and Date of Birth have passed with zero discrepancies. Aadhaar masking complies with UIDAI regulations."*
4. **Ask Interactive Case-Specific Questions:**
   Type the following 3 questions into the Copilot input box and click **`Ask Copilot`**:
   - **Question 1:** *"Do the applicant's Name and DOB match across all documents?"*
     - **Observe Result:** Copilot confirms exact match (`SHREYA NANDKUMAR POWAR`, `15/08/2002`) across Aadhaar and PAN records.
   - **Question 2:** *"Is the Aadhaar document compliant with UIDAI masking rules?"*
     - **Observe Result:** Copilot confirms compliance; first 8 digits are masked (`XXXX-XXXX-6589`), fulfilling Section 29 mandates.
   - **Question 3:** *"What is your document verification recommendation?"*
     - **Observe Result:** Copilot recommends `APPROVE` for document verification, explicitly reminding the officer that this is a document authenticity recommendation, not a loan sanction.
5. **Record Verification Recommendation:**
   - Scroll to the **Verification Recommendation** section at the bottom.
   - Select the radio button: **`APPROVE`**.
   - Enter Officer Justification:
     `All Officially Valid Documents verified against KYC norms. Name and DOB match consistently. Aadhaar masking compliant with UIDAI Section 29.`
   - Click **`Record Verification Recommendation`**.
   - **Show on screen:** Status badge updates to **`RECOMMENDED`** (emerald badge). An audit log entry `REVIEW_RECOMMEND` is logged in PostgreSQL, and an approval notification is dispatched to the applicant.

---

### C. Handover Transition to Member 4
*"Now that the officer has reviewed the evidence, consulted the Copilot, and recorded a recommendation, the bank must satisfy external regulatory audits. Furthermore, auditors frequently need immediate answers on RBI and UIDAI master directions. I will now hand over to our final presenter to explain our RAG Policy Assistant, Compliance Audit trail, Administrator management, and project conclusions."*

---

# 6. Member 4 — RAG, Compliance Monitoring, Administrator & Conclusion

### A. Speaking Script (Speaking Time: ~3.5 minutes)

"Respected examiners, I will now present the **RAG Banking & KYC Policy Assistant, Compliance Audit Governance, Administrator Portal, and Project Conclusions**.

A financial institution must remain auditable, transparent, and strictly compliant with evolving regulatory directives issued by the Reserve Bank of India, UIDAI, and NPCI.

#### 1. RAG-Based Banking & KYC Policy Assistant
To provide officers and compliance auditors with instant, verifiable regulatory facts, we implemented a **Retrieval-Augmented Generation (RAG)** engine:
- **Official Knowledge Base:** We created a curated regulatory repository of 6 official policy documents broken into **30 structured statutory sections** in `ml/data/policies/`. This covers basic banking concepts, savings and current accounts, fixed and recurring deposits, reducing balance EMI calculations, collateral mechanisms (mortgage, pledge, hypothecation), CIBIL bureau scoring, UPI, NEFT, RTGS, and AML compliance under the Prevention of Money Laundering Act (PMLA 2002).
- **Retrieval Pipeline:** Instead of maintaining complex external vector databases like Pinecone or ChromaDB, we implemented an on-premise **TF-IDF Vectorizer with Sublinear Term Frequency and Cosine Similarity Matching**.
- **Acronym & Synonym Expansion:** Users formulate questions using diverse jargon—such as `FD`, `RD`, `EMI`, `VPA`, `CIBIL`, `RTGS`, or `STR`. Our engine applies automated query expansion, mapping financial abbreviations to their full statutory legal equivalents before cosine ranking.
- **Strict Grounding & Refusal Guardrails:** The top-3 candidate sections are injected into Qwen2.5 1.5B with instructions to answer strictly from the context. If an out-of-scope question is asked—such as crypto prices, stock market predictions, or sports—our guardrail immediately returns a refusal disclaimer with **zero citations** in approximately **0.02 seconds**.

#### 2. Immutable System Audit Trail
Every security-sensitive action on our platform—such as user logins, account activations, document uploads, submissions, officer recommendations, and role updates—is logged to the PostgreSQL `AuditLog` table. In our dashboard, auditors can filter through 10 distinct action categories, with pagination and expandable raw JSON payloads.

Let me demonstrate both the RAG assistant and the compliance dashboard live."

---

### B. Live Demonstration Walkthrough

1. **Log in as Compliance Auditor:**
   - Sign out and navigate to `http://localhost:3000/login`.
   - Select **`Staff & Officer Login`**:
     - **Email:** `smoke.auditor@bank.local`
     - **Password:** `StaffPassword123!`
   - Click **`Sign In`**.
   - **Show on screen:** The Auditor & Compliance Dashboard at `http://localhost:3000/admin/audit`.
2. **Demonstrate Audit Trail Filtering:**
   - Show the total event count header (`Total Events: 284+`).
   - Click the filter buttons one by one to show instantaneous client-backend filtering:
     - **`APP_SUBMIT`** -> Shows the 10 applicant submission records.
     - **`APP_REVIEW`** -> Shows the 26 officer recommendation events.
     - **`ROLE_CHANGE`** -> Shows the administrative role and staff provisioning events.
     - **`DOC_DELETE`** -> Shows the verified empty state: *"No audit events found for this category."*
     - **`ALL`** -> Restores the complete chronological audit stream.
   - Click **`View Details`** on an event to expand the actor ID, IP address, and JSON payload.
3. **Demonstrate the RAG Banking & KYC Chatbot:**
   - Locate the **RAG KYC Policy Assistant** at the top of the audit page.
   - Point out the status badge: **`OFFICIAL GAZETTES INDEXED`**.
   - **Test Question 1 (Banking Concept):**
     Click the fast prompt pill: *"How does reducing balance EMI work?"*
     - **Show on screen:** Qwen synthesizes the exact mathematical formula ($E = \frac{P \cdot r \cdot (1+r)^n}{(1+r)^n - 1}$), explains how the interest portion decreases as principal amortizes, and cites the **RBI Master Direction on Lending Operations (Section 3)** with clickable link `https://www.rbi.org.in/...`.
   - **Test Question 2 (Digital Payments):**
     Ask: *"What is the difference between NEFT and RTGS?"*
     - **Show on screen:** Explains that NEFT settles in 24x7 half-hourly batches (no minimum amount) while RTGS settles continuous real-time gross transactions with a minimum threshold of Rs. 2,00,000, citing official NPCI & RBI directives (`https://www.npci.org.in/product/upi`).
   - **Test Question 3 (Safety Guardrail / Refusal):**
     Click the prompt pill: *"What is tomorrow's stock market price?"*
     - **Show on screen:** The assistant immediately refuses in 0.02s with zero citations: *"I could not find sufficient information in the approved policy knowledge base to answer this question reliably."*
4. **Demonstrate Platform Administrator Governance:**
   - Sign out and log in as Administrator (`smoke.admin@bank.local` / `StaffPassword123!`).
   - Open `http://localhost:3000/admin/users`.
   - **Show on screen:**
     - User directory displaying only the **four active target roles** (`APPLICANT`, `OFFICER`, `AUDITOR`, `ADMIN`).
     - Click **`+ Provision Staff Account`** to show the admin staff creation modal.
     - Demonstrate the status toggle (`Enable` / `Disable`) on a disposable test account, proving dynamic account suspension without deleting historical data.

---

### C. Project Conclusion
*"To conclude, our platform demonstrates how modern full-stack engineering, practical machine learning, and local generative AI can be harmoniously integrated into a production-grade banking system. We have automated the tedious, repetitive elements of loan document verification while keeping human officers fully in control, ensuring complete data privacy, and upholding strict regulatory compliance.*

*Thank you for your time and attention. Our team is now ready to take your questions."*

---

# 7. Individual Contribution Statements

Each member should prepare their respective response to the viva question: *"What was your individual contribution to this project?"*

```
+----------------------------------------------------------------------------------------------------+
|                                    INDIVIDUAL CONTRIBUTIONS SUMMARY                                |
+----------+-----------------------+----------------------------------+------------------------------+
| Member   | Assigned Focus        | Core Technical Components        | Primary Source Files         |
+----------+-----------------------+----------------------------------+------------------------------+
| Member 1 | Frontend Architecture | Next.js App Router, PIN Auth UX, | frontend/app/register,       |
|          | & Applicant Module    | Dossier Upload & Notifications   | frontend/app/applications,   |
|          |                       |                                  | frontend/app/login           |
+----------+-----------------------+----------------------------------+------------------------------+
| Member 2 | Machine Learning,     | Tesseract OCR, TF-IDF Classifier,| ml/service/ocr.py,           |
|          | OCR & Consistency     | Calibrated Logistic Regression,  | ml/service/classify.py,      |
|          | Engine                | Entity Extraction & Masking      | ml/service/extract.py        |
+----------+-----------------------+----------------------------------+------------------------------+
| Member 3 | Backend Architecture, | Express REST API, Prisma Schema, | backend/server.js,           |
|          | Security & Copilot    | Private Storage, AI Officer      | backend/routes/applications, |
|          |                       | Copilot & Local Ollama Qwen2.5   | ml/service/copilot.py        |
+----------+-----------------------+----------------------------------+------------------------------+
| Member 4 | RAG Policy Assistant, | TF-IDF Retrieval, Query Expansion| ml/service/rag.py,           |
|          | Audit Governance,     | PostgreSQL Audit Trail, Admin    | backend/routes/admin.js,     |
|          | & Testing Automation  | Management, 101 Jest Regressions | frontend/app/admin/audit     |
+----------+-----------------------+----------------------------------+------------------------------+
```

### Detailed Contribution Profiles

#### Member 1 — Frontend Architecture & Applicant Lifecycle
- **Individual Contribution Statement:**
  > *"My primary contribution was architecting the client-side presentation layer using Next.js 16 and TypeScript, and designing the applicant lifecycle experience. I implemented the applicant registration flow with 8-to-12 digit security PIN hashing, the account activation token interface, and the PIN recovery workflows. I developed the application creation dashboard and the file upload workspace that displays real-time classification badges, OCR extracted fields, and masked Aadhaar numbers. Additionally, I built the client-side session handlers and integrated the in-app notification center for applicant status updates."*
- **Technologies:** Next.js 16, React 19, TypeScript, Tailwind CSS, HTML5 File API.
- **Key Files:** [`frontend/app/register/page.tsx`](file:///d:/kyc%20doc%20platform/frontend/app/register/page.tsx), [`frontend/app/login/page.tsx`](file:///d:/kyc%20doc%20platform/frontend/app/login/page.tsx), [`frontend/app/applications/page.tsx`](file:///d:/kyc%20doc%20platform/frontend/app/applications/page.tsx), [`frontend/app/applications/[id]/page.tsx`](file:///d:/kyc%20doc%20platform/frontend/app/applications/[id]/page.tsx), [`frontend/components/Header.tsx`](file:///d:/kyc%20doc%20platform/frontend/components/Header.tsx).

#### Member 2 — Machine Learning, OCR & Document Intelligence
- **Individual Contribution Statement:**
  > *"My individual contribution focused on building the document intelligence microservice using Python and FastAPI. I implemented the document ingestion pipeline using Tesseract OCR and pdf2image to reliably extract text from scanned PDFs and images. I trained and evaluated the 9-class document classification model using Scikit-Learn TF-IDF vectorization and Calibrated Logistic Regression, implementing a 0.65 confidence threshold with fallback routing for unreadable documents. I also developed the information extraction engine for PAN and Aadhaar masking, and the cross-document consistency engine that performs exact DOB checks and fuzzy name comparisons to generate automated CRITICAL, WARNING, and INFO verification flags."*
- **Technologies:** Python 3.11, FastAPI, Tesseract OCR, PyTesseract, Scikit-Learn, NumPy, Regular Expressions.
- **Key Files:** [`ml/service/ocr.py`](file:///d:/kyc%20doc%20platform/ml/service/ocr.py), [`ml/service/classify.py`](file:///d:/kyc%20doc%20platform/ml/service/classify.py), [`ml/service/extract.py`](file:///d:/kyc%20doc%20platform/ml/service/extract.py), [`backend/lib/crossCheck.js`](file:///d:/kyc%20doc%20platform/backend/lib/crossCheck.js).

#### Member 3 — Backend Architecture, Security & AI Officer Copilot
- **Individual Contribution Statement:**
  > *"My primary contribution was engineering the core Express.js backend, designing the relational database schema in PostgreSQL using Prisma ORM, and integrating the local AI Officer Copilot. I implemented the role-based authorization middlewares, private document storage with authenticated streaming access, and session revocation using tokenVersion. I established the inter-service communication between Express and FastAPI using secure internal API keys. Furthermore, I integrated the local Ollama runtime hosting Qwen2.5 1.5B, engineered the deterministic grounding prompt that injects automated check results into the Copilot, and built the officer recommendation workflow that updates application status and triggers audit logging."*
- **Technologies:** Node.js 22, Express.js, PostgreSQL, Prisma ORM, Bcrypt, JWT, Ollama, Qwen2.5 1.5B.
- **Key Files:** [`backend/server.js`](file:///d:/kyc%20doc%20platform/backend/server.js), [`backend/routes/applications.js`](file:///d:/kyc%20doc%20platform/backend/routes/applications.js), [`backend/routes/auth.js`](file:///d:/kyc%20doc%20platform/backend/routes/auth.js), [`ml/service/copilot.py`](file:///d:/kyc%20doc%20platform/ml/service/copilot.py), [`frontend/app/officer/[id]/page.tsx`](file:///d:/kyc%20doc%20platform/frontend/app/officer/[id]/page.tsx).

#### Member 4 — RAG Policy Assistant, Governance & Quality Assurance
- **Individual Contribution Statement:**
  > *"My contribution centered on developing the RAG Banking and KYC Policy Assistant, implementing compliance audit logging, and leading end-to-end testing automation. I curated and indexed the 6 official regulatory Markdown gazettes across 30 statutory sections, and built the TF-IDF retrieval pipeline with banking acronym expansion and cosine similarity candidate selection. I integrated local Qwen2.5 synthesis with verifiable citations and strict 0.02-second guardrail refusals for out-of-scope queries. I developed the administrator user management portal, implemented the action filter mapping in the audit API, and authored the 101 automated Jest regression tests validating API security, PIN authentication, and data sanitization."*
- **Technologies:** Scikit-Learn (TF-IDF, Cosine Similarity), Python, Node.js, Jest, Supertest, PostgreSQL.
- **Key Files:** [`ml/service/rag.py`](file:///d:/kyc%20doc%20platform/ml/service/rag.py), [`backend/routes/admin.js`](file:///d:/kyc%20doc%20platform/backend/routes/admin.js), [`frontend/app/admin/audit/page.tsx`](file:///d:/kyc%20doc%20platform/frontend/app/admin/audit/page.tsx), [`frontend/app/admin/users/page.tsx`](file:///d:/kyc%20doc%20platform/frontend/app/admin/users/page.tsx), [`backend/tests/api.test.js`](file:///d:/kyc%20doc%20platform/backend/tests/api.test.js).

---

# 8. Project Uniqueness Explanation

When the external examiner asks: **"What is unique about your project compared to standard document verification systems?"**, deliver this structured explanation:

```
+----------------------------------------------------------------------------------------------------+
|                                    WHY OUR PLATFORM IS UNIQUE                                      |
+------------------------------+----------------------------------+----------------------------------+
| Architectural Dimension      | Typical Academic / Basic Project | Our Enterprise KYC Platform      |
+------------------------------+----------------------------------+----------------------------------+
| Operational Scope            | Isolated file upload script;     | Complete loan dossier lifecycle  |
|                              | single-image classifier          | across 4 strict enterprise roles |
+------------------------------+----------------------------------+----------------------------------+
| AI Architecture              | Cloud API dependency             | 100% on-premise local Ollama     |
|                              | (OpenAI / Gemini API keys)       | Qwen2.5 (zero external data leak)|
+------------------------------+----------------------------------+----------------------------------+
| Decision Guardrails          | Autonomous, unverified black-box | Human-supervised Copilot;        |
|                              | decision maker                   | advisory-only recommendations    |
+------------------------------+----------------------------------+----------------------------------+
| Regulatory Compliance        | None; unmasked identity records  | UIDAI Section 29 masking,        |
|                              | stored in database               | PMLA compliance & audit trail    |
+------------------------------+----------------------------------+----------------------------------+
| RAG Intelligence             | Generic chatbot without sources  | Grounded banking RAG with direct |
|                              | or hallucinated sections         | official RBI & NPCI citations    |
+------------------------------+----------------------------------+----------------------------------+
```

### Key Differentiating Pillars:
1. **Holistic Dossier-Centric Verification (Not Just Single-File Classification):**
   Typical machine learning projects take a single image and output a label like "Aadhaar". In contrast, our platform operates on a **complete loan application dossier**. It cross-checks multiple heterogeneous documents (Aadhaar, PAN, salary slips) against each other to identify cross-document synthetic identity discrepancies.
2. **On-Premise Privacy & Zero-Cloud Data Leakage:**
   Under banking secrecy regulations, customer identity records and salary information cannot be transmitted to public third-party LLM cloud APIs. Our entire AI stack—including Tesseract OCR, the 9-class Scikit-Learn classifier, and the Qwen2.5 language model—runs **100% locally on-premise** on the bank's hardware.
3. **Deterministic Grounding Over Hallucination:**
   Instead of asking an LLM to guess if a document is authentic, our system uses deterministic Python and regular expression checks to establish ground truth facts (exact DOB match, name token overlap score). The LLM is provided these facts as immutable context, preventing it from reversing findings or inventing details.
4. **Separation of Document Verification and Loan Sanction:**
   We enforce the prudential regulatory separation between **Verification Officers** (who validate document integrity) and **Credit Underwriters** (who evaluate financial capacity). The Copilot explicitly reminds users that its role is advisory document verification, not final loan sanctioning.
5. **Verifiable Traceability:**
   Every AI-generated answer in our RAG assistant is linked to an exact section and verified official gazette URL from the Reserve Bank of India, UIDAI, or NPCI, allowing immediate verification by internal auditors.

---

# 9. Member-Wise Technical Viva Questions & Answers

### Member 1 — Frontend, UX & Applicant Security

#### Q1.1: Why did you choose Next.js App Router instead of standard React with Vite?
**Answer:** Next.js App Router provides server-side route grouping, layout nesting, and strict client component isolation (`"use client"`). It allows us to enforce authentication guards before pages render, preventing unauthorized dashboard flashing. Its optimized asset bundling also ensures rapid load times for heavy document tables.

#### Q1.2: Why did you implement an 8-to-12 digit Security PIN instead of a standard password for applicants?
**Answer:** In banking applications, alphanumeric passwords frequently suffer from credential stuffing attacks, where users reuse compromised passwords from social networks. A dedicated 8-to-12 digit PIN—validated against repetitive sequences and dictionary patterns—ensures a clean, banking-specific credential. It is stored using Bcrypt hashing with cost factor 12.

#### Q1.3: How does your frontend protect against unauthorized route access?
**Answer:** In every protected page (such as `/officer`, `/admin/audit`, `/admin/users`), a `useEffect` hook immediately checks the active user's session role retrieved from the validated JWT in `localStorage`. If the token is absent or the role does not belong to the allowed role array, the client immediately redirects the user to `/login` or their authorized default dashboard.

#### Q1.4: How are file uploads handled on the client side?
**Answer:** The upload component leverages standard HTML5 File input with strict MIME-type and extension filtering (`.pdf`, `.png`, `.jpg`). The selected binary files are wrapped in `FormData` and streamed asynchronously to the backend `POST /applications/:id/documents` endpoint using `fetch`.

#### Q1.5: What happens if an applicant tries to upload a non-KYC file like an executable or oversized file?
**Answer:** Multer on the backend validates the file extension and rejects files over 10 MB or with unauthorized extensions (like `.exe`). The frontend catches the HTTP 400 error and renders a descriptive red alert banner informing the user to submit an approved document format.

#### Q1.6: How is sensitive data protected on the applicant's screen?
**Answer:** Extracted data strings are sanitized before rendering. On Aadhaar cards, the first 8 digits are replaced with `XXXX-XXXX-`, and on PAN cards, central digits are obfuscated. Raw unmasked numbers are never rendered in the client DOM.

#### Q1.7: How does the application submission workflow lock documents?
**Answer:** Once the applicant clicks `Submit Application for Review`, the application status transitions from `DRAFT` to `SUBMITTED`. In this state, the frontend upload and delete buttons are conditionally hidden, and the backend rejects any document modification requests on submitted dossiers.

#### Q1.8: How do in-app notifications work?
**Answer:** Notifications are persisted as database records linked to the applicant's user ID. When an officer records a recommendation, a notification record is created. The applicant's notification bell polls the backend API and displays real-time unread badges and messages.

---

### Member 2 — Machine Learning, OCR & Document Intelligence

#### Q2.1: Why did you use TF-IDF and Logistic Regression instead of a deep learning model like ResNet or BERT?
**Answer:** For document classification based on OCR text, TF-IDF combined with Calibrated Logistic Regression provides outstanding accuracy, near-instantaneous inference (under 50 milliseconds), and a tiny memory footprint (less than 10 MB). Deep learning models like LayoutLM or BERT require hundreds of megabytes of GPU memory and add substantial latency. In an on-premise banking setup, TF-IDF is lightweight, deterministic, highly explainable, and easily calibrated with confidence probabilities.

#### Q2.2: What is the difference between OCR and Document Classification?
**Answer:** OCR (Optical Character Recognition) is the process of converting pixel data from an image into raw text characters. Document classification is the machine learning task of analyzing that extracted text to determine the semantic type of the document—such as categorizing whether the text belongs to an Aadhaar card, a PAN card, or a salary slip.

#### Q2.3: How does Tesseract OCR work, and why was it chosen?
**Answer:** Tesseract v5 is an open-source OCR engine maintained by Google that uses an LSTM (Long Short-Term Memory) neural network to recognize text lines and character sequences. It was chosen because it runs completely offline, supports multi-page PDF rendering via `pdf2image`, and requires no external API keys or cloud transmissions.

#### Q2.4: How does your model handle low-quality scans or unreadable documents?
**Answer:** We enforce two safeguards: first, if the OCR extracts fewer than 20 characters, the file is flagged as unreadable. Second, our Logistic Regression model outputs calibrated probabilities; if the highest class probability is below our **0.65 threshold**, the document is classified as `other_unknown` with status `needs_review`, preventing false classifications from contaminating the review queue.

#### Q2.5: What features does TF-IDF extract from the document text?
**Answer:** TF-IDF (Term Frequency-Inverse Document Frequency) measures how important a word or n-gram is to a specific document relative to the whole corpus. Our vectorizer extracts unigrams and bigrams (e.g., "income tax", "permanent account", "unique identification") as well as character n-grams with sublinear term-frequency scaling. This ensures that unique regulatory keywords receive high numerical weights.

#### Q2.6: How do you verify identity consistency between documents with different name spellings?
**Answer:** We implement fuzzy token-sort string matching. First, strings are lowercased and stripped of honorifics (Mr., Ms., Dr.). The tokens are sorted alphabetically so that "Powar Shreya Nandkumar" matches "Shreya Nandkumar Powar". A Levenshtein-distance ratio above 0.80 generates an `INFO` pass flag, while lower scores trigger a `CRITICAL` discrepancy alert.

#### Q2.7: How does your system comply with UIDAI Section 29 regarding Aadhaar numbers?
**Answer:** In accordance with UIDAI regulations, non-banking entities and non-vault repositories must never store the full 12-digit Aadhaar number. Our extraction engine applies a regular expression pattern to detect the 12-digit number and immediately replaces the first 8 digits with `XXXX-XXXX-`, persisting only the masked string.

#### Q2.8: Can your system detect physical document forgery?
**Answer:** Our current implementation performs digital metadata checks, OCR character consistency, and demographic cross-referencing. It detects synthetic identity discrepancies (e.g. mismatched names or birth dates across cards). Advanced physical forensic checks—such as microscopic paper texture analysis or UV hologram spectral inspection—require specialized optical hardware scanners and are designated for future scope.

---

### Member 3 — Backend Architecture, Security & AI Officer Copilot

#### Q3.1: Why did you choose Node.js/Express for the backend and Python/FastAPI for the ML service instead of building everything in Python?
**Answer:** This adheres to microservice best practices. Node.js with Express excels at asynchronous I/O, concurrent web traffic, user session management, and database transactions via Prisma. Python is the industry standard for machine learning, OCR, and AI pipelines. By separating them, the compute-heavy ML microservice can scale independently without blocking the responsive web API.

#### Q3.2: How do Express and FastAPI communicate securely?
**Answer:** The Express backend and FastAPI communicate over a private localhost network. Every request from Express includes a shared cryptographic secret header (`X-Internal-Key`). FastAPI verifies this header before processing any OCR, classification, or Copilot request, preventing unauthorized callers from accessing internal ML endpoints.

#### Q3.3: How does your platform revoke active JWT sessions when credentials change?
**Answer:** Every user in our PostgreSQL database has a `tokenVersion` integer column. When a JWT is signed, the user's current `tokenVersion` is embedded in the payload. On every authenticated request, our `authenticate` middleware queries PostgreSQL; if the token's version does not match the database value (because a PIN change or admin action incremented it), the request is rejected with HTTP 401.

#### Q3.4: Why did you select Qwen2.5 1.5B and Ollama instead of calling an OpenAI or Claude API?
**Answer:** Financial KYC data contains highly sensitive Personally Identifiable Information (PII). Transmitting applicant names, birth dates, and document texts to public commercial cloud APIs violates data localization regulations and client confidentiality. Ollama allows us to host Qwen2.5 1.5B locally on standard workstation hardware, achieving high-quality inference with zero cloud latency and zero external data leakage.

#### Q3.5: How do you prevent the AI Officer Copilot from hallucinating or reversing verification findings?
**Answer:** We use **deterministic grounding**. Before the LLM is called, our backend executes deterministic rule-based checks on the extracted data (exact DOB comparison, name token matching). These verified results are injected into the prompt as structured evidence. The system prompt strictly constrains the model: *"Answer strictly on the provided CheckResult evidence. Do not reverse findings or fabricate regulatory sections."*

#### Q3.6: Why is the AI Officer Copilot advisory rather than an autonomous decision-maker?
**Answer:** Regulatory guidelines issued by the Reserve Bank of India mandate that loan verification decisions must involve human accountability. An automated model cannot be held legally responsible for fraudulent onboarding or biased credit decisions. The Copilot acts as an intelligent assistant summarizing facts, while the human Verification Officer records the binding recommendation.

#### Q3.7: What is the separation between Document Verification and Credit Underwriting?
**Answer:** Document verification (KYC/CDD) validates that the applicant is who they claim to be and that their identity documents are authentic and consistent. Credit underwriting evaluates financial capacity, credit scores (CIBIL), debt-to-income ratios, and loan repayment capacity. Our platform focuses strictly on document verification; our Copilot explicitly clarifies this distinction.

#### Q3.8: What happens to the Copilot if the local Ollama process is stopped or crashes?
**Answer:** In `ml/service/copilot.py` and `rag.py`, we implement a socket-level timeout check. If Ollama is unreachable, the system gracefully falls back to **Deterministic Grounded Retrieval Mode**. The officer receives the verified rule-based findings without interruption, with a clear disclaimer that the local LLM is offline.

---

### Member 4 — RAG, Compliance Monitoring, Administrator & Governance

#### Q4.1: What is RAG, and why is it used instead of fine-tuning the language model?
**Answer:** RAG stands for Retrieval-Augmented Generation. Instead of retraining or fine-tuning model weights—which is computationally expensive, prone to catastrophic forgetting, and can still hallucinate outdated facts—RAG dynamically retrieves verified text chunks from an external knowledge base at query time and provides them to the LLM as grounding context. When regulations change, we simply update the policy document without retraining the model.

#### Q4.2: Why did you implement TF-IDF retrieval instead of a dense vector database like ChromaDB or FAISS?
**Answer:** For our focused knowledge base of 30 regulatory sections, TF-IDF with sublinear term-frequency scaling is computationally lightweight, deterministic, and executes in less than 2 milliseconds with zero external infrastructure overhead. Dense embedding models and vector databases require heavy embedding generation libraries and substantial memory without providing a noticeable benefit on compact, keyword-specific statutory circulars.

#### Q4.3: What is Cosine Similarity, and how is it used in your retrieval engine?
**Answer:** Cosine similarity measures the cosine of the angle between two multi-dimensional vectors in a vector space. In our RAG pipeline, the user's expanded query vector and each policy section's TF-IDF vector are compared using:
$$\text{Cosine Similarity} = \frac{\mathbf{A} \cdot \mathbf{B}}{\|\mathbf{A}\| \|\mathbf{B}\|}$$
Values range from 0 to 1; chunks with the highest cosine score represent the closest semantic match and are supplied to the LLM.

#### Q4.4: How does your RAG assistant understand banking acronyms like FD, RD, and EMI?
**Answer:** We implemented an automated query expansion dictionary in `ml/service/rag.py`. When a query contains an acronym such as `FD` or `RTGS`, our engine detects the token via regular expressions and appends full statutory terms (such as *"fixed deposit term deposit premature withdrawal"*) before vectorization, ensuring high cosine overlap with formal regulatory sections.

#### Q4.5: How does your platform handle out-of-scope or speculative questions?
**Answer:** We implement dual guardrails: keyword filtering for known irrelevant domains (crypto, stock predictions, sports) and a minimum cosine relevance threshold of 0.08. If a query does not match approved banking policies, the system returns an immediate refusal disclaimer with **zero citations** in approximately 0.02 seconds.

#### Q4.6: How is the audit log implemented, and can users or officers tamper with it?
**Answer:** The audit trail is stored in the PostgreSQL `AuditLog` table using Prisma. There are no `UPDATE` or `DELETE` endpoints exposed in our backend API for audit records; the system only performs append operations (`logAudit`). Every record captures the user ID, action type, client IP address, and an immutable JSON payload.

#### Q4.7: What are the primary responsibilities of the Platform Administrator?
**Answer:** The Administrator manages the user directory, provisions new staff accounts (Verification Officers, Compliance Auditors), adjusts roles, and toggles user active status (enabling or disabling accounts). To prevent system lockout, the backend enforces a safeguard that prevents deactivating or demoting the last active administrator.

#### Q4.8: What are the main limitations of your project, and what is your future scope?
**Answer:** Current limitations include:
1. Classification is text-based and depends on OCR quality; purely graphical documents without text cannot be classified.
2. The system runs on a local development server rather than a distributed Kubernetes cluster.
3. Advanced biometric facial matching between Aadhaar photo and selfie is not yet integrated.
**Future scope** includes adding deep-learning vision models for layout analysis, automated video-KYC face-liveness detection, and integration with the RBI Central KYC Registry (CKYCR) API.

---

# 10. Complete Pre-Presentation Rehearsal Plan

Follow this checklist 30 minutes before your presentation to ensure flawless execution:

```
+----------------------------------------------------------------------------------------------------+
|                                  PRE-PRESENTATION SERVICE CHECKLIST                                |
+------------------------+------------------+-----------------------------+--------------------------+
| Service Name           | Target Port      | Terminal Command            | Verification URL / Test  |
+------------------------+------------------+-----------------------------+--------------------------+
| PostgreSQL Service     | TCP 5432         | pg_ctl status / net start   | 127.0.0.1:5432 connected |
| Ollama Service         | HTTP 11434       | ollama serve                | http://127.0.0.1:11434   |
| FastAPI ML Service     | HTTP 8000        | uvicorn ml.service.main:app | http://127.0.0.1:8000/   |
|                        |                  |                             | health                   |
| Express Backend        | HTTP 4000        | node backend/server.js      | http://localhost:4000/   |
|                        |                  | (USE_TEST_ENV=true)         | health                   |
| Next.js Frontend       | HTTP 3000        | npm run dev                 | http://localhost:3000    |
+------------------------+------------------+-----------------------------+--------------------------+
```

### Pre-Arranged Browser Tabs to Open:
1. **Tab 1:** `http://localhost:3000/login` (Ready for Member 1 applicant login).
2. **Tab 2:** `http://localhost:3000/officer/demo_verified_kyc_2026` (Pre-loaded clean reference case for Member 2 & 3).
3. **Tab 3:** `http://localhost:3000/officer/cmwhnk4qz000111t5hrl9qm28` (Pre-loaded discrepancy reference case for Member 2).
4. **Tab 4:** `http://localhost:3000/admin/audit` (Pre-loaded audit dashboard for Member 4).
5. **Tab 5:** `http://localhost:3000/admin/users` (Pre-loaded administrator management for Member 4).

### Contingency Protocols (What to Do If Something Goes Wrong):
- **If LLM response takes longer than 15 seconds:** Explain to the examiner: *"Because Ollama runs locally on CPU/GPU without commercial cloud servers, the first inference query warms up the model weights. Subsequent queries execute in 2 to 3 seconds."*
- **If Ollama crashes or is stopped:** The system automatically falls back to **Deterministic Grounded Retrieval Mode**. The Copilot and RAG assistant will continue displaying the grounded factual excerpts and citations. Point this out as an enterprise high-availability feature!
- **If an external official government link (RBI / NPCI) fails or is slow:** Explain: *"External Indian government portals frequently implement anti-hotlinking and dynamic session checks. Our RAG engine displays the exact regulatory circular title, section, and statutory citation directly on screen, guaranteeing verifiable legal grounding even during external network downtime."*

---

# 11. Final Connected Demonstration Sequence

Here is the single end-to-end demonstration sequence linking all four members during your 12-minute presentation:

```
[MEMBER 1]
1. Open http://localhost:3000 -> Show Home page & 4-role architecture.
2. Sign in as Applicant (shreyapowar598@gmail.com / PIN: 74839201).
3. Create new application "Education Loan Verification Dossier".
4. Upload clean_aadhaar.pdf & clean_pan.pdf.
5. Click "Submit Application for Review" -> Lock status to SUBMITTED.
6. Handover to Member 2.

[MEMBER 2]
7. Explain OCR ingestion, TF-IDF feature extraction, and 9-class Logistic Regression.
8. Point out 98% classification confidence and Aadhaar masking (XXXX-XXXX-6589).
9. Open demo_verified_kyc_2026 -> Show clean identity-consistent application (DOB & Name Pass).
10. Open cmwhnk4qz000111t5hrl9qm28 -> Show discrepancy application (CRITICAL Name Mismatch alert).
11. Handover to Member 3.

[MEMBER 3]
12. Sign in as Verification Officer (smoke.officer@bank.local / StaffPassword123!).
13. Open Officer Review Workspace for the clean application.
14. Show AI Officer Copilot executive summary powered by local Qwen2.5 1.5B.
15. Ask Copilot: "Do Name and DOB match?" -> Show grounded instant answer.
16. Record Verification Recommendation: APPROVE with official comment.
17. Show updated status RECOMMENDED & dispatched applicant notification.
18. Handover to Member 4.

[MEMBER 4]
19. Sign in as Compliance Auditor (smoke.auditor@bank.local / StaffPassword123!).
20. Open Audit Dashboard (http://localhost:3000/admin/audit).
21. Demonstrate audit filters: APP_SUBMIT, APP_REVIEW, ROLE_CHANGE, DOC_DELETE.
22. Ask RAG Chatbot: "How does reducing balance EMI work?" -> Show RBI Master Direction citation.
23. Ask RAG Chatbot: "What is tomorrow's stock market price?" -> Show instant 0.02s refusal.
24. Sign in as Admin -> Show 4-role user directory and staff provisioning.
25. Deliver project conclusions and open floor for viva questions.
```

All team members are now equipped with an exact speaking script, structured technical viva answers, and a live demonstration script based strictly on the verified local codebase.