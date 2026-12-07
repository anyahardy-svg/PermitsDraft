import { getNzYmd } from './nzDates';

/**
 * Client-side defaults for induction reminders. Server cron uses
 * INDUCTION_REMINDER_INTERVAL_DAYS / INDUCTION_PRE_EXPIRY_REMINDER_DAYS env vars.
 * Scheduling is always per-contractor induction_expiry — not company accreditation dates.
 */
export const INDUCTION_REMINDER_INTERVAL_DAYS = 30;
export const INDUCTION_PRE_EXPIRY_REMINDER_DAYS = 30;
export const INDUCTION_REMINDER_MONTHS_AFTER_COMPLETION = 11;

export function addUtcDays(date, days) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

export function addUtcMonths(date, months) {
  const next = new Date(date);
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

export function isInductionExpiryValid(expiryYmd) {
  if (!expiryYmd || typeof expiryYmd !== 'string') {
    return false;
  }
  const today = getNzYmd();
  return expiryYmd >= today;
}

function ymdToUtcDate(expiryYmd) {
  return new Date(`${expiryYmd}T00:00:00.000Z`);
}

export function classifyInductionReminderKind(contractor) {
  const expiry = contractor?.induction_expiry || contractor?.inductionExpiry;
  if (isInductionExpiryValid(expiry)) {
    return 'renewal';
  }
  return 'incomplete';
}

export function buildIncompleteInductionReminderAt(fromDate = new Date()) {
  return addUtcDays(fromDate, INDUCTION_REMINDER_INTERVAL_DAYS).toISOString();
}

export function buildRenewalReminderAtFromExpiry(expiryYmd, fromDate = new Date()) {
  const target = addUtcDays(ymdToUtcDate(expiryYmd), -INDUCTION_PRE_EXPIRY_REMINDER_DAYS);
  const reference = new Date(fromDate);

  if (target > reference) {
    return target.toISOString();
  }

  if (isInductionExpiryValid(expiryYmd)) {
    return buildIncompleteInductionReminderAt(reference);
  }

  return buildIncompleteInductionReminderAt(reference);
}

export function scheduleInductionNextReminderAt({ induction_expiry: inductionExpiry, fromDate = new Date() } = {}) {
  if (isInductionExpiryValid(inductionExpiry)) {
    return buildRenewalReminderAtFromExpiry(inductionExpiry, fromDate);
  }
  return buildIncompleteInductionReminderAt(fromDate);
}

export function scheduleInductionNextReminderAfterCompletion({
  completedAt = new Date(),
  induction_expiry: inductionExpiry,
} = {}) {
  if (isInductionExpiryValid(inductionExpiry)) {
    return buildRenewalReminderAtFromExpiry(inductionExpiry, completedAt);
  }
  return addUtcMonths(completedAt, INDUCTION_REMINDER_MONTHS_AFTER_COMPLETION).toISOString();
}