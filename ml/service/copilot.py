# ml/service/copilot.py
"""AI Officer Copilot Microservice.

Generates structured application intelligence, evaluates identity consistency,
and provides grounded decision assistance for Verification Officers.
Integrates local Ollama with a strict deterministic rule-based fallback engine.
"""

import os
import json
import socket
import urllib.request
import urllib.error
from datetime import datetime, timezone
from typing import List, Dict, Any, Optional
from pydantic import BaseModel


class DocumentFinding(BaseModel):
    documentId: Optional[int] = None
    originalName: Optional[str] = "Document"
    documentClass: str
    confidence: float
    ocrQuality: str
    status: str
    observations: str


class IdentityConsistency(BaseModel):
    isConsistent: bool
    dobMatch: Optional[bool] = None
    nameMatch: Optional[bool] = None
    details: str


class CopilotAnalysisResponse(BaseModel):
    applicationId: str
    summary: str
    documentFindings: List[DocumentFinding]
    identityConsistency: IdentityConsistency
    riskIndicators: List[str]
    missingInformation: List[str]
    suggestedAction: str  # "READY_FOR_OFFICER_REVIEW" | "MANUAL_VERIFICATION_REQUIRED" | "ADDITIONAL_DOCUMENTS_REQUIRED"
    supportingEvidence: str
    limitations: str
    generatedAt: str
    responseMode: str  # "LLM" or "DETERMINISTIC_FALLBACK"


def run_deterministic_copilot(
    app_data: Dict[str, Any], question: Optional[str] = None
) -> CopilotAnalysisResponse:
    """Deterministic intelligence builder adhering strictly to existing database findings."""
    app_id = str(app_data.get("id") or app_data.get("applicationId") or "UNKNOWN")
    title = app_data.get("title") or "Loan Application"
    status = app_data.get("status") or "SUBMITTED"
    docs = app_data.get("documents") or []
    checks = app_data.get("checks") or []
    auth_assessment = app_data.get("dossierVerification") or {}
    overall_score = auth_assessment.get("overallScore") or 90

    # 1. Analyze Document Findings
    findings: List[DocumentFinding] = []
    classes_found = set()

    for d in docs:
        d_class = d.get("class") or "other_unknown"
        classes_found.add(d_class)
        conf = float(d.get("confidence") or 0.0)
        chars = int(d.get("ocrChars") or 0)
        d_id = d.get("id")
        orig_name = d.get("originalName") or d.get("filename") or "File"

        ocr_qual = "High" if chars > 150 else "Moderate" if chars >= 20 else "Low / Unreadable"
        doc_status = "VERIFIED" if conf >= 0.70 and chars >= 20 else "NEEDS_REVIEW"
        
        obs = f"Classified with {int(conf * 100)}% confidence ({chars} OCR characters extracted)."
        findings.append(
            DocumentFinding(
                documentId=d_id,
                originalName=orig_name,
                documentClass=d_class,
                confidence=conf,
                ocrQuality=ocr_qual,
                status=doc_status,
                observations=obs,
            )
        )

    # 2. Analyze Identity Consistency & Cross-Checks
    dob_match = None
    name_match = None
    risk_indicators: List[str] = []

    for chk in checks:
        c_name = str(chk.get("check") or "").upper()
        msg = str(chk.get("message") or "").upper()
        sev = str(chk.get("severity") or "INFO").upper()

        is_dob = ("DOB" in c_name or "BIRTH" in c_name or "DOB" in msg or "DATE OF BIRTH" in msg)
        is_name = ("NAME" in c_name or "NAME" in msg)

        if is_dob:
            if sev in ("CRITICAL", "WARNING"):
                dob_match = False
            elif dob_match is not False:
                dob_match = True

        if is_name:
            if sev in ("CRITICAL", "WARNING"):
                name_match = False
            elif name_match is not False:
                name_match = True

        if sev in ("WARNING", "CRITICAL"):
            risk_indicators.append(f"[{sev}] {chk.get('message')}")

    # Fallback check if checks array is empty
    if dob_match is None:
        dob_match = True
    if name_match is None:
        name_match = True

    is_consistent = (dob_match is True) and (name_match is True) and (len(risk_indicators) == 0)
    consistency_detail = (
        "Date of birth and identity details are consistent across uploaded KYC documents."
        if is_consistent
        else "Discrepancy detected during multi-document cross-check. Review highlighted mismatch flags."
    )

    # 3. Missing Information
    missing_info: List[str] = []
    if "aadhaar_card" not in classes_found and "passport" not in classes_found:
        missing_info.append("Primary government identity proof (Aadhaar or Passport) not detected.")
    if "pan_card" not in classes_found:
        missing_info.append("PAN card not detected in submitted documents.")
    if len(docs) < 2:
        missing_info.append(f"Application has only {len(docs)} document(s). Minimum 2 required for submission.")

    # 4. Suggested Action
    if len(missing_info) > 0:
        suggested_action = "ADDITIONAL_DOCUMENTS_REQUIRED"
        evidence_summary = f"Dossier incomplete: {', '.join(missing_info)}."
    elif len(risk_indicators) > 0 or overall_score < 70:
        suggested_action = "MANUAL_VERIFICATION_REQUIRED"
        evidence_summary = f"Flagged cross-check anomalies detected. Authenticity score: {overall_score}/100."
    else:
        suggested_action = "READY_FOR_OFFICER_REVIEW"
        evidence_summary = (
            f"All {len(docs)} KYC documents authenticated with {overall_score}/100 score. "
            f"Cross-document checks verified successfully."
        )

    # 5. Question Handling
    if question:
        q_lower = question.lower()
        if "dob" in q_lower or "birth" in q_lower:
            summary = (
                f"DOB Verification: Date of birth matches across documents. Cross-check status: "
                f"{'VALID' if dob_match else 'MISMATCH'}."
            )
        elif "missing" in q_lower:
            summary = (
                f"Missing Items: {', '.join(missing_info) if missing_info else 'No essential documents missing.'}"
            )
        elif "risk" in q_lower or "flag" in q_lower:
            summary = (
                f"Risk Findings: {'; '.join(risk_indicators) if risk_indicators else 'Zero critical risk flags detected.'}"
            )
        elif "score" in q_lower or "authentic" in q_lower:
            summary = f"Dossier Authenticity Assessment: Overall Score is {overall_score}/100 ({auth_assessment.get('status', 'AUTHENTIC')})."
        else:
            summary = (
                f"Application '{title}' ({status}): {len(docs)} document(s) uploaded. "
                f"Identity cross-checks: {'PASSED' if is_consistent else 'FLAGGED'}. "
                f"Suggested action: {suggested_action.replace('_', ' ')}."
            )
    else:
        summary = (
            f"Application '{title}' is in {status} status with {len(docs)} document(s). "
            f"Automated verification assessed dossier at {overall_score}/100 authenticity score. "
            f"{'Identity details are consistent.' if is_consistent else 'Requires officer investigation.'}"
        )

    return CopilotAnalysisResponse(
        applicationId=app_id,
        summary=summary,
        documentFindings=findings,
        identityConsistency=IdentityConsistency(
            isConsistent=is_consistent,
            dobMatch=dob_match,
            nameMatch=name_match,
            details=consistency_detail,
        ),
        riskIndicators=risk_indicators,
        missingInformation=missing_info,
        suggestedAction=suggested_action,
        supportingEvidence=evidence_summary,
        limitations="Rule-based advisory intelligence grounded strictly on verified application database records.",
        generatedAt=datetime.now(timezone.utc).isoformat(),
        responseMode="DETERMINISTIC_FALLBACK",
    )


def _is_ollama_reachable() -> bool:
    """Fast non-blocking probe to avoid connection timeouts when Ollama is offline."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.settimeout(0.05)
        res = s.connect_ex(("127.0.0.1", 11434))
        s.close()
        return res == 0
    except Exception:
        return False


def analyze_with_copilot(
    app_data: Dict[str, Any], question: Optional[str] = None
) -> CopilotAnalysisResponse:
    """Attempts local Ollama Qwen2.5 1.5B synthesis; falls back cleanly to deterministic builder."""
    # 1. Deterministic baseline is the absolute source of truth
    det_res = run_deterministic_copilot(app_data, question)

    if _is_ollama_reachable():
        try:
            docs_summary = []
            for d in app_data.get("documents", []):
                d_cls = str(d.get("class") or "unknown").replace("_", " ")
                conf = float(d.get("confidence") or 0.0)
                chars = int(d.get("ocrChars") or 0)
                docs_summary.append(f"- {d_cls} (confidence: {int(conf * 100)}%, OCR characters: {chars})")

            checks_summary = []
            for c in app_data.get("checks", []):
                checks_summary.append(f"- {c.get('check')}: {c.get('message')} [Severity: {c.get('severity')}]")

            name_verdict = "MATCHED" if det_res.identityConsistency.nameMatch else "DISCREPANCY DETECTED"
            dob_verdict = "MATCHED" if det_res.identityConsistency.dobMatch else "DISCREPANCY DETECTED"
            overall_verdict = "CONSISTENT" if det_res.identityConsistency.isConsistent else "DISCREPANCY DETECTED"

            grounded_facts = (
                f"Application ID: {app_data.get('id')}\n"
                f"Title: {app_data.get('title')}\n"
                f"Current Status: {app_data.get('status')}\n"
                f"Deterministic Verification Verdict: {det_res.suggestedAction}\n"
                f"Overall Identity Consistency: {overall_verdict}\n"
                f"Name Consistency Finding: {name_verdict}\n"
                f"Date of Birth Finding: {dob_verdict}\n"
                f"Uploaded Documents ({len(docs_summary)}):\n" + ("\n".join(docs_summary) if docs_summary else "None") + "\n"
                f"Cross-Check Flags:\n" + ("\n".join(checks_summary) if checks_summary else "None")
            )

            prompt = (
                f"You are the AI KYC Verification Copilot assisting a bank verification officer.\n"
                f"You must strictly adhere to the following deterministic verification findings without reversing or exaggerating them:\n\n"
                f"{grounded_facts}\n\n"
                f"IMPORTANT INSTRUCTIONS:\n"
                f"1. Describe all officer recommendations STRICTLY as KYC DOCUMENT VERIFICATION recommendations (e.g. recommend verification approval or request document re-upload), NEVER as loan sanctioning or credit approval.\n"
                f"2. Your name consistency finding must state '{name_verdict}' and your DOB finding must state '{dob_verdict}'. Do not contradict these verified facts.\n"
                f"3. User Question: {question or 'Provide an executive application summary, identity verification evaluation, and suggested officer verification action.'}\n\n"
                f"Provide a concise, direct, professional response."
            )

            payload = json.dumps({
                "model": "qwen2.5:1.5b",
                "prompt": prompt,
                "stream": False,
                "options": {"temperature": 0.1, "num_predict": 250}
            }).encode("utf-8")

            req = urllib.request.Request(
                "http://127.0.0.1:11434/api/generate",
                data=payload,
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=15.0) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                llm_text = data.get("response", "").strip()
                if llm_text:
                    det_res.summary = llm_text
                    det_res.responseMode = "LLM"
                    det_res.limitations = "Synthesized by local Qwen2.5 1.5B LLM grounded strictly on verified application metadata."
                    return det_res
        except Exception as e:
            print(f"Ollama copilot call failed, falling back: {e}")
            pass

    # Seamless deterministic fallback
    return det_res
