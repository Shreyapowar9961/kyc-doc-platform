"use client";

import { useState } from "react";
import Link from "next/link";
import { forgotPin } from "../../../lib/api";

export default function ForgotPinPage() {
  const [identifier, setIdentifier] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      await forgotPin(identifier.trim());
      setSubmitted(true);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to process PIN recovery request. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[85vh] flex items-center justify-center px-4 py-8">
      <div className="max-w-md w-full bg-white p-8 rounded-2xl shadow-xl border border-slate-200">
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-indigo-600 text-white mb-3 font-black text-xl shadow-md">
            K
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Forgot Security PIN</h1>
          <p className="text-sm text-slate-500 mt-1">
            Request a secure 15-minute PIN reset link
          </p>
        </div>

        {error && (
          <div className="mb-5 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium leading-relaxed">
            {error}
          </div>
        )}

        {submitted ? (
          <div className="space-y-5 text-center">
            <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto text-3xl font-bold">
              ✓
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">Recovery Instructions Dispatched</h2>
              <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                If an active applicant account matches <span className="font-semibold text-slate-900">{identifier}</span>,
                a confidential PIN reset link has been dispatched to your email address.
              </p>
            </div>

            <div className="p-3.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900 text-xs text-left leading-relaxed">
              <span className="font-semibold block mb-0.5">Time-Sensitive Link:</span>
              The reset link will expire in 15 minutes. If you already have your reset token, you can enter it directly on the reset screen.
            </div>

            <div className="pt-2 flex flex-col gap-2">
              <Link
                href="/pin/reset"
                className="w-full py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs text-center transition shadow"
              >
                Enter Reset Token →
              </Link>

              <Link
                href="/login"
                className="w-full py-2.5 px-4 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold text-xs text-center transition"
              >
                Back to Login
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Registered Email or Mobile Number
              </label>
              <input
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="applicant@example.com or 9876543210"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-sm outline-none transition"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Enter the email address or phone number associated with your applicant account.
              </p>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm transition shadow disabled:opacity-50 mt-2"
            >
              {loading ? "Sending Reset Link..." : "Send Reset Link"}
            </button>

            <div className="mt-6 pt-5 border-t border-slate-100 text-center">
              <Link href="/login" className="text-xs text-slate-500 hover:text-indigo-600 hover:underline">
                ← Back to Sign In
              </Link>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
