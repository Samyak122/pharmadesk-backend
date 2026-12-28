const test = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const app = require("../src/app");
const User = require("../src/models/User");
const Customer = require("../src/models/Customer");
const authService = require("../src/services/authService");
const pharmacistManagementService = require("../src/services/pharmacistManagementService");
const { createPharmacistSchema } = require("../src/utils/validation");

function createManagementDatabase() {
  const state = {
    pharmacies: [
      { pharmacy_id: 11, pharmacy_name: "North Pharmacy" },
      { pharmacy_id: 22, pharmacy_name: "South Pharmacy" },
    ],
    admins: [{ super_admin_id: 1, username: "platform-root" }],
    users: [],
    nextUserId: 1,
  };

  return {
    state,
    async query(sql, { replacements = [] } = {}) {
      if (sql.includes("FROM public.super_admins")) {
        const [username] = replacements;
        return [state.admins.filter((admin) => admin.username.toLowerCase() === username.toLowerCase()), {}];
      }
      if (sql.startsWith("SELECT user_id FROM users WHERE username")) {
        const [username, exceptUserId] = replacements;
        return [state.users.filter((user) => (
          user.username === username && (exceptUserId === undefined || user.user_id !== exceptUserId)
        )), {}];
      }
      if (sql.startsWith("SELECT pharmacy_id FROM pharmacies")) {
        return [state.pharmacies.filter((pharmacy) => pharmacy.pharmacy_id === replacements[0]), {}];
      }
      if (sql.startsWith("INSERT INTO users")) {
        const [full_name, username, email, phone, password_hash, pharmacy_id, must_change_password] = replacements;
        const user = {
          user_id: state.nextUserId++,
          full_name,
          username,
          email,
          phone,
          password_hash,
          role: "Pharmacist",
          pharmacy_id,
          is_active: true,
          must_change_password,
          created_at: new Date("2026-01-01T00:00:00.000Z"),
        };
        state.users.push(user);
        const { password_hash: ignoredHash, ...safeUser } = user;
        return [[safeUser], {}];
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    },
  };
}

test("creates separate hashed pharmacist accounts for multiple pharmacies", async () => {
  const database = createManagementDatabase();
  const north = await pharmacistManagementService.createPharmacist({
    full_name: "North Pharmacist",
    username: "north-pharm",
    password: "north-secret",
    pharmacy_id: 11,
  }, database);
  const south = await pharmacistManagementService.createPharmacist({
    full_name: "South Pharmacist",
    username: "south-pharm",
    generate_temporary_password: true,
    pharmacy_id: 22,
  }, database);

  assert.equal(north.pharmacist.role, "Pharmacist");
  assert.equal(north.pharmacist.pharmacy_id, 11);
  assert.equal(south.pharmacist.pharmacy_id, 22);
  assert.equal(south.pharmacist.must_change_password, true);
  assert.notEqual(north.pharmacist.password_hash, "north-secret");
  assert.equal(await bcrypt.compare("north-secret", database.state.users[0].password_hash), true);
  assert.equal(await bcrypt.compare(south.credentials.password, database.state.users[1].password_hash), true);
  assert.equal(JSON.stringify(north).includes("password_hash"), false);
  assert.equal(JSON.stringify(south).includes("password_hash"), false);
  assert.equal(database.state.users.length, 2);
});

test("rejects duplicate usernames, Super Admin usernames, and invalid pharmacy IDs", async () => {
  const database = createManagementDatabase();
  const valid = {
    full_name: "Test Pharmacist",
    username: "same-user",
    password: "test-password",
    pharmacy_id: 11,
  };
  await pharmacistManagementService.createPharmacist(valid, database);

  await assert.rejects(
    pharmacistManagementService.createPharmacist(valid, database),
    { statusCode: 409 }
  );
  await assert.rejects(
    pharmacistManagementService.createPharmacist({ ...valid, username: "PLATFORM-ROOT" }, database),
    { statusCode: 409 }
  );
  await assert.rejects(
    pharmacistManagementService.createPharmacist({ ...valid, username: "another-user", pharmacy_id: 999 }, database),
    { statusCode: 400 }
  );
  assert.equal(database.state.users.length, 1);
});

test("validates manual and generated password creation requests", () => {
  const requiredFields = {
    full_name: "Test Pharmacist",
    username: "test-pharm",
    pharmacy_id: 11,
  };
  assert.equal(createPharmacistSchema.validate({
    ...requiredFields,
    password: "valid-password",
  }).error, undefined);
  assert.equal(createPharmacistSchema.validate({
    ...requiredFields,
    generate_temporary_password: true,
  }).error, undefined);
  assert.ok(createPharmacistSchema.validate(requiredFields).error);
  assert.ok(createPharmacistSchema.validate({
    ...requiredFields,
    password: "valid-password",
    pharmacy_id: 0,
  }).error);
});

test("Super Admin pharmacist endpoints reject non-Super-Admin sessions", async () => {
  const previousSecret = process.env.ADMIN_JWT_SECRET;
  process.env.ADMIN_JWT_SECRET = "test-admin-session-secret";
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/pharmacists`, {
      headers: {
        Authorization: `Bearer ${jwt.sign(
          { kind: "user", role: "Pharmacist", user_id: 1, pharmacy_id: 11 },
          process.env.ADMIN_JWT_SECRET
        )}`,
      },
    });
    assert.equal(response.status, 403);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (previousSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = previousSecret;
  }
});

test("temporary login is restricted to password change and tenant data remains pharmacy-scoped", async () => {
  const previousJwtSecret = process.env.JWT_SECRET;
  const previousFindOne = User.findOne;
  const previousFindByPk = User.findByPk;
  const previousCustomerFindOne = Customer.findOne;
  const temporaryPassword = "temporary-pharmacist-password";
  const user = {
    user_id: 41,
    username: "tenant-pharmacist",
    email: null,
    role: "Pharmacist",
    pharmacy_id: 11,
    is_active: true,
    must_change_password: true,
    password_hash: await bcrypt.hash(temporaryPassword, 10),
    async update(values) {
      Object.assign(this, values);
    },
  };
  process.env.JWT_SECRET = "test-user-session-secret";
  User.findOne = async () => user;
  User.findByPk = async (id) => id === user.user_id ? user : null;
  Customer.findOne = async ({ where }) => {
    assert.equal(where.pharmacy_id, 11);
    return where.customer_id === 55 && where.pharmacy_id === 22
      ? { customer_id: 55, pharmacy_id: 22 }
      : null;
  };

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const temporaryLogin = await authService.loginUser({
      username: user.username,
      password: temporaryPassword,
    });
    assert.equal(temporaryLogin.user.pharmacy_id, 11);
    assert.equal(jwt.decode(temporaryLogin.token).pharmacy_id, 11);
    assert.equal(temporaryLogin.user.must_change_password, true);

    const port = server.address().port;
    const blockedResponse = await fetch(`http://127.0.0.1:${port}/api/customers/55`, {
      headers: { Authorization: `Bearer ${temporaryLogin.token}` },
    });
    assert.equal(blockedResponse.status, 403);

    const changeResponse = await fetch(`http://127.0.0.1:${port}/api/auth/change-password`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${temporaryLogin.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        current_password: temporaryPassword,
        new_password: "permanent-pharmacist-password",
      }),
    });
    assert.equal(changeResponse.status, 200);
    assert.equal(user.must_change_password, false);

    const permanentLogin = await authService.loginUser({
      username: user.username,
      password: "permanent-pharmacist-password",
    });
    assert.equal(permanentLogin.user.pharmacy_id, 11);
    const otherPharmacyResponse = await fetch(`http://127.0.0.1:${port}/api/customers/55`, {
      headers: { Authorization: `Bearer ${permanentLogin.token}` },
    });
    assert.equal(otherPharmacyResponse.status, 404);
    assert.equal((await otherPharmacyResponse.json()).message, "Customer not found");
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    User.findOne = previousFindOne;
    User.findByPk = previousFindByPk;
    Customer.findOne = previousCustomerFindOne;
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
  }
});
