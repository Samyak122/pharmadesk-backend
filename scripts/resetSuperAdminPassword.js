require("dotenv").config();
const readline = require("node:readline");
const bcrypt = require("bcryptjs");
const sequelize = require("../src/config/database");

const SUPER_ADMIN_ID = 1;
const SUPER_ADMIN_USERNAME = "genpharma";
const BCRYPT_ROUNDS = 12;

class ResetCommandError extends Error {}

function readTerminalInput(prompt, { hidden = false, input = process.stdin, output = process.stdout } = {}) {
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== "function") {
    return Promise.reject(
      new ResetCommandError("Run this command in an interactive terminal so input can be read safely.")
    );
  }

  readline.emitKeypressEvents(input);
  const previousRawMode = Boolean(input.isRaw);
  input.setRawMode(true);

  return new Promise((resolve, reject) => {
    let value = "";
    let settled = false;

    const finish = (error) => {
      if (settled) return;
      settled = true;
      input.removeListener("keypress", onKeypress);
      input.removeListener("close", onClose);
      input.setRawMode(previousRawMode);
      if (!previousRawMode) input.pause();
      output.write("\n");

      if (error) reject(error);
      else resolve(value);
    };

    const onClose = () => finish(new ResetCommandError("Terminal input ended."));

    const onKeypress = (character, key = {}) => {
      if (key.ctrl && key.name === "c") {
        finish(new ResetCommandError("Password reset cancelled."));
      } else if (key.ctrl && key.name === "d") {
        finish(new ResetCommandError("Terminal input ended."));
      } else if (key.name === "return" || key.name === "enter") {
        finish();
      } else if (key.name === "backspace") {
        value = Array.from(value).slice(0, -1).join("");
        if (!hidden) output.write("\b \b");
      } else if (character && !key.ctrl && !key.meta) {
        value += character;
        if (!hidden) output.write(character);
      }
    };

    input.on("keypress", onKeypress);
    input.once("close", onClose);
    output.write(prompt);
    input.resume();
  });
}

function validatePassword(password) {
  const characterCount = Array.from(password).length;
  const byteCount = Buffer.byteLength(password, "utf8");

  if (characterCount < 12) {
    throw new ResetCommandError("Choose a password with at least 12 characters.");
  }
  if (byteCount > 72) {
    throw new ResetCommandError("Choose a password no longer than 72 UTF-8 bytes for bcrypt.");
  }
}

function readHiddenPassword(prompt, input = process.stdin, output = process.stdout) {
  return readTerminalInput(prompt, { hidden: true, input, output });
}

async function resetGenpharmaPassword(password, database = sequelize) {
  validatePassword(password);

  if (database.getDialect() !== "postgres") {
    throw new ResetCommandError("Super Admin password reset requires PostgreSQL.");
  }

  await database.authenticate();

  return database.transaction(async (transaction) => {
    const [existingAdmins] = await database.query(
      `SELECT super_admin_id, username, is_active
       FROM public.super_admins
       WHERE super_admin_id = ? AND lower(username) = ? AND is_active = true
       FOR UPDATE`,
      {
        replacements: [SUPER_ADMIN_ID, SUPER_ADMIN_USERNAME],
        transaction,
      }
    );

    if (existingAdmins.length !== 1) {
      throw new ResetCommandError(
        "The active genpharma Super Admin account with ID 1 was not found. No account was created or changed."
      );
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const [updatedAdmins] = await database.query(
      `UPDATE public.super_admins
       SET password_hash = ?
       WHERE super_admin_id = ? AND lower(username) = ? AND is_active = true
       RETURNING super_admin_id`,
      {
        replacements: [passwordHash, SUPER_ADMIN_ID, SUPER_ADMIN_USERNAME],
        transaction,
      }
    );

    if (updatedAdmins.length !== 1) {
      throw new ResetCommandError(
        "The existing genpharma account was not updated. No account was created."
      );
    }

    return updatedAdmins[0].super_admin_id;
  });
}

async function confirmTarget(input = process.stdin, output = process.stdout) {
  const answer = await readTerminalInput(
    "This will reset the password for Super Admin genpharma (ID 1). Type RESET to continue: ",
    { input, output }
  );
  if (answer !== "RESET") {
    throw new ResetCommandError("Password reset cancelled.");
  }
}

async function main() {
  await confirmTarget();
  const password = await readHiddenPassword("New password: ");
  const confirmation = await readHiddenPassword("Confirm new password: ");

  if (password !== confirmation) {
    throw new ResetCommandError("The passwords did not match. No account was changed.");
  }
  validatePassword(password);

  const updatedAdminId = await resetGenpharmaPassword(password);
  console.log(`Password reset successfully for Super Admin ${SUPER_ADMIN_USERNAME} (ID ${updatedAdminId}).`);
}

function getSafeErrorCode(error) {
  const cause = error?.original || error?.parent || error;
  return cause?.code || error?.name || "UNKNOWN";
}

if (require.main === module) {
  main()
    .catch((error) => {
      if (error instanceof ResetCommandError) {
        console.error(error.message);
      } else {
        console.error(`Password reset failed (${getSafeErrorCode(error)}).`);
      }
      process.exitCode = 1;
    })
    .finally(async () => {
      try {
        await sequelize.close();
      } catch (error) {
        console.error(`Database cleanup failed (${getSafeErrorCode(error)}).`);
        process.exitCode = 1;
      }
    });
}

module.exports = {
  confirmTarget,
  readHiddenPassword,
  resetGenpharmaPassword,
};
