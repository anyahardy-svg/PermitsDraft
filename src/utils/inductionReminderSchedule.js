import { getNzYmd } from './nzDates';

/** Matches REMINDER_INTERVAL_DAYS default in api/lib/reminderScheduler.js */
export const INDUCTION_REMINDER_INTERVAL_DAYS = 30;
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

export function buildMonthlyInductionReminderAt(fromDate = new Date()) {
  return addUtcDays(fromDate, INDUCTION_REMINDER_INTERVAL_DAYS).toISOString();
}

/** Schedule the pre-expiry reminder (~11 months after a fresh completion). */
export function buildInductionReminderAfterCompletion(fromDate = new Date()) {
  return addUtcMonths(fromDate, INDUCTION_REMINDER_MONTHS_AFTER_COMPLETION).toISOString();
}

export function isInductionExpiryValid(expiryYmd) {
  if (!expiryYmd || typeof expiryYmd !== 'string') {
    return false;
  }
  const today = getNzYmd();
  return expiryYmd >= today;
}

export function classifyInductionReminderKind(contractor) {
  const expiry = contractor?.induction_expiry || contractor?.inductionExpiry;
  if (isInductionExpiryValid(expiry)) {
    return 'renewal';
  }
  return 'incomplete';
}