"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { registerWithPin, resendActivation } from "../../lib/api";

type RegisterStep = "FORM" | "ACTIVATION_PENDING";

export default function RegisterPage() {
  const [step, setStep] = useState<RegisterStep>("FORM");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");

  // Cooldown & UI State
  const [resendCooldown, setResendCooldown] = useState(0);
  const [error, setError] = useState("");
  const [infoMessage, setInfoMessage] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const interval = setInterval(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [resendCooldown]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setInfoMessage("");

    if (!/^\d{8,12}$/.test(pin.trim())) {
      setError("PIN must contain only numeric digits and be between 8 and 12 digits in length.");
      return;
    }

    if (pin.trim() !== confirmPin.trim()) {
      setError("The confirmation PIN does not match the chosen PIN.");
      return;
    }

    setLoading(true);
    try {
      await registerWithPin({
        name: name.trim() || undefined,
        email: email.trim(),
        phone: phone.trim() || undefined,
        pin: pin.trim(),
      });

      setStep("ACTIVATION_PENDING");
      setResendCooldown(60);
      setInfoMessage("Registration successful! An activation link has been sent to your email address.");
    } catch (err: any) {
      const details = err.response?.data?.details;
      if (details && details.length > 0) {
        setError(details.map((d: any) => d.message).join(", "));
      } else {
        setError(err.response?.data?.error || "Registration failed. Please check your information.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendActivation = async () => {
    if (resendCooldown > 0 || loading) return;
    setError("");
    setInfoMessage("");
    setLoading(true);

    try {
      await resendActivation(email.trim());
      setResendCooldown(60);
      setInfoMessage("A new activation link has been dispatched to your email address.");
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to resend activation link. Please try again later.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[85vh] flex items-center justify-center px-4 py-8">
      <div className="max-w-md w-full bg-white p-8 rounded-2xl shadow-xl border border-slate-200">
        {/* Header */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-indigo-600 text-white mb-3 font-black text-xl shadow-md">
            K
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Applicant Registration</h1>
          <p className="text-sm text-slate-500 mt-1">
            {step === "FORM"
              ? "Create your applicant account with an 8–12 digit security PIN"
              : "Verify your email address to activate your account"}
          </p>
        </div>

        {/* Info Banner */}
        {infoMessage && (
          <div className="mb-4 p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs flex items-center gap-2">
            <span className="font-bold">•</span>
            <span>{infoMessage}</span>
          </div>
        )}

        {/* Error Alert */}
        {error && (
          <div className="mb-5 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium leading-relaxed">
            {error}
          </div>
        )}

        {/* ─── STEP 1: Registration Form ──────────────────────────────────── */}
        {step === "FORM" && (
          <form onSubmit={handleRegister} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Full Legal Name (as on Govt ID)
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Ramesh Kumar"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-sm outline-none transition"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Email Address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="applicant@example.com"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-sm outline-none transition"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                An activation link will be sent to this email address to verify ownership.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Mobile Number (optional)
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+919876543210"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-sm outline-none transition"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider">
                  Create Security PIN
                </label>
                <span className="text-[11px] text-slate-400">8–12 numeric digits</span>
              </div>
              <input
                type="password"
                required
                inputMode="numeric"
                maxLength={12}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 tracking-widest font-mono text-center rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-base outline-none transition"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Confirm Security PIN
              </label>
              <input
                type="password"
                required
                inputMode="numeric"
                maxLength={12}
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ""))}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 tracking-widest font-mono text-center rounded-lg border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-base outline-none transition"
              />
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-500 leading-relaxed space-y-1">
              <span className="font-semibold text-slate-700 block">PIN Security Guidelines:</span>
              <p>• Must be 8 to 12 numeric digits.</p>
              <p>• Avoid repetitive digits (e.g. 11111111), sequences (e.g. 12345678), or common patterns.</p>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm transition shadow disabled:opacity-50 mt-2"
            >
              {loading ? "Creating Account..." : "Register with PIN"}
            </button>
          </form>
        )}

        {/* ─── STEP 2: Activation Pending ─────────────────────────────────── */}
        {step === "ACTIVATION_PENDING" && (
          <div className="space-y-5 text-center">
            <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto text-3xl font-bold">
              ✓
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">Activation Link Sent</h2>
              <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                We sent an account activation link to <span className="font-semibold text-slate-900">{email}</span>.
                Please open your inbox and click the link within 24 hours to activate your account.
              </p>
            </div>

            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs text-left leading-relaxed">
              <span className="font-semibold block mb-0.5">Important:</span>
              PIN login will remain locked until your email address is activated.
            </div>

            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={handleResendActivation}
                disabled={resendCooldown > 0 || loading}
                className="w-full py-2.5 px-4 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold text-xs transition disabled:opacity-50"
              >
                {resendCooldown > 0
                  ? `Resend Link (${resendCooldown}s)`
                  : loading
                  ? "Resending..."
                  : "Resend Activation Email"}
              </button>

              <Link
                href="/login"
                className="w-full py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs text-center transition shadow"
              >
                Go to PIN Login
              </Link>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="mt-6 pt-5 border-t border-slate-100 text-center">
          <p className="text-xs text-slate-500">
            Already have an account?{" "}
            <Link href="/login" className="font-semibold text-indigo-600 hover:underline">
              Sign In
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
