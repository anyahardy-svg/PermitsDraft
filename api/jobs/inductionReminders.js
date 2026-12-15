const { getSupabaseAdmin } = require('../supabaseAdmin');
const { applyInductionReminderQueryFilters } = require('../lib/inductionReminderEligibility');
const {
  buildIncompleteInductionReminderAt,
  computeNextInductionReminderAt,
} = require('../lib/inductionReminderSchedule');
const {
  TEMPLATE_TYPE,
  sendInductionReminderEmail,
} = require('../lib/inductionReminderEmail');
const { enrichContractorForInductionReminder } = require('../lib/contractorInductionReminderContext');

const CONTRACTOR_SELECT = `
  id,
  name,
  email,
  company_id,
  induction_expiry,
  induction_next_reminder_at,
  induction_reminder_sent_at,
  induction_reminder_count,
  reported_no_longer_employed_at
`;

async function fetchDueContractors(adminClient, limit) {
  const nowIso = new Date().toISOString();
  let query = adminClient
    .from('contractors')
    .select(CONTRACTOR_SELECT)
    .order('induction_next_reminder_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(limit);

  query = applyInductionReminderQueryFilters(query, nowIso);

  const { data, error } = await query;
  if (error) {
    throw new Error(`Failed to fetch due contractors: ${error.message}`);
  }
  return data || [];
}

async function countDueContractors(adminClient) {
  const nowIso = new Date().toISOString();
  let query = adminClient
    .from('contractors')
    .select('id', { count: 'exact', head: true });

  query = applyInductionReminderQueryFilters(query, nowIso);

  const { count, error } = await query;
  if (error) {
    throw new Error(`Failed to count due contractors: ${error.message}`);
  }
  return count || 0;
}

async function fetchCompanyName(adminClient, companyId) {
  if (!companyId) {
    return '';
  }
  const { data, error } = await adminClient
    .from('companies')
    .select('name')
    .eq('id', companyId)
    .maybeSingle();
  if (error) {
    console.warn('induction reminder: company lookup failed', error.message);
    return '';
  }
  return data?.name || '';
}

async function logEmailSend(adminClient, entry) {
  const { error } = await adminClient.from('email_send_log').insert(entry);
  if (error) {
    console.warn('Failed to write email_send_log:', error.message);
  }
}

async function markReminderSent(adminClient, contractor) {
  const sentAt = new Date();
  const nextReminderAt = computeNextInductionReminderAt(contractor, sentAt);
  const nextCount = (contractor.induction_reminder_count || 0) + 1;

  const { error } = await adminClient
    .from('contractors')
    .update({
      induction_reminder_sent_at: sentAt.toISOString(),
      induction_reminder_count: nextCount,
      induction_next_reminder_at: nextReminderAt,
    })
    .eq('id', contractor.id);

  if (error) {
    throw new Error(`Failed to update reminder tracking for contractor ${contractor.id}: ${error.message}`);
  }
}

async function deferReminder(adminClient, contractor, reason) {
  const { error } = await adminClient
    .from('contractors')
    .update({
      induction_next_reminder_at: buildIncompleteInductionReminderAt(),
    })
    .eq('id', contractor.id);

  if (error) {
    console.warn(`Failed to defer reminder for contractor ${contractor.id}:`, error.message);
  }

  await logEmailSend(adminClient, {
    email_type: TEMPLATE_TYPE,
    contractor_id: contractor.id,
    company_id: contractor.company_id || null,
    recipient_email: contractor.email || 'unknown',
    status: 'skipped',
    error_message: reason,
    metadata: { stage: 'defer_reminder' },
  });
}

async function runInductionReminders({ dryRun = false, remainingQuota = 0 } = {}) {
  const adminClient = getSupabaseAdmin();
  if (!adminClient) {
    throw new Error('Supabase service role is not configured on the server');
  }

  const dueTotal = await countDueContractors(adminClient);
  const scheduledToday = Math.min(dueTotal, remainingQuota);

  const summary = {
    type: TEMPLATE_TYPE,
    enabled: true,
    dryRun,
    dueTotal,
    scheduledToday,
    remainingQuota,
    sent: 0,
    failed: 0,
    skipped: 0,
    deferredDueToQuota: Math.max(dueTotal - remainingQuota, 0),
    results: [],
  };

  if (remainingQuota <= 0) {
    summary.note = 'No remaining daily reminder quota';
    return summary;
  }

  const dueContractors = await fetchDueContractors(adminClient, remainingQuota);

  for (const contractor of dueContractors) {
    const baseResult = {
      contractorId: contractor.id,
      contractorName: contractor.name,
      nextReminderAt: contractor.induction_next_reminder_at,
    };

    const email = String(contractor.email || '').trim();
    if (!email) {
      summary.skipped += 1;
      summary.results.push({ ...baseResult, status: 'skipped', reason: 'no_email' });
      if (!dryRun) {
        await deferReminder(adminClient, contractor, 'No contractor email');
      }
      continue;
    }

    if (dryRun) {
      summary.results.push({ ...baseResult, status: 'dry_run', recipientEmail: email });
      continue;
    }

    try {
      const companyName = await fetchCompanyName(adminClient, contractor.company_id);
      const reminderContractor = await enrichContractorForInductionReminder(adminClient, contractor);
      const sendResult = await sendInductionReminderEmail({
        contractor: reminderContractor,
        companyName,
      });
      await markReminderSent(adminClient, contractor);
      await logEmailSend(adminClient, {
        email_type: TEMPLATE_TYPE,
        contractor_id: contractor.id,
        company_id: contractor.company_id || null,
        recipient_email: email,
        status: 'sent',
        metadata: {
          reminderKind: sendResult.reminderKind,
          messageId: sendResult.messageId || null,
        },
      });

      summary.sent += 1;
      summary.results.push({
        ...baseResult,
        status: 'sent',
        recipientEmail: email,
        reminderKind: sendResult.reminderKind,
        messageId: sendResult.messageId || null,
      });
    } catch (error) {
      summary.failed += 1;
      summary.results.push({
        ...baseResult,
        status: 'failed',
        recipientEmail: email,
        reason: error.message,
      });
      await logEmailSend(adminClient, {
        email_type: TEMPLATE_TYPE,
        contractor_id: contractor.id,
        company_id: contractor.company_id || null,
        recipient_email: email,
        status: 'failed',
        error_message: error.message,
      });
    }
  }

  return summary;
}

async function sendContractorInductionReminderById(adminClient, contractorId, { updateReminderSchedule = false } = {}) {
  const id = String(contractorId || '').trim();
  if (!id) {
    throw new Error('Missing contractorId');
  }

  const { data: contractor, error: contractorError } = await adminClient
    .from('contractors')
    .select(CONTRACTOR_SELECT)
    .eq('id', id)
    .maybeSingle();

  if (contractorError) {
    throw new Error(contractorError.message);
  }
  if (!contractor) {
    throw new Error('Contractor not found');
  }

  const email = String(contractor.email || '').trim();
  if (!email) {
    throw new Error('Contractor has no email address');
  }

  const companyName = await fetchCompanyName(adminClient, contractor.company_id);
  const reminderContractor = await enrichContractorForInductionReminder(adminClient, contractor);
  const sendResult = await sendInductionReminderEmail({
    contractor: reminderContractor,
    companyName,
    includeSignedEmploymentLink: true,
  });

  if (updateReminderSchedule) {
    await markReminderSent(adminClient, contractor);
  }

  await logEmailSend(adminClient, {
    email_type: TEMPLATE_TYPE,
    contractor_id: contractor.id,
    company_id: contractor.company_id || null,
    recipient_email: email,
    status: 'sent',
    metadata: {
      manual: true,
      updateReminderSchedule,
      reminderKind: sendResult.reminderKind,
      messageId: sendResult.messageId || null,
    },
  });

  return {
    contractorId: contractor.id,
    contractorName: contractor.name,
    recipientEmail: email,
    reminderKind: sendResult.reminderKind,
    messageId: sendResult.messageId || null,
    updateReminderSchedule,
  };
}

module.exports = {
  INDUCTION_TEMPLATE_TYPE: TEMPLATE_TYPE,
  runInductionReminders,
  computeNextInductionReminderAt,
  sendContractorInductionReminderById,
};