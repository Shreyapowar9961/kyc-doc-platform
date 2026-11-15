// backend/routes/notifications.js
/**
 * In-App Notification Router
 * Implements applicant notification feed, unread counters, mark-as-read,
 * and Server-Sent Events (SSE) live streaming.
 * Strict applicant-level isolation: Staff cannot access other applicants' notifications.
 */

const express = require("express");
const jwt = require("jsonwebtoken");
const prisma = require("../lib/prisma");
const { authenticate } = require("../middleware/auth");
const { notificationEmitter } = require("../lib/notifications");
const { logAudit } = require("../lib/audit");

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || "local-test-jwt-secret-at-least-32-chars-long";

/**
 * GET /notifications
 * Retrieve applicant notifications with optional status filter and limit.
 */
router.get("/", authenticate, async (req, res, next) => {
  try {
    if (req.user.role !== "APPLICANT") {
      return res.status(403).json({ error: "Access denied. In-app notifications are restricted to applicants." });
    }

    const { status, limit = 50 } = req.query;
    const where = {
      userId: req.user.id,
      channel: "IN_APP",
      ...(status && { status }),
    };

    const [jobs, unreadCount] = await Promise.all([
      prisma.outboxJob.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: Math.min(parseInt(limit, 10) || 50, 100),
        select: {
          id: true,
          template: true,
          status: true,
          payload: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.outboxJob.count({
        where: {
          userId: req.user.id,
          channel: "IN_APP",
          status: "UNREAD",
        },
      }),
    ]);

    const notifications = jobs.map((j) => {
      const p = j.payload || {};
      return {
        id: j.id,
        template: j.template,
        title: p.title || j.template,
        message: p.message || "",
        applicationId: p.applicationId || null,
        link: p.link || (p.applicationId ? `/applications/${p.applicationId}` : null),
        status: j.status, // "UNREAD" | "READ"
        isRead: j.status === "READ",
        readAt: p.readAt || null,
        createdAt: j.createdAt,
      };
    });

    res.json({ notifications, unreadCount });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /notifications/unread-count
 * Lightweight unread badge count for navbar/bell.
 */
router.get("/unread-count", authenticate, async (req, res, next) => {
  try {
    if (req.user.role !== "APPLICANT") {
      return res.status(403).json({ error: "Access denied." });
    }

    const unreadCount = await prisma.outboxJob.count({
      where: {
        userId: req.user.id,
        channel: "IN_APP",
        status: "UNREAD",
      },
    });

    res.json({ unreadCount });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /notifications/:id/read
 * Mark a single in-app notification as read.
 */
router.patch("/:id/read", authenticate, async (req, res, next) => {
  try {
    if (req.user.role !== "APPLICANT") {
      return res.status(403).json({ error: "Access denied." });
    }

    const notif = await prisma.outboxJob.findFirst({
      where: {
        id: req.params.id,
        userId: req.user.id,
        channel: "IN_APP",
      },
    });

    if (!notif) {
      return res.status(404).json({ error: "Notification not found or access denied." });
    }

    const currentPayload = notif.payload || {};
    const updatedPayload = { ...currentPayload, isRead: true, readAt: new Date().toISOString() };

    const updated = await prisma.outboxJob.update({
      where: { id: notif.id },
      data: {
        status: "READ",
        payload: updatedPayload,
      },
    });

    await logAudit({
      userId: req.user.id,
      action: "NOTIFICATION_MARK_READ",
      details: { notificationId: notif.id },
    });

    res.json({
      success: true,
      notification: {
        id: updated.id,
        status: updated.status,
        isRead: true,
        readAt: updatedPayload.readAt,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /notifications/read-all
 * Mark all unread notifications as read for current applicant.
 */
router.patch("/read-all", authenticate, async (req, res, next) => {
  try {
    if (req.user.role !== "APPLICANT") {
      return res.status(403).json({ error: "Access denied." });
    }

    const result = await prisma.outboxJob.updateMany({
      where: {
        userId: req.user.id,
        channel: "IN_APP",
        status: "UNREAD",
      },
      data: {
        status: "READ",
      },
    });

    await logAudit({
      userId: req.user.id,
      action: "NOTIFICATIONS_MARK_ALL_READ",
      details: { markedCount: result.count },
    });

    res.json({ success: true, markedCount: result.count });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /notifications/stream
 * Real-time Server-Sent Events (SSE) stream for instant applicant notification delivery.
 * Supports Authorization header or query param token.
 */
router.get("/stream", async (req, res) => {
  let token = null;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.substring(7);
  } else if (req.query.token) {
    token = String(req.query.token);
  }

  if (!token) {
    return res.status(401).json({ error: "Missing authentication token" });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
  } catch (err) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  const userId = decoded.sub || decoded.userId || decoded.id;
  if (!userId) {
    return res.status(401).json({ error: "Invalid token payload" });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, tokenVersion: true },
  });

  if (!user || user.role !== "APPLICANT") {
    return res.status(403).json({ error: "Access denied. Notification stream is restricted to applicants." });
  }

  if (decoded.tokenVersion && user.tokenVersion !== decoded.tokenVersion) {
    return res.status(401).json({ error: "Session revoked. Please log in again." });
  }

  // Configure SSE headers
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (res.flushHeaders) res.flushHeaders();

  // Send initial state immediately
  try {
    const unreadCount = await prisma.outboxJob.count({
      where: { userId: user.id, channel: "IN_APP", status: "UNREAD" },
    });
    res.write(`data: ${JSON.stringify({ type: "INIT", unreadCount })}\n\n`);
  } catch (e) {
    // ignore
  }

  const onNotification = async (event) => {
    if (event.userId === user.id) {
      try {
        const count = await prisma.outboxJob.count({
          where: { userId: user.id, channel: "IN_APP", status: "UNREAD" },
        });
        res.write(
          `data: ${JSON.stringify({
            type: "NOTIFICATION",
            notification: event.notification,
            unreadCount: count,
          })}\n\n`
        );
      } catch (err) {
        // ignore
      }
    }
  };

  notificationEmitter.on("notification", onNotification);

  const heartbeat = setInterval(() => {
    res.write(": heartbeat\n\n");
  }, 25000);

  req.on("close", () => {
    clearInterval(heartbeat);
    notificationEmitter.off("notification", onNotification);
  });
});

module.exports = router;
