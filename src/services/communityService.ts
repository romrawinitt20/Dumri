import { supabase } from '../lib/supabase';
import { StorageUploadService } from './storageUploadService';
import type { CommunityCategoryId, CommunityProviderKind } from '../utils/communityServiceRules';

export interface CommunityProviderPublic {
  id: number;
  user_id: number;
  provider_kind: CommunityProviderKind;
  category: CommunityCategoryId | 'rescue_volunteer';
  sub_skills: string[];
  display_name: string;
  phone: string;
  bio: string;
  starting_rate_baht: number | null;
  rate_unit_label: string;
  base_address_text: string;
  base_lat: number;
  base_lng: number;
  availability_status: 'available' | 'busy';
  is_online: boolean;
  reused_rider_kyc: boolean;
  rating_avg: number;
  rating_count: number;
  completed_jobs_count: number;
  distance_meters: number;
}

export interface MyCommunityProviderProfile {
  id: number;
  user_id: number;
  provider_kind: CommunityProviderKind;
  category: CommunityCategoryId | 'rescue_volunteer';
  sub_skills: string[];
  display_name: string;
  phone: string;
  bio: string;
  starting_rate_baht: number | null;
  rate_unit_label: string;
  province_code: string;
  district_code: string;
  base_address_text: string;
  base_lat: number;
  base_lng: number;
  availability_status: 'available' | 'busy';
  is_online: boolean;
  verification_status: 'pending' | 'approved' | 'rejected' | 'banned_deposit_violation';
  reused_rider_kyc: boolean;
  id_card_photo_path: string | null;
  selfie_photo_path: string | null;
  training_cert_path: string | null;
  no_deposit_pledge_accepted: boolean;
  nominee_flagged: boolean;
  nominee_flag_note: string | null;
  rating_avg: number;
  rating_count: number;
  completed_jobs_count: number;
  rejection_reason: string | null;
}

export interface CommunityAgreementRecord {
  id: number;
  agreement_no: string;
  customer_id: number;
  provider_user_id: number;
  provider_id: number;
  category: string;
  is_emergency: boolean;
  scheduled_date: string | null;
  agreed_price_note: string;
  customer_address_text: string;
  customer_lat: number;
  customer_lng: number;
  platform_fee_baht: number;
  dumri_coin_eligible: boolean;
  status:
    | 'negotiating'
    | 'accepted_busy'
    | 'work_submitted'
    | 'reviewed'
    | 'cancelled'
    | 'no_show_reported'
    | 'disputed';
  provider_called_before_travel: boolean;
  before_photo_path: string | null;
  after_photo_path: string | null;
  customer_rating: number | null;
  customer_review: string | null;
  customer_reviewed_at: string | null;
  provider_rating: number | null;
  provider_review: string | null;
  provider_reviewed_at: string | null;
  deposit_violation_reported: boolean;
  accepted_at: string | null;
  work_submitted_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface CommunityAgreementMessage {
  id: number;
  agreement_id: number;
  sender_id: number;
  message_type: 'text' | 'photo' | 'agreement_card' | 'system_warning' | 'evidence_photo';
  body: string;
  media_path: string | null;
  created_at: string;
}

export interface AdminCommunityProviderRow {
  id: number;
  user_id: number;
  provider_kind: CommunityProviderKind;
  category: string;
  display_name: string;
  phone: string;
  base_address_text: string;
  province_code: string;
  district_code: string;
  starting_rate_baht: number | null;
  verification_status: 'pending' | 'approved' | 'rejected' | 'banned_deposit_violation';
  rejection_reason?: string | null;
  reused_rider_kyc: boolean;
  id_card_photo_path: string | null;
  selfie_photo_path: string | null;
  training_cert_path: string | null;
  no_deposit_pledge_accepted: boolean;
  nominee_flagged: boolean;
  nominee_flag_note: string | null;
  deposit_reports_count: number;
  created_at: string;
}

export const CommunityService = {
  async checkRiderVerifiedStatus(userId: number, nationalId?: string | null): Promise<boolean> {
    if (!userId) return false;
    try {
      const { data: rpcVerified, error: rpcErr } = await supabase.rpc(
        'fn_my_verified_rider_kyc_status',
        {
          p_national_id: nationalId?.trim() || null,
        }
      );
      if (!rpcErr && typeof rpcVerified === 'boolean') {
        return rpcVerified;
      }
    } catch {}
    const { data } = await supabase
      .from('rider_profiles')
      .select('is_verified')
      .eq('user_id', userId)
      .maybeSingle();
    return Boolean(data?.is_verified);
  },

  async getMyProviderProfile(userId: number): Promise<MyCommunityProviderProfile | null> {
    if (!userId) return null;
    const { data, error } = await supabase
      .from('community_providers')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as MyCommunityProviderProfile) || null;
  },

  async registerOrUpdateProvider(params: {
    providerKind: CommunityProviderKind;
    category: CommunityCategoryId | 'rescue_volunteer';
    subSkills: string[];
    displayName: string;
    phone: string;
    bio: string;
    startingRateBaht: number | null;
    rateUnitLabel: string;
    provinceCode: string;
    districtCode: string;
    baseAddressText: string;
    baseLat: number;
    baseLng: number;
    nationalId?: string | null;
    idCardPhotoPath?: string | null;
    selfiePhotoPath?: string | null;
    trainingCertPath?: string | null;
    noDepositPledgeAccepted: boolean;
  }) {
    const { data, error } = await supabase.rpc('fn_community_register_or_update_provider', {
      p_provider_kind: params.providerKind,
      p_category: params.category,
      p_sub_skills: params.subSkills,
      p_display_name: params.displayName,
      p_phone: params.phone,
      p_bio: params.bio,
      p_starting_rate_baht: params.startingRateBaht,
      p_rate_unit_label: params.rateUnitLabel || 'งาน',
      p_province_code: params.provinceCode || '',
      p_district_code: params.districtCode || '',
      p_base_address_text: params.baseAddressText || '',
      p_base_lat: params.baseLat,
      p_base_lng: params.baseLng,
      p_national_id: params.nationalId || null,
      p_id_card_photo_path: params.idCardPhotoPath || null,
      p_selfie_photo_path: params.selfiePhotoPath || null,
      p_training_cert_path: params.trainingCertPath || null,
      p_no_deposit_pledge_accepted: params.noDepositPledgeAccepted,
    });
    if (error) throw new Error(error.message);
    return data as {
      provider_id: number;
      verification_status: string;
      reused_rider_kyc: boolean;
      nominee_flagged: boolean;
    };
  },

  async uploadProviderKycPhoto(
    userId: number,
    kind: 'id_card' | 'selfie' | 'training_cert',
    uri: string,
    base64?: string | null
  ): Promise<string> {
    const bucket = kind === 'id_card' ? 'kyc-documents' : 'community-sos-media';
    const path = `${userId}/community_${kind}_${Date.now()}.jpg`;
    const uploaded = await StorageUploadService.uploadImageToBucket({
      bucket,
      path,
      uri,
      base64,
    });
    return uploaded.path;
  },

  async uploadAgreementPhoto(
    userId: number,
    agreementId: number,
    tag: string,
    uri: string,
    base64?: string | null
  ): Promise<string> {
    const path = `${userId}/agreement_${agreementId}_${tag}_${Date.now()}.jpg`;
    const uploaded = await StorageUploadService.uploadImageToBucket({
      bucket: 'community-sos-media',
      path,
      uri,
      base64,
    });
    return uploaded.path;
  },

  async getSignedMediaUrl(
    bucket: 'kyc-documents' | 'community-sos-media',
    path?: string | null,
    expectedOwnerIds?: ReadonlyArray<number>
  ): Promise<string | null> {
    const clean = String(path || '').trim();
    if (!clean || clean.includes('..') || /^https?:\/\//i.test(clean)) return null;
    const normalizedRel = clean.replace(/^\/+/, '');
    if (!normalizedRel || normalizedRel.includes('..')) return null;
    if (Array.isArray(expectedOwnerIds) && expectedOwnerIds.length > 0) {
      const allowedSet = new Set(
        expectedOwnerIds
          .map((id) => Number(id))
          .filter((n) => Number.isFinite(n) && n > 0)
          .map((n) => String(n))
      );
      const firstSeg = normalizedRel.split('/')[0];
      if (allowedSet.size > 0 && !allowedSet.has(firstSeg)) {
        return null;
      }
    }
    return await StorageUploadService.getSignedOrPublicUrl(bucket, normalizedRel, 3600);
  },

  async toggleOnline(isOnline: boolean): Promise<{ is_online: boolean; availability_status: 'available' | 'busy' }> {
    const { data, error } = await supabase.rpc('fn_community_toggle_online', {
      p_is_online: isOnline,
    });
    if (error) throw new Error(error.message);
    return data as { is_online: boolean; availability_status: 'available' | 'busy' };
  },

  async searchProviders(params: {
    lat: number;
    lng: number;
    category?: string;
    emergency?: boolean;
    radiusMeters?: number;
    searchText?: string;
    provinceCode?: string;
    districtCode?: string;
  }): Promise<CommunityProviderPublic[]> {
    const { data, error } = await supabase.rpc('fn_community_search_providers', {
      p_lat: params.lat,
      p_lng: params.lng,
      p_category: params.category || 'all',
      p_emergency: Boolean(params.emergency),
      p_radius_m: params.radiusMeters ?? 15_000,
      p_search_text: params.searchText || '',
      p_province_code: params.provinceCode || null,
      p_district_code: params.districtCode || null,
    });
    if (error) throw new Error(error.message);
    return Array.isArray(data) ? (data as CommunityProviderPublic[]) : [];
  },

  async listMyAgreements(userId: number): Promise<CommunityAgreementRecord[]> {
    if (!userId) return [];
    const { data, error } = await supabase
      .from('community_job_agreements')
      .select('*')
      .or(`customer_id.eq.${userId},provider_user_id.eq.${userId}`)
      .order('updated_at', { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return Array.isArray(data) ? (data as CommunityAgreementRecord[]) : [];
  },

  async createAgreement(params: {
    providerUserId: number;
    category: string;
    isEmergency: boolean;
    scheduledDate?: string | null;
    agreedPriceNote: string;
    customerAddressText: string;
    customerLat: number;
    customerLng: number;
    initialMessage?: string | null;
  }): Promise<{ agreement_id: number; agreement_no: string; platform_fee_baht: number }> {
    const { data, error } = await supabase.rpc('fn_community_create_agreement', {
      p_provider_user_id: params.providerUserId,
      p_category: params.category,
      p_is_emergency: params.isEmergency,
      p_scheduled_date: params.scheduledDate || null,
      p_agreed_price_note: params.agreedPriceNote || '',
      p_customer_address_text: params.customerAddressText || '',
      p_customer_lat: params.customerLat,
      p_customer_lng: params.customerLng,
      p_initial_message: params.initialMessage || null,
    });
    if (error) throw new Error(error.message);
    return data as { agreement_id: number; agreement_no: string; platform_fee_baht: number };
  },

  async getAgreementDetail(agreementId: number): Promise<{
    agreement: CommunityAgreementRecord;
    customer: { id: number; full_name: string; phone: string };
    provider: {
      id: number;
      user_id: number;
      display_name: string;
      phone: string;
      category: string;
      starting_rate_baht: number | null;
      rate_unit_label: string;
      availability_status: 'available' | 'busy';
      rating_avg: number;
    };
  }> {
    const { data, error } = await supabase.rpc('fn_community_get_agreement_detail', {
      p_agreement_id: agreementId,
    });
    if (error) throw new Error(error.message);
    return data as any;
  },

  async listMessages(agreementId: number): Promise<CommunityAgreementMessage[]> {
    const { data, error } = await supabase
      .from('community_agreement_messages')
      .select('*')
      .eq('agreement_id', agreementId)
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);
    return Array.isArray(data) ? (data as CommunityAgreementMessage[]) : [];
  },

  async sendMessage(params: {
    agreementId: number;
    senderId: number;
    messageType: 'text' | 'photo' | 'agreement_card' | 'evidence_photo';
    body: string;
    mediaPath?: string | null;
  }) {
    const { error } = await supabase.from('community_agreement_messages').insert({
      agreement_id: params.agreementId,
      sender_id: params.senderId,
      message_type: params.messageType,
      body: params.body,
      media_path: params.mediaPath || null,
    });
    if (error) throw new Error(error.message);
  },

  async acceptJob(params: {
    agreementId: number;
    agreedPriceNote?: string;
    calledBeforeTravel: boolean;
  }) {
    const { data, error } = await supabase.rpc('fn_community_provider_accept_job', {
      p_agreement_id: params.agreementId,
      p_agreed_price_note: params.agreedPriceNote || null,
      p_called_before_travel: params.calledBeforeTravel,
    });
    if (error) throw new Error(error.message);
    return data;
  },

  async submitWorkProof(params: {
    agreementId: number;
    beforePhotoPath?: string | null;
    afterPhotoPath?: string | null;
    calledBeforeTravel?: boolean;
  }) {
    const { data, error } = await supabase.rpc('fn_community_provider_submit_work', {
      p_agreement_id: params.agreementId,
      p_before_photo_path: params.beforePhotoPath || null,
      p_after_photo_path: params.afterPhotoPath || null,
      p_called_before_travel: params.calledBeforeTravel ?? true,
    });
    if (error) throw new Error(error.message);
    return data;
  },

  async submitBlindReview(agreementId: number, rating: number, review: string) {
    const { data, error } = await supabase.rpc('fn_community_submit_blind_review', {
      p_agreement_id: agreementId,
      p_rating: rating,
      p_review: review || '',
    });
    if (error) throw new Error(error.message);
    return data as { ok: boolean; provider_released_available: boolean };
  },

  async reportCustomerNoShow(params: {
    agreementId: number;
    providerLat: number;
    providerLng: number;
    calledBeforeTravel: boolean;
    notes?: string;
  }) {
    const { data, error } = await supabase.rpc('fn_community_report_customer_no_show', {
      p_agreement_id: params.agreementId,
      p_provider_lat: params.providerLat,
      p_provider_lng: params.providerLng,
      p_called_before_travel: params.calledBeforeTravel,
      p_notes: params.notes || '',
    });
    if (error) throw new Error(error.message);
    return data as { strike_count: number; banned_3_months: boolean; distance_meters: number };
  },

  async reportDepositViolation(agreementId: number, note?: string) {
    const { data, error } = await supabase.rpc('fn_community_report_deposit_violation', {
      p_agreement_id: agreementId,
      p_note: note || 'ผู้ให้บริการเรียกเก็บเงินมัดจำล่วงหน้า (ฝ่าฝืนกฎข้อ 24)',
    });
    if (error) throw new Error(error.message);
    return data;
  },

  async cancelAgreement(agreementId: number, reason?: string) {
    const { data, error } = await supabase.rpc('fn_community_cancel_agreement', {
      p_agreement_id: agreementId,
      p_reason: reason || 'ยกเลิกข้อตกลงงานบริการชุมชน',
    });
    if (error) throw new Error(error.message);
    return data as {
      ok: boolean;
      status: string;
      late_strike: boolean;
      strike_count: number;
      banned_3_months: boolean;
    };
  },

  async releaseCompletedBusy(agreementId: number) {
    const { data, error } = await supabase.rpc('fn_community_release_completed_busy', {
      p_agreement_id: agreementId,
    });
    if (error) throw new Error(error.message);
    return data as { ok: boolean; availability_status: 'available' | 'busy' };
  },

  // --- DUMRI BACK Admin Oversight ---
  async adminListProviders(statusFilter: string = 'all'): Promise<AdminCommunityProviderRow[]> {
    const { data, error } = await supabase.rpc('fn_admin_list_community_providers', {
      p_status: statusFilter === 'all' ? null : statusFilter,
    });
    if (error) throw new Error(error.message);
    return Array.isArray(data) ? (data as AdminCommunityProviderRow[]) : [];
  },

  /** Rule 16A: Approving clears id_card_photo_path in Postgres and physically deletes the ID card photo from storage. */
  async adminReviewProvider(
    providerId: number,
    decision: 'approve' | 'reject' | 'ban_deposit',
    reason = ''
  ): Promise<{ ok: boolean; deletedPhotoPath: string | null }> {
    const { data, error } = await supabase.rpc('fn_admin_review_community_provider', {
      p_provider_id: providerId,
      p_decision: decision,
      p_reason: reason || '',
    });
    if (error) throw new Error(error.message);

    const oldIdPath = (data as any)?.deleted_id_card_photo_path;
    const oldSelfiePath = (data as any)?.deleted_selfie_photo_path;
    const toRemove = [oldIdPath, oldSelfiePath].filter(
      (p): p is string => typeof p === 'string' && p.trim().length > 0
    );
    if (toRemove.length > 0) {
      await StorageUploadService.purgeKycStoragePaths(toRemove).catch((err) => {
        console.warn('Rule 16A storage delete warning:', err?.message);
      });
    }
    return { ok: true, deletedPhotoPath: oldIdPath || oldSelfiePath || null };
  },
};
