"use client";

import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  getNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  InAppNotification,
  getToken,
} from "../lib/api";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

function formatRelativeTime(dateStr: string): string {
  try {
    const date = new Date(dateStr);
    const now = new Date();
    const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);

    if (diffSec < 60) return "Just now";
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    if (diffSec < 172800) return "Yesterday";
    return date.toLocaleDateString("en-IN", { month: "short", day: "numeric" });
  } catch (e) {
    return dateStr;
  }
}

function getTemplateBadge(template: string) {
  switch (template) {
    case "APPLICATION_SUBMITTED":
      return { icon: "📄", bg: "bg-blue-50 text-blue-700 border-blue-200" };
    case "DOCUMENTS_UNDER_REVIEW":
      return { icon: "⏳", bg: "bg-amber-50 text-amber-700 border-amber-200" };
    case "ADDITIONAL_DOCUMENTS_REQUIRED":
      return { icon: "⚠️", bg: "bg-orange-50 text-orange-700 border-orange-200" };
    case "APPLICATION_RECOMMENDED":
    case "KYC_RECOMMENDED":
      return { icon: "✓", bg: "bg-emerald-50 text-emerald-700 border-emerald-200" };
    case "APPLICATION_APPROVED":
      return { icon: "★", bg: "bg-emerald-50 text-emerald-700 border-emerald-200" };
    case "APPLICATION_REJECTED":
    case "KYC_REVIEW_DECLINED":
      return { icon: "✕", bg: "bg-rose-50 text-rose-700 border-rose-200" };
    default:
      return { icon: "🔔", bg: "bg-slate-50 text-slate-700 border-slate-200" };
  }
}

export default function NotificationBell() {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<InAppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const fetchLatest = async () => {
    try {
      const data = await getNotifications(undefined, 8);
      setNotifications(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
    } catch (e) {
      // ignore unauthenticated or background errors
    }
  };

  useEffect(() => {
    fetchLatest();

    // Setup real-time Server-Sent Events (SSE)
    const token = getToken();
    let es: EventSource | null = null;

    if (token) {
      try {
        es = new EventSource(`${API_BASE_URL}/notifications/stream?token=${encodeURIComponent(token)}`);
        es.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (data.type === "INIT" || data.type === "NOTIFICATION") {
              if (typeof data.unreadCount === "number") {
                setUnreadCount(data.unreadCount);
              }
              fetchLatest();
            }
          } catch (err) {
            // ignore parse err
          }
        };
      } catch (err) {
        // SSE not supported or blocked
      }
    }

    // Lightweight 20s polling fallback
    const interval = setInterval(fetchLatest, 20000);

    return () => {
      clearInterval(interval);
      if (es) es.close();
    };
  }, []);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  const handleMarkAsRead = async (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      await markNotificationAsRead(id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, isRead: true, status: "READ" } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch (err) {
      console.error("Failed to mark as read", err);
    }
  };

  const handleMarkAllRead = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await markAllNotificationsAsRead();
      setNotifications((prev) =>
        prev.map((n) => ({ ...n, isRead: true, status: "READ" }))
      );
      setUnreadCount(0);
    } catch (err) {
      console.error("Failed to mark all read", err);
    }
  };

  const handleItemClick = async (notif: InAppNotification) => {
    if (!notif.isRead) {
      handleMarkAsRead(notif.id);
    }
    setIsOpen(false);
    if (notif.link) {
      router.push(notif.link);
    } else if (notif.applicationId) {
      router.push(`/applications/${notif.applicationId}`);
    }
  };

  return (
    <div className="relative inline-block" ref={dropdownRef}>
      {/* Bell Button */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="relative p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition focus:outline-none"
        aria-label="View notifications"
      >
        <svg
          className="w-5 h-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
          />
        </svg>

        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 flex items-center justify-center min-w-[18px] h-[18px] px-1 text-[10px] font-bold text-white bg-rose-500 rounded-full border-2 border-slate-900 shadow">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {/* Dropdown Menu */}
      {isOpen && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white rounded-xl shadow-2xl border border-slate-200 text-slate-800 z-50 overflow-hidden animate-in fade-in zoom-in-95 duration-100">
          {/* Header */}
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm text-slate-900">Notifications</span>
              {unreadCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-100 text-indigo-700 rounded-full">
                  {unreadCount} new
                </span>
              )}
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 transition"
              >
                Mark all read
              </button>
            )}
          </div>

          {/* Notification List */}
          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
            {notifications.length === 0 ? (
              <div className="py-10 text-center px-4">
                <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto text-xl mb-2">
                  🔔
                </div>
                <p className="text-sm font-semibold text-slate-700">No notifications yet</p>
                <p className="text-xs text-slate-500 mt-1">
                  You'll be notified here when your application status changes.
                </p>
              </div>
            ) : (
              notifications.map((notif) => {
                const badge = getTemplateBadge(notif.template);
                return (
                  <div
                    key={notif.id}
                    onClick={() => handleItemClick(notif)}
                    className={`px-4 py-3 flex items-start gap-3 hover:bg-slate-50 transition cursor-pointer ${
                      !notif.isRead ? "bg-indigo-50/40" : ""
                    }`}
                  >
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 border ${badge.bg}`}
                    >
                      {badge.icon}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        <p
                          className={`text-xs truncate ${
                            !notif.isRead ? "font-bold text-slate-900" : "font-medium text-slate-700"
                          }`}
                        >
                          {notif.title}
                        </p>
                        <span className="text-[10px] text-slate-400 shrink-0">
                          {formatRelativeTime(notif.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5 line-clamp-2 leading-relaxed">
                        {notif.message}
                      </p>
                      {notif.applicationId && (
                        <div className="mt-1 flex items-center gap-2">
                          <span className="text-[10px] font-mono text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-100">
                            Ref: {notif.applicationId.slice(-8)}
                          </span>
                        </div>
                      )}
                    </div>

                    {!notif.isRead && (
                      <button
                        type="button"
                        onClick={(e) => handleMarkAsRead(notif.id, e)}
                        title="Mark as read"
                        className="text-slate-400 hover:text-indigo-600 p-1 rounded transition shrink-0"
                      >
                        <span className="w-2 h-2 rounded-full bg-indigo-600 block"></span>
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Footer Link to Full Notification Center */}
          <div className="p-2.5 bg-slate-50 border-t border-slate-200 text-center">
            <Link
              href="/notifications"
              onClick={() => setIsOpen(false)}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 transition block py-1"
            >
              View all in Notification Center &rarr;
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
