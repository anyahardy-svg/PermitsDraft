const { getNzYmd } = require('../../lib/nzDates');

const INDUCTION_REMINDER_INTERVAL_DAYS = 30;
const INDUCTION_REMINDER_MONTHS_AFTER_COMPLETION = 11;

function addUtcDays(date, days) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function addUtcMonths(date, months) {
  const next = new Date(date);
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

function buildMonthlyInductionReminderAt(fromDate = new Date()) {
  return addUtcDays(fromDate, INDUCTION_REMINDER_INTERVAL_DAYS).toISOString();
}

function buildInductionReminderAfterCompletion(fromDate = new Date()) {
  return addUtcMonths(fromDate, INDUCTION_REMINDER_MONTHS_AFTER_COMPLETION).toISOString();
}

function isInductionExpiryValid(expiryYmd) {
  if (!expiryYmd || typeof expiryYmd !== 'string') {
    return false;
  }
  const today = getNzYmd();
  return expiryYmd >= today;
}

function classifyInductionReminderKind(contractor) {
  const expiry = contractor?.induction_expiry || contractor?.inductionExpiry;
  if (isInductionExpiryValid(expiry)) {
    return 'renewal';
  }
  return 'incomplete';
}

module.exports = {
  INDUCTION_REMINDER_INTERVAL_DAYS,
  INDUCTION_REMINDER_MONTHS_AFTER_COMPLETION,
  addUtcDays,
  addUtcMonths,
  buildMonthlyInductionReminderAt,
  buildInductionReminderAfterCompletion,
  isInductionExpiryValid,
  classifyInductionReminderKind,
};