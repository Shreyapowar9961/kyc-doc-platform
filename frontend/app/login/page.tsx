"use client";

import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { login, loginWithPin, setToken } from "../../lib/api";

type LoginPortal = "APPLICANT" | "STAFF";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const registered = searchParams.get("registered");
  const registeredEmail = searchParams.get("email");

  // Portal State
  const [portal, setPortal] = useState<LoginPortal>("APPLICANT");

  // Applicant PIN State
  const [identifier, setIdentifier] = useState("");
  const [pin, setPin] = useState("");
  const [lockoutCountdown, setLockoutCountdown] = useState(0);

  // Staff Credentials State
  const [staffEmail, setStaffEmail] = useState("");
  const [staffPassword, setStaffPassword] = useState("");

  // Common Feedback State
  const [error, setError] = useState("");
  const [infoMessage, setInfoMessage] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (registeredEmail) {
      setIdentifier(registeredEmail);
      setPortal("APPLICANT");
    }
  }, [registeredEmail]);

  // Lockout Countdown Timer
  useEffect(() => {
    if (lockoutCountdown <= 0) return;
    const interval = setInterval(() => {
      setLockoutCountdown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [lockoutCountdown]);

  const handlePortalSwitch = (newPortal: LoginPortal) => {
    setPortal(newPortal);
    setError("");
    setInfoMessage("");
  };

  // ─── 1. Applicant: PIN Authentication Submit ────────────────────────────────
  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockoutCountdown > 0) return;

    setError("");
    setInfoMessage("");
    setLoading(true);

    try {
      const data = await loginWithPin(identifier.trim(), pin.trim());

      if (data.requirePinChange) {
        setInfoMessage("A temporary PIN is active. Please establish your personal PIN now.");
        router.push("/pin/change");
        return;
      }

      router.push("/applications");
    } catch (err: any) {
      const resp = err.response?.data;
      const status = err.response?.status;

      if (status === 423 || resp?.code === "ACCOUNT_LOCKED") {
        const retry = resp?.retryAfter || 900;
        setLockoutCountdown(retry);
        setError(`Account is temporarily locked due to consecutive failed attempts. Please retry in ${retry} seconds.`);
      } else if (resp?.code === "ACCOUNT_NOT_ACTIVATED") {
        setError("Your account is not activated. Please check your email for the activation link or visit the activation page.");
      } else if (resp?.remainingAttempts !== undefined) {
        setError(`Invalid credentials. ${resp.remainingAttempts} attempt(s) remaining before a 15-minute account lockout.`);
      } else {
        setError(resp?.error || "Authentication failed. Please verify your identifier and PIN.");
      }
    } finally {
      setLoading(false);
    }
  };

  // ─── 2. Staff: Direct Email + Password Submit ───────────────────────────────
  const handleStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setInfoMessage("");
    setLoading(true);

    try {
      const data = await login(staffEmail.trim(), staffPassword);
      const verifiedRole = data.user.role;

      if (verifiedRole === "APPLICANT") {
        setToken(null);
        setError("Access Denied: Applicant accounts cannot access the Staff Portal. Please use Applicant Login.");
        setLoading(false);
        return;
      }

      if (verifiedRole === "ADMIN") {
        router.push("/admin/users");
      } else if (verifiedRole === "AUDITOR") {
        router.push("/admin/audit");
      } else if (["OFFICER", "MANAGER", "FRAUD_ANALYST"].includes(verifiedRole)) {
        router.push("/officer");
      } else {
        router.push("/applications");
      }
    } catch (err: any) {
      const resp = err.response?.data;
      setError(resp?.error || "Invalid staff email or password. Please verify your credentials.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[85vh] flex items-center justify-center px-4 py-8">
      <div className="max-w-md w-full bg-white p-8 rounded-2xl shadow-xl border border-slate-200">
        {/* Brand Header */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-slate-900 text-white mb-3 font-black text-xl shadow-md">
            K
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">KYC &amp; Loan Platform</h1>
          <p className="text-sm text-slate-500 mt-1">
            Enterprise document verification and identity compliance
          </p>
        </div>

        {/* Portal Selector Tabs (Applicant vs Staff) */}
        <div className="flex border border-slate-200 rounded-xl p-1 bg-slate-50 mb-6">
          <button
            type="button"
            onClick={() => handlePortalSwitch("APPLICANT")}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
              portal === "APPLICANT"
                ? "bg-white text-indigo-700 shadow-sm border border-slate-200"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Applicant Login
          </button>
          <button
            type="button"
            onClick={() => handlePortalSwitch("STAFF")}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
              portal === "STAFF"
                ? "bg-white text-slate-900 shadow-sm border border-slate-200"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Staff &amp; Officer Login
          </button>
        </div>

        {/* Informational Message Banner */}
        {infoMessage && (
          <div className="mb-4 p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs flex items-center gap-2">
            <span className="font-bold">•</span>
            <span>{infoMessage}</span>
          </div>
        )}

        {/* Registration Success Banner */}
        {registered && (
          <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
            <span className="font-bold">✓</span>
            <span>Registration successful! Please sign in below.</span>
          </div>
        )}

        {/* Lockout Countdown Alert */}
        {lockoutCountdown > 0 && (
          <div className="mb-4 p-3.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs font-medium space-y-1">
            <div className="flex items-center gap-2 font-bold">
              <span>⚠️</span>
              <span>Account Temporarily Locked</span>
            </div>
            <p>
              Too many failed login attempts. Retry allowed in{" "}
              <span className="font-mono font-bold text-amber-950">{lockoutCountdown}</span> seconds.
            </p>
          </div>
        )}

        {/* Error Alert */}
        {error && (
          <div className="mb-5 p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium leading-relaxed">
            {error}
          </div>
        )}

        {/* ─── APPLICANT PORTAL: PIN Authentication Form ───────────────────── */}
        {portal === "APPLICANT" && (
          <form onSubmit={handlePinSubmit} className="space-y-4">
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
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider">
                  Security PIN
                </label>
                <Link
                  href="/pin/forgot"
                  className="text-[11px] text-indigo-600 font-semibold hover:underline"
                >
                  Forgot PIN?
                </Link>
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
              <p className="text-[11px] text-slate-400 mt-1">
                Enter your 8–12 digit security PIN or temporary PIN issued by an officer.
              </p>
            </div>

            <button
              type="submit"
              disabled={loading || lockoutCountdown > 0}
              className="w-full py-3 px-4 rounded-lg font-semibold text-sm bg-indigo-600 hover:bg-indigo-700 text-white transition shadow disabled:opacity-50 mt-2"
            >
              {loading
                ? "Authenticating..."
                : lockoutCountdown > 0
                ? `Locked (${lockoutCountdown}s)`
                : "Sign In with PIN"}
            </button>

            <div className="text-center pt-2">
              <Link href="/activate" className="text-xs text-slate-500 hover:text-indigo-600 hover:underline">
                Received an activation email? Activate your account here →
              </Link>
            </div>
          </form>
        )}

        {/* ─── STAFF PORTAL: Direct Email & Password Form ─────────────────── */}
        {portal === "STAFF" && (
          <form onSubmit={handleStaffSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Staff Email Address
              </label>
              <input
                type="email"
                required
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                placeholder="officer@bank.local"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-slate-800 focus:border-slate-800 text-sm outline-none transition"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Password
              </label>
              <input
                type="password"
                required
                value={staffPassword}
                onChange={(e) => setStaffPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-slate-800 focus:border-slate-800 text-sm outline-none transition"
              />
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-500 leading-relaxed">
              <span className="font-semibold text-slate-700 block mb-0.5">Authorized Personnel Only:</span>
              Includes Loan Officers, Branch Managers, Fraud Analysts, Auditors, and Platform Administrators. Direct password authentication.
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 rounded-lg font-semibold text-sm bg-slate-900 hover:bg-slate-800 text-white transition shadow disabled:opacity-50 mt-2"
            >
              {loading ? "Authenticating..." : "Sign In to Staff Portal"}
            </button>
          </form>
        )}

        {/* Footer Area: Registration Link ONLY for Applicant */}
        {portal === "APPLICANT" ? (
          <div className="mt-6 pt-5 border-t border-slate-100 text-center text-xs text-slate-500">
            <span>Need an applicant account? </span>
            <Link href="/register" className="text-indigo-600 font-semibold hover:underline">
              Register with PIN →
            </Link>
          </div>
        ) : (
          <div className="mt-6 pt-5 border-t border-slate-100 text-center text-[11px] text-slate-400">
            Staff registration is disabled. Accounts are provisioned by an administrator.
          </div>
        )}
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-900 flex items-center justify-center text-slate-400">Loading...</div>}>
      <LoginForm />
    </Suspense>
  );
}
