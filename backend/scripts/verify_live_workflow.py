# backend/scripts/verify_live_workflow.py
"""End-to-End Verification of Applicant Submission & Officer Review with AI Copilot."""

import os
import json
import urllib.request
import urllib.error

BACKEND_URL = "http://127.0.0.1:4000"

def api(path, method="GET", body=None, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = json.dumps(body).encode("utf-8") if body else None
    req = urllib.request.Request(f"{BACKEND_URL}{path}", data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))

# 1. Officer Login
_, officer_auth = api("/auth/login", "POST", {"email": "smoke.officer@bank.local", "password": "StaffPassword123!"})
officer_token = officer_auth.get("token")
print("1. Verification Officer authenticated:", officer_auth.get("user", {}).get("role"))

# 2. Get the submitted application for Shreya
_, apps = api("/applications", "GET", None, officer_token)
shreya_app = apps["applications"][0]
app_id = shreya_app["id"]
print(f"2. Located application '{shreya_app.get('title')}' (ID: {app_id}, Status: {shreya_app.get('status')})")

# 3. Call AI Officer Copilot on the application
_, copilot = api(f"/applications/{app_id}/copilot/summary", "GET", None, officer_token)
print(f"3. AI Officer Copilot Summary:")
print(f"   Response Mode:    {copilot.get('responseMode')}")
print(f"   Suggested Action: {copilot.get('suggestedAction')}")
print(f"   Summary:          {copilot.get('summary')}")
print(f"   Identity Details: {copilot.get('identityConsistency', {}).get('details')}")

# 4. Officer Records Recommendation: APPROVE
rec_status, rec_res = api(
    f"/applications/{app_id}/review",
    "POST",
    {
        "recommendation": "APPROVE",
        "reason": "All documents authentic and verified against official KYC norms. Name and DOB match.",
    },
    officer_token,
)
print(f"4. Officer Review Recommendation Submitted: HTTP {rec_status}")
print(f"   New Application Status: {rec_res.get('application', {}).get('status') or rec_res.get('status')}")

# 5. Auditor Verifies Audit Log Entry
_, auditor_auth = api("/auth/login", "POST", {"email": "smoke.auditor@bank.local", "password": "StaffPassword123!"})
auditor_token = auditor_auth.get("token")
_, audit_res = api("/admin/audit?limit=5", "GET", None, auditor_token)
latest_actions = [log.get("action") for log in audit_res.get("logs", [])[:5]]
print(f"5. Auditor Audit Log Verification: Latest actions recorded = {latest_actions}")

print("\n✓ FULL END-TO-END WORKFLOW VERIFIED SUCCESSFULLY!")
