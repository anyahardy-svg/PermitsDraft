const { prepareEmailHtml } = require('./emailWrapper');
const { renderTemplate } = require('./emailTemplateHelpers');
const { DEFAULT_FROM_EMAIL, DEFAULT_FROM_NAME, sendEmailViaResend } = require('./resend');
const { formatDateNz } = require('../../lib/nzDates');
const {
  classifyInductionReminderKind,
  isInductionExpiryValid,
  normalizeInductionExpiryYmd,
} = require('./inductionReminderSchedule');

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const SUPPORT_EMAIL = 'support@contractorhq.co.nz';
const { issueEmploymentReportToken } = require('./contractorEmploymentReportToken');

const TEMPLATE_TYPE = 'induction-reminder';
const ORIGIN = 'https://contractorhq.co.nz';
const INDUCTION_URL_INCOMPLETE = `${ORIGIN}/inductions/new/`;
const INDUCTION_URL_RETURNING = `${ORIGIN}/inductions/returning/`;
const CONTRACTOR_PROFILE_URL = `${ORIGIN}/contractor-admin/profile/`;
const EMPLOYMENT_REPORT_API = `${ORIGIN}/api/report-contractor-no-longer-employed`;

const FALLBACK_TEMPLATE = {
  subject: 'Reminder: {{reminderTitle}}',
  html_content: `<h2>{{reminderTitle}}</h2>
<p>Hello {{contractorName}},</p>
<p>{{reminderBody}}</p>
<p><strong>Company:</strong> {{companyName}}</p>
<p><a href="{{inductionUrl}}" style="background-color: #3B82F6; color: white; padding: 10px 20px; border-radius: 5px; text-decoration: none; display: inline-block;">Open induction</a></p>
{{reportNoLongerEmployedBlock}}
<p>If you have any questions, please contact us at {{supportEmail}}</p>`,
};

function getInductionUrlForKind(kind) {
  return kind === 'renewal' ? INDUCTION_URL_RETURNING : INDUCTION_URL_INCOMPLETE;
}

function buildReportNoLongerEmployedBlock(reportUrl) {
  const safeUrl = reportUrl || CONTRACTOR_PROFILE_URL;
  return `<p style="margin-top: 20px; padding-top: 16px; border-top: 1px solid #e5e7eb; font-size: 14px; color: #4b5563;">
If you no longer work for this company, please let us know:
<a href="${safeUrl}" style="display: inline-block; margin-top: 8px; background-color: #f59e0b; color: white; padding: 8px 16px; border-radius: 6px; text-decoration: none; font-weight: 600;">I no longer work here</a>
</p>`;
}

function buildEmploymentReportUrl(contractor, { includeSignedLink = true } = {}) {
  if (!includeSignedLink || !contractor?.id) {
    return CONTRACTOR_PROFILE_URL;
  }
  try {
    const token = issueEmploymentReportToken(contractor.id);
    return `${EMPLOYMENT_REPORT_API}?token=${encodeURIComponent(token)}&format=html`;
  } catch (error) {
    console.warn('Could not issue employment report token:', error.message);
    return CONTRACTOR_PROFILE_URL;
  }
}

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

function formatExpiry(expiryRaw) {
  if (expiryRaw == null || expiryRaw === '') {
    return 'soon';
  }
  const trimmed = String(expiryRaw).trim();
  const ymd = normalizeInductionExpiryYmd(expiryRaw);
  if (!ymd && !trimmed) {
    return 'soon';
  }
  const hasTime = !/^\d{4}-\d{2}-\d{2}$/.test(trimmed);
  return formatDateNz(ymd || expiryRaw, { includeTime: hasTime });
}

function buildReminderCopy(contractor) {
  const kind = classifyInductionReminderKind(contractor);
  const expiryRaw = contractor.induction_expiry || contractor.inductionExpiry;
  const expiryYmd = normalizeInductionExpiryYmd(expiryRaw);
  if (kind === 'renewal') {
    if (expiryYmd && !isInductionExpiryValid(expiryYmd)) {
      return {
        kind,
        expiryYmd,
        reminderTitle: 'Your site induction has expired',
        reminderBody: `Your induction expired on ${formatExpiry(expiryRaw || expiryYmd)}. Please complete a returning induction before you next sign in on site.`,
      };
    }
    return {
      kind,
      expiryYmd,
      reminderTitle: 'Your site induction is due for renewal',
      reminderBody: expiryYmd
        ? `Your induction for sites under our programme expires on ${formatExpiry(expiryRaw || expiryYmd)}. Please complete a returning induction before you next sign in on site.`
        : 'Please complete a returning site induction before you next sign in on site.',
    };
  }
  return {
    kind,
    expiryYmd,
    reminderTitle: 'Please complete your site induction',
    reminderBody: 'You still need to complete your site induction before signing in. Please use the link below when you have a few minutes.',
  };
}

async function sendInductionReminderEmail({
  contractor,
  companyName,
  includeSignedEmploymentLink = true,
}) {
  const template = await getEmailTemplate(TEMPLATE_TYPE);
  if (!template) {
    throw new Error(`Email template not found: ${TEMPLATE_TYPE}`);
  }

  const copy = buildReminderCopy(contractor);
  const expiryForDisplay =
    copy.expiryYmd != null
      ? contractor.induction_expiry || copy.expiryYmd
      : contractor.induction_expiry;
  const inductionUrl = getInductionUrlForKind(copy.kind);
  const reportNoLongerEmployedUrl = buildEmploymentReportUrl(contractor, {
    includeSignedLink: includeSignedEmploymentLink,
  });
  const reportNoLongerEmployedBlock = buildReportNoLongerEmployedBlock(reportNoLongerEmployedUrl);

  const rendered = renderTemplate(template, {
    contractorName: contractor.name || 'Contractor',
    companyName: companyName || 'your company',
    reminderTitle: copy.reminderTitle,
    reminderBody: copy.reminderBody,
    inductionUrl,
    inductionExpiry: formatExpiry(expiryForDisplay),
    reportNoLongerEmployedUrl,
    reportNoLongerEmployedBlock,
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

  const testContractor = {
    name: String(contractorName || 'Test Contractor').trim() || 'Test Contractor',
    email: normalizedEmail,
  };
  if (reminderKind === 'renewal') {
    testContractor.induction_expiry = '2027-06-15';
  } else if (reminderKind === 'expired') {
    testContractor.induction_expiry = '2020-01-01';
  }

  return sendInductionReminderEmail({
    contractor: testContractor,
    companyName: String(companyName || 'Test Company Ltd').trim() || 'Test Company Ltd',
    includeSignedEmploymentLink: false,
  });
}

module.exports = {
  TEMPLATE_TYPE,
  sendInductionReminderEmail,
  sendTestInductionReminderEmail,
  buildReminderCopy,
  getInductionUrlForKind,
  buildReportNoLongerEmployedBlock,
};