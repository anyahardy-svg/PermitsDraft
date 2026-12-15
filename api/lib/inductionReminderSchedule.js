const { getNzYmd } = require('../../lib/nzDates');

/** Incomplete/expired contractors: monthly cadence (not company accreditation REMINDER_INTERVAL_DAYS). */
const DEFAULT_INCOMPLETE_INTERVAL_DAYS = 30;
/** How many days before induction_expiry to start renewal reminders. */
const DEFAULT_PRE_EXPIRY_DAYS = 30;
const MONTHS_AFTER_COMPLETION_FALLBACK = 11;

function getInductionReminderIntervalDays() {
  const parsed = parseInt(process.env.INDUCTION_REMINDER_INTERVAL_DAYS || '', 10);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return DEFAULT_INCOMPLETE_INTERVAL_DAYS;
}

function getInductionPreExpiryReminderDays() {
  const parsed = parseInt(process.env.INDUCTION_PRE_EXPIRY_REMINDER_DAYS || '', 10);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return DEFAULT_PRE_EXPIRY_DAYS;
}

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

function normalizeInductionExpiryYmd(expiry) {
  if (expiry == null || expiry === '') {
    return null;
  }
  const trimmed = String(expiry).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const date = expiry instanceof Date ? expiry : new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return getNzYmd(date);
}

function isInductionExpiryValid(expiryYmd) {
  const normalized = normalizeInductionExpiryYmd(expiryYmd);
  if (!normalized) {
    return false;
  }
  const today = getNzYmd();
  return normalized >= today;
}

function ymdToUtcDate(expiryYmd) {
  return new Date(`${expiryYmd}T00:00:00.000Z`);
}

function classifyInductionReminderKind(contractor) {
  if (contractor?._hadPriorInduction) {
    return 'renewal';
  }
  const expiry = normalizeInductionExpiryYmd(
    contractor?.induction_expiry || contractor?.inductionExpiry,
  );
  if (expiry) {
    return 'renewal';
  }
  return 'incomplete';
}

/** Monthly follow-up while induction is missing or past expiry (contractor-only interval). */
function buildIncompleteInductionReminderAt(fromDate = new Date()) {
  return addUtcDays(fromDate, getInductionReminderIntervalDays()).toISOString();
}

/**
 * Renewal reminders are tied to this contractor's induction_expiry,
 * not company accreditation invitation / deadline dates.
 */
function buildRenewalReminderAtFromExpiry(expiryYmd, fromDate = new Date()) {
  const leadDays = getInductionPreExpiryReminderDays();
  const target = addUtcDays(ymdToUtcDate(expiryYmd), -leadDays);
  const reference = new Date(fromDate);

  if (target > reference) {
    return target.toISOString();
  }

  if (isInductionExpiryValid(expiryYmd)) {
    return buildIncompleteInductionReminderAt(reference);
  }

  return buildIncompleteInductionReminderAt(reference);
}

function scheduleInductionNextReminderAt({ induction_expiry: inductionExpiry, fromDate = new Date() } = {}) {
  if (isInductionExpiryValid(inductionExpiry)) {
    return buildRenewalReminderAtFromExpiry(inductionExpiry, fromDate);
  }
  return buildIncompleteInductionReminderAt(fromDate);
}

function scheduleInductionNextReminderAfterCompletion({
  completedAt = new Date(),
  induction_expiry: inductionExpiry,
} = {}) {
  if (isInductionExpiryValid(inductionExpiry)) {
    return buildRenewalReminderAtFromExpiry(inductionExpiry, completedAt);
  }
  return addUtcMonths(completedAt, MONTHS_AFTER_COMPLETION_FALLBACK).toISOString();
}

function computeNextInductionReminderAt(contractor, sentAt = new Date()) {
  const expiry = contractor.induction_expiry;
  if (isInductionExpiryValid(expiry)) {
    const expiryDate = ymdToUtcDate(expiry);
    const next = addUtcDays(sentAt, getInductionReminderIntervalDays());
    if (next < expiryDate) {
      return next.toISOString();
    }
    return null;
  }
  return buildIncompleteInductionReminderAt(sentAt);
}

module.exports = {
  MONTHS_AFTER_COMPLETION_FALLBACK,
  buildIncompleteInductionReminderAt,
  buildRenewalReminderAtFromExpiry,
  classifyInductionReminderKind,
  computeNextInductionReminderAt,
  getInductionPreExpiryReminderDays,
  getInductionReminderIntervalDays,
  isInductionExpiryValid,
  normalizeInductionExpiryYmd,
  scheduleInductionNextReminderAfterCompletion,
  scheduleInductionNextReminderAt,
};