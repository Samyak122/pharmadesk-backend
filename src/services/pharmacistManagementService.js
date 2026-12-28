const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const sequelize = require("../config/database");

const SAFE_PHARMACIST_COLUMNS = `
  u.user_id, u.full_name, u.username, u.email, u.phone, u.role,
  u.pharmacy_id, p.pharmacy_name, u.is_active, u.created_at,
  u.must_change_password`;

function createManagementError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function getPharmacist(userId, database = sequelize) {
  const [rows] = await database.query(
    `SELECT ${SAFE_PHARMACIST_COLUMNS}
     FROM users u
     JOIN pharmacies p ON p.pharmacy_id = u.pharmacy_id
     WHERE u.user_id = ? AND u.role = 'Pharmacist'`,
    { replacements: [userId] }
  );
  return rows[0] || null;
}

async function listPharmacists(database = sequelize) {
  const [rows] = await database.query(
    `SELECT ${SAFE_PHARMACIST_COLUMNS}
     FROM users u
     JOIN pharmacies p ON p.pharmacy_id = u.pharmacy_id
     WHERE u.role = 'Pharmacist'
     ORDER BY u.created_at DESC NULLS LAST, u.username`
  );
  return rows;
}

async function ensureUsernameAvailable(username, database = sequelize, exceptUserId = null) {
  const [adminRows] = await database.query(
    `SELECT super_admin_id
     FROM public.super_admins
     WHERE lower(username) = lower(?)
     LIMIT 1`,
    { replacements: [username] }
  );
  if (adminRows.length) {
    throw createManagementError("That username belongs to a Super Admin and cannot be used for a pharmacist.", 409);
  }

  const replacements = exceptUserId === null ? [username] : [username, exceptUserId];
  const exceptClause = exceptUserId === null ? "" : "AND user_id <> ?";
  const [userRows] = await database.query(
    `SELECT user_id FROM users WHERE username = ? ${exceptClause} LIMIT 1`,
    { replacements }
  );
  if (userRows.length) {
    throw createManagementError("Username already exists.", 409);
  }
}

async function ensurePharmacyExists(pharmacyId, database = sequelize) {
  const [rows] = await database.query(
    "SELECT pharmacy_id FROM pharmacies WHERE pharmacy_id = ? LIMIT 1",
    { replacements: [pharmacyId] }
  );
  if (!rows.length) {
    throw createManagementError("Select a registered pharmacy.", 400);
  }
}

async function createPharmacist(payload, database = sequelize) {
  await ensureUsernameAvailable(payload.username, database);
  await ensurePharmacyExists(payload.pharmacy_id, database);

  const generated = payload.generate_temporary_password === true;
  const password = generated ? crypto.randomBytes(18).toString("base64url") : payload.password;
  const passwordHash = await bcrypt.hash(password, 10);
  const [rows] = await database.query(
    `INSERT INTO users
      (full_name, username, email, phone, password_hash, role, pharmacy_id,
       is_active, must_change_password, created_at)
     VALUES (?, ?, ?, ?, ?, 'Pharmacist', ?, true, ?, NOW())
     RETURNING user_id, full_name, username, email, phone, role, pharmacy_id,
               is_active, must_change_password, created_at`,
    {
      replacements: [
        payload.full_name,
        payload.username,
        payload.email || null,
        payload.phone || null,
        passwordHash,
        payload.pharmacy_id,
        generated,
      ],
    }
  );

  if (!rows.length) {
    throw createManagementError("The pharmacist account could not be created.", 500);
  }

  return {
    pharmacist: rows[0],
    credentials: { username: rows[0].username, password },
  };
}

async function updatePharmacist(userId, payload, database = sequelize) {
  const existing = await getPharmacist(userId, database);
  if (!existing) return null;

  if (payload.username !== undefined) {
    await ensureUsernameAvailable(payload.username, database, userId);
  }
  if (payload.pharmacy_id !== undefined) {
    await ensurePharmacyExists(payload.pharmacy_id, database);
  }

  const fields = ["full_name", "username", "email", "phone", "pharmacy_id"];
  const assignments = [];
  const replacements = [];
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      assignments.push(`${field} = ?`);
      replacements.push(payload[field] || (field === "email" || field === "phone" ? null : payload[field]));
    }
  }
  replacements.push(userId);

  const [rows] = await database.query(
    `UPDATE users
     SET ${assignments.join(", ")}
     WHERE user_id = ? AND role = 'Pharmacist'
     RETURNING user_id, full_name, username, email, phone, role, pharmacy_id,
               is_active, must_change_password, created_at`,
    { replacements }
  );
  return rows[0] || null;
}

async function setPharmacistStatus(userId, isActive, database = sequelize) {
  const [rows] = await database.query(
    `UPDATE users
     SET is_active = ?
     WHERE user_id = ? AND role = 'Pharmacist'
     RETURNING user_id, full_name, username, email, phone, role, pharmacy_id,
               is_active, must_change_password, created_at`,
    { replacements: [isActive, userId] }
  );
  return rows[0] || null;
}

module.exports = {
  createPharmacist,
  getPharmacist,
  listPharmacists,
  setPharmacistStatus,
  updatePharmacist,
};
