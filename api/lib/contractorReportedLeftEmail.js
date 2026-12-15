const { prepareEmailHtml } = require('./emailWrapper');
const { renderTemplate } = require('./emailTemplateHelpers');
const { DEFAULT_FROM_EMAIL, DEFAULT_FROM_NAME, sendEmailViaResend } = require('./resend');

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const SUPPORT_EMAIL = 'support@contractorhq.co.nz';
const TEMPLATE_TYPE = 'contractor-reported-left';
const ADMIN_CONTRACTORS_URL = 'https://contractorhq.co.nz/admin/contractors/';

const FALLBACK_TEMPLATE = {
  subject: '{{contractorName}} reported they no longer work for {{companyName}}',
  html_content: `<p><strong>{{contractorName}}</strong> reported they no longer work for {{companyName}}.</p>
<p><a href="{{adminContractorsUrl}}">Manage contractors</a></p>`,
};

async function getEmailTemplate(type) {
  try {
    const url = `${SUPABASE_URL}/rest/v1/email_templates?type=eq.${encodeURIComponent(type)}&is_active=eq.true&select=*&limit=1`;
    const response = await fetch(url, {
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
    });
    if (response.ok) {
      const data = await response.json();
      if (data?.[0]) {
        return data[0];
      }
    }
  } catch (error) {
    console.warn(`Could not fetch email template (${type}):`, error.message);
  }
  return FALLBACK_TEMPLATE;
}

async function sendContractorReportedLeftEmail({
  toEmail,
  contactName,
  contractorName,
  contractorEmail,
  companyName,
}) {
  const template = await getEmailTemplate(TEMPLATE_TYPE);
  const rendered = renderTemplate(template, {
    contactName: contactName || 'Admin',
    contractorName: contractorName || 'Contractor',
    contractorEmail: contractorEmail || '',
    companyName: companyName || 'your company',
    adminContractorsUrl: ADMIN_CONTRACTORS_URL,
    supportEmail: SUPPORT_EMAIL,
  });

  const htmlContent = prepareEmailHtml(rendered.content);
  return sendEmailViaResend({
    toEmail,
    toName: contactName || 'Admin',
    subject: rendered.subject,
    htmlContent,
    fromEmail: DEFAULT_FROM_EMAIL,
    fromName: DEFAULT_FROM_NAME,
  });
}

module.exports = {
  TEMPLATE_TYPE,
  sendContractorReportedLeftEmail,
};