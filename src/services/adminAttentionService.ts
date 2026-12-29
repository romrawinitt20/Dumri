import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import {
  doesLocationMatchZoneFilter,
  doesOrderMatchZoneFilter,
  isLocationInAdminScope,
  type LocationMatchInput,
} from '../constants/thaiGeography';
import { supabase } from '../lib/supabase';
import type {
  AdminAccountRecord,
  ComplaintTicket,
  MerchantProfileChangeRequest,
  RiderProfileChangeRequest,
  SuperAdminZoneFilter,
} from '../types/database.types';
import { AdminManagementService } from './adminManagementService';
import { ComplaintService } from './complaintService';
import { DemoStore, type DemoOrder } from './demoStore';
import { MerchantProfileService } from './merchantProfileService';
import { MerchantRegistrationService } from './merchantRegistrationService';
import {
  STORAGE_KEY_REJECTED_APPS,
  getDisqualifiedIdSet,
  isDisqualificationReason,
} from './registrationFilter';
import { RiderProfileService } from './riderProfileService';
import { RiderRegistrationService } from './riderRegistrationService';
import { StorageUploadService } from './storageUploadService';
import { WithdrawalService, type WithdrawalRequest } from './withdrawalService';

export const STORAGE_KEY_SEEN_VERIFY = 'dumri_admin_seen_verify_v1';
export const STORAGE_KEY_SEEN_COMPLAINTS = 'dumri_admin_seen_complaints_v1';

export type VerifyCategoryKey =
  | 'merchants'
  | 'riders'
  | 'merchant_edits'
  | 'rider_edits'
  | 'withdrawals'
  | 'slips';

export interface PendingPaymentItem {
  payment_id: number;
  order_id: number;
  order_no: string | null;
  customer_name: string;
  payment_method: string;
  amount: number;
  slip_object_path: string;
  submitted_at: string;
  method?: string;
  slip_url?: string;
  zone_id?: number | null;
  zone_name?: string | null;
  address?: string | null;
  shop_address?: string | null;
  shop_name?: string | null;
}

export interface PendingUserItem {
  user_id: number;
  full_name: string;
  phone: string;
  email: string;
  role: string;
  status?: string;
  is_phone_banned?: boolean;
  phone_ban_reason?: string;
  phone_ban_count?: number;
  other_roles?: string[];
  rejection_reason?: string;
  rejected_at?: string;
  resubmitted_at?: string;
  created_at: string;
  title: string;
  info: string;
  bank: string;
  bank_name?: string;
  bank_account?: string;
  bank_account_name?: string;
  national_id?: string;
  storefront_image_url?: string | null;
  id_card?: string;
  vehicle_plate?: string;
  vehicle_type?: string;
  vehicle_model?: string;
  zone?: string;
  zone_id?: number;
  license_no?: string;
  gps_lat?: number;
  gps_lng?: number;
  detected_address?: string;
  id_card_photo_url?: string;
  driver_license_photo_url?: string;
  vehicle_photo_url?: string;
  passbook_photo_url?: string;
  motorcycle_plate?: string;
  motorcycle_model?: string;
  motorcycle_photo_url?: string;
  motorcycle_license_no?: string;
  motorcycle_license_photo_url?: string;
  car_plate?: string;
  car_model?: string;
  car_photo_url?: string;
  car_license_no?: string;
  car_license_photo_url?: string;
  merchant_profile?: any;
  rider_profile?: any;
  contract?: any;
}

export interface VerifySnapshot {
  itemsByTab: {
    merchants: PendingUserItem[];
    riders: PendingUserItem[];
    merchant_edits: MerchantProfileChangeRequest[];
    rider_edits: RiderProfileChangeRequest[];
    withdrawals: WithdrawalRequest[];
    slips: PendingPaymentItem[];
  };
  completedWithdrawals: WithdrawalRequest[];
  allScopedUsers: PendingUserItem[];
  countsByTab: Record<VerifyCategoryKey, number>;
  keysByTab: Record<VerifyCategoryKey, string[]>;
  unseenByTab: Record<VerifyCategoryKey, number>;
  totalPending: number;
  unseenTotal: number;
  seenKeys: Set<string>;
}

export interface ComplaintsSnapshot {
  tickets: ComplaintTicket[];
  activeTickets: ComplaintTicket[];
  openCount: number;
  inProgressCount: number;
  resolvedCount: number;
  activeCount: number;
  unseenOpenCount: number;
  unseenTicketIds: Set<number>;
  unseenKeys: string[];
  seenKeys: Set<string>;
}

export type AttentionListener = () => void;
const attentionListeners: Set<AttentionListener> = new Set();

// Serialize read-modify-write per storage key so concurrent markSeen calls do not race
const writeQueues: Record<string, Promise<void>> = {};

function enqueueWrite(storageKey: string, task: () => Promise<void>): Promise<void> {
  const prev = writeQueues[storageKey] || Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  writeQueues[storageKey] = next;
  return next;
}

function normalizeZoneId(val?: number | string | null): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function extractUidKey(val: any): string {
  if (val === undefined || val === null) return '';
  return String(val).trim();
}

export function getVerifyItemKey(tab: VerifyCategoryKey, item: any): string {
  switch (tab) {
    case 'merchants':
      return `m:${item?.user_id ?? ''}:${item?.status || 'pending'}:${
        item?.rejected_at || item?.resubmitted_at || item?.updated_at || item?.created_at || ''
      }`;
    case 'riders':
      return `r:${item?.user_id ?? ''}:${item?.status || 'pending'}:${
        item?.rejected_at || item?.resubmitted_at || item?.updated_at || item?.created_at || ''
      }`;
    case 'merchant_edits':
      return `me:${item?.id ?? ''}:${item?.updated_at || item?.created_at || ''}`;
    case 'rider_edits':
      return `re:${item?.id ?? ''}:${item?.updated_at || item?.created_at || ''}`;
    case 'withdrawals':
      return `wd:${item?.id ?? ''}:${item?.updated_at || item?.created_at || ''}`;
    case 'slips':
      return `sl:${item?.payment_id ?? ''}:${item?.submitted_at || item?.created_at || ''}`;
  }
}

export function getComplaintItemKey(ticket: Pick<ComplaintTicket, 'id' | 'status' | 'updated_at' | 'created_at' | 'messages'>): string {
  const msgCount = Array.isArray(ticket?.messages) ? ticket.messages.length : 0;
  return `complaint:${ticket.id}:${ticket.status || 'open'}:${ticket.updated_at || ticket.created_at || ''}:${msgCount}`;
}

async function readSeenMap(storageKey: string): Promise<Record<string, Record<string, string>>> {
  try {
    const raw = await AsyncStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function getAdminSeenSet(
  storageKey: string,
  admin: AdminAccountRecord | null | undefined
): Promise<Set<string>> {
  if (!admin) return new Set();
  const map = await readSeenMap(storageKey);
  const adminKey = String(admin.user_id);
  const entries = map[adminKey];
  if (!entries || typeof entries !== 'object') return new Set();
  return new Set(Object.keys(entries));
}

async function addAdminSeenKeys(
  storageKey: string,
  admin: AdminAccountRecord | null | undefined,
  keys: string[]
): Promise<number> {
  if (!admin || !Array.isArray(keys) || keys.length === 0) return 0;
  const cleanKeys = keys.filter(Boolean);
  if (cleanKeys.length === 0) return 0;

  let added = 0;
  await enqueueWrite(storageKey, async () => {
    try {
      const map = await readSeenMap(storageKey);
      const adminKey = String(admin.user_id);
      const existing: Record<string, string> =
        map[adminKey] && typeof map[adminKey] === 'object' ? { ...map[adminKey] } : {};
      const nowIso = new Date().toISOString();
      for (const k of cleanKeys) {
        if (!existing[k]) {
          existing[k] = nowIso;
          added += 1;
        }
      }
      if (added > 0) {
        map[adminKey] = existing;
        await AsyncStorage.setItem(storageKey, JSON.stringify(map));
      }
    } catch (e) {
      console.warn('addAdminSeenKeys error:', e);
    }
  });

  if (added > 0) {
    AdminAttentionService.emitChange();
  }
  return added;
}

function emptyVerifySnapshot(): VerifySnapshot {
  return {
    itemsByTab: {
      merchants: [],
      riders: [],
      merchant_edits: [],
      rider_edits: [],
      withdrawals: [],
      slips: [],
    },
    completedWithdrawals: [],
    allScopedUsers: [],
    countsByTab: {
      merchants: 0,
      riders: 0,
      merchant_edits: 0,
      rider_edits: 0,
      withdrawals: 0,
      slips: 0,
    },
    keysByTab: {
      merchants: [],
      riders: [],
      merchant_edits: [],
      rider_edits: [],
      withdrawals: [],
      slips: [],
    },
    unseenByTab: {
      merchants: 0,
      riders: 0,
      merchant_edits: 0,
      rider_edits: 0,
      withdrawals: 0,
      slips: 0,
    },
    totalPending: 0,
    unseenTotal: 0,
    seenKeys: new Set(),
  };
}

export function buildLaundrySlipSeenKey(lo: any): string {
  if (!lo?.id) return '';
  const phase = lo?.extra_charge_status === 'pending_admin' ? 'diff' : 'init';
  const submittedStamp = String(lo?.slip_submitted_at || '').trim();
  return submittedStamp
    ? `laundry_slip:${lo.id}:${phase}:${submittedStamp}`
    : `laundry_slip:${lo.id}:${phase}`;
}

const SNAPSHOT_TTL_MS = 12_000;
const verifySnapshotCache = new Map<string, { data: VerifySnapshot; fetchedAt: number }>();
const inFlightVerifySnapshot = new Map<string, Promise<VerifySnapshot>>();
const complaintsSnapshotCache = new Map<string, { data: ComplaintsSnapshot; fetchedAt: number }>();
const inFlightComplaintsSnapshot = new Map<string, Promise<ComplaintsSnapshot>>();
let snapshotGeneration = 0;

function buildSnapshotCacheKey(
  admin: AdminAccountRecord | null | undefined,
  zoneFilter?: SuperAdminZoneFilter | null,
  countsOnly: boolean = false
): string {
  const z = zoneFilter ? JSON.stringify(zoneFilter) : 'all';
  return `${admin?.user_id || 0}:${admin?.sub_role || 'none'}:${z}:${countsOnly ? 'counts' : 'full'}`;
}

function getApplicantPhotoRaws(item: PendingUserItem) {
  return {
    storefront: item.storefront_image_url || item.merchant_profile?.storefront_image_url,
    idCard:
      item.id_card_photo_url ||
      item.merchant_profile?.id_card_photo_url ||
      item.rider_profile?.id_card_photo_url,
    passbook:
      item.passbook_photo_url ||
      item.merchant_profile?.passbook_photo_url ||
      item.rider_profile?.passbook_photo_url,
    license: item.driver_license_photo_url || item.rider_profile?.driver_license_photo_url,
    vehicle: item.vehicle_photo_url || item.rider_profile?.vehicle_photo_url,
    motoPhoto: item.motorcycle_photo_url || item.rider_profile?.motorcycle_photo_url,
    motoLicense:
      item.motorcycle_license_photo_url || item.rider_profile?.motorcycle_license_photo_url,
    carPhoto: item.car_photo_url || item.rider_profile?.car_photo_url,
    carLicense: item.car_license_photo_url || item.rider_profile?.car_license_photo_url,
  };
}

export class AdminAttentionService {
  static subscribe(listener: AttentionListener): () => void {
    attentionListeners.add(listener);

    let handleStorage: any = null;
    let handleCustom: any = null;

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      handleStorage = (e: StorageEvent) => {
        if (e.key === STORAGE_KEY_SEEN_VERIFY || e.key === STORAGE_KEY_SEEN_COMPLAINTS) {
          listener();
        }
      };
      handleCustom = () => {
        listener();
      };
      window.addEventListener('storage', handleStorage);
      window.addEventListener('dumri_admin_attention_event' as any, handleCustom);
    }

    return () => {
      attentionListeners.delete(listener);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (handleStorage) window.removeEventListener('storage', handleStorage);
        if (handleCustom) {
          window.removeEventListener('dumri_admin_attention_event' as any, handleCustom);
        }
      }
    };
  }

  static clearMemoryCache(): void {
    snapshotGeneration += 1;
    verifySnapshotCache.clear();
    inFlightVerifySnapshot.clear();
    complaintsSnapshotCache.clear();
    inFlightComplaintsSnapshot.clear();
  }

  static emitChange() {
    this.clearMemoryCache();
    attentionListeners.forEach((fn) => {
      try {
        fn();
      } catch (err) {
        console.warn('AdminAttentionService listener error:', err);
      }
    });

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('dumri_admin_attention_event'));
      } catch {}
    }
  }

  /**
   * Unified Verify/Approval queue snapshot scoped by admin RBAC + geography + Super Admin zone filter,
   * with per-admin unseen badge counts computed identically for Tabs, Overview, and Verify screens.
   */
  static async getVerifySnapshot(
    admin: AdminAccountRecord | null | undefined,
    zoneFilter?: SuperAdminZoneFilter | null,
    options?: { countsOnly?: boolean }
  ): Promise<VerifySnapshot> {
    if (!admin || !admin.is_active || admin.account_status !== 'active') {
      return emptyVerifySnapshot();
    }

    const countsOnly = options?.countsOnly === true;
    const cacheKey = buildSnapshotCacheKey(admin, zoneFilter, countsOnly);
    const cached = verifySnapshotCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < SNAPSHOT_TTL_MS) {
      return cached.data;
    }
    const inFlight = inFlightVerifySnapshot.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }

    const gen = snapshotGeneration;
    const flight = this.fetchVerifySnapshotInternal(admin, zoneFilter, countsOnly)
      .then((snap) => {
        if (gen === snapshotGeneration) {
          verifySnapshotCache.set(cacheKey, { data: snap, fetchedAt: Date.now() });
        }
        return snap;
      })
      .finally(() => {
        if (inFlightVerifySnapshot.get(cacheKey) === flight) {
          inFlightVerifySnapshot.delete(cacheKey);
        }
      });
    inFlightVerifySnapshot.set(cacheKey, flight);
    return flight;
  }

  private static async fetchVerifySnapshotInternal(
    admin: AdminAccountRecord,
    zoneFilter?: SuperAdminZoneFilter | null,
    countsOnly: boolean = false
  ): Promise<VerifySnapshot> {

    const canVerifyEntities = AdminManagementService.hasCapability(admin, 'verify_entities');
    const canVerifyPayments = AdminManagementService.hasCapability(admin, 'verify_payments');
    const canApproveWithdrawals = AdminManagementService.hasCapability(
      admin,
      'approve_withdrawals'
    );

    if (!canVerifyEntities && !canApproveWithdrawals && !canVerifyPayments) {
      return emptyVerifySnapshot();
    }

    const useSuperAdminZoneFilter =
      admin.sub_role === 'super_admin' && Boolean(zoneFilter && zoneFilter.mode !== 'all');

    const matchesAdminAndZone = (loc: LocationMatchInput) => {
      const normalizedLoc: LocationMatchInput = {
        ...loc,
        zone_id: normalizeZoneId(loc.zone_id as any),
      };
      return (
        isLocationInAdminScope(admin, normalizedLoc) &&
        (!useSuperAdminZoneFilter || doesLocationMatchZoneFilter(zoneFilter, normalizedLoc))
      );
    };

    const loadPendingUsers = async (): Promise<PendingUserItem[]> => {
      try {
        const { data: detailedData, error: detailedErr } = await supabase.rpc('fn_admin_pending_details');
        if (!detailedErr && Array.isArray(detailedData)) {
          return detailedData as PendingUserItem[];
        }
        const { data: usersData } = await supabase.rpc('fn_admin_pending');
        if (Array.isArray(usersData)) {
          return usersData as PendingUserItem[];
        }
      } catch {}
      return [];
    };

    const loadPendingSlips = async (): Promise<PendingPaymentItem[]> => {
      try {
        const { data: slipsData, error: slipsErr } = await supabase.rpc(
          'fn_admin_pending_payments',
          { p_limit: 50 }
        );
        if (!slipsErr && Array.isArray(slipsData)) {
          return slipsData as PendingPaymentItem[];
        }
      } catch {}
      return [];
    };

    const loadPendingLaundrySlips = async (): Promise<any[]> => {
      try {
        const { data: laundrySlipsData, error: laundrySlipsErr } = await supabase.rpc(
          'fn_admin_list_pending_laundry_payments',
          { p_limit: 50 }
        );
        if (!laundrySlipsErr && Array.isArray(laundrySlipsData)) {
          return laundrySlipsData;
        }
      } catch {}
      return [];
    };

    // Run independent RPCs, service queries, and local AsyncStorage reads in parallel
    const [
      allDemoOrders,
      seenKeys,
      rawSlips,
      rawLaundrySlips,
      fetchedUsers,
      localMerchants,
      localRiders,
      disqualifiedIds,
      rawRejected,
      rawMerchantEdits,
      rawRiderEdits,
      allWithdrawals,
    ] = await Promise.all([
      DemoStore.getOrders().catch(() => [] as DemoOrder[]),
      getAdminSeenSet(STORAGE_KEY_SEEN_VERIFY, admin),
      canVerifyPayments ? loadPendingSlips() : Promise.resolve([] as PendingPaymentItem[]),
      canVerifyPayments ? loadPendingLaundrySlips() : Promise.resolve([] as any[]),
      canVerifyEntities ? loadPendingUsers() : Promise.resolve([] as PendingUserItem[]),
      canVerifyEntities
        ? MerchantRegistrationService.getPendingMerchants().catch(() => [])
        : Promise.resolve([]),
      canVerifyEntities
        ? RiderRegistrationService.getPendingRiders().catch(() => [])
        : Promise.resolve([]),
      canVerifyEntities
        ? getDisqualifiedIdSet().catch(() => new Set<string>())
        : Promise.resolve(new Set<string>()),
      canVerifyEntities
        ? AsyncStorage.getItem(STORAGE_KEY_REJECTED_APPS).catch(() => null)
        : Promise.resolve(null),
      canVerifyEntities && admin.sub_role !== 'investor'
        ? MerchantProfileService.getPendingChangeRequests({ signPhotos: !countsOnly }).catch(() => [])
        : Promise.resolve([] as MerchantProfileChangeRequest[]),
      canVerifyEntities && admin.sub_role !== 'investor'
        ? RiderProfileService.getPendingChangeRequests({ signPhotos: !countsOnly }).catch(() => [])
        : Promise.resolve([] as RiderProfileChangeRequest[]),
      canApproveWithdrawals
        ? WithdrawalService.getAllRequests(undefined, { signSlips: false }).catch(() => [])
        : Promise.resolve([] as WithdrawalRequest[]),
    ]);

    let slips: PendingPaymentItem[] = [];
    let laundrySlipKeys: string[] = [];
    let merchants: PendingUserItem[] = [];
    let riders: PendingUserItem[] = [];
    let merchantEdits: MerchantProfileChangeRequest[] = [];
    let riderEdits: RiderProfileChangeRequest[] = [];
    let allScopedUsers: PendingUserItem[] = [];
    let pendingWithdrawals: WithdrawalRequest[] = [];
    let completedWithdrawals: WithdrawalRequest[] = [];

    if (canVerifyPayments) {
      // 1. Pending payment slips (RPC — strictly gated on payments.verify)
      slips = rawSlips.filter((p) => {
        const matchedOrder = allDemoOrders.find(
          (o) =>
            String(o.id) === String(p.order_id) ||
            (p.order_no && o.order_no === p.order_no)
        );
        if (useSuperAdminZoneFilter) {
          if (matchedOrder) {
            return doesOrderMatchZoneFilter(zoneFilter, matchedOrder);
          }
          return doesLocationMatchZoneFilter(zoneFilter, {
            zone_id: normalizeZoneId(p.zone_id),
            zone_name: p.zone_name ?? (p as any).zone ?? null,
            address: [p.address, p.shop_address, p.shop_name, p.customer_name]
              .filter(Boolean)
              .join(' '),
          });
        }
        if (admin.sub_role === 'super_admin') {
          return true;
        }
        if (matchedOrder) {
          return isLocationInAdminScope(admin, {
            address: [matchedOrder.shop_address, matchedOrder.delivery_address, matchedOrder.shop_name]
              .filter(Boolean)
              .join(' '),
          });
        }
        return isLocationInAdminScope(admin, {
          zone_id: normalizeZoneId(p.zone_id),
          zone_name: p.zone_name ?? (p as any).zone ?? null,
          address: [p.address, p.shop_address, p.shop_name, p.customer_name]
            .filter(Boolean)
            .join(' '),
        });
      });

      // 1b. Pending DUMRI Laundry PromptPay slips (Confirm-Before-Wash) so Tab Bar & Overview badges count them too
      const scopedLaundrySlips = rawLaundrySlips.filter((lo: any) =>
        matchesAdminAndZone({
          address: [lo?.shop_address, lo?.pickup_address, lo?.shop_name, lo?.customer_name]
            .filter(Boolean)
            .join(' '),
          lat: lo?.shop_lat ?? lo?.pickup_lat,
          lng: lo?.shop_lng ?? lo?.pickup_lng,
        })
      );
      laundrySlipKeys = scopedLaundrySlips
        .map((lo: any) => buildLaundrySlipSeenKey(lo))
        .filter(Boolean);
    }

    if (canVerifyEntities) {
      // 2. Pending registrations (Full DB details via fn_admin_pending_details + fallback + batch-signed KYC photo URLs)
      let userList: PendingUserItem[] = fetchedUsers.slice();

      if (countsOnly) {
        userList = userList.map((item) => ({
          ...item,
          storefront_image_url: null,
          id_card_photo_url: undefined,
          passbook_photo_url: undefined,
          driver_license_photo_url: undefined,
          vehicle_photo_url: undefined,
          motorcycle_photo_url: undefined,
          motorcycle_license_photo_url: undefined,
          car_photo_url: undefined,
          car_license_photo_url: undefined,
          merchant_profile: item.merchant_profile
            ? {
                ...item.merchant_profile,
                storefront_image_url: null,
                id_card_photo_url: null,
                passbook_photo_url: null,
              }
            : item.merchant_profile,
          rider_profile: item.rider_profile
            ? {
                ...item.rider_profile,
                id_card_photo_url: null,
                passbook_photo_url: null,
                driver_license_photo_url: null,
                vehicle_photo_url: null,
                motorcycle_photo_url: null,
                motorcycle_license_photo_url: null,
                car_photo_url: null,
                car_license_photo_url: null,
              }
            : item.rider_profile,
        }));
      } else {
        const batchItems: Array<{ raw?: string | null; expectedOwnerUserId?: number | null }> = [];
        for (const item of userList) {
          const raws = getApplicantPhotoRaws(item);
          for (const raw of Object.values(raws)) {
            if (raw) {
              batchItems.push({ raw, expectedOwnerUserId: item.user_id });
            }
          }
        }
        if (batchItems.length > 0) {
          await StorageUploadService.primeBatchSignedUrls('kyc-documents', batchItems, 3600);
        }

        userList = await Promise.all(
          userList.map(async (item) => {
            const resolvePhoto = async (raw?: string | null): Promise<string | undefined> => {
              if (!raw) return undefined;
              const resolved = await StorageUploadService.resolveKycPhotoUrl(raw, 3600, item.user_id);
              return resolved || undefined;
            };
            const raws = getApplicantPhotoRaws(item);
            const [
              storefrontUrl,
              idCardUrl,
              passbookUrl,
              licenseUrl,
              vehicleUrl,
              motoPhotoUrl,
              motoLicenseUrl,
              carPhotoUrl,
              carLicenseUrl,
            ] = await Promise.all([
              resolvePhoto(raws.storefront),
              resolvePhoto(raws.idCard),
              resolvePhoto(raws.passbook),
              resolvePhoto(raws.license),
              resolvePhoto(raws.vehicle),
              resolvePhoto(raws.motoPhoto),
              resolvePhoto(raws.motoLicense),
              resolvePhoto(raws.carPhoto),
              resolvePhoto(raws.carLicense),
            ]);

            return {
              ...item,
              storefront_image_url: storefrontUrl || null,
              id_card_photo_url: idCardUrl,
              passbook_photo_url: passbookUrl,
              driver_license_photo_url: licenseUrl,
              vehicle_photo_url: vehicleUrl,
              motorcycle_photo_url: motoPhotoUrl,
              motorcycle_license_photo_url: motoLicenseUrl,
              car_photo_url: carPhotoUrl,
              car_license_photo_url: carLicenseUrl,
              merchant_profile: item.merchant_profile
                ? {
                    ...item.merchant_profile,
                    storefront_image_url: storefrontUrl || null,
                    id_card_photo_url: idCardUrl || null,
                    passbook_photo_url: passbookUrl || null,
                  }
                : item.merchant_profile,
              rider_profile: item.rider_profile
                ? {
                    ...item.rider_profile,
                    id_card_photo_url: idCardUrl || null,
                    passbook_photo_url: passbookUrl || null,
                    driver_license_photo_url: licenseUrl || null,
                    vehicle_photo_url: vehicleUrl || null,
                    motorcycle_photo_url: motoPhotoUrl || null,
                    motorcycle_license_photo_url: motoLicenseUrl || null,
                    car_photo_url: carPhotoUrl || null,
                    car_license_photo_url: carLicenseUrl || null,
                  }
                : item.rider_profile,
            };
          })
        );
      }

      const existingIds = new Set<string>(
        userList.map((u) => extractUidKey(u.user_id)).filter(Boolean)
      );

      for (const m of localMerchants) {
        const uidKey = extractUidKey(m.user_id);
        if (uidKey && !existingIds.has(uidKey)) {
          userList.push({
            user_id: m.user_id,
            full_name: m.full_name,
            phone: m.phone,
            email: m.email || m.merchant_profile?.email || `${m.phone}@dumri.app`,
            role: 'merchant',
            status: m.status || 'pending',
            rejection_reason: m.rejection_reason,
            rejected_at: m.rejected_at,
            resubmitted_at: m.resubmitted_at,
            created_at: m.created_at,
            title: m.title,
            info: m.info,
            bank: m.bank,
            storefront_image_url:
              m.storefront_image_url || m.merchant_profile?.storefront_image_url || null,
            merchant_profile: m.merchant_profile,
            contract: m.contract,
          });
          existingIds.add(uidKey);
        }
      }

      for (const r of localRiders) {
        const uidKey = extractUidKey(r.user_id);
        if (uidKey && !existingIds.has(uidKey)) {
          userList.push({
            user_id: r.user_id,
            full_name: r.full_name,
            phone: r.phone,
            email: r.email || `${r.phone}@dumri.app`,
            role: 'rider',
            status: r.status || 'pending',
            rejection_reason: r.rejection_reason,
            rejected_at: r.rejected_at,
            resubmitted_at: r.resubmitted_at,
            created_at: r.created_at,
            title: r.title,
            info: r.info,
            bank: r.bank,
            id_card: r.id_card,
            vehicle_plate: r.vehicle_plate,
            vehicle_type: r.vehicle_type,
            vehicle_model: r.vehicle_model,
            zone: r.zone,
            zone_id: r.zone_id,
            license_no: r.license_no,
            gps_lat: r.gps_lat,
            gps_lng: r.gps_lng,
            detected_address: r.detected_address,
            id_card_photo_url: r.id_card_photo_url,
            driver_license_photo_url: r.driver_license_photo_url,
            vehicle_photo_url: r.vehicle_photo_url,
            rider_profile: r.rider_profile,
            contract: r.contract,
          });
          existingIds.add(uidKey);
        }
      }

      // Enrich audit status from dumri_rejected_applications & filter disqualified
      try {
        if (rawRejected) {
          const rejectedList = JSON.parse(rawRejected);
          if (Array.isArray(rejectedList)) {
            const rejectedMap = new Map<string, any>(
              rejectedList.map((item: any) => [extractUidKey(item?.user_id ?? item?.id), item])
            );
            userList.forEach((u) => {
              const uidKey = extractUidKey(u.user_id);
              if (uidKey && !disqualifiedIds.has(uidKey) && rejectedMap.has(uidKey)) {
                const rej: any = rejectedMap.get(uidKey);
                if (
                  rej?.status === 'disqualified' ||
                  isDisqualificationReason(rej?.rejection_reason || rej?.reason)
                ) {
                  u.status = 'disqualified';
                  disqualifiedIds.add(uidKey);
                } else {
                  u.status = 'needs_revision';
                  u.rejection_reason = rej.rejection_reason;
                  u.rejected_at = rej.rejected_at;
                }
              }
            });
          }
        }
      } catch {}

      userList = userList.filter((u) => {
        if (u.status === 'disqualified' || isDisqualificationReason(u.rejection_reason)) {
          return false;
        }
        const uidKey = extractUidKey(u.user_id);
        return !(uidKey && disqualifiedIds.has(uidKey));
      });

      allScopedUsers = userList.filter((u) =>
        matchesAdminAndZone({
          province_name: u.merchant_profile?.province,
          district_name: u.merchant_profile?.district,
          zone_id: u.merchant_profile?.zone_id ?? u.rider_profile?.zone_id ?? u.zone_id,
          zone_name: u.zone || u.rider_profile?.zone,
          address: u.merchant_profile?.address_text || u.detected_address || u.info,
          lat: u.merchant_profile?.lat ?? u.gps_lat,
          lng: u.merchant_profile?.lng ?? u.gps_lng,
        })
      );

      merchants = allScopedUsers.filter((u) => u.role === 'merchant');
      riders = allScopedUsers.filter((u) => u.role === 'rider');

      if (admin.sub_role !== 'investor') {
        // 3. Pending merchant profile change requests
        merchantEdits = rawMerchantEdits.filter((e: any) =>
          matchesAdminAndZone({
            zone_id: e.zone_id,
            address: `${e.address_text || ''} ${e.shop_name || ''} ${e.requested_data?.address_text || ''}`,
          })
        );

        // 4. Pending rider profile change requests
        riderEdits = rawRiderEdits.filter((e: any) =>
          matchesAdminAndZone({
            zone_id: e.zone_id,
            zone_name: e.zone || e.requested_data?.zone,
            address: `${e.rider_name || ''} ${e.zone || ''} ${e.requested_data?.zone || ''}`,
          })
        );
      }
    }

    // 5. Pending withdrawal requests (Super Admin only)
    if (canApproveWithdrawals) {
      const scopedWithdrawals = useSuperAdminZoneFilter
        ? allWithdrawals.filter((w) => {
            const matchedOrder = allDemoOrders.find(
              (o) =>
                (w.shop_name && o.shop_name === w.shop_name) ||
                (w.requester_type === 'merchant' &&
                  String(o.merchant_id) === String(w.requester_id))
            );
            return doesLocationMatchZoneFilter(zoneFilter, {
              zone_id: w.requester_zone_id,
              zone_name: w.requester_zone_name,
              address: [w.requester_zone_name, w.shop_name, matchedOrder?.shop_address]
                .filter(Boolean)
                .join(' '),
            });
          })
        : allWithdrawals;
      pendingWithdrawals = scopedWithdrawals.filter((w) => w.status === 'pending');
      completedWithdrawals = scopedWithdrawals.filter((w) => w.status === 'completed');
    }

    const itemsByTab = {
      merchants,
      riders,
      merchant_edits: merchantEdits,
      rider_edits: riderEdits,
      withdrawals: pendingWithdrawals,
      slips,
    };

    const tabs: VerifyCategoryKey[] = [
      'merchants',
      'riders',
      'merchant_edits',
      'rider_edits',
      'withdrawals',
      'slips',
    ];

    const countsByTab = {} as Record<VerifyCategoryKey, number>;
    const keysByTab = {} as Record<VerifyCategoryKey, string[]>;
    const unseenByTab = {} as Record<VerifyCategoryKey, number>;
    let totalPending = 0;
    let unseenTotal = 0;

    for (const tab of tabs) {
      const list = itemsByTab[tab] as any[];
      const baseKeys = list.map((item) => getVerifyItemKey(tab, item));
      const keys = tab === 'slips' ? [...baseKeys, ...laundrySlipKeys] : baseKeys;
      const unseenCount = keys.length === 0 ? 0 : keys.filter((k) => !seenKeys.has(k)).length;
      keysByTab[tab] = keys;
      countsByTab[tab] = keys.length;
      unseenByTab[tab] = unseenCount;
      totalPending += keys.length;
      unseenTotal += unseenCount;
    }

    return {
      itemsByTab,
      completedWithdrawals,
      allScopedUsers,
      countsByTab,
      keysByTab,
      unseenByTab,
      totalPending,
      unseenTotal,
      seenKeys,
    };
  }

  /**
   * Mark a Verify tab's currently visible item keys as seen for a specific admin.
   */
  static async markVerifyTabSeen(
    admin: AdminAccountRecord | null | undefined,
    keys: string[]
  ): Promise<number> {
    return await addAdminSeenKeys(STORAGE_KEY_SEEN_VERIFY, admin, keys);
  }

  static async markVerifyCategorySeen(
    admin: AdminAccountRecord | null | undefined,
    tab: VerifyCategoryKey,
    items: any[]
  ): Promise<number> {
    const keys = (items || []).map((item) => getVerifyItemKey(tab, item));
    return await this.markVerifyTabSeen(admin, keys);
  }

  /**
   * Mark all current verify items across all categories as seen for an admin
   */
  static async markAllVerifySeen(
    admin: AdminAccountRecord | null | undefined,
    snapshot?: VerifySnapshot | null
  ): Promise<number> {
    if (!admin) return 0;
    const snap = snapshot || (await this.getVerifySnapshot(admin, undefined, { countsOnly: true }));
    const allKeys: string[] = [];
    if (snap && snap.keysByTab) {
      Object.values(snap.keysByTab).forEach((keyList) => {
        if (Array.isArray(keyList)) {
          allKeys.push(...keyList);
        }
      });
    }
    return await this.markVerifyTabSeen(admin, allKeys);
  }

  /**
   * Scoped complaints snapshot + per-admin unseen badge counts.
   * Only open/in_progress complaints contribute to unseenOpenCount.
   */
  static async getComplaintsSnapshot(
    admin: AdminAccountRecord | null | undefined,
    zoneFilter?: SuperAdminZoneFilter | null
  ): Promise<ComplaintsSnapshot> {
    if (!admin || !admin.is_active || admin.account_status !== 'active') {
      return {
        tickets: [],
        activeTickets: [],
        openCount: 0,
        inProgressCount: 0,
        resolvedCount: 0,
        activeCount: 0,
        unseenOpenCount: 0,
        unseenTicketIds: new Set(),
        unseenKeys: [],
        seenKeys: new Set(),
      };
    }

    const cacheKey = buildSnapshotCacheKey(admin, zoneFilter);
    const cached = complaintsSnapshotCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < SNAPSHOT_TTL_MS) {
      return cached.data;
    }
    const inFlight = inFlightComplaintsSnapshot.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }

    const gen = snapshotGeneration;
    const flight = (async (): Promise<ComplaintsSnapshot> => {
      const tickets = await ComplaintService.getComplaintsForAdmin(admin, 'all', zoneFilter);
      const activeTickets = tickets.filter(
        (t) => t.status === 'open' || t.status === 'in_progress'
      );
      const seenKeys = await getAdminSeenSet(STORAGE_KEY_SEEN_COMPLAINTS, admin);

      const unseenTicketIds = new Set<number>();
      const unseenKeys: string[] = [];
      for (const t of activeTickets) {
        const k = getComplaintItemKey(t);
        if (!seenKeys.has(k)) {
          unseenTicketIds.add(t.id);
          unseenKeys.push(k);
        }
      }

      const snap: ComplaintsSnapshot = {
        tickets,
        activeTickets,
        openCount: tickets.filter((t) => t.status === 'open').length,
        inProgressCount: tickets.filter((t) => t.status === 'in_progress').length,
        resolvedCount: tickets.filter((t) => t.status === 'resolved').length,
        activeCount: activeTickets.length,
        unseenOpenCount: unseenTicketIds.size,
        unseenTicketIds,
        unseenKeys,
        seenKeys,
      };
      if (gen === snapshotGeneration) {
        complaintsSnapshotCache.set(cacheKey, { data: snap, fetchedAt: Date.now() });
      }
      return snap;
    })().finally(() => {
      if (inFlightComplaintsSnapshot.get(cacheKey) === flight) {
        inFlightComplaintsSnapshot.delete(cacheKey);
      }
    });
    inFlightComplaintsSnapshot.set(cacheKey, flight);
    return flight;
  }

  static isComplaintSeen(
    snapshot: ComplaintsSnapshot | null | undefined,
    ticket: ComplaintTicket
  ): boolean {
    if (!snapshot) return true;
    return snapshot.seenKeys.has(getComplaintItemKey(ticket));
  }

  static async markComplaintSeen(
    admin: AdminAccountRecord | null | undefined,
    ticket: Pick<ComplaintTicket, 'id' | 'status' | 'updated_at' | 'created_at' | 'messages'>
  ): Promise<number> {
    if (!ticket) return 0;
    return await addAdminSeenKeys(STORAGE_KEY_SEEN_COMPLAINTS, admin, [
      getComplaintItemKey(ticket),
    ]);
  }

  static async markAllComplaintsSeen(
    admin: AdminAccountRecord | null | undefined,
    tickets: ComplaintTicket[]
  ): Promise<number> {
    const keys = (tickets || [])
      .filter((t) => t.status === 'open' || t.status === 'in_progress')
      .map((t) => getComplaintItemKey(t));
    return await addAdminSeenKeys(STORAGE_KEY_SEEN_COMPLAINTS, admin, keys);
  }
}
