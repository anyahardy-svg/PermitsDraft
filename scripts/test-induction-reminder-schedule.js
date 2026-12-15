const assert = require('assert');
const {
  buildIncompleteInductionReminderAt,
  buildRenewalReminderAtFromExpiry,
  classifyInductionReminderKind,
  computeNextInductionReminderAt,
  scheduleInductionNextReminderAfterCompletion,
  getInductionReminderIntervalDays,
} = require('../api/lib/inductionReminderSchedule');
const { buildReminderCopy } = require('../api/lib/inductionReminderEmail');

const monthAnchor = new Date('2026-01-15T12:00:00.000Z');
const incomplete = new Date(buildIncompleteInductionReminderAt(monthAnchor));
assert.strictEqual(
  Math.round((incomplete - monthAnchor) / (24 * 60 * 60 * 1000)),
  getInductionReminderIntervalDays(),
);

const expiryYmd = '2027-01-15';
const renewalFromExpiry = new Date(buildRenewalReminderAtFromExpiry(expiryYmd, monthAnchor));
assert.ok(renewalFromExpiry < new Date(`${expiryYmd}T00:00:00.000Z`));

const afterCompletion = new Date(
  scheduleInductionNextReminderAfterCompletion({
    completedAt: monthAnchor,
    induction_expiry: expiryYmd,
  }),
);
assert.strictEqual(afterCompletion.toISOString(), renewalFromExpiry.toISOString());

assert.strictEqual(classifyInductionReminderKind({ induction_expiry: '2099-12-31' }), 'renewal');
assert.strictEqual(classifyInductionReminderKind({ induction_expiry: '2020-01-01' }), 'renewal');
assert.strictEqual(classifyInductionReminderKind({}), 'incomplete');
assert.strictEqual(classifyInductionReminderKind({ _hadPriorInduction: true }), 'renewal');

const expiredCopy = buildReminderCopy({ induction_expiry: '2020-01-01' });
assert.strictEqual(expiredCopy.kind, 'renewal');
assert.match(expiredCopy.reminderTitle, /expired/i);

const nextForValid = computeNextInductionReminderAt(
  { induction_expiry: '2099-06-01' },
  new Date('2026-01-01T00:00:00.000Z'),
);
assert.ok(nextForValid);

assert.notStrictEqual(getInductionReminderIntervalDays(), undefined);

console.log('induction reminder schedule tests passed');