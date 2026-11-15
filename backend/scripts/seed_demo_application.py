# backend/scripts/seed_demo_application.py
"""Creates a clean, consistent synthetic demonstration application for external presentation.

Preserves all existing records.
Application contains:
- Consistent Aadhaar Card and PAN Card for Shreya Nandkumar Powar
- All identity checks MATCHED (DOB match, Name match, Masked Aadhaar)
- Ready for Verification Officer review demonstration.
"""

import sys
import psycopg2
from urllib.parse import urlparse

# Connect strictly to local test DB
db_url = "postgresql://postgres:postgres@127.0.0.1:5432/kyc_doc_platform_test?sslmode=disable"
conn = psycopg2.connect(db_url)
conn.autocommit = False
cur = conn.cursor()

try:
    # 1. Get Shreya's user ID
    cur.execute("SELECT id FROM \"User\" WHERE email = 'shreyapowar598@gmail.com';")
    row = cur.fetchone()
    if not row:
        print("Shreya user not found, looking for an applicant...")
        cur.execute("SELECT id FROM \"User\" WHERE role = 'APPLICANT' LIMIT 1;")
        row = cur.fetchone()
    
    applicant_id = row[0]
    print(f"Using applicant ID: {applicant_id}")

    # 2. Check if demo application already exists
    demo_app_id = "demo_verified_kyc_2026"
    cur.execute("SELECT id FROM \"Application\" WHERE id = %s;", (demo_app_id,))
    if cur.fetchone():
        print("Demo application already exists. Refreshing records...")
        cur.execute("DELETE FROM \"CheckResult\" WHERE \"applicationId\" = %s;", (demo_app_id,))
        cur.execute("DELETE FROM \"Document\" WHERE \"applicationId\" = %s;", (demo_app_id,))
        cur.execute("DELETE FROM \"Application\" WHERE id = %s;", (demo_app_id,))

    # 3. Create Application
    cur.execute(
        """
        INSERT INTO "Application" (id, "applicantId", title, status, "submissionCycle", "createdAt", "submittedAt")
        VALUES (%s, %s, %s, %s, 1, NOW(), NOW());
        """,
        (demo_app_id, applicant_id, "Education Loan — Verified KYC Dossier (Demo)", "SUBMITTED")
    )

    # 4. Create Documents
    cur.execute(
        """
        INSERT INTO "Document" (id, filename, "originalName", class, confidence, outcome, "ocrChars", text, "applicationId", "fileSize", "mimeType")
        VALUES 
        (9001, 'demo_aadhaar.pdf', 'Aadhaar_Card_Masked.pdf', 'aadhaar_card', 0.98, 'CLASSIFIED', 210, 'GOVERNMENT OF INDIA\nAadhaar Card\nName: Shreya Nandkumar Powar\nDOB: 15/08/2002\nGender: Female\nXXXX-XXXX-6589', %s, 102400, 'application/pdf'),
        (9002, 'demo_pan.pdf', 'PAN_Card_Verified.pdf', 'pan_card', 0.97, 'CLASSIFIED', 195, 'INCOME TAX DEPARTMENT\nGOVT. OF INDIA\nPermanent Account Number: HUAPP8921G\nName: SHREYA NANDKUMAR POWAR\nDOB: 15/08/2002', %s, 98400, 'application/pdf')
        ON CONFLICT (id) DO UPDATE SET text = EXCLUDED.text;
        """,
        (demo_app_id, demo_app_id)
    )

    # 5. Create Matching Consistency Checks
    cur.execute(
        """
        INSERT INTO "CheckResult" ("applicationId", "check", severity, "reasonCode", message, "createdAt")
        VALUES 
        (%s, 'DOB Consistency Check', 'INFO', 'DOB_MATCH', 'Date of birth matches exactly between Aadhaar Card and PAN Card (15/08/2002)', NOW()),
        (%s, 'Name Consistency Check', 'INFO', 'NAME_MATCH', 'Full name matches consistently across Aadhaar Card and PAN Card (SHREYA NANDKUMAR POWAR)', NOW()),
        (%s, 'Aadhaar Masking Compliance Check', 'INFO', 'AADHAAR_MASKED', 'Aadhaar card is properly masked with first 8 digits redacted (XXXX-XXXX-6589)', NOW());
        """,
        (demo_app_id, demo_app_id, demo_app_id)
    )

    conn.commit()
    print("✓ Successfully prepared consistent synthetic demo application 'demo_verified_kyc_2026'!")

except Exception as e:
    conn.rollback()
    print(f"Error seeding demo application: {e}", file=sys.stderr)
    sys.exit(1)
finally:
    cur.close()
    conn.close()
