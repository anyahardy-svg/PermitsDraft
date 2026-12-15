import { getNzYmd } from "./nzDates.ts";

const DEFAULT_INCOMPLETE_INTERVAL_DAYS = 30;
const DEFAULT_PRE_EXPIRY_DAYS = 30;
const MONTHS_AFTER_COMPLETION_FALLBACK = 11;

function getInductionReminderIntervalDays() {
  const parsed = parseInt(Deno.env.get("INDUCTION_REMINDER_INTERVAL_DAYS") || "", 10);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return DEFAULT_INCOMPLETE_INTERVAL_DAYS;
}

function getInductionPreExpiryReminderDays() {
  const parsed = parseInt(Deno.env.get("INDUCTION_PRE_EXPIRY_REMINDER_DAYS") || "", 10);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return DEFAULT_PRE_EXPIRY_DAYS;
}

function addUtcDays(date: Date, days: number) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function addUtcMonths(date: Date, months: number) {
  const next = new Date(date);
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

function isInductionExpiryValid(expiryYmd: string | null | undefined) {
  if (!expiryYmd || typeof expiryYmd !== "string") {
    return false;
  }
  const today = getNzYmd();
  return expiryYmd >= today;
}

function ymdToUtcDate(expiryYmd: string) {
  return new Date(`${expiryYmd}T00:00:00.000Z`);
}

function buildIncompleteInductionReminderAt(fromDate = new Date()) {
  return addUtcDays(fromDate, getInductionReminderIntervalDays()).toISOString();
}

function buildRenewalReminderAtFromExpiry(expiryYmd: string, fromDate = new Date()) {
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

export function scheduleInductionNextReminderAfterCompletion({
  completedAt = new Date(),
  induction_expiry: inductionExpiry,
}: {
  completedAt?: Date;
  induction_expiry?: string | null;
} = {}) {
  if (isInductionExpiryValid(inductionExpiry)) {
    return buildRenewalReminderAtFromExpiry(inductionExpiry!, completedAt);
  }
  return addUtcMonths(completedAt, MONTHS_AFTER_COMPLETION_FALLBACK).toISOString();
}