"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { resetPin } from "../../../lib/api";

function ResetPinContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tokenFromUrl = searchParams.get("token") || "";

  const [token, setToken] = useState(tokenFromUrl);
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");

  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (tokenFromUrl) {
      setToken(tokenFromUrl);
    }
  }, [tokenFromUrl]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (!token.trim()) {
      setError("Recovery token is required.");
      return;
    }

    if (!/^\d{8,12}$/.test(newPin.trim())) {
      setError("PIN must contain only numeric digits and be between 8 and 12 digits in length.");
      return;
    }

    if (newPin.trim() !== confirmPin.trim()) {
      setError("The confirmation PIN does not match the chosen new PIN.");
      return;
    }

    setLoading(true);

    try {
      await resetPin(token.trim(), newPin.trim());
      setSuccess(true);
    } catch (err: any) {
      setError(
        err.response?.data?.error ||
          "Invalid, expired, or already used PIN recovery token. Please request a new reset link."
      );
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
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Reset Security PIN</h1>
          <p className="text-sm text-slate-500 mt-1">
            Establish a new PIN using your confidential recovery token
          </p>
        </div>

        {error && (
          <div className="mb-5 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium leading-relaxed">
            {error}
          </div>
        )}

        {success ? (
          <div className="space-y-5 text-center py-4">
            <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto text-3xl font-bold">
              ✓
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">PIN Reset Completed</h2>
              <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                Your security PIN has been successfully updated. All previous sessions have been invalidated for security.
              </p>
            </div>

            <Link
              href="/login"
              className="inline-block w-full py-3 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm transition shadow mt-2"
            >
              Sign In with New PIN
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Recovery Token
              </label>
              <input
                type="text"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste confidential recovery token"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 text-sm outline-none font-mono"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider">
                  New Security PIN
                </label>
                <span className="text-[11px] text-slate-400">8–12 numeric digits</span>
              </div>
              <input
                type="password"
                required
                inputMode="numeric"
                maxLength={12}
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 tracking-widest font-mono text-center rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 text-base outline-none transition"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Confirm New Security PIN
              </label>
              <input
                type="password"
                required
                inputMode="numeric"
                maxLength={12}
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ""))}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 tracking-widest font-mono text-center rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 text-base outline-none transition"
              />
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-500 leading-relaxed space-y-0.5">
              <span className="font-semibold text-slate-700 block mb-0.5">Security Guidelines:</span>
              <p>• Avoid simple sequences (12345678, 87654321).</p>
              <p>• Avoid repetitive patterns (11111111, 12121212).</p>
              <p>• Must be 8 to 12 digits long.</p>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm transition shadow disabled:opacity-50 mt-2"
            >
              {loading ? "Resetting PIN..." : "Reset Security PIN"}
            </button>

            <div className="mt-6 pt-5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <Link href="/pin/forgot" className="hover:text-indigo-600 hover:underline">
                Request new token
              </Link>
              <Link href="/login" className="hover:text-indigo-600 hover:underline">
                Return to Login
              </Link>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export default function ResetPinPage() {
  return (
    <Suspense fallback={<div className="text-center py-20 text-slate-500">Loading reset...</div>}>
      <ResetPinContent />
    </Suspense>
  );
}
