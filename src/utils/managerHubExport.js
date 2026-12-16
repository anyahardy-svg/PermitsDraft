import {
  formatInductionExpiryForCsv,
  getOtherSiteNames,
  getSiteInductionExpiry,
  getSiteInductionStatus,
  isExpiringWithinDays,
  INDUCTION_EXPIRING_SOON_DAYS,
} from './siteInductionStatus';

export function escapeCsvValue(value) {
  const str = String(value ?? '');
  // Always quote so Excel keeps commas/semicolons inside induction and service lists in the right column.
  return `"${str.replace(/"/g, '""')}"`;
}

function triggerCsvDownload(filename, csvContent) {
  const blob = new Blob(['\uFEFF', csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** Download a pre-built CSV string (e.g. from exportQuestionsSheet). */
export function downloadCsvText(filename, csvContent) {
  if (typeof document === 'undefined') {
    return false;
  }
  triggerCsvDownload(filename, csvContent);
  return true;
}

export function downloadCsv(filename, headers, rows) {
  if (typeof document === 'undefined') {
    return false;
  }

  const csvContent = [
    headers.join(','),
    ...rows.map((row) => row.map(escapeCsvValue).join(',')),
  ].join('\n');

  triggerCsvDownload(filename, csvContent);
  return true;
}

function formatStatusLabel(status) {
  if (status === 'inducted') {
    return 'Inducted';
  }
  if (status === 'expired') {
    return 'Expired';
  }
  if (status === 'not_inducted') {
    return 'Not inducted';
  }
  return 'Not on site';
}

function filterContractorsForExport(contractors, siteId, filter) {
  return contractors.filter((contractor) => {
    const status = getSiteInductionStatus(contractor, siteId);
    if (filter === 'all_at_site') {
      return status === 'inducted' || status === 'expired' || status === 'not_inducted';
    }
    if (filter === 'inducted') {
      return status === 'inducted';
    }
    if (filter === 'expired') {
      return status === 'expired';
    }
    if (filter === 'expiring_soon') {
      return isExpiringWithinDays(contractor, siteId, INDUCTION_EXPIRING_SOON_DAYS);
    }
    return false;
  });
}

const CONTRACTOR_EXPORT_LABELS = {
  all_at_site: 'all-contractors',
  inducted: 'inducted-contractors',
  expired: 'expired-contractors',
  expiring_soon: 'due-in-30-days',
};

export function exportContractorsCsv({
  contractors,
  siteId,
  siteIdToName = {},
  siteName = 'site',
  filter = 'all_at_site',
}) {
  const rows = filterContractorsForExport(contractors, siteId, filter);

  if (rows.length === 0) {
    if (typeof window !== 'undefined' && window.alert) {
      window.alert('No contractors to export for this filter.');
    }
    return false;
  }

  const headers = [
    'name',
    'email',
    'company',
    'induction_expiry',
    'status',
    'other_sites',
  ];

  const dataRows = rows.map((contractor) => {
    const status = getSiteInductionStatus(contractor, siteId);
    const otherSites = getOtherSiteNames(contractor, siteId, siteIdToName);
    return [
      contractor.name || '',
      contractor.email || '',
      contractor.company_name || contractor.companyName || '',
      formatInductionExpiryForCsv(getSiteInductionExpiry(contractor, siteId)),
      formatStatusLabel(status),
      otherSites.join('; '),
    ];
  });

  const safeSiteName = String(siteName).replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '') || 'site';
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `${safeSiteName}-${CONTRACTOR_EXPORT_LABELS[filter] || 'contractors'}-${dateStamp}.csv`;

  return downloadCsv(filename, headers, dataRows);
}

function formatDateForCsv(value) {
  if (!value) {
    return '';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  return date.toLocaleDateString('en-NZ');
}

export function exportCompaniesCsv({ companies, siteName = 'site' }) {
  if (!companies?.length) {
    if (typeof window !== 'undefined' && window.alert) {
      window.alert('No companies to export.');
    }
    return false;
  }

  const headers = [
    'name',
    'accreditation_status',
    'accredited_date',
    'public_liability_expiry',
    'accreditation_next_reminder_at',
    'motor_vehicle_insurance_expiry',
    'email',
    'contact_name',
    'contact_phone',
  ];

  const dataRows = companies.map((company) => [
    company.name || '',
    company.accreditationStatusLabel || company.accreditation_status || company.accreditationStatus || '',
    formatDateForCsv(company.accreditedDate || company.accredited_date),
    formatDateForCsv(company.publicLiabilityExpiry || company.public_liability_expiry),
    formatDateForCsv(company.accreditationNextReminderAt || company.accreditation_next_reminder_at),
    formatDateForCsv(company.motorVehicleInsuranceExpiry || company.motor_vehicle_insurance_expiry),
    company.email || '',
    company.contactName || company.contact_name || '',
    company.contactPhone || company.contact_phone || '',
  ]);

  const safeSiteName = String(siteName).replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '') || 'site';
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `${safeSiteName}-companies-${dateStamp}.csv`;

  return downloadCsv(filename, headers, dataRows);
}

export const SIGN_IN_CSV_HEADERS = [
  'name',
  'person_type',
  'company',
  'check_in',
  'check_out',
  'duration',
  'visiting_person',
];

function formatDateTimeForCsv(value) {
  if (!value) {
    return '';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  return date.toLocaleString('en-NZ', { timeZone: 'Pacific/Auckland' });
}

function formatDurationForCsv(minutes) {
  if (minutes == null || Number.isNaN(minutes)) {
    return '';
  }
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins ? `${hours}h ${mins}m` : `${hours}h`;
}

export function buildSignInExportRows(signIns = []) {
  return signIns.map((row) => [
    row.displayName || '',
    row.personType || '',
    row.displayCompany || '',
    formatDateTimeForCsv(row.check_in_time),
    row.check_out_time ? formatDateTimeForCsv(row.check_out_time) : 'Still on site',
    formatDurationForCsv(row.duration_minutes),
    row.visiting_person_name || '',
  ]);
}

export function exportSignInsCsv({ signIns, siteName = 'site' }) {
  if (!signIns?.length) {
    if (typeof window !== 'undefined' && window.alert) {
      window.alert('No sign-ins to export. Run a search first.');
    }
    return false;
  }

  const safeSiteName = String(siteName).replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '') || 'site';
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `${safeSiteName}-sign-in-history-${dateStamp}.csv`;

  return downloadCsv(filename, SIGN_IN_CSV_HEADERS, buildSignInExportRows(signIns));
}
