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

app.get("/", (req, res) => {
  res.send("PharmaDesk Backend Running 🚀");
});

const PORT = process.env.PORT || 5000;

async function startServer() {
  try {
    await sequelize.authenticate();
    console.log("Database Connected Successfully");
    await sequelize.sync();
    console.log("Database synced");
    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  } catch (err) {
    console.error("Database Connection Failed");
    console.error(err);
  }
}

if (require.main === module) {
  startServer();
}

module.exports = app;
