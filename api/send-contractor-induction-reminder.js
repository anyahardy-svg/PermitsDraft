const { getSupabaseAdmin } = require('./supabaseAdmin');
const { assertSuperAdmin } = require('./lib/adminAccess');
const { sendContractorInductionReminderById } = require('./jobs/inductionReminders');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const adminClient = getSupabaseAdmin();
  if (!adminClient) {
    return res.status(500).json({ error: 'Server not configured' });
  }

  try {
    const { contractorId, requestingAdminId, updateReminderSchedule = false } = req.body || {};

    const access = await assertSuperAdmin(requestingAdminId);
    if (access.error) {
      return res.status(access.status || 403).json({ error: access.error });
    }

    const result = await sendContractorInductionReminderById(adminClient, contractorId, {
      updateReminderSchedule: Boolean(updateReminderSchedule),
    });

    return res.status(200).json({
      success: true,
      message: `Induction reminder sent to ${result.recipientEmail}`,
      ...result,
    });
  } catch (error) {
    console.error('send-contractor-induction-reminder error:', error);

    if (adminClient && req.body?.contractorId) {
      try {
        const { data: contractor } = await adminClient
          .from('contractors')
          .select('id, email, company_id')
          .eq('id', req.body.contractorId)
          .maybeSingle();
        await adminClient.from('email_send_log').insert({
          email_type: 'induction-reminder',
          contractor_id: contractor?.id || req.body.contractorId,
          company_id: contractor?.company_id || null,
          recipient_email: contractor?.email || 'unknown',
          status: 'failed',
          error_message: error.message,
          metadata: { manual: true },
        });
      } catch (logError) {
        console.warn('Failed to log manual induction reminder failure:', logError.message);
      }
    }

    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to send induction reminder',
    });
  }
};