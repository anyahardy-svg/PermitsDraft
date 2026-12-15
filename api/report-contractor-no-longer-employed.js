const { getSupabaseAdmin } = require('./supabaseAdmin');
const {
  reportContractorNoLongerEmployedById,
  renderEmploymentReportHtmlPage,
} = require('./lib/contractorEmploymentReport');
const { verifyEmploymentReportToken } = require('./lib/contractorEmploymentReportToken');

function wantsHtmlResponse(req) {
  const accept = String(req.headers?.accept || '');
  const format = req.query?.format;
  return format === 'html' || accept.includes('text/html');
}

module.exports = async function handler(req, res) {
  const admin = getSupabaseAdmin();
  if (!admin) {
    return res.status(500).json({ error: 'Server not configured' });
  }

  if (req.method === 'GET') {
    const token = req.query?.token;
    const tokenResult = verifyEmploymentReportToken(token);
    if (tokenResult.error) {
      if (wantsHtmlResponse(req)) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.status(400).send(renderEmploymentReportHtmlPage({
          success: false,
          title: 'Unable to confirm',
          message: tokenResult.error,
        }));
      }
      return res.status(400).json({ error: tokenResult.error });
    }

    const result = await reportContractorNoLongerEmployedById(admin, tokenResult.contractorId);
    if (wantsHtmlResponse(req)) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (!result.success) {
        return res.status(result.status || 500).send(renderEmploymentReportHtmlPage({
          success: false,
          title: 'Something went wrong',
          message: result.error || 'Please try again or sign in to Contractor Hub.',
        }));
      }

      const message = result.alreadyReported
        ? `We already have your report on file (${result.contractorName || 'your profile'}). Your company has been notified previously.`
        : `Thank you${result.contractorName ? `, ${result.contractorName}` : ''}. We have recorded that you no longer work${result.companyName ? ` for ${result.companyName}` : ''}${result.notifiedCompanyContact ? ', and your company contact has been emailed.' : '.'} You should not receive further induction reminders for this profile.`;

      return res.status(200).send(renderEmploymentReportHtmlPage({
        success: true,
        title: result.alreadyReported ? 'Already recorded' : 'Thank you',
        message,
      }));
    }

    if (!result.success) {
      return res.status(result.status || 500).json({ error: result.error });
    }
    return res.status(200).json(result);
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { contractorId, email, token } = req.body || {};

    if (token) {
      const tokenResult = verifyEmploymentReportToken(token);
      if (tokenResult.error) {
        return res.status(400).json({ error: tokenResult.error });
      }
      const result = await reportContractorNoLongerEmployedById(admin, tokenResult.contractorId);
      if (!result.success) {
        return res.status(result.status || 500).json({ error: result.error });
      }
      return res.status(200).json(result);
    }

    const normalizedEmail = String(email || '').trim().toLowerCase();
    const id = String(contractorId || '').trim();

    if (!id || !normalizedEmail) {
      return res.status(400).json({ error: 'Missing contractorId or email' });
    }

    const { data: contractor, error: contractorError } = await admin
      .from('contractors')
      .select('id, email')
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

    const result = await reportContractorNoLongerEmployedById(admin, id);
    if (!result.success) {
      return res.status(result.status || 500).json({ error: result.error });
    }
    return res.status(200).json(result);
  } catch (error) {
    console.error('report-contractor-no-longer-employed error:', error);
    return res.status(500).json({ error: error.message || 'Server error' });
  }
};