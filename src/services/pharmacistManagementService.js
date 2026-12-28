const sequelize = require("../config/database");

const SAFE_PHARMACIST_COLUMNS = `
  u.user_id, u.full_name, u.username, u.email, u.phone, u.role,
  u.pharmacy_id, p.pharmacy_name, u.is_active, u.created_at,
  u.must_change_password`;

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

module.exports = {
  getPharmacist,
  listPharmacists,
};
