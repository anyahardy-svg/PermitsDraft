const { getSupabaseAdmin } = require('./supabaseAdmin');
const {
  TEMPLATE_TYPE,
  sendTestInductionReminderEmail,
} = require('./lib/inductionReminderEmail');

async function logTestSend(adminClient, entry) {
  const { error } = await adminClient.from('email_send_log').insert(entry);
  if (error) {
    console.warn('Failed to write test email_send_log:', error.message);
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const {
      toEmail,
      contractorName = 'Test Contractor',
      companyName = 'Test Company Ltd',
      reminderKind = 'incomplete',
    } = req.body || {};

    const normalizedEmail = String(toEmail || '').trim();
    if (!normalizedEmail) {
      return res.status(400).json({ error: 'Missing toEmail' });
    }

    const normalizedKind = reminderKind === 'renewal'
      ? 'renewal'
      : reminderKind === 'expired'
        ? 'expired'
        : 'incomplete';

    const sendResult = await sendTestInductionReminderEmail({
      toEmail: normalizedEmail,
      contractorName,
      companyName,
      reminderKind: normalizedKind,
    });

    const adminClient = getSupabaseAdmin();
    if (adminClient) {
      await logTestSend(adminClient, {
        email_type: TEMPLATE_TYPE,
        recipient_email: normalizedEmail,
        status: 'sent',
        metadata: {
          test: true,
          contractorName,
          companyName,
          reminderKind: normalizedKind,
          messageId: sendResult.messageId || null,
        },
      });
    }

    return res.status(200).json({
      success: true,
      message: `Test induction reminder sent to ${normalizedEmail}`,
      messageId: sendResult.messageId || null,
      reminderKind: sendResult.reminderKind || normalizedKind,
    });
  } catch (error) {
    console.error('Failed to send test induction reminder:', error);

    const adminClient = getSupabaseAdmin();
    if (adminClient && req.body?.toEmail) {
      await logTestSend(adminClient, {
        email_type: TEMPLATE_TYPE,
        recipient_email: String(req.body.toEmail).trim(),
        status: 'failed',
        error_message: error.message,
        metadata: { test: true },
      });
    }

    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to send test induction reminder email',
    });
  }
};