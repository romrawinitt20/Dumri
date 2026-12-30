import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Image,
  Switch,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { pickImageWithSourceChoice } from '../../src/utils/imagePickerHelper';
import { IMAGE_UPLOAD_SPECS } from '../../src/utils/imageCompression';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { useAuth, type OAuthProviderKey } from '../../src/context/AuthContext';
import { getFreshDeviceGps, reverseGeocodeThai } from '../../src/utils/userLocation';
import { showAlert } from '../../src/utils/alert';
import { TabIcon } from '../../src/components/TabIcon';
import { BankLogo } from '../../src/components/BankLogo';
import { BankSelectDropdown } from '../../src/components/BankSelectDropdown';
import { CompactSelectDropdown } from '../../src/components/CompactSelectDropdown';
import { PrepTimeSelectDropdown } from '../../src/components/PrepTimeSelectDropdown';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { CustomerGoogleMapPinPicker } from '../../src/components/CustomerGoogleMapPinPicker';
import {
  formatResolvedThaiAreaLabel,
  resolveGeographyFromInput,
} from '../../src/constants/thaiGeography';
import { PartnerHelpGuideModal } from '../../src/components/PartnerHelpGuideModal';
import { getSignupClaimHighlights } from '../../src/constants/partnerHelpGuide';
import { MerchantRegistrationService } from '../../src/services/merchantRegistrationService';
import { StorageUploadService } from '../../src/services/storageUploadService';
import { isMaskedNationalId } from '../../src/utils/kycStoragePath';
import { LaundryService } from '../../src/services/laundryService';
import {
  DEFAULT_LAUNDRY_TIERS,
  type LaundryMachineTier,
  type LaundryProviderMode,
} from '../../src/utils/laundryPricing';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { isRoleAllowedInCurrentApp } from '../../src/config/appVariant';
import {
  cleanThaiTaxIdDigits,
  formatThaiTaxId,
  isValidThaiTaxId,
  sanitizeVatRate,
  validateMerchantVatConfig,
  type VatMode,
} from '../../src/utils/vat';

import {
  PARTNER_STORE_CATEGORIES,
  buildStoreCategoryDropdownOptions,
} from '../../src/constants/storeCategories';

const PREP_TIMES = [10, 15, 20, 25, 30];

export interface BankOption {
  id: string;
  name: string;
  shortName: string;
}

const BANK_OPTIONS: BankOption[] = [
  { id: 'KBANK', name: 'กสิกรไทย (KBANK)', shortName: 'กสิกร' },
  { id: 'SCB', name: 'ไทยพาณิชย์ (SCB)', shortName: 'ไทยพาณิชย์' },
  { id: 'KTB', name: 'กรุงไทย (KTB)', shortName: 'กรุงไทย' },
  { id: 'BBL', name: 'กรุงเทพ (BBL)', shortName: 'กรุงเทพ' },
  { id: 'BAY', name: 'กรุงศรีอยุธยา (BAY)', shortName: 'กรุงศรี' },
  { id: 'TTB', name: 'ทีเอ็มบีธนชาต (TTB)', shortName: 'ทีทีบี ทหารไทย ธนชาต' },
  { id: 'GSB', name: 'ออมสิน (GSB)', shortName: 'ออมสิน' },
  { id: 'BAAC', name: 'ธ.ก.ส. (BAAC)', shortName: 'ธกส เพื่อการเกษตรและสหกรณ์การเกษตร' },
  { id: 'GHB', name: 'ธอส. (GHB)', shortName: 'ธอส อาคารสงเคราะห์' },
  { id: 'UOB', name: 'ยูโอบี (UOB)', shortName: 'ยูโอบี' },
  { id: 'CIMBT', name: 'ซีไอเอ็มบี ไทย (CIMBT)', shortName: 'ซีไอเอ็มบี' },
  { id: 'KKP', name: 'เกียรตินาคินภัทร (KKP)', shortName: 'เกียรตินาคิน' },
  { id: 'IBANK', name: 'อิสลามแห่งประเทศไทย (iBank)', shortName: 'อิสลาม' },
  { id: 'PROMPTPAY', name: 'พร้อมเพย์ (PromptPay)', shortName: 'พร้อมเพย์' },
];

export default function MerchantRegisterScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string | string[] }>();
  const rawMode = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const {
    profile,
    session,
    refreshProfile,
    registerCustomUser,
    signInWithOAuthProvider,
    signInWithApple,
    canShowAppleAuth,
    canShowGoogleAuth,
  } = useAuth();
  const sheetBottomPad = useSafeSheetPadding(18);
  const hasAutoCapturedGpsRef = useRef(false);

  useEffect(() => {
    if (!isRoleAllowedInCurrentApp('merchant')) {
      router.replace('/(auth)/login');
    }
  }, [router]);

  const isOAuthLinked = Boolean(
    session?.access_token &&
      !session.access_token.startsWith('token-') &&
      profile &&
      profile.id > 0 &&
      profile.role === 'merchant'
  );
  const [oauthConnecting, setOauthConnecting] = useState<OAuthProviderKey | 'apple' | null>(null);

  // Section 1: Account & Owner Info
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [idCardPhoto, setIdCardPhoto] = useState<string | null>(null);
  const [passbookPhoto, setPassbookPhoto] = useState<string | null>(null);

  // Pre-fill owner name, email & real phone from current profile (supports multi-role registration with same phone!)
  // Note: NEVER auto-fill bankAccountName with applicant name (bank holder may be a different person)
  useEffect(() => {
    if (!profile) return;
    if (profile.full_name) {
      setFullName((curr) => curr || profile.full_name);
    }
    if (profile.email) {
      setEmail((curr) => curr || profile.email || '');
    }
    if (profile.phone && /^[0-9]{9,15}$/.test(profile.phone)) {
      setPhone((curr) => curr || profile.phone);
    }
  }, [profile]);

  const handleConnectSocialAccount = async (provider: OAuthProviderKey) => {
    if (loading || oauthConnecting) return;
    const providerLabel = 'Google';
    setOauthConnecting(provider);
    try {
      await AsyncStorage.setItem('dumri_oauth_return_route', '/(auth)/merchant-register');
      await signInWithOAuthProvider(provider, 'merchant');
    } catch (err: any) {
      showAlert(
        `เชื่อมต่อบัญชี ${providerLabel}`,
        err?.message || `ไม่สามารถเชื่อมต่อบัญชี ${providerLabel} ได้ในขณะนี้`
      );
    } finally {
      await AsyncStorage.removeItem('dumri_oauth_return_route').catch(() => {});
      setOauthConnecting(null);
    }
  };

  const handleConnectAppleAccount = async () => {
    if (loading || oauthConnecting) return;
    setOauthConnecting('apple');
    try {
      await AsyncStorage.setItem('dumri_oauth_return_route', '/(auth)/merchant-register');
      await signInWithApple('merchant');
    } catch (err: any) {
      showAlert(
        'เชื่อมต่อบัญชี Apple',
        err?.message || 'ไม่สามารถเชื่อมต่อบัญชี Apple ID ได้ในขณะนี้'
      );
    } finally {
      await AsyncStorage.removeItem('dumri_oauth_return_route').catch(() => {});
      setOauthConnecting(null);
    }
  };

  // Section 0 & 2: Explicit Partner Type Choice (Food Store vs Laundry Shop)
  const [businessType, setBusinessType] = useState<'food' | 'laundry' | null>(null);
  const [laundryProviderMode, setLaundryProviderMode] = useState<LaundryProviderMode>('open_self_service');
  const [detergentSachetPrice, setDetergentSachetPrice] = useState('5');
  const [softenerSachetPrice, setSoftenerSachetPrice] = useState('5');
  const [laundrySupportsFold, setLaundrySupportsFold] = useState(true);
  const [laundryTiers, setLaundryTiers] = useState<LaundryMachineTier[]>(() =>
    DEFAULT_LAUNDRY_TIERS.map((t) => ({ ...t }))
  );
  const [spotLockInfo, setSpotLockInfo] = useState<{ locked: boolean; spotName?: string | null }>({
    locked: false,
  });
  const [shopName, setShopName] = useState('');
  const [category, setCategory] = useState(PARTNER_STORE_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [prepTimeMin, setPrepTimeMin] = useState(10);

  // Section 3: Location & Coordinates & Storefront Photo (Start empty — zero hardcoded district presets)
  const [addressText, setAddressText] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [fetchingGps, setFetchingGps] = useState(false);
  const [initialGpsReady, setInitialGpsReady] = useState(false);
  const [isPinConfirmed, setIsPinConfirmed] = useState(false);
  const [storefrontPhoto, setStorefrontPhoto] = useState<string>('');
  const [mapSyncVersion, setMapSyncVersion] = useState(0);
  const [mapTouchActive, setMapTouchActive] = useState(false);
  const [fullMapVisible, setFullMapVisible] = useState(false);
  const [pinnedResolvedAddress, setPinnedResolvedAddress] = useState('');
  const hasUserTypedAddressRef = useRef(false);
  const hasCoordinatesRef = useRef(false);
  const pinGeocodeSeqRef = useRef(0);

  const INITIAL_MAP_CENTER_LAT = 16.4322;
  const INITIAL_MAP_CENTER_LNG = 103.2586;
  const parsedLatVal = parseFloat(lat);
  const parsedLngVal = parseFloat(lng);
  const hasValidCoords =
    Number.isFinite(parsedLatVal) &&
    Number.isFinite(parsedLngVal) &&
    (parsedLatVal !== 0 || parsedLngVal !== 0) &&
    Math.abs(parsedLatVal) <= 90 &&
    Math.abs(parsedLngVal) <= 180;
  const parsedLat = hasValidCoords ? parsedLatVal : INITIAL_MAP_CENTER_LAT;
  const parsedLng = hasValidCoords ? parsedLngVal : INITIAL_MAP_CENTER_LNG;

  const isCoordOnlyText = (txt?: string | null) =>
    /^\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\s*$/.test(String(txt || '').trim()) ||
    /^ตำแหน่ง GPS\s*\(/i.test(String(txt || '').trim());

  const resolvedPinAreaLabel = hasValidCoords
    ? formatResolvedThaiAreaLabel({
        lat: parsedLatVal,
        lng: parsedLngVal,
        address: pinnedResolvedAddress || (!hasUserTypedAddressRef.current ? addressText : null),
      })
    : '';

  const applyPinnedCoordinates = (
    nextLat: number,
    nextLng: number,
    addrCandidate?: string,
    options?: { forceSyncMap?: boolean; markConfirmed?: boolean }
  ) => {
    hasCoordinatesRef.current = true;
    const fixedLat = nextLat.toFixed(6);
    const fixedLng = nextLng.toFixed(6);
    setLat(fixedLat);
    setLng(fixedLng);
    if (options?.forceSyncMap) {
      setMapSyncVersion((v) => v + 1);
    }
    if (typeof options?.markConfirmed === 'boolean') {
      setIsPinConfirmed(options.markConfirmed);
    }

    const cleanCandidate =
      addrCandidate && !isCoordOnlyText(addrCandidate) ? addrCandidate.trim() : '';
    if (cleanCandidate) {
      setPinnedResolvedAddress(cleanCandidate);
      if (!hasUserTypedAddressRef.current || !addressText.trim()) {
        setAddressText(cleanCandidate);
      }
    }

    const seq = ++pinGeocodeSeqRef.current;
    reverseGeocodeThai(nextLat, nextLng)
      .then((nativeOrOsmAddr) => {
        if (seq !== pinGeocodeSeqRef.current) return;
        const cleanGeo =
          nativeOrOsmAddr && !isCoordOnlyText(nativeOrOsmAddr) ? nativeOrOsmAddr.trim() : '';
        if (!cleanGeo) return;
        // Prefer richer administrative string (with Tambon/Amphoe/Province)
        setPinnedResolvedAddress((prev) => {
          if (!prev) return cleanGeo;
          if (cleanCandidate && !cleanGeo.includes(cleanCandidate) && cleanCandidate.length < 36) {
            return `${cleanCandidate}, ${cleanGeo}`;
          }
          return cleanGeo.length >= prev.length ? cleanGeo : prev;
        });
        if (!hasUserTypedAddressRef.current) {
          setAddressText((prev) => {
            if (!prev.trim() || isCoordOnlyText(prev)) return cleanGeo;
            if (cleanCandidate && !cleanGeo.includes(cleanCandidate) && cleanCandidate.length < 36) {
              return `${cleanCandidate}, ${cleanGeo}`;
            }
            return cleanGeo;
          });
        }
      })
      .catch(() => {});
  };

  // Section 4: Bank Account for Payouts
  const [selectedBank, setSelectedBank] = useState(BANK_OPTIONS[0].name);
  const [bankSearch, setBankSearch] = useState('');
  const [bankAccount, setBankAccount] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');

  const filteredBanks = BANK_OPTIONS.filter((b) => {
    if (!bankSearch.trim()) return true;
    const query = bankSearch.toLowerCase().trim();
    return (
      b.name.toLowerCase().includes(query) ||
      b.id.toLowerCase().includes(query) ||
      b.shortName.toLowerCase().includes(query)
    );
  });

  // Optional Section: VAT & Thai Tax ID (100% optional for standard non-VAT shops)
  const [vatEnabled, setVatEnabled] = useState(false);
  const [vatRate, setVatRate] = useState('7');
  const [vatMode, setVatMode] = useState<VatMode>('exclusive');
  const [taxId, setTaxId] = useState('');
  const [taxRegisteredName, setTaxRegisteredName] = useState('');
  const [taxBranchCode, setTaxBranchCode] = useState('สำนักงานใหญ่');
  const [confirmedPorPor20, setConfirmedPorPor20] = useState(false);

  // Section 5: Tiered GP Contract Agreement
  const [agreedGpTier, setAgreedGpTier] = useState(false);
  const [helpGuideVisible, setHelpGuideVisible] = useState(false);

  const [loading, setLoading] = useState(false);
  const isSubmittingRegRef = useRef(false);
  const [revisionReason, setRevisionReason] = useState<string | null>(null);
  const isEditMode = rawMode === 'edit' || Boolean(revisionReason);
  const prefilledMerchantRef = useRef(false);

  // Prefill existing merchant application data + admin revision reason when returning from pending-approval.tsx
  useEffect(() => {
    if (!isOAuthLinked || !profile?.id || prefilledMerchantRef.current) return;
    prefilledMerchantRef.current = true;
    let active = true;
    (async () => {
      try {
        const [{ data: statusData }, { data: mpRow }, { data: tierRows }] = await Promise.all([
          supabase.rpc('fn_my_application_status'),
          supabase
            .from('merchant_profiles')
            .select(
              'shop_name, category, description, address_text, lat, lng, prep_time_min, bank_name, bank_account, bank_account_name, national_id, storefront_image_url, cover_url, id_card_photo_url, passbook_photo_url, business_type, laundry_provider_mode, detergent_sachet_price, softener_sachet_price, laundry_supports_fold, vat_enabled, vat_rate, vat_mode, tax_id, tax_registered_name, tax_branch_code'
            )
            .eq('user_id', profile.id)
            .maybeSingle(),
          supabase
            .from('laundry_machine_tiers')
            .select('*')
            .eq('merchant_id', profile.id)
            .eq('is_active', true)
            .order('sort_order', { ascending: true }),
        ]);
        if (!active) return;
        const stRow = Array.isArray(statusData) ? statusData[0] : statusData;
        const hasRevisionRequest = Boolean(stRow?.application_revision_reason);
        if (stRow?.application_revision_reason) {
          setRevisionReason(String(stRow.application_revision_reason));
        }
        if (Array.isArray(tierRows) && tierRows.length > 0) {
          setLaundryTiers(
            tierRows.map((t: any, idx: number) => ({
              id: Number(t.id),
              merchant_id: Number(t.merchant_id),
              tier_code: String(t.tier_code),
              label: String(t.label),
              max_weight_kg: Number(t.max_weight_kg || 14),
              wash_price: Number(t.wash_price || 40),
              wash_duration_min: Number(t.wash_duration_min || 30),
              dry_price: Number(t.dry_price || 30),
              dry_duration_min: Number(t.dry_duration_min || 30),
              sort_order: Number(t.sort_order ?? idx + 1),
            }))
          );
        }
        if (mpRow) {
          const isPlaceholderRow =
            !mpRow.address_text ||
            String(mpRow.address_text).trim() === '' ||
            String(mpRow.address_text).trim() === 'รอระบุที่อยู่ร้าน';
          if (!isPlaceholderRow || hasRevisionRequest) {
            const bType =
              mpRow.business_type === 'laundry' || mpRow.category === 'บริการรับซัก-อบผ้า'
                ? 'laundry'
                : 'food';
            setBusinessType((prev) => prev || bType);
            if (mpRow.shop_name) setShopName((prev) => prev || String(mpRow.shop_name));
            if (mpRow.category) setCategory((prev) => prev || String(mpRow.category));
            if (mpRow.description) setDescription((prev) => prev || String(mpRow.description));
          }
          if (mpRow.laundry_provider_mode === 'owner_managed' || mpRow.laundry_provider_mode === 'open_self_service') {
            setLaundryProviderMode(mpRow.laundry_provider_mode);
          }
          if (mpRow.detergent_sachet_price != null) {
            setDetergentSachetPrice(String(mpRow.detergent_sachet_price));
          }
          if (mpRow.softener_sachet_price != null) {
            setSoftenerSachetPrice(String(mpRow.softener_sachet_price));
          }
          if (typeof mpRow.laundry_supports_fold === 'boolean') {
            setLaundrySupportsFold(mpRow.laundry_supports_fold);
          }
          if (Number(mpRow.prep_time_min) > 0) setPrepTimeMin(Number(mpRow.prep_time_min));

          const savedLat = Number(mpRow.lat);
          const savedLng = Number(mpRow.lng);
          const hasNonZeroSavedCoords =
            Number.isFinite(savedLat) &&
            Number.isFinite(savedLng) &&
            (savedLat !== 0 || savedLng !== 0);

          let hasProvinceMismatch = false;
          if (!isPlaceholderRow && hasNonZeroSavedCoords) {
            const addrOnlyGeo = resolveGeographyFromInput({ address: String(mpRow.address_text) });
            const coordOnlyGeo = resolveGeographyFromInput({ lat: savedLat, lng: savedLng });
            const addrHasExplicitPlace =
              /จ\.|จังหวัด|อ\.|อำเภอ/.test(String(mpRow.address_text));
            if (
              addrHasExplicitPlace &&
              addrOnlyGeo.province_code &&
              coordOnlyGeo.province_code &&
              addrOnlyGeo.province_code !== coordOnlyGeo.province_code
            ) {
              hasProvinceMismatch = true;
            }
          }

          if (!isPlaceholderRow && mpRow.address_text) {
            hasUserTypedAddressRef.current = true;
            setAddressText((prev) => prev || String(mpRow.address_text));
            setPinnedResolvedAddress((prev) => prev || String(mpRow.address_text));
          }

          // ONLY restore saved DB coordinates on genuine submitted/revision profiles without province mismatch!
          // Never load placeholder shell coords or stale Tha Khantho coords on a fresh application!
          if (!isPlaceholderRow && hasNonZeroSavedCoords && !hasProvinceMismatch && hasRevisionRequest) {
            hasCoordinatesRef.current = true;
            setLat(String(savedLat));
            setLng(String(savedLng));
            setIsPinConfirmed(true);
            setInitialGpsReady(true);
            setMapSyncVersion((v) => v + 1);
          } else {
            getFreshDeviceGps()
              .then((fresh) => {
                if (!active || !fresh?.coords) return;
                applyPinnedCoordinates(fresh.coords.lat, fresh.coords.lng, fresh.locationName, {
                  forceSyncMap: true,
                  markConfirmed: false,
                });
              })
              .catch(() => {})
              .finally(() => {
                if (active) setInitialGpsReady(true);
              });
          }
          if (mpRow.bank_name) setSelectedBank(String(mpRow.bank_name));
          if (mpRow.bank_account) setBankAccount((prev) => prev || String(mpRow.bank_account));
          if (mpRow.bank_account_name) setBankAccountName((prev) => prev || String(mpRow.bank_account_name));
          if (mpRow.national_id) setNationalId((prev) => prev || String(mpRow.national_id));
          if (mpRow.vat_enabled) {
            setVatEnabled(true);
            if (mpRow.vat_rate !== null && mpRow.vat_rate !== undefined) setVatRate(String(mpRow.vat_rate));
            if (mpRow.vat_mode === 'inclusive' || mpRow.vat_mode === 'exclusive') setVatMode(mpRow.vat_mode);
            if (mpRow.tax_id) setTaxId(String(mpRow.tax_id));
            if (mpRow.tax_registered_name) setTaxRegisteredName(String(mpRow.tax_registered_name));
            if (mpRow.tax_branch_code) setTaxBranchCode(String(mpRow.tax_branch_code));
            setConfirmedPorPor20(true);
          }
          const rawStorefront = mpRow.storefront_image_url || mpRow.cover_url || null;
          const [resolvedStorefront, resolvedIdCard, resolvedPassbook] = await Promise.all([
            rawStorefront ? StorageUploadService.resolveKycPhotoUrl(String(rawStorefront), 3600) : Promise.resolve(''),
            mpRow.id_card_photo_url
              ? StorageUploadService.resolveKycPhotoUrl(String(mpRow.id_card_photo_url), 3600)
              : Promise.resolve(''),
            mpRow.passbook_photo_url
              ? StorageUploadService.resolveKycPhotoUrl(String(mpRow.passbook_photo_url), 3600)
              : Promise.resolve(''),
          ]);
          if (!active) return;
          if (resolvedStorefront || rawStorefront) {
            setStorefrontPhoto((prev) => prev || resolvedStorefront || String(rawStorefront));
          }
          if (resolvedIdCard || mpRow.id_card_photo_url) {
            setIdCardPhoto((prev) => prev || resolvedIdCard || String(mpRow.id_card_photo_url));
          }
          if (resolvedPassbook || mpRow.passbook_photo_url) {
            setPassbookPhoto((prev) => prev || resolvedPassbook || String(mpRow.passbook_photo_url));
          }
        }
      } catch (prefillErr) {
        console.warn('Merchant revision prefill note:', prefillErr);
      }
    })();
    return () => {
      active = false;
    };
  }, [isOAuthLinked, profile?.id]);

  useEffect(() => {
    if (businessType !== 'laundry' || !hasValidCoords) {
      setSpotLockInfo({ locked: false });
      return;
    }
    let active = true;
    LaundryService.checkSpotLock(parsedLatVal, parsedLngVal)
      .then((res) => {
        if (active) setSpotLockInfo({ locked: res.locked, spotName: res.spot_name });
      })
      .catch(() => {
        if (active) setSpotLockInfo({ locked: false });
      });
    return () => {
      active = false;
    };
  }, [businessType, hasValidCoords, parsedLatVal, parsedLngVal]);

  // 1-shot GPS capture ONLY once when opening Merchant Register (zero continuous tracking)
  useEffect(() => {
    if (hasAutoCapturedGpsRef.current) return;
    hasAutoCapturedGpsRef.current = true;
    let active = true;
    const safetyTimer = setTimeout(() => {
      if (active) setInitialGpsReady(true);
    }, 3200);
    getFreshDeviceGps()
      .then((fresh) => {
        if (!active || !fresh?.coords || hasCoordinatesRef.current) return;
        applyPinnedCoordinates(fresh.coords.lat, fresh.coords.lng, fresh.locationName, {
          forceSyncMap: true,
          markConfirmed: false,
        });
      })
      .catch(() => {})
      .finally(() => {
        clearTimeout(safetyTimer);
        if (active) setInitialGpsReady(true);
      });
    return () => {
      active = false;
      clearTimeout(safetyTimer);
    };
  }, []);

  // Explicit 1-shot GPS recapture when applicant presses "ใช้พิกัดปัจจุบัน"
  const handleUseCurrentLocation = async () => {
    try {
      setFetchingGps(true);
      const fresh = await getFreshDeviceGps();
      if (fresh?.coords) {
        hasUserTypedAddressRef.current = false;
        applyPinnedCoordinates(fresh.coords.lat, fresh.coords.lng, fresh.locationName, {
          forceSyncMap: true,
          markConfirmed: true,
        });
        const areaName = formatResolvedThaiAreaLabel({
          lat: fresh.coords.lat,
          lng: fresh.coords.lng,
          address: fresh.locationName,
        });
        showAlert(
          'จับพิกัด GPS ปัจจุบันสำเร็จ',
          `พิกัด: ${fresh.coords.lat.toFixed(5)}, ${fresh.coords.lng.toFixed(5)}${
            areaName ? `\nพื้นที่ตามหมุด: ${areaName}` : ''
          }${fresh.locationName ? `\nที่อยู่: ${fresh.locationName}` : ''}`
        );
      } else {
        showAlert('ข้อผิดพลาด', 'ไม่สามารถดึงพิกัดได้ กรุณาเปิดระบบระบุตำแหน่ง GPS หรือแตะปักหมุดบนแผนที่');
      }
    } catch {
      showAlert('ข้อผิดพลาด', 'ไม่สามารถดึงพิกัดได้ กรุณาเปิดระบบระบุตำแหน่ง GPS หรือแตะปักหมุดบนแผนที่');
    } finally {
      setFetchingGps(false);
    }
  };

  const handlePickStorefrontImage = async () => {
    try {
      const asset = await pickImageWithSourceChoice({
        title: 'รูปถ่ายหน้าร้าน',
        allowsEditing: true,
        aspect: [16, 9],
        preset: 'banner',
      });
      if (asset?.uri) {
        setStorefrontPhoto(asset.uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถเลือกรูปภาพได้');
    }
  };

  const handlePickIdCardImage = async () => {
    try {
      const asset = await pickImageWithSourceChoice({
        title: 'รูปถ่ายบัตรประชาชน',
        allowsEditing: true,
        aspect: [4, 3],
        preset: 'kyc',
      });
      if (asset?.uri) {
        setIdCardPhoto(asset.uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถเลือกรูปภาพได้');
    }
  };

  const handlePickPassbookImage = async () => {
    try {
      const asset = await pickImageWithSourceChoice({
        title: 'รูปถ่ายหน้าสมุดบัญชี',
        allowsEditing: true,
        aspect: [4, 3],
        preset: 'kyc',
      });
      if (asset?.uri) {
        setPassbookPhoto(asset.uri);
      }
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถเลือกรูปภาพได้');
    }
  };

  const handleRegister = async () => {
    if (isSubmittingRegRef.current) return;
    if (!businessType) {
      showAlert(
        'กรุณาเลือกประเภทที่ต้องการสมัคร',
        'โปรดเลือกก่อนว่าต้องการสมัครเป็น "ร้านค้าพาร์ทเนอร์ (อาหาร / ของสด / ของชำ / วัสดุอุปกรณ์)" หรือ "ร้านซัก-อบผ้า DUMRI"'
      );
      return;
    }

    // 1. Validation
    if (!fullName.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุชื่อ-นามสกุลจริงของเจ้าของร้าน');
      return;
    }

    const cleanPhone = phone.trim().replace(/[^0-9]/g, '');
    if (!cleanPhone || cleanPhone.length < 9) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุเบอร์โทรศัพท์มือถือ 9-10 หลัก');
      return;
    }

    if (!isOAuthLinked) {
      if (!password.trim() || password.trim().length < 6) {
        showAlert('รหัสผ่านไม่ถูกต้อง', 'กรุณากำหนดรหัสผ่านอย่างน้อย 6 ตัวอักษรเพื่อความปลอดภัยของบัญชีร้านค้า');
        return;
      }

      if (password.trim() !== confirmPassword.trim()) {
        showAlert('รหัสผ่านไม่ตรงกัน', 'กรุณากรอกรหัสผ่านและยืนยันรหัสผ่านให้ตรงกัน');
        return;
      }
    }

    if (!shopName.trim()) {
      showAlert(
        'ข้อมูลไม่ครบถ้วน',
        businessType === 'laundry'
          ? 'กรุณาระบุชื่อร้านซัก-อบผ้าที่ต้องการเปิด'
          : 'กรุณาระบุชื่อร้านอาหารที่ต้องการเปิด'
      );
      return;
    }

    if (!addressText.trim()) {
      showAlert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุที่ตั้งร้านค้าอย่างละเอียด');
      return;
    }

    const submitLat = parseFloat(lat);
    const submitLng = parseFloat(lng);
    if (!Number.isFinite(submitLat) || !Number.isFinite(submitLng)) {
      showAlert('ยังไม่ได้ระบุพิกัดร้านค้า', 'กรุณากดปุ่ม "ใช้พิกัดปัจจุบัน" หรือกรอกพิกัด GPS หน้าร้านจริงก่อนส่งใบสมัคร');
      return;
    }

    if (businessType === 'laundry' && laundryProviderMode === 'open_self_service') {
      const lockCheck = await LaundryService.checkSpotLock(submitLat, submitLng);
      if (lockCheck.locked) {
        showAlert(
          'จุดซักนี้มีเจ้าของร้านดูแลอยู่แล้ว',
          `ร้าน "${lockCheck.spot_name || 'ร้านสะดวกซักนี้'}" เปิดรับซักเองโดยเจ้าของ/พนักงานแล้ว ระบบไม่อนุญาตให้สมัครรับซักอิสระทับร้านนี้ กรุณาเลือกปักหมุดที่ร้านสะดวกซัก 24 ชม. ที่ไม่มีคนดูแลแทนครับ`
        );
        return;
      }
    }

    if (!bankAccount.trim()) {
      showAlert(
        'ข้อมูลไม่ครบถ้วน',
        businessType === 'laundry'
          ? 'กรุณาระบุเลขที่บัญชีธนาคารสำหรับรับเงินโอนค่าบริการซัก-อบผ้า'
          : 'กรุณาระบุเลขที่บัญชีธนาคารสำหรับรับเงินโอนค่าอาหาร'
      );
      return;
    }

    if (!bankAccountName.trim()) {
      showAlert(
        'ข้อมูลไม่ครบถ้วน',
        'กรุณาระบุชื่อเจ้าของบัญชีธนาคารตามหน้าสมุดบัญชี (สามารถเป็นคนละชื่อกับผู้สมัครได้)'
      );
      return;
    }

    const vatValidation = validateMerchantVatConfig(
      {
        vatEnabled,
        vatRate: sanitizeVatRate(vatRate),
        vatMode,
        taxId,
        taxRegisteredName,
        taxBranchCode,
      },
      confirmedPorPor20
    );
    if (!vatValidation.ok) {
      showAlert('ข้อมูลภาษีมูลค่าเพิ่ม (VAT) ไม่สมบูรณ์', vatValidation.error || 'กรุณาตรวจสอบข้อมูล VAT');
      return;
    }

    if (!agreedGpTier) {
      showAlert(
        'กรุณายอมรับสัญญา',
        businessType === 'laundry'
          ? 'กรุณากดยอมรับเงื่อนไขและข้อตกลงบริการรับซัก-อบผ้า DUMRI ก่อนส่งใบสมัคร'
          : 'กรุณากดยอมรับเงื่อนไขสัญญาค่าบริการ GP แบบขั้นบันได (3% / 7% / 10%) ก่อนส่งใบสมัคร'
      );
      return;
    }

    isSubmittingRegRef.current = true;
    setLoading(true);
    try {
      let resolvedUserId = isOAuthLinked ? profile?.id : undefined;
      let resolvedAuthUid: string | undefined = isOAuthLinked
        ? (session?.user?.id || profile?.auth_uid || undefined)
        : undefined;

      if (!isOAuthLinked) {
        const createdUser = await registerCustomUser({
          fullName: fullName.trim(),
          phone: cleanPhone,
          email: email.trim() || undefined,
          password: password.trim(),
          role: 'merchant',
          shopName: shopName.trim(),
        });
        resolvedUserId = createdUser.id;
        resolvedAuthUid = createdUser.auth_uid || undefined;
      }

      await MerchantRegistrationService.registerMerchant({
        existingUserId: resolvedUserId,
        existingAuthUid: resolvedAuthUid,
        fullName: fullName.trim(),
        phone: cleanPhone,
        email: email.trim() || undefined,
        password: isOAuthLinked ? undefined : (password.trim() || undefined),
        shopName: shopName.trim(),
        category: businessType === 'laundry' ? 'บริการรับซัก-อบผ้า' : category,
        businessType,
        laundryProviderMode: businessType === 'laundry' ? laundryProviderMode : undefined,
        detergentSachetPrice: businessType === 'laundry' ? Number(detergentSachetPrice || 5) : undefined,
        softenerSachetPrice: businessType === 'laundry' ? Number(softenerSachetPrice || 5) : undefined,
        laundrySupportsFold: businessType === 'laundry' ? laundrySupportsFold : undefined,
        laundryTiers: businessType === 'laundry' ? laundryTiers : undefined,
        description: description.trim() || undefined,
        prepTimeMin,
        addressText: addressText.trim(),
        lat: submitLat,
        lng: submitLng,
        bankName: selectedBank,
        bankAccount: bankAccount.trim(),
        bankAccountName: bankAccountName.trim(),
        agreedGpTier,
        storefrontPhotoUri: storefrontPhoto.trim() || undefined,
        nationalId: nationalId.trim() || undefined,
        idCardPhotoUri: idCardPhoto || undefined,
        passbookPhotoUri: passbookPhoto || undefined,
        vatEnabled,
        vatRate: vatEnabled ? sanitizeVatRate(vatRate) : 7,
        vatMode,
        taxId: vatEnabled ? cleanThaiTaxIdDigits(taxId) : undefined,
        taxRegisteredName: vatEnabled ? (taxRegisteredName.trim() || shopName.trim()) : undefined,
        taxBranchCode: vatEnabled ? (taxBranchCode.trim() || 'สำนักงานใหญ่') : undefined,
      });

      await refreshProfile();

      showAlert(
        isEditMode ? 'ส่งเอกสารแก้ไขเพื่อตรวจสอบใหม่สำเร็จ!' : 'ส่งใบสมัครเปิดร้านค้าสำเร็จ!',
        `ระบบได้รับข้อมูลการสมัครของร้าน "${shopName.trim()}" เรียบร้อยแล้ว ขณะนี้ส่งเรื่องไปยังเจ้าหน้าที่ Admin เพื่อตรวจสอบและอนุมัติเปิดร้านตามมาตรฐานความปลอดภัยครับ`,
        [
          {
            text: 'รับทราบและตรวจเช็กสถานะ →',
            onPress: () => {
              router.replace('/pending-approval');
            },
          },
        ]
      );
    } catch (err: any) {
      showAlert('ไม่สามารถส่งใบสมัครได้', err.message || 'เกิดข้อผิดพลาดในการลงทะเบียน');
    } finally {
      isSubmittingRegRef.current = false;
      setLoading(false);
    }
  };

  if (!isRoleAllowedInCurrentApp('merchant')) {
    return null;
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      {/* Top Header Navbar */}
      <View style={styles.navbar}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else if (isEditMode || isOAuthLinked) {
              router.replace('/pending-approval');
            } else {
              router.replace('/(auth)/login');
            }
          }}
          activeOpacity={0.8}
        >
          <Text style={styles.backBtnText}>← ย้อนกลับ</Text>
        </TouchableOpacity>

        <DumriHeaderLogo
          pageTitle={isEditMode ? 'แก้ไขเอกสารใบสมัครร้านค้า' : 'สมัครเป็นพาร์ทเนอร์ร้านค้า'}
          pageSubtitle={isEditMode ? 'แก้ไขและส่งตรวจสอบใหม่' : 'Dumri Merchant Partner'}
        />

        <TouchableOpacity
          onPress={() =>
            router.replace(isEditMode || isOAuthLinked ? '/pending-approval' : '/(auth)/login')
          }
          activeOpacity={0.8}
        >
          <Text style={styles.loginLinkText}>
            {isEditMode || isOAuthLinked ? 'สถานะคำขอ' : 'เข้าสู่ระบบ'}
          </Text>
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[styles.scrollContent, { paddingBottom: sheetBottomPad }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          scrollEnabled={!mapTouchActive}
        >
          {/* Hero Banner */}
          <View style={styles.heroBanner}>
            <View
              style={[
                styles.heroTag,
                isEditMode && { backgroundColor: '#FEF3C7', borderColor: '#F59E0B' },
              ]}
            >
              <Text style={[styles.heroTagText, isEditMode && { color: '#92400E' }]}>
                {isEditMode
                  ? 'แก้ไขเอกสาร / ส่งตรวจสอบใหม่'
                  : businessType === 'laundry'
                    ? 'สมัครเปิดร้านซัก-อบผ้าใหม่'
                    : businessType === 'food'
                      ? 'สมัครเปิดร้านค้าใหม่'
                      : 'เลือกประเภทพาร์ทเนอร์ DUMRI'}
              </Text>
            </View>
            <Text style={styles.heroTitle}>
              {isEditMode
                ? businessType === 'laundry'
                  ? 'แก้ไขข้อมูลใบสมัครร้านซัก-อบผ้า'
                  : 'แก้ไขข้อมูลใบสมัครร้านค้า'
                : businessType === 'laundry'
                  ? 'ร่วมเป็นพาร์ทเนอร์ร้านซัก-อบผ้า'
                  : businessType === 'food'
                    ? 'ร่วมเป็นร้านค้าพาร์ทเนอร์'
                    : 'เลือกประเภทการสมัครร้านค้าหรือร้านซักผ้า'}
            </Text>
            <Text style={styles.heroSub}>
              {isEditMode ? (
                'ระบบดึงข้อมูลเดิมของคุณขึ้นมาให้แล้ว แก้ไขเฉพาะข้อมูลหรือเอกสารที่ต้องการแล้วกดส่งตรวจสอบใหม่อีกครั้งได้เลยครับ'
              ) : businessType === 'laundry' ? (
                <>
                  เปิดรับงานซัก-อบผ้ากับ <Text style={{ color: '#B45309', fontWeight: '800' }}>DUMRI Laundry</Text> ค่าตู้ & ซองน้ำยา GP 0% คิดค่าระบบยุติธรรม 2฿/ออเดอร์ พร้อมระบบจัดการถังซัก-อบแยกเฉพาะ
                </>
              ) : (
                <>
                  เปิดร้านรับออเดอร์กับ <Text style={{ color: '#B45309', fontWeight: '800' }}>Dumri Delivery</Text> พร้อมระบบคิด GP แบบขั้นบันไดที่เป็นธรรม ยอดสุทธิโอนตามยอดถอนจริง
                </>
              )}
            </Text>
          </View>

          {revisionReason ? (
            <View
              style={{
                backgroundColor: '#FFFBEB',
                borderWidth: 1.5,
                borderColor: '#F59E0B',
                borderRadius: 12,
                padding: 12,
                marginBottom: 14,
                gap: 4,
              }}
            >
              <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#B45309' }}>
                📝 รายการที่แอดมินขอให้แก้ไขเอกสาร
              </Text>
              <Text style={{ fontSize: 12.5, color: '#78350F', lineHeight: 18 }}>
                {revisionReason}
              </Text>
              <Text style={{ fontSize: 11.5, color: '#92400E', marginTop: 2 }}>
                ระบบดึงข้อมูลเดิมของคุณมาให้แล้ว แก้ไขเฉพาะส่วนที่ต้องการแล้วกดส่งตรวจสอบอีกครั้งได้เลยครับ
              </Text>
            </View>
          ) : null}

          {/* Mandatory Upfront Type Selection Card (Must choose Food Store vs Laundry Shop BEFORE filling form) */}
          <View style={[styles.formCard, { marginBottom: 14 }]}>
            <View style={styles.sectionHeader}>
              <View style={[styles.sectionBadge, { backgroundColor: '#0F172A' }]}>
                <Text style={[styles.sectionBadgeText, { color: '#FACC15' }]}>★</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>เลือกประเภทที่จะสมัครก่อนเริ่มกรอกข้อมูล *</Text>
                <Text style={styles.sectionSub}>
                  แยกสิทธิ์และระบบหน้าร้านชัดเจนระหว่าง "ร้านค้าพาร์ทเนอร์ (อาหาร / ของสด / ของชำ / วัสดุอุปกรณ์)" กับ "ร้านซัก-อบผ้า (ไม่มีเมนูอาหาร)"
                </Text>
              </View>
            </View>

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={{
                  flex: 1,
                  padding: 12,
                  borderRadius: 14,
                  borderWidth: 2,
                  borderColor: businessType === 'food' ? '#0F172A' : '#CBD5E1',
                  backgroundColor: businessType === 'food' ? '#FEFCE8' : '#FFFFFF',
                }}
                onPress={() => setBusinessType('food')}
                activeOpacity={0.85}
              >
                <Text style={{ fontSize: 22, marginBottom: 6 }}>🍲</Text>
                <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#0F172A', marginBottom: 4 }}>
                  ร้านค้า (อาหาร / ของสด / ของชำ / วัสดุ)
                </Text>
                <Text style={{ fontSize: 11.5, color: '#475569', lineHeight: 16 }}>
                  มีระบบจัดการสินค้า สต็อก และตัวเลือกเสริม • GP ขั้นบันได 3% / 7% / 10%
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={{
                  flex: 1,
                  padding: 12,
                  borderRadius: 14,
                  borderWidth: 2,
                  borderColor: businessType === 'laundry' ? '#0284C7' : '#CBD5E1',
                  backgroundColor: businessType === 'laundry' ? '#E0F2FE' : '#FFFFFF',
                }}
                onPress={() => setBusinessType('laundry')}
                activeOpacity={0.85}
              >
                <Text style={{ fontSize: 22, marginBottom: 6 }}>🧺</Text>
                <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#0369A1', marginBottom: 4 }}>
                  ร้านซัก-อบผ้า DUMRI
                </Text>
                <Text style={{ fontSize: 11.5, color: '#075985', lineHeight: 16 }}>
                  ไม่มีเมนูอาหาร • จัดการงานซัก-อบ ราคาถังและซองน้ำยา • GP 0% ค่าตู้/ซอง
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {!businessType ? (
            <View style={[styles.formCard, { alignItems: 'center', paddingVertical: 28 }]}>
              <Text style={{ fontSize: 32, marginBottom: 8 }}>👆</Text>
              <Text style={{ fontSize: 15, fontWeight: '800', color: '#0F172A', textAlign: 'center', marginBottom: 4 }}>
                กรุณาเลือกประเภทที่ต้องการสมัครด้านบนก่อน
              </Text>
              <Text style={{ fontSize: 12.5, color: '#64748B', textAlign: 'center', lineHeight: 19 }}>
                เมื่อเลือกแล้ว ระบบจะเปิดแบบฟอร์มและเงื่อนไขสัญญาเฉพาะของร้านค้า หรือร้านซัก-อบผ้าให้กรอกทันทีครับ
              </Text>
            </View>
          ) : (
          /* Form Container */
          <View style={styles.formCard}>
            {/* ========================================================================= */}
            {/* SECTION 1: ACCOUNT & OWNER INFO                                           */}
            {/* ========================================================================= */}
            <View style={styles.sectionHeader}>
              <View style={styles.sectionBadge}>
                <Text style={styles.sectionBadgeText}>1</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>ข้อมูลผู้สมัคร & บัญชีเข้าสู่ระบบ</Text>
                <Text style={styles.sectionSub}>ผูกบัญชี Google หรือกรอกข้อมูลเจ้าของร้านด้านล่าง</Text>
              </View>
            </View>

            {isOAuthLinked ? (
              <View style={styles.oauthLinkedCard}>
                <Text style={styles.oauthLinkedTitle}>
                  ✓ เชื่อมต่อบัญชีแล้ว ({profile?.email || profile?.full_name})
                </Text>
                <Text style={styles.oauthLinkedSub}>
                  ระบบดึงชื่อและอีเมลให้อัตโนมัติแล้ว ไม่ต้องตั้งรหัสผ่านแยก — กรอกเบอร์โทรและข้อมูลร้านค้าต่อได้เลยครับ
                </Text>
              </View>
            ) : canShowAppleAuth || canShowGoogleAuth ? (
              <View style={styles.oauthQuickBox}>
                <Text style={styles.oauthQuickTitle}>
                  {canShowAppleAuth
                    ? 'ผูกบัญชีด่วนด้วย Apple หรือ Google (ดึงชื่อ & อีเมลอัตโนมัติ)'
                    : 'ผูกบัญชีด่วนด้วย Google (ดึงชื่อ & อีเมลอัตโนมัติ)'}
                </Text>
                <View style={styles.oauthQuickRow}>
                  {canShowAppleAuth && (
                    <TouchableOpacity
                      style={[
                        styles.oauthQuickBtn,
                        { backgroundColor: '#000000', borderColor: '#000000' },
                        Boolean(oauthConnecting) && { opacity: 0.65 },
                      ]}
                      onPress={handleConnectAppleAccount}
                      disabled={loading || Boolean(oauthConnecting)}
                      activeOpacity={0.8}
                    >
                      {oauthConnecting === 'apple' ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={[styles.oauthQuickBtnText, { color: '#FFFFFF' }]}>
                          ดำเนินการต่อด้วย Apple
                        </Text>
                      )}
                    </TouchableOpacity>
                  )}
                  {canShowGoogleAuth && (
                    <TouchableOpacity
                      style={[styles.oauthQuickBtn, Boolean(oauthConnecting) && { opacity: 0.65 }]}
                      onPress={() => handleConnectSocialAccount('google')}
                      disabled={loading || Boolean(oauthConnecting)}
                      activeOpacity={0.8}
                    >
                      {oauthConnecting === 'google' ? (
                        <ActivityIndicator size="small" color="#0F172A" />
                      ) : (
                        <Text style={styles.oauthQuickBtnText}>เชื่อม Google (Gmail)</Text>
                      )}
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ) : null}

            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ชื่อ-นามสกุล เจ้าของร้าน / ผู้มีอำนาจ <Text style={styles.req}>*</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="กรอกชื่อ-นามสกุลจริงตามบัตรประชาชน"
                placeholderTextColor="#94A3B8"
                value={fullName}
                onChangeText={setFullName}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>เลขประจำตัวประชาชน (13 หลัก)</Text>
              <TextInput
                style={styles.input}
                placeholder="กรอกเลขบัตรประชาชน 13 หลัก"
                placeholderTextColor="#94A3B8"
                keyboardType="number-pad"
                maxLength={isMaskedNationalId(nationalId) ? 17 : 13}
                value={nationalId}
                onChangeText={setNationalId}
              />
            </View>

            {/* ID Card Photo Upload for Merchant Owner */}
            <View style={[styles.inputGroup, { marginTop: 4 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <TabIcon name="camera" color="#0F172A" size={14} />
                <Text style={styles.label}>รูปถ่ายบัตรประจำตัวประชาชนเจ้าของร้าน</Text>
              </View>
              {idCardPhoto ? (
                <View style={styles.storefrontPreviewCard}>
                  <Image source={{ uri: idCardPhoto }} style={styles.storefrontImg} resizeMode="cover" />
                  <View style={styles.storefrontActionsRow}>
                    <TouchableOpacity style={styles.storefrontChangeBtn} onPress={handlePickIdCardImage} activeOpacity={0.8}>
                      <Text style={styles.storefrontChangeBtnText}>เปลี่ยนรูปบัตร ปชช.</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.storefrontClearBtn} onPress={() => setIdCardPhoto(null)} activeOpacity={0.8}>
                      <Text style={styles.storefrontClearBtnText}>ลบรูป</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <TouchableOpacity style={styles.storefrontUploadArea} onPress={handlePickIdCardImage} activeOpacity={0.8}>
                  <TabIcon name="card" color="#0F172A" size={28} style={{ marginBottom: 6 }} />
                  <Text style={styles.storefrontUploadTitle}>แตะเพื่อเลือกรูปถ่ายบัตรประชาชนเจ้าของร้าน</Text>
                  <Text style={styles.storefrontUploadSub}>สำหรับประกอบการตรวจสอบและพิมพ์ใบสมัคร (JPG, PNG)</Text>
                </TouchableOpacity>
              )}
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                เบอร์โทรศัพท์มือถือ <Text style={{ color: '#EF4444' }}>(ใช้สำหรับล็อกอิน & รับ OTP) *</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น 0812345678"
                placeholderTextColor="#94A3B8"
                keyboardType="phone-pad"
                value={phone}
                onChangeText={setPhone}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                อีเมลร้านค้า <Text style={styles.hintText}>(สำหรับรับรายงานสรุปยอดขาย)</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="เช่น shop@example.com"
                placeholderTextColor="#94A3B8"
                keyboardType="email-address"
                autoCapitalize="none"
                value={email}
                onChangeText={setEmail}
              />
            </View>

            {!isOAuthLinked && (
              <View style={styles.rowInputs}>
                <View style={[styles.inputGroup, { flex: 1 }]}>
                  <Text style={styles.label}>
                    รหัสผ่านเข้าสู่ระบบ <Text style={{ color: '#EF4444' }}>(อย่างน้อย 6 ตัวอักษร) *</Text>
                  </Text>
                  <TextInput
                    style={styles.input}
                    placeholder="อย่างน้อย 6 ตัวอักษร"
                    placeholderTextColor="#94A3B8"
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="new-password"
                    textContentType="newPassword"
                    {...(Platform.OS === 'web' ? ({ name: 'dumri_merchant_reg_pwd', autoComplete: 'new-password' } as any) : {})}
                    value={password}
                    onChangeText={setPassword}
                  />
                </View>
                <View style={[styles.inputGroup, { flex: 1 }]}>
                  <Text style={styles.label}>
                    ยืนยันรหัสผ่าน <Text style={styles.req}>*</Text>
                  </Text>
                  <TextInput
                    style={styles.input}
                    placeholder="พิมพ์ซ้ำอีกครั้ง"
                    placeholderTextColor="#94A3B8"
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="new-password"
                    textContentType="newPassword"
                    {...(Platform.OS === 'web' ? ({ name: 'dumri_merchant_reg_confirm_pwd', autoComplete: 'new-password' } as any) : {})}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                  />
                </View>
              </View>
            )}

            <View style={styles.divider} />

            {/* ========================================================================= */}
            {/* SECTION 2: STORE PROFILE INFO                                             */}
            {/* ========================================================================= */}
            <View style={styles.sectionHeader}>
              <View style={styles.sectionBadge}>
                <Text style={styles.sectionBadgeText}>2</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>
                  {businessType === 'laundry' ? 'ข้อมูลร้านซัก-อบผ้า DUMRI' : 'ข้อมูลร้านอาหาร & หมวดหมู่เมนู'}
                </Text>
                <Text style={styles.sectionSub}>
                  {businessType === 'laundry'
                    ? 'เลือกเป็นร้านซักผ้าดูแลเอง หรือพาร์ทเนอร์อิสระ @ ตู้ 24 ชม. (ไม่มีเมนูอาหาร)'
                    : 'ชื่อร้านที่จะแสดงบนหน้าแอปให้ลูกค้าสั่งอาหาร'}
                </Text>
              </View>
            </View>

            <View style={[styles.inputGroup, { backgroundColor: businessType === 'laundry' ? '#E0F2FE' : '#FEFCE8', borderRadius: 10, padding: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
              <Text style={{ fontSize: 12.5, fontWeight: '800', color: businessType === 'laundry' ? '#0369A1' : '#854D0E' }}>
                {businessType === 'laundry' ? '🧺 กำลังสมัคร: ร้านซัก-อบผ้า' : '🍲 กำลังสมัคร: ร้านค้า (อาหาร/เครื่องดื่ม)'}
              </Text>
              <Text style={{ fontSize: 11.5, color: '#64748B', fontWeight: '700' }}>เปลี่ยนประเภทได้ที่กล่องด้านบน</Text>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                {businessType === 'laundry' ? 'ชื่อร้าน / ชื่อพาร์ทเนอร์รับซัก *' : 'ชื่อร้านค้า'}{' '}
                {businessType !== 'laundry' && <Text style={{ color: '#EF4444' }}>(Shop Name) *</Text>}
              </Text>
              <TextInput
                style={styles.input}
                placeholder={
                  businessType === 'laundry'
                    ? 'เช่น ร้านซักอบสะอาด หรือ พี่สมชาย @ ตู้ซัก 24 ชม.'
                    : 'เช่น ข้าวมันไก่ตอน สูตรโกฮับ (สาขา 1)'
                }
                placeholderTextColor="#94A3B8"
                value={shopName}
                onChangeText={setShopName}
              />
            </View>

            {businessType === 'laundry' ? (
              <View style={styles.inputGroup}>
                <Text style={styles.label}>รูปแบบผู้ให้บริการรับซัก-อบผ้า *</Text>
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
                  <TouchableOpacity
                    style={{
                      flex: 1,
                      paddingVertical: 10,
                      paddingHorizontal: 8,
                      borderRadius: 12,
                      borderWidth: 1.5,
                      borderColor: laundryProviderMode === 'owner_managed' ? '#0F172A' : '#CBD5E1',
                      backgroundColor: laundryProviderMode === 'owner_managed' ? '#0F172A' : '#FFFFFF',
                      alignItems: 'center',
                    }}
                    onPress={() => setLaundryProviderMode('owner_managed')}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '800',
                        color: laundryProviderMode === 'owner_managed' ? '#FACC15' : '#334155',
                        textAlign: 'center',
                      }}
                    >
                      ร้านซักผ้าดูแลเอง (ล็อกร้าน)
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={{
                      flex: 1,
                      paddingVertical: 10,
                      paddingHorizontal: 8,
                      borderRadius: 12,
                      borderWidth: 1.5,
                      borderColor: laundryProviderMode === 'open_self_service' ? '#0284C7' : '#CBD5E1',
                      backgroundColor: laundryProviderMode === 'open_self_service' ? '#E0F2FE' : '#FFFFFF',
                      alignItems: 'center',
                    }}
                    onPress={() => setLaundryProviderMode('open_self_service')}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '800',
                        color: laundryProviderMode === 'open_self_service' ? '#0369A1' : '#334155',
                        textAlign: 'center',
                      }}
                    >
                      พาร์ทเนอร์อิสระ @ ตู้ 24 ชม.
                    </Text>
                  </TouchableOpacity>
                </View>

                {spotLockInfo.locked && laundryProviderMode === 'open_self_service' && (
                  <View
                    style={{
                      marginTop: 8,
                      padding: 10,
                      borderRadius: 10,
                      backgroundColor: '#FEF2F2',
                      borderWidth: 1,
                      borderColor: '#FECACA',
                    }}
                  >
                    <Text style={{ fontSize: 12, color: '#B91C1C', fontWeight: '700' }}>
                      จุดซัก "{spotLockInfo.spotName || 'บริเวณพิกัดนี้'}" มีเจ้าของร้านรับซักดูแลอยู่แล้ว พาร์ทเนอร์อิสระไม่สามารถสมัครทับร้านนี้ได้
                    </Text>
                  </View>
                )}

                <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>ค่าน้ำยาซัก (บาท/ซอง)</Text>
                    <TextInput
                      style={styles.input}
                      keyboardType="numeric"
                      value={detergentSachetPrice}
                      onChangeText={setDetergentSachetPrice}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.label}>ค่าปรับผ้านุ่ม (บาท/ซอง)</Text>
                    <TextInput
                      style={styles.input}
                      keyboardType="numeric"
                      value={softenerSachetPrice}
                      onChangeText={setSoftenerSachetPrice}
                    />
                  </View>
                </View>

                <View
                  style={{
                    marginTop: 12,
                    padding: 12,
                    borderRadius: 12,
                    backgroundColor: '#F0F9FF',
                    borderWidth: 1,
                    borderColor: '#BAE6FD',
                    gap: 10,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 13, fontWeight: '900', color: '#0C4A6E' }}>
                        เปิดรับโหมดซัก-อบ-พับ (ค่าบริการคนซัก 35฿)
                      </Text>
                      <Text style={{ fontSize: 11.5, color: '#0369A1', marginTop: 2 }}>
                        โหมดซัก-อบมาตรฐาน 25฿ • หักค่าระบบฝั่งคนซัก 2฿/ออเดอร์ (GP 0% ค่าตู้/ซอง)
                      </Text>
                    </View>
                    <Switch
                      value={laundrySupportsFold}
                      onValueChange={setLaundrySupportsFold}
                      trackColor={{ false: '#CBD5E1', true: '#0284C7' }}
                    />
                  </View>

                  <View style={{ height: 1, backgroundColor: '#BAE6FD' }} />

                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 13, fontWeight: '900', color: '#0C4A6E' }}>
                        ตั้งค่าขนาดถังซัก-อบ น้ำหนัก และราคาหยอดตู้ *
                      </Text>
                      <Text style={{ fontSize: 11.5, color: '#0369A1', marginTop: 1 }}>
                        ลูกค้าจะกดเลือกขนาดถังและซองน้ำยาตามที่คุณตั้งไว้ แล้วสแกนจ่าย QR ได้ทันที
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={{
                        backgroundColor: '#0F172A',
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 8,
                      }}
                      onPress={() => {
                        setLaundryTiers((prev) => {
                          const nextKg = Math.min(
                            60,
                            Math.max(...prev.map((t) => Number(t.max_weight_kg || 0)), 18) + 4
                          );
                          return [
                            ...prev,
                            {
                              tier_code: `drum_${nextKg}kg_${Date.now().toString(36).slice(-3)}`,
                              label: `ถังใหญ่พิเศษ ไม่เกิน ${nextKg} กก.`,
                              max_weight_kg: nextKg,
                              wash_price: 80,
                              wash_duration_min: 35,
                              dry_price: 60,
                              dry_duration_min: 40,
                              sort_order: prev.length + 1,
                            },
                          ];
                        });
                      }}
                      activeOpacity={0.85}
                    >
                      <Text style={{ color: '#FACC15', fontSize: 11.5, fontWeight: '800' }}>
                        + เพิ่มขนาดถัง
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {laundryTiers.map((tier, idx) => (
                    <View
                      key={tier.tier_code || `reg-tier-${idx}`}
                      style={{
                        backgroundColor: '#FFFFFF',
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: '#BAE6FD',
                        padding: 10,
                        gap: 8,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 11, fontWeight: '700', color: '#475569', marginBottom: 3 }}>
                            ชื่อขนาดถัง #{idx + 1}
                          </Text>
                          <TextInput
                            style={[styles.input, { height: 38, paddingVertical: 6, fontSize: 12.5 }]}
                            value={tier.label}
                            onChangeText={(txt) =>
                              setLaundryTiers((prev) =>
                                prev.map((t, i) => (i === idx ? { ...t, label: txt } : t))
                              )
                            }
                            placeholder="เช่น ถังกลาง 10–14 กก."
                          />
                        </View>
                        <View style={{ width: 84 }}>
                          <Text style={{ fontSize: 11, fontWeight: '700', color: '#475569', marginBottom: 3 }}>
                            รับสูงสุด (กก.)
                          </Text>
                          <TextInput
                            style={[styles.input, { height: 38, paddingVertical: 6, fontSize: 12.5, textAlign: 'center' }]}
                            keyboardType="decimal-pad"
                            value={String(tier.max_weight_kg)}
                            onChangeText={(txt) => {
                              const num = Number(txt.replace(/[^0-9.]/g, '')) || 0;
                              setLaundryTiers((prev) =>
                                prev.map((t, i) => (i === idx ? { ...t, max_weight_kg: num } : t))
                              );
                            }}
                          />
                        </View>
                        {laundryTiers.length > 1 && (
                          <TouchableOpacity
                            style={{
                              marginTop: 16,
                              backgroundColor: '#FEE2E2',
                              borderWidth: 1,
                              borderColor: '#FCA5A5',
                              paddingHorizontal: 8,
                              paddingVertical: 8,
                              borderRadius: 8,
                            }}
                            onPress={() =>
                              setLaundryTiers((prev) => prev.filter((_, i) => i !== idx))
                            }
                          >
                            <Text style={{ fontSize: 11, fontWeight: '800', color: '#DC2626' }}>ลบ</Text>
                          </TouchableOpacity>
                        )}
                      </View>

                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#64748B', marginBottom: 2 }}>
                            ราคาซัก (฿)
                          </Text>
                          <TextInput
                            style={[styles.input, { height: 36, paddingVertical: 4, fontSize: 12.5, textAlign: 'center' }]}
                            keyboardType="numeric"
                            value={String(tier.wash_price)}
                            onChangeText={(txt) => {
                              const num = Number(txt.replace(/[^0-9.]/g, '')) || 0;
                              setLaundryTiers((prev) =>
                                prev.map((t, i) => (i === idx ? { ...t, wash_price: num } : t))
                              );
                            }}
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#64748B', marginBottom: 2 }}>
                            เวลาซัก (น.)
                          </Text>
                          <TextInput
                            style={[styles.input, { height: 36, paddingVertical: 4, fontSize: 12.5, textAlign: 'center' }]}
                            keyboardType="numeric"
                            value={String(tier.wash_duration_min)}
                            onChangeText={(txt) => {
                              const num = Number(txt.replace(/[^0-9]/g, '')) || 0;
                              setLaundryTiers((prev) =>
                                prev.map((t, i) => (i === idx ? { ...t, wash_duration_min: num } : t))
                              );
                            }}
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#64748B', marginBottom: 2 }}>
                            ราคาอบ (฿)
                          </Text>
                          <TextInput
                            style={[styles.input, { height: 36, paddingVertical: 4, fontSize: 12.5, textAlign: 'center' }]}
                            keyboardType="numeric"
                            value={String(tier.dry_price)}
                            onChangeText={(txt) => {
                              const num = Number(txt.replace(/[^0-9.]/g, '')) || 0;
                              setLaundryTiers((prev) =>
                                prev.map((t, i) => (i === idx ? { ...t, dry_price: num } : t))
                              );
                            }}
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#64748B', marginBottom: 2 }}>
                            เวลาอบ (น.)
                          </Text>
                          <TextInput
                            style={[styles.input, { height: 36, paddingVertical: 4, fontSize: 12.5, textAlign: 'center' }]}
                            keyboardType="numeric"
                            value={String(tier.dry_duration_min)}
                            onChangeText={(txt) => {
                              const num = Number(txt.replace(/[^0-9]/g, '')) || 0;
                              setLaundryTiers((prev) =>
                                prev.map((t, i) => (i === idx ? { ...t, dry_duration_min: num } : t))
                              );
                            }}
                          />
                        </View>
                      </View>
                    </View>
                  ))}
                </View>
              </View>
            ) : (
              /* Category Select Dropdown */
              <View style={styles.inputGroup}>
                <CompactSelectDropdown
                  label="หมวดหมู่ร้านค้าหลัก *"
                  title="เลือกหมวดหมู่ร้านค้าหลัก"
                  prefixIcon="🏪"
                  options={buildStoreCategoryDropdownOptions(category)}
                  value={category}
                  onSelect={(cat) => setCategory(cat)}
                />
              </View>
            )}

            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                {businessType === 'laundry' ? 'สโลแกน / คำอธิบายร้านซัก-อบผ้า' : 'สโลแกน / คำอธิบายร้านอาหาร'}
              </Text>
              <TextInput
                style={[styles.input, { height: 70, textAlignVertical: 'top', paddingTop: 10 }]}
                placeholder={
                  businessType === 'laundry'
                    ? 'เช่น ร้านซัก-อบ-พับสะอาด ถัง 9-22 กก. มีบริการแยกซองน้ำยาซักและน้ำยาปรับผ้านุ่ม...'
                    : 'เช่น ข้าวมันไก่ตอนเนื้อนุ่ม น้ำจิ้มเต้าเจี้ยวรสเด็ด เปิดขายมานานกว่า 20 ปี'
                }
                placeholderTextColor="#94A3B8"
                multiline
                numberOfLines={3}
                value={description}
                onChangeText={setDescription}
              />
            </View>

            {businessType !== 'laundry' && (
              <View style={styles.inputGroup}>
                <PrepTimeSelectDropdown
                  value={prepTimeMin}
                  onChange={setPrepTimeMin}
                  label="ระยะเวลาเตรียมอาหารเฉลี่ย"
                />
              </View>
            )}

            <View style={styles.divider} />

            {/* ========================================================================= */}
            {/* SECTION 3: LOCATION & GPS PIN                                             */}
            {/* ========================================================================= */}
            <View style={styles.sectionHeader}>
              <View style={styles.sectionBadge}>
                <Text style={styles.sectionBadgeText}>3</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>ที่ตั้งร้านค้า & พิกัดจัดส่ง (GPS)</Text>
                <Text style={styles.sectionSub}>
                  {businessType === 'laundry'
                    ? 'สำหรับให้ไรเดอร์ไปรับ-ส่งตะกร้าผ้าและคำนวณค่าจัดส่ง'
                    : 'สำหรับให้ไรเดอร์ไปรับอาหารและคำนวณค่าส่ง'}
                </Text>
              </View>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ที่อยู่ร้านค้าอย่างละเอียด <Text style={styles.req}>*</Text>
              </Text>
              <TextInput
                style={[styles.input, { height: 64, textAlignVertical: 'top', paddingTop: 8 }]}
                placeholder="เช่น บ้านเลขที่ 128/4 หมู่ 3 ถนน... ตำบล... อำเภอ... จังหวัด..."
                placeholderTextColor="#94A3B8"
                multiline
                value={addressText}
                onChangeText={(txt) => {
                  hasUserTypedAddressRef.current = txt.trim().length > 0;
                  setAddressText(txt);
                }}
              />
            </View>

            {/* In-App Interactive Map Pin Picker & Dynamic Area Resolution */}
            <View style={styles.gpsCard}>
              <View style={styles.gpsTopRow}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={styles.gpsTitle}>
                    ปักหมุดตำแหน่ง{businessType === 'laundry' ? 'ร้านซัก-อบผ้า' : 'หน้าร้าน'}ในแอป (GPS)
                  </Text>
                  <Text style={styles.gpsSub}>
                    แตะหรือลากหมุดบนแผนที่ในแอปได้ทันที (สลับโหมด 🛰️ ดาวเทียม เพื่อดูหลังคาร้านได้)
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.gpsFetchBtn}
                  onPress={handleUseCurrentLocation}
                  disabled={fetchingGps}
                  activeOpacity={0.8}
                >
                  {fetchingGps ? (
                    <ActivityIndicator size="small" color="#0F172A" />
                  ) : (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <TabIcon name="mapPin" color="#0F172A" size={13} />
                      <Text style={styles.gpsFetchBtnText}>ใช้พิกัดปัจจุบัน</Text>
                    </View>
                  )}
                </TouchableOpacity>
              </View>

              {/* In-App Interactive Pin Picker (Never opens external Google Maps) */}
              <View style={styles.liveMapPreviewWrapper}>
                <View style={styles.liveMapHeader}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                    <TabIcon name="mapPin" color="#0F172A" size={14} />
                    <Text style={styles.liveMapTitle} numberOfLines={1}>
                      แตะหรือลากหมุดตรงจุดตั้งร้านจริง:
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={{
                      backgroundColor: '#0F172A',
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 8,
                    }}
                    onPress={() => setFullMapVisible(true)}
                    activeOpacity={0.85}
                  >
                    <Text style={{ color: '#FACC15', fontSize: 11, fontWeight: '800' }}>
                      ⛶ ขยายปักหมุดเต็มจอ
                    </Text>
                  </TouchableOpacity>
                </View>

                <View
                  onTouchStart={() => setMapTouchActive(true)}
                  onTouchEnd={() => setMapTouchActive(false)}
                  onTouchCancel={() => setMapTouchActive(false)}
                >
                  {!initialGpsReady && !hasValidCoords ? (
                    <View
                      style={{
                        height: 250,
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: '#CBD5E1',
                        backgroundColor: '#F8FAFC',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                      }}
                    >
                      <ActivityIndicator size="small" color="#0F172A" />
                      <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0F172A' }}>
                        กำลังดึงตำแหน่ง GPS ปัจจุบันของคุณ...
                      </Text>
                    </View>
                  ) : (
                    <CustomerGoogleMapPinPicker
                      lat={parsedLat}
                      lng={parsedLng}
                      addressLabel={
                        pinnedResolvedAddress ||
                        shopName.trim() ||
                        (businessType === 'laundry' ? 'หมุดร้านซัก-อบผ้าของคุณ' : 'หมุดหน้าร้านค้าของคุณ')
                      }
                      height={250}
                      isPinConfirmed={isPinConfirmed}
                      syncVersion={mapSyncVersion}
                      showConfirmBar={true}
                      isRefreshingGps={fetchingGps}
                      confirmButtonLabel={
                        businessType === 'laundry'
                          ? 'ยืนยันหมุดร้านซัก-อบผ้านี้'
                          : 'ยืนยันหมุดหน้าร้านค้านี้'
                      }
                      refreshGpsLabel="GPS ปัจจุบัน"
                      pinLockedSubLabel="✓ ล็อกหมุดหน้าร้านแล้ว"
                      onRequestGpsRefresh={handleUseCurrentLocation}
                      onPinChange={(pin) => {
                        const bestAddr = pin.fullAddressText || pin.addressText;
                        applyPinnedCoordinates(pin.lat, pin.lng, bestAddr, {
                          forceSyncMap: false,
                          markConfirmed: Boolean(pin.isGpsRecenter),
                        });
                      }}
                      onConfirmPin={(confirmed) => {
                        const bestAddr = confirmed.fullAddressText || confirmed.addressText;
                        applyPinnedCoordinates(confirmed.lat, confirmed.lng, bestAddr, {
                          forceSyncMap: false,
                          markConfirmed: true,
                        });
                      }}
                    />
                  )}
                </View>

                {/* Dynamic Area & Address Summary Computed from the Selected Pin */}
                <View
                  style={{
                    marginTop: 10,
                    backgroundColor: hasValidCoords ? '#F0FDF4' : '#F8FAFC',
                    borderWidth: 1,
                    borderColor: hasValidCoords ? '#86EFAC' : '#CBD5E1',
                    borderRadius: 10,
                    padding: 10,
                    gap: 4,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <Text style={{ fontSize: 12.5, fontWeight: '900', color: '#0F172A', flex: 1 }}>
                      📍 พื้นที่ตามตำแหน่งหมุดที่เลือก:{' '}
                      <Text style={{ color: hasValidCoords ? '#15803D' : '#64748B' }}>
                        {hasValidCoords
                          ? resolvedPinAreaLabel || 'กำลังถอดรหัสอำเภอ/จังหวัด...'
                          : 'รอจับพิกัด GPS หรือแตะปักหมุดบนแผนที่'}
                      </Text>
                    </Text>
                  </View>

                  {hasValidCoords ? (
                    <>
                      <Text style={{ fontSize: 11.5, color: '#334155', lineHeight: 17 }}>
                        ที่อยู่ตามหมุด:{' '}
                        <Text style={{ fontWeight: '700', color: '#0F172A' }}>
                          {pinnedResolvedAddress || resolvedPinAreaLabel || `${parsedLatVal.toFixed(6)}, ${parsedLngVal.toFixed(6)}`}
                        </Text>
                      </Text>
                      <Text style={{ fontSize: 11, color: '#64748B', fontWeight: '600' }}>
                        พิกัดหมุด: {parsedLatVal.toFixed(6)}, {parsedLngVal.toFixed(6)}
                      </Text>

                      {pinnedResolvedAddress &&
                        addressText.trim() !== pinnedResolvedAddress.trim() && (
                          <TouchableOpacity
                            style={{
                              marginTop: 6,
                              alignSelf: 'flex-start',
                              backgroundColor: '#FFFFFF',
                              borderWidth: 1,
                              borderColor: '#16A34A',
                              borderRadius: 8,
                              paddingHorizontal: 10,
                              paddingVertical: 6,
                            }}
                            onPress={() => {
                              hasUserTypedAddressRef.current = false;
                              setAddressText(pinnedResolvedAddress);
                            }}
                            activeOpacity={0.8}
                          >
                            <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#15803D' }}>
                              ↻ ใช้ที่อยู่ตามหมุดนี้ใส่ช่องที่อยู่ร้านค้า
                            </Text>
                          </TouchableOpacity>
                        )}
                    </>
                  ) : null}
                </View>

                {/* Coordinate Fine-Tune Inputs (Collapsed clean row below dynamic area card) */}
                <View style={[styles.rowInputs, { marginTop: 10 }]}>
                  <View style={[styles.inputGroup, { flex: 1, marginBottom: 0 }]}>
                    <Text style={styles.gpsInputLabel}>Latitude (ละติจูด)</Text>
                    <TextInput
                      style={styles.gpsInput}
                      value={lat}
                      onChangeText={(v) => {
                        setLat(v);
                        setIsPinConfirmed(false);
                        const nLat = parseFloat(v);
                        const nLng = parseFloat(lng);
                        if (Number.isFinite(nLat) && Number.isFinite(nLng) && Math.abs(nLat) <= 90 && Math.abs(nLng) <= 180) {
                          setMapSyncVersion((s) => s + 1);
                          applyPinnedCoordinates(nLat, nLng, undefined, { forceSyncMap: false, markConfirmed: false });
                        }
                      }}
                      keyboardType="numeric"
                      placeholder="ละติจูด"
                      placeholderTextColor="#94A3B8"
                    />
                  </View>
                  <View style={[styles.inputGroup, { flex: 1, marginBottom: 0 }]}>
                    <Text style={styles.gpsInputLabel}>Longitude (ลองจิจูด)</Text>
                    <TextInput
                      style={styles.gpsInput}
                      value={lng}
                      onChangeText={(v) => {
                        setLng(v);
                        setIsPinConfirmed(false);
                        const nLat = parseFloat(lat);
                        const nLng = parseFloat(v);
                        if (Number.isFinite(nLat) && Number.isFinite(nLng) && Math.abs(nLat) <= 90 && Math.abs(nLng) <= 180) {
                          setMapSyncVersion((s) => s + 1);
                          applyPinnedCoordinates(nLat, nLng, undefined, { forceSyncMap: false, markConfirmed: false });
                        }
                      }}
                      keyboardType="numeric"
                      placeholder="ลองจิจูด"
                      placeholderTextColor="#94A3B8"
                    />
                  </View>
                </View>

                <Text style={styles.mapPinGuideNote}>
                  💡 คำแนะนำ: แตะบนแผนที่ ลากปลายหมุด หรือกด "⛶ ขยายปักหมุดเต็มจอ" เพื่อวางหมุดตรงจุดตั้ง{businessType === 'laundry' ? 'ร้านซัก-อบผ้า/ตู้สะดวกซัก' : 'หน้าร้าน'}จริง ระบบจะดึงตำบล อำเภอ และจังหวัดตามหมุดให้อัตโนมัติครับ
                </Text>
              </View>
            </View>

            {/* Storefront Physical Location Photo */}
            <View style={[styles.inputGroup, { marginTop: 14 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <TabIcon name="camera" color="#0F172A" size={14} />
                <Text style={styles.label}>
                  รูปถ่ายหน้าร้านจริง <Text style={{ color: '#EF4444' }}>(สำหรับยืนยันว่ามีหน้าร้านจริง & ช่วยไรเดอร์หาจุดรับอาหาร) *</Text>
                </Text>
              </View>

              {/* Explanatory banner matching user request */}
              <View style={styles.storefrontNoteCard}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
                  <TabIcon name="info" color="#0F172A" size={14} style={{ marginTop: 2 }} />
                  <Text style={[styles.storefrontNoteText, { flex: 1 }]}>
                    <Text style={{ color: '#0F172A', fontWeight: '800' }}>คำชี้แจงสำคัญ:</Text> รูปถ่ายนี้ใช้เพื่อ<Text style={{ color: '#0F172A', fontWeight: '700' }}>ยืนยันว่ามีสถานที่ตั้งหน้าร้านอยู่จริง</Text> และช่วยให้ไรเดอร์มองเห็นป้าย/จุดสังเกตหน้าร้านเพื่อมารับอาหารได้อย่างถูกต้อง โดยรูปนี้จะ<Text style={{ color: '#0F172A', fontWeight: '700' }}>ไม่ถูกนำไปเป็นรูปปกร้านค้าหรือแบนเนอร์</Text> (รูปปกร้านและแบนเนอร์โปรโมชั่น ร้านค้าสามารถเข้าไปอัปโหลดและตกแต่งได้เองที่เมนูโปรไฟล์ร้านค้าภายหลังครับ)
                  </Text>
                </View>
              </View>

              {storefrontPhoto ? (
                <View style={styles.storefrontPreviewCard}>
                  <Image
                    source={{ uri: storefrontPhoto }}
                    style={styles.storefrontImg}
                    resizeMode="cover"
                  />
                  <View style={styles.storefrontActionsRow}>
                    <TouchableOpacity
                      style={styles.storefrontChangeBtn}
                      onPress={handlePickStorefrontImage}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.storefrontChangeBtnText}>เลือกรูปภาพใหม่</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.storefrontClearBtn}
                      onPress={() => setStorefrontPhoto('')}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.storefrontClearBtnText}>ลบรูป</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <View style={styles.storefrontEmptyCard}>
                  <TouchableOpacity
                    style={styles.storefrontUploadArea}
                    onPress={handlePickStorefrontImage}
                    activeOpacity={0.8}
                  >
                    <TabIcon name="camera" color="#0F172A" size={32} style={{ marginBottom: 6 }} />
                    <Text style={styles.storefrontUploadTitle}>แตะเพื่อเลือกรูปถ่ายหน้าร้านจริง / ถ่ายภาพ</Text>
                    <Text style={styles.storefrontUploadSub}>
                      ถ่ายให้เห็นป้ายร้านและจุดสังเกตชัดเจน • {IMAGE_UPLOAD_SPECS.banner.label}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            <View style={styles.divider} />

            {/* ========================================================================= */}
            {/* SECTION 4: BANK ACCOUNT FOR PAYOUTS                                       */}
            {/* ========================================================================= */}
            <View style={styles.sectionHeader}>
              <View style={styles.sectionBadge}>
                <Text style={styles.sectionBadgeText}>4</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>
                  {businessType === 'laundry'
                    ? 'บัญชีธนาคารสำหรับรับเงินโอนค่าบริการซัก-อบผ้า'
                    : 'บัญชีธนาคารสำหรับรับเงินโอนค่าอาหาร'}
                </Text>
                <Text style={styles.sectionSub}>
                  ระบบโอนเงินตามยอดที่ร้านค้าแจ้งถอนจริง (On-Demand Payout)
                </Text>
              </View>
            </View>

            {/* Bank Select Dropdown */}
            <View style={styles.inputGroup}>
              <BankSelectDropdown
                label="ธนาคารสำหรับรับเงินโอน *"
                value={selectedBank}
                onSelect={(bank) => setSelectedBank(bank.name)}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                เลขที่บัญชีธนาคาร <Text style={{ color: '#EF4444' }}>(ตัวเลขเท่านั้น) *</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="กรอกเลขที่บัญชีธนาคาร (เฉพาะตัวเลข)"
                placeholderTextColor="#94A3B8"
                keyboardType="number-pad"
                value={bankAccount}
                onChangeText={setBankAccount}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.label}>
                ชื่อบัญชีธนาคาร <Text style={{ color: '#EF4444' }}>*</Text>{' '}
                <Text style={styles.hintText}>(กรอกตามหน้าสมุดบัญชีจริง — ใช้ชื่อบุคคลอื่นหรือนิติบุคคลได้)</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="กรอกชื่อ-นามสกุล หรือชื่อบริษัทตามหน้าสมุดบัญชีจริง"
                placeholderTextColor="#94A3B8"
                value={bankAccountName}
                onChangeText={setBankAccountName}
              />
            </View>

            {/* Bank Passbook Photo Upload */}
            <View style={[styles.inputGroup, { marginTop: 4 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <TabIcon name="camera" color="#0F172A" size={14} />
                <Text style={styles.label}>
                  รูปถ่ายหน้าสมุดบัญชีธนาคาร (Passbook) <Text style={styles.hintText}>(สำหรับยืนยันการโอนเงิน)</Text>
                </Text>
              </View>
              {passbookPhoto ? (
                <View style={styles.storefrontPreviewCard}>
                  <Image source={{ uri: passbookPhoto }} style={styles.storefrontImg} resizeMode="cover" />
                  <View style={styles.storefrontActionsRow}>
                    <TouchableOpacity style={styles.storefrontChangeBtn} onPress={handlePickPassbookImage} activeOpacity={0.8}>
                      <Text style={styles.storefrontChangeBtnText}>เปลี่ยนรูปสมุดบัญชี</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.storefrontClearBtn} onPress={() => setPassbookPhoto(null)} activeOpacity={0.8}>
                      <Text style={styles.storefrontClearBtnText}>ลบรูป</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <TouchableOpacity style={styles.storefrontUploadArea} onPress={handlePickPassbookImage} activeOpacity={0.8}>
                  <TabIcon name="bank" color="#0F172A" size={28} style={{ marginBottom: 6 }} />
                  <Text style={styles.storefrontUploadTitle}>แตะเพื่อเลือกรูปถ่ายหน้าสมุดบัญชีธนาคาร</Text>
                  <Text style={styles.storefrontUploadSub}>ถ่ายให้เห็นเลขบัญชีและชื่อบัญชีชัดเจน (JPG, PNG)</Text>
                </TouchableOpacity>
              )}
            </View>

            <View style={styles.divider} />

            {/* ========================================================================= */}
            {/* OPTIONAL SECTION: VAT & THAI TAX ID (100% OPTIONAL FOR NON-VAT SHOPS)     */}
            {/* ========================================================================= */}
            <View
              style={{
                backgroundColor: '#F8FAFC',
                borderRadius: 14,
                borderWidth: 1,
                borderColor: vatEnabled ? '#EAB308' : '#E2E8F0',
                padding: 14,
                marginBottom: 14,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 15, fontWeight: '800', color: '#0F172A' }}>
                    ภาษีมูลค่าเพิ่ม VAT & ใบกำกับภาษี (ไม่บังคับ)
                  </Text>
                  <Text style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
                    ร้านทั่วไปที่ไม่ได้จด ภ.พ.20 ข้ามส่วนนี้ได้เลย • หากเปิดใช้ ระบบคิด GP จากยอดก่อน VAT และคืน VAT 100% ให้ร้าน
                  </Text>
                </View>
                <Switch
                  value={vatEnabled}
                  onValueChange={setVatEnabled}
                  trackColor={{ false: '#CBD5E1', true: '#FACC15' }}
                  thumbColor={vatEnabled ? '#0F172A' : '#FFFFFF'}
                />
              </View>

              {vatEnabled && (
                <View style={{ marginTop: 12, gap: 10 }}>
                  <View>
                    <Text style={styles.label}>
                      เลขประจำตัวผู้เสียภาษี 13 หลัก <Text style={styles.req}>*</Text>
                    </Text>
                    <TextInput
                      style={styles.input}
                      placeholder="เช่น 0105560123454"
                      placeholderTextColor="#94A3B8"
                      keyboardType="number-pad"
                      maxLength={13}
                      value={taxId}
                      onChangeText={(v) => setTaxId(cleanThaiTaxIdDigits(v))}
                    />
                    {taxId.length > 0 && (
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '700',
                          marginTop: 4,
                          color: isValidThaiTaxId(taxId) ? '#166534' : '#DC2626',
                        }}
                      >
                        {isValidThaiTaxId(taxId)
                          ? `✓ เลขผู้เสียภาษีถูกต้อง (${formatThaiTaxId(taxId)})`
                          : 'กรุณากรอกเลขประจำตัวผู้เสียภาษี 13 หลักให้ถูกต้อง'}
                      </Text>
                    )}
                  </View>

                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View style={{ flex: 2 }}>
                      <Text style={styles.label}>ชื่อผู้ประกอบการ / บริษัท (ตาม ภ.พ.20)</Text>
                      <TextInput
                        style={styles.input}
                        placeholder={shopName || 'เว้นว่างเพื่อใช้ชื่อร้าน'}
                        placeholderTextColor="#94A3B8"
                        value={taxRegisteredName}
                        onChangeText={setTaxRegisteredName}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.label}>สาขา</Text>
                      <TextInput
                        style={styles.input}
                        placeholder="สำนักงานใหญ่"
                        placeholderTextColor="#94A3B8"
                        value={taxBranchCode}
                        onChangeText={setTaxBranchCode}
                      />
                    </View>
                  </View>

                  <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
                    <View style={{ width: 100 }}>
                      <Text style={styles.label}>อัตรา VAT (%)</Text>
                      <TextInput
                        style={styles.input}
                        placeholder="7"
                        placeholderTextColor="#94A3B8"
                        keyboardType="decimal-pad"
                        value={vatRate}
                        onChangeText={setVatRate}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.label}>รูปแบบการคิดราคา</Text>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        {(
                          [
                            { id: 'exclusive', label: 'บวกเพิ่ม (แนะนำ)' },
                            { id: 'inclusive', label: 'รวมในราคาแล้ว' },
                          ] as const
                        ).map((m) => (
                          <TouchableOpacity
                            key={m.id}
                            style={{
                              flex: 1,
                              paddingVertical: 10,
                              borderRadius: 10,
                              borderWidth: 1,
                              borderColor: vatMode === m.id ? '#CA8A04' : '#CBD5E1',
                              backgroundColor: vatMode === m.id ? '#FEF9C3' : '#FFFFFF',
                              alignItems: 'center',
                            }}
                            onPress={() => setVatMode(m.id)}
                          >
                            <Text style={{ fontSize: 11, fontWeight: '800', color: '#0F172A' }}>
                              {m.label}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </View>
                  </View>

                  <TouchableOpacity
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      backgroundColor: '#FFFFFF',
                      borderWidth: 1,
                      borderColor: confirmedPorPor20 ? '#16A34A' : '#CBD5E1',
                      borderRadius: 10,
                      padding: 10,
                    }}
                    onPress={() => setConfirmedPorPor20((prev) => !prev)}
                    activeOpacity={0.8}
                  >
                    <Text style={{ fontSize: 16 }}>{confirmedPorPor20 ? '☑️' : '⬜'}</Text>
                    <Text style={{ flex: 1, fontSize: 12, color: '#0F172A', fontWeight: '600' }}>
                      ยืนยันว่าร้านจดทะเบียนภาษีมูลค่าเพิ่ม (ภ.พ.20) จริงตามกฎหมาย เพื่อแสดงเลขผู้เสียภาษีบนใบกำกับภาษีอย่างย่อ (ABB)
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            <View style={styles.divider} />

            {/* ========================================================================= */}
            {/* SECTION 5: CONTRACT & AGREEMENT (FOOD GP vs LAUNDRY TERMS)                */}
            {/* ========================================================================= */}
            <View style={styles.sectionHeader}>
              <View style={styles.sectionBadge}>
                <Text style={styles.sectionBadgeText}>5</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>
                  {businessType === 'laundry'
                    ? 'สัญญาและข้อตกลงร้านซัก-อบผ้า DUMRI Laundry'
                    : 'สัญญาและข้อตกลงค่าบริการ GP แบบขั้นบันได (Tiered GP)'}
                </Text>
                <Text style={styles.sectionSub}>โปรดอ่านข้อตกลงและเงื่อนไขการคิดค่าบริการก่อนยืนยัน</Text>
              </View>
            </View>

            {/* Contract Agreement Box */}
            <View style={styles.contractBox}>
              <View style={styles.contractHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, marginRight: 6 }}>
                  <TabIcon name="book" color="#0F172A" size={16} />
                  <Text style={styles.contractTitle}>
                    {businessType === 'laundry' ? (
                      <>
                        ข้อตกลงบริการซัก-อบผ้า <Text style={{ color: '#0369A1' }}>DUMRI Laundry</Text>
                      </>
                    ) : (
                      <>
                        สัญญาข้อตกลงค่าบริการแพลตฟอร์ม <Text style={{ color: '#B45309' }}>Dumri Delivery</Text>
                      </>
                    )}
                  </Text>
                </View>
                <View style={styles.contractVersionTag}>
                  <Text style={styles.contractVersionText}>สัญญามาตรฐาน 2026</Text>
                </View>
              </View>

              {businessType === 'laundry' ? (
                <View style={styles.rulesList}>
                  <Text style={styles.ruleItem}>
                    • <Text style={{ color: '#0369A1', fontWeight: '800' }}>1. ค่าบริการยุติธรรม GP 0% ค่าตู้/ซอง:</Text> แพลตฟอร์มไม่หักส่วนแบ่ง GP จากค่าเครื่องซัก-อบและค่าน้ำยาซัก-ปรับผ้านุ่ม • ค่าบริการคนซักมาตรฐาน ซัก-อบ 25฿ / ซัก-อบ-พับ 35฿ • หักค่าระบบฝั่งคนซัก 2฿/ออเดอร์ (และฝั่งลูกค้า 2฿/ออเดอร์)
                  </Text>
                  <Text style={styles.ruleItem}>
                    • <Text style={{ color: '#0369A1', fontWeight: '800' }}>2. การชำระผ่านระบบ &amp; กรณีน้ำหนักผ้าเพิ่ม:</Text> ลูกค้าเลือกถังซักและน้ำยาตามที่ร้านตั้งไว้ เมื่อกดสั่งระบบเปิด PromptPay QR ให้ชำระผ่านระบบทันที (ระบบล็อกให้เริ่มหยอดเหรียญหลังชำระแล้ว และหากผ้าน้ำหนักเกินถังสามารถกดแจ้งปรับเพิ่มราคา/ส่วนต่างในแอปได้ทันที) ยอดสุทธิถอนได้ตามรอบ T+1
                  </Text>
                  <Text style={styles.ruleItem}>
                    • <Text style={{ color: '#0369A1', fontWeight: '800' }}>3. มาตรฐานการดูแลผ้า &amp; ถ่ายรูป:</Text> ต้องถ่ายรูปยืนยันก่อนเริ่มซักและก่อนส่งคืนทุกงาน ห้ามสวมรอยพิกัดจุดซักที่มีเจ้าของดูแลอยู่แล้ว หากตรวจพบการทุจริตจะระงับบัญชีถาวรทันที
                  </Text>
                </View>
              ) : (
                <>
                  <Text style={styles.contractIntro}>
                    แพลตฟอร์ม <Text style={{ color: '#B45309', fontWeight: '800' }}>Dumri Delivery</Text> เรียกเก็บค่าบริการส่วนแบ่งยอดขาย (GP) จากร้านค้าพาร์ทเนอร์
                    โดยคิดอัตราแบบ <Text style={{ color: '#0F172A', fontWeight: '800' }}>ขั้นบันไดตามจำนวนออเดอร์สะสมต่อเดือน (Monthly Order Volume)</Text> เพื่อความเป็นธรรมและช่วยเหลือร้านค้าขนาดเล็กในรอบเดือนปฏิทิน:
                  </Text>

                  {/* Tier Breakdown Table */}
                  <View style={styles.tierTable}>
                    {/* Tier 1 */}
                    <View style={[styles.tierRow, styles.tierRowGreen]}>
                      <View style={styles.tierColRank}>
                        <Text style={[styles.tierName, { color: '#0F172A' }]}>ขั้นที่ 1 (Tier 1)</Text>
                        <Text style={styles.tierSub}>ร้านเปิดใหม่ / เริ่มต้น</Text>
                      </View>
                      <View style={styles.tierColOrders}>
                        <Text style={styles.tierOrderCount}>0 – 499 ออเดอร์</Text>
                        <Text style={styles.tierOrderSub}>สะสมในเดือนนั้น</Text>
                      </View>
                      <View style={styles.tierColRate}>
                        <Text style={[styles.tierRateText, { color: '#0F172A' }]}>หัก GP 3.0%</Text>
                        <Text style={styles.tierPayoutText}>ร้านรับสุทธิ 97%</Text>
                      </View>
                    </View>

                    {/* Tier 2 */}
                    <View style={[styles.tierRow, styles.tierRowYellow]}>
                      <View style={styles.tierColRank}>
                        <Text style={[styles.tierName, { color: '#0F172A' }]}>ขั้นที่ 2 (Tier 2)</Text>
                        <Text style={styles.tierSub}>ร้านทั่วไป / ยอดขายเติบโต</Text>
                      </View>
                      <View style={styles.tierColOrders}>
                        <Text style={styles.tierOrderCount}>500 – 999 ออเดอร์</Text>
                        <Text style={styles.tierOrderSub}>สะสมในเดือนนั้น</Text>
                      </View>
                      <View style={styles.tierColRate}>
                        <Text style={[styles.tierRateText, { color: '#0F172A' }]}>หัก GP 7.0%</Text>
                        <Text style={styles.tierPayoutText}>ร้านรับสุทธิ 93%</Text>
                      </View>
                    </View>

                    {/* Tier 3 */}
                    <View style={[styles.tierRow, styles.tierRowOrange]}>
                      <View style={styles.tierColRank}>
                        <Text style={[styles.tierName, { color: '#0F172A' }]}>ขั้นที่ 3 (Tier 3)</Text>
                        <Text style={styles.tierSub}>ร้านยอดนิยม (High Volume)</Text>
                      </View>
                      <View style={styles.tierColOrders}>
                        <Text style={styles.tierOrderCount}>1,000 ออเดอร์ขึ้นไป</Text>
                        <Text style={styles.tierOrderSub}>สะสมในเดือนนั้น</Text>
                      </View>
                      <View style={styles.tierColRate}>
                        <Text style={[styles.tierRateText, { color: '#0F172A' }]}>หัก GP 10.0%</Text>
                        <Text style={styles.tierPayoutText}>ร้านรับสุทธิ 90%</Text>
                      </View>
                    </View>
                  </View>

                  {/* Contract Rules Summary */}
                  <View style={styles.rulesList}>
                    <Text style={styles.ruleItem}>
                      • <Text style={{ color: '#B45309', fontWeight: '800' }}>1. การคิดค่า GP & การรีเซ็ตรอบเดือน:</Text> คิดเฉพาะจากยอดค่าอาหารรวม (Subtotal) ไม่หักจากค่าจัดส่งของไรเดอร์ เริ่มต้นเดือนใหม่ทุกวันที่ 1 เวลา 00:00 น. จะรีเซ็ตเริ่มนับที่ Tier 1 (3%) เสมอ (อัตราค่าบริการระบบและ GP อาจปรับเปลี่ยนได้ตามประกาศของแพลตฟอร์ม)
                    </Text>
                    <Text style={styles.ruleItem}>
                      • <Text style={{ color: '#B45309', fontWeight: '800' }}>2. การรับเงิน & รอบการถอนเงิน:</Text> ยอดชำระผ่านพร้อมเพย์ QR จะเข้าสู่ระบบแพลตฟอร์มก่อนและสะสมในกระเป๋าเงินร้านค้า โดยร้านค้าสามารถแจ้งถอนเงินได้ตลอดเวลาใน <Text style={{ color: '#0F172A', fontWeight: '800' }}>ยอดก่อนสรุปรายวัน (ยอดขายของวันนี้จะสามารถถอนได้ในวันพรุ่งนี้)</Text> ส่วนออเดอร์เงินสด (เปิดให้ลูกค้าทุกกลุ่มรวมถึงลูกค้าใหม่ยอดรวมไม่เกิน 500 บาท ยกเว้นเบอร์ที่เคยถูกแบนและปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น) หักผ่านกระเป๋าเติมเงินไรเดอร์ล่วงหน้า (Rider Prepaid 100%) ร้านค้าจึงรับยอดขายแบบไร้เงินสดหน้าร้านและโอนสุทธิเข้าบัญชีในวันถัดไป (T+1)
                    </Text>
                    <Text style={styles.ruleItem}>
                      • <Text style={{ color: '#B45309', fontWeight: '800' }}>3. กฎการยกเลิกออเดอร์ & การสลับไรเดอร์:</Text> ลูกค้ากดยกเลิกได้เฉพาะ <Text style={{ color: '#0F172A', fontWeight: '800' }}>ก่อนร้านค้ากดรับออเดอร์</Text> เท่านั้น หากร้านค้าเป็นฝ่ายกดยกเลิกเองจะไม่มีการชดเชยใดๆ และหากร้านค้าทำอาหารแล้วแต่ไรเดอร์ยกเลิก ระบบจะจัดหาไรเดอร์คนใหม่มารับอาหารแทนทันที
                    </Text>
                    <Text style={styles.ruleItem}>
                      • <Text style={{ color: '#B45309', fontWeight: '800' }}>4. กรณีติดต่อลูกค้าปลายทางไม่ได้ & การนำอาหารคืนร้าน:</Text> หากไรเดอร์ไปถึงจุดส่ง (ตรวจพิกัด GPS จริง) โทรหาลูกค้าครบ 3 สาย และรอครบ 10 นาทีแล้วยังติดต่อไม่ได้และไม่มีข้อความในแชท ไรเดอร์จะต้อง <Text style={{ color: '#0F172A', fontWeight: '800' }}>นำอาหารกลับมาส่งคืนที่ร้านค้า พร้อมตรวจพิกัด GPS กลับถึงร้านและถ่ายรูปยืนยันการคืนอาหารให้ร้านค้า</Text> โดยไรเดอร์และร้านค้ายังได้รับเงินชดเชยครบทุกครั้งที่ทำตามขั้นตอน GPS + รูปถ่าย ส่วนลูกค้าจะถูกแจ้งเตือน (1/3, 2/3, 3/3) และแบนเบอร์อัตโนมัติเมื่อไม่รับของติดต่อกันครบ 3 ครั้ง (รับของสำเร็จคั่นกลางรีเซ็ตการนับเป็น 0 • แอดมินแบนเองหรือปลดแบนพร้อม Audit Log ได้)
                    </Text>
                    <Text style={styles.ruleItem}>
                      • <Text style={{ color: '#B45309', fontWeight: '800' }}>5. มาตรฐานร้านค้า & การตรวจสอบอนุมัติ:</Text> ร้านค้าต้องมีหน้าร้านจริง ปักหมุด GPS ตรงจุดจริง และรอแอดมินตรวจสอบอนุมัติก่อนเปิดขาย ยึดหลัก <Text style={{ color: '#0F172A', fontWeight: '800' }}>"ห้ามเอาเปรียบผู้บริโภคและไรเดอร์"</Text> ห้ามสร้างออเดอร์เท็จหรือฮั้วกับไรเดอร์เพื่อเบิกเงินชดเชย หากตรวจพบจะถูกระงับบัญชีถาวรและดำเนินคดีตามกฎหมาย
                    </Text>
                  </View>
                </>
              )}

              {/* Claim Rules & Troubleshooting Summary (Rule #56) */}
              <View
                style={{
                  backgroundColor: '#F0F9FF',
                  borderWidth: 1,
                  borderColor: '#BAE6FD',
                  borderRadius: 12,
                  padding: 12,
                  marginTop: 12,
                  marginBottom: 8,
                  gap: 6,
                }}
              >
                <Text style={{ color: '#0369A1', fontSize: 13, fontWeight: '800' }}>
                  กฎการเคลมและแนวทางแก้ไขข้อผิดพลาดของร้านค้า
                </Text>
                {getSignupClaimHighlights('merchant').map((rule) => (
                  <Text key={rule.id} style={{ color: '#1E293B', fontSize: 12, lineHeight: 17 }}>
                    • <Text style={{ fontWeight: '800', color: '#0F172A' }}>{rule.id} {rule.title}:</Text> {rule.summary}
                  </Text>
                ))}
                <TouchableOpacity
                  onPress={() => setHelpGuideVisible(true)}
                  activeOpacity={0.8}
                  style={{
                    marginTop: 4,
                    backgroundColor: '#FFFFFF',
                    borderWidth: 1,
                    borderColor: '#7DD3FC',
                    borderRadius: 9,
                    paddingVertical: 9,
                    paddingHorizontal: 12,
                    alignItems: 'center',
                    flexDirection: 'row',
                    justifyContent: 'center',
                    gap: 6,
                  }}
                >
                  <TabIcon name="search" size={14} color="#0369A1" />
                  <Text style={{ color: '#0369A1', fontSize: 12, fontWeight: '800' }}>
                    อ่านคู่มือแก้ปัญหาและกฎการเคลมฉบับเต็ม (ค้นหาได้)
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Agreement Checkbox */}
              <TouchableOpacity
                style={styles.checkboxRow}
                onPress={() => setAgreedGpTier(!agreedGpTier)}
                activeOpacity={0.8}
              >
                <View style={[styles.checkboxSquare, agreedGpTier && styles.checkboxSquareChecked]}>
                  {agreedGpTier && <TabIcon name="check" color="#000000" size={14} />}
                </View>
                <Text style={styles.checkboxLabel}>
                  {businessType === 'laundry' ? (
                    <>
                      ข้าพเจ้าได้อ่าน เข้าใจ และ<Text style={{ color: '#0F172A', fontWeight: '800' }}>ยินยอมปฏิบัติตามกฎระเบียบการเงิน กฎการเคลมและแนวทางแก้ไขข้อผิดพลาด เงื่อนไขบริการซัก-อบผ้า (GP 0% ค่าตู้/ซอง + ค่าระบบ 2฿/ออเดอร์) และมาตรฐานความซื่อสัตย์</Text> ของ <Text style={{ color: '#0369A1', fontWeight: '800' }}>DUMRI Laundry</Text> ทุกประการ
                    </>
                  ) : (
                    <>
                      ข้าพเจ้าได้อ่าน เข้าใจ และ<Text style={{ color: '#0F172A', fontWeight: '800' }}>ยินยอมปฏิบัติตามกฎระเบียบการเงิน การยกเลิกออเดอร์ การรับคืนอาหาร กฎการเคลมและแนวทางแก้ไขข้อผิดพลาด และสัญญาค่าบริการ GP แบบขั้นบันได (3% / 7% / 10%)</Text> ของ <Text style={{ color: '#B45309', fontWeight: '800' }}>Dumri Delivery</Text> ทุกประการ
                    </>
                  )}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Submit Button */}
            <TouchableOpacity
              style={[styles.submitBtn, (!agreedGpTier || loading) && styles.submitBtnDisabled]}
              onPress={handleRegister}
              disabled={!agreedGpTier || loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator color={agreedGpTier ? '#000000' : '#FFFFFF'} size="small" />
              ) : (
                <Text style={[styles.submitBtnText, !agreedGpTier && styles.submitBtnTextDisabled]}>
                  {isEditMode
                    ? 'บันทึกการแก้ไขและส่งตรวจสอบใหม่'
                    : businessType === 'laundry'
                      ? 'ยืนยันการสมัครเปิดร้านซัก-อบผ้า'
                      : 'ยืนยันการสมัครเปิดร้านค้า'}
                </Text>
              )}
            </TouchableOpacity>

            {/* Bottom Link back to status or login */}
            <View style={styles.bottomLinkRow}>
              <Text style={styles.bottomLinkSub}>
                {isEditMode || isOAuthLinked ? 'ต้องการกลับไปดูสถานะคำขอ?' : 'มีบัญชีร้านค้าอยู่แล้ว?'}
              </Text>
              <TouchableOpacity
                onPress={() =>
                  router.replace(
                    isEditMode || isOAuthLinked ? '/pending-approval' : '/(auth)/login'
                  )
                }
              >
                <Text style={styles.bottomLinkAction}>
                  {isEditMode || isOAuthLinked ? 'กลับหน้าสถานะอนุมัติ →' : 'เข้าสู่ระบบที่นี่ →'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
      <PartnerHelpGuideModal
        visible={helpGuideVisible}
        onClose={() => setHelpGuideVisible(false)}
        audience="merchant"
      />

      {/* Full-Screen In-App Map Pin Picker Modal (Zero Scroll Interference) */}
      <Modal
        visible={fullMapVisible}
        animationType="slide"
        onRequestClose={() => setFullMapVisible(false)}
      >
        <SafeAreaView style={{ flex: 1, backgroundColor: '#FFFFFF' }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 14,
              paddingVertical: 12,
              borderBottomWidth: 1,
              borderBottomColor: '#E2E8F0',
              backgroundColor: '#FFFFFF',
            }}
          >
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={{ fontSize: 15.5, fontWeight: '900', color: '#0F172A' }}>
                ปักหมุดตำแหน่ง{businessType === 'laundry' ? 'ร้านซัก-อบผ้า' : 'หน้าร้านค้า'}
              </Text>
              <Text style={{ fontSize: 11.5, color: '#64748B', marginTop: 2 }}>
                แตะแผนที่หรือลากปลายหมุดให้ตรงจุดตั้งร้านจริง (กด 🛰️ ดาวเทียม มุมขวาล่างเพื่อดูหลังคาได้)
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setFullMapVisible(false)}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 8,
                backgroundColor: '#F1F5F9',
              }}
            >
              <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0F172A' }}>✕ ปิด</Text>
            </TouchableOpacity>
          </View>

          <View style={{ flex: 1, padding: 12 }}>
            <CustomerGoogleMapPinPicker
              lat={parsedLat}
              lng={parsedLng}
              addressLabel={
                pinnedResolvedAddress ||
                shopName.trim() ||
                (businessType === 'laundry' ? 'หมุดร้านซัก-อบผ้าของคุณ' : 'หมุดหน้าร้านค้าของคุณ')
              }
              height={460}
              isPinConfirmed={isPinConfirmed}
              syncVersion={mapSyncVersion}
              showConfirmBar={false}
              isRefreshingGps={fetchingGps}
              pinLockedSubLabel="✓ ล็อกหมุดหน้าร้านแล้ว"
              onRequestGpsRefresh={handleUseCurrentLocation}
              onPinChange={(pin) => {
                const bestAddr = pin.fullAddressText || pin.addressText;
                applyPinnedCoordinates(pin.lat, pin.lng, bestAddr, {
                  forceSyncMap: false,
                  markConfirmed: Boolean(pin.isGpsRecenter),
                });
              }}
            />

            <View
              style={{
                marginTop: 12,
                backgroundColor: '#F8FAFC',
                borderWidth: 1,
                borderColor: '#CBD5E1',
                borderRadius: 12,
                padding: 12,
                gap: 4,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '900', color: '#0F172A' }}>
                📍 พื้นที่ตามหมุด:{' '}
                <Text style={{ color: '#15803D' }}>
                  {hasValidCoords
                    ? resolvedPinAreaLabel || 'กำลังถอดรหัสอำเภอ/จังหวัด...'
                    : 'แตะบนแผนที่เพื่อเลือกจุดปักหมุด'}
                </Text>
              </Text>
              <Text style={{ fontSize: 12, color: '#334155' }} numberOfLines={2}>
                {pinnedResolvedAddress || addressText || `${parsedLat.toFixed(6)}, ${parsedLng.toFixed(6)}`}
              </Text>
              <Text style={{ fontSize: 11, color: '#64748B', fontWeight: '600' }}>
                พิกัด: {parsedLat.toFixed(6)}, {parsedLng.toFixed(6)}
              </Text>
            </View>

            <TouchableOpacity
              style={{
                marginTop: 12,
                backgroundColor: '#FACC15',
                borderWidth: 1.5,
                borderColor: '#CA8A04',
                borderRadius: 12,
                paddingVertical: 13,
                alignItems: 'center',
                justifyContent: 'center',
              }}
              onPress={() => {
                if (!hasValidCoords) {
                  applyPinnedCoordinates(parsedLat, parsedLng, pinnedResolvedAddress, {
                    forceSyncMap: true,
                    markConfirmed: true,
                  });
                } else {
                  setIsPinConfirmed(true);
                  if (pinnedResolvedAddress && !hasUserTypedAddressRef.current) {
                    setAddressText(pinnedResolvedAddress);
                  }
                }
                setFullMapVisible(false);
              }}
              activeOpacity={0.85}
            >
              <Text style={{ fontSize: 14, fontWeight: '900', color: '#0F172A' }}>
                ✅ ยืนยันตำแหน่งปักหมุดร้านนี้
              </Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  navbar: {
    height: 60,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  backBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
  },
  backBtnText: {
    color: '#334155',
    fontSize: 12,
    fontWeight: '700',
  },
  brandContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandLogo: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandLogoText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 16,
  },
  brandTitle: {
    color: '#B45309',
    fontWeight: '900',
    fontSize: 14,
    letterSpacing: 0.5,
  },
  loginLinkText: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 50,
  },
  heroBanner: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 18,
    padding: 20,
    marginBottom: 16,
  },
  heroTag: {
    alignSelf: 'flex-start',
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    marginBottom: 10,
  },
  heroTagText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  heroTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: '#0F172A',
    marginBottom: 6,
  },
  heroSub: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 20,
  },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 18,
    padding: 18,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 16,
  },
  sectionBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionBadgeText: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '900',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  sectionSub: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2,
  },
  inputGroup: {
    marginBottom: 14,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 6,
  },
  hintText: {
    color: '#334155',
    fontSize: 11,
    fontWeight: '500',
  },
  req: {
    color: '#EF4444',
  },
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    color: '#0F172A',
    fontSize: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 10,
  },
  divider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 18,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  chipActive: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
  },
  chipText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextActive: {
    color: '#0F172A',
    fontWeight: '800',
  },
  prepRow: {
    flexDirection: 'row',
    gap: 8,
  },
  prepBtn: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  prepBtnActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  prepBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  prepBtnTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  gpsCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 6,
  },
  gpsTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  gpsTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  gpsSub: {
    fontSize: 11,
    color: '#0F172A',
    marginTop: 2,
  },
  gpsFetchBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  gpsFetchBtnText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '800',
  },
  gpsInputLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 4,
  },
  gpsInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    color: '#0F172A',
    fontSize: 13,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  presetsBox: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    padding: 10,
    marginBottom: 10,
  },
  presetsTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 6,
  },
  presetChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  mapPresetChip: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  mapPresetChipText: {
    fontSize: 11,
    color: '#0F172A',
    fontWeight: '600',
  },
  liveMapPreviewWrapper: {
    marginTop: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    padding: 10,
  },
  liveMapHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  liveMapTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  liveMapCoords: {
    fontSize: 11,
    fontWeight: '800',
    color: '#B45309',
  },
  mobileMapBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  pinConfirmedInAppCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#22C55E',
    borderRadius: 8,
    padding: 10,
    marginTop: 10,
  },
  checkIconWrap: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#22C55E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinConfirmedTitle: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '800',
  },
  pinConfirmedSub: {
    color: '#475569',
    fontSize: 11,
    marginTop: 2,
  },
  reAdjustPinBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  reAdjustPinBtnText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '700',
  },
  confirmPinActionBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
  },
  confirmPinActionBtnText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '900',
  },
  mapPinGuideNote: {
    color: '#475569',
    fontSize: 11,
    marginTop: 8,
    lineHeight: 16,
  },
  bankSelectedBadge: {
    fontSize: 11,
    color: '#475569',
  },
  bankSearchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingHorizontal: 10,
    marginBottom: 10,
    height: 40,
  },
  searchIconText: {
    fontSize: 14,
    marginRight: 6,
  },
  bankSearchInput: {
    flex: 1,
    color: '#0F172A',
    fontSize: 13,
    paddingVertical: 4,
  },
  clearSearchBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: '#F1F5F9',
    borderRadius: 6,
  },
  clearSearchBtnText: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '600',
  },
  noBankFoundBox: {
    width: '100%',
    padding: 14,
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  noBankFoundText: {
    color: '#64748B',
    fontSize: 12,
  },
  resetBankBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#F1F5F9',
    borderRadius: 6,
  },
  resetBankBtnText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '700',
  },
  bankChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  bankChipActive: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
  },
  bankChipText: {
    color: '#0F172A',
    fontSize: 12,
    fontWeight: '600',
  },
  bankChipTextActive: {
    color: '#0F172A',
    fontWeight: '800',
  },

  // Contract Styles
  contractBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
  },
  contractHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  contractTitle: {
    fontSize: 15.5,
    fontWeight: '900',
    color: '#0F172A',
    flex: 1,
    marginRight: 8,
  },
  contractVersionTag: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  contractVersionText: {
    fontSize: 11.5,
    color: '#0F172A',
    fontWeight: '700',
  },
  contractIntro: {
    fontSize: 13.5,
    color: '#0F172A',
    lineHeight: 21,
    marginBottom: 14,
  },
  tierTable: {
    gap: 10,
    marginBottom: 14,
  },
  tierRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderWidth: 1,
  },
  tierRowGreen: {
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  tierRowYellow: {
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  tierRowOrange: {
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  tierColRank: {
    flex: 1.35,
  },
  tierName: {
    fontSize: 14,
    fontWeight: '900',
    color: '#0F172A',
  },
  tierSub: {
    fontSize: 11.5,
    color: '#0F172A',
    marginTop: 2,
  },
  tierColOrders: {
    flex: 1.35,
    alignItems: 'center',
  },
  tierOrderCount: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  tierOrderSub: {
    fontSize: 11.5,
    color: '#0F172A',
    marginTop: 2,
  },
  tierColRate: {
    flex: 1.3,
    alignItems: 'flex-end',
  },
  tierRateText: {
    fontSize: 14.5,
    fontWeight: '900',
    color: '#0F172A',
  },
  tierPayoutText: {
    fontSize: 11.5,
    color: '#0F172A',
    fontWeight: '600',
    marginTop: 2,
  },
  rulesList: {
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 12,
    gap: 8,
    marginBottom: 16,
  },
  ruleItem: {
    fontSize: 13,
    color: '#0F172A',
    lineHeight: 20,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 12,
    gap: 12,
  },
  checkboxSquare: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#71717A',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    backgroundColor: '#F8FAFC',
  },
  checkboxSquareChecked: {
    borderColor: '#FACC15',
    backgroundColor: '#FACC15',
  },
  checkMark: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 14,
  },
  checkboxLabel: {
    flex: 1,
    fontSize: 13.5,
    color: '#0F172A',
    lineHeight: 20,
  },
  submitBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  submitBtnDisabled: {
    backgroundColor: '#F1F5F9',
    borderColor: '#CBD5E1',
  },
  submitBtnText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  submitBtnTextDisabled: {
    color: '#64748B',
  },
  bottomLinkRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  bottomLinkSub: {
    color: '#475569',
    fontSize: 13,
  },
  bottomLinkAction: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
  },
  storefrontNoteCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
  },
  storefrontNoteText: {
    fontSize: 11,
    color: '#334155',
    lineHeight: 17,
  },
  storefrontPreviewCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 10,
  },
  storefrontImg: {
    width: '100%',
    height: 180,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    marginBottom: 10,
  },
  storefrontActionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  storefrontChangeBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  storefrontChangeBtnText: {
    color: '#B45309',
    fontSize: 12,
    fontWeight: '700',
  },
  storefrontClearBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 8,
    alignItems: 'center',
  },
  storefrontClearBtnText: {
    color: '#DC2626',
    fontSize: 12,
    fontWeight: '700',
  },
  storefrontEmptyCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 14,
  },
  storefrontUploadArea: {
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderStyle: 'dashed',
    borderRadius: 10,
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F1F5F9',
    marginBottom: 12,
  },
  storefrontUploadTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 2,
  },
  storefrontUploadSub: {
    fontSize: 11,
    color: '#475569',
  },
  storefrontPresetsBox: {
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 10,
  },
  storefrontPresetsLabel: {
    fontSize: 11,
    color: '#475569',
    marginBottom: 6,
    fontWeight: '600',
  },
  storefrontPresetsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  presetChip: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  presetChipText: {
    fontSize: 11,
    color: '#0F172A',
    fontWeight: '600',
  },
  oauthLinkedCard: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  oauthLinkedTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#065F46',
    marginBottom: 4,
  },
  oauthLinkedSub: {
    fontSize: 12,
    color: '#047857',
    lineHeight: 17,
  },
  oauthQuickBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  oauthQuickTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 10,
  },
  oauthQuickRow: {
    flexDirection: 'row',
    gap: 8,
  },
  oauthQuickBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  oauthQuickBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  oauthQuickBtnFb: {
    flex: 1,
    backgroundColor: '#1877F2',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  oauthQuickBtnFbText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
