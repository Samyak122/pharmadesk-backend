const test = require("node:test");
const assert = require("node:assert/strict");
const app = require("../src/app");

test("admin route diagnostic lists registered methods and paths without sensitive data", async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/debug/admin-routes`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");

    const body = await response.json();
    assert.ok(Array.isArray(body.routes));
    assert.ok(body.routes.some((route) => (
      route.path === "/pharmacies" && route.methods.includes("POST")
    )));
    assert.ok(body.routes.every((route) => (
      typeof route.path === "string" && Array.isArray(route.methods)
    )));
    assert.equal(JSON.stringify(body).includes("password"), false);
    assert.equal(JSON.stringify(body).includes("secret"), false);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("super admin endpoints reject unauthenticated requests", async () => {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/dashboard/overview`);
    assert.equal([401, 503].includes(response.status), true);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("CORS reflects the allowed frontend origin for credentialed admin requests", async () => {
  const previousFrontendUrl = process.env.ADMIN_FRONTEND_URL;
  process.env.ADMIN_FRONTEND_URL = "https://genpharma.vercel.app";

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/auth/login`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://genpharma.vercel.app",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("access-control-allow-origin"), "https://genpharma.vercel.app");
    assert.equal(response.headers.get("access-control-allow-credentials"), "true");
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (previousFrontendUrl === undefined) {
      delete process.env.ADMIN_FRONTEND_URL;
    } else {
      process.env.ADMIN_FRONTEND_URL = previousFrontendUrl;
    }
  }
});

test("super admin login does not expose credentials and returns generic failure", async () => {
  const previousAdminJwtSecret = process.env.ADMIN_JWT_SECRET;
  delete process.env.ADMIN_JWT_SECRET;

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "invalid", password: "invalid" }),
    });
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.password, undefined);
    assert.match(body.message, /ADMIN_JWT_SECRET/);

    const sessionResponse = await fetch(`http://127.0.0.1:${port}/api/admin/auth/me`);
    assert.equal(sessionResponse.status, 503);
    const sessionBody = await sessionResponse.json();
    assert.match(sessionBody.message, /ADMIN_JWT_SECRET/);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (previousAdminJwtSecret === undefined) {
      delete process.env.ADMIN_JWT_SECRET;
    } else {
      process.env.ADMIN_JWT_SECRET = previousAdminJwtSecret;
    }
  }
});
