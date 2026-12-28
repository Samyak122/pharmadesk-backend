const express = require("express");
const cors = require("cors");
require("dotenv").config();

const sequelize = require("./config/database");
const medicineRoutes = require("./routes/medicineRoutes");
const inventoryRoutes = require("./routes/inventoryRoutes");
const purchaseRoutes = require("./routes/purchaseRoutes");
const ocrRoutes = require("./routes/supplierInvoiceRoutes");
const customerRoutes = require("./routes/customerRoutes");
const billingRoutes = require("./routes/billingRoutes");
const dashboardRoutes = require("./routes/dashboardRoutes");
const reportRoutes = require("./routes/reportRoutes");
const settingsRoutes = require("./routes/settingsRoutes");
const authRoutes = require("./routes/authRoutes");
const contactRoutes = require("./routes/contactRoutes");
const adminRoutes = require("./routes/adminRoutes");

const Medicine = require("./models/Medicine");
const Inventory = require("./models/Inventory");
const Supplier = require("./models/Supplier");
const Purchase = require("./models/Purchase");
const PurchaseItem = require("./models/PurchaseItem");
const Customer = require("./models/Customer");
const Invoice = require("./models/Invoice");
const InvoiceItem = require("./models/InvoiceItem");
const User = require("./models/User");
const Pharmacy = require("./models/Pharmacy");
const PharmacySetting = require("./models/PharmacySetting");
require("./models/InventoryAdjustmentHistory");

const { authenticateToken, authorizeRoles } = require("./middleware/authMiddleware");

const app = express();

app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, false);
    const allowed = (process.env.ADMIN_FRONTEND_URL || "https://genpharma.vercel.app")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    if (allowed.includes(origin) || process.env.NODE_ENV !== "production") return callback(null, origin);
    return callback(new Error("Origin not allowed"));
  },
  credentials: true,
}));
app.use(express.json());
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});

app.use("/api/auth", authRoutes);
app.use("/api/contact", contactRoutes);
app.use("/api/medicines", medicineRoutes);
app.use("/api/inventory", authenticateToken, inventoryRoutes);
app.use("/api/purchases", authenticateToken, purchaseRoutes);
app.use("/api/ocr", ocrRoutes);
app.use("/api/customers", authenticateToken, customerRoutes);
app.use("/api/billing", authenticateToken, billingRoutes);
app.use("/api/dashboard", authenticateToken, dashboardRoutes);
app.use("/api/reports", authenticateToken, reportRoutes);
app.use("/api/settings", authenticateToken, settingsRoutes);
app.use("/api/admin", adminRoutes);

app.get("/debug/admin-routes", (req, res) => {
  const routes = adminRoutes.stack
    .filter((layer) => layer.route)
    .map((layer) => {
      const methods = Object.entries(layer.route.methods)
        .filter(([, enabled]) => enabled)
        .map(([method]) => method === "_all" ? "ALL" : method.toUpperCase())
        .sort();
      return { path: layer.route.path, methods };
    });

  res.setHeader("Cache-Control", "no-store");
  res.json({ routes });
});

app.get("/", (req, res) => {
  res.send("PharmaDesk Backend Running 🚀");
});

const PORT = process.env.PORT || 5000;
const HOST = "0.0.0.0";

function getSafeErrorCode(error) {
  const cause = error?.original || error?.parent || error;
  return cause?.code || error?.name || "UNKNOWN";
}

async function reportStartupFailure(phase, error) {
  console.error(`[startup] ${phase} failed (${getSafeErrorCode(error)}).`);
  try {
    await sequelize.close();
  } catch (closeError) {
    console.error(`[startup] Database cleanup failed (${getSafeErrorCode(closeError)}).`);
  }
  process.exitCode = 1;
}

function listen(port) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, HOST, () => resolve(server));
    server.once("error", reject);
  });
}

async function startServer(port = PORT) {
  console.log("[startup] Authenticating database connection.");
  try {
    await sequelize.authenticate();
  } catch (err) {
    await reportStartupFailure("Database authentication", err);
    return null;
  }

  console.log("[startup] Database authentication succeeded.");

  try {
    const server = await listen(port);
    console.log(`[startup] Listening on ${HOST}:${server.address().port}.`);
    return server;
  } catch (err) {
    await reportStartupFailure("HTTP listener", err);
    return null;
  }
}

if (require.main === module) {
  startServer();
}

module.exports = app;
module.exports.startServer = startServer;
