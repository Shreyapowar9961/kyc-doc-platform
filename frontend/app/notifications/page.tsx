"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  getNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  InAppNotification,
  getCurrentUser,
} from "../../lib/api";

function formatRelativeTime(dateStr: string): string {
  try {
    const date = new Date(dateStr);
    const now = new Date();
    const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);

    if (diffSec < 60) return "Just now";
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)} minutes ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} hours ago`;
    if (diffSec < 172800) return "Yesterday";
    return date.toLocaleDateString("en-IN", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch (e) {
    return dateStr;
  }
}

function getNotificationBadge(template: string) {
  switch (template) {
    case "APPLICATION_SUBMITTED":
      return {
        label: "Submitted",
        icon: "📄",
        bg: "bg-blue-50 text-blue-700 border-blue-200",
        badgeBg: "bg-blue-100 text-blue-800",
      };
    case "DOCUMENTS_UNDER_REVIEW":
      return {
        label: "Under Review",
        icon: "⏳",
        bg: "bg-amber-50 text-amber-700 border-amber-200",
        badgeBg: "bg-amber-100 text-amber-800",
      };
    case "ADDITIONAL_DOCUMENTS_REQUIRED":
      return {
        label: "Action Required",
        icon: "⚠️",
        bg: "bg-orange-50 text-orange-700 border-orange-200",
        badgeBg: "bg-orange-100 text-orange-800",
      };
    case "APPLICATION_RECOMMENDED":
    case "KYC_RECOMMENDED":
      return {
        label: "Recommended",
        icon: "✓",
        bg: "bg-emerald-50 text-emerald-700 border-emerald-200",
        badgeBg: "bg-emerald-100 text-emerald-800",
      };
    case "APPLICATION_APPROVED":
      return {
        label: "Approved",
        icon: "★",
        bg: "bg-emerald-50 text-emerald-700 border-emerald-200",
        badgeBg: "bg-emerald-100 text-emerald-800",
      };
    case "APPLICATION_REJECTED":
    case "KYC_REVIEW_DECLINED":
      return {
        label: "Declined",
        icon: "✕",
        bg: "bg-rose-50 text-rose-700 border-rose-200",
        badgeBg: "bg-rose-100 text-rose-800",
      };
    default:
      return {
        label: "Update",
        icon: "🔔",
        bg: "bg-slate-50 text-slate-700 border-slate-200",
        badgeBg: "bg-slate-100 text-slate-800",
      };
  }
}

export default function NotificationCenterPage() {
  const router = useRouter();
  const [notifications, setNotifications] = useState<InAppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"ALL" | "UNREAD">("ALL");
  const [error, setError] = useState("");

  const loadNotifications = async () => {
    try {
      setLoading(true);
      const data = await getNotifications();
      setNotifications(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to load notifications");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const cur = getCurrentUser();
    if (!cur) {
      router.push("/login");
      return;
    }
    if (cur.role !== "APPLICANT") {
      router.push("/applications");
      return;
    }
    loadNotifications();
  }, []);

  const handleMarkAsRead = async (id: string) => {
    try {
      await markNotificationAsRead(id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, isRead: true, status: "READ" } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch (err) {
      console.error("Failed to mark notification as read", err);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await markAllNotificationsAsRead();
      setNotifications((prev) =>
        prev.map((n) => ({ ...n, isRead: true, status: "READ" }))
      );
      setUnreadCount(0);
    } catch (err) {
      console.error("Failed to mark all as read", err);
    }
  };

  const filtered = notifications.filter((n) => {
    if (activeTab === "UNREAD") return !n.isRead;
    return true;
  });

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Link
              href="/applications"
              className="text-xs font-semibold text-slate-500 hover:text-indigo-600 transition"
            >
              &larr; Applications
            </Link>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-3">
            <span>Notification Center</span>
            {unreadCount > 0 && (
              <span className="px-2.5 py-0.5 text-xs font-bold bg-rose-100 text-rose-700 rounded-full border border-rose-200">
                {unreadCount} Unread
              </span>
            )}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Real-time updates regarding your KYC document verifications and loan approval status.
          </p>
        </div>

        {unreadCount > 0 && (
          <button
            type="button"
            onClick={handleMarkAllRead}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow transition shrink-0"
          >
            <span>✓</span>
            <span>Mark All as Read ({unreadCount})</span>
          </button>
        )}
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200 mb-6 gap-6">
        <button
          type="button"
          onClick={() => setActiveTab("ALL")}
          className={`pb-3 text-xs font-bold transition border-b-2 ${
            activeTab === "ALL"
              ? "border-indigo-600 text-indigo-600"
              : "border-transparent text-slate-500 hover:text-slate-700"
          }`}
        >
          All ({notifications.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("UNREAD")}
          className={`pb-3 text-xs font-bold transition border-b-2 ${
            activeTab === "UNREAD"
              ? "border-indigo-600 text-indigo-600"
              : "border-transparent text-slate-500 hover:text-slate-700"
          }`}
        >
          Unread ({unreadCount})
        </button>
      </div>

      {/* Notifications List */}
      {loading ? (
        <div className="py-16 text-center text-slate-500 text-xs">
          <div className="w-8 h-8 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
          Loading notifications...
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-12 text-center shadow-sm">
          <div className="w-16 h-16 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto text-2xl mb-3">
            🔔
          </div>
          <h3 className="text-base font-bold text-slate-800">
            {activeTab === "UNREAD" ? "No unread notifications" : "No notifications yet"}
          </h3>
          <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto leading-relaxed">
            {activeTab === "UNREAD"
              ? "You're all caught up! You have reviewed all status notifications."
              : "When your loan applications and KYC documents undergo review, updates will appear here."}
          </p>
          <div className="mt-5">
            <Link
              href="/applications"
              className="inline-block px-4 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition shadow"
            >
              Back to Applications
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((notif) => {
            const badge = getNotificationBadge(notif.template);
            const targetUrl = notif.link || (notif.applicationId ? `/applications/${notif.applicationId}` : null);

            return (
              <div
                key={notif.id}
                className={`p-4 rounded-xl border transition shadow-sm bg-white ${
                  !notif.isRead
                    ? "border-indigo-300 ring-1 ring-indigo-100 bg-indigo-50/20"
                    : "border-slate-200 hover:border-slate-300"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center text-sm font-bold shrink-0 border ${badge.bg}`}
                    >
                      {badge.icon}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4
                          className={`text-sm ${
                            !notif.isRead ? "font-bold text-slate-900" : "font-semibold text-slate-800"
                          }`}
                        >
                          {notif.title}
                        </h4>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${badge.badgeBg}`}
                        >
                          {badge.label}
                        </span>
                        {!notif.isRead && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-600 border border-rose-200">
                            NEW
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                        {notif.message}
                      </p>

                      <div className="flex flex-wrap items-center gap-3 mt-3 text-xs">
                        <span className="text-[11px] text-slate-400">
                          {formatRelativeTime(notif.createdAt)}
                        </span>

                        {notif.applicationId && (
                          <span className="text-[11px] font-mono font-medium text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                            Application: {notif.applicationId}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-col sm:flex-row items-end sm:items-center gap-2 shrink-0">
                    {targetUrl && (
                      <Link
                        href={targetUrl}
                        onClick={() => {
                          if (!notif.isRead) handleMarkAsRead(notif.id);
                        }}
                        className="px-3 py-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50 rounded-lg transition border border-indigo-200"
                      >
                        View Details &rarr;
                      </Link>
                    )}

                    {!notif.isRead && (
                      <button
                        type="button"
                        onClick={() => handleMarkAsRead(notif.id)}
                        className="px-2.5 py-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition"
                        title="Mark as read"
                      >
                        Mark Read
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
