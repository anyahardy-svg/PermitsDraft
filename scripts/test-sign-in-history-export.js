const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(__dirname, '..', 'src', 'utils', 'managerHubExport.js'),
  'utf8',
);

assert.match(source, /export const SIGN_IN_CSV_HEADERS/);
assert.match(source, /export function buildSignInExportRows/);
assert.match(source, /export function exportSignInsCsv/);
assert.match(source, /Still on site/);

const panelSource = fs.readFileSync(
  path.join(__dirname, '..', 'src', 'screens', 'manager', 'ManagerSignInsPanel.js'),
  'utf8',
);
assert.match(panelSource, /exportSignInsCsv/);
assert.match(panelSource, /Export CSV/);

console.log('✅ sign-in history export tests passed');