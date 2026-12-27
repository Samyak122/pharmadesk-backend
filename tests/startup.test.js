const test = require("node:test");
const assert = require("node:assert/strict");
const sequelize = require("../src/config/database");
const app = require("../src/app");

test("startup authenticates before listening without syncing the schema", async () => {
  const originalAuthenticate = sequelize.authenticate;
  const originalSync = sequelize.sync;
  const originalListen = app.listen;
  const events = [];
  let server;

  sequelize.authenticate = async () => {
    events.push("authenticate");
  };
  sequelize.sync = async () => {
    throw new Error("Startup must not synchronize the schema");
  };
  app.listen = function (...args) {
    events.push("listen");
    return originalListen.apply(this, args);
  };

  try {
    server = await app.startServer(0);
    assert.ok(server);
    assert.equal(server.address().address, "0.0.0.0");
    assert.deepEqual(events, ["authenticate", "listen"]);

    const response = await fetch(`http://127.0.0.1:${server.address().port}/`);
    assert.equal(response.status, 200);
  } finally {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
    sequelize.authenticate = originalAuthenticate;
    sequelize.sync = originalSync;
    app.listen = originalListen;
  }
});
