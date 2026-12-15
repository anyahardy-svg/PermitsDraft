const assert = require('assert');
const { pickReminderInductionExpiry } = require('../api/lib/contractorInductionReminderContext');

const siteExpiry = '2026-10-10T00:00:00.000Z';
const contractorToday = '2026-12-15';

const picked = pickReminderInductionExpiry(
  [{ expires_at: siteExpiry }],
  contractorToday,
);
assert.strictEqual(picked, siteExpiry);

const legacyOnly = pickReminderInductionExpiry([], '2027-03-01');
assert.strictEqual(legacyOnly, '2027-03-01');

const earliest = pickReminderInductionExpiry(
  [
    { expires_at: '2026-10-10T00:00:00.000Z' },
    { expires_at: '2028-01-01T00:00:00.000Z' },
  ],
  '2026-12-15',
);
assert.strictEqual(earliest, '2026-10-10T00:00:00.000Z');

console.log('contractor induction reminder context tests passed');