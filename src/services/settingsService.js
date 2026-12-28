const PharmacySetting = require("../models/PharmacySetting");
const Pharmacy = require("../models/Pharmacy");

const pharmacyFieldDefaults = {
  pharmacy_name: "pharmacy_name",
  owner_name: "owner_name",
  gstin: "gstin",
  drug_license_number: "license_no",
  phone_number: "phone",
  email: "email",
};

function requirePharmacyId(pharmacyId) {
  const parsedId = Number(pharmacyId);
  if (!Number.isInteger(parsedId) || parsedId <= 0) {
    const error = new Error("A valid pharmacy account is required.");
    error.statusCode = 403;
    throw error;
  }
  return parsedId;
}

function toPlainRecord(record) {
  if (!record) return {};
  if (typeof record.get === "function") return record.get({ plain: true });
  if (typeof record.toJSON === "function") return record.toJSON();
  return record;
}

async function getSettings(pharmacyId) {
  const id = requirePharmacyId(pharmacyId);
  const [settingsRecord, pharmacyRecord] = await Promise.all([
    PharmacySetting.findOne({ where: { pharmacy_id: id } }),
    Pharmacy.findByPk(id),
  ]);
  if (!pharmacyRecord) {
    const error = new Error("Pharmacy not found.");
    error.statusCode = 404;
    throw error;
  }

  const settings = toPlainRecord(settingsRecord);
  const pharmacy = toPlainRecord(pharmacyRecord);
  const result = {
    pharmacy_id: id,
    currency: "INR",
    timezone: "Asia/Kolkata",
    show_drug_classification: false,
    ...settings,
  };

  for (const [settingField, pharmacyField] of Object.entries(pharmacyFieldDefaults)) {
    if (result[settingField] === null || result[settingField] === undefined) {
      result[settingField] = pharmacy[pharmacyField] ?? null;
    }
  }

  return result;
}

async function updateSettings(payload, pharmacyId) {
  const id = requirePharmacyId(pharmacyId);
  const pharmacy = await Pharmacy.findByPk(id);
  if (!pharmacy) {
    const error = new Error("Pharmacy not found.");
    error.statusCode = 404;
    throw error;
  }
  const existing = await PharmacySetting.findOne({ where: { pharmacy_id: id } });
  if (!existing) {
    await PharmacySetting.create({ ...payload, pharmacy_id: id });
  } else {
    await existing.update(payload);
  }

  return getSettings(id);
}

module.exports = {
  getSettings,
  updateSettings,
};
