import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getNzIsoYearsFrom, getNzYmdYearsFrom } from "./nzDates.ts";
import { scheduleInductionNextReminderAfterCompletion } from "./inductionReminderSchedule.ts";

const PAGE_SIZE = 1000;
const IN_QUERY_BATCH_SIZE = 200;

function formatInductionDisplayName(induction: { induction_name?: string | null }) {
  if (!induction) return "";
  return (induction.induction_name || "").trim();
}

async function fetchAllPaginated<T>(
  admin: SupabaseClient,
  table: string,
  select: string,
  filters: Record<string, string> = {},
): Promise<T[]> {
  const allRows: T[] = [];
  let from = 0;

  while (true) {
    let query = admin.from(table).select(select).range(from, from + PAGE_SIZE - 1);
    for (const [key, value] of Object.entries(filters)) {
      query = query.eq(key, value);
    }
    const { data, error } = await query;
    if (error) {
      throw error;
    }
    if (!data?.length) {
      break;
    }
    allRows.push(...(data as T[]));
    if (data.length < PAGE_SIZE) {
      break;
    }
    from += PAGE_SIZE;
  }

  return allRows;
}

async function upsertCompletedProgress(
  admin: SupabaseClient,
  contractorId: string,
  inductionId: string,
  signatureText = "Admin assigned",
) {
  const nowIso = new Date().toISOString();
  const { data: existing, error: existingError } = await admin
    .from("contractor_induction_progress")
    .select("id")
    .eq("contractor_id", contractorId)
    .eq("induction_id", inductionId)
    .maybeSingle();

  if (existingError) {
    throw existingError;
  }

  const payload = {
    status: "completed",
    completed_at: nowIso,
    updated_at: nowIso,
    signature_text: signatureText,
  };

  if (existing?.id) {
    const { error } = await admin
      .from("contractor_induction_progress")
      .update(payload)
      .eq("id", existing.id);
    if (error) {
      throw error;
    }
    return;
  }

  const { error } = await admin.from("contractor_induction_progress").insert({
    contractor_id: contractorId,
    induction_id: inductionId,
    started_at: nowIso,
    ...payload,
  });
  if (error) {
    throw error;
  }
}

async function syncSiteRecordsForInductions(
  admin: SupabaseClient,
  contractorId: string,
  inductionIds: string[],
) {
  if (!inductionIds.length) {
    return;
  }

  const { data: inductionDetails, error: inductionError } = await admin
    .from("inductions")
    .select("id, site_id")
    .in("id", inductionIds);

  if (inductionError) {
    throw inductionError;
  }

  const siteIds = [
    ...new Set((inductionDetails || []).map((row) => row.site_id).filter(Boolean)),
  ] as string[];
  if (!siteIds.length) {
    return;
  }

  const { data: sites, error: sitesError } = await admin
    .from("sites")
    .select("id, business_unit_id")
    .in("id", siteIds);

  if (sitesError) {
    throw sitesError;
  }

  const expiresAt = getNzIsoYearsFrom(new Date(), 1);
  for (const site of sites || []) {
    if (!site?.id || !site?.business_unit_id) {
      continue;
    }

    const { data: existing } = await admin
      .from("contractor_inductions")
      .select("id")
      .eq("contractor_id", contractorId)
      .eq("site_id", site.id)
      .maybeSingle();

    const payload = {
      contractor_id: contractorId,
      site_id: site.id,
      business_unit_id: site.business_unit_id,
      inducted_at: new Date().toISOString(),
      expires_at: expiresAt,
      status: "completed",
      updated_at: new Date().toISOString(),
    };

    if (existing?.id) {
      await admin.from("contractor_inductions").update(payload).eq("id", existing.id);
    } else {
      await admin.from("contractor_inductions").insert(payload);
    }
  }

  const { data: contractor, error: contractorError } = await admin
    .from("contractors")
    .select("site_ids")
    .eq("id", contractorId)
    .maybeSingle();

  if (contractorError) {
    throw contractorError;
  }

  const mergedSiteIds = [...new Set([...(contractor?.site_ids || []), ...siteIds])];
  const { error: siteIdsError } = await admin
    .from("contractors")
    .update({ site_ids: mergedSiteIds })
    .eq("id", contractorId);

  if (siteIdsError) {
    throw siteIdsError;
  }
}

async function ensureContractorExpiry(admin: SupabaseClient, contractorId: string) {
  const { data: contractor, error } = await admin
    .from("contractors")
    .select("induction_expiry")
    .eq("id", contractorId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (contractor?.induction_expiry) {
    return;
  }

  const { error: expiryError } = await admin
    .from("contractors")
    .update({ induction_expiry: getNzYmdYearsFrom(new Date(), 1) })
    .eq("id", contractorId);

  if (expiryError) {
    throw expiryError;
  }
}

export async function setContractorCompletedInductionsAdmin(
  admin: SupabaseClient,
  contractorId: string,
  inductionIds: string[] = [],
  { mode = "replace" }: { mode?: "replace" | "add" } = {},
) {
  const uniqueTargetIds = [...new Set((inductionIds || []).filter(Boolean))];

  const { data: existingRows, error: existingError } = await admin
    .from("contractor_induction_progress")
    .select("induction_id")
    .eq("contractor_id", contractorId)
    .eq("status", "completed");

  if (existingError) {
    throw existingError;
  }

  const targetIds = new Set(uniqueTargetIds);

  for (const inductionId of uniqueTargetIds) {
    await upsertCompletedProgress(admin, contractorId, inductionId);
  }

  if (mode === "replace") {
    for (const row of existingRows || []) {
      if (targetIds.has(row.induction_id)) {
        continue;
      }
      const { error } = await admin
        .from("contractor_induction_progress")
        .delete()
        .eq("contractor_id", contractorId)
        .eq("induction_id", row.induction_id);
      if (error) {
        throw error;
      }
    }
  }

  if (uniqueTargetIds.length > 0) {
    await syncSiteRecordsForInductions(admin, contractorId, uniqueTargetIds);
    await ensureContractorExpiry(admin, contractorId);
    const { data: contractorRow, error: contractorFetchError } = await admin
      .from("contractors")
      .select("induction_expiry")
      .eq("id", contractorId)
      .maybeSingle();
    if (contractorFetchError) {
      throw contractorFetchError;
    }
    const { error: reminderError } = await admin
      .from("contractors")
      .update({
        induction_next_reminder_at: scheduleInductionNextReminderAfterCompletion({
          completedAt: new Date(),
          induction_expiry: contractorRow?.induction_expiry,
        }),
        reported_no_longer_employed_at: null,
      })
      .eq("id", contractorId);
    if (reminderError) {
      throw reminderError;
    }
  }

  return uniqueTargetIds;
}

export async function getCompletedInductionsByContractorAdmin(admin: SupabaseClient) {
  const progressRows = await fetchAllPaginated<{
    contractor_id: string;
    induction_id: string;
    completed_at?: string;
  }>(admin, "contractor_induction_progress", "contractor_id, induction_id, completed_at", {
    status: "completed",
  });

  const inductionIds = [...new Set(progressRows.map((row) => row.induction_id).filter(Boolean))];
  const inductionNameById = new Map<string, string>();

  if (inductionIds.length > 0) {
    for (let i = 0; i < inductionIds.length; i += IN_QUERY_BATCH_SIZE) {
      const batch = inductionIds.slice(i, i + IN_QUERY_BATCH_SIZE);
      const { data: inductions, error: inductionError } = await admin
        .from("inductions")
        .select("id, induction_name")
        .in("id", batch);

      if (inductionError) {
        throw inductionError;
      }

      for (const induction of inductions || []) {
        inductionNameById.set(induction.id, formatInductionDisplayName(induction));
      }
    }
  }

  const completedByContractor: Record<string, string[]> = {};
  for (const row of progressRows) {
    const inductionName = inductionNameById.get(row.induction_id);
    if (!row.contractor_id || !inductionName) {
      continue;
    }
    if (!completedByContractor[row.contractor_id]) {
      completedByContractor[row.contractor_id] = [];
    }
    if (!completedByContractor[row.contractor_id].includes(inductionName)) {
      completedByContractor[row.contractor_id].push(inductionName);
    }
  }

  const { data: siteRecords, error: siteRecordsError } = await admin
    .from("contractor_inductions")
    .select("contractor_id, site_id, status, expires_at")
    .eq("status", "completed");

  if (siteRecordsError) {
    throw siteRecordsError;
  }

  const activeSiteRecords = (siteRecords || []).filter((record) => {
    if (!record?.contractor_id || !record?.site_id) {
      return false;
    }
    if (record.expires_at && new Date(record.expires_at) < new Date()) {
      return false;
    }
    return true;
  });

  const activeSiteIds = [
    ...new Set(activeSiteRecords.map((record) => record.site_id).filter(Boolean)),
  ] as string[];
  if (activeSiteIds.length > 0) {
    const [{ data: siteInductions }, { data: sites }] = await Promise.all([
      admin.from("inductions").select("id, induction_name, site_id").in("site_id", activeSiteIds),
      admin.from("sites").select("id, name").in("id", activeSiteIds),
    ]);

    const siteIdToInductionName = new Map(
      (siteInductions || []).map((induction) => [
        induction.site_id,
        formatInductionDisplayName(induction),
      ]),
    );
    const siteIdToName = new Map((sites || []).map((site) => [site.id, site.name]));

    for (const record of activeSiteRecords) {
      const inductionName =
        siteIdToInductionName.get(record.site_id) ||
        (siteIdToName.get(record.site_id)
          ? `${siteIdToName.get(record.site_id)} Induction`
          : "Site Induction");

      if (!completedByContractor[record.contractor_id]) {
        completedByContractor[record.contractor_id] = [];
      }
      if (!completedByContractor[record.contractor_id].includes(inductionName)) {
        completedByContractor[record.contractor_id].push(inductionName);
      }
    }
  }

  return completedByContractor;
}