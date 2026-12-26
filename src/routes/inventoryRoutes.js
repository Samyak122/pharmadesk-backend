const express = require("express");
const router = express.Router();
const inventoryController = require("../controllers/inventoryController");
const {
  validate,
  inventorySchema,
  inventoryUpdateSchema,
  inventoryLocationUpdateSchema,
  inventoryPriceAdjustmentSchema,
  inventoryAdjustmentSchema,
} = require("../utils/validation");

router.post("/", validate(inventorySchema), inventoryController.createInventory);
router.get("/adjustment-history", inventoryController.getInventoryAdjustmentHistory);
router.get("/", inventoryController.getInventory);
router.get("/search", inventoryController.searchStock);
router.get("/fefo", inventoryController.getFefoBatches);
router.patch("/:stock_id/adjustment", validate(inventoryAdjustmentSchema), inventoryController.adjustInventory);
router.patch("/:stock_id/location", validate(inventoryLocationUpdateSchema), inventoryController.updateInventoryLocation);
router.patch("/:stock_id/selling-price", validate(inventoryPriceAdjustmentSchema), inventoryController.adjustSellingPrice);
router.put("/:stock_id", validate(inventoryUpdateSchema), inventoryController.updateInventory);
router.delete("/:stock_id", inventoryController.deleteInventory);

module.exports = router;
