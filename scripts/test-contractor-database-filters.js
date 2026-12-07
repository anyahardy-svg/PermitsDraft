const assert = require('assert');
const {
  CONTRACTOR_EMPLOYMENT_FILTER_REPORTED_LEFT,
  CONTRACTOR_FILTER_NO_COMPANY,
  contractorPassesAdminFilters,
} = require('../src/utils/contractorDatabaseFilters');

const baseContractor = {
  id: '1',
  name: 'Jane Doe',
  email: 'jane@example.com',
  companyName: 'Acme',
  businessUnitIds: ['bu-1'],
  siteIds: ['site-a', 'site-b'],
};

assert.strictEqual(
  contractorPassesAdminFilters(baseContractor, { siteFilter: 'site-a' }),
  true,
);
assert.strictEqual(
  contractorPassesAdminFilters(baseContractor, { siteFilter: 'site-c' }),
  false,
);
assert.strictEqual(
  contractorPassesAdminFilters(baseContractor, {
    businessUnitFilter: 'bu-1',
    siteFilter: 'site-b',
    searchText: 'jane',
  }),
  true,
);
assert.strictEqual(
  contractorPassesAdminFilters(
    { ...baseContractor, company_id: null, companyId: null },
    { companyFilter: CONTRACTOR_FILTER_NO_COMPANY },
  ),
  true,
);
assert.strictEqual(
  contractorPassesAdminFilters(
    { ...baseContractor, company_id: 'co-1' },
    { companyFilter: CONTRACTOR_FILTER_NO_COMPANY },
  ),
  false,
);
assert.strictEqual(
  contractorPassesAdminFilters(baseContractor, {
    companyFilter: 'Other Co',
    siteFilter: 'site-a',
  }),
  false,
);
assert.strictEqual(
  contractorPassesAdminFilters(
    { ...baseContractor, reported_no_longer_employed_at: '2026-01-01T00:00:00.000Z' },
    { employmentFilter: CONTRACTOR_EMPLOYMENT_FILTER_REPORTED_LEFT },
  ),
  true,
);
assert.strictEqual(
  contractorPassesAdminFilters(baseContractor, { employmentFilter: CONTRACTOR_EMPLOYMENT_FILTER_REPORTED_LEFT }),
  false,
);

console.log('contractor database filter tests passed');
