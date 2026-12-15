const { prepareEmailHtml } = require('./emailWrapper');
const { renderTemplate } = require('./emailTemplateHelpers');
const { DEFAULT_FROM_EMAIL, DEFAULT_FROM_NAME, sendEmailViaResend } = require('./resend');
const { classifyInductionReminderKind } = require('./inductionReminderSchedule');

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const SUPPORT_EMAIL = 'support@contractorhq.co.nz';
const TEMPLATE_TYPE = 'induction-reminder';
const INDUCTION_URL = 'https://contractorhq.co.nz/inductions/';

const FALLBACK_TEMPLATE = {
  subject: 'Reminder: {{reminderTitle}}',
  html_content: `<h2>{{reminderTitle}}</h2>
<p>Hello {{contractorName}},</p>
<p>{{reminderBody}}</p>
<p><strong>Company:</strong> {{companyName}}</p>
<p><a href="{{inductionUrl}}">Open induction</a></p>
<p>If you have any questions, please contact us at {{supportEmail}}</p>`,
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
      if (data?.length) {
        return data[0];
      }
    }
  } catch (error) {
    console.warn(`Could not fetch email template (${type}):`, error.message);
  }
  return FALLBACK_TEMPLATE;
}

function formatExpiry(expiryYmd) {
  if (!expiryYmd) {
    return 'soon';
  }
  const date = new Date(`${expiryYmd}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    return String(expiryYmd);
  }
  return date.toLocaleDateString('en-NZ', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'Pacific/Auckland',
  });
}

function buildReminderCopy(contractor) {
  const kind = classifyInductionReminderKind(contractor);
  const expiry = contractor.induction_expiry;
  if (kind === 'renewal') {
    return {
      kind,
      reminderTitle: 'Your site induction is due for renewal',
      reminderBody: `Your induction for sites under our programme expires on ${formatExpiry(expiry)}. Please complete a returning induction before you next sign in on site.`,
    };
  }
  return {
    kind,
    reminderTitle: 'Please complete your site induction',
    reminderBody: 'You still need to complete your site induction before signing in. Please use the link below when you have a few minutes.',
  };
}

async function sendInductionReminderEmail({ contractor, companyName }) {
  const template = await getEmailTemplate(TEMPLATE_TYPE);
  if (!template) {
    throw new Error(`Email template not found: ${TEMPLATE_TYPE}`);
  }

  const copy = buildReminderCopy(contractor);
  const rendered = renderTemplate(template, {
    contractorName: contractor.name || 'Contractor',
    companyName: companyName || 'your company',
    reminderTitle: copy.reminderTitle,
    reminderBody: copy.reminderBody,
    inductionUrl: INDUCTION_URL,
    inductionExpiry: formatExpiry(contractor.induction_expiry),
    supportEmail: SUPPORT_EMAIL,
  });

  const htmlContent = prepareEmailHtml(rendered.content);
  const sendResult = await sendEmailViaResend({
    toEmail: contractor.email.trim(),
    toName: contractor.name || 'Contractor',
    subject: rendered.subject,
    htmlContent,
    fromEmail: DEFAULT_FROM_EMAIL,
    fromName: DEFAULT_FROM_NAME,
  });

  return { ...sendResult, reminderKind: copy.kind };
}

async function sendTestInductionReminderEmail({
  toEmail,
  contractorName = 'Test Contractor',
  companyName = 'Test Company Ltd',
  reminderKind = 'incomplete',
}) {
  const normalizedEmail = String(toEmail || '').trim();
  if (!normalizedEmail) {
    throw new Error('Missing toEmail');
  }

  const inductionExpiry = reminderKind === 'renewal' ? '2027-06-15' : '2020-01-01';
  return sendInductionReminderEmail({
    contractor: {
      name: String(contractorName || 'Test Contractor').trim() || 'Test Contractor',
      email: normalizedEmail,
      induction_expiry: inductionExpiry,
    },
    companyName: String(companyName || 'Test Company Ltd').trim() || 'Test Company Ltd',
  });
}

module.exports = {
  TEMPLATE_TYPE,
  sendInductionReminderEmail,
  sendTestInductionReminderEmail,
  buildReminderCopy,
};