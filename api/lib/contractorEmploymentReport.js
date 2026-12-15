const { sendContractorReportedLeftEmail } = require('./contractorReportedLeftEmail');

async function reportContractorNoLongerEmployedById(admin, contractorId) {
  const id = String(contractorId || '').trim();
  if (!id) {
    return { success: false, status: 400, error: 'Missing contractor id' };
  }

  const { data: contractor, error: contractorError } = await admin
    .from('contractors')
    .select('id, name, email, company_id, reported_no_longer_employed_at')
    .eq('id', id)
    .maybeSingle();

  if (contractorError) {
    return { success: false, status: 500, error: contractorError.message };
  }
  if (!contractor) {
    return { success: false, status: 404, error: 'Contractor not found' };
  }

  if (contractor.reported_no_longer_employed_at) {
    return {
      success: true,
      status: 200,
      alreadyReported: true,
      reportedAt: contractor.reported_no_longer_employed_at,
      contractorName: contractor.name,
    };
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
    return { success: false, status: 500, error: updateError.message };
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

  let notifiedCompanyContact = false;
  if (company?.contact_email) {
    try {
      await sendContractorReportedLeftEmail({
        toEmail: company.contact_email.trim(),
        contactName: company.contact_name || company.name,
        contractorName: contractor.name,
        contractorEmail: contractor.email,
        companyName: company.name,
      });
      notifiedCompanyContact = true;
    } catch (emailError) {
      console.warn('contractor employment report: company notification failed', emailError.message);
    }
  }

  return {
    success: true,
    status: 200,
    reportedAt,
    notifiedCompanyContact,
    contractorName: contractor.name,
    companyName: company?.name || null,
  };
}

function renderEmploymentReportHtmlPage({
  title,
  message,
  success = true,
}) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${title}</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #f9fafb; margin: 0; padding: 32px 16px; }
    .card { max-width: 480px; margin: 0 auto; background: white; border-radius: 12px; padding: 24px; border: 1px solid #e5e7eb; }
    h1 { font-size: 22px; color: ${success ? '#065f46' : '#b91c1c'}; margin-top: 0; }
    p { color: #374151; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${title}</h1>
    <p>${message}</p>
  </div>
</body>
</html>`;
}

module.exports = {
  reportContractorNoLongerEmployedById,
  renderEmploymentReportHtmlPage,
};