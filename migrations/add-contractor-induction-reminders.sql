-- Contractor induction email reminders (monthly until complete; ~11 months after completion before expiry)
-- Self-reported "no longer employed" for admin cleanup

ALTER TABLE contractors
  ADD COLUMN IF NOT EXISTS induction_next_reminder_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS induction_reminder_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS induction_reminder_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reported_no_longer_employed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_contractors_induction_next_reminder_at
  ON contractors (induction_next_reminder_at)
  WHERE induction_next_reminder_at IS NOT NULL
    AND reported_no_longer_employed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_contractors_reported_no_longer_employed_at
  ON contractors (reported_no_longer_employed_at DESC)
  WHERE reported_no_longer_employed_at IS NOT NULL;

ALTER TABLE email_send_log
  ADD COLUMN IF NOT EXISTS contractor_id UUID REFERENCES contractors(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_email_send_log_contractor_id
  ON email_send_log (contractor_id);

-- Incomplete / expired: first reminder in ~30 days
UPDATE contractors
SET induction_next_reminder_at = NOW() + interval '30 days'
WHERE email IS NOT NULL
  AND trim(email) <> ''
  AND reported_no_longer_employed_at IS NULL
  AND induction_next_reminder_at IS NULL
  AND (
    induction_expiry IS NULL
    OR induction_expiry::date < CURRENT_DATE
  );

-- Valid induction: schedule ~1 month before expiry (aligns with 11-month post-completion reminder)
UPDATE contractors
SET induction_next_reminder_at = (induction_expiry::timestamp AT TIME ZONE 'Pacific/Auckland') - interval '30 days'
WHERE email IS NOT NULL
  AND trim(email) <> ''
  AND reported_no_longer_employed_at IS NULL
  AND induction_next_reminder_at IS NULL
  AND induction_expiry IS NOT NULL
  AND induction_expiry::date >= CURRENT_DATE;

INSERT INTO email_templates (type, name, subject, html_content, description, variables, is_active)
VALUES (
  'induction-reminder',
  'Contractor Induction Reminder',
  'Reminder: {{reminderTitle}}',
  '<h2>{{reminderTitle}}</h2>
<p>Hello {{contractorName}},</p>
<p>{{reminderBody}}</p>
<p><strong>Company:</strong> {{companyName}}</p>
<p><a href="{{inductionUrl}}" style="background-color: #3B82F6; color: white; padding: 10px 20px; border-radius: 5px; text-decoration: none; display: inline-block;">Open induction</a></p>
<p>If you have already completed your induction, you can ignore this email.</p>
<p>If you have any questions, please contact us at {{supportEmail}}</p>',
  'Sent monthly to contractors who need to complete induction, or before induction expiry',
  '["contractorName", "companyName", "reminderTitle", "reminderBody", "inductionUrl", "inductionExpiry", "supportEmail"]'::jsonb,
  true
),
(
  'contractor-reported-left',
  'Contractor Reported No Longer Employed',
  '{{contractorName}} reported they no longer work for {{companyName}}',
  '<h2>Contractor profile cleanup</h2>
<p>Hello {{contactName}},</p>
<p><strong>{{contractorName}}</strong> ({{contractorEmail}}) has reported in Contractor Hub that they <strong>no longer work</strong> for <strong>{{companyName}}</strong>.</p>
<p>Please review their contractor profile in the admin portal and archive or delete it if appropriate.</p>
<p><a href="{{adminContractorsUrl}}" style="background-color: #3B82F6; color: white; padding: 10px 20px; border-radius: 5px; text-decoration: none; display: inline-block;">Manage contractors</a></p>
<p>If this was a mistake, the contractor can contact you or your site administrator.</p>
<p>{{supportEmail}}</p>',
  'Sent to the company contact when a contractor reports they no longer work there',
  '["contactName", "contractorName", "contractorEmail", "companyName", "adminContractorsUrl", "supportEmail"]'::jsonb,
  true
)
ON CONFLICT (type) DO NOTHING;