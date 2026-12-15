-- Add "no longer work here" block and renewal induction URL placeholders to induction-reminder template.
-- {{reportNoLongerEmployedBlock}} and {{inductionUrl}} are filled by the server (returning URL for renewals).

UPDATE email_templates
SET
  html_content = '<h2>{{reminderTitle}}</h2>
<p>Hello {{contractorName}},</p>
<p>{{reminderBody}}</p>
<p><strong>Company:</strong> {{companyName}}</p>
<p><a href="{{inductionUrl}}" style="background-color: #3B82F6; color: white; padding: 10px 20px; border-radius: 5px; text-decoration: none; display: inline-block;">Open induction</a></p>
{{reportNoLongerEmployedBlock}}
<p>If you have already completed your induction, you can ignore this email.</p>
<p>If you have any questions, please contact us at {{supportEmail}}</p>',
  variables = '["contractorName", "companyName", "reminderTitle", "reminderBody", "inductionUrl", "inductionExpiry", "reportNoLongerEmployedUrl", "reportNoLongerEmployedBlock", "supportEmail"]'::jsonb,
  updated_at = NOW()
WHERE type = 'induction-reminder';