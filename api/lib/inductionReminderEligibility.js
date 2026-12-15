function applyInductionReminderQueryFilters(query, nowIso) {
  return query
    .is('reported_no_longer_employed_at', null)
    .not('email', 'is', null)
    .neq('email', '')
    .not('induction_next_reminder_at', 'is', null)
    .lte('induction_next_reminder_at', nowIso);
}

module.exports = {
  applyInductionReminderQueryFilters,
};