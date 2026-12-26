const assert = require("node:assert/strict");
const test = require("node:test");
const sequelize = require("../src/config/database");
const Inventory = require("../src/models/Inventory");
const Medicine = require("../src/models/Medicine");
const inventoryService = require("../src/services/inventoryService");
const { inventoryAdjustmentSchema } = require("../src/utils/validation");

const original = {
  transaction: sequelize.transaction,
  query: sequelize.query,
  findOne: Inventory.findOne,
  findByPk: Medicine.findByPk,
};

test.afterEach(() => {
  sequelize.transaction = original.transaction;
  sequelize.query = original.query;
  Inventory.findOne = original.findOne;
  Medicine.findByPk = original.findByPk;
});

function stubAdjustment(batch, medicine = {}) {
  const history = [];
  let committed = false;
  let rolledBack = false;
  const transaction = {
    LOCK: { UPDATE: "UPDATE" },
    commit: async () => { committed = true; },
    rollback: async () => { rolledBack = true; },
  };
  sequelize.transaction = async () => transaction;
  Inventory.findOne = async ({ where }) => (
    where.stock_id === batch.stock_id
    && where.pharmacy_id === batch.pharmacy_id
    && where.is_active === true
  ) ? batch : null;
  Medicine.findByPk = async () => medicine;
  sequelize.query = async (sql, options) => history.push({ sql, ...options.replacements });

  return {
    history,
    wasCommitted: () => committed,
    wasRolledBack: () => rolledBack,
  };
}

function makeBatch(overrides = {}) {
  return {
    stock_id: 11,
    medicine_id: 3,
    pharmacy_id: 7,
    quantity: 24,
    units_per_pack: 10,
    location: "A-1",
    selling_price: "4.00",
    is_active: true,
    async update(values) {
      Object.assign(this, values);
    },
    ...overrides,
  };
}

test("quantity adjustment updates stock and pack size with a staff audit record", async () => {
  const batch = makeBatch();
  const controls = stubAdjustment(batch);

  await inventoryService.adjustInventory(11, {
    adjustment_type: "quantity",
    expected_value: 24,
    new_value: 30,
    expected_units_per_pack: 10,
    new_units_per_pack: 12,
    reason: "Physical stock count",
  }, 7, 42, "alice");

  assert.equal(batch.quantity, 30);
  assert.equal(batch.units_per_pack, 12);
  assert.equal(controls.history.length, 1);
  assert.deepEqual({
    adjustmentType: controls.history[0].adjustmentType,
    previousValue: controls.history[0].previousValue,
    updatedValue: controls.history[0].updatedValue,
    reason: controls.history[0].reason,
    userId: controls.history[0].userId,
    userName: controls.history[0].userName,
  }, {
    adjustmentType: "quantity",
    previousValue: "24 individual units; 10 units per pack",
    updatedValue: "30 individual units; 12 units per pack",
    reason: "Physical stock count",
    userId: 42,
    userName: "alice",
  });
  assert.equal(controls.wasCommitted(), true);
});

test("regulated adjustments require a medicine classification and retain authorization", async () => {
  const batch = makeBatch();
  const controls = stubAdjustment(batch, { is_schedule_h1: true });

  await inventoryService.adjustInventory(11, {
    adjustment_type: "schedule_h1",
    expected_value: 24,
    new_value: 20,
    reason: "Damaged stock",
    authorization_reference: "REG-2026-04",
  }, 7, 42, "alice");

  assert.equal(batch.quantity, 20);
  assert.equal(controls.history[0].adjustmentType, "schedule_h1");
  assert.equal(controls.history[0].authorizationReference, "REG-2026-04");
  assert.equal(controls.history[0].previousValue, "24 individual units");
  assert.equal(controls.wasCommitted(), true);

  const unclassifiedBatch = makeBatch();
  const invalidControls = stubAdjustment(unclassifiedBatch, { is_schedule_h1: false });
  await assert.rejects(inventoryService.adjustInventory(11, {
    adjustment_type: "schedule_h1",
    expected_value: 24,
    new_value: 20,
    reason: "Damaged stock",
    authorization_reference: "REG-2026-04",
  }, 7, 42, "alice"), { code: "INVENTORY_ADJUSTMENT_INVALID" });
  assert.equal(unclassifiedBatch.quantity, 24);
  assert.equal(invalidControls.history.length, 0);
  assert.equal(invalidControls.wasRolledBack(), true);
});

test("rack location adjustment checks the expected location before saving", async () => {
  const batch = makeBatch();
  const controls = stubAdjustment(batch);

  await inventoryService.adjustInventory(11, {
    adjustment_type: "rack_location",
    expected_value: "A-1",
    new_value: "B-4",
    reason: "Storage reorganization",
  }, 7, 42, "alice");

  assert.equal(batch.location, "B-4");
  assert.equal(controls.history[0].previousValue, "A-1");
  assert.equal(controls.history[0].updatedValue, "B-4");
  assert.equal(controls.wasCommitted(), true);

  await assert.rejects(inventoryService.adjustInventory(11, {
    adjustment_type: "rack_location",
    expected_value: "stale",
    new_value: "C-2",
    reason: "Retry",
  }, 7, 42, "alice"), { code: "INVENTORY_ADJUSTMENT_CONFLICT" });
});

test("adjustment validation requires a reason and regulated authorization", () => {
  const base = {
    adjustment_type: "narcotic",
    expected_value: 8,
    new_value: 7,
    reason: "Stock count",
    authorization_reference: "AUTH-007",
  };
  assert.equal(inventoryAdjustmentSchema.validate(base).error, undefined);
  assert.ok(inventoryAdjustmentSchema.validate({ ...base, reason: " " }).error);
  assert.ok(inventoryAdjustmentSchema.validate({ ...base, authorization_reference: "" }).error);
  assert.ok(inventoryAdjustmentSchema.validate({
    adjustment_type: "selling_price",
    expected_value: 4,
    new_value: 4.25,
    reason: "Updated price",
  }).error);
});
