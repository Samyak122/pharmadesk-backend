const test = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const app = require("../src/app");
const User = require("../src/models/User");
const authService = require("../src/services/authService");

test("authenticated users can change only their own password with a strong confirmed value", async () => {
  const previousSecret = process.env.JWT_SECRET;
  const previousFindByPk = User.findByPk;
  const previousFindAll = User.findAll;
  const oldPassword = "Old-Password1!";
  const user = {
    user_id: 77,
    username: "pharmacist-77",
    email: null,
    role: "Pharmacist",
    pharmacy_id: 11,
    is_active: true,
    must_change_password: false,
    password_hash: await bcrypt.hash(oldPassword, 10),
    async update(values) {
      Object.assign(this, values);
    },
  };
  process.env.JWT_SECRET = "password-change-test-secret";
  const lookedUpUserIds = [];
  User.findByPk = async (userId) => {
    lookedUpUserIds.push(userId);
    return userId === user.user_id ? user : null;
  };
  User.findAll = async ({ where }) => (
    where.username === user.username && await bcrypt.compare(oldPassword, user.password_hash)
      ? [user]
      : where.username === user.username && await bcrypt.compare("New-Password2!", user.password_hash)
        ? [user]
        : []
  );

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const port = server.address().port;
  const token = jwt.sign(
    { user_id: user.user_id, pharmacy_id: user.pharmacy_id, role: user.role },
    process.env.JWT_SECRET
  );
  const sendChange = (values) => fetch(`http://127.0.0.1:${port}/api/auth/change-password`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(values),
  });

  try {
    const successResponse = await sendChange({
      user_id: 999,
      current_password: oldPassword,
      new_password: "New-Password2!",
      confirm_new_password: "New-Password2!",
    });
    assert.equal(successResponse.status, 200);
    const successBody = await successResponse.json();
    assert.equal(successBody.password_hash, undefined);
    assert.equal(await bcrypt.compare("New-Password2!", user.password_hash), true);

    await assert.rejects(
      authService.loginUser({ username: user.username, password: oldPassword }),
      /Invalid username or password/
    );
    const newLogin = await authService.loginUser({ username: user.username, password: "New-Password2!" });
    assert.equal(newLogin.user.user_id, user.user_id);

    const wrongCurrentResponse = await sendChange({
      current_password: oldPassword,
      new_password: "Next-Password3!",
      confirm_new_password: "Next-Password3!",
    });
    assert.equal(wrongCurrentResponse.status, 400);
    assert.match((await wrongCurrentResponse.json()).message, /Current password is incorrect/);

    const mismatchResponse = await sendChange({
      current_password: "New-Password2!",
      new_password: "Next-Password3!",
      confirm_new_password: "Other-Password4!",
    });
    assert.equal(mismatchResponse.status, 400);
    const mismatchBody = await mismatchResponse.json();
    assert.match(mismatchBody.details[0], /do not match/);

    const weakPasswordResponse = await sendChange({
      current_password: "New-Password2!",
      new_password: "weak-password",
      confirm_new_password: "weak-password",
    });
    assert.equal(weakPasswordResponse.status, 400);
    const weakPasswordBody = await weakPasswordResponse.json();
    assert.match(weakPasswordBody.details[0], /uppercase, lowercase, a number, and a symbol/);
    assert.equal(JSON.stringify(weakPasswordBody).includes("weak-password"), false);
    assert.ok(lookedUpUserIds.every((userId) => userId === user.user_id));
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    User.findByPk = previousFindByPk;
    User.findAll = previousFindAll;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});
