"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { activateAccount, resendActivation } from "../../lib/api";

function ActivateContent() {
  const searchParams = useSearchParams();
  const tokenFromUrl = searchParams.get("token") || "";

  const [token, setToken] = useState(tokenFromUrl);
  const [resendEmail, setResendEmail] = useState("");
  const [status, setStatus] = useState<"IDLE" | "ACTIVATING" | "SUCCESS" | "ERROR">("IDLE");
  const [errorMessage, setErrorMessage] = useState("");
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendInfo, setResendInfo] = useState("");
  const [resendLoading, setResendLoading] = useState(false);

  useEffect(() => {
    if (tokenFromUrl) {
      setToken(tokenFromUrl);
      handleActivate(tokenFromUrl);
    }
  }, [tokenFromUrl]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const interval = setInterval(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [resendCooldown]);

  const handleActivate = async (tokenToUse: string) => {
    if (!tokenToUse) return;
    setStatus("ACTIVATING");
    setErrorMessage("");

    try {
      await activateAccount(tokenToUse);
      setStatus("SUCCESS");
    } catch (err: any) {
      setStatus("ERROR");
      setErrorMessage(
        err.response?.data?.error ||
          "Invalid, expired, or already used activation token. Please request a new link below."
      );
    }
  };

  const handleResend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resendEmail || resendCooldown > 0) return;
    setResendLoading(true);
    setResendInfo("");

    try {
      await resendActivation(resendEmail.trim());
      setResendCooldown(60);
      setResendInfo("If an unactivated account exists, a fresh activation link has been dispatched.");
    } catch (err: any) {
      setErrorMessage(err.response?.data?.error || "Failed to resend activation link. Please try again.");
    } finally {
      setResendLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center px-4 py-8">
      <div className="max-w-md w-full bg-white p-8 rounded-2xl shadow-xl border border-slate-200 text-center">
        {/* Header */}
        <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-indigo-600 text-white mb-3 font-black text-xl shadow-md">
          K
        </div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight mb-2">Account Activation</h1>

        {status === "ACTIVATING" && (
          <div className="py-8 space-y-3">
            <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto"></div>
            <p className="text-sm text-slate-600">Verifying activation token...</p>
          </div>
        )}

        {status === "SUCCESS" && (
          <div className="py-6 space-y-4">
            <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto text-3xl font-bold">
              ✓
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">Account Activated Successfully!</h2>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Your email has been verified and your applicant account is now active. You may log in using your security PIN.
              </p>
            </div>
            <Link
              href="/login"
              className="inline-block w-full py-3 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm transition shadow mt-2"
            >
              Sign In with PIN
            </Link>
          </div>
        )}

        {(status === "ERROR" || (!tokenFromUrl && status === "IDLE")) && (
          <div className="space-y-5 text-left">
            {errorMessage && (
              <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium leading-relaxed">
                {errorMessage}
              </div>
            )}

            {!tokenFromUrl && status === "IDLE" && (
              <div className="space-y-4">
                <p className="text-xs text-slate-600">
                  Please enter the activation token provided in your confirmation email, or request a new activation link below.
                </p>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                    Activation Token
                  </label>
                  <input
                    type="text"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="Paste 64-character token"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 text-sm outline-none font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => handleActivate(token)}
                    disabled={!token.trim()}
                    className="w-full py-2.5 mt-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs transition disabled:opacity-50"
                  >
                    Activate Account
                  </button>
                </div>
              </div>
            )}

            <div className="pt-4 border-t border-slate-100">
              <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-1">
                Need a New Activation Link?
              </h3>
              <p className="text-xs text-slate-500 mb-3">
                Enter your registered email address to receive a fresh activation link.
              </p>
              {resendInfo && (
                <div className="mb-3 p-2.5 rounded bg-emerald-50 text-emerald-800 text-xs border border-emerald-200">
                  {resendInfo}
                </div>
              )}
              <form onSubmit={handleResend} className="space-y-2">
                <input
                  type="email"
                  required
                  value={resendEmail}
                  onChange={(e) => setResendEmail(e.target.value)}
                  placeholder="your.email@example.com"
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-xs outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button
                  type="submit"
                  disabled={resendCooldown > 0 || resendLoading}
                  className="w-full py-2 px-3 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold text-xs transition disabled:opacity-50"
                >
                  {resendCooldown > 0
                    ? `Resend in ${resendCooldown}s`
                    : resendLoading
                    ? "Dispatching..."
                    : "Send New Activation Link"}
                </button>
              </form>
            </div>

            <div className="pt-2 text-center">
              <Link href="/login" className="text-xs font-semibold text-indigo-600 hover:underline">
                Return to Login
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function ActivatePage() {
  return (
    <Suspense fallback={<div className="text-center py-20 text-slate-500">Loading activation...</div>}>
      <ActivateContent />
    </Suspense>
  );
}
