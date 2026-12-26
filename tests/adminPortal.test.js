const test = require("node:test");
const assert = require("node:assert/strict");
const app = require("../src/app");

test("super admin endpoints reject unauthenticated requests", async () => {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/dashboard/overview`);
    assert.equal(response.status, 401);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("super admin login does not expose credentials and returns generic failure", async () => {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "invalid", password: "invalid" }),
    });
    assert.equal([401, 429].includes(response.status), true);
    const body = await response.json();
    assert.equal(body.password, undefined);
    assert.equal(typeof body.message, "string");
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
