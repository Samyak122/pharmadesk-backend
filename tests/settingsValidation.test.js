const test = require('node:test');
const assert = require('node:assert/strict');
const { settingsSchema } = require('../src/utils/validation');

test('settings schema accepts pharmacy profile fields', () => {
  const { error, value } = settingsSchema.validate({
    pharmacy_name: 'PharmaCare',
    owner_name: 'Dr. Shah',
    gstin: '29ABCDE1234F1Z5',
    drug_license_number: 'DL-001',
    license_number: 'PL-001',
    license_expiry_date: '2027-12-31',
    address_line_1: '12 Main Street',
    city: 'Bengaluru',
    state: 'Karnataka',
    pin_code: '560001',
    phone_number: '9876543210',
    email: 'care@pharmacare.com',
    website: 'https://pharmacare.example',
    invoice_footer: 'Thank you for choosing PharmaCare',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
  });

  assert.equal(error, undefined);
  assert.equal(value.pharmacy_name, 'PharmaCare');
});

test('settings schema permits clearing optional profile fields', () => {
  const { error } = settingsSchema.validate({
    pharmacy_name: '',
    owner_name: '',
    gstin: '',
    email: '',
    logo_url: '',
  });

  assert.equal(error, undefined);
});
