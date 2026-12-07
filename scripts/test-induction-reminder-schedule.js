const assert = require('assert');
const {
  buildMonthlyInductionReminderAt,
  buildInductionReminderAfterCompletion,
  classifyInductionReminderKind,
  INDUCTION_REMINDER_MONTHS_AFTER_COMPLETION,
} = require('../api/lib/inductionReminderSchedule');
function computeNextReminderAt(contractor, sentAt = new Date()) {
  const { isInductionExpiryValid, buildMonthlyInductionReminderAt } = require('../api/lib/inductionReminderSchedule');
  if (isInductionExpiryValid(contractor.induction_expiry)) {
    const expiryDate = new Date(`${contractor.induction_expiry}T00:00:00.000Z`);
    const monthly = new Date(buildMonthlyInductionReminderAt(sentAt));
    const next = monthly < expiryDate ? monthly : null;
    return next ? next.toISOString() : null;
  }
  return buildMonthlyInductionReminderAt(sentAt);
}

const monthAnchor = new Date('2026-01-15T12:00:00.000Z');
const monthly = new Date(buildMonthlyInductionReminderAt(monthAnchor));
assert.strictEqual(
  Math.round((monthly - monthAnchor) / (24 * 60 * 60 * 1000)),
  30,
);

const afterCompletion = new Date(buildInductionReminderAfterCompletion(monthAnchor));
assert.strictEqual(afterCompletion.getUTCMonth(), monthAnchor.getUTCMonth() + INDUCTION_REMINDER_MONTHS_AFTER_COMPLETION);

assert.strictEqual(classifyInductionReminderKind({ induction_expiry: '2099-12-31' }), 'renewal');
assert.strictEqual(classifyInductionReminderKind({ induction_expiry: '2020-01-01' }), 'incomplete');

const nextForValid = computeNextReminderAt(
  { induction_expiry: '2099-06-01' },
  new Date('2026-01-01T00:00:00.000Z'),
);
assert.ok(nextForValid);

console.log('induction reminder schedule tests passed');