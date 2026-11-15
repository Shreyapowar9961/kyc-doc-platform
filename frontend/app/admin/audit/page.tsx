"use client";

import { useEffect, useState, useCallback } from "react";
import { getAdminAudit, getCurrentUser, queryPolicyAssistant, PolicyQueryResponse } from "@/lib/api";
import { useRouter } from "next/navigation";

interface AuditLogEntry {
  id: number;
  userId?: string;
  action: string;
  details?: Record<string, any>;
  ipAddress?: string;
  userAgent?: string;
  createdAt: string;
  user?: {
    id: string;
    email: string;
    name?: string;
    role: string;
  };
}

const ACTION_COLORS: Record<string, string> = {
  LOGIN: "bg-blue-100 text-blue-700 border-blue-200",
  LOGIN_PIN_SUCCESS: "bg-blue-100 text-blue-700 border-blue-200",
  LOGIN_TEMP_PIN: "bg-blue-100 text-blue-700 border-blue-200",
  LOGIN_FAILED: "bg-rose-100 text-rose-700 border-rose-200",
  PIN_LOGIN_FAILED: "bg-rose-100 text-rose-700 border-rose-200",
  PIN_LOGIN_LOCKED: "bg-rose-100 text-rose-700 border-rose-200",
  REGISTER: "bg-emerald-100 text-emerald-700 border-emerald-200",
  REGISTER_WITH_PIN: "bg-emerald-100 text-emerald-700 border-emerald-200",
  REGISTER_PHONE_VERIFIED: "bg-emerald-100 text-emerald-700 border-emerald-200",
  ACCOUNT_ACTIVATED: "bg-emerald-100 text-emerald-700 border-emerald-200",
  APPLICATION_CREATE: "bg-indigo-100 text-indigo-700 border-indigo-200",
  APP_CREATE: "bg-indigo-100 text-indigo-700 border-indigo-200",
  DOCUMENT_UPLOAD: "bg-teal-100 text-teal-700 border-teal-200",
  DOC_UPLOAD: "bg-teal-100 text-teal-700 border-teal-200",
  DOCUMENT_DELETE: "bg-rose-100 text-rose-700 border-rose-200",
  DOC_DELETE: "bg-rose-100 text-rose-700 border-rose-200",
  FILE_DOWNLOAD: "bg-cyan-100 text-cyan-700 border-cyan-200",
  DOCUMENT_DOWNLOAD: "bg-cyan-100 text-cyan-700 border-cyan-200",
  DOC_DOWNLOAD: "bg-cyan-100 text-cyan-700 border-cyan-200",
  APPLICATION_SUBMIT: "bg-amber-100 text-amber-700 border-amber-200",
  APP_SUBMIT: "bg-amber-100 text-amber-700 border-amber-200",
  REVIEW_RECOMMEND: "bg-purple-100 text-purple-700 border-purple-200",
  APP_REVIEW: "bg-purple-100 text-purple-700 border-purple-200",
  APPLICATION_STATUS_UPDATE: "bg-purple-100 text-purple-700 border-purple-200",
  ROLE_CHANGE: "bg-orange-100 text-orange-700 border-orange-200",
  STAFF_PROVISION: "bg-orange-100 text-orange-700 border-orange-200",
  USER_REACTIVATE: "bg-emerald-100 text-emerald-700 border-emerald-200",
  USER_DEACTIVATE: "bg-rose-100 text-rose-700 border-rose-200",
  LAST_ADMIN_PROTECTION_BLOCKED: "bg-rose-100 text-rose-700 border-rose-200",
  POLICY_ASSISTANT_QUERY: "bg-sky-100 text-sky-700 border-sky-200",
  COPILOT_QUERY_SUBMITTED: "bg-violet-100 text-violet-700 border-violet-200",
  COPILOT_SUMMARY_ACCESSED: "bg-violet-100 text-violet-700 border-violet-200",
  PIN_CHANGED: "bg-blue-100 text-blue-700 border-blue-200",
  PIN_RESET_COMPLETED: "bg-blue-100 text-blue-700 border-blue-200",
  PIN_RECOVERY_REQUESTED: "bg-amber-100 text-amber-700 border-amber-200",
};

const COMMON_ACTIONS = [
  "ALL",
  "LOGIN",
  "REGISTER",
  "APP_CREATE",
  "DOC_UPLOAD",
  "DOC_DELETE",
  "DOC_DOWNLOAD",
  "APP_SUBMIT",
  "APP_REVIEW",
  "ROLE_CHANGE",
];

export default function AdminAuditPage() {
  const router = useRouter();
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [actionFilter, setActionFilter] = useState("ALL");
  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // RAG KYC Policy Assistant state
  const [policyQuestion, setPolicyQuestion] = useState("");
  const [policyQuerying, setPolicyQuerying] = useState(false);
  const [policyResponse, setPolicyResponse] = useState<PolicyQueryResponse | null>(null);
  const [policyError, setPolicyError] = useState<string | null>(null);

  const handleQueryPolicy = async (overrideQ?: string) => {
    const q = (overrideQ || policyQuestion).trim();
    if (!q) return;
    try {
      setPolicyQuerying(true);
      setPolicyError(null);
      const res = await queryPolicyAssistant(q);
      setPolicyResponse(res);
      if (!overrideQ) setPolicyQuestion("");
    } catch (err: any) {
      setPolicyError(err?.response?.data?.error || "Failed to query KYC Policy Assistant");
    } finally {
      setPolicyQuerying(false);
    }
  };

  const loadAuditLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getAdminAudit({
        page,
        limit: 25,
        action: actionFilter !== "ALL" ? actionFilter : undefined,
      });
      setLogs(res.logs || []);
      setPages(res.pagination?.pages || 1);
      setTotal(res.pagination?.total || 0);
    } catch (err: any) {
      if (err?.response?.status === 403) {
        router.push("/applications");
      } else {
        setError(err?.response?.data?.error || err.message);
      }
    } finally {
      setLoading(false);
    }
  }, [page, actionFilter, router]);

  useEffect(() => {
    const cur = getCurrentUser();
    if (!cur) {
      router.push("/login");
      return;
    }
    if (!["AUDITOR", "ADMIN"].includes(cur.role)) {
      router.push("/applications");
      return;
    }
    loadAuditLogs();
  }, [loadAuditLogs, router]);

  return (
    <div className="max-w-6xl mx-auto space-y-6 py-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">System Audit Trail</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Append-only compliance log recording all system events, authentication, and file interactions.
          </p>
        </div>
        <div className="text-xs bg-slate-100 text-slate-600 px-3 py-1.5 rounded-lg border font-semibold">
          Total Events: {total}
        </div>
      </div>

      {/* ─── RAG KYC POLICY ASSISTANT ────────────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-indigo-200 shadow-sm overflow-hidden">
        <div className="p-5 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xl">⚖️</span>
              <h2 className="text-base font-bold text-white tracking-wide">
                RAG KYC Policy Assistant
              </h2>
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-indigo-500/30 text-indigo-200 border border-indigo-400/30">
                Auditor &amp; Compliance Tool
              </span>
            </div>
            <p className="text-xs text-indigo-200 mt-1">
              Traceable regulatory grounding against official RBI, UIDAI, and NPCI banking, loan, and KYC directives.
            </p>
          </div>

          <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
            Official Gazettes Indexed
          </span>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
              Auditor Common Queries
            </label>
            <div className="flex flex-wrap gap-2">
              {[
                "What is KYC?",
                "What is masked Aadhaar?",
                "How does reducing balance EMI work?",
                "What is the difference between NEFT and RTGS?",
                "What are the three stages of money laundering?",
                "What is tomorrow's stock market price?",
              ].map((q, idx) => (
                <button
                  key={idx}
                  onClick={() => handleQueryPolicy(q)}
                  disabled={policyQuerying}
                  className="text-xs px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-700 border border-slate-200 font-medium transition disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={policyQuestion}
              onChange={(e) => setPolicyQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleQueryPolicy();
                }
              }}
              placeholder="Ask any KYC regulatory compliance question..."
              className="flex-1 px-3.5 py-2 rounded-lg border border-slate-300 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
            />
            <button
              onClick={() => handleQueryPolicy()}
              disabled={policyQuerying || !policyQuestion.trim()}
              className="px-5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs transition disabled:opacity-50 flex items-center gap-1.5 shadow"
            >
              {policyQuerying ? (
                <>
                  <span className="animate-spin inline-block w-3 h-3 border-2 border-white border-t-transparent rounded-full" />
                  Retrieving...
                </>
              ) : (
                "Ask Assistant"
              )}
            </button>
          </div>

          {policyError && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
              {policyError}
            </div>
          )}

          {policyResponse && (
            <div className="p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                <span className="text-xs font-bold text-slate-700">
                  Query: &quot;{policyResponse.question}&quot;
                </span>
                <span
                  className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                    policyResponse.responseMode === "LLM"
                      ? "bg-purple-100 text-purple-800 border-purple-200"
                      : "bg-blue-100 text-blue-800 border-blue-200"
                  }`}
                >
                  {policyResponse.responseMode === "LLM" ? "⚡ Local LLM Synthesis" : "🛡️ Grounded Retrieval Mode"}
                </span>
              </div>

              <div className="text-sm text-slate-800 whitespace-pre-line leading-relaxed font-normal bg-white p-4 rounded-lg border border-slate-200">
                {policyResponse.answer}
              </div>

              {/* Citations */}
              {policyResponse.citations && policyResponse.citations.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                    Verified Regulatory Citations ({policyResponse.citations.length})
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {policyResponse.citations.map((c, i) => (
                      <div
                        key={i}
                        className="p-3.5 rounded-lg bg-white border border-slate-200 shadow-xs text-xs space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-bold text-indigo-950">{c.documentTitle}</span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                            {c.effectiveDate}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-medium">
                          {c.issuingAuthority} &bull; <strong className="text-slate-700">{c.section}</strong>
                        </div>
                        <p className="text-slate-600 text-[11px] italic bg-slate-50 p-2 rounded border border-slate-100">
                          &quot;{c.relevantExcerpt}&quot;
                        </p>
                        {c.sourceUrl && (
                          <div className="pt-1 flex items-center justify-between gap-2 border-t border-slate-100">
                            <a
                              href={c.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              referrerPolicy="no-referrer"
                              className="inline-flex items-center gap-1 text-[11px] text-indigo-600 hover:text-indigo-800 underline font-semibold"
                            >
                              <span>Official Gazette Link</span>
                              <span className="text-[10px]">&rarr;</span>
                            </a>
                            {(() => {
                              try {
                                const host = new URL(c.sourceUrl).hostname.replace(/^www\./, "");
                                return (
                                  <span className="text-[10px] font-mono text-slate-400 truncate max-w-[140px]">
                                    {host}
                                  </span>
                                );
                              } catch {
                                return null;
                              }
                            })()}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="text-[11px] text-slate-400">
                Notice: {policyResponse.limitations}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Action Filters */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2">
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
            Filter Event Action
          </label>
          <span className="text-xs text-slate-500 font-medium">
            Showing <strong className="text-slate-700">{logs.length}</strong> of <strong className="text-slate-700">{total}</strong> {actionFilter === "ALL" ? "total events" : `events for ${actionFilter}`}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {COMMON_ACTIONS.map((act) => (
            <button
              key={act}
              onClick={() => { setActionFilter(act); setPage(1); }}
              className={`text-xs px-3 py-1.5 rounded-lg font-medium transition ${
                actionFilter === act
                  ? "bg-indigo-600 text-white shadow-sm font-semibold"
                  : "bg-slate-100 hover:bg-slate-200 text-slate-700"
              }`}
            >
              {act}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-lg p-4 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-slate-400 text-sm">Loading audit events...</div>
        ) : logs.length === 0 ? (
          <div className="p-12 text-center text-slate-500 text-sm font-medium">
            No audit events found for this category.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Details</th>
                  <th className="py-3 px-4 text-right">View</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => {
                  const badgeColor =
                    ACTION_COLORS[log.action] || "bg-slate-100 text-slate-700 border-slate-200";
                  const isExpanded = expandedLogId === log.id;

                  return (
                    <tr key={log.id} className="hover:bg-slate-50 transition">
                      <td className="py-3 px-4 text-xs font-mono text-slate-500 whitespace-nowrap">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${badgeColor}`}
                        >
                          {log.action}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800 text-xs">
                          {log.user?.name || log.user?.email || "System"}
                        </div>
                        {log.user?.email && (
                          <div className="text-[11px] text-slate-400 font-mono">
                            {log.user.email}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span className="text-[11px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                          {log.user?.role || "SYSTEM"}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-[280px]">
                        {isExpanded ? (
                          <pre className="text-[11px] bg-slate-900 text-emerald-400 p-2.5 rounded-lg overflow-x-auto font-mono">
                            {JSON.stringify(log.details, null, 2)}
                          </pre>
                        ) : (
                          <span className="truncate block font-mono text-[11px] text-slate-500">
                            {JSON.stringify(log.details)}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                          className="text-xs text-indigo-600 hover:text-indigo-800 font-semibold"
                        >
                          {isExpanded ? "Collapse" : "Expand"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {pages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 bg-slate-50 border-t border-slate-200 text-xs">
            <span className="text-slate-500">
              Page {page} of {pages}
            </span>
            <div className="flex gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 bg-white border border-slate-300 rounded font-semibold text-slate-700 disabled:opacity-50"
              >
                Previous
              </button>
              <button
                disabled={page >= pages}
                onClick={() => setPage((p) => Math.min(pages, p + 1))}
                className="px-3 py-1 bg-white border border-slate-300 rounded font-semibold text-slate-700 disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}