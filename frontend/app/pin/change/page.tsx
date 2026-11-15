"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { changePin, getCurrentUser, setCurrentUser } from "../../../lib/api";

export default function PinChangePage() {
  const router = useRouter();
  const [currentUser, setLocalCurrentUser] = useState<any>(null);

  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");

  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const user = getCurrentUser();
    if (!user) {
      router.push("/login");
      return;
    }
    setLocalCurrentUser(user);
  }, [router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccessMessage("");

    if (!/^\d{8,12}$/.test(newPin.trim())) {
      setError("New PIN must contain only numeric digits and be between 8 and 12 digits in length.");
      return;
    }

    if (newPin.trim() !== confirmPin.trim()) {
      setError("The confirmation PIN does not match the chosen new PIN.");
      return;
    }

    if (currentPin.trim() === newPin.trim()) {
      setError("The new PIN must be different from your current PIN.");
      return;
    }

    setLoading(true);

    try {
      await changePin(currentPin.trim(), newPin.trim());

      // Update cached user to mark temp PIN as resolved
      if (currentUser) {
        const updated = { ...currentUser, isTempPin: false, isPinSet: true };
        setCurrentUser(updated);
        setLocalCurrentUser(updated);
      }

      setSuccessMessage("PIN changed successfully! Redirecting to dashboard...");
      setTimeout(() => {
        router.push("/applications");
      }, 1500);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to change PIN. Please verify your current PIN.");
    } finally {
      setLoading(false);
    }
  };

  const isTemp = currentUser?.isTempPin;

  return (
    <div className="min-h-[85vh] flex items-center justify-center px-4 py-8">
      <div className="max-w-md w-full bg-white p-8 rounded-2xl shadow-xl border border-slate-200">
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-indigo-600 text-white mb-3 font-black text-xl shadow-md">
            K
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            {isTemp ? "Replace Temporary PIN" : "Change Security PIN"}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {isTemp
              ? "Establish your permanent personal PIN to unlock dashboard access"
              : "Update your 8–12 digit numeric security PIN"}
          </p>
        </div>

        {isTemp && (
          <div className="mb-5 p-3.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs leading-relaxed">
            <span className="font-bold block mb-0.5">PIN Change Required:</span>
            An officer-assisted temporary PIN is currently active. For security compliance, you must establish a permanent personal PIN before proceeding to your applications.
          </div>
        )}

        {successMessage && (
          <div className="mb-5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-center gap-2">
            <span className="font-bold">✓</span>
            <span>{successMessage}</span>
          </div>
        )}

        {error && (
          <div className="mb-5 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium leading-relaxed">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
              {isTemp ? "Temporary PIN" : "Current PIN"}
            </label>
            <input
              type="password"
              required
              inputMode="numeric"
              maxLength={12}
              value={currentPin}
              onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ""))}
              placeholder="••••••••"
              className="w-full px-3.5 py-2.5 tracking-widest font-mono text-center rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 text-base outline-none transition"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider">
                New Security PIN
              </label>
              <span className="text-[11px] text-slate-400">8–12 digits</span>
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
            <p>• Avoid palindromes or mirrored numbers.</p>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm transition shadow disabled:opacity-50 mt-2"
          >
            {loading ? "Updating PIN..." : "Update Security PIN"}
          </button>
        </form>

        {!isTemp && (
          <div className="mt-6 pt-5 border-t border-slate-100 text-center">
            <Link href="/applications" className="text-xs text-slate-500 hover:text-indigo-600 hover:underline">
              ← Return to Dashboard
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
