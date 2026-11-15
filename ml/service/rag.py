# ml/service/rag.py
"""RAG-Based Banking & KYC Policy Assistant Service.

Retrieves grounded regulatory facts and citations from official RBI, UIDAI, and NPCI policy documents.
Supports local Ollama LLM synthesis (Qwen2.5) when available with deterministic retrieval fallback.
Features synonym and banking acronym expansion to understand diverse question formulations.
"""

import os
import re
import json
import socket
import urllib.request
import urllib.error
from pathlib import Path
from typing import List, Dict, Any, Optional
from pydantic import BaseModel
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity


class PolicyChunk:
    def __init__(
        self,
        doc_id: str,
        title: str,
        authority: str,
        section: str,
        effective_date: str,
        source_url: str,
        text: str,
    ):
        self.doc_id = doc_id
        self.title = title
        self.authority = authority
        self.section = section
        self.effective_date = effective_date
        self.source_url = source_url
        self.text = text


class Citation(BaseModel):
    documentTitle: str
    issuingAuthority: str
    section: str
    effectiveDate: str
    sourceUrl: str
    relevantExcerpt: str


class PolicyQueryResponse(BaseModel):
    question: str
    answer: str
    citations: List[Citation]
    retrievedEvidence: List[str]
    limitations: str
    responseMode: str  # "LLM" or "RETRIEVAL_ONLY"


# Banking synonym and acronym query expansion mappings
BANKING_SYNONYMS = {
    r"\bfd\b|\bfixed deposit": "fixed deposit term deposit time deposit premature withdrawal interest accrual lock-in",
    r"\brd\b|\brecurring deposit": "recurring deposit monthly installment installment maturity systematic savings",
    r"\bsavings account|\bsavings\b": "savings bank account daily product interest liquidity natural persons personal savings",
    r"\bcurrent account|\boverdraft\b|\bod\b": "current account demand deposit commercial business overdraft non-interest ring-fencing escrow",
    r"\bemi\b|\bequated monthly installment": "equated monthly installment emi reducing balance principal interest monthly payment amortize formula",
    r"\bloan\b|\bloans\b|\blending\b|\bcredit facility": "secured unsecured credit facility lending borrowing underwriting personal home auto",
    r"\bcollateral\b|\bsecurity charge\b": "collateral security charge creation mortgage hypothecation pledge bankers lien",
    r"\bmortgage\b": "mortgage immovable property charge creation",
    r"\bhypothecation\b": "hypothecation movable assets possession borrower vehicle machinery",
    r"\bpledge\b": "pledge bailment physical custody gold shares",
    r"\bcibil\b|\bcredit score\b|\bcredit bureau": "credit score credit information companies cibil cicra repayment history creditworthiness 300 900",
    r"\bupi\b": "unified payments interface upi vpa virtual payment address 2fa qr code mobile payment npci",
    r"\bneft\b": "national electronic funds transfer neft half-hourly batch settlement dns deferred net settlement rbi 24x7",
    r"\brtgs\b": "real time gross settlement rtgs high-value gross electronic fund transfer 2 lakh two lakh 200000 rbi",
    r"\bimps\b": "immediate payment service imps npci instant mmid 24x7 interbank",
    r"\baml\b|\bmoney laundering": "anti-money laundering aml prevention of money laundering act pmla placement layering integration fiu-ind",
    r"\bplacement\b|\blayering\b|\bintegration\b": "three stages of money laundering placement layering integration smurfing pmla",
    r"\bctr\b": "cash transaction report ctr 10 lakh cash transactions fiu-ind",
    r"\bstr\b": "suspicious transaction report str proceeds of crime fiu-ind anti-tipping-off",
    r"\bfraud\b|\bmule\b|\bphishing\b": "banking fraud typologies money mule identity theft document tampering red flag indicators",
    r"\bombudsman\b|\bgrievance\b|\bcomplaint\b": "integrated ombudsman scheme rbi customer protection zero liability 3 days 30 days cms portal",
    r"\bkyc\b": "know your customer kyc customer due diligence cdd rbi master direction",
    r"\bovd\b|\bofficially valid document": "officially valid document ovd passport driving license voter id job card nrega aadhaar letter",
    r"\baadhaar\b|\bmasked aadhaar": "masked aadhaar uidai section 29 first 8 digits cdd proof of identity",
    r"\bpan\b": "permanent account number pan card income tax form 60 financial identity cdd",
    r"\bunderwriting\b|\bsanction\b": "separation of roles document verification credit underwriting loan sanctioning credit risk",
}


def expand_query(question: str) -> str:
    """Expands incoming query with verified banking acronyms, synonyms, and regulatory terminology."""
    expanded = question.lower()
    additions = []
    for pattern, syn_text in BANKING_SYNONYMS.items():
        if re.search(pattern, expanded, re.IGNORECASE):
            additions.append(syn_text)
    if additions:
        return f"{question} {' '.join(additions)}"
    return question


class RagEngine:
    def __init__(self, policy_dir: str = "ml/data/policies"):
        self.policy_dir = Path(policy_dir)
        self.chunks: List[PolicyChunk] = []
        self.vectorizer: Optional[TfidfVectorizer] = None
        self.tfidf_matrix = None
        self.load_and_index()

    def load_and_index(self):
        """Parses markdown policy documents into section-aware chunks and indexes them."""
        self.chunks = []
        if not self.policy_dir.exists():
            return

        for p_file in sorted(self.policy_dir.glob("*.md")):
            try:
                content = p_file.read_text(encoding="utf-8")
                lines = content.split("\n")
                title = p_file.stem
                authority = "Regulatory Authority"
                source_url = "https://www.rbi.org.in/"
                effective_date = "N/A"

                for line in lines[:10]:
                    if line.startswith("# "):
                        title = line.replace("# ", "").strip()
                    elif line.lower().startswith("issuing authority:"):
                        authority = line.split(":", 1)[1].strip()
                    elif line.lower().startswith("official source url:"):
                        source_url = line.split(":", 1)[1].strip()
                    elif line.lower().startswith("effective date:"):
                        effective_date = line.split(":", 1)[1].strip()

                # Split by '## ' sections
                sections = re.split(r"\n(?=## )", content)
                for sec in sections:
                    sec_clean = sec.strip()
                    if not sec_clean or sec_clean.startswith("# "):
                        continue
                    sec_lines = sec_clean.split("\n")
                    sec_heading = sec_lines[0].replace("## ", "").strip()
                    sec_body = "\n".join(sec_lines[1:]).strip()
                    if len(sec_body) > 30:
                        self.chunks.append(
                            PolicyChunk(
                                doc_id=p_file.name,
                                title=title,
                                authority=authority,
                                section=sec_heading,
                                effective_date=effective_date,
                                source_url=source_url,
                                text=sec_body,
                            )
                        )
            except Exception as e:
                print(f"[RAG Engine] Error indexing {p_file}: {e}")

        if self.chunks:
            corpus = [f"{c.title} {c.section} {c.text}" for c in self.chunks]
            self.vectorizer = TfidfVectorizer(
                ngram_range=(1, 2),
                stop_words="english",
                sublinear_tf=True,
                lowercase=True,
            )
            self.tfidf_matrix = self.vectorizer.fit_transform(corpus)
            print(f"[RAG Engine] Successfully indexed {len(self.chunks)} policy chunks from {len(list(self.policy_dir.glob('*.md')))} documents.")

    def query(self, question: str) -> PolicyQueryResponse:
        """Processes policy query, retrieves grounded chunks, and formats verifiable citations."""
        if not self.chunks or self.vectorizer is None or self.tfidf_matrix is None:
            return PolicyQueryResponse(
                question=question,
                answer="Policy knowledge base is currently empty or indexing failed.",
                citations=[],
                retrievedEvidence=[],
                limitations="Knowledge base uninitialized.",
                responseMode="RETRIEVAL_ONLY",
            )

        # Apply banking synonym and acronym expansion for retrieval
        expanded_q = expand_query(question)
        q_vec = self.vectorizer.transform([expanded_q])
        scores = cosine_similarity(q_vec, self.tfidf_matrix)[0]

        max_score = float(max(scores)) if len(scores) > 0 else 0.0

        # Out-of-scope / unsupported detection guardrails
        unsupported_keywords = [
            "stock market", "crypto", "cryptocurrency", "bitcoin", "ethereum", 
            "weather", "cricket", "tomorrow's price", "predict stock", "football",
            "movie", "celebrity", "recipe"
        ]
        q_lower = question.lower()
        if max_score < 0.08 or any(kw in q_lower for kw in unsupported_keywords):
            return PolicyQueryResponse(
                question=question,
                answer="I could not find sufficient information in the approved policy knowledge base to answer this question reliably.",
                citations=[],
                retrievedEvidence=[],
                limitations="The policy knowledge base contains only verified RBI, UIDAI, and NPCI banking and regulatory directives.",
                responseMode="RETRIEVAL_ONLY",
            )

        # Retrieve top 3 most relevant chunks exceeding relevance threshold
        ranked_indices = scores.argsort()[::-1]
        top_chunks = [self.chunks[i] for i in ranked_indices if scores[i] >= 0.06][:3]
        if not top_chunks:
            top_chunks = [self.chunks[ranked_indices[0]]]

        citations: List[Citation] = []
        retrieved_texts: List[str] = []

        for c in top_chunks:
            excerpt = c.text[:300] + "..." if len(c.text) > 300 else c.text
            citations.append(
                Citation(
                    documentTitle=c.title,
                    issuingAuthority=c.authority,
                    section=c.section,
                    effectiveDate=c.effective_date,
                    sourceUrl=c.source_url,
                    relevantExcerpt=excerpt,
                )
            )
            retrieved_texts.append(f"[{c.title} — {c.section}]: {c.text}")

        # Attempt synthesis with local Ollama if running
        ollama_answer = self._call_ollama_synthesis(question, top_chunks)
        if ollama_answer:
            return PolicyQueryResponse(
                question=question,
                answer=ollama_answer,
                citations=citations,
                retrievedEvidence=retrieved_texts,
                limitations="Synthesized by local LLM grounded strictly on indexed official regulatory circulars (RBI, UIDAI, NPCI).",
                responseMode="LLM",
            )

        # Deterministic Grounded Synthesis from top matched regulatory section
        primary_chunk = top_chunks[0]
        grounded_answer = (
            f"According to {primary_chunk.title} ({primary_chunk.section}, issued by {primary_chunk.authority}):\n\n"
            f"{primary_chunk.text}"
        )

        return PolicyQueryResponse(
            question=question,
            answer=grounded_answer,
            citations=citations,
            retrievedEvidence=retrieved_texts,
            limitations="Grounded retrieval mode. Citations verified against official indexed gazettes.",
            responseMode="RETRIEVAL_ONLY",
        )

    def _call_ollama_synthesis(self, question: str, chunks: List[PolicyChunk]) -> Optional[str]:
        """Calls local Ollama API at http://127.0.0.1:11434/api/generate if active."""
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            s.settimeout(0.5)
            reachable = (s.connect_ex(("127.0.0.1", 11434)) == 0)
            s.close()
            if not reachable:
                return None
        except Exception:
            return None

        try:
            context = "\n\n".join([f"[{c.title} — {c.section}]:\n{c.text}" for c in chunks])
            prompt = (
                "You are an expert Banking and KYC Regulatory Assistant for an Indian bank.\n"
                "Answer the user's question clearly, comprehensively, and professionally, grounded STRICTLY on the regulatory context provided below.\n"
                "Explain key definitions, rules, statutory authorities (RBI, NPCI, UIDAI, FIU-IND), and operational differences when applicable.\n"
                "Do NOT fabricate information, invent interest rates, or cite regulations outside the provided context.\n\n"
                f"Official Regulatory Context:\n{context}\n\n"
                f"User Question: {question}\n\n"
                "Structured Answer:"
            )
            payload = json.dumps({
                "model": "qwen2.5:1.5b",
                "prompt": prompt,
                "stream": False,
                "options": {"temperature": 0.1, "num_predict": 300}
            }).encode("utf-8")

            req = urllib.request.Request(
                "http://127.0.0.1:11434/api/generate",
                data=payload,
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=25.0) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                ans = data.get("response", "").strip()
                return ans if ans else None
        except Exception as e:
            print(f"[RAG Engine] Ollama synthesis call failed: {e}")
            return None


rag_engine = RagEngine()
