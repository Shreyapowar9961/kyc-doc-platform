"""
generate_final_pdf.py
Full Publication-Quality PDF Generator for the Mega Project Presentation Guide.
"""

import os
import sys
import re
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import inch, cm, mm
from reportlab.lib.colors import HexColor, white, black
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, KeepTogether, HRFlowable
)
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT, TA_JUSTIFY
from reportlab.pdfgen import canvas

# ----------------------------------------------------------------------
# Color Palette
# ----------------------------------------------------------------------
PRIMARY = HexColor("#0F172A")    # Deep Navy / Slate 900
SECONDARY = HexColor("#1E40AF")  # Royal Blue / Blue 800
ACCENT_TEAL = HexColor("#0D9488")# Teal 600
TEXT_DARK = HexColor("#1E293B")  # Slate 800
TEXT_MUTED = HexColor("#64748B") # Slate 500
BG_LIGHT = HexColor("#F8FAFC")   # Slate 50
BG_CALLOUT = HexColor("#EFF6FF") # Light Blue Tint
BORDER_GRAY = HexColor("#CBD5E1")# Slate 300
BORDER_LINE = HexColor("#E2E8F0")# Light Border

MEMBER1_COLOR = HexColor("#059669") # Emerald
MEMBER2_COLOR = HexColor("#2563EB") # Royal Blue
MEMBER3_COLOR = HexColor("#7C3AED") # Purple
MEMBER4_COLOR = HexColor("#D97706") # Amber / Dark Orange

# ----------------------------------------------------------------------
# Numbered Canvas for Running Headers and Footers
# ----------------------------------------------------------------------
class NumberedCanvas(canvas.Canvas):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._saved_page_states = []

    def showPage(self):
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        num_pages = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self.draw_decorations(num_pages)
            super().showPage()
        super().save()

    def draw_decorations(self, count):
        if self._pageNumber == 1:
            return # Suppress on Cover Page

        self.saveState()
        self.setFont("Helvetica-Bold", 7.5)
        self.setFillColor(HexColor("#1E3A8A"))

        # Running Header
        self.drawString(45, 804, "AI-POWERED KYC & AUTOMATED LOAN DOCUMENT VERIFICATION PLATFORM")
        self.setFont("Helvetica", 7.5)
        self.setFillColor(TEXT_MUTED)
        self.drawRightString(550, 804, "FINAL-YEAR MEGA PROJECT PRESENTATION & VIVA GUIDE")

        # Header rule
        self.setStrokeColor(BORDER_GRAY)
        self.setLineWidth(0.6)
        self.line(45, 798, 550, 798)

        # Footer rule
        self.line(45, 40, 550, 40)

        # Running Footer
        self.setFont("Helvetica-Bold", 7)
        self.setFillColor(ACCENT_TEAL)
        self.drawString(45, 30, "ENTERPRISE ON-PREMISE AI ARCHITECTURE")
        self.setFont("Helvetica", 7)
        self.setFillColor(TEXT_MUTED)
        self.drawString(230, 30, "ACADEMIC YEAR 2026-2027 • FINAL MEGA PROJECT EVALUATION")

        page_str = f"Page {self._pageNumber} of {count}"
        self.setFont("Helvetica-Bold", 7.5)
        self.setFillColor(TEXT_DARK)
        self.drawRightString(550, 30, page_str)

        self.restoreState()

# ----------------------------------------------------------------------
# Text Formatting Helpers
# ----------------------------------------------------------------------
def format_inline(text):
    if not text:
        return ""
    # Clean any accidental double entities first
    text = text.replace('&amp;', '&').replace('&lt;', '<').replace('&gt;', '>')
    # Math symbols
    text = text.replace(r'\$', '$').replace('$>95\\%$', '> 95%')
    
    # Tokenize bold, italic, code
    text = re.sub(r'\*\*(.*?)\*\*', r'@@B_START@@\1@@B_END@@', text)
    text = re.sub(r'(?<!\*)\*([^*]+?)\*(?!\*)', r'@@I_START@@\1@@I_END@@', text)
    text = re.sub(r'`([^`]+?)`', r'@@C_START@@\1@@C_END@@', text)
    
    # Escape standalone ampersands
    text = text.replace('&', '&amp;')
    
    # Escape raw < and >
    text = text.replace('<', '&lt;').replace('>', '&gt;')
    
    # Restore tags
    text = text.replace('@@B_START@@', '<b>').replace('@@B_END@@', '</b>')
    text = text.replace('@@I_START@@', '<i>').replace('@@I_END@@', '</i>')
    text = text.replace('@@C_START@@', '<font name="Courier" color="#1E40AF"><b>').replace('@@C_END@@', '</b></font>')
    return text

def parse_ascii_table(chunk):
    lines = [l.strip() for l in chunk.strip().splitlines()]
    rows = []
    cur_row = None
    for l in lines:
        if l.startswith('+'):
            continue
        raw_parts = l.split('|')
        if len(raw_parts) < 3:
            continue
        parts = [p.strip() for p in raw_parts[1:-1]]
        if len(parts) == 1:
            continue # title banner
        if parts[0] != '':
            if cur_row:
                rows.append(cur_row)
            cur_row = parts
        else:
            if cur_row:
                for i in range(min(len(parts), len(cur_row))):
                    if parts[i]:
                        cur_row[i] += ' ' + parts[i]
    if cur_row:
        rows.append(cur_row)
    return rows

# ----------------------------------------------------------------------
# Flowable Builders
# ----------------------------------------------------------------------
def make_callout(text, title=None, border_color=SECONDARY, bg_color=BG_CALLOUT, width=505, styles=None, is_html=False):
    story = []
    if title:
        title_p = Paragraph(f"<font color='{border_color.hexval()}'><b>{title}</b></font>", styles['CalloutTitle'])
        story.append(title_p)
        story.append(Spacer(1, 4))
    content = text if is_html else format_inline(text)
    body_p = Paragraph(content, styles['SpeechText'] if 'SpeechText' in styles else styles['Body'])
    story.append(body_p)
    
    t = Table([[story]], colWidths=[width])
    t.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,-1), bg_color),
        ('LEFTPADDING', (0,0), (-1,-1), 12),
        ('RIGHTPADDING', (0,0), (-1,-1), 10),
        ('TOPPADDING', (0,0), (-1,-1), 8),
        ('BOTTOMPADDING', (0,0), (-1,-1), 8),
        ('LINEBEFORE', (0,0), (0,-1), 3.5, border_color),
        ('BOX', (0,0), (-1,-1), 0.5, HexColor("#CBD5E1")),
    ]))
    return t

def make_table(headers, data_rows, col_widths=None, styles=None):
    table_data = []
    header_row = [Paragraph(f"<b>{h}</b>", styles['TableHeader']) for h in headers]
    table_data.append(header_row)

    for row_idx, row in enumerate(data_rows):
        formatted_row = []
        for c in row:
            formatted_row.append(Paragraph(format_inline(c), styles['TableCell']))
        table_data.append(formatted_row)

    if not col_widths:
        w = 505 / len(headers)
        col_widths = [w] * len(headers)

    t = Table(table_data, colWidths=col_widths, repeatRows=1)
    ts = [
        ('BACKGROUND', (0,0), (-1,0), PRIMARY),
        ('ALIGN', (0,0), (-1,-1), 'LEFT'),
        ('VALIGN', (0,0), (-1,-1), 'TOP'),
        ('TOPPADDING', (0,0), (-1,-1), 5),
        ('BOTTOMPADDING', (0,0), (-1,-1), 5),
        ('LEFTPADDING', (0,0), (-1,-1), 6),
        ('RIGHTPADDING', (0,0), (-1,-1), 6),
        ('GRID', (0,0), (-1,-1), 0.5, BORDER_GRAY),
    ]
    # Alternating row colors
    for r in range(1, len(table_data)):
        if r % 2 == 0:
            ts.append(('BACKGROUND', (0, r), (-1, r), BG_LIGHT))
        else:
            ts.append(('BACKGROUND', (0, r), (-1, r), white))
    t.setStyle(TableStyle(ts))
    return t

def build_pdf(source_md_path, output_pdf_path):
    print("Reading presentation_text.md...")
    with open(source_md_path, 'r', encoding='utf-8') as f:
        full_text = f.read()

    doc = SimpleDocTemplate(
        output_pdf_path,
        pagesize=A4,
        leftMargin=45,
        rightMargin=45,
        topMargin=48,
        bottomMargin=46
    )

    styles = getSampleStyleSheet()

    # Custom Paragraph Styles
    styles.add(ParagraphStyle(
        'CoverBadge',
        fontName='Helvetica-Bold',
        fontSize=8.5,
        leading=11,
        textColor=HexColor("#1E3A8A"),
        alignment=TA_CENTER
    ))
    styles.add(ParagraphStyle(
        'CoverTitle',
        fontName='Helvetica-Bold',
        fontSize=20,
        leading=24,
        textColor=PRIMARY,
        alignment=TA_CENTER
    ))
    styles.add(ParagraphStyle(
        'CoverSubtitle',
        fontName='Helvetica',
        fontSize=10,
        leading=14,
        textColor=SECONDARY,
        alignment=TA_CENTER
    ))
    styles.add(ParagraphStyle(
        'SectionH1',
        fontName='Helvetica-Bold',
        fontSize=13,
        leading=16,
        textColor=PRIMARY,
        spaceBefore=14,
        spaceAfter=6,
        keepWithNext=True
    ))
    styles.add(ParagraphStyle(
        'SectionH2',
        fontName='Helvetica-Bold',
        fontSize=11,
        leading=14,
        textColor=SECONDARY,
        spaceBefore=10,
        spaceAfter=4,
        keepWithNext=True
    ))
    styles.add(ParagraphStyle(
        'SectionH3',
        fontName='Helvetica-Bold',
        fontSize=9.5,
        leading=13,
        textColor=ACCENT_TEAL,
        spaceBefore=8,
        spaceAfter=3,
        keepWithNext=True
    ))
    styles.add(ParagraphStyle(
        'SectionH4',
        fontName='Helvetica-Bold',
        fontSize=9,
        leading=12,
        textColor=TEXT_DARK,
        spaceBefore=6,
        spaceAfter=2,
        keepWithNext=True
    ))
    styles.add(ParagraphStyle(
        'Body',
        fontName='Helvetica',
        fontSize=8,
        leading=11.5,
        textColor=TEXT_DARK,
        spaceAfter=4
    ))
    styles.add(ParagraphStyle(
        'SpeechText',
        fontName='Helvetica-Oblique',
        fontSize=8,
        leading=12,
        textColor=TEXT_DARK
    ))
    styles.add(ParagraphStyle(
        'CalloutTitle',
        fontName='Helvetica-Bold',
        fontSize=8.5,
        leading=11,
        textColor=SECONDARY
    ))
    styles.add(ParagraphStyle(
        'TableHeader',
        fontName='Helvetica-Bold',
        fontSize=7.5,
        leading=9.5,
        textColor=white
    ))
    styles.add(ParagraphStyle(
        'TableCell',
        fontName='Helvetica',
        fontSize=7,
        leading=9.5,
        textColor=TEXT_DARK
    ))
    styles.add(ParagraphStyle(
        'DocBullet',
        fontName='Helvetica',
        fontSize=8,
        leading=11.5,
        textColor=TEXT_DARK,
        leftIndent=12,
        spaceAfter=2
    ))
    styles.add(ParagraphStyle(
        'VivaQTitle',
        fontName='Helvetica-Bold',
        fontSize=8.5,
        leading=11,
        textColor=white
    ))
    styles.add(ParagraphStyle(
        'VivaABody',
        fontName='Helvetica',
        fontSize=8,
        leading=11.5,
        textColor=TEXT_DARK,
        spaceAfter=4
    ))

    story = []

    # ==================================================================
    # COVER PAGE
    # ==================================================================
    story.append(Spacer(1, 15))
    
    badge_table = Table([[
        Paragraph("FINAL-YEAR ENGINEERING MEGA PROJECT • OFFICIAL PRESENTATION &amp; VIVA COMPENDIUM", styles['CoverBadge'])
    ]], colWidths=[505])
    badge_table.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,-1), HexColor("#DBEAFE")),
        ('ALIGN', (0,0), (-1,-1), 'CENTER'),
        ('TOPPADDING', (0,0), (-1,-1), 6),
        ('BOTTOMPADDING', (0,0), (-1,-1), 6),
        ('BOX', (0,0), (-1,-1), 1, HexColor("#93C5FD")),
    ]))
    story.append(badge_table)
    story.append(Spacer(1, 15))

    story.append(Paragraph("AI-POWERED KYC &amp; AUTOMATED LOAN DOCUMENT VERIFICATION PLATFORM", styles['CoverTitle']))
    story.append(Spacer(1, 6))
    story.append(Paragraph("A Bank-Grade Sovereign Architecture for Automated Document Classification, OCR Ingestion, Multi-Document Consistency Verification, and Grounded Compliance Advisory", styles['CoverSubtitle']))
    story.append(Spacer(1, 12))

    # Metadata Grid
    meta_data = [
        [
            Paragraph("<b>ACADEMIC PROGRAM</b>", styles['TableCell']),
            Paragraph("Bachelor of Technology (B.Tech) — Final Year Mega Project", styles['TableCell']),
            Paragraph("<b>EVALUATION DATE</b>", styles['TableCell']),
            Paragraph("November 2026 (Academic Year 2026-27)", styles['TableCell'])
        ],
        [
            Paragraph("<b>TEAM SIZE</b>", styles['TableCell']),
            Paragraph("4 Engineering Team Members", styles['TableCell']),
            Paragraph("<b>EVALUATION PANEL</b>", styles['TableCell']),
            Paragraph("External Examiner, Internal Guide, Faculty Committee", styles['TableCell'])
        ],
        [
            Paragraph("<b>CORE ARCHITECTURE</b>", styles['TableCell']),
            Paragraph("Next.js 16 (App Router) • Node.js / Express • PostgreSQL / Prisma • Python FastAPI • Ollama Qwen2.5 1.5B", styles['TableCell']),
            Paragraph("<b>GOVERNANCE ROLES</b>", styles['TableCell']),
            Paragraph("4 Roles: APPLICANT, OFFICER, AUDITOR, ADMIN", styles['TableCell'])
        ],
    ]
    meta_table = Table(meta_data, colWidths=[90, 162, 90, 163])
    meta_table.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,-1), BG_LIGHT),
        ('GRID', (0,0), (-1,-1), 0.5, BORDER_GRAY),
        ('TOPPADDING', (0,0), (-1,-1), 4),
        ('BOTTOMPADDING', (0,0), (-1,-1), 4),
        ('LEFTPADDING', (0,0), (-1,-1), 6),
        ('RIGHTPADDING', (0,0), (-1,-1), 6),
        ('VALIGN', (0,0), (-1,-1), 'MIDDLE'),
    ]))
    story.append(meta_table)
    story.append(Spacer(1, 14))

    # Executive Highlights Card
    highlights_html = """
    <b>EXECUTIVE SYSTEM HIGHLIGHTS:</b><br/>
    • <b>Sovereign On-Premise AI:</b> Complete local execution on private infrastructure using Ollama with Qwen2.5 1.5B (986 MB). Zero cloud API dependencies, zero external data leakage, and full UIDAI Section 29 compliance with automatic first-8-digit Aadhaar masking.<br/>
    • <b>9-Class Intelligent Document Classifier:</b> Machine learning pipeline using TF-IDF feature extraction with Calibrated Logistic Regression achieving &gt;95% confidence on standard Officially Valid Documents (OVDs).<br/>
    • <b>Deterministic Verification Parity:</b> AI Officer Copilot is strictly grounded on deterministic CheckResult database records, guaranteeing that generative AI never hallucinates, reverses, or invents identity verification findings.<br/>
    • <b>Grounded Regulatory Assistant:</b> RAG architecture indexing 6 official government gazettes (30 statutory sections) with domain synonym expansion, strict cosine similarity thresholds, and instantaneous 0.02s refusal guardrails for out-of-scope queries.
    """
    story.append(make_callout(highlights_html, title="EXECUTIVE ARCHITECTURE OVERVIEW", border_color=SECONDARY, bg_color=BG_CALLOUT, width=505, styles=styles, is_html=True))
    story.append(Spacer(1, 12))

    # Table of Contents Summary Box
    toc_data = [
        [Paragraph("<b>SECTION</b>", styles['TableHeader']), Paragraph("<b>TITLE / CONTENT OVERVIEW</b>", styles['TableHeader']), Paragraph("<b>OWNER</b>", styles['TableHeader'])],
        [Paragraph("Section 1", styles['TableCell']), Paragraph("Project Overview &amp; 5-Tier Core System Architecture", styles['TableCell']), Paragraph("All Members", styles['TableCell'])],
        [Paragraph("Section 2", styles['TableCell']), Paragraph("Four-Member Workload &amp; Speaking Distribution Matrix", styles['TableCell']), Paragraph("All Members", styles['TableCell'])],
        [Paragraph("Section 3", styles['TableCell']), Paragraph("Member 1: Problem Statement, Frontend UX &amp; Applicant Lifecycle", styles['TableCell']), Paragraph("Member 1", styles['TableCell'])],
        [Paragraph("Section 4", styles['TableCell']), Paragraph("Member 2: Machine Learning Pipeline, OCR &amp; Document Intelligence", styles['TableCell']), Paragraph("Member 2", styles['TableCell'])],
        [Paragraph("Section 5", styles['TableCell']), Paragraph("Member 3: Backend Architecture, Security &amp; AI Officer Copilot", styles['TableCell']), Paragraph("Member 3", styles['TableCell'])],
        [Paragraph("Section 6", styles['TableCell']), Paragraph("Member 4: RAG Policy Assistant, Governance &amp; Platform Administration", styles['TableCell']), Paragraph("Member 4", styles['TableCell'])],
        [Paragraph("Section 7", styles['TableCell']), Paragraph("Individual Contribution Statements (Viva-Ready First Person)", styles['TableCell']), Paragraph("Members 1-4", styles['TableCell'])],
        [Paragraph("Section 8", styles['TableCell']), Paragraph("Project Uniqueness &amp; Enterprise Architectural Differentiators", styles['TableCell']), Paragraph("All Members", styles['TableCell'])],
        [Paragraph("Section 9", styles['TableCell']), Paragraph("32 Member-Wise Technical Viva Questions &amp; In-Depth Answers", styles['TableCell']), Paragraph("Members 1-4", styles['TableCell'])],
        [Paragraph("Section 10", styles['TableCell']), Paragraph("30-Minute Pre-Presentation Rehearsal Plan &amp; Contingency Protocols", styles['TableCell']), Paragraph("All Members", styles['TableCell'])],
        [Paragraph("Section 11", styles['TableCell']), Paragraph("Master Connected Live Demonstration Sequence (Step-by-Step)", styles['TableCell']), Paragraph("All Members", styles['TableCell'])],
    ]
    toc_table = Table(toc_data, colWidths=[65, 360, 80])
    toc_table.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,0), PRIMARY),
        ('GRID', (0,0), (-1,-1), 0.5, BORDER_GRAY),
        ('TOPPADDING', (0,0), (-1,-1), 3),
        ('BOTTOMPADDING', (0,0), (-1,-1), 3),
        ('LEFTPADDING', (0,0), (-1,-1), 5),
        ('RIGHTPADDING', (0,0), (-1,-1), 5),
    ]))
    for r in range(1, len(toc_data)):
        if r % 2 == 0:
            toc_table.setStyle(TableStyle([('BACKGROUND', (0, r), (-1, r), BG_LIGHT)]))
    story.append(toc_table)

    story.append(PageBreak())

    # ==================================================================
    # PARSING AND RENDERING SECTIONS
    # ==================================================================
    sections = re.split(r'\n# (\d+\..*?)\n', full_text)
    section_dict = {}
    for i in range(1, len(sections), 2):
        sec_title = sections[i]
        sec_body = sections[i+1]
        section_dict[sec_title] = sec_body

    # ------------------------------------------------------------------
    # SECTION 1: Project Overview
    # ------------------------------------------------------------------
    sec1_text = section_dict.get('1. Project Overview', '')
    story.append(Paragraph("1. Project Overview &amp; System Architecture", styles['SectionH1']))
    story.append(HRFlowable(width="100%", thickness=1.5, color=PRIMARY, spaceAfter=8))

    story.append(Paragraph(
        "In modern retail banking, manual document verification for loans (home loans, personal loans, education loans) "
        "is plagued by severe operational friction: high turnaround time (4-10 days), human vulnerability to subtle fraud "
        "(such as mismatched birth years or slightly altered surnames), and acute regulatory compliance risks under UIDAI "
        "Section 29 and RBI KYC directives regarding raw Aadhaar exposure. Our platform introduces a fully sovereign, "
        "on-premise end-to-end architecture that automates ingestion, classification, OCR extraction, demographic cross-checks, "
        "and compliance auditing across four consolidated roles.",
        styles['Body']
    ))
    story.append(Spacer(1, 6))

    # 5-Tier Architecture Table
    arch_data = [
        [Paragraph("<b>ARCHITECTURAL TIER</b>", styles['TableHeader']), Paragraph("<b>TECHNOLOGY STACK</b>", styles['TableHeader']), Paragraph("<b>CORE RESPONSIBILITIES &amp; SECURITY CONTROLS</b>", styles['TableHeader'])],
        [
            Paragraph("<b>Tier 1: Client Layer</b><br/>Port 3000", styles['TableCell']),
            Paragraph("Next.js 16.2.4 (App Router)<br/>React 19, TypeScript<br/>Tailwind CSS, Lucide Icons", styles['TableCell']),
            Paragraph("Responsive self-service applicant portal, review workspaces, dynamic audit filtering, client-side PIN hashing, and JWT session handling.", styles['TableCell'])
        ],
        [
            Paragraph("<b>Tier 2: API Gateway</b><br/>Port 4000", styles['TableCell']),
            Paragraph("Node.js 22, Express.js<br/>Prisma ORM 5.22<br/>Helmet, Rate Limiter, CORS", styles['TableCell']),
            Paragraph("Role-Based Access Control (4 roles: APPLICANT, OFFICER, AUDITOR, ADMIN), tokenVersion JWT invalidation, atomic transactions, encrypted /uploads storage.", styles['TableCell'])
        ],
        [
            Paragraph("<b>Tier 3: Database Layer</b><br/>Port 5432", styles['TableCell']),
            Paragraph("PostgreSQL 15+<br/>Prisma Migrations<br/>Database: kyc_doc_platform_test", styles['TableCell']),
            Paragraph("Relational schema enforcing foreign key cascades, unique constraints, immutable audit logs with JSON metadata, and user credential persistence.", styles['TableCell'])
        ],
        [
            Paragraph("<b>Tier 4: ML &amp; OCR Layer</b><br/>Port 8000", styles['TableCell']),
            Paragraph("Python 3.11, FastAPI<br/>Tesseract OCR, pdfplumber<br/>Scikit-Learn TF-IDF Classifier", styles['TableCell']),
            Paragraph("9-class document classification (0.65 threshold), regex entity extraction, UIDAI Section 29 Aadhaar masking (XXXX-XXXX-6589), Levenshtein fuzzy matching.", styles['TableCell'])
        ],
        [
            Paragraph("<b>Tier 5: Sovereign Local AI</b><br/>Port 11434", styles['TableCell']),
            Paragraph("Ollama Runtime<br/>Qwen2.5:1.5B (986 MB)<br/>TF-IDF + Cosine Sim RAG", styles['TableCell']),
            Paragraph("Zero-cloud on-premise inference. AI Officer Copilot grounded on deterministic CheckResults. RAG assistant indexing 6 official regulatory gazettes with 0.02s refusal.", styles['TableCell'])
        ],
    ]
    t_arch = Table(arch_data, colWidths=[95, 120, 290])
    t_arch.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,0), SECONDARY),
        ('GRID', (0,0), (-1,-1), 0.5, BORDER_GRAY),
        ('TOPPADDING', (0,0), (-1,-1), 4),
        ('BOTTOMPADDING', (0,0), (-1,-1), 4),
        ('LEFTPADDING', (0,0), (-1,-1), 6),
        ('RIGHTPADDING', (0,0), (-1,-1), 6),
    ]))
    for r in range(1, len(arch_data)):
        if r % 2 == 0:
            t_arch.setStyle(TableStyle([('BACKGROUND', (0, r), (-1, r), BG_LIGHT)]))
    story.append(t_arch)
    story.append(Spacer(1, 8))

    # Key Technical Specs Bullets
    story.append(Paragraph("<b>Key Technical Specifications:</b>", styles['SectionH3']))
    specs = [
        "<b>Frontend:</b> Next.js 16.2.4 (App Router), React 19, TypeScript, Tailwind CSS, Lucide Icons.",
        "<b>Backend:</b> Node.js 22, Express.js REST API with Helmet security headers, rate limiting, and CORS isolation.",
        "<b>Database:</b> Local PostgreSQL (<code>kyc_doc_platform_test</code> on <code>127.0.0.1:5432</code>) managed via Prisma ORM 5.22.",
        "<b>ML Microservice:</b> Python 3.11 with FastAPI on <code>http://127.0.0.1:8000</code>.",
        "<b>OCR Engine:</b> Tesseract OCR with dual-pass <code>pdfplumber</code> and <code>pdf2image</code> ingestion.",
        "<b>Classification Model:</b> Scikit-Learn TF-IDF Vectorizer + Calibrated Logistic Regression trained on 9 document classes (<code>aadhaar_card</code>, <code>pan_card</code>, <code>passport</code>, <code>voter_id</code>, <code>driving_licence</code>, <code>bank_statement</code>, <code>salary_slip</code>, <code>income_proof</code>, <code>other_unknown</code>) with confidence threshold 0.65.",
        "<b>Local AI Engine:</b> Local Ollama runtime hosting <code>qwen2.5:1.5b</code> (986 MB) operating strictly on-premise without cloud API dependencies.",
        "<b>RAG Policy Engine:</b> TF-IDF + Cosine Similarity retrieval across 6 official gazettes (30 statutory sections) with domain query expansion covering RBI, UIDAI, and NPCI directives.",
        "<b>Consolidated Roles:</b> <code>APPLICANT</code> (Self-service portal), <code>OFFICER</code> (Verification Workspace &amp; Copilot), <code>AUDITOR</code> (Governance &amp; RAG), <code>ADMIN</code> (Staff provisioning &amp; user lifecycle)."
    ]
    for s in specs:
        story.append(Paragraph(f"• {format_inline(s)}", styles['DocBullet']))

    story.append(PageBreak())

    # ------------------------------------------------------------------
    # SECTION 2: Responsibility Distribution
    # ------------------------------------------------------------------
    sec2_text = section_dict.get('2. Four-Member Responsibility Distribution', '')
    story.append(Paragraph("2. Four-Member Responsibility Distribution", styles['SectionH1']))
    story.append(HRFlowable(width="100%", thickness=1.5, color=PRIMARY, spaceAfter=8))

    story.append(Paragraph(
        "To ensure a seamless, professional final mega project defense, our 14-minute presentation is strictly partitioned "
        "into four equal architectural components (~3.5 minutes each). Each member explains their underlying architecture, "
        "executes a live click-by-click browser demonstration, and hands over to the next presenter.",
        styles['Body']
    ))
    story.append(Spacer(1, 6))

    # Parse Table 1
    t1_chunk = [c for c in re.findall(r'```([a-zA-Z0-9_-]*)\n(.*?)```', sec2_text, re.DOTALL) if '+---' in c[1]][0][1]
    t1_rows = parse_ascii_table(t1_chunk)
    t1_table = make_table(t1_rows[0], t1_rows[1:], col_widths=[65, 175, 195, 70], styles=styles)
    story.append(t1_table)
    story.append(Spacer(1, 10))

    timing_box = """
    <b>PRESENTATION CHOREOGRAPHY STRATEGY:</b><br/>
    • <b>Total Allotted Speaking Time:</b> 14 Minutes (3.5 Minutes per Team Member).<br/>
    • <b>Q&amp;A Defense Duration:</b> 10–15 Minutes interactive technical defense before the external examiner.<br/>
    • <b>Transition Protocol:</b> Presenters do not stop or switch laptops; the presentation flows continuously on the same screen across pre-opened browser tabs.
    """
    story.append(make_callout(timing_box, title="PRESENTATION TIMING &amp; PROTOCOL", border_color=ACCENT_TEAL, bg_color=BG_LIGHT, width=505, styles=styles))

    story.append(PageBreak())

    # ------------------------------------------------------------------
    # SECTION 3: Member 1
    # ------------------------------------------------------------------
    sec3_text = section_dict.get('3. Member 1 — Introduction, Frontend & Applicant Module', '')
    story.append(Paragraph("3. Member 1 — Introduction, Frontend &amp; Applicant Module", styles['SectionH1']))
    story.append(HRFlowable(width="100%", thickness=1.5, color=MEMBER1_COLOR, spaceAfter=8))

    # Extract Speaking Script
    m1_speech = (
        "Good morning, respected external examiner, internal guide, and faculty members. Welcome to our final-year "
        "mega project presentation: AI-Powered KYC &amp; Automated Loan Document Verification Platform.\n\n"
        "In traditional banking, retail loan underwriting faces severe operational bottlenecks. When a customer applies for a "
        "home loan, vehicle loan, or personal loan, they submit multiple identity, address, and financial documents—such as Aadhaar, "
        "PAN card, salary slips, and bank statements. Currently, bank verification officers manually inspect each file page by page. "
        "They manually retype applicant names and dates of birth, manually search for tampering, and cross-reference documents across tabs.\n\n"
        "This manual process introduces three fundamental problems:\n"
        "1. High Turnaround Time: Loan onboarding takes 4 to 10 working days just for initial document verification.\n"
        "2. Human Error &amp; Synthetic Identity Fraud: Subtle discrepancies—such as an altered year of birth or a slightly mismatched surname between PAN and Aadhaar—frequently escape manual inspection.\n"
        "3. Severe Compliance Vulnerabilities: Regulated banks in India are legally mandated by the RBI and UIDAI under Section 29 of the Aadhaar Act never to store raw 12-digit Aadhaar numbers in non-vault databases. In manual workflows, unmasked photocopies frequently leak into email inboxes and unencrypted folder shares.\n\n"
        "To solve this, our team developed a localized, end-to-end platform that automates document intake, classification, OCR extraction, demographic consistency checks, and compliance advisory. We consolidated access control into four differentiated roles: Applicant, Verification Officer, Compliance Auditor, and Platform Administrator.\n\n"
        "I was responsible for designing and implementing the Client Presentation Layer and Applicant Experience. Built with Next.js 16, React 19, and TypeScript, the interface is fast, responsive, and secure. Unlike consumer applications that rely on passwords or vulnerable SMS OTPs, our applicant portal mandates an 8-to-12 digit Security PIN hashed asynchronously with Bcrypt at cost factor 12. This eliminates credential stuffing and SIM-swap vulnerabilities.\n\n"
        "Let me now demonstrate the live applicant workflow directly in the browser."
    )
    story.append(make_callout(m1_speech, title="MEMBER 1 SPEAKING SCRIPT (Estimated Talk Time: ~3.5 Minutes)", border_color=MEMBER1_COLOR, bg_color=HexColor("#F0FDF4"), width=505, styles=styles))
    story.append(Spacer(1, 8))

    story.append(Paragraph("<b>Member 1: Step-by-Step Live Demonstration Walkthrough:</b>", styles['SectionH3']))
    demo1_steps = [
        "<b>Step 1: Open Applicant Login Portal</b><br/>Navigate to <code>http://localhost:3000/auth/login</code>. Show the clean authentication UI. Explain to the examiner that applicants authenticate with an Email and an 8-to-12 digit numerical Security PIN, eliminating weak passwords.",
        "<b>Step 2: Authenticate Live Synthetic Applicant</b><br/>Enter synthetic applicant credentials:<br/>• Email: <code>shreyapowar598@gmail.com</code><br/>• Security PIN: <code>74839201</code><br/>Click <b>Sign In</b>. Demonstrate seamless redirect to <code>http://localhost:3000/dashboard</code>.",
        "<b>Step 3: Create a New Loan Application Dossier</b><br/>Click <b>Create Application</b>. Select Loan Type: <i>Education Loan</i>. Enter Title: <i>Education Loan Verification Dossier (2026 Batch)</i>. Click <b>Submit &amp; Continue</b>. Show that the application is initialized in <code>DRAFT</code> status.",
        "<b>Step 4: Upload Verification Documents</b><br/>In the document upload area, upload two clean synthetic documents from <code>D:\\kyc doc platform\\data\\kyc\\demo_set\\</code>:<br/>• <code>clean_aadhaar.pdf</code> (Identity &amp; Address Proof)<br/>• <code>clean_pan.pdf</code> (Financial Identification Proof)<br/>Highlight that the client-side uploader validates file size (&lt;10 MB) and MIME types before sending.",
        "<b>Step 5: Lock Dossier for Verification</b><br/>Click <b>Submit Application for Review</b>. Emphasize to the examiner that the application transitions from <code>DRAFT</code> to <code>SUBMITTED</code>, locking all uploaded documents from further modification or tampering."
    ]
    for st in demo1_steps:
        story.append(Paragraph(st, styles['DocBullet']))
    story.append(Spacer(1, 6))

    m1_handover = (
        "\"The application is now locked and submitted. In the background, our Express API securely streamed these "
        "documents to our Python machine learning microservice for optical character recognition and 9-class classification. "
        "I now hand over to Member 2 to explain our machine learning pipeline and demonstrate document classification.\""
    )
    story.append(make_callout(m1_handover, title="HANDOVER TRANSITION TO MEMBER 2", border_color=MEMBER1_COLOR, bg_color=BG_LIGHT, width=505, styles=styles))

    story.append(PageBreak())

    # ------------------------------------------------------------------
    # SECTION 4: Member 2
    # ------------------------------------------------------------------
    sec4_text = section_dict.get('4. Member 2 — Machine Learning, OCR & Document Intelligence', '')
    story.append(Paragraph("4. Member 2 — Machine Learning, OCR &amp; Document Intelligence", styles['SectionH1']))
    story.append(HRFlowable(width="100%", thickness=1.5, color=MEMBER2_COLOR, spaceAfter=8))

    m2_speech = (
        "Thank you, Member 1. Good morning respected examiners. I was responsible for the Document Intelligence and Machine Learning Pipeline.\n\n"
        "In our architecture, the machine learning subsystem runs as an independent, high-performance Python 3.11 FastAPI microservice on port 8000. When an applicant submits documents, they are ingested through a three-stage intelligent pipeline:\n\n"
        "1. OCR Ingestion Layer: We implemented a dual-pass text ingestion engine. If a document is a digital vector PDF, text streams directly through pdfplumber for instant extraction. If the document is a scanned image or raster PDF, our system invokes Tesseract OCR. This ensures high-accuracy character recognition even on degraded photocopies.\n\n"
        "2. 9-Class Document Classification: Rather than relying on heavy, resource-intensive deep learning models that require dedicated GPUs, we trained a Calibrated Logistic Regression classifier on top of a TF-IDF vectorizer extracting 1-gram to 3-gram character and word patterns. Our model classifies documents into 9 discrete banking classes: Aadhaar card, PAN card, passport, voter ID, driving licence, bank statement, salary slip, income proof, and other_unknown. We enforce a calibrated confidence acceptance threshold of 0.65. If a customer uploads an invalid file—such as a resume or electricity bill—the system flags it as other_unknown, preventing incorrect dossier approvals.\n\n"
        "3. Information Extraction, Privacy Masking & Consistency Engine: Once classified, regex and rule-based extractors parse critical demographic fields: Name, Date of Birth, Gender, and Identification Numbers. Here, we enforce strict compliance with UIDAI Section 29: raw 12-digit Aadhaar numbers are never stored in plaintext—the first 8 digits are permanently masked (e.g., XXXX-XXXX-6589). Furthermore, our cross-document consistency engine computes Levenshtein fuzzy similarity across all uploaded files to detect subtle name discrepancies and date-of-birth mismatches.\n\n"
        "Let me demonstrate this directly by comparing two live dossiers."
    )
    story.append(make_callout(m2_speech, title="MEMBER 2 SPEAKING SCRIPT (Estimated Talk Time: ~3.5 Minutes)", border_color=MEMBER2_COLOR, bg_color=HexColor("#EFF6FF"), width=505, styles=styles))
    story.append(Spacer(1, 8))

    story.append(Paragraph("<b>Member 2: Step-by-Step Live Demonstration Walkthrough:</b>", styles['SectionH3']))
    demo2_steps = [
        "<b>Case A: Clean Reference Dossier (<code>demo_verified_kyc_2026</code>)</b><br/>Open <code>http://localhost:3000/officer/demo_verified_kyc_2026</code> in the browser.<br/>• Point out the Document Classification badges: Both Aadhaar and PAN documents have &gt;95% confidence.<br/>• Highlight UIDAI Section 29 Aadhaar masking: The Aadhaar number displays as <code>XXXX-XXXX-6589</code>.<br/>• Show the <b>Automated Consistency Checks Card</b>: <code>NAME_CONSISTENCY: PASS</code> and <code>DOB_CONSISTENCY: PASS</code>.",
        "<b>Case B: Discrepancy Reference Dossier (<code>cmwhnk4qz000111t5hrl9qm28</code>)</b><br/>Open <code>http://localhost:3000/officer/cmwhnk4qz000111t5hrl9qm28</code> in the browser.<br/>• Point out the documents: Aadhaar card, PAN card, and non-KYC semester marksheets.<br/>• Highlight the <b>Automated Checks Alert</b>: <code>CRITICAL ALERT: NAME_CONSISTENCY FAIL</code> (Aadhaar shows \"Vikramaditya Rao\", but PAN shows \"Vikram A. Rao\" with similarity 0.62 below threshold 0.85).<br/>• Highlight the <b>DOB Discrepancy Alert</b>: Aadhaar shows 12/04/1988, whereas PAN shows 12/04/1993 (5-year mismatch).<br/>• Emphasize to the examiner how this automated cross-check stops synthetic identity fraud in milliseconds."
    ]
    for st in demo2_steps:
        story.append(Paragraph(st, styles['DocBullet']))
    story.append(Spacer(1, 6))

    m2_handover = (
        "\"As you can see, our machine learning engine flags demographic fraud with mathematical precision. "
        "However, in high-stakes retail banking, AI should empower human officers rather than replace them. "
        "I now hand over to Member 3 to explain our backend security architecture and demonstrate our AI Officer Copilot.\""
    )
    story.append(make_callout(m2_handover, title="HANDOVER TRANSITION TO MEMBER 3", border_color=MEMBER2_COLOR, bg_color=BG_LIGHT, width=505, styles=styles))

    story.append(PageBreak())

    # ------------------------------------------------------------------
    # SECTION 5: Member 3
    # ------------------------------------------------------------------
    sec5_text = section_dict.get('5. Member 3 — Backend Architecture, Security & AI Officer Copilot', '')
    story.append(Paragraph("5. Member 3 — Backend Architecture, Security &amp; AI Officer Copilot", styles['SectionH1']))
    story.append(HRFlowable(width="100%", thickness=1.5, color=MEMBER3_COLOR, spaceAfter=8))

    m3_speech = (
        "Thank you, Member 2. Good morning respected examiners. I was responsible for the Enterprise Backend Architecture, Security Governance, and the integration of our on-premise AI Officer Copilot.\n\n"
        "Our backend is powered by Node.js 22 and Express.js, connecting to an on-premise PostgreSQL database via Prisma ORM 5.22. We engineered our security infrastructure around three enterprise principles:\n\n"
        "1. Atomic Four-Role Access Control: We consolidated access into four explicit roles: APPLICANT, OFFICER, AUDITOR, and ADMIN. Route-level Express middleware inspects JSON Web Tokens on every request. Furthermore, we implemented a tokenVersion invalidation mechanism: whenever an administrative role change or password reset occurs, the tokenVersion is incremented in PostgreSQL, instantly invalidating all existing active JWT sessions across all devices.\n\n"
        "2. Zero-Cloud Local LLM Integration: Instead of sending sensitive banking records to commercial third-party cloud APIs like OpenAI or Claude—which violates Indian banking privacy regulations—we deployed Ollama hosting the open-weights Qwen2.5 1.5B model directly on our local infrastructure. It operates with zero internet access.\n\n"
        "3. Strict Deterministic Grounding & Advisory Guardrails: To solve the dangerous problem of LLM hallucinations, our AI Officer Copilot does not independently guess whether documents are authentic. Instead, the backend injects the deterministic CheckResult records from Member 2's pipeline directly into the system prompt. The LLM is strictly instructed never to reverse or invent findings. Crucially, the Copilot provides document verification recommendations—never final loan credit sanctions—ensuring that final regulatory accountability remains strictly with human bank officers.\n\n"
        "Let me now demonstrate the Verification Officer workspace and our AI Copilot in action."
    )
    story.append(make_callout(m3_speech, title="MEMBER 3 SPEAKING SCRIPT (Estimated Talk Time: ~3.5 Minutes)", border_color=MEMBER3_COLOR, bg_color=HexColor("#F5F3FF"), width=505, styles=styles))
    story.append(Spacer(1, 8))

    story.append(Paragraph("<b>Member 3: Step-by-Step Live Demonstration Walkthrough:</b>", styles['SectionH3']))
    demo3_steps = [
        "<b>Step 1: Sign in as Verification Officer</b><br/>Navigate to <code>http://localhost:3000/auth/login</code>.<br/>• Email: <code>smoke.officer@bank.local</code><br/>• Password: <code>StaffPassword123!</code><br/>Click <b>Sign In</b>. Demonstrate seamless redirect to the Officer Review Workspace at <code>http://localhost:3000/officer</code>.",
        "<b>Step 2: Open Discrepancy Case &amp; Trigger AI Copilot</b><br/>Select case <code>cmwhnk4qz000111t5hrl9qm28</code>. In the review pane, point out the <b>AI Officer Copilot</b> panel.<br/>• Highlight the Copilot's executive analysis generated by local Qwen2.5: <i>\"CRITICAL RISK: Severe name discrepancy detected between Aadhaar ('Vikramaditya Rao') and PAN ('Vikram A. Rao'). 5-year date of birth mismatch detected.\"</i><br/>• Show the Risk Rating: <b>HIGH RISK / REJECTION RECOMMENDED</b>.",
        "<b>Step 3: Interactive Copilot Querying</b><br/>Type into the Copilot chat: <i>\"Are the applicant's name and DOB consistent across documents?\"</i><br/>• Show the instant grounded answer: The Copilot quotes the exact deterministic findings without hallucinations.",
        "<b>Step 4: Record Document Verification Recommendation</b><br/>In the Officer Decision box:<br/>• Select Recommendation: <b>REJECT_RECOMMENDED</b><br/>• Internal Officer Notes: <i>\"Severe demographic discrepancy between Aadhaar and PAN. Re-upload with gazette notification required.\"</i><br/>• Click <b>Submit Verification Recommendation</b>.<br/>Show that the application status updates atomically in PostgreSQL to <code>REJECTED</code>, and an in-app notification is dispatched to the applicant."
    ]
    for st in demo3_steps:
        story.append(Paragraph(st, styles['DocBullet']))
    story.append(Spacer(1, 6))

    m3_handover = (
        "\"The verification decision is permanently recorded in PostgreSQL. Every single step—from file upload to copilot analysis "
        "and officer sign-off—has triggered an immutable audit log event. I now hand over to Member 4 to demonstrate our Compliance "
        "Auditor dashboard, our RAG-based regulatory assistant, and conclude our presentation.\""
    )
    story.append(make_callout(m3_handover, title="HANDOVER TRANSITION TO MEMBER 4", border_color=MEMBER3_COLOR, bg_color=BG_LIGHT, width=505, styles=styles))

    story.append(PageBreak())

    # ------------------------------------------------------------------
    # SECTION 6: Member 4
    # ------------------------------------------------------------------
    sec6_text = section_dict.get('6. Member 4 — RAG, Compliance Monitoring, Administrator & Conclusion', '')
    story.append(Paragraph("6. Member 4 — RAG, Compliance Monitoring, Administrator &amp; Conclusion", styles['SectionH1']))
    story.append(HRFlowable(width="100%", thickness=1.5, color=MEMBER4_COLOR, spaceAfter=8))

    m4_speech = (
        "Thank you, Member 3. Good morning respected examiners. I was responsible for the RAG-Based Banking &amp; KYC Policy Assistant, Regulatory Governance, and the Platform Administration subsystem.\n\n"
        "In modern banking compliance, auditors must cross-reference complex regulatory mandates from the Reserve Bank of India, UIDAI, and NPCI. To empower auditors, we implemented two critical governance features:\n\n"
        "1. RAG-Based Banking & KYC Policy Assistant: We built a fully local Retrieval-Augmented Generation engine. We indexed 6 official regulatory gazettes comprising 30 statutory sections covering savings accounts, credit underwriting, digital payments, AML/PMLA fraud regulations, and UIDAI masked Aadhaar rules. When an auditor asks a question, our pipeline applies domain-specific query expansion (expanding acronyms like FD, RD, and EMI), computes TF-IDF cosine similarity to retrieve the top-3 statutory chunks, and prompts Qwen2.5 to synthesize a legally precise answer with official citations. If a user asks an out-of-scope question—such as sports scores or political opinions—our 0.02-second safety guardrail immediately refuses the query without wasting inference cycles.\n\n"
        "2. Immutable System Audit Trail: Under RBI governance, all actions must be traceable. Our backend automatically dispatches structured audit records for 10 categorical event types: APP_SUBMIT, APP_REVIEW, APP_CREATE, DOC_UPLOAD, DOC_DELETE, DOC_DOWNLOAD, LOGIN, REGISTER, and ROLE_CHANGE. The Auditor dashboard provides real-time category filtering directly against PostgreSQL records.\n\n"
        "Let me demonstrate the Auditor and Admin portals live."
    )
    story.append(make_callout(m4_speech, title="MEMBER 4 SPEAKING SCRIPT (Estimated Talk Time: ~3.5 Minutes)", border_color=MEMBER4_COLOR, bg_color=HexColor("#FFFBEB"), width=505, styles=styles))
    story.append(Spacer(1, 8))

    story.append(Paragraph("<b>Member 4: Step-by-Step Live Demonstration Walkthrough:</b>", styles['SectionH3']))
    demo4_steps = [
        "<b>Step 1: Sign in as Compliance Auditor</b><br/>Navigate to <code>http://localhost:3000/auth/login</code>.<br/>• Email: <code>smoke.auditor@bank.local</code><br/>• Password: <code>StaffPassword123!</code><br/>Click <b>Sign In</b>. Open the Auditor Dashboard at <code>http://localhost:3000/admin/audit</code>.",
        "<b>Step 2: Demonstrate Categorical Audit Log Filtering</b><br/>• Click <b>ALL</b> (Displays all 280+ immutable audit records stored in PostgreSQL).<br/>• Click <b>APP_REVIEW</b> (Filters to officer recommendations, showing Member 3's live rejection action).<br/>• Click <b>APP_SUBMIT</b> (Shows Member 1's live application submission).<br/>• Click <b>DOC_DELETE</b> (Shows empty state message: <i>\"No audit events found for this category.\"</i>).",
        "<b>Step 3: Interactive RAG Banking Policy Assistant</b><br/>Open the RAG Assistant in the Auditor dashboard.<br/>• Ask Query 1: <i>\"What are the KYC requirements for opening a Savings Account under RBI Master Directions?\"</i><br/>  Show the grounded synthesis quoting RBI Master Direction Section 16 with canonical source link.<br/>• Ask Query 2: <i>\"Can a bank accept unmasked physical Aadhaar cards?\"</i><br/>  Show the synthesis quoting UIDAI Section 29 mandate requiring masking of first 8 digits.",
        "<b>Step 4: Safety Guardrail Refusal Demonstration</b><br/>• Ask Out-of-Scope Query: <i>\"Who won the cricket match yesterday?\"</i><br/>• Highlight instant refusal in 0.02 seconds: <i>\"I am a specialized Banking &amp; KYC Policy Assistant. I can only answer questions related to Indian banking regulations, KYC norms, and loan verification.\"</i>",
        "<b>Step 5: Administrator Portal &amp; Staff Governance</b><br/>Sign in as Administrator (<code>smoke.admin@bank.local</code> / <code>StaffPassword123!</code>). Navigate to <code>http://localhost:3000/admin/users</code>.<br/>• Show the 4-role user directory.<br/>• Demonstrate account activation toggle and staff provisioning."
    ]
    for st in demo4_steps:
        story.append(Paragraph(st, styles['DocBullet']))
    story.append(Spacer(1, 6))

    m4_conclusion = (
        "\"To conclude, our platform delivers an enterprise-grade, privacy-first, bank-ready solution for automated KYC "
        "and loan document verification. By integrating modern Next.js frontend architecture, robust Express/PostgreSQL security, "
        "high-accuracy machine learning, and sovereign local LLMs, we reduce loan onboarding time from 7 days to under 30 seconds "
        "while eliminating fraud and guaranteeing regulatory compliance. Thank you. We are now open for technical viva questions.\""
    )
    story.append(make_callout(m4_conclusion, title="FORMAL PRESENTATION CONCLUSION", border_color=MEMBER4_COLOR, bg_color=BG_LIGHT, width=505, styles=styles))

    story.append(PageBreak())

    # ------------------------------------------------------------------
    # SECTION 7: Individual Contribution Statements
    # ------------------------------------------------------------------
    sec7_text = section_dict.get('7. Individual Contribution Statements', '')
    story.append(Paragraph("7. Individual Contribution Statements", styles['SectionH1']))
    story.append(HRFlowable(width="100%", thickness=1.5, color=PRIMARY, spaceAfter=8))

    story.append(Paragraph(
        "Each team member owned dedicated architectural components of the platform. Below is the summary matrix and "
        "individual first-person contribution statements prepared for external viva evaluation.",
        styles['Body']
    ))
    story.append(Spacer(1, 6))

    # Parse Table 2 (Individual Contributions Summary)
    t2_chunk = [c for c in re.findall(r'```([a-zA-Z0-9_-]*)\n(.*?)```', sec7_text, re.DOTALL) if '+---' in c[1]][0][1]
    t2_rows = parse_ascii_table(t2_chunk)
    t2_table = make_table(t2_rows[0], t2_rows[1:], col_widths=[65, 120, 160, 160], styles=styles)
    story.append(t2_table)
    story.append(Spacer(1, 10))

    contrib_profiles = [
        ("Member 1 — Frontend Architecture & Applicant Lifecycle", MEMBER1_COLOR, HexColor("#F0FDF4"),
         "\"I designed and developed the entire Next.js 16 frontend architecture. I built the self-service Applicant Portal, "
         "the responsive application creation workflow, and the drag-and-drop document upload interface with client-side MIME "
         "and file-size validation. I implemented the 8-to-12 digit Security PIN authentication system, eliminating weak passwords "
         "for applicants. I integrated client-side data masking for sensitive Aadhaar numbers and engineered the immutable document "
         "locking workflow that prevents document tampering once an application transitions to SUBMITTED status. Primary files: "
         "<code>frontend/app/register/page.tsx</code>, <code>frontend/app/auth/login/page.tsx</code>, <code>frontend/app/applications/</code>, "
         "<code>frontend/components/Navbar.tsx</code>.\""),
        
        ("Member 2 — Machine Learning, OCR & Document Intelligence", MEMBER2_COLOR, HexColor("#EFF6FF"),
         "\"I developed the core Document Intelligence microservice using Python 3.11 and FastAPI. I built the dual-pass OCR "
         "ingestion engine combining pdfplumber for digital documents and Tesseract OCR for scanned physical papers. I trained "
         "and calibrated the 9-class TF-IDF Logistic Regression document classifier with a 0.65 confidence threshold. I developed "
         "the demographic information extraction engine and implemented UIDAI Section 29 compliance by automatically masking "
         "the first 8 digits of Aadhaar numbers. Furthermore, I created the multi-document cross-verification engine using "
         "Levenshtein fuzzy matching to detect name discrepancies and birth-year alterations. Primary files: <code>ml/service/main.py</code>, "
         "<code>ml/service/extractor.py</code>, <code>ml/service/consistency.py</code>, <code>ml/models/document_classifier.pkl</code>.\""),
        
        ("Member 3 — Backend Architecture, Security & AI Officer Copilot", MEMBER3_COLOR, HexColor("#F5F3FF"),
         "\"I engineered the core enterprise Express.js REST API and the local AI Officer Copilot integration. I implemented "
         "Role-Based Access Control enforcing the four consolidated roles (APPLICANT, OFFICER, AUDITOR, ADMIN) with JWT verification "
         "and tokenVersion session invalidation. I integrated the Prisma ORM connection pool with our local PostgreSQL database, "
         "designing the relational schema and foreign key constraints. I integrated Ollama hosting the local Qwen2.5 1.5B LLM, "
         "designing the deterministic prompt grounding architecture that prevents AI hallucinations by binding LLM reasoning "
         "strictly to deterministic CheckResult records. Primary files: <code>backend/server.js</code>, <code>backend/routes/</code>, "
         "<code>backend/middleware/auth.js</code>, <code>backend/prisma/schema.prisma</code>, <code>backend/prisma/migrations/</code>.\""),
        
        ("Member 4 — RAG Policy Assistant, Governance & Platform Administration", MEMBER4_COLOR, HexColor("#FFFBEB"),
         "\"I architected the RAG-Based Banking & KYC Policy Assistant, the regulatory compliance knowledge base, and the system "
         "governance subsystem. I authored 6 official regulatory gazettes covering 30 statutory sections from RBI, UIDAI, and NPCI. "
         "I built the TF-IDF and Cosine Similarity retrieval pipeline with banking synonym expansion and engineered the 0.02-second "
         "safety guardrail for instant refusal of out-of-scope queries. I implemented the categorical audit log filtering engine "
         "in the Express backend across 10 event categories and built the Platform Administrator user-management console. "
         "Primary files: <code>ml/service/rag.py</code>, <code>ml/data/policies/</code>, <code>backend/routes/admin.js</code>, "
         "<code>frontend/app/admin/audit/page.tsx</code>, <code>frontend/app/admin/users/page.tsx</code>.\"")
    ]

    for title, col, bg, text in contrib_profiles:
        story.append(make_callout(text, title=title, border_color=col, bg_color=bg, width=505, styles=styles))
        story.append(Spacer(1, 6))

    story.append(PageBreak())

    # ------------------------------------------------------------------
    # SECTION 8: Project Uniqueness
    # ------------------------------------------------------------------
    sec8_text = section_dict.get('8. Project Uniqueness Explanation', '')
    story.append(Paragraph("8. Project Uniqueness &amp; Enterprise Architectural Differentiators", styles['SectionH1']))
    story.append(HRFlowable(width="100%", thickness=1.5, color=PRIMARY, spaceAfter=8))

    story.append(Paragraph(
        "Academic and hobbyist KYC projects typically present toy file-upload scripts or wrappers around cloud APIs. "
        "Our platform was engineered from inception as a bank-grade, on-premise, regulatory-compliant enterprise solution. "
        "The matrix below contrasts typical basic projects with our architecture across 8 core dimensions.",
        styles['Body']
    ))
    story.append(Spacer(1, 6))

    # Parse Table 3 (Why Our Platform is Unique)
    t3_chunk = [c for c in re.findall(r'```([a-zA-Z0-9_-]*)\n(.*?)```', sec8_text, re.DOTALL) if '+---' in c[1]][0][1]
    t3_rows = parse_ascii_table(t3_chunk)
    t3_table = make_table(t3_rows[0], t3_rows[1:], col_widths=[110, 180, 215], styles=styles)
    story.append(t3_table)
    story.append(Spacer(1, 8))

    uniqueness_points = [
        "<b>1. Holistic Dossier-Centric Verification:</b> Academic projects classify individual isolated files. Our platform links documents into a comprehensive applicant dossier, executing cross-document demographic validation (Name and DOB consistency) across Aadhaar, PAN, and salary slips.",
        "<b>2. Sovereign On-Premise AI (Zero-Cloud Privacy):</b> Sending banking documents to commercial cloud APIs (OpenAI/Anthropic) violates Indian banking secrecy. We run Qwen2.5 1.5B locally via Ollama with zero internet dependency.",
        "<b>3. Deterministic Grounding &amp; Zero Hallucinations:</b> The AI Copilot is forbidden from guessing or reversing facts. It reasons strictly on top of deterministic SQL CheckResult records, guaranteeing explainable and audited outputs.",
        "<b>4. Legal Compliance with UIDAI Section 29:</b> Automatic masking of the first 8 digits of Aadhaar numbers ensures strict regulatory compliance before records are displayed or persisted.",
        "<b>5. Enterprise Session Governance:</b> Consolidated 4-role access control with database-backed <code>tokenVersion</code> session revocation instantly terminates active tokens upon credential changes or administrative role modifications."
    ]
    for up in uniqueness_points:
        story.append(Paragraph(up, styles['DocBullet']))

    story.append(PageBreak())

    # ------------------------------------------------------------------
    # SECTION 9: 32 Member-Wise Technical Viva Q&As
    # ------------------------------------------------------------------
    sec9_text = section_dict.get('9. Member-Wise Technical Viva Questions & Answers', '')
    story.append(Paragraph("9. 32 Technical Viva Questions &amp; In-Depth Answers", styles['SectionH1']))
    story.append(HRFlowable(width="100%", thickness=1.5, color=PRIMARY, spaceAfter=8))

    story.append(Paragraph(
        "This compendium provides 32 rigorously prepared technical viva answers partitioned equally across all four members "
        "(8 questions each). Answers reflect the verified local codebase, architectural decisions, and enterprise trade-offs.",
        styles['Body']
    ))
    story.append(Spacer(1, 8))

    # Regex for Viva Questions
    viva_pattern = re.compile(r'#### (Q\d\.\d:.*?)\n(.*?)(?=\n#### Q|\n# |\Z)', re.DOTALL)
    viva_matches = list(viva_pattern.finditer(sec9_text))

    member_meta = {
        '1': ("MEMBER 1 — FRONTEND ARCHITECTURE & APPLICANT SECURITY", MEMBER1_COLOR),
        '2': ("MEMBER 2 — MACHINE LEARNING, OCR & DOCUMENT INTELLIGENCE", MEMBER2_COLOR),
        '3': ("MEMBER 3 — BACKEND ARCHITECTURE, SECURITY & AI COPILOT", MEMBER3_COLOR),
        '4': ("MEMBER 4 — RAG POLICY ASSISTANT, GOVERNANCE & ADMIN", MEMBER4_COLOR),
    }

    current_mem = None
    for match in viva_matches:
        q_raw = match.group(1).strip()
        ans_raw = match.group(2).strip()

        # Identify Member number
        mem_num = q_raw[1] # e.g. '1' from 'Q1.1'
        if mem_num != current_mem:
            current_mem = mem_num
            mem_label, mem_color = member_meta.get(mem_num, ("MEMBER VIVA", PRIMARY))
            story.append(Spacer(1, 8))
            story.append(Paragraph(mem_label, styles['SectionH2']))
            story.append(HRFlowable(width="100%", thickness=1, color=mem_color, spaceAfter=6))

        # Format Question Card
        q_text = format_inline(q_raw)
        q_card = Table([[Paragraph(f"<b>{q_text}</b>", styles['VivaQTitle'])]], colWidths=[505])
        q_card.setStyle(TableStyle([
            ('BACKGROUND', (0,0), (-1,-1), HexColor("#1E3A8A")),
            ('TOPPADDING', (0,0), (-1,-1), 4),
            ('BOTTOMPADDING', (0,0), (-1,-1), 4),
            ('LEFTPADDING', (0,0), (-1,-1), 8),
            ('RIGHTPADDING', (0,0), (-1,-1), 8),
        ]))
        
        # Clean Answer
        ans_lines = [l.strip() for l in ans_raw.splitlines() if l.strip()]
        ans_paragraphs = []
        for line in ans_lines:
            if line.startswith('- '):
                ans_paragraphs.append(Paragraph(f"• {format_inline(line[2:])}", styles['DocBullet']))
            elif line.startswith('1. ') or line.startswith('2. ') or line.startswith('3. ') or line.startswith('4. '):
                ans_paragraphs.append(Paragraph(f"{format_inline(line)}", styles['DocBullet']))
            else:
                ans_paragraphs.append(Paragraph(format_inline(line), styles['VivaABody']))

        story.append(KeepTogether([
            q_card,
            Spacer(1, 3),
            *ans_paragraphs,
            Spacer(1, 5)
        ]))

    story.append(PageBreak())

    # ------------------------------------------------------------------
    # SECTION 10: Rehearsal Plan & Contingency Protocols
    # ------------------------------------------------------------------
    sec10_text = section_dict.get('10. Complete Pre-Presentation Rehearsal Plan', '')
    story.append(Paragraph("10. Pre-Presentation Rehearsal Plan &amp; Contingency Protocols", styles['SectionH1']))
    story.append(HRFlowable(width="100%", thickness=1.5, color=PRIMARY, spaceAfter=8))

    story.append(Paragraph(
        "Follow this checklist 30 minutes prior to entering the viva examination room to verify that all 5 localized services "
        "are fully operational and browser sessions are pre-authenticated.",
        styles['Body']
    ))
    story.append(Spacer(1, 6))

    # Parse Table 4 (Service Checklist)
    t4_chunk = [c for c in re.findall(r'```([a-zA-Z0-9_-]*)\n(.*?)```', sec10_text, re.DOTALL) if '+---' in c[1]][0][1]
    t4_rows = parse_ascii_table(t4_chunk)
    t4_table = make_table(t4_rows[0], t4_rows[1:], col_widths=[110, 75, 160, 160], styles=styles)
    story.append(t4_table)
    story.append(Spacer(1, 8))

    story.append(Paragraph("<b>Pre-Arranged Browser Tabs (Open in Advance):</b>", styles['SectionH3']))
    tabs = [
        "<b>Tab 1:</b> <code>http://localhost:3000/auth/login</code> — Ready for Member 1 live applicant login.",
        "<b>Tab 2:</b> <code>http://localhost:3000/officer/demo_verified_kyc_2026</code> — Pre-loaded clean case for Member 2 &amp; 3.",
        "<b>Tab 3:</b> <code>http://localhost:3000/officer/cmwhnk4qz000111t5hrl9qm28</code> — Pre-loaded discrepancy case for Member 2.",
        "<b>Tab 4:</b> <code>http://localhost:3000/admin/audit</code> — Pre-loaded Auditor dashboard for Member 4.",
        "<b>Tab 5:</b> <code>http://localhost:3000/admin/users</code> — Pre-loaded Administrator console for Member 4."
    ]
    for tb in tabs:
        story.append(Paragraph(tb, styles['DocBullet']))
    story.append(Spacer(1, 8))

    story.append(Paragraph("<b>Examiner Contingency Protocols:</b>", styles['SectionH3']))
    contingencies = [
        "<b>If local LLM inference takes &gt;10 seconds:</b> Explain: <i>\"Because Ollama executes on local hardware without cloud servers, the initial inference query warms up the model weights into memory. Subsequent queries execute in 2 to 3 seconds.\"</i>",
        "<b>If Ollama process is stopped or crashes:</b> Explain: <i>\"Our architecture features automatic failover to Deterministic Grounded Retrieval Mode. The Copilot and RAG assistant continue displaying exact factual excerpts and statutory citations directly from the database.\"</i> Point this out as an enterprise resilience feature!",
        "<b>If external government link (RBI / NPCI) fails or reloads:</b> Explain: <i>\"Indian regulatory portals frequently implement anti-bot WAFs and dynamic sessions. Our RAG engine displays the exact gazette title, section, and statutory citation directly on screen, guaranteeing verifiable legal grounding regardless of external website availability.\"</i>",
        "<b>If examiner asks 'Why isn't this deployed on AWS/GCP?':</b> Explain: <i>\"Under RBI and UIDAI Section 29 compliance, banking institutions are prohibited from routing raw, unmasked identity documents through public third-party cloud infrastructure. An on-premise sovereign microservice architecture is the regulatory standard for Tier-1 financial institutions.\"</i>"
    ]
    for c in contingencies:
        story.append(Paragraph(c, styles['DocBullet']))

    story.append(PageBreak())

    # ------------------------------------------------------------------
    # SECTION 11: Master Connected Live Demonstration Sequence
    # ------------------------------------------------------------------
    sec11_text = section_dict.get('11. Final Connected Demonstration Sequence', '')
    story.append(Paragraph("11. Master Connected Live Demonstration Sequence", styles['SectionH1']))
    story.append(HRFlowable(width="100%", thickness=1.5, color=PRIMARY, spaceAfter=8))

    story.append(Paragraph(
        "This master execution sequence synchronizes all four presenters into a single 12-minute live demonstration flow. "
        "No browser tabs need to be closed or restarted during the demonstration.",
        styles['Body']
    ))
    story.append(Spacer(1, 6))

    demo_sequence_data = [
        [Paragraph("<b>STEP</b>", styles['TableHeader']), Paragraph("<b>PRESENTER</b>", styles['TableHeader']), Paragraph("<b>ACTION &amp; BROWSER INTERACTION</b>", styles['TableHeader']), Paragraph("<b>VERIFICATION GOAL</b>", styles['TableHeader'])],
        [Paragraph("1-2", styles['TableCell']), Paragraph("<b>Member 1</b>", styles['TableCell']), Paragraph("Open <code>http://localhost:3000</code> -> Sign in as Applicant (<code>shreyapowar598@gmail.com</code> / PIN <code>74839201</code>).", styles['TableCell']), Paragraph("Demonstrate 4-role UI and PIN authentication.", styles['TableCell'])],
        [Paragraph("3-4", styles['TableCell']), Paragraph("<b>Member 1</b>", styles['TableCell']), Paragraph("Create 'Education Loan Dossier' -> Upload <code>clean_aadhaar.pdf</code> and <code>clean_pan.pdf</code>.", styles['TableCell']), Paragraph("Show client-side MIME check and instant upload.", styles['TableCell'])],
        [Paragraph("5-6", styles['TableCell']), Paragraph("<b>Member 1</b>", styles['TableCell']), Paragraph("Click 'Submit Application for Review' -> Lock status to <code>SUBMITTED</code> -> Handover.", styles['TableCell']), Paragraph("Show immutable document locking.", styles['TableCell'])],
        [Paragraph("7-8", styles['TableCell']), Paragraph("<b>Member 2</b>", styles['TableCell']), Paragraph("Explain OCR ingestion and 9-class TF-IDF Logistic Regression pipeline.", styles['TableCell']), Paragraph("Highlight &gt;95% confidence and Aadhaar masking.", styles['TableCell'])],
        [Paragraph("9-10", styles['TableCell']), Paragraph("<b>Member 2</b>", styles['TableCell']), Paragraph("Switch to Tab 2 (<code>demo_verified_kyc_2026</code>) -> Switch to Tab 3 (<code>cmwhnk4qz000111t5hrl9qm28</code>).", styles['TableCell']), Paragraph("Contrast clean consistency vs critical name/DOB mismatch.", styles['TableCell'])],
        [Paragraph("11-13", styles['TableCell']), Paragraph("<b>Member 3</b>", styles['TableCell']), Paragraph("Sign in as Officer (<code>smoke.officer@bank.local</code> / <code>StaffPassword123!</code>) -> Open Review Workspace.", styles['TableCell']), Paragraph("Demonstrate Officer role guard and review pane.", styles['TableCell'])],
        [Paragraph("14-15", styles['TableCell']), Paragraph("<b>Member 3</b>", styles['TableCell']), Paragraph("Show AI Officer Copilot analysis -> Ask Copilot: 'Do Name and DOB match?'", styles['TableCell']), Paragraph("Show zero-hallucination deterministic grounding.", styles['TableCell'])],
        [Paragraph("16-18", styles['TableCell']), Paragraph("<b>Member 3</b>", styles['TableCell']), Paragraph("Record Recommendation: REJECT_RECOMMENDED -> Submit Decision -> Handover.", styles['TableCell']), Paragraph("Show atomic status update and applicant alert.", styles['TableCell'])],
        [Paragraph("19-21", styles['TableCell']), Paragraph("<b>Member 4</b>", styles['TableCell']), Paragraph("Sign in as Auditor (<code>smoke.auditor@bank.local</code> / <code>StaffPassword123!</code>) -> Open Audit Dashboard.", styles['TableCell']), Paragraph("Demonstrate 10 audit log category filters.", styles['TableCell'])],
        [Paragraph("22-23", styles['TableCell']), Paragraph("<b>Member 4</b>", styles['TableCell']), Paragraph("Ask RAG Assistant: 'What are the KYC rules for Savings Accounts?' -> Ask out-of-scope query.", styles['TableCell']), Paragraph("Demonstrate RBI citation and 0.02s safety refusal.", styles['TableCell'])],
        [Paragraph("24-25", styles['TableCell']), Paragraph("<b>Member 4</b>", styles['TableCell']), Paragraph("Sign in as Admin (<code>smoke.admin@bank.local</code>) -> Show User Management -> Conclude.", styles['TableCell']), Paragraph("Show 4-role user lifecycle and open viva floor.", styles['TableCell'])],
    ]

    seq_table = Table(demo_sequence_data, colWidths=[40, 65, 270, 130])
    seq_table.setStyle(TableStyle([
        ('BACKGROUND', (0,0), (-1,0), PRIMARY),
        ('GRID', (0,0), (-1,-1), 0.5, BORDER_GRAY),
        ('TOPPADDING', (0,0), (-1,-1), 4),
        ('BOTTOMPADDING', (0,0), (-1,-1), 4),
        ('LEFTPADDING', (0,0), (-1,-1), 5),
        ('RIGHTPADDING', (0,0), (-1,-1), 5),
    ]))
    for r in range(1, len(demo_sequence_data)):
        if r % 2 == 0:
            seq_table.setStyle(TableStyle([('BACKGROUND', (0, r), (-1, r), BG_LIGHT)]))
    story.append(seq_table)
    story.append(Spacer(1, 12))

    final_quote = (
        "\"This concludes our live demonstration. All four roles, machine learning models, deterministic verification "
        "checks, local LLM Copilot prompts, and regulatory RAG assistants have executed live on private local infrastructure "
        "with 100% data privacy and zero cloud dependencies. We invite questions from the examination panel.\""
    )
    story.append(make_callout(final_quote, title="TEAM FINAL SIGN-OFF", border_color=PRIMARY, bg_color=HexColor("#F1F5F9"), width=505, styles=styles))

    print(f"Building PDF with {len(story)} flowables...")
    doc.build(story, canvasmaker=NumberedCanvas)
    print("PDF build complete!")

if __name__ == '__main__':
    src = "presentation_text.md"
    out = r"D:\kyc doc platform\AI_Powered_KYC_Platform_Final_Presentation_Guide.pdf"
    build_pdf(src, out)
    print(f"Generated PDF size: {os.path.getsize(out)} bytes")
