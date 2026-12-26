const { Op, QueryTypes } = require("sequelize");
const sequelize = require("../config/database");
const Inventory = require("../models/Inventory");
const Medicine = require("../models/Medicine");
const PurchaseItem = require("../models/PurchaseItem");
const Purchase = require("../models/Purchase");
const Supplier = require("../models/Supplier");

function calculateBatchMetrics(batch) {
  const quantity = Number(batch?.quantity ?? 0);
  const reorderPoint = Math.max(5, Math.floor(quantity * 0.5));
  const isLowStock = quantity <= reorderPoint;

  const expiryDate = batch?.expiry_date ? new Date(batch.expiry_date) : null;
  const now = new Date();
  const daysToExpiry = expiryDate
    ? Math.ceil((expiryDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
    : null;

  return {
    availableQuantity: quantity,
    reorderPoint,
    isLowStock,
    daysToExpiry,
    isExpiringSoon: daysToExpiry !== null && daysToExpiry <= 30 && daysToExpiry >= 0,
    isExpired: daysToExpiry !== null && daysToExpiry < 0,
  };
}

async function listInventory(filters = {}) {
  const where = {
    is_active: true,
    pharmacy_id: filters.pharmacyId,
    ...(filters.medicine_id ? { medicine_id: filters.medicine_id } : {}),
    ...(filters.lowStock ? { quantity: { [Op.lte]: filters.lowStockThreshold ?? 0 } } : {}),
  };

  if (filters.search) {
    const matchingMedicines = await Medicine.findAll({
      where: {
        medicine_name: {
          [Op.iLike]: `%${filters.search}%`,
        },
      },
      attributes: ["medicine_id"],
      raw: true,
    });

    const medicineIds = matchingMedicines.map((item) => item.medicine_id);

    if (medicineIds.length === 0) {
      return [];
    }

    where.medicine_id = {
      [Op.in]: medicineIds,
    };
  }

  if (filters.expiringSoon) {
    const days = Number(filters.expiringSoon) || 30;
    const maxDate = new Date();
    maxDate.setDate(maxDate.getDate() + days);

    where.expiry_date = {
      [Op.lte]: maxDate.toISOString().slice(0, 10),
    };
  }

  if (filters.expired) {
    const today = new Date().toISOString().slice(0, 10);
    where.expiry_date = {
      [Op.lt]: today,
    };
  }

  const batches = await Inventory.findAll({
    where,
    include: [
      {
        model: Medicine,
        as: "medicine",
        attributes: ["medicine_id", "medicine_name", "manufacturer", "composition", "is_narcotic", "is_schedule_h1"],
      },
      ...(filters.includeSuppliers === false ? [] : [{
        model: PurchaseItem,
        as: "purchaseItems",
        attributes: ["purchase_item_id"],
        required: false,
        where: { pharmacy_id: filters.pharmacyId },
        include: [{
          model: Purchase,
          as: "purchase",
          attributes: ["purchase_id"],
          required: false,
          where: { pharmacy_id: filters.pharmacyId },
          include: [{
            model: Supplier,
            as: "supplier",
            attributes: ["supplier_id", "supplier_name"],
            required: false,
            where: { pharmacy_id: filters.pharmacyId },
          }],
        }],
      }]),
    ],
    order: [["expiry_date", "ASC"], ["quantity", "DESC"]],
    raw: false,
  });

  return batches.map((batch) => {
    const result = batch.toJSON();
    const supplierNames = [...new Set((result.purchaseItems || [])
      .map((item) => item.purchase?.supplier?.supplier_name)
      .filter(Boolean))];
    delete result.purchaseItems;
    result.supplier_name = supplierNames.length ? supplierNames.join(", ") : "Not specified";
    return result;
  });
}

async function getFefoBatches(medicineId, pharmacyId) {
  return Inventory.findAll({
    where: {
      medicine_id: medicineId,
      pharmacy_id: pharmacyId,
      is_active: true,
      quantity: { [Op.gt]: 0 },
    },
    order: [["expiry_date", "ASC"]],
    include: [
      {
        model: Medicine,
        as: "medicine",
        attributes: ["medicine_id", "medicine_name", "manufacturer", "is_narcotic", "is_schedule_h1"],
      },
    ],
  });
}

async function searchStock(query, pharmacyId) {
  if (!query) {
    return [];
  }

  const matchingMedicines = await Medicine.findAll({
    where: {
      medicine_name: {
        [Op.iLike]: `%${query}%`,
      },
    },
    attributes: ["medicine_id", "medicine_name", "manufacturer", "composition", "is_narcotic", "is_schedule_h1"],
    raw: true,
  });

  if (matchingMedicines.length === 0) {
    return [];
  }

  const medicineIds = matchingMedicines.map((item) => item.medicine_id);

  const batches = await Inventory.findAll({
    where: {
      medicine_id: { [Op.in]: medicineIds },
      pharmacy_id: pharmacyId,
      is_active: true,
      quantity: { [Op.gt]: 0 },
    },
    include: [
      {
        model: Medicine,
        as: "medicine",
        attributes: ["medicine_id", "medicine_name", "manufacturer", "composition"],
      },
    ],
    order: [["expiry_date", "ASC"], ["quantity", "DESC"]],
  });

  return batches.map((batch) => ({
    stock_id: batch.stock_id,
    medicine_id: batch.medicine_id,
    medicine_name: batch.medicine?.medicine_name,
    manufacturer: batch.medicine?.manufacturer,
    composition: batch.medicine?.composition,
    batch_no: batch.batch_no,
    expiry_date: batch.expiry_date,
    quantity: batch.quantity,
    units_per_pack: batch.units_per_pack,
    selling_price: batch.selling_price,
    location: batch.location,
    is_narcotic: batch.medicine?.is_narcotic,
    is_schedule_h1: batch.medicine?.is_schedule_h1,
  }));
}

async function createInventory(payload, pharmacyId) {
  const existingBatch = await Inventory.findOne({
    where: { pharmacy_id: pharmacyId, batch_no: payload.batch_no },
  });

  if (existingBatch) {
    throw new Error("Inventory batch with this batch number already exists in your pharmacy.");
  }

  return Inventory.create({ ...payload, pharmacy_id: pharmacyId });
}

async function updateInventory(stockId, payload, pharmacyId, userId, userName) {
  const batch = await Inventory.findOne({
    where: { stock_id: stockId, pharmacy_id: pharmacyId, is_active: true },
    include: [{ model: Medicine, as: "medicine", attributes: ["medicine_id", "is_narcotic", "is_schedule_h1"] }],
  });

  if (!batch) {
    return null;
  }

  if (payload.batch_no && payload.batch_no !== batch.batch_no) {
    const duplicateBatch = await Inventory.findOne({
      where: { pharmacy_id: pharmacyId, batch_no: payload.batch_no, stock_id: { [Op.ne]: stockId } },
    });

    if (duplicateBatch) {
      throw new Error("Inventory batch with this batch number already exists in your pharmacy.");
    }
  }

  let stockAdjustment = null;
  let quantityWasAdjusted = false;
  let locationWasAdjusted = false;
  const quantityChanged = payload.quantity !== undefined && Number(payload.quantity) !== Number(batch.quantity);
  const packSizeChanged = payload.units_per_pack !== undefined
    && Number(payload.units_per_pack) !== Number(batch.units_per_pack);
  if (userId && (quantityChanged || packSizeChanged)) {
    stockAdjustment = await adjustInventory(stockId, {
      adjustment_type: "quantity",
      expected_value: Number(batch.quantity),
      new_value: payload.quantity === undefined ? Number(batch.quantity) : Number(payload.quantity),
      ...(packSizeChanged ? {
        expected_units_per_pack: Number(batch.units_per_pack),
        new_units_per_pack: Number(payload.units_per_pack),
      } : {}),
      reason: payload.reason?.trim() || "Inventory quantity updated",
    }, pharmacyId, userId, userName);
    if (!stockAdjustment) {
      return null;
    }
    quantityWasAdjusted = true;
  }

  if (userId && payload.location !== undefined && String(payload.location).trim() !== String(batch.location ?? "")) {
    stockAdjustment = await updateInventoryLocation(
      stockId,
      payload.location,
      pharmacyId,
      userId,
      userName,
      payload.reason
    );
    if (!stockAdjustment) {
      return null;
    }
    locationWasAdjusted = true;
  }

  const medicinePayload = {};
  if (payload.is_narcotic !== undefined) {
    medicinePayload.is_narcotic = Boolean(payload.is_narcotic);
  }
  if (payload.is_schedule_h1 !== undefined) {
    medicinePayload.is_schedule_h1 = Boolean(payload.is_schedule_h1);
  }

  if (Object.keys(medicinePayload).length > 0 && batch.medicine) {
    await batch.medicine.update(medicinePayload);
  }

  const { is_narcotic, is_schedule_h1, reason, ...inventoryPayload } = payload;
  if (quantityWasAdjusted) {
    delete inventoryPayload.quantity;
    delete inventoryPayload.units_per_pack;
  }
  if (locationWasAdjusted) {
    delete inventoryPayload.location;
  }
  if (Object.keys(inventoryPayload).length > 0) {
    await batch.update(inventoryPayload);
  }
  return stockAdjustment || batch;
}

async function updateInventoryLocation(stockId, location, pharmacyId, userId, userName, reason) {
  const normalizedLocation = typeof location === "string" ? location.trim() : "";
  if (!normalizedLocation || normalizedLocation.length > 100) {
    throw new Error("location must be between 1 and 100 characters");
  }

  const batch = await Inventory.findOne({
    where: { stock_id: stockId, pharmacy_id: pharmacyId, is_active: true },
  });

  if (!batch) {
    return null;
  }

  if (userId) {
    return adjustInventory(stockId, {
      adjustment_type: "rack_location",
      expected_value: String(batch.location ?? ""),
      new_value: normalizedLocation,
      reason: reason?.trim() || "Rack location updated",
    }, pharmacyId, userId, userName);
  }

  await batch.update({ location: normalizedLocation });
  return batch;
}

async function adjustSellingPrice(stockId, adjustment, pharmacyId, userId, userName) {
  const { new_selling_price: newSellingPrice, expected_selling_price: expectedSellingPrice, scope } = adjustment;
  if (
    !Number.isFinite(Number(newSellingPrice))
    || Number(newSellingPrice) < 0
    || Number(newSellingPrice) > 9999999999.99
    || !Number.isFinite(Number(expectedSellingPrice))
    || Number(expectedSellingPrice) < 0
    || !["selected_batch", "all_batches"].includes(scope)
  ) {
    const invalid = new Error("A valid non-negative price, expected price, and adjustment scope are required.");
    invalid.code = "PRICE_ADJUSTMENT_INVALID";
    throw invalid;
  }
  const transaction = await sequelize.transaction();

  try {
    const selectedBatch = await Inventory.findOne({
      where: { stock_id: stockId, pharmacy_id: pharmacyId, is_active: true },
      transaction,
    });

    if (!selectedBatch) {
      await transaction.rollback();
      return null;
    }

    const medicine = await Medicine.findByPk(selectedBatch.medicine_id, {
      transaction,
      lock: transaction.LOCK?.UPDATE,
    });
    if (!medicine) {
      await transaction.rollback();
      return null;
    }

    const where = {
      medicine_id: selectedBatch.medicine_id,
      pharmacy_id: pharmacyId,
      is_active: true,
    };
    if (scope === "selected_batch") {
      where.stock_id = stockId;
    }
    const batches = await Inventory.findAll({
      where,
      transaction,
      lock: transaction.LOCK?.UPDATE,
      order: [["stock_id", "ASC"]],
    });
    const lockedSelectedBatch = batches.find((batch) => Number(batch.stock_id) === Number(stockId));
    if (!lockedSelectedBatch) {
      await transaction.rollback();
      return null;
    }

    if (Number(lockedSelectedBatch.selling_price) !== Number(expectedSellingPrice)) {
      const conflict = new Error("Selling price changed since this batch was loaded. Refresh and try again.");
      conflict.code = "PRICE_ADJUSTMENT_CONFLICT";
      throw conflict;
    }
    if (scope === "selected_batch" && Number(lockedSelectedBatch.selling_price) === Number(newSellingPrice)) {
      const invalid = new Error("The new selling price must be different from the current price.");
      invalid.code = "PRICE_ADJUSTMENT_INVALID";
      throw invalid;
    }

    const updatedBatches = [];
    for (const batch of batches) {
      const previousSellingPrice = Number(batch.selling_price);
      if (previousSellingPrice === Number(newSellingPrice)) {
        continue;
      }
      await batch.update({ selling_price: newSellingPrice }, { transaction });
      await sequelize.query(
        `INSERT INTO inventory_price_history
          (medicine_id, stock_id, previous_selling_price, new_selling_price, adjustment_scope, adjusted_by,
           adjustment_type, previous_value, updated_value, reason, authorization_reference, adjusted_by_name)
         VALUES
          (:medicineId, :stockId, :previousSellingPrice, :newSellingPrice, :scope, :userId,
           'selling_price', :previousValue, :updatedValue, :reason, NULL, :userName)`,
        {
          replacements: {
            medicineId: batch.medicine_id,
            stockId: batch.stock_id,
            previousSellingPrice,
            newSellingPrice,
            scope,
            userId,
            previousValue: String(previousSellingPrice),
            updatedValue: String(Number(newSellingPrice)),
            reason: adjustment.reason?.trim() || "Selling price updated",
            userName: adjustment.user_name || userName || "Staff",
          },
          transaction,
        }
      );
      updatedBatches.push(batch);
    }

    if (updatedBatches.length === 0) {
      const invalid = new Error("All active batches already have this selling price.");
      invalid.code = "PRICE_ADJUSTMENT_INVALID";
      throw invalid;
    }

    await transaction.commit();
    return updatedBatches;
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}

async function adjustInventory(stockId, adjustment, pharmacyId, userId, userName) {
  if (adjustment.adjustment_type === "selling_price") {
    return adjustSellingPrice(stockId, {
      new_selling_price: adjustment.new_value,
      expected_selling_price: adjustment.expected_value,
      scope: adjustment.scope,
      reason: adjustment.reason,
      user_name: userName,
    }, pharmacyId, userId);
  }

  const transaction = await sequelize.transaction();

  try {
    const batch = await Inventory.findOne({
      where: { stock_id: stockId, pharmacy_id: pharmacyId, is_active: true },
      transaction,
      lock: transaction.LOCK?.UPDATE,
    });

    if (!batch) {
      await transaction.rollback();
      return null;
    }

    const type = adjustment.adjustment_type;
    const currentValue = type === "rack_location" ? String(batch.location ?? "") : Number(batch.quantity);
    const expectedValue = type === "rack_location" ? String(adjustment.expected_value ?? "") : Number(adjustment.expected_value);
    if (currentValue !== expectedValue) {
      const conflict = new Error("Inventory changed since it was loaded. Refresh and try again.");
      conflict.code = "INVENTORY_ADJUSTMENT_CONFLICT";
      throw conflict;
    }

    if (type === "schedule_h1" || type === "narcotic") {
      const medicine = await Medicine.findByPk(batch.medicine_id, {
        transaction,
        lock: transaction.LOCK?.UPDATE,
      });
      const isRegulated = type === "schedule_h1"
        ? Boolean(medicine?.is_schedule_h1)
        : Boolean(medicine?.is_narcotic);
      if (!isRegulated) {
        const invalid = new Error("This medicine is not classified for the selected regulated stock adjustment.");
        invalid.code = "INVENTORY_ADJUSTMENT_INVALID";
        throw invalid;
      }
    }

    const nextValue = type === "rack_location" ? adjustment.new_value.trim() : Number(adjustment.new_value);
    const previousUnitsPerPack = Number(batch.units_per_pack);
    const updateValues = type === "rack_location" ? { location: nextValue } : { quantity: nextValue };
    if (adjustment.new_units_per_pack !== undefined) {
      if (type !== "quantity") {
        const invalid = new Error("Units per pack can only be changed during a drug quantity adjustment.");
        invalid.code = "INVENTORY_ADJUSTMENT_INVALID";
        throw invalid;
      }
      if (previousUnitsPerPack !== Number(adjustment.expected_units_per_pack)) {
        const conflict = new Error("Units per pack changed since it was loaded. Refresh and try again.");
        conflict.code = "INVENTORY_ADJUSTMENT_CONFLICT";
        throw conflict;
      }
      updateValues.units_per_pack = Number(adjustment.new_units_per_pack);
    }
    if (currentValue === nextValue && (
      adjustment.new_units_per_pack === undefined
      || previousUnitsPerPack === Number(adjustment.new_units_per_pack)
    )) {
      const invalid = new Error("The new value must be different from the current value.");
      invalid.code = "INVENTORY_ADJUSTMENT_INVALID";
      throw invalid;
    }

    await batch.update(updateValues, { transaction });
    const suffix = type === "rack_location" ? "" : " individual units";
    const previousValue = adjustment.new_units_per_pack === undefined
      ? `${currentValue}${suffix}`
      : `${currentValue} individual units; ${previousUnitsPerPack} units per pack`;
    const updatedValue = adjustment.new_units_per_pack === undefined
      ? `${nextValue}${suffix}`
      : `${nextValue} individual units; ${Number(adjustment.new_units_per_pack)} units per pack`;
    const adjustmentType = type === "quantity"
      ? "quantity"
      : type === "rack_location"
        ? "rack_location"
        : type;

    await sequelize.query(
      `INSERT INTO inventory_price_history
        (medicine_id, stock_id, adjusted_by, adjustment_type, previous_value, updated_value,
         reason, authorization_reference, adjusted_by_name)
       VALUES
        (:medicineId, :stockId, :userId, :adjustmentType, :previousValue, :updatedValue,
         :reason, :authorizationReference, :userName)`,
      {
        replacements: {
          medicineId: batch.medicine_id,
          stockId: batch.stock_id,
          userId,
          adjustmentType,
          previousValue,
          updatedValue,
          reason: adjustment.reason.trim(),
          authorizationReference: adjustment.authorization_reference || null,
          userName,
        },
        transaction,
      }
    );

    await transaction.commit();
    return batch;
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}

async function getInventoryAdjustmentHistory(pharmacyId, stockId) {
  const stockFilter = stockId ? "AND h.stock_id = :stockId" : "";
  return sequelize.query(
    `SELECT
       h.inventory_price_history_id AS adjustment_id,
       h.medicine_id,
       h.stock_id,
       m.medicine_name,
       i.batch_no,
       h.adjustment_type,
       h.previous_value,
       h.updated_value,
       h.reason,
       h.authorization_reference,
       h.adjusted_at,
       COALESCE(h.adjusted_by_name, u.username, 'Staff') AS staff_name
     FROM inventory_price_history h
     JOIN inventory i ON i.stock_id = h.stock_id
     JOIN medicine_master m ON m.medicine_id = h.medicine_id
     LEFT JOIN users u ON u.user_id = h.adjusted_by
     WHERE i.pharmacy_id = :pharmacyId
       ${stockFilter}
     ORDER BY h.adjusted_at DESC, h.inventory_price_history_id DESC
     LIMIT 200`,
    {
      replacements: { pharmacyId, ...(stockId ? { stockId } : {}) },
      type: QueryTypes.SELECT,
    }
  );
}

async function deleteInventory(stockId, pharmacyId) {
  const batch = await Inventory.findOne({
    where: { stock_id: stockId, pharmacy_id: pharmacyId, is_active: true },
  });

  if (!batch) {
    return null;
  }

  await batch.update({ is_active: false });
  return true;
}

module.exports = {
  calculateBatchMetrics,
  listInventory,
  getFefoBatches,
  searchStock,
  createInventory,
  updateInventory,
  updateInventoryLocation,
  adjustSellingPrice,
  adjustInventory,
  getInventoryAdjustmentHistory,
  deleteInventory,
};
