/**
 * Smoke check: manager hub companies table includes PLI expiry and next reminder columns.
 */
const fs = require('fs');
const path = require('path');

const panelPath = path.join(__dirname, '..', 'src', 'screens', 'manager', 'ManagerCompaniesPanel.js');
const hubPath = path.join(__dirname, '..', 'src', 'api', 'managerHub.js');
const exportPath = path.join(__dirname, '..', 'src', 'utils', 'managerHubExport.js');

const panel = fs.readFileSync(panelPath, 'utf8');
const hub = fs.readFileSync(hubPath, 'utf8');
const exportJs = fs.readFileSync(exportPath, 'utf8');

const checks = [
  [panel.includes('PLI Expiry'), 'ManagerCompaniesPanel header PLI Expiry'],
  [panel.includes('Next Reminder'), 'ManagerCompaniesPanel header Next Reminder'],
  [panel.includes('public_liability_expiry'), 'ManagerCompaniesPanel reads public_liability_expiry'],
  [panel.includes('accreditation_next_reminder_at'), 'ManagerCompaniesPanel reads accreditation_next_reminder_at'],
  [hub.includes('accreditation_next_reminder_at'), 'managerHub COMPANY_MANAGER_COLUMNS includes reminder'],
  [exportJs.includes('accreditation_next_reminder_at'), 'managerHubExport CSV includes reminder column'],
];

let failed = false;
for (const [ok, label] of checks) {
  if (!ok) {
    console.error('FAIL:', label);
    failed = true;
  } else {
    console.log('OK:', label);
  }
}

if (failed) {
  process.exit(1);
}
console.log('All manager hub company table column checks passed.');