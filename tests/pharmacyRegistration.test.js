const test = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const app = require("../src/app");
const sequelize = require("../src/config/database");
const User = require("../src/models/User");
const Customer = require("../src/models/Customer");
const authService = require("../src/services/authService");
const pharmacyRegistrationService = require("../src/services/pharmacyRegistrationService");
const { registerPharmacySchema } = require("../src/utils/validation");

function createRegistrationDependencies(options = {}) {
  const state = {
    pharmacies: options.pharmacies || [],
    users: options.users || [],
    superAdmins: options.superAdmins || [],
    nextPharmacyId: 301,
    nextUserId: 501,
    failUserCreate: options.failUserCreate || false,
  };
  const database = {
    async transaction() {
      const staged = { pharmacy: null, user: null };
      return {
        finished: null,
        async commit() {
          if (staged.pharmacy) state.pharmacies.push(staged.pharmacy);
          if (staged.user) state.users.push(staged.user);
          this.finished = "commit";
        },
        async rollback() {
          this.finished = "rollback";
          staged.pharmacy = null;
          staged.user = null;
        },
        staged,
      };
    },
    async query(sql, { replacements = [] } = {}) {
      if (sql.includes("FROM public.super_admins")) {
        const [username] = replacements;
        return [state.superAdmins.filter((admin) => admin.username.toLowerCase() === username.toLowerCase()), {}];
      }
      throw new Error(`Unexpected SQL in test: ${sql}`);
    },
  };
  const PharmacyModel = {
    async create(values, { transaction }) {
      const pharmacy = {
        pharmacy_id: state.nextPharmacyId++,
        created_at: new Date("2026-01-01T00:00:00.000Z"),
        ...values,
      };
      transaction.staged.pharmacy = pharmacy;
      return pharmacy;
    },
  };
  const UserModel = {
    async findOne({ where }) {
      return state.users.find((user) => (
        (where.username !== undefined && user.username === where.username)
        || (where.pharmacy_id !== undefined && user.pharmacy_id === where.pharmacy_id)
      )) || null;
    },
    async create(values, { transaction }) {
      if (state.failUserCreate) throw new Error("User insert failed.");
      const user = { user_id: state.nextUserId++, ...values };
      transaction.staged.user = user;
      return user;
    },
  };

  return {
    state,
    dependencies: { sequelize: database, Pharmacy: PharmacyModel, User: UserModel },
  };
}

const registration = {
  pharmacy_name: "North Pharmacy",
  owner_name: "Asha Owner",
  email: "asha@example.com",
  phone: "+91 9876543210",
  gstin: "GST-001",
  license_no: "DL-002",
  license_expiry_date: "2027-12-31",
  username: "asha-pharmacy",
  password: "registration-password",
};

test("registers one pharmacy and its Pharmacist account in the same transaction", async () => {
  const { state, dependencies } = createRegistrationDependencies();
  const result = await pharmacyRegistrationService.registerPharmacyWithAccount(registration, dependencies);

  assert.equal(state.pharmacies.length, 1);
  assert.equal(state.users.length, 1);
  assert.equal(result.account.role, "Pharmacist");
  assert.equal(result.account.pharmacy_id, result.pharmacy.pharmacy_id);
  assert.equal(state.users[0].pharmacy_id, state.pharmacies[0].pharmacy_id);
  assert.equal(state.pharmacies[0].pharmacy_name, "North Pharmacy");
  assert.equal(state.pharmacies[0].owner_name, "Asha Owner");
  assert.equal(await bcrypt.compare(registration.password, state.users[0].password_hash), true);
  assert.equal(JSON.stringify(result).includes("password_hash"), false);
  assert.equal(JSON.stringify(result).includes("registration-password"), true);
});

test("rejects duplicate usernames and preserves existing records", async () => {
  const existingUser = {
    user_id: 8,
    username: registration.username,
    pharmacy_id: 40,
    role: "Pharmacist",
  };
  const existingPharmacy = { pharmacy_id: 40, pharmacy_name: "Existing Pharmacy" };
  const { state, dependencies } = createRegistrationDependencies({
    pharmacies: [existingPharmacy],
    users: [existingUser],
  });

  await assert.rejects(
    pharmacyRegistrationService.registerPharmacyWithAccount(registration, dependencies),
    { statusCode: 409 }
  );
  assert.deepEqual(state.pharmacies, [existingPharmacy]);
  assert.deepEqual(state.users, [existingUser]);
});

test("keeps Super Admin usernames reserved for the separate admin authentication flow", async () => {
  const { state, dependencies } = createRegistrationDependencies({
    superAdmins: [{ super_admin_id: 1, username: "Platform-Root" }],
  });
  await assert.rejects(
    pharmacyRegistrationService.registerPharmacyWithAccount({
      ...registration,
      username: "platform-root",
    }, dependencies),
    { statusCode: 409 }
  );
  assert.equal(state.pharmacies.length, 0);
  assert.equal(state.users.length, 0);
});

test("does not create another account for a pharmacy that already has one", async () => {
  const existingPharmacy = { pharmacy_id: 40, pharmacy_name: "Existing Pharmacy" };
  const existingUser = { user_id: 8, username: "old-user", pharmacy_id: 40, role: "Pharmacist" };
  const { state, dependencies } = createRegistrationDependencies({
    pharmacies: [existingPharmacy],
    users: [existingUser],
  });
  dependencies.Pharmacy.create = async (values, { transaction }) => {
    const pharmacy = { ...existingPharmacy, ...values };
    transaction.staged.pharmacy = pharmacy;
    return pharmacy;
  };

  await assert.rejects(
    pharmacyRegistrationService.registerPharmacyWithAccount(
      { ...registration, username: "new-user" },
      dependencies
    ),
    { statusCode: 409 }
  );
  assert.deepEqual(state.pharmacies, [existingPharmacy]);
  assert.deepEqual(state.users, [existingUser]);
});

test("rolls back the pharmacy insert when account creation fails", async () => {
  const { state, dependencies } = createRegistrationDependencies({ failUserCreate: true });

  await assert.rejects(
    pharmacyRegistrationService.registerPharmacyWithAccount(registration, dependencies),
    /User insert failed/
  );
  assert.equal(state.pharmacies.length, 0);
  assert.equal(state.users.length, 0);
});

test("temporary passwords are hashed and require a first-login change", async () => {
  const { state, dependencies } = createRegistrationDependencies();
  const result = await pharmacyRegistrationService.registerPharmacyWithAccount({
    ...registration,
    generate_temporary_password: true,
    password: undefined,
  }, dependencies);

  assert.equal(result.account.must_change_password, true);
  assert.ok(result.credentials.password);
  assert.notEqual(state.users[0].password_hash, result.credentials.password);
  assert.equal(await bcrypt.compare(result.credentials.password, state.users[0].password_hash), true);
});

test("validates pharmacy registration fields and password mode", () => {
  assert.equal(registerPharmacySchema.validate(registration).error, undefined);
  assert.equal(registerPharmacySchema.validate({
    ...registration,
    password: undefined,
    generate_temporary_password: true,
  }).error, undefined);
  assert.ok(registerPharmacySchema.validate({ ...registration, owner_name: "" }).error);
  assert.ok(registerPharmacySchema.validate({ ...registration, username: "" }).error);
});

test("User model declares one account per pharmacy", () => {
  assert.ok(User.options.indexes.some((index) => (
    index.unique && index.fields.length === 1 && index.fields[0] === "pharmacy_id"
  )));
});

test("pharmacy registration endpoints reject non-Super-Admin sessions", async () => {
  const previousSecret = process.env.ADMIN_JWT_SECRET;
  process.env.ADMIN_JWT_SECRET = "test-admin-session-secret";
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/pharmacies`, {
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

test("Super Admin registration endpoint creates a pharmacy/account pair and retires old user assignment", async () => {
  const previousSecret = process.env.ADMIN_JWT_SECRET;
  const previousQuery = sequelize.query;
  const previousRegister = pharmacyRegistrationService.registerPharmacyWithAccount;
  process.env.ADMIN_JWT_SECRET = "test-admin-session-secret";
  let receivedPayload;
  pharmacyRegistrationService.registerPharmacyWithAccount = async (payload) => {
    receivedPayload = payload;
    return {
      pharmacy: { pharmacy_id: 304, pharmacy_name: payload.pharmacy_name },
      account: { user_id: 503, username: payload.username, role: "Pharmacist", pharmacy_id: 304 },
      credentials: { username: payload.username, password: payload.password },
    };
  };
  sequelize.query = async () => [[], {}];
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const token = jwt.sign(
      { kind: "super_admin", role: "SuperAdmin", adminId: 1, username: "platform-root" },
      process.env.ADMIN_JWT_SECRET
    );
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/pharmacies`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(registration),
    });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.pharmacy.pharmacy_id, 304);
    assert.equal(body.account.pharmacy_id, 304);
    assert.equal(body.credentials.password, registration.password);
    assert.equal(body.password_hash, undefined);
    assert.equal(receivedPayload.pharmacy_name, registration.pharmacy_name);

    const retiredCreateResponse = await fetch(`http://127.0.0.1:${port}/api/admin/pharmacists`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ username: "second-user", pharmacy_id: 304, password: "secret123" }),
    });
    assert.equal(retiredCreateResponse.status, 410);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    sequelize.query = previousQuery;
    pharmacyRegistrationService.registerPharmacyWithAccount = previousRegister;
    if (previousSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = previousSecret;
  }
});

test("temporary login is restricted to password change and tenant data remains pharmacy-scoped", async () => {
  const previousJwtSecret = process.env.JWT_SECRET;
  const previousFindAll = User.findAll;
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
  const pharmacy = { pharmacy_id: 11, is_active: true };
  process.env.JWT_SECRET = "test-user-session-secret";
  User.findAll = async (options) => {
    assert.deepEqual(options.where, { username: user.username, is_active: true });
    assert.deepEqual(options.include[0].where, { is_active: true });
    return pharmacy.is_active ? [user] : [];
  };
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

    user.must_change_password = false;
    user.username = "legacy-pharmacist";
    user.password_hash = await bcrypt.hash("existing-account-password", 10);
    const existingAccountLogin = await authService.loginUser({
      username: user.username,
      password: "existing-account-password",
    });
    assert.equal(existingAccountLogin.user.pharmacy_id, 11);
    assert.equal(existingAccountLogin.user.must_change_password, false);

    pharmacy.is_active = false;
    await assert.rejects(
      authService.loginUser({ username: user.username, password: "existing-account-password" }),
      /Invalid username or password/
    );
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    User.findAll = previousFindAll;
    User.findByPk = previousFindByPk;
    Customer.findOne = previousCustomerFindOne;
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
  }
});
