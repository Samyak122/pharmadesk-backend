const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const app = require("../src/app");
const Pharmacy = require("../src/models/Pharmacy");
const PharmacySetting = require("../src/models/PharmacySetting");

test("settings are shared by users of one pharmacy and isolated from other pharmacies", async () => {
  const previousSecret = process.env.JWT_SECRET;
  const previousFindByPk = Pharmacy.findByPk;
  const previousFindOne = PharmacySetting.findOne;
  const previousCreate = PharmacySetting.create;
  process.env.JWT_SECRET = "settings-test-secret";

  const pharmacies = new Map([
    [11, { pharmacy_id: 11, pharmacy_name: "North Pharmacy", owner_name: "North Owner", gstin: "GST-N" }],
    [22, { pharmacy_id: 22, pharmacy_name: "South Pharmacy", owner_name: "South Owner", gstin: "GST-S" }],
  ]);
  const settings = new Map();
  Pharmacy.findByPk = async (id) => pharmacies.get(Number(id)) || null;
  PharmacySetting.findOne = async ({ where }) => settings.get(Number(where.pharmacy_id)) || null;
  PharmacySetting.create = async (values) => {
    const record = {
      ...values,
      async update(changes) {
        Object.assign(this, changes);
      },
    };
    settings.set(Number(values.pharmacy_id), record);
    return record;
  };

  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const port = server.address().port;
  const request = async (userId, pharmacyId, path, options = {}) => fetch(`http://127.0.0.1:${port}/api/settings${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${jwt.sign({ user_id: userId, pharmacy_id: pharmacyId, role: "Pharmacist" }, process.env.JWT_SECRET)}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });

  try {
    const updateResponse = await request(101, 11, "/", {
      method: "PUT",
      body: JSON.stringify({
        pharmacy_name: "North Updated",
        license_number: "PHARM-N-01",
        license_expiry_date: "2028-01-31",
        logo_url: "https://assets.example/north.png",
        show_drug_classification: true,
      }),
    });
    assert.equal(updateResponse.status, 200);

    const samePharmacyResponse = await request(102, 11, "/");
    const samePharmacySettings = await samePharmacyResponse.json();
    assert.equal(samePharmacyResponse.status, 200);
    assert.equal(samePharmacySettings.pharmacy_name, "North Updated");
    assert.equal(samePharmacySettings.license_number, "PHARM-N-01");
    assert.match(samePharmacySettings.license_expiry_date, /^2028-01-31/);
    assert.equal(samePharmacySettings.show_drug_classification, true);

    const otherPharmacyResponse = await request(201, 22, "/");
    const otherPharmacySettings = await otherPharmacyResponse.json();
    assert.equal(otherPharmacyResponse.status, 200);
    assert.equal(otherPharmacySettings.pharmacy_name, "South Pharmacy");
    assert.equal(otherPharmacySettings.gstin, "GST-S");
    assert.equal(otherPharmacySettings.license_number, undefined);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    Pharmacy.findByPk = previousFindByPk;
    PharmacySetting.findOne = previousFindOne;
    PharmacySetting.create = previousCreate;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});
