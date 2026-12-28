const express = require("express");
const sequelize = require("../config/database");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { authenticator } = require("otplib");
const { validate, registerPharmacySchema } = require("../utils/validation");
const pharmacistManagementService = require("../services/pharmacistManagementService");
const pharmacyRegistrationService = require("../services/pharmacyRegistrationService");

const router = express.Router();

const COOKIE_NAME = "genpharma_admin_session";
const loginFailures = new Map();

function getAdminJwtSecret() {
  const secret = process.env.ADMIN_JWT_SECRET;
  return typeof secret === "string" && secret.trim() ? secret : null;
}

function respondAdminAuthNotConfigured(res) {
  console.error("[admin-auth] Required Render environment variable ADMIN_JWT_SECRET is missing.");
  return res.status(503).json({
    message: "Admin authentication is not configured. Set ADMIN_JWT_SECRET on the Render backend service.",
  });
}

function getCookie(req, name) {
  const cookie = (req.headers.cookie || "")
    .split(";")
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${name}=`));
  return cookie ? decodeURIComponent(cookie.slice(name.length + 1)) : null;
}

function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === "production" || process.env.ADMIN_COOKIE_SECURE === "true";
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/api/admin; Max-Age=${8 * 60 * 60}; SameSite=${secure ? "None" : "Lax"}${secure ? "; Secure" : ""}`
  );
}

function clearSessionCookie(res) {
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=; HttpOnly; Path=/api/admin; Max-Age=0; SameSite=Lax`
  );
}

function requireSuperAdmin(req, res, next) {
  const jwtSecret = getAdminJwtSecret();
  if (!jwtSecret) {
    return respondAdminAuthNotConfigured(res);
  }

  const token =
    getCookie(req, COOKIE_NAME) ||
    (req.headers.authorization || "").replace(/^Bearer\s+/i, "");

  if (!token) {
    return res.status(401).json({ message: "Authentication required" });
  }

  try {
    const payload = jwt.verify(token, jwtSecret);
    if (payload.kind !== "super_admin" || payload.role !== "SuperAdmin") {
      return res.status(403).json({ message: "Forbidden" });
    }
    req.admin = payload;
    next();
  } catch {
    return res.status(401).json({ message: "Invalid or expired session" });
  }
}

async function audit(action, adminId, adminName, targetType, targetId, details) {
  await sequelize.query(
    `INSERT INTO super_admin_audit_logs
      (action, acting_admin_id, acting_admin_name, target_type, target_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NOW())`,
    { replacements: [action, adminId, adminName, targetType, targetId, details ? JSON.stringify(details) : null] }
  );
}

router.post("/auth/login", async (req, res) => {
  const jwtSecret = getAdminJwtSecret();
  if (!jwtSecret) {
    return respondAdminAuthNotConfigured(res);
  }

  const username = typeof req.body?.username === "string" ? req.body.username.trim().toLowerCase() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const now = Date.now();
  const key = `${req.ip}:${username}`;
  const failure = loginFailures.get(key);

  if (failure && failure.lockedUntil > now) {
    await audit("ADMIN_LOGIN_FAILED", null, username, "admin", null, { reason: "locked" }).catch(() => {});
    return res.status(429).json({ message: "Too many attempts. Please try again later." });
  }
  if (failure && failure.lockedUntil <= now) loginFailures.delete(key);

  try {
    const [rows] = await sequelize.query(
      `SELECT * FROM public.super_admins WHERE lower(username) = ? AND is_active = true`,
      { replacements: [username] }
    );
    const admin = rows[0];
    const valid = admin && await bcrypt.compare(password, admin.password_hash);

    if (!valid) {
      const next = loginFailures.get(key) || { count: 0, lockedUntil: 0 };
      next.count += 1;
      if (next.count >= 5) next.lockedUntil = now + 15 * 60 * 1000;
      loginFailures.set(key, next);
      await audit("ADMIN_LOGIN_FAILED", null, username, "admin", null, { reason: "invalid_credentials" }).catch(() => {});
      return res.status(401).json({ message: "Invalid credentials" });
    }

    if (admin.mfa_enabled) {
      const code = typeof req.body?.mfa_code === "string" ? req.body.mfa_code.trim() : "";
      if (!code) {
        return res.status(401).json({ message: "MFA code required", mfa_required: true });
      }
      if (!code || !admin.mfa_secret_encrypted ||
          !authenticator.check(code, admin.mfa_secret_encrypted)) {
        await audit("ADMIN_MFA_FAILED", admin.super_admin_id, admin.username, "admin", admin.super_admin_id, {}).catch(() => {});
        return res.status(401).json({ message: "Invalid credentials" });
      }
    }

    loginFailures.delete(key);
    await sequelize.query(
      `UPDATE public.super_admins SET last_login_at = NOW(), failed_login_attempts = 0 WHERE super_admin_id = ?`,
      { replacements: [admin.super_admin_id] }
    );

    const token = jwt.sign(
      {
        kind: "super_admin",
        role: "SuperAdmin",
        adminId: admin.super_admin_id,
        username: admin.username,
      },
      jwtSecret,
      { expiresIn: "8h", issuer: "genpharma-admin" }
    );
    setSessionCookie(res, token);
    await audit("ADMIN_LOGIN_SUCCESS", admin.super_admin_id, admin.username, "admin", admin.super_admin_id, { ip: req.ip }).catch(() => {});
    return res.json({
      admin: {
        id: admin.super_admin_id,
        username: admin.username,
        displayName: admin.display_name,
        role: "SuperAdmin",
      },
    });
  } catch (error) {
    console.error("Admin login error:", error);
    return res.status(401).json({ message: "Invalid credentials" });
  }
});

router.get("/auth/me", requireSuperAdmin, (req, res) => {
  res.json({
    admin: {
      id: req.admin.adminId,
      username: req.admin.username,
      role: "SuperAdmin",
    },
  });
});

router.post("/auth/logout", requireSuperAdmin, async (req, res) => {
  await audit("ADMIN_LOGOUT", req.admin.adminId, req.admin.username, "admin", req.admin.adminId, {}).catch(() => {});
  clearSessionCookie(res);
  res.json({ message: "Logged out" });
});

router.get("/dashboard/overview", requireSuperAdmin, async (req, res) => {
  try {
    const [results] = await sequelize.query(`
      SELECT
        (SELECT COUNT(*) FROM pharmacies) AS total_pharmacies,
        (SELECT COUNT(*) FROM pharmacies WHERE is_active = true) AS active_pharmacies,
        (SELECT COUNT(*) FROM pharmacies WHERE is_active = false) AS suspended_pharmacies,
        (SELECT COUNT(*) FROM users) AS total_users,
        (SELECT COUNT(*) FROM invoices) AS total_invoices
    `);
    res.json(results[0]);
  } catch {
    res.status(503).json({ message: "Platform overview is unavailable until the admin migration is applied." });
  }
});

router.get("/pharmacies", requireSuperAdmin, async (req, res) => {
  const search = `%${String(req.query.search || "").replace(/[%_]/g, "")}%`;
  const status = String(req.query.status || "all");
  try {
    const replacements = [search];
    let statusClause = "";
    if (status === "active") statusClause = "AND p.is_active = true";
    if (status === "suspended") statusClause = "AND p.is_active = false";
    const [rows] = await sequelize.query(
      `SELECT p.*,
              (SELECT COUNT(*)::int FROM users count_user
               WHERE count_user.pharmacy_id = p.pharmacy_id) AS user_count,
              account.user_id, account.username, account.role,
              account.is_active AS user_is_active,
              account.license_number, account.license_expiry_date,
              CASE
                WHEN (SELECT COUNT(*) FROM users duplicate_user
                      WHERE duplicate_user.pharmacy_id = p.pharmacy_id) > 1 THEN 'Multiple accounts'
                WHEN p.is_active = false THEN 'Suspended'
                WHEN account.is_active = false THEN 'Inactive'
                WHEN account.user_id IS NULL THEN 'No account'
                ELSE 'Active'
              END AS account_status
       FROM pharmacies p
       LEFT JOIN LATERAL (
         SELECT u.user_id, u.username, u.role, u.is_active,
                u.license_number, u.license_expiry_date
         FROM users u
         WHERE u.pharmacy_id = p.pharmacy_id
         ORDER BY u.user_id
         LIMIT 1
       ) account ON true
       WHERE (p.pharmacy_name ILIKE ? OR p.owner_name ILIKE ? OR p.email ILIKE ?)
       ${statusClause}
       ORDER BY p.created_at DESC`,
      { replacements: [search, search, search] }
    );
    res.json({ pharmacies: rows });
  } catch {
    res.status(503).json({ message: "Pharmacy management is unavailable until the admin migration is applied." });
  }
});

router.get("/pharmacies/:id", requireSuperAdmin, async (req, res) => {
  const pharmacyId = Number(req.params.id);
  if (!Number.isInteger(pharmacyId) || pharmacyId < 1) {
    return res.status(400).json({ message: "Invalid pharmacy ID." });
  }
  try {
    const [rows] = await sequelize.query(
      `SELECT p.*,
              (SELECT COUNT(*)::int FROM users count_user
               WHERE count_user.pharmacy_id = p.pharmacy_id) AS user_count,
              account.user_id, account.username, account.role,
              account.is_active AS user_is_active, account.license_number,
              account.license_expiry_date,
              CASE
                WHEN (SELECT COUNT(*) FROM users duplicate_user
                      WHERE duplicate_user.pharmacy_id = p.pharmacy_id) > 1 THEN 'Multiple accounts'
                WHEN p.is_active = false THEN 'Suspended'
                WHEN account.user_id IS NULL THEN 'No account'
                WHEN account.is_active = false THEN 'Inactive'
                ELSE 'Active'
              END AS account_status
       FROM pharmacies p
       LEFT JOIN LATERAL (
         SELECT u.user_id, u.username, u.role, u.is_active,
                u.license_number, u.license_expiry_date
         FROM users u
         WHERE u.pharmacy_id = p.pharmacy_id
         ORDER BY u.user_id
         LIMIT 1
       ) account ON true
       WHERE p.pharmacy_id = ?`,
      { replacements: [pharmacyId] }
    );
    if (!rows.length) return res.status(404).json({ message: "Pharmacy not found." });
    res.json({ pharmacy: rows[0] });
  } catch {
    res.status(503).json({ message: "Pharmacy details are unavailable until the admin migration is applied." });
  }
});

router.post(
  "/pharmacies",
  requireSuperAdmin,
  validate(registerPharmacySchema),
  async (req, res) => {
    try {
      const result = await pharmacyRegistrationService.registerPharmacyWithAccount(req.body);
      await audit(
        "PHARMACY_REGISTERED",
        req.admin.adminId,
        req.admin.username,
        "pharmacy",
        result.pharmacy.pharmacy_id,
        { username: result.account.username }
      ).catch(() => console.error("[admin-pharmacy] Audit logging failed."));
      res.status(201).json({ message: "Pharmacy and account registered.", ...result });
    } catch (error) {
      const status = error.statusCode || (error.original?.code === "23505" ? 409 : 503);
      const message = status === 409
        ? "Username already exists, or this pharmacy already has an account."
        : status === 503
          ? "Pharmacy registration is unavailable until the required database migrations are applied."
          : error.message;
      res.status(status).json({ message });
    }
  }
);

router.patch("/pharmacies/:id/status", requireSuperAdmin, async (req, res) => {
  const pharmacyId = Number(req.params.id);
  const isActive = req.body?.is_active;
  if (!Number.isInteger(pharmacyId) || pharmacyId < 1) {
    return res.status(400).json({ message: "Invalid pharmacy ID." });
  }
  if (typeof isActive !== "boolean") return res.status(400).json({ message: "is_active must be a boolean" });
  try {
    const [rows] = await sequelize.query(
      `UPDATE pharmacies
       SET is_active = ?, suspended_at = CASE WHEN ? THEN NULL ELSE NOW() END
       WHERE pharmacy_id = ?
       RETURNING pharmacy_id`,
      { replacements: [isActive, isActive, pharmacyId] }
    );
    if (!rows.length) return res.status(404).json({ message: "Pharmacy not found." });
    await audit(
      isActive ? "PHARMACY_ACTIVATED" : "PHARMACY_SUSPENDED",
      req.admin.adminId,
      req.admin.username,
      "pharmacy",
      pharmacyId,
      { is_active: isActive }
    );
    res.json({ message: isActive ? "Pharmacy activated" : "Pharmacy suspended" });
  } catch (error) {
    res.status(503).json({ message: "Unable to update pharmacy status." });
  }
});

router.get("/users", requireSuperAdmin, async (req, res) => {
  try {
    const [rows] = await sequelize.query(
      `SELECT u.user_id, u.username, u.email, u.role, u.is_active, u.pharmacy_id,
              p.pharmacy_name
       FROM users u
       JOIN pharmacies p ON p.pharmacy_id = u.pharmacy_id
       ORDER BY u.username`
    );
    res.json({ users: rows });
  } catch {
    res.status(503).json({ message: "User management is unavailable until the admin migration is applied." });
  }
});

router.patch("/users/:id/status", requireSuperAdmin, async (req, res) => {
  const isActive = req.body?.is_active;
  if (typeof isActive !== "boolean") return res.status(400).json({ message: "is_active must be a boolean" });
  await sequelize.query(`UPDATE users SET is_active = ? WHERE user_id = ?`, {
    replacements: [isActive, req.params.id],
  });
  await audit(
    isActive ? "USER_ACTIVATED" : "USER_DEACTIVATED",
    req.admin.adminId,
    req.admin.username,
    "user",
    req.params.id,
    { is_active: isActive }
  );
  res.json({ message: isActive ? "User activated" : "User deactivated" });
});

router.get("/pharmacists", requireSuperAdmin, async (req, res) => {
  try {
    const pharmacists = await pharmacistManagementService.listPharmacists();
    res.json({ pharmacists });
  } catch {
    res.status(503).json({ message: "Pharmacist management is unavailable until its database migration is applied." });
  }
});

router.get("/pharmacists/:id", requireSuperAdmin, async (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId) || userId < 1) {
    return res.status(400).json({ message: "Invalid pharmacist ID." });
  }
  try {
    const pharmacist = await pharmacistManagementService.getPharmacist(userId);
    if (!pharmacist) return res.status(404).json({ message: "Pharmacist not found." });
    res.json({ pharmacist });
  } catch {
    res.status(503).json({ message: "Pharmacist management is unavailable until its database migration is applied." });
  }
});

router.post("/pharmacists", requireSuperAdmin, (_req, res) => {
  res.status(410).json({
    message: "Pharmacists can no longer be added to existing pharmacies. Register a pharmacy with its account using POST /api/admin/pharmacies.",
  });
});

router.get("/audit-logs", requireSuperAdmin, async (req, res) => {
  try {
    const [rows] = await sequelize.query(
      `SELECT * FROM super_admin_audit_logs ORDER BY created_at DESC LIMIT 200`
    );
    res.json({ logs: rows });
  } catch {
    res.status(503).json({ message: "Audit logs are unavailable until the admin migration is applied." });
  }
});

router.get("/reports", requireSuperAdmin, async (req, res) => {
  try {
    const [registration] = await sequelize.query(
      `SELECT DATE_TRUNC('month', created_at) AS month, COUNT(*)::int AS count
       FROM pharmacies GROUP BY 1 ORDER BY 1 DESC LIMIT 12`
    );
    const [activity] = await sequelize.query(
      `SELECT COUNT(*)::int AS active_pharmacies FROM pharmacies WHERE is_active = true`
    );
    const [growth] = await sequelize.query(
      `SELECT DATE_TRUNC('month', created_at) AS month, COUNT(*)::int AS count
       FROM users GROUP BY 1 ORDER BY 1 DESC LIMIT 12`
    );
    const [invoices] = await sequelize.query(
      `SELECT COUNT(*)::int AS total_invoices FROM invoices`
    );
    res.json({ registration, userGrowth: growth, activity: activity[0], invoices: invoices[0] });
  } catch {
    res.status(503).json({ message: "Reports are unavailable until the admin migration is applied." });
  }
});

router.get("/settings", requireSuperAdmin, async (req, res) => {
  try {
    const [rows] = await sequelize.query(`SELECT setting_key, setting_value FROM platform_settings`);
    res.json({ settings: Object.fromEntries(rows.map((row) => [row.setting_key, row.setting_value])) });
  } catch {
    res.status(503).json({ message: "Platform settings are unavailable until the admin migration is applied." });
  }
});

router.put("/settings", requireSuperAdmin, async (req, res) => {
  const allowed = ["platform_name", "support_email", "maintenance_mode"];
  const entries = Object.entries(req.body || {}).filter(([key]) => allowed.includes(key));
  for (const [key, value] of entries) {
    await sequelize.query(
      `INSERT INTO platform_settings (setting_key, setting_value, updated_at)
       VALUES (?, ?, NOW())
       ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = NOW()`,
      { replacements: [key, String(value)] }
    );
  }
  await audit("SYSTEM_SETTINGS_UPDATED", req.admin.adminId, req.admin.username, "settings", null, { keys: entries.map(([key]) => key) });
  res.json({ message: "Settings saved" });
});

router.get("/subscriptions", requireSuperAdmin, async (req, res) => {
  try {
    const [rows] = await sequelize.query(
      `SELECT s.*, p.pharmacy_name
       FROM pharmacy_subscriptions s
       JOIN pharmacies p ON p.pharmacy_id = s.pharmacy_id
       ORDER BY s.created_at DESC`
    );
    res.json({ subscriptions: rows });
  } catch {
    res.json({ subscriptions: [] });
  }
});

module.exports = router;
