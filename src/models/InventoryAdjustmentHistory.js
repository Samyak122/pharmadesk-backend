const { DataTypes } = require("sequelize");
const sequelize = require("../config/database");
const User = require("./User");

const InventoryAdjustmentHistory = sequelize.define(
  "InventoryAdjustmentHistory",
  {
    inventory_price_history_id: {
      type: DataTypes.BIGINT,
      primaryKey: true,
      autoIncrement: true,
    },
    medicine_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "medicine_master", key: "medicine_id" },
    },
    stock_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "inventory", key: "stock_id" },
    },
    previous_selling_price: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: true,
    },
    new_selling_price: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: true,
    },
    adjustment_scope: {
      type: DataTypes.STRING(20),
      allowNull: true,
    },
    adjusted_by: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: User, key: "user_id" },
    },
    adjustment_type: {
      type: DataTypes.STRING(30),
      allowNull: false,
      defaultValue: "selling_price",
    },
    previous_value: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    updated_value: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    reason: DataTypes.TEXT,
    authorization_reference: DataTypes.STRING(200),
    adjusted_by_name: DataTypes.STRING(100),
    adjusted_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    tableName: "inventory_price_history",
    timestamps: false,
  }
);

module.exports = InventoryAdjustmentHistory;
