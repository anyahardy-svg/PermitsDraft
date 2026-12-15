/**
 * Contractor roster access via Edge Function (service role).
 * Replaces direct anon/authenticated PostgREST reads on `contractors` after RLS lock-down.
 */

import { supabase } from '../supabaseClient';
import { invokeSupabaseEdge } from '../utils/invokeSupabaseEdge';

/** Set from App.js when `loggedInAdmin` changes — Edge auth must not depend on localStorage alone. */
let requestingAdminIdOverride = null;

export function setRequestingAdminIdOverride(adminId) {
  requestingAdminIdOverride = adminId ? String(adminId) : null;
}

function readAdminIdFromLocalStorage() {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const session = localStorage.getItem('adminSession');
    const adminData = localStorage.getItem('adminData');
    if (!session || !adminData) {
      return null;
    }
    const parsed = JSON.parse(session);
    if (parsed?.active === false) {
      return null;
    }
    const admin = JSON.parse(adminData);
    return admin?.id ? String(admin.id) : null;
  } catch {
    return null;
  }
}

export function getRequestingAdminId() {
  if (requestingAdminIdOverride) {
    return requestingAdminIdOverride;
  }
  return readAdminIdFromLocalStorage();
}

export function isAdminSessionActive() {
  if (requestingAdminIdOverride) {
    return true;
  }
  return Boolean(readAdminIdFromLocalStorage());
}

async function invokeContractorData(payload) {
  return invokeSupabaseEdge('contractor-data', payload);
}

export async function contractorDataListForInduction() {
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'listForInduction',
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to load contractors');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to load contractors');
  }
  return result.data || [];
}

export async function contractorDataListAll(requestingAdminId) {
  const adminId = requestingAdminId || getRequestingAdminId();
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'listAll',
    requestingAdminId: adminId,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to load contractors');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to load contractors');
  }
  return result.data || [];
}

export async function contractorDataListBySite(siteId, requestingAdminId) {
  const adminId = requestingAdminId || getRequestingAdminId();
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'listBySite',
    siteId,
    requestingAdminId: adminId || undefined,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to load contractors for site');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to load contractors for site');
  }
  return result.data || [];
}

export async function contractorDataListForKiosk(siteId) {
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'listForKiosk',
    siteId,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to load kiosk contractors');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to load kiosk contractors');
  }
  return result.data || [];
}

export async function contractorDataFindForInduction({ companyId, email, name, phone }) {
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'findForInduction',
    companyId,
    email: email || '',
    name: name || '',
    phone: phone || '',
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to check for existing contractor');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to check for existing contractor');
  }
  return result.data || [];
}

export async function contractorDataSearchForKiosk(siteId, searchText, limit = 40) {
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'searchForKiosk',
    siteId,
    searchText,
    limit,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to search contractors');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to search contractors');
  }
  return result.data || [];
}

export async function contractorDataListByCompany(companyId, requestingAdminId) {
  const adminId = requestingAdminId || getRequestingAdminId();
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'listByCompany',
    companyId,
    requestingAdminId: adminId,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to load contractors for company');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to load contractors for company');
  }
  return result.data || [];
}

export async function contractorDataGetForKiosk(contractorId) {
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'getForKiosk',
    contractorId,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to load contractor');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to load contractor');
  }
  return result.data || null;
}

export async function contractorDataGet(contractorId, requestingAdminId) {
  const adminId = requestingAdminId || getRequestingAdminId();
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'get',
    contractorId,
    requestingAdminId: adminId,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to load contractor');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to load contractor');
  }
  return result.data || null;
}

export async function contractorDataCreate(contractorData, requestingAdminId) {
  const adminId = requestingAdminId || getRequestingAdminId();
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'create',
    contractorData,
    requestingAdminId: adminId,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to create contractor');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to create contractor');
  }
  return result.data || null;
}

export async function contractorDataUpdate(contractorId, updates, requestingAdminId) {
  const adminId = requestingAdminId || getRequestingAdminId();
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'update',
    contractorId,
    updates,
    requestingAdminId: adminId,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to update contractor');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to update contractor');
  }
  return result.data || null;
}

export async function contractorDataDelete(contractorId, requestingAdminId) {
  const adminId = requestingAdminId || getRequestingAdminId();
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'delete',
    contractorId,
    requestingAdminId: adminId,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to delete contractor');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to delete contractor');
  }
  return true;
}

export async function contractorDataListIncompleteInductions() {
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'listIncompleteInductions',
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to load contractors');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to load contractors');
  }
  return result.data || [];
}

export async function contractorDataCreateForKiosk(contractorData) {
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'createForKiosk',
    contractorData,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to create contractor');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to create contractor');
  }
  return result.data || null;
}

export async function contractorDataUpdateForKiosk(contractorId, updates) {
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'updateForKiosk',
    contractorId,
    updates,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to update contractor');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to update contractor');
  }
  return result.data || null;
}

export async function contractorDataListExpiredInductions(requestingAdminId) {
  const adminId = requestingAdminId || getRequestingAdminId();
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'listExpiredInductions',
    requestingAdminId: adminId,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to load contractors');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to load contractors');
  }
  return result.data || [];
}

export async function contractorDataGetCompletedInductionsByContractor(requestingAdminId) {
  const adminId = requestingAdminId || getRequestingAdminId();
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'getCompletedInductionsByContractor',
    requestingAdminId: adminId,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to load contractor induction completions');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to load contractor induction completions');
  }
  return result.data?.completedByContractor || {};
}

export async function contractorDataSetCompletedInductions(
  contractorId,
  inductionIds = [],
  { mode = 'replace', includeCompletedMap = false, requestingAdminId } = {},
) {
  const adminId = requestingAdminId || getRequestingAdminId();
  const { data: result, error: invokeError } = await invokeContractorData({
    action: 'setCompletedInductions',
    contractorId,
    inductionIds,
    mode,
    includeCompletedMap,
    requestingAdminId: adminId,
  });

  if (invokeError) {
    throw new Error(invokeError.message || 'Failed to save contractor induction completions');
  }
  if (!result?.success) {
    throw new Error(result?.error || 'Failed to save contractor induction completions');
  }
  return result.data?.inductionIds || [...new Set((inductionIds || []).filter(Boolean))];
}
