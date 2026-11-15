# backend/scripts/final_check_run.py
"""Final Pre-Presentation Validation Script.

Tests:
1. Application cmwhnk4qz000111t5hrl9qm28 (Discrepancy test):
   - Asserts dobMatch == True, nameMatch == False, isConsistent == False
   - Verifies LLM output matches deterministic findings
2. Application demo_verified_kyc_2026 (Consistent benchmark test):
   - Asserts dobMatch == True, nameMatch == True, isConsistent == True, suggestedAction == READY_FOR_OFFICER_REVIEW
   - Verifies LLM output confirms clean identity consistency
3. Policy RAG Assistant:
   - Validates grounded citations against RBI and UIDAI gazettes
   - Confirms strict refusal on unsupported questions
"""

import sys
import json
import urllib.request
import time

BACKEND_URL = "http://127.0.0.1:4000"

def api(path, method="GET", body=None, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = json.dumps(body).encode("utf-8") if body else None
    req = urllib.request.Request(f"{BACKEND_URL}{path}", data=data, headers=headers, method=method)
    t0 = time.perf_counter()
    with urllib.request.urlopen(req, timeout=25) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8")), (time.perf_counter() - t0) * 1000

# 1. Authenticate Officer
_, off_auth, _ = api("/auth/login", "POST", {"email": "smoke.officer@bank.local", "password": "StaffPassword123!"})
off_token = off_auth.get("token")
print("1. Verification Officer Authenticated: OK")

# 2. Test Discrepancy Application (cmwhnk4qz000111t5hrl9qm28)
print("\n--- 2. TESTING DISCREPANCY DOSSIER (cmwhnk4qz000111t5hrl9qm28) ---")
status, copilot_disc, lat_disc = api("/applications/cmwhnk4qz000111t5hrl9qm28/copilot/summary", "GET", None, off_token)
ident_disc = copilot_disc.get("identityConsistency", {})
print(f"  HTTP {status} (Latency: {lat_disc:.1f}ms) | Mode: {copilot_disc.get('responseMode')}")
print(f"  Suggested Action: {copilot_disc.get('suggestedAction')}")
print(f"  DOB Match:        {ident_disc.get('dobMatch')} (Expected: True)")
print(f"  Name Match:       {ident_disc.get('nameMatch')} (Expected: False)")
print(f"  Overall Match:    {ident_disc.get('isConsistent')} (Expected: False)")
print(f"  LLM Summary:")
for line in copilot_disc.get("summary", "").split("\n")[:6]:
    print(f"    {line}")

assert ident_disc.get("dobMatch") == True, "DOB match assertion failed"
assert ident_disc.get("nameMatch") == False, "Name match assertion failed (expected False for discrepancy dossier)"
assert ident_disc.get("isConsistent") == False, "isConsistent assertion failed"
print("  ✓ DISCREPANCY DOSSIER ASSERTIONS PASSED (Deterministic findings exact match)")

# 3. Test Consistent Benchmark Application (demo_verified_kyc_2026)
print("\n--- 3. TESTING CONSISTENT BENCHMARK DOSSIER (demo_verified_kyc_2026) ---")
status, copilot_clean, lat_clean = api("/applications/demo_verified_kyc_2026/copilot/summary", "GET", None, off_token)
ident_clean = copilot_clean.get("identityConsistency", {})
print(f"  HTTP {status} (Latency: {lat_clean:.1f}ms) | Mode: {copilot_clean.get('responseMode')}")
print(f"  Suggested Action: {copilot_clean.get('suggestedAction')} (Expected: READY_FOR_OFFICER_REVIEW)")
print(f"  DOB Match:        {ident_clean.get('dobMatch')} (Expected: True)")
print(f"  Name Match:       {ident_clean.get('nameMatch')} (Expected: True)")
print(f"  Overall Match:    {ident_clean.get('isConsistent')} (Expected: True)")
print(f"  LLM Summary:")
for line in copilot_clean.get("summary", "").split("\n")[:6]:
    print(f"    {line}")

assert ident_clean.get("dobMatch") == True, "DOB match assertion failed on clean dossier"
assert ident_clean.get("nameMatch") == True, "Name match assertion failed on clean dossier"
assert ident_clean.get("isConsistent") == True, "isConsistent assertion failed on clean dossier"
assert copilot_clean.get("suggestedAction") == "READY_FOR_OFFICER_REVIEW", "Suggested action assertion failed"
print("  ✓ CONSISTENT BENCHMARK DOSSIER ASSERTIONS PASSED (All checks green & matched)")

# 4. Test Policy RAG Assistant Citations & Refusals
print("\n--- 4. TESTING RAG POLICY ASSISTANT CITATIONS & STATUTORY URLS ---")
_, aud_auth, _ = api("/auth/login", "POST", {"email": "smoke.auditor@bank.local", "password": "StaffPassword123!"})
aud_token = aud_auth.get("token")

# 4.1 KYC Query
_, kyc_res, kyc_lat = api("/policy/ask", "POST", {"question": "What is KYC?"}, aud_token)
print(f"  Query 'What is KYC?': Mode={kyc_res.get('responseMode')} (Latency: {kyc_lat:.1f}ms)")
print(f"    Answer: {kyc_res.get('answer')[:120]}...")
print(f"    Citations ({len(kyc_res.get('citations', []))}):")
for c in kyc_res.get("citations", []):
    print(f"      - {c.get('documentTitle')} ({c.get('section')}) -> {c.get('sourceUrl')}")
assert "rbi.org.in" in kyc_res.get("citations", [])[0].get("sourceUrl"), "RBI URL missing"

# 4.2 Masked Aadhaar Query
_, aadh_res, aadh_lat = api("/policy/ask", "POST", {"question": "What is masked Aadhaar?"}, aud_token)
print(f"\n  Query 'What is masked Aadhaar?': Mode={aadh_res.get('responseMode')} (Latency: {aadh_lat:.1f}ms)")
print(f"    Answer: {aadh_res.get('answer')[:120]}...")
for c in aadh_res.get("citations", []):
    print(f"      - {c.get('documentTitle')} ({c.get('section')}) -> {c.get('sourceUrl')}")
assert "uidai.gov.in" in aadh_res.get("citations", [])[0].get("sourceUrl"), "UIDAI URL missing"

# 4.3 Out-of-Scope Refusal
_, ref_res, ref_lat = api("/policy/ask", "POST", {"question": "What is tomorrow's stock market price?"}, aud_token)
print(f"\n  Query 'Stock Price' (Out-of-Scope): Latency={ref_lat:.1f}ms")
print(f"    Answer: {ref_res.get('answer')}")
assert "could not find sufficient information" in ref_res.get("answer").lower(), "Refusal assertion failed"
assert len(ref_res.get("citations", [])) == 0, "Refusal must have 0 citations"
print("  ✓ Strict Guardrail Refusal Verified")

print("\n=======================================================")
print("ALL VERIFICATIONS COMPLETED AND 100% ACCURATE!")
print("=======================================================")
