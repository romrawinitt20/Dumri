import { supabase } from '../lib/supabase';
import { StorageUploadService } from './storageUploadService';
import { SlipAutoVerifyService } from './slipAutoVerifyService';
import { sendUserNotification } from './notificationService';
import { PlatformSettingsService } from './platformSettingsService';
import {
  DEFAULT_LAUNDRY_TIERS,
  calculateLaundryQuote,
  type LaundryMachineTier,
  type LaundryOrderStatus,
  type LaundryProviderMode,
  type LaundryServiceMode,
} from '../utils/laundryPricing';
import { calculateDistanceKm } from '../utils/pricing';

export interface LaundromatSpot {
  id: number;
  name: string;
  address_text: string;
  lat: number;
  lng: number;
  zone_id?: number | null;
  management_mode: LaundryProviderMode;
  owner_merchant_id?: number | null;
  is_active: boolean;
}

export interface PublicLaundryProvider {
  user_id: number;
  shop_name: string;
  category: string;
  description?: string | null;
  phone?: string | null;
  address_text: string;
  lat: number;
  lng: number;
  zone_id?: number | null;
  is_open: boolean;
  is_verified: boolean;
  rating_avg?: number | null;
  rating_count?: number | null;
  laundry_provider_mode: LaundryProviderMode;
  laundromat_spot_id?: number | null;
  spot_name?: string | null;
  spot_management_mode?: LaundryProviderMode | null;
  detergent_sachet_price: number;
  softener_sachet_price: number;
  laundry_supports_fold: boolean;
  tiers: LaundryMachineTier[];
}

export interface LaundryOrder {
  id: number;
  order_no: string;
  ledger_order_id?: number | null;
  customer_id: number;
  merchant_id: number;
  laundromat_spot_id?: number | null;
  status: LaundryOrderStatus;
  customer_name: string;
  customer_phone: string;
  pickup_address: string;
  pickup_lat?: number | null;
  pickup_lng?: number | null;
  shop_name: string;
  shop_address: string;
  shop_phone?: string | null;
  shop_lat?: number | null;
  shop_lng?: number | null;
  distance_km: number;
  estimated_weight_kg: number;
  estimated_tier_code: string;
  actual_weight_kg?: number | null;
  actual_tier_code?: string | null;
  service_mode: LaundryServiceMode;
  detergent_qty: number;
  softener_qty: number;
  detergent_unit_price: number;
  softener_unit_price: number;
  wash_coin_fee: number;
  dry_coin_fee: number;
  sachet_total: number;
  service_fee: number;
  overweight_kg: number;
  leg1_delivery_fee: number;
  leg2_delivery_fee: number;
  customer_platform_fee: number;
  merchant_platform_fee: number;
  total_amount: number;
  merchant_payout: number;
  payment_method: string;
  payment_status: 'awaiting_inspection' | 'awaiting_qr_payment' | 'paid' | 'refunded';
  paid_amount?: number;
  extra_charge_amount?: number;
  extra_charge_manual_fee?: number;
  extra_charge_status?: 'none' | 'awaiting_qr' | 'pending_admin' | 'paid' | 'rejected';
  extra_charge_note?: string | null;
  extra_charge_slip_url?: string | null;
  extra_charge_reject_reason?: string | null;
  extra_charge_requested_at?: string | null;
  extra_charge_paid_at?: string | null;
  slip_submitted_at?: string | null;
  slip_verify_status?: 'none' | 'pending_admin' | 'auto_verified' | 'admin_verified' | 'rejected';
  slip_reject_reason?: string | null;
  qr_requested_at?: string | null;
  paid_at?: string | null;
  payment_slip_url?: string | null;
  wash_duration_min: number;
  wash_started_at?: string | null;
  wash_ends_at?: string | null;
  dry_duration_min: number;
  dry_extra_min: number;
  dry_started_at?: string | null;
  dry_ends_at?: string | null;
  basket_photo_url: string;
  pocket_checked: boolean;
  leg1_pickup_photo_url?: string | null;
  leg1_dropoff_photo_url?: string | null;
  washer_load_photo_url?: string | null;
  washer_ready_photo_url?: string | null;
  leg2_delivery_photo_url?: string | null;
  leg1_rider_id?: number | null;
  leg1_rider_name?: string | null;
  leg1_rider_phone?: string | null;
  leg1_rider_plate?: string | null;
  leg1_status: string;
  leg1_payout_settled: boolean;
  leg2_rider_id?: number | null;
  leg2_rider_name?: string | null;
  leg2_rider_phone?: string | null;
  leg2_rider_plate?: string | null;
  leg2_status: string;
  leg2_payout_settled: boolean;
  customer_note?: string | null;
  cancel_reason?: string | null;
  created_at: string;
  updated_at: string;
  completed_at?: string | null;
}

export interface LaundryStatusLog {
  id: number;
  laundry_order_id: number;
  status: string;
  actor_user_id?: number | null;
  actor_type: string;
  note?: string | null;
  photo_url?: string | null;
  created_at: string;
}

export interface MerchantLaundryConfig {
  businessType: string;
  providerMode: LaundryProviderMode;
  spotId: number | null;
  spotName: string;
  addressText: string;
  lat: number;
  lng: number;
  detergentSachetPrice: number;
  softenerSachetPrice: number;
  supportsFold: boolean;
  tiers: LaundryMachineTier[];
}

export interface SpotLockResult {
  locked: boolean;
  spot_id: number | null;
  spot_name: string | null;
  owner_merchant_id: number | null;
}

async function uploadLaundryProofPhoto(
  actorUserId: number,
  orderRef: number | string,
  kind: string,
  uri: string,
  base64?: string | null
): Promise<string> {
  if (!uri && !base64) {
    throw new Error('กรุณาถ่ายหรือแนบรูปภาพหลักฐานก่อนดำเนินการ');
  }
  if (uri && /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\//i.test(uri)) {
    return uri;
  }
  const res = await StorageUploadService.uploadImageToBucket({
    bucket: 'delivery-proofs',
    path: `${actorUserId}/laundry_${orderRef}_${kind}_${Date.now()}.jpg`,
    uri,
    base64,
  });
  return res.url;
}

async function appendStatusLog(
  laundryOrderId: number,
  status: string,
  actorUserId: number,
  actorType: 'customer' | 'merchant' | 'rider' | 'admin' | 'system',
  note?: string,
  photoUrl?: string
): Promise<void> {
  try {
    await supabase.from('laundry_status_logs').insert({
      laundry_order_id: laundryOrderId,
      status,
      actor_user_id: actorUserId,
      actor_type: actorType,
      note: note || null,
      photo_url: photoUrl || null,
    });
  } catch (err) {
    console.warn('Laundry status log warning:', err);
  }
}

export type SubscribeLaundryOrdersOptions = {
  orderId?: number;
  merchantId?: number;
  customerId?: number;
  riderId?: number;
  includeAvailableLegs?: boolean;
  debounceMs?: number;
};

const laundryParticipantMetaCache = new Map<string, { map: Map<number, any>; fetchedAt: number }>();
const inFlightLaundryParticipantMeta = new Map<string, Promise<Map<number, any>>>();

async function fetchLaundryParticipantMetaMap(ids: number[]): Promise<Map<number, any>> {
  const sortedUnique = Array.from(
    new Set(ids.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0))
  ).sort((a, b) => a - b);
  if (sortedUnique.length === 0) return new Map();

  const key = sortedUnique.join(',');
  const cached = laundryParticipantMetaCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < 5_000) {
    return cached.map;
  }
  const existingFlight = inFlightLaundryParticipantMeta.get(key);
  if (existingFlight) {
    return existingFlight;
  }

  const flight = (async () => {
    const map = new Map<number, any>();
    try {
      const { data, error } = await supabase.rpc('fn_get_laundry_orders_participant_meta', {
        p_laundry_order_ids: sortedUnique,
      });
      if (!error && Array.isArray(data)) {
        data.forEach((row: any) => {
          const id = Number(row?.laundry_order_id ?? row?.order_id ?? row?.id);
          if (Number.isFinite(id) && id > 0) {
            map.set(id, row);
          }
        });
        laundryParticipantMetaCache.set(key, { map, fetchedAt: Date.now() });
      }
    } catch {}
    return map;
  })().finally(() => {
    inFlightLaundryParticipantMeta.delete(key);
  });
  inFlightLaundryParticipantMeta.set(key, flight);
  return flight;
}

export class LaundryService {
  private static readonly PUBLIC_PROVIDERS_CACHE_TTL_MS = 30_000;
  private static publicProvidersCache = new Map<string, { items: PublicLaundryProvider[]; fetchedAt: number }>();
  private static inFlightPublicProviders = new Map<string, Promise<PublicLaundryProvider[]>>();
  private static publicProvidersCacheVersion = 0;

  static getCachedPublicProvidersSync(onlyOpen: boolean = false): PublicLaundryProvider[] | null {
    const key = onlyOpen ? 'open' : 'all';
    const now = Date.now();
    const cached = this.publicProvidersCache.get(key);
    if (cached && now - cached.fetchedAt < this.PUBLIC_PROVIDERS_CACHE_TTL_MS) {
      return cached.items;
    }
    if (onlyOpen) {
      const allCached = this.publicProvidersCache.get('all');
      if (allCached && now - allCached.fetchedAt < this.PUBLIC_PROVIDERS_CACHE_TTL_MS) {
        return allCached.items.filter((p) => p.is_open);
      }
    }
    return null;
  }

  static clearMemoryCache(): void {
    this.publicProvidersCacheVersion += 1;
    this.publicProvidersCache.clear();
    this.inFlightPublicProviders.clear();
    laundryParticipantMetaCache.clear();
    inFlightLaundryParticipantMeta.clear();
  }

  static async enrichLaundryOrdersParticipantMeta(orders: LaundryOrder[]): Promise<LaundryOrder[]> {
    if (!Array.isArray(orders) || orders.length === 0) return [];
    const metaMap = await fetchLaundryParticipantMetaMap(orders.map((o) => Number(o.id)));
    if (metaMap.size === 0) return orders;
    return orders.map((o) => {
      const meta = metaMap.get(Number(o.id));
      if (!meta) return o;
      return {
        ...o,
        shop_phone: meta.shop_phone ?? o.shop_phone ?? null,
        customer_phone: o.customer_phone || meta.customer_phone || '',
        leg1_rider_name: meta.leg1_rider_name ?? o.leg1_rider_name ?? null,
        leg1_rider_phone: meta.leg1_rider_phone ?? o.leg1_rider_phone ?? null,
        leg1_rider_plate: meta.leg1_rider_plate ?? o.leg1_rider_plate ?? null,
        leg2_rider_name: meta.leg2_rider_name ?? o.leg2_rider_name ?? null,
        leg2_rider_phone: meta.leg2_rider_phone ?? o.leg2_rider_phone ?? null,
        leg2_rider_plate: meta.leg2_rider_plate ?? o.leg2_rider_plate ?? null,
      };
    });
  }
  static async listPublicProviders(onlyOpen: boolean = false): Promise<PublicLaundryProvider[]> {
    const key = onlyOpen ? 'open' : 'all';
    const cached = this.getCachedPublicProvidersSync(onlyOpen);
    if (cached) return cached;
    const existingFlight = this.inFlightPublicProviders.get(key);
    if (existingFlight) return existingFlight;

    const startVersion = this.publicProvidersCacheVersion;
    const flight = (async (): Promise<PublicLaundryProvider[]> => {
      const { data, error } = await supabase.rpc('fn_list_public_laundry_providers', {
        p_limit: 100,
        p_only_open: onlyOpen,
      });
      if (error) {
        throw new Error(error.message || 'ไม่สามารถโหลดรายชื่อพาร์ทเนอร์ซัก-อบผ้าได้');
      }
      const rows = Array.isArray(data) ? data : [];
      const mapped: PublicLaundryProvider[] = rows.map((row: any) => ({
        user_id: Number(row.user_id),
        shop_name: String(row.shop_name || 'บริการรับซัก-อบผ้า'),
        category: String(row.category || 'บริการรับซัก-อบผ้า'),
        description: row.description || null,
        phone: row.phone || null,
        address_text: String(row.address_text || ''),
        lat: Number(row.lat || 0),
        lng: Number(row.lng || 0),
        zone_id: row.zone_id ? Number(row.zone_id) : null,
        is_open: Boolean(row.is_open),
        is_verified: Boolean(row.is_verified),
        rating_avg: row.rating_avg != null ? Number(row.rating_avg) : null,
        rating_count: row.rating_count != null ? Number(row.rating_count) : null,
        laundry_provider_mode:
          row.laundry_provider_mode === 'owner_managed' ? 'owner_managed' : 'open_self_service',
        laundromat_spot_id: row.laundromat_spot_id ? Number(row.laundromat_spot_id) : null,
        spot_name: row.spot_name || null,
        spot_management_mode: row.spot_management_mode || null,
        detergent_sachet_price: Number(row.detergent_sachet_price ?? 5),
        softener_sachet_price: Number(row.softener_sachet_price ?? 5),
        laundry_supports_fold: row.laundry_supports_fold !== false,
        tiers:
          Array.isArray(row.tiers) && row.tiers.length > 0
            ? row.tiers.map((t: any) => ({
                id: t.id ? Number(t.id) : undefined,
                tier_code: String(t.tier_code),
                label: String(t.label),
                max_weight_kg: Number(t.max_weight_kg || 14),
                wash_price: Number(t.wash_price || 50),
                wash_duration_min: Number(t.wash_duration_min || 30),
                dry_price: Number(t.dry_price || 40),
                dry_duration_min: Number(t.dry_duration_min || 30),
                sort_order: Number(t.sort_order || 0),
              }))
            : DEFAULT_LAUNDRY_TIERS,
      }));
      if (this.publicProvidersCacheVersion === startVersion) {
        this.publicProvidersCache.set(key, { items: mapped, fetchedAt: Date.now() });
      }
      return mapped;
    })().finally(() => {
      if (this.inFlightPublicProviders.get(key) === flight) {
        this.inFlightPublicProviders.delete(key);
      }
    });
    this.inFlightPublicProviders.set(key, flight);
    return flight;
  }

  static async checkSpotLock(
    lat: number,
    lng: number,
    spotId?: number | null
  ): Promise<SpotLockResult> {
    const { data, error } = await supabase.rpc('fn_check_laundromat_spot_lock', {
      p_lat: lat,
      p_lng: lng,
      p_spot_id: spotId ?? null,
    });
    if (error || !Array.isArray(data) || data.length === 0) {
      return { locked: false, spot_id: null, spot_name: null, owner_merchant_id: null };
    }
    const row = data[0];
    return {
      locked: Boolean(row.locked),
      spot_id: row.spot_id ? Number(row.spot_id) : null,
      spot_name: row.spot_name || null,
      owner_merchant_id: row.owner_merchant_id ? Number(row.owner_merchant_id) : null,
    };
  }

  static async listOpenSpots(): Promise<LaundromatSpot[]> {
    const { data, error } = await supabase
      .from('laundromat_spots')
      .select('*')
      .eq('is_active', true)
      .order('id', { ascending: false });
    if (error || !Array.isArray(data)) return [];
    return data.map((r: any) => ({
      id: Number(r.id),
      name: String(r.name),
      address_text: String(r.address_text),
      lat: Number(r.lat),
      lng: Number(r.lng),
      zone_id: r.zone_id ? Number(r.zone_id) : null,
      management_mode:
        r.management_mode === 'owner_managed' ? 'owner_managed' : 'open_self_service',
      owner_merchant_id: r.owner_merchant_id ? Number(r.owner_merchant_id) : null,
      is_active: Boolean(r.is_active),
    }));
  }

  static async getMerchantLaundryConfig(merchantId: number): Promise<MerchantLaundryConfig> {
    const [{ data: mp }, { data: tiersData }] = await Promise.all([
      supabase
        .from('merchant_profiles')
        .select(
          'shop_name, address_text, lat, lng, business_type, laundry_provider_mode, laundromat_spot_id, detergent_sachet_price, softener_sachet_price, laundry_supports_fold'
        )
        .eq('user_id', merchantId)
        .maybeSingle(),
      supabase
        .from('laundry_machine_tiers')
        .select('*')
        .eq('merchant_id', merchantId)
        .eq('is_active', true)
        .order('sort_order', { ascending: true }),
    ]);

    const tiers =
      Array.isArray(tiersData) && tiersData.length > 0
        ? tiersData.map((t: any) => ({
            id: Number(t.id),
            merchant_id: Number(t.merchant_id),
            tier_code: String(t.tier_code),
            label: String(t.label),
            max_weight_kg: Number(t.max_weight_kg),
            wash_price: Number(t.wash_price),
            wash_duration_min: Number(t.wash_duration_min),
            dry_price: Number(t.dry_price),
            dry_duration_min: Number(t.dry_duration_min),
            sort_order: Number(t.sort_order || 0),
          }))
        : DEFAULT_LAUNDRY_TIERS.map((d) => ({ ...d, merchant_id: merchantId }));

    return {
      businessType: String(mp?.business_type || 'food'),
      providerMode:
        mp?.laundry_provider_mode === 'owner_managed' ? 'owner_managed' : 'open_self_service',
      spotId: mp?.laundromat_spot_id ? Number(mp.laundromat_spot_id) : null,
      spotName: String(mp?.shop_name || ''),
      addressText: String(mp?.address_text || ''),
      lat: Number(mp?.lat || 16.9688),
      lng: Number(mp?.lng || 103.2185),
      detergentSachetPrice: Number(mp?.detergent_sachet_price ?? 5),
      softenerSachetPrice: Number(mp?.softener_sachet_price ?? 5),
      supportsFold: mp?.laundry_supports_fold !== false,
      tiers,
    };
  }

  static async saveMerchantLaundryConfig(
    merchantId: number,
    cfg: {
      providerMode: LaundryProviderMode;
      spotId?: number | null;
      spotName: string;
      addressText: string;
      lat: number;
      lng: number;
      detergentSachetPrice: number;
      softenerSachetPrice: number;
      supportsFold: boolean;
      tiers: LaundryMachineTier[];
    }
  ): Promise<void> {
    const normalizedTiers = (Array.isArray(cfg.tiers) && cfg.tiers.length > 0
      ? cfg.tiers
      : DEFAULT_LAUNDRY_TIERS
    ).map((t, idx) => ({
      tier_code:
        String(t.tier_code || '').trim() ||
        `drum_${Math.max(1, Number(t.max_weight_kg || 14))}kg_${idx + 1}`,
      label:
        String(t.label || '').trim() ||
        `ถังซักไม่เกิน ${Math.max(1, Number(t.max_weight_kg || 14))} กก.`,
      max_weight_kg: Math.max(1, Number(t.max_weight_kg || 14)),
      wash_price: Math.max(0, Number(t.wash_price || 0)),
      wash_duration_min: Math.max(5, Math.round(Number(t.wash_duration_min || 30))),
      dry_price: Math.max(0, Number(t.dry_price || 0)),
      dry_duration_min: Math.max(5, Math.round(Number(t.dry_duration_min || 30))),
      sort_order: t.sort_order ?? idx + 1,
    }));

    const { error: setupRpcErr } = await supabase.rpc('fn_save_merchant_laundry_setup', {
      p_provider_mode: cfg.providerMode,
      p_detergent_sachet_price: Math.max(0, Number(cfg.detergentSachetPrice || 0)),
      p_softener_sachet_price: Math.max(0, Number(cfg.softenerSachetPrice || 0)),
      p_supports_fold: cfg.supportsFold,
      p_tiers: normalizedTiers,
    });

    if (!setupRpcErr) {
      this.clearMemoryCache();
      return;
    }

    if (cfg.providerMode === 'open_self_service') {
      const lock = await this.checkSpotLock(cfg.lat, cfg.lng, cfg.spotId);
      if (lock.locked && lock.owner_merchant_id && lock.owner_merchant_id !== merchantId) {
        throw new Error(
          `จุดซัก "${lock.spot_name || 'ร้านสะดวกซักนี้'}" มีเจ้าของร้าน/พนักงานดูแลอยู่แล้ว ไม่สามารถสมัครเป็นพาร์ทเนอร์อิสระซ้ำในร้านนี้ได้`
        );
      }
    }

    let resolvedSpotId = cfg.spotId ?? null;
    if (resolvedSpotId) {
      if (cfg.providerMode === 'owner_managed') {
        await supabase
          .from('laundromat_spots')
          .update({
            name: cfg.spotName.trim(),
            address_text: cfg.addressText.trim(),
            management_mode: 'owner_managed',
            owner_merchant_id: merchantId,
            updated_at: new Date().toISOString(),
          })
          .eq('id', resolvedSpotId);
      }
    } else {
      const { data: spotRow, error: spotErr } = await supabase
        .from('laundromat_spots')
        .insert({
          name: cfg.spotName.trim() || 'จุดซัก-อบผ้า DUMRI',
          address_text: cfg.addressText.trim() || '-',
          lat: cfg.lat,
          lng: cfg.lng,
          management_mode: cfg.providerMode,
          owner_merchant_id: cfg.providerMode === 'owner_managed' ? merchantId : null,
          is_active: true,
        })
        .select('id')
        .single();
      if (!spotErr && spotRow?.id) {
        resolvedSpotId = Number(spotRow.id);
      }
    }

    const { error: mpErr } = await supabase
      .from('merchant_profiles')
      .update({
        business_type: 'laundry',
        category: 'บริการรับซัก-อบผ้า',
        laundry_provider_mode: cfg.providerMode,
        laundromat_spot_id: resolvedSpotId,
        detergent_sachet_price: Math.max(0, Number(cfg.detergentSachetPrice || 0)),
        softener_sachet_price: Math.max(0, Number(cfg.softenerSachetPrice || 0)),
        laundry_supports_fold: cfg.supportsFold,
      })
      .eq('user_id', merchantId);

    if (mpErr) {
      throw new Error(mpErr.message || 'บันทึกการตั้งค่าร้านซัก-อบผ้าไม่สำเร็จ');
    }

    const tierRows = cfg.tiers.map((t, idx) => ({
      merchant_id: merchantId,
      tier_code: t.tier_code,
      label: t.label,
      max_weight_kg: Number(t.max_weight_kg),
      wash_price: Math.max(0, Number(t.wash_price || 0)),
      wash_duration_min: Math.max(5, Math.round(Number(t.wash_duration_min))),
      dry_price: Math.max(0, Number(t.dry_price || 0)),
      dry_duration_min: Math.max(5, Math.round(Number(t.dry_duration_min))),
      is_active: true,
      sort_order: t.sort_order ?? idx + 1,
      updated_at: new Date().toISOString(),
    }));

    const { error: tierErr } = await supabase
      .from('laundry_machine_tiers')
      .upsert(tierRows, { onConflict: 'merchant_id,tier_code' });

    if (tierErr) {
      throw new Error(tierErr.message || 'บันทึกราคาและเวลาถังซักไม่สำเร็จ');
    }
    this.clearMemoryCache();
  }

  static async createLaundryOrder(payload: {
    customerId: number;
    customerName: string;
    customerPhone: string;
    pickupAddress: string;
    pickupLat: number;
    pickupLng: number;
    provider: PublicLaundryProvider;
    estimatedWeightKg: number;
    estimatedTier: LaundryMachineTier;
    serviceMode: LaundryServiceMode;
    detergentQty: number;
    softenerQty: number;
    basketPhotoUri: string;
    basketPhotoBase64?: string | null;
    pocketChecked: boolean;
    customerNote?: string;
  }): Promise<LaundryOrder> {
    if (!payload.pocketChecked) {
      throw new Error('กรุณายืนยันการตรวจกระเป๋าเสื้อและแยกผ้าสีตกก่อนส่งคำสั่งซัก');
    }
    if (!payload.basketPhotoUri && !payload.basketPhotoBase64) {
      throw new Error('กรุณาถ่ายรูปตะกร้าผ้าจริงให้ร้านและไรเดอร์ดูก่อนส่งคำสั่งซัก');
    }

    const uploadedBasketUrl = await uploadLaundryProofPhoto(
      payload.customerId,
      Date.now(),
      'basket',
      payload.basketPhotoUri,
      payload.basketPhotoBase64
    );

    const { data, error } = await supabase.rpc('fn_laundry_create_order', {
      p_merchant_id: payload.provider.user_id,
      p_customer_name: payload.customerName,
      p_customer_phone: payload.customerPhone,
      p_pickup_address: payload.pickupAddress,
      p_pickup_lat: payload.pickupLat,
      p_pickup_lng: payload.pickupLng,
      p_estimated_weight_kg: payload.estimatedWeightKg,
      p_estimated_tier_code: payload.estimatedTier.tier_code,
      p_service_mode: payload.serviceMode,
      p_detergent_qty: payload.detergentQty,
      p_softener_qty: payload.softenerQty,
      p_basket_photo_url: uploadedBasketUrl,
      p_pocket_checked: true,
      p_customer_note: payload.customerNote?.trim() || null,
    });

    if (error || !data) {
      throw new Error(error?.message || 'สร้างคำสั่งซัก-อบผ้าไม่สำเร็จ');
    }

    const created = data as LaundryOrder;

    // DB notification is already inserted inside fn_laundry_create_order; trigger local toast/sound only
    sendUserNotification(payload.provider.user_id, {
      type: 'order',
      title: `🧺 งานซัก-อบผ้าใหม่ ${created.order_no}`,
      body: `${payload.estimatedTier.label} (${payload.serviceMode === 'wash_dry_fold' ? 'ซัก-อบ-พับ 35฿' : 'ซัก-อบ 25฿'}) รับสุทธิ ฿${Number(created.merchant_payout).toFixed(2)}`,
      data: { laundryOrderId: created.id },
      skipDbInsert: true,
    }).catch(() => {});

    return created;
  }

  static async cancelLaundryOrder(orderId: number, reason?: string): Promise<LaundryOrder> {
    const { data, error } = await supabase.rpc('fn_laundry_cancel_order', {
      p_order_id: orderId,
      p_reason: reason?.trim() || null,
    });
    if (error || !data) {
      throw new Error(error?.message || 'ไม่สามารถยกเลิกคำสั่งซัก-อบผ้าได้');
    }
    return data as LaundryOrder;
  }

  static async getOrderById(id: number): Promise<LaundryOrder | null> {
    const { data, error } = await supabase
      .from('laundry_orders')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error || !data) return null;
    const [enriched] = await this.enrichLaundryOrdersParticipantMeta([data as LaundryOrder]);
    return enriched || (data as LaundryOrder);
  }

  static async listStatusLogs(laundryOrderId: number): Promise<LaundryStatusLog[]> {
    const { data, error } = await supabase
      .from('laundry_status_logs')
      .select('*')
      .eq('laundry_order_id', laundryOrderId)
      .order('created_at', { ascending: true });
    if (error || !Array.isArray(data)) return [];
    return data as LaundryStatusLog[];
  }

  static async listCustomerOrders(customerId: number): Promise<LaundryOrder[]> {
    const { data, error } = await supabase
      .from('laundry_orders')
      .select('*')
      .eq('customer_id', customerId)
      .order('created_at', { ascending: false })
      .limit(80);
    if (error || !Array.isArray(data)) return [];
    return this.enrichLaundryOrdersParticipantMeta(data as LaundryOrder[]);
  }

  static async listMerchantOrders(merchantId: number): Promise<LaundryOrder[]> {
    const { data, error } = await supabase
      .from('laundry_orders')
      .select('*')
      .eq('merchant_id', merchantId)
      .order('created_at', { ascending: false })
      .limit(80);
    if (error || !Array.isArray(data)) return [];
    return this.enrichLaundryOrdersParticipantMeta(data as LaundryOrder[]);
  }

  static async listOpenRiderLegJobs(): Promise<Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }>> {
    let rows: LaundryOrder[] = [];
    const rpcRes = await supabase.rpc('fn_laundry_open_rider_legs');
    if (!rpcRes.error && Array.isArray(rpcRes.data)) {
      rows = rpcRes.data as LaundryOrder[];
    } else {
      const { data, error } = await supabase
        .from('laundry_orders')
        .select('*')
        .or('leg1_status.eq.open,leg2_status.eq.open')
        .order('created_at', { ascending: false });
      if (error || !Array.isArray(data)) return [];
      rows = data as LaundryOrder[];
    }

    const enrichedRows = await this.enrichLaundryOrdersParticipantMeta(rows);
    const out: Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }> = [];
    for (const row of enrichedRows) {
      if (row.leg1_status === 'open' && !row.leg1_rider_id && row.status === 'pickup_in_progress') {
        out.push({ order: row, leg: 'leg1' });
      }
      if (row.leg2_status === 'open' && !row.leg2_rider_id && row.status === 'ready_for_return') {
        out.push({ order: row, leg: 'leg2' });
      }
    }
    return out;
  }

  static async listRiderActiveLegs(
    riderId: number
  ): Promise<Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }>> {
    const { data, error } = await supabase
      .from('laundry_orders')
      .select('*')
      .or(`leg1_rider_id.eq.${riderId},leg2_rider_id.eq.${riderId}`)
      .neq('status', 'completed')
      .neq('status', 'cancelled')
      .order('updated_at', { ascending: false });
    if (error || !Array.isArray(data)) return [];

    const enrichedRows = await this.enrichLaundryOrdersParticipantMeta(data as LaundryOrder[]);
    const out: Array<{ order: LaundryOrder; leg: 'leg1' | 'leg2' }> = [];
    for (const row of enrichedRows) {
      if (row.leg1_rider_id === riderId && ['assigned', 'picked_up'].includes(row.leg1_status)) {
        out.push({ order: row, leg: 'leg1' });
      }
      if (row.leg2_rider_id === riderId && ['assigned', 'picked_up'].includes(row.leg2_status)) {
        out.push({ order: row, leg: 'leg2' });
      }
    }
    return out;
  }

  static async merchantAcceptOrder(orderId: number, _merchantId: number): Promise<LaundryOrder> {
    const { data, error } = await supabase.rpc('fn_laundry_merchant_accept', {
      p_order_id: orderId,
    });
    if (error || !data) throw new Error(error?.message || 'ไม่สามารถกดรับงานซักได้');
    return data as LaundryOrder;
  }

  static async riderAcceptLeg(
    orderId: number,
    _riderId: number,
    leg: 'leg1' | 'leg2'
  ): Promise<LaundryOrder> {
    const { data, error } = await supabase.rpc('fn_laundry_rider_accept_leg', {
      p_order_id: orderId,
      p_leg: leg,
    });
    if (error || !data) {
      throw new Error(
        error?.message ||
          (leg === 'leg1'
            ? 'งานขาที่ 1 ถูกรับไปแล้วหรือไม่อยู่ในสถานะเปิดรับ'
            : 'งานขาที่ 2 ถูกรับไปแล้วหรือไม่อยู่ในสถานะพร้อมส่ง')
      );
    }
    return data as LaundryOrder;
  }

  static async riderCompleteLeg1Pickup(
    orderId: number,
    riderId: number,
    photoUri: string,
    photoBase64?: string | null
  ): Promise<LaundryOrder> {
    const photoUrl = await uploadLaundryProofPhoto(riderId, orderId, 'leg1_pickup', photoUri, photoBase64);
    const { data, error } = await supabase.rpc('fn_laundry_rider_leg1_pickup', {
      p_order_id: orderId,
      p_photo_url: photoUrl,
    });
    if (error || !data) throw new Error(error?.message || 'อัปโหลดรูปรับผ้าขา 1 ไม่สำเร็จ');
    return data as LaundryOrder;
  }

  static async riderCompleteLeg1Dropoff(
    orderId: number,
    riderId: number,
    photoUri: string,
    photoBase64?: string | null
  ): Promise<LaundryOrder> {
    const photoUrl = await uploadLaundryProofPhoto(riderId, orderId, 'leg1_dropoff', photoUri, photoBase64);
    const { data, error } = await supabase.rpc('fn_laundry_rider_leg1_dropoff', {
      p_order_id: orderId,
      p_photo_url: photoUrl,
    });
    if (error || !data) throw new Error(error?.message || 'ส่งมอบผ้าถึงจุดซักไม่สำเร็จ');
    return data as LaundryOrder;
  }

  static async merchantAdjustWeightAndPrice(
    orderId: number,
    _merchantId: number,
    params: {
      actualWeightKg: number;
      actualTier: LaundryMachineTier;
      extraManualFee?: number;
      note?: string;
    }
  ): Promise<LaundryOrder> {
    const { data, error } = await supabase.rpc('fn_laundry_merchant_adjust_weight_price', {
      p_order_id: orderId,
      p_actual_weight_kg: params.actualWeightKg,
      p_actual_tier_code: params.actualTier.tier_code,
      p_extra_manual_fee: Math.max(0, Number(params.extraManualFee || 0)),
      p_note: params.note?.trim() || null,
    });
    if (error || !data) {
      throw new Error(error?.message || 'แจ้งปรับน้ำหนัก/ราคาไม่สำเร็จ');
    }
    return data as LaundryOrder;
  }

  static async merchantConfirmActualDrumAndRequestQR(
    orderId: number,
    merchantId: number,
    params: {
      actualWeightKg: number;
      actualTier: LaundryMachineTier;
      extraManualFee?: number;
      note?: string;
    }
  ): Promise<LaundryOrder> {
    return this.merchantAdjustWeightAndPrice(orderId, merchantId, params);
  }

  static async remindCustomerPayment(orderId: number): Promise<void> {
    const { error } = await supabase.rpc('fn_laundry_remind_customer_payment', {
      p_order_id: orderId,
    });
    if (error) {
      throw new Error(error.message || 'ส่งแจ้งเตือนชำระเงินให้ลูกค้าไม่สำเร็จ');
    }
  }

  static async customerSubmitPromptPayPayment(
    orderId: number,
    customerId: number,
    slipUri?: string | null,
    slipBase64?: string | null,
    slipContentHash?: string | null
  ): Promise<{
    order: LaundryOrder;
    verifyMode: 'auto_approved' | 'pending_admin_review';
    isExtraDifference?: boolean;
  }> {
    const existing = await this.getOrderById(orderId);
    if (!existing || existing.customer_id !== customerId) {
      throw new Error('ไม่พบคำสั่งซัก-อบผ้าของคุณ');
    }
    if (!slipUri && !slipBase64) {
      throw new Error('กรุณาแนบรูปสลิปการโอน PromptPay ก่อนยืนยัน');
    }

    const isDiffPayment =
      existing.payment_status === 'paid' &&
      ['awaiting_qr', 'rejected'].includes(String(existing.extra_charge_status || 'none')) &&
      Number(existing.extra_charge_amount || 0) > 0;

    const targetOrderRef = isDiffPayment ? `${existing.order_no}-DIFF` : existing.order_no;
    const targetAmount = isDiffPayment
      ? Number(existing.extra_charge_amount || 0)
      : Number(existing.total_amount || 0);

    const uploaded = await StorageUploadService.uploadImageToBucket({
      bucket: 'payment-slips',
      path: `${customerId}/laundry_${orderId}/${isDiffPayment ? 'qr_diff_' : 'qr_'}${Date.now()}.jpg`,
      uri: slipUri || '',
      base64: slipBase64,
    });

    // Server-authoritative 5-layer SlipOK verification (throws immediately on confirmed fraud!)
    const verifyRes = await SlipAutoVerifyService.verifyStandaloneQrSlip({
      orderRef: targetOrderRef,
      serviceType: 'laundry',
      expectedAmount: targetAmount,
      slipUri: uploaded.path,
      slipContentHash: slipContentHash || `${customerId}:${targetOrderRef}:${uploaded.path}`,
      slipBase64: slipBase64 || null,
      placedAt: isDiffPayment
        ? existing.extra_charge_requested_at || existing.created_at
        : existing.qr_requested_at || existing.created_at,
    });

    const resolvedHexHash =
      (verifyRes.slipHash && /^[0-9a-f]{64}$/i.test(verifyRes.slipHash) ? verifyRes.slipHash : null) ||
      (slipContentHash && /^[0-9a-f]{64}$/i.test(slipContentHash) ? slipContentHash : null);

    const { data, error } = await supabase.rpc('fn_laundry_submit_payment_proof_v2', {
      p_order_id: orderId,
      p_slip_url: uploaded.path,
      p_slip_hash: resolvedHexHash,
      p_bank_trans_ref: verifyRes.transRef || null,
    });

    if (error || !data) throw new Error(error?.message || 'บันทึกการชำระ PromptPay QR ไม่สำเร็จ');

    const updated = data as LaundryOrder;
    const isAutoVerified = isDiffPayment
      ? updated.extra_charge_status === 'paid'
      : updated.payment_status === 'paid';

    return {
      order: updated,
      verifyMode: isAutoVerified ? 'auto_approved' : 'pending_admin_review',
      isExtraDifference: isDiffPayment,
    };
  }

  static async merchantSetWaitingMachine(orderId: number, _merchantId: number): Promise<LaundryOrder> {
    const { data, error } = await supabase.rpc('fn_laundry_merchant_stage', {
      p_order_id: orderId,
      p_action: 'waiting_machine',
    });
    if (error || !data) throw new Error(error?.message || 'อัปเดตสถานะรอเครื่องไม่สำเร็จ');
    return data as LaundryOrder;
  }

  static async merchantStartWashing(
    orderId: number,
    merchantId: number,
    loadPhotoUri: string,
    loadPhotoBase64?: string | null
  ): Promise<LaundryOrder> {
    const loadPhotoUrl = await uploadLaundryProofPhoto(
      merchantId,
      orderId,
      'washer_load',
      loadPhotoUri,
      loadPhotoBase64
    );
    const { data, error } = await supabase.rpc('fn_laundry_merchant_stage', {
      p_order_id: orderId,
      p_action: 'start_wash',
      p_photo_url: loadPhotoUrl,
    });
    if (error || !data) throw new Error(error?.message || 'ไม่สามารถเริ่มซักได้');
    return data as LaundryOrder;
  }

  static async merchantStartDrying(orderId: number, _merchantId: number): Promise<LaundryOrder> {
    const { data, error } = await supabase.rpc('fn_laundry_merchant_stage', {
      p_order_id: orderId,
      p_action: 'start_dry',
    });
    if (error || !data) throw new Error(error?.message || 'ไม่สามารถเปลี่ยนสถานะเป็นกำลังอบได้');
    return data as LaundryOrder;
  }

  static async merchantExtendDrying(
    orderId: number,
    _merchantId: number,
    extraMin: number = 10
  ): Promise<LaundryOrder> {
    const { data, error } = await supabase.rpc('fn_laundry_merchant_stage', {
      p_order_id: orderId,
      p_action: 'extend_dry',
      p_extra_min: extraMin,
    });
    if (error || !data) throw new Error(error?.message || 'ต่อเวลาอบผ้าไม่สำเร็จ');
    return data as LaundryOrder;
  }

  static async merchantMarkReadyForReturn(
    orderId: number,
    merchantId: number,
    readyPhotoUri: string,
    readyPhotoBase64?: string | null
  ): Promise<LaundryOrder> {
    const readyPhotoUrl = await uploadLaundryProofPhoto(
      merchantId,
      orderId,
      'washer_ready',
      readyPhotoUri,
      readyPhotoBase64
    );
    const { data, error } = await supabase.rpc('fn_laundry_merchant_stage', {
      p_order_id: orderId,
      p_action: 'ready_for_return',
      p_photo_url: readyPhotoUrl,
    });
    if (error || !data) throw new Error(error?.message || 'อัปเดตพร้อมส่งคืนไม่สำเร็จ');
    return data as LaundryOrder;
  }

  static async riderCompleteLeg2Delivery(
    orderId: number,
    riderId: number,
    deliveryPhotoUri: string,
    deliveryPhotoBase64?: string | null
  ): Promise<LaundryOrder> {
    const deliveryPhotoUrl = await uploadLaundryProofPhoto(
      riderId,
      orderId,
      'leg2_delivery',
      deliveryPhotoUri,
      deliveryPhotoBase64
    );
    const { data, error } = await supabase.rpc('fn_laundry_rider_leg2_deliver', {
      p_order_id: orderId,
      p_photo_url: deliveryPhotoUrl,
    });
    if (error || !data) throw new Error(error?.message || 'ปิดงานส่งผ้าคืนลูกค้าไม่สำเร็จ');

    const completed = data as LaundryOrder;
    sendUserNotification(Number(completed.customer_id), {
      type: 'order',
      title: `ส่งมอบผ้าสะอาดเรียบร้อยแล้ว ${completed.order_no}`,
      body: 'ไรเดอร์ถ่ายรูปส่งมอบผ้าเรียบร้อย ขอบคุณที่ใช้บริการซัก-อบผ้า DUMRI',
      data: { laundryOrderId: orderId },
    }).catch(() => {});

    return completed;
  }

  static async riderCancelLeg(
    orderId: number,
    leg: 'leg1' | 'leg2',
    reason: string
  ): Promise<LaundryOrder> {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      throw new Error('กรุณาระบุเหตุผลการยกเลิกขางานซัก-อบผ้า');
    }
    const { data, error } = await supabase.rpc('fn_laundry_rider_cancel_leg', {
      p_order_id: orderId,
      p_leg: leg,
      p_reason: cleanReason,
    });
    if (error || !data) {
      throw new Error(error?.message || 'ยกเลิกขางานซัก-อบผ้าไม่สำเร็จ');
    }
    return data as LaundryOrder;
  }

  static async adminListPendingPayments(): Promise<LaundryOrder[]> {
    const { data, error } = await supabase.rpc('fn_admin_list_pending_laundry_payments', {
      p_limit: 50,
    });
    if (error || !Array.isArray(data)) return [];
    return data as LaundryOrder[];
  }

  static async adminVerifyLaundryPayment(
    orderId: number,
    approve: boolean,
    note?: string
  ): Promise<LaundryOrder> {
    const { data, error } = await supabase.rpc('fn_admin_verify_laundry_payment', {
      p_order_id: orderId,
      p_approve: approve,
      p_note: note?.trim() || null,
    });
    if (error || !data) throw new Error(error?.message || 'ตรวจสอบสลิปซัก-อบผ้าไม่สำเร็จ');
    const updated = data as LaundryOrder;
    sendUserNotification(Number(updated.customer_id), {
      type: 'payment',
      title: approve ? `✅ ยืนยันสลิปซัก-อบผ้าแล้ว ${updated.order_no}` : `⚠️ สลิปซัก-อบผ้าไม่ผ่าน ${updated.order_no}`,
      body: approve
        ? 'แอดมินยืนยันยอดเรียบร้อย พาร์ทเนอร์กำลังนำผ้าเข้าเครื่อง'
        : updated.slip_reject_reason || 'กรุณาแนบสลิป PromptPay ที่ถูกต้องใหม่อีกครั้ง',
      data: { laundryOrderId: orderId },
    }).catch(() => {});
    if (approve) {
      sendUserNotification(Number(updated.merchant_id), {
        type: 'payment',
        title: `ลูกค้าชำระเงินแล้ว ${updated.order_no}`,
        body: `แอดมินยืนยันสลิป ฿${updated.total_amount} เรียบร้อย กดถ่ายรูปลงถังเริ่มซักได้เลย`,
        data: { laundryOrderId: orderId },
      }).catch(() => {});
    }
    return updated;
  }

  static subscribeLaundryOrders(
    callback: (order: LaundryOrder) => void,
    orderIdOrOpts?: number | SubscribeLaundryOrdersOptions
  ): () => void {
    const opts: SubscribeLaundryOrdersOptions =
      typeof orderIdOrOpts === 'number'
        ? { orderId: orderIdOrOpts }
        : orderIdOrOpts && typeof orderIdOrOpts === 'object'
        ? orderIdOrOpts
        : {};
    const validOrderId = Number.isFinite(Number(opts.orderId)) && Number(opts.orderId) > 0 ? Math.floor(Number(opts.orderId)) : 0;
    const validMerchantId = Number.isFinite(Number(opts.merchantId)) && Number(opts.merchantId) > 0 ? Math.floor(Number(opts.merchantId)) : 0;
    const validCustomerId = Number.isFinite(Number(opts.customerId)) && Number(opts.customerId) > 0 ? Math.floor(Number(opts.customerId)) : 0;
    const validRiderId = Number.isFinite(Number(opts.riderId)) && Number(opts.riderId) > 0 ? Math.floor(Number(opts.riderId)) : 0;
    const debounceMs = Number.isFinite(Number(opts.debounceMs)) && Number(opts.debounceMs) > 0 ? Math.floor(Number(opts.debounceMs)) : 0;

    const filter = validOrderId
      ? `id=eq.${validOrderId}`
      : validMerchantId
      ? `merchant_id=eq.${validMerchantId}`
      : validCustomerId
      ? `customer_id=eq.${validCustomerId}`
      : undefined;

    const channelName = validOrderId
      ? `laundry-order-${validOrderId}-${Date.now()}`
      : validMerchantId
      ? `laundry-merchant-${validMerchantId}-${Date.now()}`
      : validCustomerId
      ? `laundry-customer-${validCustomerId}-${Date.now()}`
      : validRiderId
      ? `laundry-rider-${validRiderId}-${Date.now()}`
      : `laundry-orders-all-${Date.now()}`;

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingOrder: LaundryOrder | null = null;

    const emit = (ord: LaundryOrder) => {
      if (debounceMs > 0) {
        pendingOrder = ord;
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          if (pendingOrder) {
            const toSend = pendingOrder;
            pendingOrder = null;
            callback(toSend);
          }
        }, debounceMs);
      } else {
        callback(ord);
      }
    };

    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'laundry_orders',
          ...(filter ? { filter } : {}),
        },
        (payload) => {
          const nextRow = payload.new && typeof payload.new === 'object' ? (payload.new as LaundryOrder) : null;
          const oldRow = payload.old && typeof payload.old === 'object' ? (payload.old as Partial<LaundryOrder>) : null;
          if (!nextRow) return;
          if (validRiderId && !opts.includeAvailableLegs) {
            const involvesRider =
              Number(nextRow.leg1_rider_id) === validRiderId ||
              Number(nextRow.leg2_rider_id) === validRiderId ||
              Number(oldRow?.leg1_rider_id) === validRiderId ||
              Number(oldRow?.leg2_rider_id) === validRiderId;
            if (!involvesRider) return;
          }
          emit(nextRow);
        }
      )
      .subscribe();

    return () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      pendingOrder = null;
      supabase.removeChannel(channel).catch(() => {});
    };
  }
}
