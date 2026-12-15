const { normalizeInductionExpiryYmd } = require('./inductionReminderSchedule');

/**
 * Per-site contractor_inductions.expires_at is what admins see when a site is selected.
 * Prefer the earliest site expiry so reminders do not show a newer contractors.induction_expiry.
 */
function pickReminderInductionExpiry(siteRows, contractorInductionExpiry) {
  let earliestYmd = null;
  let earliestRaw = null;

  for (const row of siteRows || []) {
    const rowYmd = normalizeInductionExpiryYmd(row?.expires_at);
    if (!rowYmd) {
      continue;
    }
    if (!earliestYmd || rowYmd < earliestYmd) {
      earliestYmd = rowYmd;
      earliestRaw = row?.expires_at ?? rowYmd;
    }
  }

  if (earliestRaw != null) {
    return earliestRaw;
  }

  const contractorYmd = normalizeInductionExpiryYmd(contractorInductionExpiry);
  return contractorYmd || contractorInductionExpiry || null;
}

/**
 * Align reminder variant with what admins see: merge contractors.induction_expiry
 * with per-site contractor_inductions expiry / completion.
 */
async function enrichContractorForInductionReminder(admin, contractor) {
  if (!contractor?.id) {
    return contractor;
  }

  let hadPriorInduction = Boolean(normalizeInductionExpiryYmd(contractor.induction_expiry));

  const { data: siteRows, error } = await admin
    .from('contractor_inductions')
    .select('expires_at, status, inducted_at')
    .eq('contractor_id', contractor.id);

  if (error) {
    throw error;
  }

  for (const row of siteRows || []) {
    if (row?.inducted_at || row?.status === 'completed') {
      hadPriorInduction = true;
    }
  }

  const inductionExpiry = pickReminderInductionExpiry(siteRows, contractor.induction_expiry);

  return {
    ...contractor,
    induction_expiry: inductionExpiry,
    _hadPriorInduction: hadPriorInduction,
  };
}

module.exports = {
  enrichContractorForInductionReminder,
  pickReminderInductionExpiry,
};