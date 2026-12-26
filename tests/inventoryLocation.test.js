const assert = require("node:assert/strict");
const test = require("node:test");
const Inventory = require("../src/models/Inventory");
const inventoryService = require("../src/services/inventoryService");
const { inventoryLocationUpdateSchema } = require("../src/utils/validation");

test("rack location update changes only the selected pharmacy batch location", async () => {
  const originalFindOne = Inventory.findOne;
  const records = [
    {
      stock_id: 11,
      pharmacy_id: 7,
      batch_no: "BATCH-A",
      quantity: 24,
      units_per_pack: 10,
      unit_cost: "2.50",
      selling_price: "4.00",
      expiry_date: "2027-01-01",
      location: "A-1",
      is_active: true,
      update: async function (payload) {
        Object.assign(this, payload);
      },
    },
    {
      stock_id: 12,
      pharmacy_id: 7,
      batch_no: "BATCH-B",
      quantity: 18,
      location: "A-2",
    },
  ];
  const unchangedBatch = { ...records[1] };
  let lookup;
  let updatePayload;
  records[0].update = async function (payload) {
    updatePayload = payload;
    Object.assign(this, payload);
  };
  Inventory.findOne = async (options) => {
    lookup = options.where;
    return records.find((record) =>
      record.stock_id === options.where.stock_id
      && record.pharmacy_id === options.where.pharmacy_id
      && record.is_active === options.where.is_active
    ) || null;
  };

  try {
    const updated = await inventoryService.updateInventoryLocation(11, "  B-4  ", 7);
    assert.equal(updated, records[0]);
    assert.deepEqual(lookup, { stock_id: 11, pharmacy_id: 7, is_active: true });
    assert.deepEqual(updatePayload, { location: "B-4" });
    assert.equal(records[0].location, "B-4");
    assert.deepEqual(
      {
        quantity: records[0].quantity,
        units_per_pack: records[0].units_per_pack,
        unit_cost: records[0].unit_cost,
        selling_price: records[0].selling_price,
        batch_no: records[0].batch_no,
        expiry_date: records[0].expiry_date,
      },
      {
        quantity: 24,
        units_per_pack: 10,
        unit_cost: "2.50",
        selling_price: "4.00",
        batch_no: "BATCH-A",
        expiry_date: "2027-01-01",
      }
    );
    assert.deepEqual(records[1], unchangedBatch);
  } finally {
    Inventory.findOne = originalFindOne;
  }
});

test("rack location update cannot find a batch outside the requested pharmacy", async () => {
  const originalFindOne = Inventory.findOne;
  const otherPharmacyBatch = {
    stock_id: 11,
    pharmacy_id: 7,
    is_active: true,
    update: async () => assert.fail("A batch from another pharmacy must not be updated"),
  };
  Inventory.findOne = async ({ where }) => {
    assert.deepEqual(where, { stock_id: 11, pharmacy_id: 99, is_active: true });
    return where.pharmacy_id === otherPharmacyBatch.pharmacy_id ? otherPharmacyBatch : null;
  };

  try {
    const result = await inventoryService.updateInventoryLocation(11, "B-4", 99);
    assert.equal(result, null);
  } finally {
    Inventory.findOne = originalFindOne;
  }
});

test("rack location validation rejects empty locations and trims valid locations", async () => {
  assert.equal(inventoryLocationUpdateSchema.validate({ location: "   " }).error !== undefined, true);
  const { error, value } = inventoryLocationUpdateSchema.validate({
    location: " B-4 ",
    reason: "Moved for reorganization",
  });
  assert.equal(error, undefined);
  assert.deepEqual(value, { location: "B-4", reason: "Moved for reorganization" });
  await assert.rejects(inventoryService.updateInventoryLocation(11, " ", 7), /location must be between/);
});

test("existing quantity and classification updates remain supported", async () => {
  const originalFindOne = Inventory.findOne;
  const batch = {
    medicine: {
      update: async (payload) => {
        batch.medicinePayload = payload;
      },
    },
    update: async (payload) => {
      batch.inventoryPayload = payload;
    },
  };
  Inventory.findOne = async () => batch;

  try {
    await inventoryService.updateInventory(11, { quantity: 30, is_narcotic: true }, 7);
    assert.deepEqual(batch.inventoryPayload, { quantity: 30 });
    assert.deepEqual(batch.medicinePayload, { is_narcotic: true });
  } finally {
    Inventory.findOne = originalFindOne;
  }
});
