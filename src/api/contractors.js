import { supabase } from '../supabaseClient';
import { fetchAllPaginated, IN_QUERY_BATCH_SIZE } from './pagination';
import {
  attachSiteInductionsToContractors,
  syncSiteInductionRecordsFromProgress,
} from './contractorInductions';
import { getSiteInductionStatus, isInductedAnywhere } from '../utils/siteInductionStatus';
import { contractorMatchesKioskSignInSearch } from '../utils/kioskContractorSearch';
import { getNzYmd } from '../utils/nzDates';
import {
  scheduleInductionNextReminderAfterCompletion,
  scheduleInductionNextReminderAt,
} from '../utils/inductionReminderSchedule';
import {
  contractorDataCreate,
  contractorDataCreateForKiosk,
  contractorDataDelete,
  contractorDataGet,
  contractorDataGetForKiosk,
  contractorDataUpdateForKiosk,
  contractorDataListAll,
  contractorDataListByCompany,
  contractorDataFindForInduction,
  contractorDataListBySite,
  contractorDataListExpiredInductions,
  contractorDataListForKiosk,
  contractorDataSearchForKiosk,
  contractorDataUpdate,
  getRequestingAdminId,
  isAdminSessionActive,
} from './contractorData';
import { companyDataListAtSite, companyDataListNamesByIds } from './companyData';
import { listInductionContractorsViaApi } from './inductionContractors';
import {
  findContractorForCsvImport,
  findContractorInCompany,
} from '../utils/contractorCsvImportMatch';

export { findContractorForCsvImport, findContractorInCompany };

/** Prefer Edge when admin session or kiosk paths; fall back to PostgREST until Edge is deployed / if invoke fails. */
async function withContractorDataFallback(edgeFn, directFn, { label = 'contractor-data' } = {}) {
  try {
    return await edgeFn();
  } catch (edgeError) {
    console.warn(`⚠️ ${label} edge failed, using direct PostgREST fallback:`, edgeError?.message || edgeError);
    try {
      return await directFn();
    } catch (directError) {
      const directMsg = directError?.message || String(directError);
      if (/permission denied|42501/i.test(directMsg)) {
        throw new Error(
          `${label}: Edge failed (${edgeError?.message || edgeError}). Table is locked down — sign in as admin and ensure contractor-data is deployed.`,
        );
      }
      throw directError;
    }
  }
}

function mapEdgeRowsToApp(rows) {
  return (rows || []).map(transformContractor);
}

function shouldPreferContractorEdgeForAdmin() {
  return Boolean(getRequestingAdminId() || isAdminSessionActive());
}

function shouldUseKioskContractorEdge() {
  return !shouldPreferContractorEdgeForAdmin();
}

const fetchCompanyNameMapDirect = async (companyIds) => {
  const uniqueIds = [...new Set((companyIds || []).filter(Boolean))];
  if (uniqueIds.length === 0) return {};

  const companyMap = {};
  for (let i = 0; i < uniqueIds.length; i += IN_QUERY_BATCH_SIZE) {
    const batch = uniqueIds.slice(i, i + IN_QUERY_BATCH_SIZE);
    const { data: companies, error } = await supabase
      .from('companies')
      .select('id, name')
      .in('id', batch);

    if (error) throw error;

    for (const company of companies || []) {
      companyMap[company.id] = company.name;
    }
  }

  return companyMap;
};

const fetchCompanyNameMap = async (companyIds) => {
  const uniqueIds = [...new Set((companyIds || []).filter(Boolean))];
  if (uniqueIds.length === 0) return {};

  try {
    const rows = await companyDataListNamesByIds(uniqueIds);
    const companyMap = {};
    for (const company of rows || []) {
      companyMap[company.id] = company.name;
    }
    return companyMap;
  } catch (edgeError) {
    console.warn('⚠️ company-data listNamesByIds failed, using PostgREST fallback:', edgeError?.message);
    return fetchCompanyNameMapDirect(uniqueIds);
  }
};

const fetchCompanyNameById = async (companyId) => {
  if (!companyId) return null;
  const map = await fetchCompanyNameMap([companyId]);
  return map[companyId] || null;
};

const attachCompanyNames = async (contractors) => {
  const companyIds = (contractors || []).map((contractor) => contractor.company_id);
  let companyMap = {};

  try {
    companyMap = await fetchCompanyNameMap(companyIds);
  } catch (error) {
    console.warn('⚠️ Could not fetch company names for contractors:', error.message);
  }

  return (contractors || []).map((contractor) => ({
    ...contractor,
    company_name: companyMap[contractor.company_id] || contractor.company_name || '',
  }));
};

// Helper function to transform Supabase data to app format
const transformContractor = (dbContractor) => {
  // Get company name from either direct column or joined companies table
  const getCompanyName = () => {
    if (dbContractor.company_name) return dbContractor.company_name;
    if (dbContractor.companies && dbContractor.companies.name) return dbContractor.companies.name;
    return '';
  };
  
  return {
    id: dbContractor.id,
    name: dbContractor.name,
    email: dbContractor.email,
    phone: dbContractor.phone,
    companyId: dbContractor.company_id,
    company_id: dbContractor.company_id,
    companyName: getCompanyName(),
    company_name: getCompanyName(),
    businessUnitIds: dbContractor.business_unit_ids || [],
    business_unit_ids: dbContractor.business_unit_ids || [],
    inductionExpiry: dbContractor.induction_expiry,
    induction_expiry: dbContractor.induction_expiry,
    serviceIds: dbContractor.service_ids || [],
    service_ids: dbContractor.service_ids || [],
    services: dbContractor.services || [],
    serviceNames: dbContractor.service_names || [],
    service_names: dbContractor.service_names || [],
    siteIds: dbContractor.site_ids || [],
    site_ids: dbContractor.site_ids || [],
    site_inductions: dbContractor.site_inductions || dbContractor.siteInductions || undefined,
    siteInductions: dbContractor.site_inductions || dbContractor.siteInductions || undefined,
    site_induction_records: dbContractor.site_induction_records || dbContractor.siteInductionRecords || undefined,
    siteInductionRecords: dbContractor.site_induction_records || dbContractor.siteInductionRecords || undefined,
    attachments: dbContractor.attachments || [],
    createdAt: dbContractor.created_at,
    created_at: dbContractor.created_at,
    inductionNextReminderAt: dbContractor.induction_next_reminder_at || null,
    induction_next_reminder_at: dbContractor.induction_next_reminder_at || null,
    inductionReminderSentAt: dbContractor.induction_reminder_sent_at || null,
    induction_reminder_sent_at: dbContractor.induction_reminder_sent_at || null,
    inductionReminderCount: dbContractor.induction_reminder_count ?? 0,
    induction_reminder_count: dbContractor.induction_reminder_count ?? 0,
    reportedNoLongerEmployedAt: dbContractor.reported_no_longer_employed_at || null,
    reported_no_longer_employed_at: dbContractor.reported_no_longer_employed_at || null,
  };
};

function applyInductionReminderFieldsOnWrite(dbData) {
  if (dbData.reported_no_longer_employed_at) {
    dbData.induction_next_reminder_at = null;
    return dbData;
  }

  if (dbData.induction_next_reminder_at !== undefined) {
    return dbData;
  }

  const email = String(dbData.email || '').trim();
  if (!email) {
    return dbData;
  }

  dbData.induction_next_reminder_at = scheduleInductionNextReminderAt({
    induction_expiry: dbData.induction_expiry,
  });

  return dbData;
}

const createContractorDirect = async (contractorData) => {
  const dbData = applyInductionReminderFieldsOnWrite({
    ...contractorData,
    service_ids: contractorData.service_ids || contractorData.serviceIds || contractorData.services || [],
  });

  const { data, error } = await supabase.from('contractors').insert([dbData]).select();
  if (error) throw error;

  const contractor = data[0];
  if (contractor?.company_id) {
    try {
      const name = await fetchCompanyNameById(contractor.company_id);
      if (name) {
        contractor.company_name = name;
      }
    } catch (err) {
      console.warn('Could not fetch company for contractor:', err.message);
    }
  }

  return contractor ? transformContractor(contractor) : null;
};

// Create a new contractor
export const createContractor = async (contractorData) => {
  try {
    if (shouldPreferContractorEdgeForAdmin()) {
      return await withContractorDataFallback(
        () => contractorDataCreate(contractorData).then((row) => (row ? transformContractor(row) : null)),
        () => createContractorDirect(contractorData),
        { label: 'createContractor' },
      );
    }
    if (shouldUseKioskContractorEdge()) {
      return await withContractorDataFallback(
        () => contractorDataCreateForKiosk(contractorData).then((row) => (row ? transformContractor(row) : null)),
        () => createContractorDirect(contractorData),
        { label: 'createContractor-kiosk' },
      );
    }
    return await createContractorDirect(contractorData);
  } catch (error) {
    console.error('Error creating contractor:', error.message);
    throw error;
  }
};

const listContractorsDirect = async () => {
  const data = await fetchAllPaginated((from, to) =>
    supabase.from('contractors').select().order('name', { ascending: true }).range(from, to),
  );
  const contractorsWithCompanies = await attachCompanyNames(data);
  return contractorsWithCompanies.map(transformContractor);
};

/** Standalone /inductions (no admin login). Uses Vercel service role — does not require contractor-data v7. */
async function listContractorsForStandaloneInduction() {
  try {
    const rows = await listInductionContractorsViaApi();
    return mapEdgeRowsToApp(rows);
  } catch (apiError) {
    const apiMsg = apiError?.message || String(apiError);
    throw new Error(
      `Could not load contractors for induction (${apiMsg}). ` +
        'Deploy the web app to Vercel with SUPABASE_SERVICE_ROLE_KEY set (uses /api/induction-contractors). ' +
        'Supabase contractor-data v7 is not required.',
    );
  }
}

// Get all contractors with company details
export const listContractors = async (requestingAdminId) => {
  try {
    if (shouldPreferContractorEdgeForAdmin() || requestingAdminId) {
      const transformed = await withContractorDataFallback(
        () => contractorDataListAll(requestingAdminId).then(mapEdgeRowsToApp),
        () => listContractorsDirect(),
        { label: 'listContractors' },
      );
      console.log('✅ Contractors loaded:', transformed.length);
      return transformed;
    }

    const transformed = await listContractorsForStandaloneInduction();
    console.log('✅ Contractors loaded (induction via API):', transformed.length);
    return transformed;
  } catch (error) {
    console.error('❌ Error fetching contractors:', error.message);
    throw error;
  }
};

const getContractorDirect = async (contractorId) => {
  const { data, error } = await supabase.from('contractors').select().eq('id', contractorId).single();
  if (error) throw error;

  if (data?.company_id) {
    try {
      const name = await fetchCompanyNameById(data.company_id);
      if (name) {
        data.company_name = name;
      }
    } catch (err) {
      console.warn('Could not fetch company for contractor:', err.message);
    }
  }

  return data ? transformContractor(data) : null;
};

// Get a single contractor
export const getContractor = async (contractorId) => {
  try {
    if (shouldPreferContractorEdgeForAdmin()) {
      return await withContractorDataFallback(
        () => contractorDataGet(contractorId).then((row) => (row ? transformContractor(row) : null)),
        () => getContractorDirect(contractorId),
        { label: 'getContractor' },
      );
    }
    return await withContractorDataFallback(
      () => contractorDataGetForKiosk(contractorId).then((row) => (row ? transformContractor(row) : null)),
      () => getContractorDirect(contractorId),
      { label: 'getContractor-kiosk' },
    );
  } catch (error) {
    console.error('Error fetching contractor:', error.message);
    throw error;
  }
};

export const getContractorWithSiteInductions = async (contractorId) => {
  const contractor = await getContractor(contractorId);
  if (!contractor) {
    return null;
  }

  await syncSiteInductionRecordsFromProgress(contractorId);
  const [withSiteInductions] = await attachSiteInductionsToContractors([contractor]);
  return withSiteInductions;
};

const mapUpdatesToDb = (updates) => {
  const dbUpdates = {};
  for (const [key, value] of Object.entries(updates)) {
    if (key === 'serviceIds') {
      dbUpdates.service_ids = value;
    } else if (key === 'siteIds') {
      dbUpdates.site_ids = value;
    } else if (key === 'businessUnitIds') {
      dbUpdates.business_unit_ids = value;
    } else if (key === 'companyId') {
      dbUpdates.company_id = value;
    } else if (key === 'inductionExpiry') {
      dbUpdates.induction_expiry = value;
    } else {
      dbUpdates[key] = value;
    }
  }
  return dbUpdates;
};

const updateContractorDirect = async (contractorId, updates) => {
  const dbUpdates = mapUpdatesToDb(updates);
  if (dbUpdates.reported_no_longer_employed_at) {
    dbUpdates.induction_next_reminder_at = null;
  } else if (
    dbUpdates.reported_no_longer_employed_at === null
    && dbUpdates.induction_next_reminder_at === undefined
  ) {
    dbUpdates.induction_next_reminder_at = scheduleInductionNextReminderAt({
      induction_expiry: dbUpdates.induction_expiry,
    });
  } else if (
    dbUpdates.induction_expiry !== undefined
    && dbUpdates.induction_next_reminder_at === undefined
    && !dbUpdates.reported_no_longer_employed_at
  ) {
    dbUpdates.induction_next_reminder_at = scheduleInductionNextReminderAt({
      induction_expiry: dbUpdates.induction_expiry,
    });
  }
  const { data, error } = await supabase
    .from('contractors')
    .update(dbUpdates)
    .eq('id', contractorId)
    .select();
  if (error) throw error;
  if (!data?.length) {
    return null;
  }

  const contractor = data[0];
  if (contractor?.company_id) {
    try {
      const name = await fetchCompanyNameById(contractor.company_id);
      if (name) {
        contractor.company_name = name;
      }
    } catch (err) {
      console.warn('Could not fetch company for contractor:', err.message);
    }
  }

  return contractor ? transformContractor(contractor) : null;
};

// Update a contractor
export const updateContractor = async (contractorId, updates) => {
  try {
    if (shouldPreferContractorEdgeForAdmin()) {
      return await withContractorDataFallback(
        () =>
          contractorDataUpdate(contractorId, updates).then((row) => (row ? transformContractor(row) : null)),
        () => updateContractorDirect(contractorId, updates),
        { label: 'updateContractor' },
      );
    }
    if (shouldUseKioskContractorEdge()) {
      return await withContractorDataFallback(
        () =>
          contractorDataUpdateForKiosk(contractorId, updates).then((row) =>
            row ? transformContractor(row) : null,
          ),
        () => updateContractorDirect(contractorId, updates),
        { label: 'updateContractor-kiosk' },
      );
    }
    return await updateContractorDirect(contractorId, updates);
  } catch (error) {
    console.error('Error updating contractor:', error.message);
    throw error;
  }
};

// Delete a contractor (admin / manager hub — uses contractor-data Edge; direct PostgREST delete is blocked by RLS).
/**
 * Send a real induction reminder to the contractor on file (signed “no longer work here” link).
 * Does not advance the monthly reminder schedule unless updateReminderSchedule is true.
 */
export const sendContractorInductionReminder = async (
  contractorId,
  requestingAdminId,
  { updateReminderSchedule = false } = {},
) => {
  const adminId = requestingAdminId || getRequestingAdminId();
  if (!adminId) {
    return { success: false, error: 'Admin session is required' };
  }
  if (!contractorId) {
    return { success: false, error: 'Missing contractorId' };
  }

  try {
    const response = await fetch('/api/send-contractor-induction-reminder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contractorId,
        requestingAdminId: adminId,
        updateReminderSchedule,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return { success: false, error: data.error || 'Failed to send induction reminder' };
    }
    return {
      success: true,
      message: data.message,
      reminderKind: data.reminderKind,
      recipientEmail: data.recipientEmail,
    };
  } catch (error) {
    return { success: false, error: error.message || 'Failed to send induction reminder' };
  }
};

export const deleteContractor = async (contractorId, requestingAdminId) => {
  try {
    const adminId = requestingAdminId || getRequestingAdminId();
    const useEdge = Boolean(adminId) || shouldPreferContractorEdgeForAdmin();

    if (useEdge) {
      try {
        return await contractorDataDelete(contractorId, adminId || undefined);
      } catch (edgeError) {
        const msg = edgeError?.message || String(edgeError);
        throw new Error(
          msg.includes('permission denied') || /42501/i.test(msg)
            ? 'Delete failed: the contractors table is protected. Sign in again as admin and ensure the contractor-data Edge Function is deployed.'
            : msg || 'Failed to delete contractor',
        );
      }
    }

    throw new Error('Sign in as an admin to delete contractors.');
  } catch (error) {
    console.error('Error deleting contractor:', error.message);
    throw error;
  }
};

const normalizeNameForMatch = (name) => (name || '').trim().toLowerCase();

/** Same rules as contractor-data `findForInduction`: same company, name, and email. */
export function matchesInductionDuplicateProfile(contractor, { companyId, email, name }) {
  const contractorCompanyId = contractor?.companyId || contractor?.company_id;
  if (!companyId || contractorCompanyId !== companyId) {
    return false;
  }

  const emailNorm = String(email || '').trim().toLowerCase();
  const rowEmail = String(contractor?.email || '').trim().toLowerCase();
  const emailMatch = Boolean(emailNorm && rowEmail && rowEmail === emailNorm);

  const nameNorm = normalizeNameForMatch(name);
  const rowName = normalizeNameForMatch(contractor?.name);
  const nameMatch = Boolean(nameNorm && rowName && rowName === nameNorm);

  return emailMatch && nameMatch;
}

const findExistingContractorForInductionDirect = async ({ companyId, email, name }) => {
  const emailTrim = String(email || '').trim();
  const nameTrim = String(name || '').trim();
  if (!emailTrim || !nameTrim) {
    return null;
  }

  const { data, error } = await supabase
    .from('contractors')
    .select('*')
    .eq('company_id', companyId)
    .ilike('email', emailTrim);
  if (error) throw error;

  for (const row of data || []) {
    const asApp = transformContractor(row);
    if (matchesInductionDuplicateProfile(asApp, { companyId, email: emailTrim, name: nameTrim })) {
      return asApp;
    }
  }
  return null;
};

/**
 * Before creating a contractor from the "New contractor" induction path, detect an existing row
 * for the same company with the same name and email.
 */
export async function findExistingContractorForInduction({ companyId, email, name }) {
  if (!companyId) return null;
  const emailTrim = String(email || '').trim();
  const nameTrim = String(name || '').trim();
  if (!emailTrim || !nameTrim) return null;

  const criteria = { companyId, email: emailTrim, name: nameTrim };

  try {
    const rows = await withContractorDataFallback(
      () => contractorDataFindForInduction(criteria).then(mapEdgeRowsToApp),
      () => findExistingContractorForInductionDirect(criteria).then((row) => (row ? [row] : [])),
      { label: 'findExistingContractorForInduction' },
    );
    const list = Array.isArray(rows) ? rows : rows ? [rows] : [];
    return list.find((row) => matchesInductionDuplicateProfile(row, criteria)) || null;
  } catch (error) {
    console.warn('Could not check for duplicate contractor:', error?.message || error);
    return null;
  }
}

// Get contractors by company
export const listContractorsByCompany = async (companyId) => {
  try {
    if (shouldPreferContractorEdgeForAdmin()) {
      return await withContractorDataFallback(
        () => contractorDataListByCompany(companyId).then(mapEdgeRowsToApp),
        async () => {
          const data = await fetchAllPaginated((from, to) =>
            supabase
              .from('contractors')
              .select('*, companies(name)')
              .eq('company_id', companyId)
              .order('name', { ascending: true })
              .range(from, to),
          );
          return data.map(transformContractor);
        },
        { label: 'listContractorsByCompany' },
      );
    }

    const data = await fetchAllPaginated((from, to) =>
      supabase
        .from('contractors')
        .select('*, companies(name)')
        .eq('company_id', companyId)
        .order('name', { ascending: true })
        .range(from, to),
    );
    return data.map(transformContractor);
  } catch (error) {
    console.error('Error fetching contractors by company:', error.message);
    throw error;
  }
};

// Get contractors with expired inductions
export const listContractorsWithExpiredInductions = async () => {
  try {
    if (shouldPreferContractorEdgeForAdmin()) {
      return await withContractorDataFallback(
        () => contractorDataListExpiredInductions().then(mapEdgeRowsToApp),
        async () => {
          const today = getNzYmd();
          const data = await fetchAllPaginated((from, to) =>
            supabase
              .from('contractors')
              .select('*, companies(name)')
              .lt('induction_expiry', today)
              .order('induction_expiry', { ascending: false })
              .range(from, to),
          );
          return data.map(transformContractor);
        },
        { label: 'listContractorsWithExpiredInductions' },
      );
    }

    const today = getNzYmd();
    const data = await fetchAllPaginated((from, to) =>
      supabase
        .from('contractors')
        .select('*, companies(name)')
        .lt('induction_expiry', today)
        .order('induction_expiry', { ascending: false })
        .range(from, to),
    );
    return data.map(transformContractor);
  } catch (error) {
    console.error('Error fetching contractors with expired inductions:', error.message);
    throw error;
  }
};

// Remove a contractor from a specific site (does not delete the contractor record)
export const removeContractorFromSite = async (contractorId, siteId) => {
  try {
    if (!contractorId || !siteId) {
      throw new Error('Contractor and site are required');
    }

    const contractor = await getContractor(contractorId);
    const existingSiteIds = contractor.site_ids || contractor.siteIds || [];

    if (!existingSiteIds.includes(siteId)) {
      return contractor;
    }

    await supabase
      .from('contractor_inductions')
      .delete()
      .eq('contractor_id', contractorId)
      .eq('site_id', siteId);

    return updateContractor(contractorId, {
      site_ids: existingSiteIds.filter((id) => id !== siteId),
    });
  } catch (error) {
    console.error('Error removing contractor from site:', error.message);
    throw error;
  }
};

const mergeUniqueContractors = (...lists) => {
  const byId = new Map();
  for (const list of lists) {
    for (const row of list || []) {
      if (row?.id) {
        byId.set(row.id, row);
      }
    }
  }

  return Array.from(byId.values()).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
};

const fetchContractorsByCompanyIds = async (companyIds) => {
  const uniqueIds = [...new Set((companyIds || []).filter(Boolean))];
  if (uniqueIds.length === 0) {
    return [];
  }

  const rows = [];
  for (let i = 0; i < uniqueIds.length; i += IN_QUERY_BATCH_SIZE) {
    const batch = uniqueIds.slice(i, i + IN_QUERY_BATCH_SIZE);
    const batchRows = await fetchAllPaginated((from, to) =>
      supabase
        .from('contractors')
        .select('*')
        .in('company_id', batch)
        .order('name', { ascending: true })
        .range(from, to)
    );
    rows.push(...batchRows);
  }

  return rows;
};

const fetchCompanyIdsForKioskSiteDirect = async (siteId, businessUnitId) => {
  const ids = new Set();

  const bySite = await fetchAllPaginated((from, to) =>
    supabase
      .from('companies')
      .select('id')
      .contains('site_ids', [siteId])
      .range(from, to)
  );
  (bySite || []).forEach((company) => ids.add(company.id));

  if (businessUnitId) {
    const byBusinessUnit = await fetchAllPaginated((from, to) =>
      supabase
        .from('companies')
        .select('id')
        .overlaps('business_unit_ids', [businessUnitId])
        .range(from, to)
    );
    (byBusinessUnit || []).forEach((company) => ids.add(company.id));
  }

  return Array.from(ids);
};

const fetchCompanyIdsForKioskSite = async (siteId, businessUnitId) => {
  if (shouldUseKioskContractorEdge()) {
    try {
      const ids = new Set();
      const atSite = await companyDataListAtSite(siteId);
      (atSite || []).forEach((row) => ids.add(row.id));

      if (businessUnitId) {
        const byBusinessUnit = await fetchAllPaginated((from, to) =>
          supabase
            .from('companies')
            .select('id')
            .overlaps('business_unit_ids', [businessUnitId])
            .range(from, to)
        );
        (byBusinessUnit || []).forEach((company) => ids.add(company.id));
      }

      return Array.from(ids);
    } catch (edgeError) {
      console.warn('⚠️ company-data listAtSite for kiosk failed, fallback:', edgeError?.message);
    }
  }
  return fetchCompanyIdsForKioskSiteDirect(siteId, businessUnitId);
};

function escapeIlikePattern(value) {
  return String(value).replace(/[\\%_]/g, '\\$&');
}

const searchContractorsForKioskDirect = async (siteId, searchText, limit = 40) => {
  const trimmed = searchText?.trim();
  if (!trimmed || trimmed.length < 2) {
    return [];
  }

  const pattern = `%${escapeIlikePattern(trimmed)}%`;

    const [
      { data: siteAssigned, error: siteError },
      { data: globalNameMatches, error: globalError },
      { data: inductedAnywhereMatches, error: inductedAnywhereError },
    ] = await Promise.all([
      supabase
        .from('contractors')
        .select('*')
        .contains('site_ids', [siteId])
        .or(`name.ilike.${pattern},email.ilike.${pattern}`)
        .order('name', { ascending: true })
        .limit(limit),
      supabase
        .from('contractors')
        .select('*')
        .or(`name.ilike.${pattern},email.ilike.${pattern}`)
        .order('name', { ascending: true })
        .limit(limit * 3),
      supabase
        .from('contractors')
        .select('*, contractor_inductions!inner(contractor_id)')
        .or(`name.ilike.${pattern},email.ilike.${pattern}`)
        .order('name', { ascending: true })
        .limit(limit * 3),
    ]);

    if (siteError) {
      throw siteError;
    }
    if (globalError) {
      throw globalError;
    }
    if (inductedAnywhereError) {
      console.warn('Kiosk search: could not load cross-site inducted contractors:', inductedAnywhereError.message);
    }

    const merged = mergeUniqueContractors(
      siteAssigned || [],
      inductedAnywhereMatches || [],
      globalNameMatches || [],
    );
    const withCompanies = await attachCompanyNames(merged);
    const transformed = withCompanies.map(transformContractor);
    const withInductions = await attachSiteInductionsToContractors(transformed);

  return withInductions
    .filter((contractor) => contractorMatchesKioskSignInSearch(contractor, siteId))
    .slice(0, limit);
};

// Kiosk search: site roster matches plus anyone inducted anywhere (other sites).
export const searchContractorsForKiosk = async (siteId, searchText, limit = 40) => {
  try {
    if (!siteId) {
      return [];
    }

    const runEdge = async () => {
      const rows = await contractorDataSearchForKiosk(siteId, searchText, limit);
      // Edge attaches inductions (service role) and filters eligible sign-ins.
      return mapEdgeRowsToApp(rows);
    };

    return await withContractorDataFallback(
      runEdge,
      () => searchContractorsForKioskDirect(siteId, searchText, limit),
      { label: 'searchContractorsForKiosk' },
    );
  } catch (error) {
    console.error('Error searching contractors for kiosk:', error.message);
    throw error;
  }
};

const listContractorsForKioskDirect = async (siteId) => {
  const { data: site, error: siteError } = await supabase
      .from('sites')
      .select('id, business_unit_id')
      .eq('id', siteId)
      .maybeSingle();

    if (siteError) {
      throw siteError;
    }

    const businessUnitId = site?.business_unit_id || null;

    const [bySiteAssignment, byBusinessUnit, companyIds] = await Promise.all([
      fetchAllPaginated((from, to) =>
        supabase
          .from('contractors')
          .select('*')
          .contains('site_ids', [siteId])
          .order('name', { ascending: true })
          .range(from, to)
      ),
      businessUnitId
        ? fetchAllPaginated((from, to) =>
            supabase
              .from('contractors')
              .select('*')
              .overlaps('business_unit_ids', [businessUnitId])
              .order('name', { ascending: true })
              .range(from, to)
          )
        : Promise.resolve([]),
      fetchCompanyIdsForKioskSite(siteId, businessUnitId),
    ]);

    const [byCompany, inductedContractorIds] = await Promise.all([
      fetchContractorsByCompanyIds(companyIds),
      fetchContractorIdsWithSiteInductionRecord(siteId),
    ]);

    const assignedIds = new Set(
      mergeUniqueContractors(bySiteAssignment, byBusinessUnit, byCompany).map((row) => row.id)
    );
    const inductedOnlyIds = inductedContractorIds.filter((contractorId) => !assignedIds.has(contractorId));
    const bySiteInductionRecord = await fetchContractorsByIds(inductedOnlyIds);

  const merged = mergeUniqueContractors(bySiteAssignment, byBusinessUnit, byCompany, bySiteInductionRecord);
  const withCompanies = await attachCompanyNames(merged);
  const transformed = withCompanies.map(transformContractor);
  return attachSiteInductionsToContractors(transformed);
};

// Kiosk sign-in: contractors assigned to the site, in the site's business unit,
// or belonging to a company linked to the site / business unit.
export const listContractorsForKiosk = async (siteId) => {
  try {
    if (!siteId) {
      return [];
    }

    return await withContractorDataFallback(
      async () => {
        const rows = await contractorDataListForKiosk(siteId);
        return mapEdgeRowsToApp(rows);
      },
      () => listContractorsForKioskDirect(siteId),
      { label: 'listContractorsForKiosk' },
    );
  } catch (error) {
    console.error('Error fetching contractors for kiosk:', error.message);
    throw error;
  }
};

const fetchContractorIdsWithSiteInductionRecord = async (siteId) => {
  const inductionRows = await fetchAllPaginated((from, to) =>
    supabase
      .from('contractor_inductions')
      .select('contractor_id')
      .eq('site_id', siteId)
      .range(from, to)
  );

  return [...new Set((inductionRows || []).map((row) => row.contractor_id).filter(Boolean))];
};

const fetchContractorsByIds = async (contractorIds = []) => {
  const uniqueIds = [...new Set((contractorIds || []).filter(Boolean))];
  if (uniqueIds.length === 0) {
    return [];
  }

  const rows = [];
  for (let i = 0; i < uniqueIds.length; i += IN_QUERY_BATCH_SIZE) {
    const batch = uniqueIds.slice(i, i + IN_QUERY_BATCH_SIZE);
    const batchRows = await fetchAllPaginated((from, to) =>
      supabase
        .from('contractors')
        .select('*')
        .in('id', batch)
        .order('name', { ascending: true })
        .range(from, to)
    );
    rows.push(...batchRows);
  }

  return rows;
};

const listContractorsBySiteDirect = async (siteId) => {
  const [bySiteAssignment, inductedContractorIds] = await Promise.all([
    fetchAllPaginated((from, to) =>
      supabase
        .from('contractors')
        .select('*')
        .contains('site_ids', [siteId])
        .order('name', { ascending: true })
        .range(from, to),
    ),
    fetchContractorIdsWithSiteInductionRecord(siteId),
  ]);

  const inductedOnlyIds = inductedContractorIds.filter(
    (contractorId) => !(bySiteAssignment || []).some((row) => row.id === contractorId),
  );
  const bySiteInductionRecord = await fetchContractorsByIds(inductedOnlyIds);
  const merged = mergeUniqueContractors(bySiteAssignment, bySiteInductionRecord);
  const withCompanies = await attachCompanyNames(merged);
  const transformed = withCompanies.map(transformContractor);
  return attachSiteInductionsToContractors(transformed);
};

// Contractors assigned to a site (site_ids) or with a per-site induction record.
export const listContractorsBySite = async (siteId) => {
  try {
    if (!siteId) {
      return [];
    }

    return await withContractorDataFallback(
      async () => {
        const rows = await contractorDataListBySite(siteId);
        const transformed = mapEdgeRowsToApp(rows);
        return attachSiteInductionsToContractors(transformed);
      },
      () => listContractorsBySiteDirect(siteId),
      { label: 'listContractorsBySite' },
    );
  } catch (error) {
    console.error('Error fetching contractors for site:', error.message);
    throw error;
  }
};
