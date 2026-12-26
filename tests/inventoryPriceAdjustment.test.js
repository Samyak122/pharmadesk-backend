const assert = require("node:assert/strict");
const test = require("node:test");
const sequelize = require("../src/config/database");
const Inventory = require("../src/models/Inventory");
const Medicine = require("../src/models/Medicine");
const inventoryService = require("../src/services/inventoryService");
const {
  inventoryPriceAdjustmentSchema,
  inventoryUpdateSchema,
} = require("../src/utils/validation");

const original = {
  transaction: sequelize.transaction,
  query: sequelize.query,
  findOne: Inventory.findOne,
  findAll: Inventory.findAll,
  findByPk: Medicine.findByPk,
};

test.afterEach(() => {
  sequelize.transaction = original.transaction;
  sequelize.query = original.query;
  Inventory.findOne = original.findOne;
  Inventory.findAll = original.findAll;
  Medicine.findByPk = original.findByPk;
});

function stubPriceAdjustment(rows) {
  const history = [];
  let committed = false;
  let rolledBack = false;
  const transaction = {
    LOCK: { UPDATE: "UPDATE" },
    commit: async () => { committed = true; },
    rollback: async () => { rolledBack = true; },
  };
  sequelize.transaction = async () => transaction;
  Inventory.findOne = async ({ where }) => rows.find((row) => (
    row.stock_id === where.stock_id
    && row.pharmacy_id === where.pharmacy_id
    && row.is_active === where.is_active
  )) || null;
  Inventory.findAll = async ({ where }) => rows.filter((row) => (
    row.medicine_id === where.medicine_id
    && row.pharmacy_id === where.pharmacy_id
    && row.is_active === where.is_active
    && (where.stock_id === undefined || row.stock_id === where.stock_id)
  )).sort((a, b) => a.stock_id - b.stock_id);
  Medicine.findByPk = async () => ({ medicine_id: 15 });
  sequelize.query = async (sql, options) => history.push({ sql, ...options.replacements });
  return {
    history,
    wasCommitted: () => committed,
    wasRolledBack: () => rolledBack,
  };
}

function makeBatch(stock_id, overrides = {}) {
  const batch = {
    stock_id,
    medicine_id: 15,
    pharmacy_id: 7,
    selling_price: "2.50",
    unit_cost: "1.25",
    quantity: 24,
    units_per_pack: 10,
    batch_no: `B-${stock_id}`,
    expiry_date: "2028-01-01",
    is_active: true,
    async update(values) {
      Object.assign(this, values);
    },
    ...overrides,
  };
  return batch;
}

test("selected-batch adjustment changes only that batch and records its audit", async () => {
  const selected = makeBatch(1);
  const other = makeBatch(2);
  const controls = stubPriceAdjustment([selected, other]);

  const updated = await inventoryService.adjustSellingPrice(1, {
    new_selling_price: 3.75,
    expected_selling_price: 2.5,
    scope: "selected_batch",
  }, 7, 42);

  assert.deepEqual(updated, [selected]);
  assert.equal(selected.selling_price, 3.75);
  assert.equal(other.selling_price, "2.50");
  assert.equal(selected.unit_cost, "1.25");
  assert.equal(selected.quantity, 24);
  assert.equal(selected.units_per_pack, 10);
  assert.equal(selected.batch_no, "B-1");
  assert.equal(selected.expiry_date, "2028-01-01");
  assert.deepEqual(controls.history.map(({ medicineId, stockId, previousSellingPrice, newSellingPrice, scope, userId }) => ({
    medicineId, stockId, previousSellingPrice, newSellingPrice, scope, userId,
  })), [{
    medicineId: 15,
    stockId: 1,
    previousSellingPrice: 2.5,
    newSellingPrice: 3.75,
    scope: "selected_batch",
    userId: 42,
  }]);
  assert.equal(controls.wasCommitted(), true);
});

test("all-batch adjustment is pharmacy- and medicine-scoped and records each previous price", async () => {
  const selected = makeBatch(1);
  const sameMedicine = makeBatch(2, { selling_price: "4.00" });
  const otherPharmacy = makeBatch(3, { pharmacy_id: 8 });
  const otherMedicine = makeBatch(4, { medicine_id: 99 });
  const controls = stubPriceAdjustment([selected, sameMedicine, otherPharmacy, otherMedicine]);

  const updated = await inventoryService.adjustSellingPrice(1, {
    new_selling_price: 5,
    expected_selling_price: 2.5,
    scope: "all_batches",
  }, 7, 42);

  assert.deepEqual(updated, [selected, sameMedicine]);
  assert.equal(selected.selling_price, 5);
  assert.equal(sameMedicine.selling_price, 5);
  assert.equal(sameMedicine.unit_cost, "1.25");
  assert.equal(sameMedicine.quantity, 24);
  assert.equal(sameMedicine.units_per_pack, 10);
  assert.equal(otherPharmacy.selling_price, "2.50");
  assert.equal(otherMedicine.selling_price, "2.50");
  assert.deepEqual(controls.history.map(({ stockId, previousSellingPrice, newSellingPrice, scope, userId }) => ({
    stockId, previousSellingPrice, newSellingPrice, scope, userId,
  })), [
    { stockId: 1, previousSellingPrice: 2.5, newSellingPrice: 5, scope: "all_batches", userId: 42 },
    { stockId: 2, previousSellingPrice: 4, newSellingPrice: 5, scope: "all_batches", userId: 42 },
  ]);
  assert.equal(controls.wasCommitted(), true);
});

test("price adjustment validation rejects empty, negative, and over-precision values", () => {
  for (const price of ["", -0.01, 1.234]) {
    const { error } = inventoryPriceAdjustmentSchema.validate({
      new_selling_price: price,
      expected_selling_price: 2,
      scope: "selected_batch",
    });
    assert.ok(error, `expected invalid selling price ${price}`);
  }
  assert.ok(inventoryUpdateSchema.validate({ selling_price: 9 }).error);
});

test("a batch from another pharmacy cannot be adjusted", async () => {
  const foreignBatch = makeBatch(1);
  const controls = stubPriceAdjustment([foreignBatch]);

  const result = await inventoryService.adjustSellingPrice(1, {
    new_selling_price: 3,
    expected_selling_price: 2.5,
    scope: "selected_batch",
  }, 99, 42);

  assert.equal(result, null);
  assert.equal(foreignBatch.selling_price, "2.50");
  assert.equal(controls.history.length, 0);
  assert.equal(controls.wasRolledBack(), true);
});

test("stale expected price is rejected without updating inventory", async () => {
  const selected = makeBatch(1);
  const controls = stubPriceAdjustment([selected]);

  await assert.rejects(inventoryService.adjustSellingPrice(1, {
    new_selling_price: 3,
    expected_selling_price: 2,
    scope: "selected_batch",
  }, 7, 42), { code: "PRICE_ADJUSTMENT_CONFLICT" });

  assert.equal(selected.selling_price, "2.50");
  assert.equal(controls.history.length, 0);
  assert.equal(controls.wasRolledBack(), true);
});
