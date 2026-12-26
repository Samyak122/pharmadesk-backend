const InventoryService = require("../services/inventoryService");
const Medicine = require("../models/Medicine");

exports.createInventory = async (req, res) => {
  try {
    const {
      medicine_id,
      batch_no,
      expiry_date,
      quantity,
      units_per_pack,
      unit_cost,
      selling_price,
      min_stock,
      location,
    } = req.body;

    if (!medicine_id || !batch_no || !expiry_date || quantity === undefined) {
      return res.status(400).json({
        message: "medicine_id, batch_no, expiry_date, and quantity are required",
      });
    }

    const medicine = await Medicine.findByPk(medicine_id);
    if (!medicine) {
      return res.status(404).json({ message: "Medicine not found" });
    }

    if (Number(quantity) < 0) {
      return res.status(400).json({ message: "quantity cannot be negative" });
    }

    const inventory = await InventoryService.createInventory(
      {
        medicine_id,
        batch_no,
        expiry_date,
        quantity: Number(quantity),
        units_per_pack: Number(units_per_pack || 1),
        unit_cost: Number(unit_cost || 0),
        selling_price: Number(selling_price || 0),
        min_stock: Number(min_stock || 5),
        location,
      },
      req.user?.pharmacy_id
    );

    res.status(201).json({
      message: "Inventory added successfully",
      data: inventory,
    });
  } catch (error) {
    console.error(error);
    const status = error.message && error.message.includes("already exists") ? 400 : 500;
    res.status(status).json({ message: error.message || "Server Error" });
  }
};

exports.getInventory = async (req, res) => {
  try {
    const batches = await InventoryService.listInventory({
      search: req.query.search,
      lowStock: req.query.lowStock === "true",
      lowStockThreshold: req.query.lowStockThreshold ? Number(req.query.lowStockThreshold) : 0,
      expiringSoon: req.query.expiringSoon,
      expired: req.query.expired === "true",
      medicine_id: req.query.medicine_id ? Number(req.query.medicine_id) : null,
      includeSuppliers: req.query.includeSuppliers !== "false",
      pharmacyId: req.user?.pharmacy_id,
    });

    const formatted = batches.map((batch) => {
      const data = typeof batch.toJSON === "function" ? batch.toJSON() : batch;
      return {
        ...data,
        ...InventoryService.calculateBatchMetrics(data),
      };
    });

    res.json(formatted);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server Error" });
  }
};

exports.updateInventory = async (req, res) => {
  try {
    const { stock_id } = req.params;
    const payload = req.body;

    if (payload.quantity !== undefined && Number(payload.quantity) < 0) {
      return res.status(400).json({ message: "quantity cannot be negative" });
    }

    const updated = await InventoryService.updateInventory(
      Number(stock_id),
      payload,
      req.user?.pharmacy_id,
      req.user?.user_id,
      req.user?.username
    );
    if (!updated) {
      return res.status(404).json({ message: "Inventory batch not found" });
    }

    res.json({ message: "Inventory updated successfully", data: updated });
  } catch (error) {
    console.error(error);
    if (error.code === "INVENTORY_ADJUSTMENT_CONFLICT" || error.code === "PRICE_ADJUSTMENT_CONFLICT") {
      return res.status(409).json({ message: error.message });
    }
    if (error.code === "INVENTORY_ADJUSTMENT_INVALID" || error.code === "PRICE_ADJUSTMENT_INVALID") {
      return res.status(400).json({ message: error.message });
    }
    const status = error.message && error.message.includes("already exists") ? 400 : 500;
    res.status(status).json({ message: error.message || "Server Error" });
  }
};

exports.updateInventoryLocation = async (req, res) => {
  try {
    const updated = await InventoryService.updateInventoryLocation(
      Number(req.params.stock_id),
      req.body.location,
      req.user?.pharmacy_id,
      req.user?.user_id,
      req.user?.username,
      req.body.reason
    );
    if (!updated) {
      return res.status(404).json({ message: "Inventory batch not found" });
    }

    res.json({ message: "Rack location updated successfully", data: updated });
  } catch (error) {
    console.error(error);
    if (error.code === "INVENTORY_ADJUSTMENT_CONFLICT") {
      return res.status(409).json({ message: error.message });
    }
    if (error.code === "INVENTORY_ADJUSTMENT_INVALID") {
      return res.status(400).json({ message: error.message });
    }
    const status = error.message === "location must be between 1 and 100 characters" ? 400 : 500;
    res.status(status).json({ message: error.message || "Server Error" });
  }
};

exports.adjustSellingPrice = async (req, res) => {
  try {
    const updated = await InventoryService.adjustSellingPrice(
      Number(req.params.stock_id),
      req.body,
      req.user?.pharmacy_id,
      req.user?.user_id,
      req.user?.username
    );
    if (!updated) {
      return res.status(404).json({ message: "Inventory batch not found" });
    }

    res.json({
      message: "Selling price updated successfully",
      data: updated,
    });
  } catch (error) {
    console.error(error);
    if (error.code === "PRICE_ADJUSTMENT_CONFLICT") {
      return res.status(409).json({ message: error.message });
    }
    if (error.code === "PRICE_ADJUSTMENT_INVALID") {
      return res.status(400).json({ message: error.message });
    }
    res.status(500).json({ message: error.message || "Server Error" });
  }
};

exports.adjustInventory = async (req, res) => {
  try {
    const updated = await InventoryService.adjustInventory(
      Number(req.params.stock_id),
      req.body,
      req.user?.pharmacy_id,
      req.user?.user_id,
      req.user?.username
    );
    if (!updated) {
      return res.status(404).json({ message: "Inventory batch not found" });
    }

    res.json({ message: "Inventory adjustment saved successfully", data: updated });
  } catch (error) {
    console.error(error);
    if (error.code === "INVENTORY_ADJUSTMENT_CONFLICT" || error.code === "PRICE_ADJUSTMENT_CONFLICT") {
      return res.status(409).json({ message: error.message });
    }
    if (error.code === "INVENTORY_ADJUSTMENT_INVALID" || error.code === "PRICE_ADJUSTMENT_INVALID") {
      return res.status(400).json({ message: error.message });
    }
    res.status(500).json({ message: error.message || "Server Error" });
  }
};

exports.getInventoryAdjustmentHistory = async (req, res) => {
  try {
    const rawStockId = req.query.stock_id;
    const stockId = rawStockId === undefined ? null : Number(rawStockId);
    if (stockId !== null && (!Number.isInteger(stockId) || stockId <= 0)) {
      return res.status(400).json({ message: "stock_id must be a positive integer" });
    }

    const history = await InventoryService.getInventoryAdjustmentHistory(
      req.user?.pharmacy_id,
      stockId
    );
    res.json(history);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: error.message || "Server Error" });
  }
};

exports.deleteInventory = async (req, res) => {
  try {
    const { stock_id } = req.params;
    const removed = await InventoryService.deleteInventory(Number(stock_id), req.user?.pharmacy_id);

    if (!removed) {
      return res.status(404).json({ message: "Inventory batch not found" });
    }

    res.json({ message: "Inventory batch deleted successfully" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server Error" });
  }
};

exports.getFefoBatches = async (req, res) => {
  try {
    const medicineId = Number(req.query.medicine_id);
    if (!medicineId) {
      return res.status(400).json({ message: "medicine_id is required" });
    }

    const batches = await InventoryService.getFefoBatches(medicineId, req.user?.pharmacy_id);
    res.json(batches);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server Error" });
  }
};

exports.searchStock = async (req, res) => {
  try {
    const query = req.query.q || req.query.search || "";
    if (!query) {
      return res.status(400).json({ message: "Search query is required" });
    }

    const stock = await InventoryService.searchStock(query, req.user?.pharmacy_id);
    res.json(stock);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server Error" });
  }
};
