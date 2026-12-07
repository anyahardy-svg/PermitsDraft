/** Sentinel value for Manage Contractors company dropdown — not a real company name. */
export const CONTRACTOR_FILTER_NO_COMPANY = 'No company assigned';

export function contractorHasAssignedCompany(contractor) {
  return Boolean(contractor?.company_id || contractor?.companyId);
}

export const CONTRACTOR_EMPLOYMENT_FILTER_REPORTED_LEFT = 'reported_left';
export const CONTRACTOR_EMPLOYMENT_FILTER_ACTIVE = 'active_only';

export function contractorReportedNoLongerEmployed(contractor) {
  return Boolean(contractor?.reported_no_longer_employed_at || contractor?.reportedNoLongerEmployedAt);
}

export function contractorPassesAdminFilters(contractor, {
  searchText = '',
  companyFilter = 'All',
  businessUnitFilter = 'All',
  siteFilter = 'All',
  employmentFilter = 'All',
} = {}) {
  const contractorEmail = contractor.email || '';
  const normalizedSearch = searchText.trim().toLowerCase();
  const matchesSearch = normalizedSearch === ''
    || contractor.name?.toLowerCase().includes(normalizedSearch)
    || contractorEmail.toLowerCase().includes(normalizedSearch);

  let matchesCompanyFilter = true;
  if (companyFilter === 'All') {
    matchesCompanyFilter = true;
  } else if (companyFilter === CONTRACTOR_FILTER_NO_COMPANY) {
    matchesCompanyFilter = !contractorHasAssignedCompany(contractor);
  } else {
    matchesCompanyFilter = (contractor.companyName || contractor.company) === companyFilter;
  }

  const businessUnitIds = contractor.businessUnitIds || contractor.business_unit_ids || [];
  const matchesBusinessUnitFilter = businessUnitFilter === 'All'
    || businessUnitIds.includes(businessUnitFilter);

  const siteIds = contractor.siteIds || contractor.site_ids || [];
  const matchesSiteFilter = siteFilter === 'All' || siteIds.includes(siteFilter);

  let matchesEmploymentFilter = true;
  if (employmentFilter === CONTRACTOR_EMPLOYMENT_FILTER_REPORTED_LEFT) {
    matchesEmploymentFilter = contractorReportedNoLongerEmployed(contractor);
  } else if (employmentFilter === CONTRACTOR_EMPLOYMENT_FILTER_ACTIVE) {
    matchesEmploymentFilter = !contractorReportedNoLongerEmployed(contractor);
  }

  return matchesSearch && matchesCompanyFilter && matchesBusinessUnitFilter && matchesSiteFilter
    && matchesEmploymentFilter;
}
