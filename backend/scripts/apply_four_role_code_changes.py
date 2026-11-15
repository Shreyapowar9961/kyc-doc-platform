# backend/scripts/apply_four_role_code_changes.py
import os

replacements = [
    (
        "backend/routes/admin.js",
        'role: z.enum(["APPLICANT", "OFFICER", "MANAGER", "FRAUD_ANALYST", "AUDITOR", "ADMIN"])',
        'role: z.enum(["APPLICANT", "OFFICER", "AUDITOR", "ADMIN"])',
    ),
    (
        "backend/routes/admin.js",
        'role: z.enum(["OFFICER", "MANAGER", "FRAUD_ANALYST", "AUDITOR", "ADMIN", "APPLICANT"])',
        'role: z.enum(["OFFICER", "AUDITOR", "ADMIN", "APPLICANT"])',
    ),
    (
        "backend/routes/admin.js",
        'requireRole("ADMIN", "OFFICER", "MANAGER")',
        'requireRole("ADMIN", "OFFICER")',
    ),
    (
        "backend/routes/applications.js",
        '["OFFICER", "MANAGER", "FRAUD_ANALYST"].includes(user.role)',
        '["OFFICER"].includes(user.role)',
    ),
    (
        "backend/routes/applications.js",
        'requireRole("OFFICER", "MANAGER")',
        'requireRole("OFFICER")',
    ),
    (
        "backend/routes/applications.js",
        'requireRole("OFFICER", "MANAGER", "ADMIN")',
        'requireRole("OFFICER", "ADMIN")',
    ),
    (
        "backend/routes/applications.js",
        'requireRole("OFFICER", "MANAGER", "FRAUD_ANALYST", "ADMIN")',
        'requireRole("OFFICER", "ADMIN")',
    ),
    (
        "backend/routes/documents.js",
        '["OFFICER", "MANAGER", "FRAUD_ANALYST"].includes(user.role)',
        '["OFFICER"].includes(user.role)',
    ),
    (
        "backend/routes/history.js",
        '["OFFICER", "MANAGER", "FRAUD_ANALYST"].includes(user.role)',
        '["OFFICER"].includes(user.role)',
    ),
    (
        "backend/middleware/ownership.js",
        '["OFFICER", "MANAGER", "FRAUD_ANALYST"].includes(user.role)',
        '["OFFICER"].includes(user.role)',
    ),
    (
        "frontend/lib/api.ts",
        'export type Role = "APPLICANT" | "OFFICER" | "MANAGER" | "FRAUD_ANALYST" | "AUDITOR" | "ADMIN";',
        'export type Role = "APPLICANT" | "OFFICER" | "AUDITOR" | "ADMIN";',
    ),
    (
        "frontend/app/admin/users/page.tsx",
        'const ROLES: Role[] = ["APPLICANT", "OFFICER", "MANAGER", "FRAUD_ANALYST", "AUDITOR", "ADMIN"];',
        'const ROLES: Role[] = ["APPLICANT", "OFFICER", "AUDITOR", "ADMIN"];',
    ),
    (
        "frontend/app/admin/users/page.tsx",
        'const STAFF_ROLES: Role[] = ["OFFICER", "MANAGER", "FRAUD_ANALYST", "AUDITOR", "ADMIN"];',
        'const STAFF_ROLES: Role[] = ["OFFICER", "AUDITOR", "ADMIN"];',
    ),
    (
        "frontend/app/officer/[id]/page.tsx",
        '["OFFICER", "MANAGER", "FRAUD_ANALYST", "ADMIN"].includes(cur.role)',
        '["OFFICER", "ADMIN"].includes(cur.role)',
    ),
    (
        "frontend/app/page.tsx",
        '["OFFICER", "MANAGER", "FRAUD_ANALYST"].includes(u.role)',
        '["OFFICER"].includes(u.role)',
    ),
    (
        "frontend/app/page.tsx",
        'Six granular roles (Applicant, Officer, Manager, Fraud Analyst, Auditor, Admin)',
        'Four focused roles (Applicant, Verification Officer, Compliance Auditor, Platform Admin)',
    ),
]

for file_rel, target, replacement in replacements:
    file_path = os.path.abspath(file_rel)
    if not os.path.exists(file_path):
        print(f"Skipping missing file: {file_rel}")
        continue
    with open(file_path, "r", encoding="utf-8") as f:
        content = f.read()
    if target in content:
        content = content.replace(target, replacement)
        with open(file_path, "w", encoding="utf-8") as f:
            f.write(content)
        print(f"✓ Updated {file_rel}")
    else:
        print(f"! Target not found in {file_rel}: {target[:40]}...")

print("\nCode replacements completed!")
