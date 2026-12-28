const Joi = require("joi");

const emailSchema = Joi.string().email({ tlds: { allow: false } }).trim();
const phoneSchema = Joi.string().pattern(/^[0-9+\-()\s]{7,15}$/).trim();
const positiveIntSchema = Joi.number().integer().positive();
const nonNegativeIntSchema = Joi.number().integer().min(0);
const dateSchema = Joi.date().iso();
const nullableDateSchema = Joi.alternatives().try(Joi.date().iso(), Joi.string().isoDate().allow(''), Joi.valid(null)).optional();
const nullableBooleanSchema = Joi.boolean().optional().allow(null);
const strongPasswordSchema = Joi.string()
  .min(10)
  .max(100)
  .pattern(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/);

const authRegisterSchema = Joi.object({
  username: Joi.string().trim().min(3).max(50).required(),
  password: Joi.string().min(6).max(100).required(),
  email: emailSchema.optional(),
  role: Joi.string().valid("Admin", "Pharmacist").required(),
  pharmacy_name: Joi.string().trim().max(200).optional(),
  owner_name: Joi.string().trim().max(200).optional(),
  phone: Joi.string().trim().max(30).optional(),
  gstin: Joi.string().trim().max(100).optional(),
  license_no: Joi.string().trim().max(100).optional(),
  license_number: Joi.string().trim().max(100).allow('').optional(),
  license_expiry_date: nullableDateSchema,
  pharmacy_email: emailSchema.optional(),
});

const authLoginSchema = Joi.object({
  username: Joi.string().trim().min(3).required(),
  password: Joi.string().min(6).required(),
});

const registerPharmacySchema = Joi.object({
  pharmacy_name: Joi.string().trim().min(2).max(200).required(),
  owner_name: Joi.string().trim().min(2).max(200).required(),
  email: emailSchema.allow("", null).optional(),
  phone: Joi.string().trim().max(30).allow("", null).optional(),
  gstin: Joi.string().trim().max(100).allow("", null).optional(),
  license_no: Joi.string().trim().max(100).allow("", null).optional(),
  license_expiry_date: nullableDateSchema,
  username: Joi.string().trim().min(3).max(50).required(),
  password: Joi.string().min(6).max(100).when("generate_temporary_password", {
    is: true,
    then: Joi.forbidden(),
    otherwise: Joi.required(),
  }),
  generate_temporary_password: Joi.boolean().default(false),
});

const changePasswordSchema = Joi.object({
  current_password: Joi.string().min(6).max(100).required().messages({
    "string.min": "Current password must contain at least 6 characters.",
    "any.required": "Current password is required.",
  }),
  new_password: strongPasswordSchema.invalid(Joi.ref("current_password")).required().messages({
    "string.min": "New password must contain at least 10 characters.",
    "string.pattern.base": "Use uppercase, lowercase, a number, and a symbol in the new password.",
    "any.invalid": "Choose a password different from your current password.",
    "any.required": "New password is required.",
  }),
  confirm_new_password: Joi.string().valid(Joi.ref("new_password")).required().messages({
    "any.only": "The new passwords do not match.",
    "any.required": "Confirm your new password.",
  }),
});

const inventorySchema = Joi.object({
  medicine_id: positiveIntSchema.required(),
  batch_no: Joi.string().trim().min(1).max(100).required(),
  expiry_date: Joi.string().required(),
  quantity: nonNegativeIntSchema.required(),
  units_per_pack: positiveIntSchema.optional().default(1),
  unit_cost: Joi.number().min(0).required(),
  selling_price: Joi.number().min(0).required(),
  min_stock: nonNegativeIntSchema.optional(),
  location: Joi.string().trim().max(100).optional(),
});

const inventoryUpdateSchema = Joi.object({
  batch_no: Joi.string().trim().min(1).max(100).optional(),
  expiry_date: Joi.string().optional(),
  quantity: nonNegativeIntSchema.optional(),
  units_per_pack: positiveIntSchema.optional(),
  unit_cost: Joi.number().min(0).optional(),
  selling_price: Joi.forbidden(),
  min_stock: nonNegativeIntSchema.optional(),
  location: Joi.string().trim().min(1).max(100).optional(),
  is_narcotic: Joi.boolean().optional(),
  is_schedule_h1: Joi.boolean().optional(),
  reason: Joi.string().trim().max(500).allow("").optional(),
});

const inventoryLocationUpdateSchema = Joi.object({
  location: Joi.string().trim().min(1).max(100).required(),
  reason: Joi.string().trim().max(500).allow("").optional(),
});

const inventoryPriceAdjustmentSchema = Joi.object({
  new_selling_price: Joi.number().min(0).max(9999999999.99).precision(2).strict().required(),
  expected_selling_price: Joi.number().min(0).max(9999999999.99).precision(2).strict().required(),
  scope: Joi.string().valid("selected_batch", "all_batches").required(),
  reason: Joi.string().trim().max(500).allow("").optional(),
});

const inventoryAdjustmentSchema = Joi.object({
  adjustment_type: Joi.string().valid("quantity", "schedule_h1", "narcotic", "rack_location", "selling_price").required(),
  new_value: Joi.alternatives().conditional("adjustment_type", {
    switch: [
      { is: Joi.valid("quantity", "schedule_h1", "narcotic"), then: nonNegativeIntSchema.required() },
      { is: "rack_location", then: Joi.string().trim().min(1).max(100).required() },
      { is: "selling_price", then: Joi.number().min(0).max(9999999999.99).precision(2).strict().required() },
    ],
    otherwise: Joi.forbidden(),
  }),
  expected_value: Joi.alternatives().conditional("adjustment_type", {
    switch: [
      { is: Joi.valid("quantity", "schedule_h1", "narcotic"), then: nonNegativeIntSchema.required() },
      { is: "rack_location", then: Joi.string().trim().max(100).allow("").required() },
      { is: "selling_price", then: Joi.number().min(0).max(9999999999.99).precision(2).strict().required() },
    ],
    otherwise: Joi.forbidden(),
  }),
  new_units_per_pack: Joi.when("adjustment_type", {
    is: "quantity",
    then: positiveIntSchema.optional(),
    otherwise: Joi.forbidden(),
  }),
  expected_units_per_pack: Joi.when("new_units_per_pack", {
    is: Joi.exist(),
    then: positiveIntSchema.required(),
    otherwise: Joi.forbidden(),
  }),
  reason: Joi.string().trim().min(1).max(500).required(),
  authorization_reference: Joi.when("adjustment_type", {
    is: Joi.valid("schedule_h1", "narcotic"),
    then: Joi.string().trim().min(1).max(200).required(),
    otherwise: Joi.string().trim().max(200).allow("").optional(),
  }),
  scope: Joi.when("adjustment_type", {
    is: "selling_price",
    then: Joi.string().valid("selected_batch", "all_batches").required(),
    otherwise: Joi.forbidden(),
  }),
});

const customerSchema = Joi.object({
  customer_name: Joi.string().trim().min(2).max(150).required(),
  phone: phoneSchema.required(),
  email: emailSchema.allow(""),
  address: Joi.string().trim().max(500).allow(""),
  date_of_birth: nullableDateSchema,
});

const purchaseItemSchema = Joi.object({
  medicine_id: positiveIntSchema.required(),
  batch_no: Joi.string().trim().min(1).max(100).required(),
  expiry_date: Joi.string().required(),
  quantity: positiveIntSchema.required(),
  free_quantity: nonNegativeIntSchema.optional().default(0),
  units_per_pack: positiveIntSchema.optional().default(1),
  unit_cost: Joi.number().min(0).required(),
  selling_price: Joi.number().min(0).required(),
  min_stock: nonNegativeIntSchema.optional(),
  location: Joi.string().trim().max(100).optional(),
  ocr_snapshot: Joi.object().optional(),
  is_narcotic: Joi.boolean().optional(),
  is_schedule_h1: Joi.boolean().optional(),
});

const purchaseSchema = Joi.object({
  supplier_id: positiveIntSchema.optional(),
  invoice_no: Joi.string().trim().max(100).optional(),
  notes: Joi.string().trim().max(500).optional(),
  payment_status: Joi.string().trim().max(50).optional(),
  items: Joi.array().items(purchaseItemSchema).min(1).required(),
});

const settingsSchema = Joi.object({
  pharmacy_name: Joi.string().trim().max(200).allow('').optional(),
  owner_name: Joi.string().trim().max(200).allow('').optional(),
  gstin: Joi.string().trim().max(100).allow('').optional(),
  drug_license_number: Joi.string().trim().max(100).allow('').optional(),
  license_number: Joi.string().trim().max(100).allow('').allow(null).optional(),
  license_expiry_date: nullableDateSchema,
  show_drug_classification: nullableBooleanSchema,
  address_line_1: Joi.string().trim().max(300).allow('').optional(),
  address_line_2: Joi.string().trim().max(300).allow('').optional(),
  city: Joi.string().trim().max(150).allow('').optional(),
  state: Joi.string().trim().max(150).allow('').optional(),
  pin_code: Joi.string().trim().max(20).allow('').optional(),
  phone_number: Joi.string().trim().max(30).allow('').optional(),
  email: emailSchema.allow('', null).optional(),
  website: Joi.string().trim().max(200).allow('').optional(),
  logo_url: Joi.string().trim().max(500).allow('').optional(),
  invoice_footer: Joi.string().trim().max(1000).allow('').optional(),
  currency: Joi.string().trim().max(20).allow('').optional(),
  timezone: Joi.string().trim().max(100).allow('').optional(),
});

const createMedicineSchema = Joi.object({
  medicine_name: Joi.string().trim().min(1).max(255).required(),
  manufacturer: Joi.string().trim().allow("").optional(),
  composition: Joi.string().allow("").optional(),
  category: Joi.string().trim().allow("").optional(),
  hsn_code: Joi.string().trim().allow("").optional(),
  gst_percent: Joi.number().min(0).max(100).optional(),
  barcode: Joi.string().trim().allow("").optional(),
  is_narcotic: Joi.boolean().optional(),
  is_schedule_h1: Joi.boolean().optional(),
});

const invoiceItemSchema = Joi.object({
  medicine_id: positiveIntSchema.required(),
  stock_id: positiveIntSchema.optional(),
  quantity: positiveIntSchema.required(),
  unit_price: Joi.number().min(0).required(),
  discount_amount: Joi.number().min(0).optional(),
  sale_unit: Joi.string().valid("pack", "loose", "mixed").optional(),
  pack_quantity: nonNegativeIntSchema.optional(),
  loose_quantity: nonNegativeIntSchema.optional(),
  units_per_pack: positiveIntSchema.optional(),
});

const billingSchema = Joi.object({
  customer_id: positiveIntSchema.optional(),
  invoice_no: Joi.string().trim().min(1).max(100).required(),
  invoice_date: Joi.string().optional(),
  payment_method: Joi.string().trim().max(50).optional(),
  payment_status: Joi.string().trim().max(50).optional(),
  gst_percent: Joi.number().min(0).max(100).optional(),
  discount_amount: Joi.number().min(0).optional(),
  notes: Joi.string().trim().max(500).optional(),
  items: Joi.array().items(invoiceItemSchema).min(1).required(),
});

const medicineClassificationSchema = Joi.object({
  is_narcotic: Joi.boolean().optional(),
  is_schedule_h1: Joi.boolean().optional(),
}).or("is_narcotic", "is_schedule_h1");

function validate(schema, source = "body") {
  return (req, res, next) => {
    const data = source === "query" ? req.query : req.body;
    const { error, value } = schema.validate(data, { abortEarly: false, stripUnknown: true });

    if (error) {
      return res.status(400).json({
        message: "Validation failed",
        details: error.details.map((detail) => detail.message),
      });
    }

    if (source === "query") {
      req.query = value;
    } else {
      req.body = value;
    }

    next();
  };
}

module.exports = {
  validate,
  authRegisterSchema,
  authLoginSchema,
  registerPharmacySchema,
  changePasswordSchema,
  inventorySchema,
  inventoryUpdateSchema,
  inventoryLocationUpdateSchema,
  inventoryPriceAdjustmentSchema,
  inventoryAdjustmentSchema,
  customerSchema,
  purchaseSchema,
  settingsSchema,
  createMedicineSchema,
  billingSchema,
  medicineClassificationSchema,
  positiveIntSchema,
  phoneSchema,
};
