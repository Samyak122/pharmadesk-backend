const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const sequelize = require("../config/database");
const Pharmacy = require("../models/Pharmacy");
const User = require("../models/User");

function createRegistrationError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function registerPharmacyWithAccount(payload, dependencies = {}) {
  const database = dependencies.sequelize || sequelize;
  const PharmacyModel = dependencies.Pharmacy || Pharmacy;
  const UserModel = dependencies.User || User;
  const hashPassword = dependencies.hashPassword || bcrypt.hash;
  const temporary = payload.generate_temporary_password === true;
  const password = temporary ? crypto.randomBytes(18).toString("base64url") : payload.password;
  const transaction = await database.transaction();

  try {
    const [superAdmins] = await database.query(
      `SELECT super_admin_id
       FROM public.super_admins
       WHERE lower(username) = lower(?)
       LIMIT 1`,
      { replacements: [payload.username], transaction }
    );
    if (superAdmins.length) {
      throw createRegistrationError("That username belongs to a Super Admin and cannot be used for a pharmacy account.", 409);
    }

    const existingUsername = await UserModel.findOne({
      where: { username: payload.username },
      transaction,
    });
    if (existingUsername) {
      throw createRegistrationError("Username already exists.", 409);
    }

    const pharmacy = await PharmacyModel.create(
      {
        pharmacy_name: payload.pharmacy_name,
        owner_name: payload.owner_name,
        email: payload.email || null,
        phone: payload.phone || null,
        gstin: payload.gstin || null,
        license_no: payload.license_no || null,
        is_active: true,
      },
      { transaction }
    );

    const linkedUser = await UserModel.findOne({
      where: { pharmacy_id: pharmacy.pharmacy_id },
      transaction,
    });
    if (linkedUser) {
      throw createRegistrationError("This pharmacy already has a login account.", 409);
    }

    const passwordHash = await hashPassword(password, 10);
    const user = await UserModel.create(
      {
        full_name: payload.owner_name,
        username: payload.username,
        email: payload.email || null,
        phone: payload.phone || null,
        password_hash: passwordHash,
        role: "Pharmacist",
        pharmacy_id: pharmacy.pharmacy_id,
        license_number: payload.license_no || null,
        license_expiry_date: payload.license_expiry_date || null,
        is_active: true,
        must_change_password: temporary,
      },
      { transaction }
    );

    await transaction.commit();

    return {
      pharmacy: {
        pharmacy_id: pharmacy.pharmacy_id,
        pharmacy_name: pharmacy.pharmacy_name,
        owner_name: pharmacy.owner_name,
        email: pharmacy.email,
        phone: pharmacy.phone,
        gstin: pharmacy.gstin,
        license_no: pharmacy.license_no,
        is_active: pharmacy.is_active,
        created_at: pharmacy.created_at,
      },
      account: {
        user_id: user.user_id,
        username: user.username,
        role: user.role,
        pharmacy_id: user.pharmacy_id,
        is_active: user.is_active,
        must_change_password: user.must_change_password,
        license_expiry_date: user.license_expiry_date || null,
      },
      credentials: { username: user.username, password },
    };
  } catch (error) {
    if (!transaction.finished) {
      try {
        await transaction.rollback();
      } catch {
        console.error("[admin-pharmacy] Transaction rollback failed.");
      }
    }
    throw error;
  }
}

module.exports = {
  registerPharmacyWithAccount,
};
