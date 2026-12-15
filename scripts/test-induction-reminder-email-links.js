const assert = require('assert');
const {
  getInductionUrlForKind,
  buildReportNoLongerEmployedBlock,
} = require('../api/lib/inductionReminderEmail');
const {
  issueEmploymentReportToken,
  verifyEmploymentReportToken,
} = require('../api/lib/contractorEmploymentReportToken');

process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-secret-for-token-signing-only';

assert.ok(getInductionUrlForKind('renewal').includes('/inductions/returning'));
assert.ok(getInductionUrlForKind('incomplete').includes('/inductions/new'));

const block = buildReportNoLongerEmployedBlock('https://example.com/report');
assert.match(block, /no longer work here/i);
assert.match(block, /example.com\/report/);

const token = issueEmploymentReportToken('11111111-1111-1111-1111-111111111111');
const verified = verifyEmploymentReportToken(token);
assert.strictEqual(verified.contractorId, '11111111-1111-1111-1111-111111111111');

console.log('induction reminder email links tests passed');