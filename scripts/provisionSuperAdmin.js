require("dotenv").config();
const bcrypt = require("bcryptjs");
const sequelize = require("../src/config/database");

async function main() {
  const usernameValue = process.env.SUPER_ADMIN_USERNAME;
  const passwordValue = process.env.SUPER_ADMIN_PASSWORD;
  const displayNameValue = process.env.SUPER_ADMIN_DISPLAY_NAME;

  if (typeof usernameValue !== "string" || usernameValue.trim().length === 0) {
    throw new Error("Set SUPER_ADMIN_USERNAME and SUPER_ADMIN_PASSWORD before provisioning.");
  }
  if (typeof passwordValue !== "string" || passwordValue.trim().length === 0) {
    throw new Error("Set SUPER_ADMIN_USERNAME and SUPER_ADMIN_PASSWORD before provisioning.");
  }

  const username = usernameValue.trim().toLowerCase();
  const password = passwordValue;
  const displayName =
    typeof displayNameValue === "string" && displayNameValue.trim().length > 0
      ? displayNameValue.trim()
      : "Super Admin";

  await sequelize.authenticate();

  if (sequelize.getDialect() !== "postgres") {
    throw new Error("Super Admin provisioning requires PostgreSQL. SQLite is not supported.");
  }

  const [tableRows] = await sequelize.query(
    "SELECT to_regclass('public.super_admins') AS table_name"
  );

  if (!tableRows[0]?.table_name) {
    throw new Error(
      "The super_admins table does not exist. Apply migrations/super_admin_portal.sql to the configured PostgreSQL database before provisioning."
    );
  }

  const passwordHash = await bcrypt.hash(password, 12);

  await sequelize.transaction(async (transaction) => {
    const [existingRows] = await sequelize.query(
      `SELECT super_admin_id
       FROM super_admins
       WHERE lower(username) = ?
      ORDER BY CASE WHEN username = ? THEN 0 ELSE 1 END, super_admin_id
       LIMIT 1`,
      { replacements: [username, username], transaction }
    );

    if (existingRows.length > 0) {
      const superAdminId = existingRows[0].super_admin_id;

      await sequelize.query(
        `UPDATE super_admins
         SET username = ?, display_name = ?, password_hash = ?, is_active = true
         WHERE super_admin_id = ?`,
        { replacements: [username, displayName, passwordHash, superAdminId], transaction }
      );

      await sequelize.query(
        `UPDATE super_admins
         SET is_active = false
         WHERE lower(username) = ? AND super_admin_id <> ?`,
        { replacements: [username, superAdminId], transaction }
      );
    } else {
      await sequelize.query(
        `INSERT INTO super_admins (username, display_name, password_hash, is_active)
         VALUES (?, ?, ?, true)
         ON CONFLICT (username) DO UPDATE
         SET password_hash = EXCLUDED.password_hash,
             display_name = EXCLUDED.display_name,
             is_active = true`,
        { replacements: [username, displayName, passwordHash], transaction }
      );
    }
  });

  await sequelize.close();
  console.log("Super Admin provisioned successfully.");
}

main().catch(async (error) => {
  console.error(error.message);
  await sequelize.close();
  process.exitCode = 1;
});
