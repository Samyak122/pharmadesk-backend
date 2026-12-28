const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const bcrypt = require("bcryptjs");
const sequelize = require("../src/config/database");
const app = require("../src/app");
const {
  confirmTarget,
  readHiddenPassword,
  resetGenpharmaPassword,
} = require("../scripts/resetSuperAdminPassword");

function createTerminal() {
  const input = new EventEmitter();
  input.isTTY = true;
  input.isRaw = false;
  input.setRawMode = (isRaw) => {
    input.isRaw = isRaw;
  };
  input.resume = () => {};
  input.pause = () => {};

  const writes = [];
  const output = {
    isTTY: true,
    write: (text) => writes.push(text),
  };
  return { input, output, writes };
}

function typeLine(input, text) {
  for (const character of text) {
    input.emit("keypress", character, { name: character.toLowerCase() });
  }
  input.emit("keypress", "\r", { name: "return" });
}

function createResetDatabase() {
  const queries = [];
  return {
    queries,
    getDialect: () => "postgres",
    authenticate: async () => {},
    transaction: async (callback) => callback({}),
    query: async (sql, options) => {
      queries.push({ sql, options });
      if (sql.startsWith("SELECT super_admin_id")) {
        return [[{ super_admin_id: 1, username: "genpharma", is_active: true }], {}];
      }
      if (sql.startsWith("UPDATE public.super_admins")) {
        return [[{ super_admin_id: 1 }], {}];
      }
      throw new Error("Unexpected reset query");
    },
  };
}

test("password reset updates only genpharma ID 1 and the new hash works for login", async () => {
  const password = "test-only-password-2030";
  const resetDatabase = createResetDatabase();
  const updatedAdminId = await resetGenpharmaPassword(password, resetDatabase);

  assert.equal(updatedAdminId, 1);
  assert.equal(resetDatabase.queries.length, 2);
  const updateQuery = resetDatabase.queries[1];
  assert.match(updateQuery.sql, /SET password_hash = \?/);
  assert.match(updateQuery.sql, /SET password_hash = \?\s+WHERE/);
  assert.match(updateQuery.sql, /super_admin_id = \? AND lower\(username\) = \? AND is_active = true/);
  assert.doesNotMatch(updateQuery.sql, /INSERT INTO|display_name|SET username|SET is_active/);
  assert.deepEqual(updateQuery.options.replacements.slice(1), [1, "genpharma"]);
  const passwordHash = updateQuery.options.replacements[0];
  assert.match(passwordHash, /^\$2[aby]\$12\$/);
  assert.equal(await bcrypt.compare(password, passwordHash), true);

  const previousJwtSecret = process.env.ADMIN_JWT_SECRET;
  const previousQuery = sequelize.query;
  process.env.ADMIN_JWT_SECRET = "test-only-admin-jwt-secret";
  sequelize.query = async (sql) => {
    if (sql.startsWith("SELECT * FROM public.super_admins")) {
      return [[{
        super_admin_id: 1,
        username: "genpharma",
        display_name: "Super Admin",
        is_active: true,
        password_hash: passwordHash,
        mfa_enabled: false,
      }], {}];
    }
    if (sql.startsWith("UPDATE public.super_admins SET last_login_at")) return [[], {}];
    if (sql.startsWith("INSERT INTO super_admin_audit_logs")) return [[], {}];
    throw new Error("Unexpected login query");
  };

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const loginResponse = await fetch(`http://127.0.0.1:${port}/api/admin/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "GENPHARMA", password }),
    });
    assert.equal(loginResponse.status, 200);
    const loginBody = await loginResponse.json();
    assert.equal(loginBody.admin.username, "genpharma");

    const cookie = loginResponse.headers.get("set-cookie").split(";")[0];
    const sessionResponse = await fetch(`http://127.0.0.1:${port}/api/admin/auth/me`, {
      headers: { Cookie: cookie },
    });
    assert.equal(sessionResponse.status, 200);
    assert.equal((await sessionResponse.json()).admin.username, "genpharma");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    sequelize.query = previousQuery;
    if (previousJwtSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = previousJwtSecret;
  }
});

test("hidden password prompt refuses non-interactive input", async () => {
  await assert.rejects(
    readHiddenPassword("Password: ", { isTTY: false }, { write() {} }),
    /interactive terminal/
  );
});

test("confirmation visibly prompts, waits for input, and accepts only RESET", async () => {
  const { input, output, writes } = createTerminal();
  const confirmation = confirmTarget(input, output);

  setImmediate(() => typeLine(input, "RESET"));
  await confirmation;

  assert.match(writes[0], /Type RESET to continue: $/);
  assert.equal(writes.slice(1, -1).join(""), "RESET");

  const cancelledTerminal = createTerminal();
  const cancelled = confirmTarget(cancelledTerminal.input, cancelledTerminal.output);
  setImmediate(() => typeLine(cancelledTerminal.input, "reset"));
  await assert.rejects(cancelled, /Password reset cancelled/);
});

test("hidden password input waits for characters without echoing them", async () => {
  const { input, output, writes } = createTerminal();
  const passwordInput = readHiddenPassword("New password: ", input, output);

  setImmediate(() => typeLine(input, "private-test-password"));
  assert.equal(await passwordInput, "private-test-password");
  assert.deepEqual(writes, ["New password: ", "\n"]);
});

test("confirmation refuses non-interactive input", async () => {
  await assert.rejects(
    confirmTarget({ isTTY: false }, { isTTY: false, write() {} }),
    /interactive terminal/
  );
});
