// backend/server.js
// KYC & Loan Document Platform — Express Server

require("./lib/dbGuard");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");

const authRouter = require("./routes/auth");
const applicationsRouter = require("./routes/applications");
const documentsRouter = require("./routes/documents");
const historyRouter = require("./routes/history");
const adminRouter = require("./routes/admin");
const notificationsRouter = require("./routes/notifications");
const policyRouter = require("./routes/policy");
const { startOutboxWorker, stopOutboxWorker } = require("./lib/notifications");

const app = express();
const PORT = process.env.PORT || 4000;

// ─── Security & Observability Middleware ────────────────────────────────────
app.use(helmet());

const corsOrigin = process.env.CORS_ORIGIN || "http://localhost:3000";
app.use(
  cors({
    origin: corsOrigin,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

if (process.env.NODE_ENV !== "test") {
  app.use(morgan("dev"));
}

app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: true, limit: "15mb" }));

// ─── Mandatory Security Fix S3: No static public /uploads route ─────────────
// Direct downloads without token authentication are completely disabled.
// All file access streams through authenticated route: GET /documents/:id/file

// ─── Route Registration ─────────────────────────────────────────────────────
app.use("/auth", authRouter);
app.use("/applications", applicationsRouter);
app.use("/documents", documentsRouter);
app.use("/history", historyRouter);
app.use("/admin", adminRouter);
app.use("/notifications", notificationsRouter);
app.use("/policy", policyRouter);

// Health check endpoint (public)
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    version: "2.0.0",
    databaseConnected: Boolean(process.env.DATABASE_URL),
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: `Route ${req.method} ${req.path} not found` });
});

// Global error handler (never leaks server stack traces in production)
app.use((err, req, res, next) => {
  let status = err.status || 500;
  let message = err.message || "Internal server error";

  // Handle Multer file limit errors (F4)
  if (err.name === "MulterError" || err.code === "LIMIT_FILE_SIZE") {
    if (err.code === "LIMIT_FILE_SIZE") {
      status = 413;
      message = "File too large. Maximum allowed file size exceeded.";
    } else {
      status = 400;
    }
  }

  console.error("❌ API Error:", err.message);
  res.status(status).json({
    error: message,
    ...(err.details && { details: err.details }),
    ...(process.env.NODE_ENV === "development" && { stack: err.stack }),
  });
});

// ─── Start server & Outbox Poller ───────────────────────────────────────────
if (process.env.NODE_ENV !== "test") {
  const server = app.listen(PORT, () => {
    console.log(`\n🚀 KYC & Loan Platform API running on port ${PORT}`);
    // Mandatory Security Fix S9: Startup log prints boolean only, NEVER DATABASE_URL
    console.log(`🗄️  Database configured: ${Boolean(process.env.DATABASE_URL)}`);
    console.log(`🔒 Static public file uploads route: DISABLED (Authenticated streaming active)\n`);
  });

  // Start background outbox polling worker
  const pollInterval = parseInt(process.env.OUTBOX_POLL_INTERVAL_MS || "30000", 10);
  startOutboxWorker(pollInterval);

  // Graceful shutdown handling
  const gracefulShutdown = async (signal) => {
    console.log(`\nReceived ${signal}. Gracefully stopping outbox worker and closing server...`);
    await stopOutboxWorker();
    server.close(() => {
      console.log("HTTP server closed.");
      process.exit(0);
    });
  };

  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
}

module.exports = app;
