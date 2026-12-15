const { normalizeInductionExpiryYmd } = require('./inductionReminderSchedule');

/**
 * Align reminder variant with what admins see: merge contractors.induction_expiry
 * with per-site contractor_inductions expiry / completion.
 */
async function enrichContractorForInductionReminder(admin, contractor) {
  if (!contractor?.id) {
    return contractor;
  }

  let expiryYmd = normalizeInductionExpiryYmd(contractor.induction_expiry);
  let hadPriorInduction = Boolean(expiryYmd);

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
    const rowYmd = normalizeInductionExpiryYmd(row?.expires_at);
    if (rowYmd && (!expiryYmd || rowYmd > expiryYmd)) {
      expiryYmd = rowYmd;
    }
  }

  return {
    ...contractor,
    induction_expiry: expiryYmd || contractor.induction_expiry || null,
    _hadPriorInduction: hadPriorInduction,
  };
}

module.exports = {
  enrichContractorForInductionReminder,
};