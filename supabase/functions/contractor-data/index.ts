import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  getCompletedInductionsByContractorAdmin,
  setContractorCompletedInductionsAdmin,
} from "./contractorCompletedInductionsAdmin.ts";

/** NZ date helper inlined below for listExpired; induction modules use ./nzDates.ts in this folder. */
function getNzYmd(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Pacific/Auckland",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

const VERSION = "2026-03-28-v10";
const IN_QUERY_BATCH_SIZE = 200;
const PAGE_SIZE = 1000;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function getSupabaseAdmin(): SupabaseClient | null {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("contractor-data: missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    return null;
  }
  return createClient(supabaseUrl, serviceRoleKey);
}

type RequestingAdmin = { id: string; role: string; email: string };

async function getRequestingAdmin(
  supabase: SupabaseClient,
  requesterId: string,
): Promise<RequestingAdmin | null> {
  if (!requesterId) {
    return null;
  }
  const { data, error } = await supabase
    .from("admin_users")
    .select("id, role, email")
    .eq("id", requesterId)
    .maybeSingle();
  if (error || !data) {
    return null;
  }
  return data as RequestingAdmin;
}

async function fetchAllPaginated<T>(
  supabase: SupabaseClient,
  buildQuery: (from: number, to: number) => ReturnType<SupabaseClient["from"]>,
): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;
  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await buildQuery(from, to);
    if (error) {
      throw error;
    }
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) {
      break;
    }
    from += PAGE_SIZE;
  }
  return rows;
}

function mergeUniqueContractors(...lists: Record<string, unknown>[][]) {
  const byId = new Map<string, Record<string, unknown>>();
  for (const list of lists) {
    for (const row of list || []) {
      const id = row?.id as string | undefined;
      if (id) {
        byId.set(id, row);
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) =>
    String(a.name || "").localeCompare(String(b.name || "")),
  );
}

async function attachCompanyNames(
  supabase: SupabaseClient,
  contractors: Record<string, unknown>[],
) {
  const companyIds = [
    ...new Set(
      contractors
        .map((c) => c.company_id as string | null)
        .filter(Boolean) as string[],
    ),
  ];
  const companyMap: Record<string, string> = {};
  for (let i = 0; i < companyIds.length; i += IN_QUERY_BATCH_SIZE) {
    const batch = companyIds.slice(i, i + IN_QUERY_BATCH_SIZE);
    const { data, error } = await supabase
      .from("companies")
      .select("id, name")
      .in("id", batch);
    if (error) {
      console.warn("contractor-data: company name fetch failed", error.message);
      break;
    }
    for (const company of data ?? []) {
      companyMap[company.id] = company.name;
    }
  }
  return contractors.map((row) => ({
    ...row,
    company_name: companyMap[row.company_id as string] || row.company_name || "",
  }));
}

type SiteInductionRow = {
  contractor_id?: string;
  site_id?: string;
  expires_at?: string | null;
  inducted_at?: string | null;
  id?: string;
  business_unit_id?: string | null;
  status?: string | null;
};

function stripContractorJoinFields(row: Record<string, unknown>) {
  const { contractor_inductions: _ci, ...rest } = row;
  return rest;
}

function getExpiryStatus(expiryRaw: string | null | undefined) {
  if (!expiryRaw) {
    return "not_inducted";
  }
  const expiry = new Date(expiryRaw);
  if (Number.isNaN(expiry.getTime())) {
    return "not_inducted";
  }
  if (expiry < new Date()) {
    return "expired";
  }
  return "inducted";
}

function getSiteInductionRecords(contractor: Record<string, unknown>): SiteInductionRow[] {
  const map = contractor.site_inductions as Record<string, SiteInductionRow> | undefined;
  if (map && Object.keys(map).length > 0) {
    return Object.entries(map).map(([siteId, record]) => ({
      ...(record || {}),
      site_id: record?.site_id || siteId,
    }));
  }
  const records = contractor.site_induction_records as SiteInductionRow[] | undefined;
  return records || [];
}

function hasPerSiteInductionRecords(contractor: Record<string, unknown>) {
  const map = contractor.site_inductions as Record<string, unknown> | undefined;
  if (map && Object.keys(map).length > 0) {
    return true;
  }
  const records = contractor.site_induction_records as unknown[] | undefined;
  return Boolean(records && records.length > 0);
}

function getSiteInductionStatus(contractor: Record<string, unknown>, siteId: string) {
  const map = contractor.site_inductions as Record<string, SiteInductionRow> | undefined;
  const fromMap = map?.[siteId];
  if (fromMap) {
    return getExpiryStatus(fromMap.expires_at);
  }
  const records = contractor.site_induction_records as SiteInductionRow[] | undefined;
  const record = records?.find((row) => String(row.site_id) === String(siteId));
  if (record) {
    return getExpiryStatus(record.expires_at);
  }
  if (hasPerSiteInductionRecords(contractor)) {
    return "not_inducted";
  }
  const siteIds = (contractor.site_ids as string[]) || [];
  const onSite = Array.isArray(siteIds) && siteIds.some((id) => String(id) === String(siteId));
  if (!onSite) {
    return "not_inducted";
  }
  return getExpiryStatus(contractor.induction_expiry as string | null | undefined);
}

function isInductedAnywhere(contractor: Record<string, unknown>) {
  const records = getSiteInductionRecords(contractor);
  if (records.length > 0) {
    return records.some((record) => {
      const status = getExpiryStatus(record.expires_at);
      return status === "inducted" || status === "expired";
    });
  }
  const legacyStatus = getExpiryStatus(contractor.induction_expiry as string | null | undefined);
  return legacyStatus === "inducted" || legacyStatus === "expired";
}

function contractorMatchesKioskSignInSearch(contractor: Record<string, unknown>, siteId: string) {
  if (!siteId) {
    return false;
  }
  const siteIds = (contractor.site_ids as string[]) || [];
  if (Array.isArray(siteIds) && siteIds.some((id) => String(id) === String(siteId))) {
    return true;
  }
  const statusHere = getSiteInductionStatus(contractor, siteId);
  if (statusHere === "inducted" || statusHere === "expired") {
    return true;
  }
  return isInductedAnywhere(contractor);
}

async function fetchSiteInductionsGrouped(
  supabase: SupabaseClient,
  contractorIds: string[],
): Promise<Record<string, SiteInductionRow[]>> {
  const grouped: Record<string, SiteInductionRow[]> = {};
  const uniqueIds = [...new Set(contractorIds.filter(Boolean))];
  for (let i = 0; i < uniqueIds.length; i += IN_QUERY_BATCH_SIZE) {
    const batch = uniqueIds.slice(i, i + IN_QUERY_BATCH_SIZE);
    const { data, error } = await supabase
      .from("contractor_inductions")
      .select("*")
      .in("contractor_id", batch);
    if (error) {
      throw error;
    }
    for (const row of data ?? []) {
      const contractorId = String(row.contractor_id ?? "");
      if (!contractorId) continue;
      if (!grouped[contractorId]) {
        grouped[contractorId] = [];
      }
      grouped[contractorId].push(row as SiteInductionRow);
    }
  }
  return grouped;
}

function attachSiteInductionData(
  contractor: Record<string, unknown>,
  records: SiteInductionRow[],
) {
  const siteInductions: Record<string, SiteInductionRow> = {};
  for (const record of records) {
    if (record.site_id) {
      siteInductions[String(record.site_id)] = record;
    }
  }
  return {
    ...contractor,
    site_inductions: siteInductions,
    site_induction_records: records,
  };
}

async function attachSiteInductionsToContractors(
  supabase: SupabaseClient,
  contractors: Record<string, unknown>[],
) {
  const ids = contractors.map((row) => String(row.id ?? "")).filter(Boolean);
  const grouped = await fetchSiteInductionsGrouped(supabase, ids);
  return contractors.map((row) =>
    attachSiteInductionData(row, grouped[String(row.id ?? "")] || []),
  );
}

async function fetchContractorIdsWithSiteInductionRecord(
  supabase: SupabaseClient,
  siteId: string,
) {
  const inductionRows = await fetchAllPaginated<{ contractor_id: string }>(
    supabase,
    (from, to) =>
      supabase
        .from("contractor_inductions")
        .select("contractor_id")
        .eq("site_id", siteId)
        .range(from, to),
  );
  return [
    ...new Set(inductionRows.map((row) => row.contractor_id).filter(Boolean)),
  ];
}

async function fetchContractorsByIds(
  supabase: SupabaseClient,
  contractorIds: string[],
) {
  const uniqueIds = [...new Set(contractorIds.filter(Boolean))];
  if (uniqueIds.length === 0) {
    return [];
  }
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < uniqueIds.length; i += IN_QUERY_BATCH_SIZE) {
    const batch = uniqueIds.slice(i, i + IN_QUERY_BATCH_SIZE);
    const batchRows = await fetchAllPaginated<Record<string, unknown>>(
      supabase,
      (from, to) =>
        supabase
          .from("contractors")
          .select("*")
          .in("id", batch)
          .order("name", { ascending: true })
          .range(from, to),
    );
    rows.push(...batchRows);
  }
  return rows;
}

async function fetchCompanyIdsForKioskSite(
  supabase: SupabaseClient,
  siteId: string,
  businessUnitId: string | null,
) {
  const ids = new Set<string>();
  const bySite = await fetchAllPaginated<{ id: string }>(supabase, (from, to) =>
    supabase.from("companies").select("id").contains("site_ids", [siteId]).range(from, to),
  );
  bySite.forEach((company) => ids.add(company.id));

  if (businessUnitId) {
    const byBu = await fetchAllPaginated<{ id: string }>(supabase, (from, to) =>
      supabase
        .from("companies")
        .select("id")
        .overlaps("business_unit_ids", [businessUnitId])
        .range(from, to),
    );
    byBu.forEach((company) => ids.add(company.id));
  }
  return Array.from(ids);
}

async function fetchContractorsByCompanyIds(
  supabase: SupabaseClient,
  companyIds: string[],
) {
  const uniqueIds = [...new Set(companyIds.filter(Boolean))];
  if (uniqueIds.length === 0) {
    return [];
  }
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < uniqueIds.length; i += IN_QUERY_BATCH_SIZE) {
    const batch = uniqueIds.slice(i, i + IN_QUERY_BATCH_SIZE);
    const batchRows = await fetchAllPaginated<Record<string, unknown>>(
      supabase,
      (from, to) =>
        supabase
          .from("contractors")
          .select("*")
          .in("company_id", batch)
          .order("name", { ascending: true })
          .range(from, to),
    );
    rows.push(...batchRows);
  }
  return rows;
}

async function listContractorsBySiteInternal(supabase: SupabaseClient, siteId: string) {
  const bySiteAssignment = await fetchAllPaginated<Record<string, unknown>>(
    supabase,
    (from, to) =>
      supabase
        .from("contractors")
        .select("*")
        .contains("site_ids", [siteId])
        .order("name", { ascending: true })
        .range(from, to),
  );
  const inductedContractorIds = await fetchContractorIdsWithSiteInductionRecord(
    supabase,
    siteId,
  );
  const inductedOnlyIds = inductedContractorIds.filter(
    (contractorId) => !bySiteAssignment.some((row) => row.id === contractorId),
  );
  const bySiteInductionRecord = await fetchContractorsByIds(supabase, inductedOnlyIds);
  const merged = mergeUniqueContractors(bySiteAssignment, bySiteInductionRecord);
  const withCompanies = await attachCompanyNames(supabase, merged);
  return attachSiteInductionsToContractors(supabase, withCompanies);
}

async function listContractorsForKioskInternal(supabase: SupabaseClient, siteId: string) {
  const { data: site, error: siteError } = await supabase
    .from("sites")
    .select("id, business_unit_id")
    .eq("id", siteId)
    .maybeSingle();
  if (siteError) {
    throw siteError;
  }
  const businessUnitId = (site?.business_unit_id as string) || null;

  const [bySiteAssignment, byBusinessUnit, companyIds] = await Promise.all([
    fetchAllPaginated<Record<string, unknown>>(supabase, (from, to) =>
      supabase
        .from("contractors")
        .select("*")
        .contains("site_ids", [siteId])
        .order("name", { ascending: true })
        .range(from, to),
    ),
    businessUnitId
      ? fetchAllPaginated<Record<string, unknown>>(supabase, (from, to) =>
          supabase
            .from("contractors")
            .select("*")
            .overlaps("business_unit_ids", [businessUnitId])
            .order("name", { ascending: true })
            .range(from, to),
        )
      : Promise.resolve([]),
    fetchCompanyIdsForKioskSite(supabase, siteId, businessUnitId),
  ]);

  const [byCompany, inductedContractorIds] = await Promise.all([
    fetchContractorsByCompanyIds(supabase, companyIds),
    fetchContractorIdsWithSiteInductionRecord(supabase, siteId),
  ]);

  const assignedIds = new Set(
    mergeUniqueContractors(bySiteAssignment, byBusinessUnit, byCompany).map(
      (row) => row.id as string,
    ),
  );
  const inductedOnlyIds = inductedContractorIds.filter((id) => !assignedIds.has(id));
  const bySiteInductionRecord = await fetchContractorsByIds(supabase, inductedOnlyIds);
  const merged = mergeUniqueContractors(
    bySiteAssignment,
    byBusinessUnit,
    byCompany,
    bySiteInductionRecord,
  );
  const withCompanies = await attachCompanyNames(supabase, merged);
  return attachSiteInductionsToContractors(supabase, withCompanies);
}

function escapeIlikePattern(value: string) {
  return String(value).replace(/[\\%_]/g, "\\$&");
}

function normalizePhoneForMatch(phone: string) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return "";
  return digits.replace(/^0+/, "") || digits;
}

function normalizeNameForMatch(name: string) {
  return String(name || "").trim().toLowerCase();
}

function contractorMatchesInductionDuplicate(
  row: Record<string, unknown>,
  companyId: string,
  email: string,
  name: string,
) {
  if (String(row.company_id ?? "") !== companyId) {
    return false;
  }

  const emailNorm = email.trim().toLowerCase();
  const rowEmail = String(row.email ?? "").trim().toLowerCase();
  const emailMatch = Boolean(emailNorm && rowEmail && rowEmail === emailNorm);

  const nameNorm = normalizeNameForMatch(name);
  const rowName = normalizeNameForMatch(String(row.name ?? ""));
  const nameMatch = Boolean(nameNorm && rowName && rowName === nameNorm);

  return emailMatch && nameMatch;
}

async function findForInductionInternal(
  supabase: SupabaseClient,
  companyId: string,
  email: string,
  name: string,
) {
  const companyIdStr = String(companyId ?? "");
  if (!companyIdStr) {
    return [];
  }

  const seen = new Set<string>();
  const matches: Record<string, unknown>[] = [];

  const tryAdd = (rows: Record<string, unknown>[] | null | undefined) => {
    for (const row of rows ?? []) {
      const id = String(row.id ?? "");
      if (!id || seen.has(id)) continue;
      if (contractorMatchesInductionDuplicate(row, companyIdStr, email, name)) {
        seen.add(id);
        matches.push(row);
      }
    }
  };

  const emailTrim = email.trim();
  if (emailTrim) {
    const pattern = escapeIlikePattern(emailTrim);
    const { data, error } = await supabase
      .from("contractors")
      .select("*")
      .eq("company_id", companyIdStr)
      .ilike("email", pattern);
    if (error) throw error;
    tryAdd(data);
  }

  return attachCompanyNames(supabase, matches);
}

async function searchContractorsForKioskInternal(
  supabase: SupabaseClient,
  siteId: string,
  searchText: string,
  limit: number,
) {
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
      .from("contractors")
      .select("*")
      .contains("site_ids", [siteId])
      .or(`name.ilike.${pattern},email.ilike.${pattern}`)
      .order("name", { ascending: true })
      .limit(limit),
    supabase
      .from("contractors")
      .select("*")
      .or(`name.ilike.${pattern},email.ilike.${pattern}`)
      .order("name", { ascending: true })
      .limit(limit * 3),
    supabase
      .from("contractors")
      .select("*, contractor_inductions!inner(contractor_id)")
      .or(`name.ilike.${pattern},email.ilike.${pattern}`)
      .order("name", { ascending: true })
      .limit(limit * 3),
  ]);

  if (siteError) {
    throw siteError;
  }
  if (globalError) {
    throw globalError;
  }
  if (inductedAnywhereError) {
    console.warn(
      "searchForKiosk: cross-site inducted search failed:",
      inductedAnywhereError.message,
    );
  }

  const merged = mergeUniqueContractors(
    (siteAssigned || []).map(stripContractorJoinFields),
    (inductedAnywhereMatches || []).map(stripContractorJoinFields),
    (globalNameMatches || []).map(stripContractorJoinFields),
  );
  const withCompanies = await attachCompanyNames(supabase, merged);
  const withInductions = await attachSiteInductionsToContractors(supabase, withCompanies);
  return withInductions
    .filter((contractor) => contractorMatchesKioskSignInSearch(contractor, siteId))
    .slice(0, limit);
}

function mapUpdatesToDb(updates: Record<string, unknown>) {
  const dbUpdates: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(updates)) {
    if (key === "serviceIds") {
      dbUpdates.service_ids = value;
    } else if (key === "siteIds") {
      dbUpdates.site_ids = value;
    } else if (key === "businessUnitIds") {
      dbUpdates.business_unit_ids = value;
    } else if (key === "companyId") {
      dbUpdates.company_id = value;
    } else if (key === "inductionExpiry") {
      dbUpdates.induction_expiry = value;
    } else {
      dbUpdates[key] = value;
    }
  }
  return dbUpdates;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return jsonResponse({ success: false, error: "Server misconfigured", version: VERSION }, 500);
  }

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action ?? "");

    if (action === "ping") {
      return jsonResponse({
        success: true,
        version: VERSION,
        serviceRoleConfigured: true,
      });
    }

    if (action === "listAll") {
      const requester = await getRequestingAdmin(
        supabase,
        String(body.requestingAdminId ?? ""),
      );
      if (!requester) {
        return jsonResponse({ success: false, error: "Not signed in or session expired" });
      }

      const rows = await fetchAllPaginated<Record<string, unknown>>(supabase, (from, to) =>
        supabase
          .from("contractors")
          .select("*")
          .order("name", { ascending: true })
          .range(from, to),
      );
      const withCompanies = await attachCompanyNames(supabase, rows);
      return jsonResponse({ success: true, data: withCompanies, version: VERSION });
    }

    if (action === "listForInduction") {
      const rows = await fetchAllPaginated<Record<string, unknown>>(supabase, (from, to) =>
        supabase
          .from("contractors")
          .select("*")
          .order("name", { ascending: true })
          .range(from, to),
      );
      const withCompanies = await attachCompanyNames(supabase, rows);
      return jsonResponse({ success: true, data: withCompanies, version: VERSION });
    }

    if (action === "listByCompany" || action === "listExpiredInductions") {
      const requester = await getRequestingAdmin(
        supabase,
        String(body.requestingAdminId ?? ""),
      );
      if (!requester) {
        return jsonResponse({ success: false, error: "Not signed in or session expired" });
      }

      if (action === "listByCompany") {
        const companyId = String(body.companyId ?? "");
        if (!companyId) {
          return jsonResponse({ success: false, error: "Missing company id" }, 400);
        }
        const rows = await fetchAllPaginated<Record<string, unknown>>(supabase, (from, to) =>
          supabase
            .from("contractors")
            .select("*")
            .eq("company_id", companyId)
            .order("name", { ascending: true })
            .range(from, to),
        );
        const withCompanies = await attachCompanyNames(supabase, rows);
        return jsonResponse({ success: true, data: withCompanies, version: VERSION });
      }

      const today = getNzYmd();
      const rows = await fetchAllPaginated<Record<string, unknown>>(supabase, (from, to) =>
        supabase
          .from("contractors")
          .select("*")
          .lt("induction_expiry", today)
          .order("induction_expiry", { ascending: false })
          .range(from, to),
      );
      const withCompanies = await attachCompanyNames(supabase, rows);
      return jsonResponse({ success: true, data: withCompanies, version: VERSION });
    }

    if (action === "listBySite") {
      const siteId = String(body.siteId ?? "");
      if (!siteId) {
        return jsonResponse({ success: false, error: "Missing site id" }, 400);
      }
      const requesterId = String(body.requestingAdminId ?? "");
      if (requesterId) {
        const requester = await getRequestingAdmin(supabase, requesterId);
        if (!requester) {
          return jsonResponse({ success: false, error: "Not signed in or session expired" });
        }
      }
      const rows = await listContractorsBySiteInternal(supabase, siteId);
      return jsonResponse({ success: true, data: rows, version: VERSION });
    }

    if (action === "listForKiosk") {
      const siteId = String(body.siteId ?? "");
      if (!siteId) {
        return jsonResponse({ success: false, error: "Missing site id" }, 400);
      }
      const rows = await listContractorsForKioskInternal(supabase, siteId);
      return jsonResponse({ success: true, data: rows, version: VERSION });
    }

    if (action === "searchForKiosk") {
      const siteId = String(body.siteId ?? "");
      const searchText = String(body.searchText ?? "");
      const limit = Math.min(Number(body.limit) || 40, 100);
      if (!siteId) {
        return jsonResponse({ success: false, error: "Missing site id" }, 400);
      }
      const rows = await searchContractorsForKioskInternal(
        supabase,
        siteId,
        searchText,
        limit,
      );
      return jsonResponse({ success: true, data: rows, version: VERSION });
    }

    if (action === "findForInduction") {
      const companyId = String(body.companyId ?? "");
      const email = String(body.email ?? "");
      const name = String(body.name ?? "");
      if (!companyId) {
        return jsonResponse({ success: false, error: "Missing company id" }, 400);
      }
      if (!email.trim() || !name.trim()) {
        return jsonResponse(
          { success: false, error: "Name and email are required to check for an existing profile" },
          400,
        );
      }
      const rows = await findForInductionInternal(supabase, companyId, email, name);
      return jsonResponse({ success: true, data: rows, version: VERSION });
    }

    if (action === "get" || action === "getForKiosk") {
      if (action === "get") {
        const requester = await getRequestingAdmin(
          supabase,
          String(body.requestingAdminId ?? ""),
        );
        if (!requester) {
          return jsonResponse({ success: false, error: "Not signed in or session expired" });
        }
      }
      const contractorId = String(body.contractorId ?? "");
      if (!contractorId) {
        return jsonResponse({ success: false, error: "Missing contractor id" }, 400);
      }
      const { data, error } = await supabase
        .from("contractors")
        .select("*")
        .eq("id", contractorId)
        .maybeSingle();
      if (error) {
        return jsonResponse({ success: false, error: error.message }, 500);
      }
      if (!data) {
        return jsonResponse({ success: false, error: "Contractor not found" }, 404);
      }
      const [withCompany] = await attachCompanyNames(supabase, [data]);
      return jsonResponse({ success: true, data: withCompany, version: VERSION });
    }

    if (action === "listIncompleteInductions") {
      const { data: progressRows, error: progressError } = await supabase
        .from("contractor_induction_progress")
        .select("contractor_id")
        .eq("status", "in_progress");

      if (progressError) {
        return jsonResponse({ success: false, error: progressError.message }, 500);
      }

      const countByContractor = new Map<string, number>();
      for (const row of progressRows ?? []) {
        const id = row.contractor_id as string;
        if (!id) continue;
        countByContractor.set(id, (countByContractor.get(id) ?? 0) + 1);
      }

      const contractorIds = [...countByContractor.keys()];
      const contractors = await fetchContractorsByIds(supabase, contractorIds);
      const withCompanies = await attachCompanyNames(supabase, contractors);
      const result = withCompanies
        .map((row) => ({
          ...row,
          incompleteCount: countByContractor.get(row.id as string) ?? 0,
        }))
        .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));

      return jsonResponse({ success: true, data: result, version: VERSION });
    }

    if (action === "create" || action === "createForKiosk") {
      if (action === "create") {
        const requester = await getRequestingAdmin(
          supabase,
          String(body.requestingAdminId ?? ""),
        );
        if (!requester) {
          return jsonResponse({ success: false, error: "Not signed in or session expired" });
        }
      }
      const contractorData = (body.contractorData ?? {}) as Record<string, unknown>;
      const dbData = {
        ...contractorData,
        service_ids:
          contractorData.service_ids ||
          contractorData.serviceIds ||
          contractorData.services ||
          [],
      };
      const { data, error } = await supabase
        .from("contractors")
        .insert([dbData])
        .select()
        .single();
      if (error) {
        return jsonResponse({ success: false, error: error.message }, 400);
      }
      const [withCompany] = await attachCompanyNames(supabase, [data]);
      return jsonResponse({ success: true, data: withCompany, version: VERSION });
    }

    if (action === "update" || action === "updateForKiosk") {
      if (action === "update") {
        const requester = await getRequestingAdmin(
          supabase,
          String(body.requestingAdminId ?? ""),
        );
        if (!requester) {
          return jsonResponse({ success: false, error: "Not signed in or session expired" });
        }
      }
      const contractorId = String(body.contractorId ?? "");
      const updates = mapUpdatesToDb((body.updates ?? {}) as Record<string, unknown>);
      if (!contractorId) {
        return jsonResponse({ success: false, error: "Missing contractor id" }, 400);
      }
      const { data, error } = await supabase
        .from("contractors")
        .update(updates)
        .eq("id", contractorId)
        .select()
        .single();
      if (error) {
        return jsonResponse({ success: false, error: error.message }, 400);
      }
      const [withCompany] = await attachCompanyNames(supabase, [data]);
      return jsonResponse({ success: true, data: withCompany, version: VERSION });
    }

    if (action === "delete") {
      const requester = await getRequestingAdmin(
        supabase,
        String(body.requestingAdminId ?? ""),
      );
      if (!requester) {
        return jsonResponse({ success: false, error: "Not signed in or session expired" });
      }
      const contractorId = String(body.contractorId ?? "");
      if (!contractorId) {
        return jsonResponse({ success: false, error: "Missing contractor id" }, 400);
      }
      await supabase.from("permits").delete().eq("contractor_id", contractorId);
      await supabase.from("contractor_inductions").delete().eq("contractor_id", contractorId);
      await supabase.from("contractor_induction_progress").delete().eq(
        "contractor_id",
        contractorId,
      );
      const { error } = await supabase.from("contractors").delete().eq("id", contractorId);
      if (error) {
        return jsonResponse({ success: false, error: error.message }, 400);
      }
      return jsonResponse({ success: true, version: VERSION });
    }

    if (action === "getCompletedInductionsByContractor") {
      const requester = await getRequestingAdmin(
        supabase,
        String(body.requestingAdminId ?? ""),
      );
      if (!requester) {
        return jsonResponse({ success: false, error: "Not signed in or session expired" });
      }
      const completedByContractor = await getCompletedInductionsByContractorAdmin(supabase);
      return jsonResponse({ success: true, data: { completedByContractor }, version: VERSION });
    }

    if (action === "setCompletedInductions") {
      const requester = await getRequestingAdmin(
        supabase,
        String(body.requestingAdminId ?? ""),
      );
      if (!requester) {
        return jsonResponse({ success: false, error: "Not signed in or session expired" });
      }
      const contractorId = String(body.contractorId ?? "");
      const inductionIds = Array.isArray(body.inductionIds)
        ? (body.inductionIds as string[]).filter(Boolean)
        : [];
      const mode = body.mode === "add" ? "add" : "replace";
      if (!contractorId) {
        return jsonResponse({ success: false, error: "Missing contractor id" }, 400);
      }
      const includeCompletedMap = body.includeCompletedMap === true;
      const savedIds = await setContractorCompletedInductionsAdmin(
        supabase,
        contractorId,
        inductionIds,
        { mode },
      );
      if (!includeCompletedMap) {
        return jsonResponse({
          success: true,
          data: {
            contractorId,
            inductionIds: savedIds,
          },
          version: VERSION,
        });
      }
      const completedByContractor = await getCompletedInductionsByContractorAdmin(supabase);
      return jsonResponse({
        success: true,
        data: {
          contractorId,
          inductionIds: savedIds,
          inductionNames: completedByContractor[contractorId] || [],
          completedByContractor,
        },
        version: VERSION,
      });
    }

    return jsonResponse({ success: false, error: "Unknown action", version: VERSION }, 400);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("contractor-data unhandled error:", message, e);
    return jsonResponse({ success: false, error: message, version: VERSION }, 500);
  }
});
