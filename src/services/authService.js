const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const sequelize = require("../config/database");
const User = require("../models/User");
const Pharmacy = require("../models/Pharmacy");

function signToken(user) {
  return jwt.sign(
    {
      userId: user.user_id,
      user_id: user.user_id,
      pharmacy_id: user.pharmacy_id,
      username: user.username,
      role: user.role,
      license_number: user.license_number || null,
      license_expiry_date: user.license_expiry_date || null,
      must_change_password: Boolean(user.must_change_password),
    },
    process.env.JWT_SECRET || "pharmadesk-secret",
    { expiresIn: "8h" }
  );
}

async function assertPharmacyUsernameIsAvailable(username) {
  try {
    const [admins] = await sequelize.query(
      `SELECT super_admin_id
       FROM public.super_admins
       WHERE lower(username) = lower(?)
       LIMIT 1`,
      { replacements: [username] }
    );
    if (admins.length) {
      throw new Error("Username is reserved for Super Admin authentication.");
    }
  } catch (error) {
    const code = error.original?.code || error.parent?.code || error.code;
    if (code !== "42P01") throw error;
  }
}

async function registerUser(payload) {
  const { username, password, email, role } = payload;

  const normalizedRole = role === "Admin" || role === "Pharmacist" ? role : null;

  if (!normalizedRole) {
    throw new Error("Role must be either Admin or Pharmacist.");
  }

  if (!username || !password) {
    throw new Error("Username and password are required.");
  }

  await assertPharmacyUsernameIsAvailable(username);
  const existing = await User.findOne({ where: { username } });
  if (existing) {
    throw new Error("Username already exists.");
  }

  const transaction = await sequelize.transaction();

  try {
    const pharmacyName = payload.pharmacy_name || payload.pharmacyName || username;
    const pharmacy = await Pharmacy.create(
      {
        pharmacy_name: pharmacyName,
        owner_name: payload.owner_name || payload.ownerName || username,
        email: payload.pharmacy_email || payload.pharmacyEmail || email || null,
        phone: payload.phone || null,
        gstin: payload.gstin || null,
        license_no: payload.license_no || payload.licenseNo || null,
      },
      { transaction }
    );

    const password_hash = await bcrypt.hash(password, 10);
    const user = await User.create(
      {
        username,
        email,
        password_hash,
        role: normalizedRole,
        pharmacy_id: pharmacy.pharmacy_id,
        license_number: payload.license_number || payload.licenseNo || null,
        license_expiry_date: payload.license_expiry_date || payload.licenseExpiryDate || null,
      },
      { transaction }
    );

    await transaction.commit();

    return {
      user_id: user.user_id,
      username: user.username,
      email: user.email,
      role: user.role,
      license_number: user.license_number || null,
      license_expiry_date: user.license_expiry_date || null,
    };
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}

async function loginUser(payload) {
  const { username, password } = payload;

  if (!username || !password) {
    throw new Error("Username and password are required.");
  }

  const matchingUsers = await User.findAll({
    where: { username, is_active: true },
    include: [{
      model: Pharmacy,
      as: "pharmacy",
      attributes: ["pharmacy_id", "is_active"],
      where: { is_active: true },
      required: true,
    }],
  });
  if (matchingUsers.length !== 1) {
    throw new Error("Invalid username or password.");
  }
  const user = matchingUsers[0];

  const isValid = await bcrypt.compare(password, user.password_hash);
  if (!isValid) {
    throw new Error("Invalid username or password.");
  }

  const token = signToken(user);

  return {
    token,
    user: {
      user_id: user.user_id,
      username: user.username,
      email: user.email,
      role: user.role,
      pharmacy_id: user.pharmacy_id,
      license_number: user.license_number || null,
      license_expiry_date: user.license_expiry_date || null,
      must_change_password: Boolean(user.must_change_password),
    },
  };
}

async function changePassword(userId, currentPassword, newPassword, confirmNewPassword) {
  const user = await User.findByPk(userId);
  if (!user || !user.is_active) {
    throw new Error("Active user account not found.");
  }
  if (newPassword !== confirmNewPassword) {
    throw new Error("The new passwords do not match.");
  }
  if (
    newPassword.length < 10
    || !/[a-z]/.test(newPassword)
    || !/[A-Z]/.test(newPassword)
    || !/\d/.test(newPassword)
    || !/[^A-Za-z0-9]/.test(newPassword)
  ) {
    throw new Error("Use at least 10 characters with uppercase, lowercase, a number, and a symbol.");
  }

  const isValid = await bcrypt.compare(currentPassword, user.password_hash);
  if (!isValid) {
    throw new Error("Current password is incorrect.");
  }
  if (await bcrypt.compare(newPassword, user.password_hash)) {
    throw new Error("Choose a password different from your current password.");
  }

  await user.update({
    password_hash: await bcrypt.hash(newPassword, 10),
    must_change_password: false,
  });
  return { message: "Password changed successfully." };
}

module.exports = {
  registerUser,
  loginUser,
  signToken,
  changePassword,
  changeInitialPassword: changePassword,
};
