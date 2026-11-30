import { randomUUID } from "node:crypto";
import { getAppSettingsSync } from "./config";
import { hasSupabaseServer } from "./profile-server";
import {
  sendBusinessInquiryConfirmation,
  sendEarlyAccessConfirmation,
} from "./email-server";

export type InquiryStatus = "new" | "contacted" | "qualified" | "closed";

export type BusinessInquiryRecord = {
  id: string;
  userId: string | null;
  fullName: string;
  companyName: string;
  workEmail: string;
  country: string;
  phoneOrWhatsapp: string;
  employeeEstimate: string;
  businessNeeds: string;
  status: InquiryStatus;
  confirmationEmailSent: boolean;
  createdAt: string;
};

export type EarlyAccessRecord = {
  id: string;
  userId: string | null;
  fullName: string;
  email: string;
  preferredLanguage: string | null;
  country: string;
  confirmationEmailSent: boolean;
  createdAt: string;
};

type LocalInquiryStore = {
  inquiries: BusinessInquiryRecord[];
  earlyAccess: EarlyAccessRecord[];
};

const scope = globalThis as typeof globalThis & { welInquiries?: LocalInquiryStore };
const localStore: LocalInquiryStore = (scope.welInquiries ??= {
  inquiries: [],
  earlyAccess: [],
});

async function sbRest(path: string, method = "GET", body?: unknown) {
  const db = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const role = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const res = await fetch(`${db}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: role!,
      Authorization: `Bearer ${role!}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`Storage request failed (${res.status}).`);
  }
  return res.json();
}

function mapInquiryRow(r: Record<string, unknown>): BusinessInquiryRecord {
  return {
    id: String(r.id),
    userId: r.user_id ? String(r.user_id) : null,
    fullName: String(r.full_name ?? ""),
    companyName: String(r.company_name ?? ""),
    workEmail: String(r.work_email ?? ""),
    country: String(r.country ?? ""),
    phoneOrWhatsapp: String(r.phone_or_whatsapp ?? ""),
    employeeEstimate: String(r.employee_estimate ?? ""),
    businessNeeds: String(r.business_needs ?? ""),
    status: (r.status as InquiryStatus) || "new",
    confirmationEmailSent: Boolean(r.confirmation_email_sent),
    createdAt: String(r.created_at ?? new Date().toISOString()),
  };
}

function mapEarlyAccessRow(r: Record<string, unknown>): EarlyAccessRecord {
  return {
    id: String(r.id),
    userId: r.user_id ? String(r.user_id) : null,
    fullName: String(r.full_name ?? ""),
    email: String(r.email ?? ""),
    preferredLanguage: r.preferred_language ? String(r.preferred_language) : null,
    country: String(r.country ?? ""),
    confirmationEmailSent: Boolean(r.confirmation_email_sent),
    createdAt: String(r.created_at ?? new Date().toISOString()),
  };
}

export async function createBusinessInquiry(input: {
  userId: string | null;
  fullName: string;
  companyName: string;
  workEmail: string;
  country: string;
  phoneOrWhatsapp: string;
  employeeEstimate: string;
  businessNeeds: string;
}): Promise<{ inquiry: BusinessInquiryRecord; duplicate: boolean }> {
  const normalizedEmail = input.workEmail.trim().toLowerCase();
  const normalizedCompany = input.companyName.trim().toLowerCase();
  const tenMinAgo = Date.now() - 10 * 60_000;

  // Duplicate submission protection within 10 minutes
  if (!hasSupabaseServer()) {
    const dup = localStore.inquiries.find(
      (i) =>
        i.workEmail.toLowerCase() === normalizedEmail &&
        i.companyName.toLowerCase() === normalizedCompany &&
        Date.parse(i.createdAt) >= tenMinAgo
    );
    if (dup) {
      return { inquiry: { ...dup }, duplicate: true };
    }
  } else {
    const sinceIso = new Date(tenMinAgo).toISOString();
    const existing = await sbRest(
      `business_inquiries?work_email=eq.${encodeURIComponent(
        normalizedEmail
      )}&created_at=gte.${encodeURIComponent(sinceIso)}&limit=5`
    ).catch(() => []);
    const dup = (existing as Record<string, unknown>[]).find(
      (r) => String(r.company_name ?? "").toLowerCase() === normalizedCompany
    );
    if (dup) {
      return { inquiry: mapInquiryRow(dup), duplicate: true };
    }
  }

  const inquiryId = randomUUID();
  const emailResult = await sendBusinessInquiryConfirmation({
    inquiryId,
    fullName: input.fullName,
    companyName: input.companyName,
    workEmail: normalizedEmail,
    employeeEstimate: input.employeeEstimate,
  });

  if (hasSupabaseServer()) {
    const rows = await sbRest("business_inquiries", "POST", {
      id: inquiryId,
      user_id: input.userId,
      full_name: input.fullName,
      company_name: input.companyName,
      work_email: normalizedEmail,
      country: input.country,
      phone_or_whatsapp: input.phoneOrWhatsapp,
      employee_estimate: input.employeeEstimate,
      business_needs: input.businessNeeds,
      status: "new",
      confirmation_email_sent: emailResult.sent,
    });
    return { inquiry: mapInquiryRow(rows[0]), duplicate: false };
  }

  const record: BusinessInquiryRecord = {
    id: inquiryId,
    userId: input.userId,
    fullName: input.fullName,
    companyName: input.companyName,
    workEmail: normalizedEmail,
    country: input.country,
    phoneOrWhatsapp: input.phoneOrWhatsapp,
    employeeEstimate: input.employeeEstimate,
    businessNeeds: input.businessNeeds,
    status: "new",
    confirmationEmailSent: emailResult.sent,
    createdAt: new Date().toISOString(),
  };
  localStore.inquiries.unshift(record);
  return { inquiry: record, duplicate: false };
}

export async function listBusinessInquiries(): Promise<BusinessInquiryRecord[]> {
  if (hasSupabaseServer()) {
    const rows = await sbRest(
      "business_inquiries?order=created_at.desc&limit=100"
    );
    return (rows as Record<string, unknown>[]).map(mapInquiryRow);
  }
  return [...localStore.inquiries];
}

export async function updateBusinessInquiryStatus(
  id: string,
  status: InquiryStatus
): Promise<BusinessInquiryRecord | null> {
  if (hasSupabaseServer()) {
    const rows = await sbRest(`business_inquiries?id=eq.${id}`, "PATCH", {
      status,
      updated_at: new Date().toISOString(),
    });
    return rows[0] ? mapInquiryRow(rows[0]) : null;
  }
  const found = localStore.inquiries.find((i) => i.id === id);
  if (!found) return null;
  found.status = status;
  return { ...found };
}

export async function createEarlyAccessRegistration(input: {
  userId: string | null;
  fullName: string;
  email: string;
  preferredLanguage: string | null;
  country: string;
}): Promise<{
  record: EarlyAccessRecord | null;
  alreadyRegistered: boolean;
  capacityFull: boolean;
}> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const settings = getAppSettingsSync();

  if (hasSupabaseServer()) {
    const rpcRows = await sbRest("rpc/register_early_access_atomic", "POST", {
      p_user_id: input.userId,
      p_full_name: input.fullName,
      p_email: normalizedEmail,
      p_preferred_language: input.preferredLanguage,
      p_country: input.country,
    });
    const first = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
    if (first?.capacity_full) {
      return { record: null, alreadyRegistered: false, capacityFull: true };
    }
    const fetched = await sbRest(
      `early_access_registrations?email=eq.${encodeURIComponent(normalizedEmail)}&limit=1`
    );
    const rec = fetched[0] ? mapEarlyAccessRow(fetched[0]) : null;
    if (rec && !first?.already_registered) {
      const emailRes = await sendEarlyAccessConfirmation({
        registrationId: rec.id,
        fullName: rec.fullName,
        email: rec.email,
      });
      if (emailRes.sent) {
        await sbRest(`early_access_registrations?id=eq.${rec.id}`, "PATCH", {
          confirmation_email_sent: true,
        }).catch(() => {});
        rec.confirmationEmailSent = true;
      }
    }
    return {
      record: rec,
      alreadyRegistered: Boolean(first?.already_registered),
      capacityFull: false,
    };
  }

  const existing = localStore.earlyAccess.find(
    (r) => r.email === normalizedEmail
  );
  if (existing) {
    return {
      record: { ...existing },
      alreadyRegistered: true,
      capacityFull: false,
    };
  }

  if (localStore.earlyAccess.length >= settings.earlyAccessCapacity) {
    return { record: null, alreadyRegistered: false, capacityFull: true };
  }

  const regId = randomUUID();
  const emailResult = await sendEarlyAccessConfirmation({
    registrationId: regId,
    fullName: input.fullName,
    email: normalizedEmail,
  });

  const record: EarlyAccessRecord = {
    id: regId,
    userId: input.userId,
    fullName: input.fullName,
    email: normalizedEmail,
    preferredLanguage: input.preferredLanguage,
    country: input.country,
    confirmationEmailSent: emailResult.sent,
    createdAt: new Date().toISOString(),
  };
  localStore.earlyAccess.unshift(record);
  return { record, alreadyRegistered: false, capacityFull: false };
}

export async function getEarlyAccessByEmail(
  email: string
): Promise<EarlyAccessRecord | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  if (hasSupabaseServer()) {
    const rows = await sbRest(
      `early_access_registrations?email=eq.${encodeURIComponent(normalized)}&limit=1`
    ).catch(() => []);
    return rows[0] ? mapEarlyAccessRow(rows[0]) : null;
  }
  const found = localStore.earlyAccess.find((r) => r.email === normalized);
  return found ? { ...found } : null;
}

export async function listEarlyAccessRegistrations(): Promise<
  EarlyAccessRecord[]
> {
  if (hasSupabaseServer()) {
    const rows = await sbRest(
      "early_access_registrations?order=created_at.desc&limit=100"
    );
    return (rows as Record<string, unknown>[]).map(mapEarlyAccessRow);
  }
  return [...localStore.earlyAccess];
}

export function _resetLocalInquiriesForTesting() {
  localStore.inquiries.length = 0;
  localStore.earlyAccess.length = 0;
}
