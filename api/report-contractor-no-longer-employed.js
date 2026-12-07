const { getSupabaseAdmin } = require('./supabaseAdmin');
const { sendContractorReportedLeftEmail } = require('./lib/contractorReportedLeftEmail');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { contractorId, email } = req.body || {};
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const id = String(contractorId || '').trim();

    if (!id || !normalizedEmail) {
      return res.status(400).json({ error: 'Missing contractorId or email' });
    }

    const admin = getSupabaseAdmin();
    if (!admin) {
      return res.status(500).json({ error: 'Server not configured' });
    }

    const { data: contractor, error: contractorError } = await admin
      .from('contractors')
      .select('id, name, email, company_id, reported_no_longer_employed_at')
      .eq('id', id)
      .maybeSingle();

    if (contractorError) {
      return res.status(500).json({ error: contractorError.message });
    }
    if (!contractor) {
      return res.status(404).json({ error: 'Contractor not found' });
    }

    if (String(contractor.email || '').trim().toLowerCase() !== normalizedEmail) {
      return res.status(403).json({ error: 'Email does not match this contractor profile' });
    }

    if (contractor.reported_no_longer_employed_at) {
      return res.status(200).json({
        success: true,
        alreadyReported: true,
        reportedAt: contractor.reported_no_longer_employed_at,
      });
    }

    const reportedAt = new Date().toISOString();
    const { error: updateError } = await admin
      .from('contractors')
      .update({
        reported_no_longer_employed_at: reportedAt,
        induction_next_reminder_at: null,
      })
      .eq('id', id);

    if (updateError) {
      return res.status(500).json({ error: updateError.message });
    }

    let company = null;
    if (contractor.company_id) {
      const { data } = await admin
        .from('companies')
        .select('name, contact_name, contact_email')
        .eq('id', contractor.company_id)
        .maybeSingle();
      company = data;
    }

    if (company?.contact_email) {
      try {
        await sendContractorReportedLeftEmail({
          toEmail: company.contact_email.trim(),
          contactName: company.contact_name || company.name,
          contractorName: contractor.name,
          contractorEmail: contractor.email,
          companyName: company.name,
        });
      } catch (emailError) {
        console.warn('report-contractor-no-longer-employed: notification email failed', emailError.message);
      }
    }

    return res.status(200).json({
      success: true,
      reportedAt,
      notifiedCompanyContact: Boolean(company?.contact_email),
    });
  } catch (error) {
    console.error('report-contractor-no-longer-employed error:', error);
    return res.status(500).json({ error: error.message || 'Server error' });
  }
};