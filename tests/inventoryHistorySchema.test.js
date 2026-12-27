const test = require("node:test");
const assert = require("node:assert/strict");
const User = require("../src/models/User");
const InventoryAdjustmentHistory = require("../src/models/InventoryAdjustmentHistory");

test("inventory history adjusted_by references the globally keyed User model", () => {
  const referencedUser = InventoryAdjustmentHistory.rawAttributes.adjusted_by.references.model;

  assert.deepEqual(User.primaryKeyAttributes, ["user_id"]);
  assert.equal(typeof referencedUser === "string" ? referencedUser : referencedUser.tableName, "users");
  assert.equal(InventoryAdjustmentHistory.rawAttributes.adjusted_by.references.key, "user_id");
});
