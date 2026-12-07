// A business's own custom fields, e.g. BGD's Business Type.
//
// GHL's business API takes no custom fields; its Records API does, for the
// `business` object. Pinned: which fields are offered, how a choice is sent,
// and what is refused before it reaches the CRM.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

process.env.DATABASE_URL ||= 'postgres://stub/stub';
process.env.GHL_CLIENT_ID ||= 'stub';
process.env.GHL_CLIENT_SECRET ||= 'stub';
process.env.GHL_REDIRECT_URI ||= 'https://stub.example/cb';
process.env.SESSION_JWT_SECRET ||= 'stub-secret-value-long-enough';

const { pickCustomFields, optionKeys, valueToSend, BusinessFieldError, OBJECT_KEY } =
  await import('../businessCustomFields.js');
const here = dirname(fileURLToPath(import.meta.url));
const route = readFileSync(join(here, '..', '..', 'routes', 'businesses.js'), 'utf8');

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('  ok  ' + name); };

// The shape GET /objects/business?fetchProperties=true returns (trimmed).
const SCHEMA = {
  object: { key: 'business' },
  fields: [
    { fieldKey: 'business.name', name: 'Company name', dataType: 'TEXT', standard: true },
    { fieldKey: 'business.email', name: 'Email', dataType: 'EMAIL' },
    { fieldKey: 'business.business_type', id: 'gkejnopVLeGfsqWzjAdS', name: 'Business Type', dataType: 'SINGLE_OPTIONS',
      options: [
        { key: 'supplier', label: 'Supplier' },
        { key: 'contractor_builder', label: 'Contractor / Builder' },
        { key: 'architect_practice', label: 'Architect practice' },
        { key: 'interior_design_studio', label: 'Interior design studio' }
      ] },
    { fieldKey: 'business.trade_areas', name: 'Trade areas', dataType: 'MULTIPLE_OPTIONS', options: ['North', 'South'] },
    { fieldKey: 'business.account_ref', name: 'Account ref', dataType: 'TEXT' },
    { fieldKey: 'business.logo_file', name: 'Logo', dataType: 'FILE_UPLOAD' },
    { fieldKey: 'contact.contact_type', name: 'Not ours', dataType: 'TEXT' }
  ]
};

const fields = pickCustomFields(SCHEMA);
const type = fields.find((f) => f.key === 'business_type');

t('offers the custom fields only, never the built-in Company info ones', () => {
  assert.deepEqual(fields.map((f) => f.key).sort(), ['account_ref', 'business_type', 'logo_file', 'trade_areas']);
});

t('Business Type: one choice, from its four options', () => {
  assert.equal(type.label, 'Business Type');
  assert.equal(type.multi, false);
  assert.deepEqual(type.options.map((o) => o.label), ['Supplier', 'Contractor / Builder', 'Architect practice', 'Interior design studio']);
});

t('a stored key or label reads as the option key', () => {
  assert.deepEqual(optionKeys(type, 'supplier'), ['supplier']);
  assert.deepEqual(optionKeys(type, 'Architect practice'), ['architect_practice']);
  assert.deepEqual(optionKeys(type, null), []);
});

t('sends the option key, and empty to clear', () => {
  assert.equal(valueToSend(type, 'contractor_builder'), 'contractor_builder');
  assert.equal(valueToSend(type, 'Supplier'), 'supplier');
  assert.equal(valueToSend(type, ''), '');
  assert.equal(valueToSend(type, null), '');
});

t('refuses a value that is not one of the choices, or two for a single choice', () => {
  assert.throws(() => valueToSend(type, 'Plumber'), BusinessFieldError);
  assert.throws(() => valueToSend(type, ['supplier', 'architect_practice']), BusinessFieldError);
});

t('a multi-select sends a list', () => {
  const multi = fields.find((f) => f.key === 'trade_areas');
  assert.deepEqual(valueToSend(multi, ['North', 'South']), ['North', 'South']);
});

t('text is trimmed; a file field is read-only here', () => {
  assert.equal(valueToSend(fields.find((f) => f.key === 'account_ref'), '  A-12 '), 'A-12');
  assert.throws(() => valueToSend(fields.find((f) => f.key === 'logo_file'), 'x'), BusinessFieldError);
});

t('written through the Records API as the business object, not the business API', () => {
  assert.equal(OBJECT_KEY, 'business');
  assert.match(route, /businessesRouter\.get\('\/:id\/custom-fields'/);
  assert.match(route, /businessesRouter\.put\('\/:id\/custom-fields'/);
});

console.log(`\n${n} passed`);
