import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { pickImageWithSourceChoice } from '../src/utils/imagePickerHelper';
import { isValidThaiPhone, normalizeThaiPhone } from '../src/utils/phoneUtils';
import { useAuth } from '../src/context/AuthContext';
import { useUserLocation, isLocatingPlaceholder } from '../src/utils/userLocation';
import { calculateDistanceKm, LAUNCH_HUB_COORDINATES } from '../src/utils/pricing';
import { PlatformSettingsService } from '../src/services/platformSettingsService';
import { LaundryService, type PublicLaundryProvider } from '../src/services/laundryService';
import {
  DEFAULT_LAUNDRY_TIERS,
  LAUNDRY_SACHET_QTY_OPTIONS,
  calculateLaundryQuote,
  type LaundryServiceMode,
} from '../src/utils/laundryPricing';
import { CompactSelectDropdown, type SelectOption } from '../src/components/CompactSelectDropdown';
import { ScreenGuideHelpButton } from '../src/components/ScreenGuideHelpButton';
import { ServiceTileSvgIcon } from '../src/components/CustomerGrabIcons';
import { BankLogo } from '../src/components/BankLogo';
import { TabIcon } from '../src/components/TabIcon';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';
import { useFeatureFlag } from '../src/hooks/useFeatureFlag';
import { resolveGeographyFromInput } from '../src/constants/thaiGeography';
import { showAlert } from '../src/utils/alert';
import { makeFontStyle } from '../src/theme/typography';
import { useLanguage } from '../src/context/LanguageContext';

export default function LaundryOrderCreateScreen() {
  const router = useRouter();
  const { language, tr } = useLanguage();
  const { profile, updateProfile } = useAuth();
  const [contactPhoneInput, setContactPhoneInput] = useState(() =>
    isValidThaiPhone(profile?.phone) ? normalizeThaiPhone(profile?.phone) : ''
  );

  useEffect(() => {
    if (isValidThaiPhone(profile?.phone)) {
      setContactPhoneInput(normalizeThaiPhone(profile?.phone));
    }
  }, [profile?.phone]);
  const { coords, locationName, refreshLocation } = useUserLocation();
  const sheetBottomPad = useSafeSheetPadding(24);
  const geoContext = useMemo(
    () =>
      resolveGeographyFromInput({
        address: locationName,
        lat: coords?.lat,
        lng: coords?.lng,
      }),
    [locationName, coords?.lat, coords?.lng]
  );
  const { enabled: laundryEnabled, loading: laundryFlagLoading } = useFeatureFlag(
    'LAUNDRY_SERVICE_ENABLED',
    {
      provinceCode: geoContext?.province_code,
      districtCode: geoContext?.district_code,
      addressText: locationName,
      lat: coords?.lat,
      lng: coords?.lng,
    }
  );

  const cachedInitialProviders = LaundryService.getCachedPublicProvidersSync(false);
  const [providers, setProviders] = useState<PublicLaundryProvider[]>(
    () => cachedInitialProviders ?? []
  );
  const [loadingProviders, setLoadingProviders] = useState<boolean>(
    () => !cachedInitialProviders
  );
  const [selectedProviderId, setSelectedProviderId] = useState<number>(() => {
    if (!cachedInitialProviders || cachedInitialProviders.length === 0) return 0;
    const openOne = cachedInitialProviders.find((p) => p.is_open) || cachedInitialProviders[0];
    return openOne.user_id;
  });

  const [selectedTierCode, setSelectedTierCode] = useState<string>('');
  const [serviceMode, setServiceMode] = useState<LaundryServiceMode>('wash_dry');
  const [detergentQty, setDetergentQty] = useState<number>(2);
  const [softenerQty, setSoftenerQty] = useState<number>(2);
  const [pickupAddress, setPickupAddress] = useState<string>('');
  const [customerNote, setCustomerNote] = useState<string>('');
  const [basketPhotoUri, setBasketPhotoUri] = useState<string>('');
  const [basketPhotoBase64, setBasketPhotoBase64] = useState<string | null>(null);
  const [pocketChecked, setPocketChecked] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const isSubmittingRef = useRef<boolean>(false);

  const [feeSettings, setFeeSettings] = useState(() => PlatformSettingsService.getSettingsSync());

  useEffect(() => {
    if (locationName && !isLocatingPlaceholder(locationName) && !pickupAddress) {
      setPickupAddress(locationName);
    }
  }, [locationName, pickupAddress]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [provList, settings] = await Promise.all([
          LaundryService.listPublicProviders(false),
          PlatformSettingsService.getSettings(),
        ]);
        if (!active) return;
        setProviders(provList);
        setFeeSettings(settings);
        if (provList.length > 0) {
          const openOne = provList.find((p) => p.is_open) || provList[0];
          setSelectedProviderId((prev) =>
            prev > 0 && provList.some((p) => p.user_id === prev) ? prev : openOne.user_id
          );
        }
      } catch (err: any) {
        if (active) {
          console.warn('Load laundry providers warning:', err?.message);
        }
      } finally {
        if (active) setLoadingProviders(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, []);

  const selectedProvider = useMemo(
    () => providers.find((p) => p.user_id === selectedProviderId) || providers[0] || null,
    [providers, selectedProviderId]
  );

  // Reset wash_dry_fold back to wash_dry when switching to a provider that does not support folding
  useEffect(() => {
    if (selectedProvider && !selectedProvider.laundry_supports_fold && serviceMode === 'wash_dry_fold') {
      setServiceMode('wash_dry');
    }
  }, [selectedProvider, serviceMode]);

  const activeTiers = useMemo(() => {
    const raw =
      selectedProvider?.tiers && selectedProvider.tiers.length > 0
        ? selectedProvider.tiers
        : DEFAULT_LAUNDRY_TIERS;
    return [...raw].sort(
      (a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || a.max_weight_kg - b.max_weight_kg
    );
  }, [selectedProvider]);

  useEffect(() => {
    if (activeTiers.length === 0) return;
    if (!selectedTierCode || !activeTiers.some((t) => t.tier_code === selectedTierCode)) {
      const preferred =
        activeTiers.find((t) => Number(t.max_weight_kg) >= 12 && Number(t.max_weight_kg) <= 15) ||
        activeTiers[0];
      setSelectedTierCode(preferred.tier_code);
    }
  }, [activeTiers, selectedTierCode]);

  const selectedTier = useMemo(() => {
    return activeTiers.find((t) => t.tier_code === selectedTierCode) || activeTiers[0];
  }, [activeTiers, selectedTierCode]);

  const selectedDrumWeightKg = Number(selectedTier?.max_weight_kg || 14);

  const userLat = coords?.lat ?? LAUNCH_HUB_COORDINATES.siThat.lat;
  const userLng = coords?.lng ?? LAUNCH_HUB_COORDINATES.siThat.lng;

  const distanceKm = useMemo(() => {
    if (!selectedProvider) return 1.0;
    return calculateDistanceKm(selectedProvider.lat, selectedProvider.lng, userLat, userLng);
  }, [selectedProvider, userLat, userLng]);

  const quote = useMemo(() => {
    return calculateLaundryQuote({
      distanceKm,
      weightKg: selectedDrumWeightKg,
      washCoinFee: selectedTier?.wash_price ?? 50,
      dryCoinFee: selectedTier?.dry_price ?? 40,
      detergentQty,
      detergentUnitPrice: selectedProvider?.detergent_sachet_price ?? 5,
      softenerQty,
      softenerUnitPrice: selectedProvider?.softener_sachet_price ?? 5,
      serviceMode,
      washDryServiceFee: feeSettings.laundry_wash_dry_fee ?? 25,
      washDryFoldServiceFee: feeSettings.laundry_wash_dry_fold_fee ?? 35,
      customerPlatformFee: feeSettings.laundry_platform_fee ?? 2,
      merchantPlatformFee: feeSettings.laundry_platform_fee ?? 2,
      overweightRatePerKg: feeSettings.laundry_overweight_per_kg ?? 5,
    });
  }, [distanceKm, selectedDrumWeightKg, selectedTier, detergentQty, softenerQty, selectedProvider, serviceMode, feeSettings]);

  const providerOptions: SelectOption<number>[] = useMemo(
    () =>
      providers.map((p) => ({
        value: p.user_id,
        label: p.shop_name,
        sublabel:
          p.laundry_provider_mode === 'owner_managed'
            ? tr(
                `ร้านซักผ้าดูแลเอง • ${p.is_open ? 'เปิดรับงาน' : 'ปิดชั่วคราว'}`,
                `Store-managed laundry • ${p.is_open ? 'Open' : 'Temporarily closed'}`
              )
            : tr(
                `พาร์ทเนอร์ KYC @ ตู้ซัก 24 ชม. • ${p.is_open ? 'เปิดรับงาน' : 'ปิดชั่วคราว'}`,
                `KYC Washer @ 24h Laundromat • ${p.is_open ? 'Open' : 'Temporarily closed'}`
              ),
      })),
    [providers, language]
  );

  const drumTierOptions: SelectOption<string>[] = useMemo(
    () =>
      activeTiers.map((t) => ({
        value: t.tier_code,
        label: `${t.label} (฿${Number(t.wash_price || 0) + Number(t.dry_price || 0)})`,
        sublabel: tr(
          `รองรับไม่เกิน ${t.max_weight_kg} กก. • ซัก ฿${t.wash_price}/${t.wash_duration_min}น. + อบ ฿${t.dry_price}/${t.dry_duration_min}น.`,
          `Up to ${t.max_weight_kg} kg • Wash ฿${t.wash_price}/${t.wash_duration_min}m + Dry ฿${t.dry_price}/${t.dry_duration_min}m`
        ),
      })),
    [activeTiers, language]
  );

  const detergentOptions: SelectOption<number>[] = useMemo(
    () =>
      LAUNDRY_SACHET_QTY_OPTIONS.map((o) => ({
        value: o.value,
        label:
          o.value === 0
            ? tr(o.label, '0 sachets (bring my own)')
            : tr(
                `${o.label} (${o.value * (selectedProvider?.detergent_sachet_price ?? 5)}฿)`,
                `${o.value} ${o.value === 1 ? 'sachet' : 'sachets'} (฿${o.value * (selectedProvider?.detergent_sachet_price ?? 5)})`
              ),
      })),
    [selectedProvider, language]
  );

  const softenerOptions: SelectOption<number>[] = useMemo(
    () =>
      LAUNDRY_SACHET_QTY_OPTIONS.map((o) => ({
        value: o.value,
        label:
          o.value === 0
            ? tr(o.label, '0 sachets (bring my own)')
            : tr(
                `${o.label} (${o.value * (selectedProvider?.softener_sachet_price ?? 5)}฿)`,
                `${o.value} ${o.value === 1 ? 'sachet' : 'sachets'} (฿${o.value * (selectedProvider?.softener_sachet_price ?? 5)})`
              ),
      })),
    [selectedProvider, language]
  );

  const handlePickBasketPhoto = async () => {
    try {
      const asset = await pickImageWithSourceChoice({
        title: tr('ถ่ายรูปตะกร้าผ้า', 'Attach Basket Photo'),
        message: tr(
          'เลือกรูปจากกล้องหรือคลังภาพ (บีบอัดอัตโนมัติ)',
          'Choose from camera or gallery (auto-compressed)'
        ),
        preset: 'delivery_proof',
        allowsEditing: false,
        base64: true,
      });
      if (asset?.uri) {
        setBasketPhotoUri(asset.uri);
        setBasketPhotoBase64(asset.base64 ? `data:image/jpeg;base64,${asset.base64}` : null);
      }
    } catch (err: any) {
      showAlert(
        tr('เลือกรูปไม่สำเร็จ', 'Failed to Select Image'),
        err?.message || tr('กรุณาลองใหม่อีกครั้ง', 'Please try again')
      );
    }
  };

  const handleSubmit = async () => {
    if (!profile?.id) {
      showAlert(
        tr('กรุณาเข้าสู่ระบบ', 'Sign In Required'),
        tr('เข้าสู่ระบบด้วยบัญชีลูกค้าก่อนเรียกบริการซัก-อบผ้า', 'Please sign in with a customer account before booking laundry.')
      );
      return;
    }
    const needsReachablePhone = !isValidThaiPhone(profile?.phone);
    const candidatePhone = needsReachablePhone ? contactPhoneInput : profile.phone;
    if (!isValidThaiPhone(candidatePhone)) {
      showAlert(
        tr('กรุณาระบุเบอร์โทรศัพท์ติดต่อ', 'Contact Phone Required'),
        tr(
          'กรุณากรอกเบอร์โทรศัพท์มือถือไทยที่ไรเดอร์ติดต่อได้จริง (9–10 หลัก เช่น 0812345678)',
          'Please enter a valid 9–10 digit Thai mobile number so the rider can contact you.'
        )
      );
      return;
    }
    const normalizedPhone = normalizeThaiPhone(candidatePhone);
    if (!selectedProvider) {
      showAlert(
        tr('ยังไม่มีร้านซัก-อบผ้าเปิดให้บริการ', 'No Laundry Providers Available'),
        tr('โปรดรอร้านซักผ้าหรือพาร์ทเนอร์ผ่าน KYC ในพื้นที่ของคุณ', 'Please wait for verified laundry partners to open in your area.')
      );
      return;
    }
    if (!selectedProvider.is_open) {
      showAlert(
        tr('ร้านปิดรับงานชั่วคราว', 'Provider Temporarily Closed'),
        tr('กรุณาเลือกร้านซักผ้าหรือพาร์ทเนอร์รายอื่นที่กำลังเปิดรับงาน', 'Please select another open laundry provider.')
      );
      return;
    }
    if (!basketPhotoUri && !basketPhotoBase64) {
      showAlert(
        tr('กรุณาถ่ายรูปตะกร้าผ้า', 'Basket Photo Required'),
        tr('ระบบต้องแนบรูปตะกร้าผ้าจริงให้ร้านและไรเดอร์ดูก่อนเริ่มรับงาน', 'Please attach a photo of your laundry basket for the rider and washer.')
      );
      return;
    }
    if (!pocketChecked) {
      showAlert(
        tr('กรุณายืนยันการตรวจกระเป๋าผ้า', 'Safety Check Required'),
        tr('โปรดติ๊กยืนยันว่าได้ตรวจกระเป๋าเสื้อกางเกงและแยกผ้าสีตกเรียบร้อยแล้ว', 'Please confirm pockets are checked and color-bleed items are separated.')
      );
      return;
    }

    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    try {
      setSubmitting(true);
      if (needsReachablePhone) {
        try {
          await updateProfile({ phone: normalizedPhone });
        } catch {}
      }
      const created = await LaundryService.createLaundryOrder({
        customerId: Number(profile.id),
        customerName: profile.full_name || tr('ลูกค้า DUMRI', 'DUMRI Customer'),
        customerPhone: normalizedPhone,
        pickupAddress: pickupAddress.trim() || locationName || tr('จุดรับผ้าตามพิกัด GPS', 'GPS pickup pin'),
        pickupLat: userLat,
        pickupLng: userLng,
        provider: selectedProvider,
        estimatedWeightKg: selectedDrumWeightKg,
        estimatedTier: selectedTier,
        serviceMode,
        detergentQty,
        softenerQty,
        basketPhotoUri,
        basketPhotoBase64,
        pocketChecked,
        customerNote,
      });
      router.replace(`/laundry-order?id=${created.id}` as any);
    } catch (err: any) {
      showAlert(
        tr('ส่งคำสั่งซักไม่สำเร็จ', 'Failed to Create Order'),
        err?.message || tr('กรุณาลองใหม่อีกครั้ง', 'Please try again')
      );
    } finally {
      isSubmittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer} edges={['top', 'bottom']}>
      {/* Style A Clean Gold & Sky Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(customer)' as any)
          }
        >
          <Text style={styles.backText}>←</Text>
        </TouchableOpacity>
        <View style={styles.headerTitleWrap}>
          <ServiceTileSvgIcon type="laundry" size={30} />
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>{tr('บริการซัก-อบผ้า DUMRI', 'DUMRI Wash & Dry')}</Text>
            <Text style={styles.headerSub}>
              {tr('เลือกถังซักของร้าน · สั่งปุ๊บสแกนจ่าย QR ผ่านระบบได้ทันที', 'Pick drum size · Order & pay PromptPay QR instantly')}
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <ScreenGuideHelpButton app="customer" topic="customer_laundry" variantStyle="light" compact />
          <View style={styles.skyPill}>
            <Text style={styles.skyPillText}>{tr('GP 0% ค่าตู้', '0% Machine GP')}</Text>
          </View>
        </View>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: sheetBottomPad }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {laundryFlagLoading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#0F766E" />
            <Text style={styles.mutedText}>
              {tr('กำลังตรวจสอบสถานะการเปิดให้บริการในพื้นที่...', 'Checking laundry service availability...')}
            </Text>
          </View>
        ) : !laundryEnabled ? (
          <View style={styles.card}>
            <View style={{ alignItems: 'center', paddingVertical: 20, gap: 10 }}>
              <ServiceTileSvgIcon type="laundry" size={48} />
              <Text style={styles.cardTitle}>
                {tr('บริการซัก-อบผ้าปิดปรับปรุงชั่วคราวในพื้นที่นี้', 'DUMRI Laundry Temporarily Paused in Your Area')}
              </Text>
              <Text style={[styles.mutedText, { textAlign: 'center', lineHeight: 20 }]}>
                {tr(
                  'ระบบปิดให้บริการรับซัก-อบผ้าชั่วคราวตามการตั้งค่าพื้นที่ของศูนย์ควบคุม กรุณาตรวจสอบอีกครั้งในภายหลัง',
                  'Laundry pick-up & delivery is currently paused in this area. Please check back soon.'
                )}
              </Text>
              <TouchableOpacity
                style={[styles.photoBtnOutline, { paddingHorizontal: 18, marginTop: 6 }]}
                onPress={() => (router.canGoBack() ? router.back() : router.replace('/(customer)' as any))}
              >
                <Text style={styles.photoBtnOutlineText}>{tr('← กลับหน้าแรก', '← Back to Home')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : loadingProviders ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#0F766E" />
            <Text style={styles.mutedText}>
              {tr('กำลังค้นหาร้านซักผ้าและพาร์ทเนอร์ที่ผ่าน KYC...', 'Finding KYC-verified laundry providers...')}
            </Text>
          </View>
        ) : providers.length === 0 ? (
          <View style={styles.card}>
            <View style={{ alignItems: 'center', paddingVertical: 18, gap: 10 }}>
              <ServiceTileSvgIcon type="laundry" size={48} />
              <Text style={styles.cardTitle}>
                {tr('ยังไม่มีร้านซัก-อบผ้าเปิดให้บริการในพื้นที่', 'No Laundry Providers Open Nearby')}
              </Text>
              <Text style={[styles.mutedText, { textAlign: 'center', lineHeight: 20 }]}>
                {tr(
                  'ระบบเปิดรับเฉพาะร้านซักผ้าและพาร์ทเนอร์ที่ผ่านการยืนยันตัวตน (KYC) จริงเท่านั้น สามารถสมัครเป็นผู้รับซักผ้าหารายได้เสริมได้ที่แอป Dumri Merchant',
                  'Only KYC-verified laundry shops & partners are listed. Partner sign-ups are available on the Dumri Merchant app.'
                )}
              </Text>
            </View>
          </View>
        ) : (
          <>
            {/* 1. Provider Picker (Dropdown) */}
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>{tr('1. เลือกร้านซักผ้า / พาร์ทเนอร์รับซัก', '1. Select Laundry Shop / Partner')}</Text>
              <CompactSelectDropdown
                options={providerOptions}
                value={selectedProvider?.user_id ?? 0}
                onSelect={(v) => setSelectedProviderId(Number(v))}
                title={tr('เลือกร้านซักผ้าหรือพาร์ทเนอร์', 'Choose Laundry Provider')}
                placeholder={tr('เลือกร้านใกล้บ้าน', 'Select nearby store')}
              />
              {selectedProvider && (
                <View style={styles.infoBannerSky}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <Text style={[styles.infoBannerSkyTitle, { flexShrink: 1 }]}>
                      {selectedProvider.laundry_provider_mode === 'owner_managed'
                        ? tr('ร้านซักผ้าดูแลโดยเจ้าของร้าน (ล็อกพิกัดร้าน)', 'Owner-managed laundry shop (verified store pin)')
                        : tr('พาร์ทเนอร์รับซักอิสระ (ผ่าน KYC) @ ตู้สะดวกซัก 24 ชม.', 'KYC Freelance Partner @ 24h Coin Laundromat')}
                    </Text>
                    {!selectedProvider.is_open && (
                      <View
                        style={{
                          backgroundColor: '#FEF2F2',
                          borderWidth: 1,
                          borderColor: '#DC2626',
                          paddingHorizontal: 8,
                          paddingVertical: 2,
                          borderRadius: 999,
                        }}
                      >
                        <Text style={{ fontSize: 11, color: '#DC2626', ...makeFontStyle('900') }}>
                          {tr('ปิด', 'Closed')}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.infoBannerSkySub}>
                    {tr(
                      `ระยะทาง ${distanceKm} กม. • ขาไปรับ ฿${quote.baseLegFee} + ขาส่งคืน ฿${quote.baseLegFee}`,
                      `Distance ${distanceKm} km • Pickup leg ฿${quote.baseLegFee} + Return leg ฿${quote.baseLegFee}`
                    )}
                  </Text>
                </View>
              )}
            </View>

            {/* 2. Pickup Location */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>{tr('2. จุดรับและส่งคืนตะกร้าผ้า', '2. Pickup & Return Address')}</Text>
                <TouchableOpacity onPress={() => refreshLocation()}>
                  <Text style={styles.linkText}>{tr('อัปเดต GPS', 'Refresh GPS')}</Text>
                </TouchableOpacity>
              </View>
              <TextInput
                style={styles.input}
                value={pickupAddress}
                onChangeText={setPickupAddress}
                placeholder={tr('ระบุบ้านเลขที่ / ซอย / จุดสังเกต', 'House no. / street / landmark')}
                placeholderTextColor="#94A3B8"
              />
              {!isValidThaiPhone(profile?.phone) && (
                <View style={{ marginTop: 10, gap: 4 }}>
                  <Text style={{ fontSize: 12.5, color: '#92400E', ...makeFontStyle('800') }}>
                    {tr('เบอร์โทรศัพท์ติดต่อไรเดอร์ *', 'Rider Contact Phone *')}
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        borderColor: isValidThaiPhone(contactPhoneInput) ? '#16A34A' : '#D97706',
                        backgroundColor: '#FFFBEB',
                      },
                    ]}
                    keyboardType="phone-pad"
                    maxLength={12}
                    placeholder="08X-XXX-XXXX"
                    placeholderTextColor="#94A3B8"
                    value={contactPhoneInput}
                    onChangeText={setContactPhoneInput}
                  />
                </View>
              )}
            </View>

            {/* 3. Direct Drum Selection (Configured by Washer), Service Mode, Sachets */}
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>
                {tr('3. เลือกขนาดถังซัก-อบของร้าน · โหมดบริการ · ซองน้ำยา', '3. Select Drum Size · Service · Sachets')}
              </Text>
              <Text style={styles.mutedText}>
                {tr(
                  'เลือกขนาดถังตามน้ำหนักและราคาที่ร้านตั้งไว้ (หากผ้าจริงน้ำหนักเกินถัง ร้านจะแจ้งปรับเพิ่มยอดส่วนต่างในแอป)',
                  'Pick from the washer’s configured drum sizes & prices (if actual weight exceeds the drum, a difference QR is sent).'
                )}
              </Text>

              {activeTiers.length >= 5 ? (
                <CompactSelectDropdown
                  label={tr('เลือกขนาดถังซัก-อบของร้าน', 'Select Washer Drum Size')}
                  options={drumTierOptions}
                  value={selectedTier?.tier_code || ''}
                  onSelect={(v) => setSelectedTierCode(String(v))}
                  title={tr('เลือกขนาดถังซัก-อบของร้าน', 'Select Drum Size')}
                />
              ) : (
                <View style={{ gap: 8, marginBottom: 6 }}>
                  {activeTiers.map((tier) => {
                    const isPicked = selectedTier?.tier_code === tier.tier_code;
                    const drumCoinSum = Number(tier.wash_price || 0) + Number(tier.dry_price || 0);
                    return (
                      <TouchableOpacity
                        key={tier.tier_code}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingHorizontal: 12,
                          paddingVertical: 11,
                          borderRadius: 12,
                          borderWidth: isPicked ? 2 : 1,
                          borderColor: isPicked ? '#0F766E' : '#D6D3C9',
                          backgroundColor: isPicked ? '#F0FDFA' : '#FFFFFF',
                          gap: 10,
                        }}
                        onPress={() => setSelectedTierCode(tier.tier_code)}
                        activeOpacity={0.85}
                      >
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <Text style={{ fontSize: 13.5, color: '#0A0A0A', ...makeFontStyle('800') }}>
                              {tier.label}
                            </Text>
                            <View
                              style={{
                                backgroundColor: isPicked ? '#0F766E' : '#F7F7F5',
                                paddingHorizontal: 7,
                                paddingVertical: 2,
                                borderRadius: 999,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 10.5,
                                  color: isPicked ? '#FFFFFF' : '#475569',
                                  ...makeFontStyle('800'),
                                }}
                              >
                                {tr(`ไม่เกิน ${tier.max_weight_kg} กก.`, `Up to ${tier.max_weight_kg} kg`)}
                              </Text>
                            </View>
                          </View>
                          <Text style={{ fontSize: 11.5, color: '#475569', marginTop: 3 }}>
                            {tr(
                              `ซัก ฿${tier.wash_price} (${tier.wash_duration_min} นาที) + อบ ฿${tier.dry_price} (${tier.dry_duration_min} นาที)`,
                              `Wash ฿${tier.wash_price} (${tier.wash_duration_min}m) + Dry ฿${tier.dry_price} (${tier.dry_duration_min}m)`
                            )}
                          </Text>
                        </View>
                        <View style={{ alignItems: 'flex-end' }}>
                          <Text style={{ fontSize: 15, color: isPicked ? '#115E59' : '#0A0A0A', ...makeFontStyle('900') }}>
                            ฿{drumCoinSum}
                          </Text>
                          <Text style={{ fontSize: 10.5, color: '#64748B' }}>
                            {tr('ค่าตู้ซัก+อบ', 'Wash+Dry')}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}

              {quote.overweightKg > 0 && (
                <View style={styles.warnBanner}>
                  <Text style={styles.warnText}>
                    {tr(
                      `น้ำหนักถังเกิน 20 กก. (${quote.overweightKg} กก. × ฿${feeSettings.laundry_overweight_per_kg ?? 5}/กก./ขา) — แนะนำแยกเป็น 2 ถังหรือให้รถยนต์รับงาน`,
                      `Overweight > 20 kg (${quote.overweightKg} kg × ฿${feeSettings.laundry_overweight_per_kg ?? 5}/kg/leg) — splitting drums or car delivery recommended.`
                    )}
                  </Text>
                </View>
              )}

              <Text style={styles.fieldLabel}>{tr('รูปแบบบริการคนซัก', 'Washer Service Option')}</Text>
              <View style={styles.modeGrid}>
                <TouchableOpacity
                  style={[styles.modeBtn, serviceMode === 'wash_dry' && styles.modeBtnActive]}
                  onPress={() => setServiceMode('wash_dry')}
                >
                  <Text style={[styles.modeTitle, serviceMode === 'wash_dry' && styles.modeTitleActive]}>
                    {tr('ซัก-อบ', 'Wash & Dry')}
                  </Text>
                  <Text style={[styles.modePrice, serviceMode === 'wash_dry' && styles.modeTitleActive]}>
                    {tr(`ค่าบริการ ฿${feeSettings.laundry_wash_dry_fee ?? 25}`, `Service fee ฿${feeSettings.laundry_wash_dry_fee ?? 25}`)}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.modeBtn,
                    serviceMode === 'wash_dry_fold' && styles.modeBtnActive,
                    selectedProvider && !selectedProvider.laundry_supports_fold && { opacity: 0.45 },
                  ]}
                  disabled={Boolean(selectedProvider && !selectedProvider.laundry_supports_fold)}
                  onPress={() => setServiceMode('wash_dry_fold')}
                >
                  <Text
                    style={[
                      styles.modeTitle,
                      serviceMode === 'wash_dry_fold' && styles.modeTitleActive,
                    ]}
                  >
                    {tr('ซัก-อบ-พับ', 'Wash, Dry & Fold')}
                  </Text>
                  <Text
                    style={[
                      styles.modePrice,
                      serviceMode === 'wash_dry_fold' && styles.modeTitleActive,
                    ]}
                  >
                    {tr(`ค่าบริการ ฿${feeSettings.laundry_wash_dry_fold_fee ?? 35}`, `Service fee ฿${feeSettings.laundry_wash_dry_fold_fee ?? 35}`)}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <CompactSelectDropdown
                    label={tr(
                      `น้ำยาซัก (ซองละ ฿${selectedProvider?.detergent_sachet_price ?? 5})`,
                      `Detergent (฿${selectedProvider?.detergent_sachet_price ?? 5}/pack)`
                    )}
                    options={detergentOptions}
                    value={detergentQty}
                    onSelect={(v) => setDetergentQty(Number(v))}
                    title={tr('จำนวนซองน้ำยาซักผ้า', 'Detergent Sachets')}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <CompactSelectDropdown
                    label={tr(
                      `ปรับผ้านุ่ม (ซองละ ฿${selectedProvider?.softener_sachet_price ?? 5})`,
                      `Softener (฿${selectedProvider?.softener_sachet_price ?? 5}/pack)`
                    )}
                    options={softenerOptions}
                    value={softenerQty}
                    onSelect={(v) => setSoftenerQty(Number(v))}
                    title={tr('จำนวนซองน้ำยาปรับผ้านุ่ม', 'Softener Sachets')}
                  />
                </View>
              </View>
            </View>

            {/* 4. Mandatory Photo #1 + Safety Checkbox */}
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>
                {tr('4. ถ่ายรูปตะกร้าผ้าจริง (หลักฐานจุดที่ 1 — บังคับ)', '4. Basket Photo (Mandatory Step 1 Proof)')}
              </Text>
              <Text style={styles.mutedText}>
                {tr(
                  'ถ่ายเห็นปริมาณผ้าในตะกร้าเพื่อให้ร้านและไรเดอร์ประเมินขนาดถังและรถรับส่งได้ตรงกัน',
                  'Take a clear photo of your laundry basket so washer and rider agree on drum size and vehicle.'
                )}
              </Text>
              {basketPhotoUri ? (
                <Image source={{ uri: basketPhotoUri }} style={styles.previewImg} resizeMode="cover" />
              ) : (
                <View style={styles.emptyPhotoBox}>
                  <TabIcon name="camera" size={26} color="#0F766E" />
                  <Text style={styles.emptyPhotoText}>{tr('ยังไม่มีรูปตะกร้าผ้า', 'No basket photo yet')}</Text>
                </View>
              )}
              <TouchableOpacity
                style={styles.photoBtnOutline}
                onPress={handlePickBasketPhoto}
                activeOpacity={0.85}
              >
                <Text style={styles.photoBtnOutlineText}>
                  {basketPhotoUri
                    ? tr('📷 เปลี่ยนรูปตะกร้าผ้า', '📷 Change Basket Photo')
                    : tr('📷 ถ่ายรูป / เลือกรูปตะกร้าผ้า', '📷 Take or Choose Basket Photo')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.checkboxRow}
                onPress={() => setPocketChecked((v) => !v)}
                activeOpacity={0.8}
              >
                <View style={[styles.checkboxBox, pocketChecked && styles.checkboxBoxActive]}>
                  {pocketChecked ? <Text style={styles.checkboxTick}>✓</Text> : null}
                </View>
                <Text style={styles.checkboxLabel}>
                  {tr(
                    'ยืนยันว่าตรวจกระเป๋าเสื้อกางเกงแล้ว ไม่มีของมีค่า/เอกสารสำคัญ และแยกผ้าสีตกด้วยตนเอง',
                    'I confirm all pockets are empty, no valuables inside, and color-bleed clothes are separated.'
                  )}
                </Text>
              </TouchableOpacity>

              <TextInput
                style={[styles.input, { marginTop: 10 }]}
                value={customerNote}
                onChangeText={setCustomerNote}
                placeholder={tr('หมายเหตุถึงคนซัก (เช่น แยกถังผ้าขาว / อบร้อนปานกลาง)', 'Note to washer (e.g. separate whites / medium heat)')}
                placeholderTextColor="#94A3B8"
              />
            </View>

            {/* 5. Transparent Price Summary Card (Style A) */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>{tr('สรุปยอดชำระสุทธิ', 'Order Payment Summary')}</Text>
                <View style={styles.emeraldPill}>
                  <Text style={styles.emeraldPillText}>{tr('GP 0% ค่าตู้ & ซอง', '0% Machine GP')}</Text>
                </View>
              </View>

              <View style={styles.billRow}>
                <Text style={styles.billLabel}>
                  {tr(
                    `ค่าหยอดตู้ (${selectedTier?.label} · ซัก ${quote.washCoinFee}฿ + อบ ${quote.dryCoinFee}฿)`,
                    `Machine coins (${selectedTier?.tier_code || ''} · Wash ฿${quote.washCoinFee} + Dry ฿${quote.dryCoinFee})`
                  )}
                </Text>
                <Text style={styles.billVal}>฿{quote.coinTotal.toFixed(2)}</Text>
              </View>
              <View style={styles.billRow}>
                <Text style={styles.billLabel}>
                  {tr(
                    `ซองน้ำยาซัก ${detergentQty} + ปรับผ้านุ่ม ${softenerQty} ซอง`,
                    `Detergent ${detergentQty} + Softener ${softenerQty} sachets`
                  )}
                </Text>
                <Text style={styles.billVal}>฿{quote.sachetTotal.toFixed(2)}</Text>
              </View>
              <View style={styles.billRow}>
                <Text style={styles.billLabel}>
                  {tr(
                    `ค่าบริการคนซัก (${serviceMode === 'wash_dry_fold' ? 'ซัก-อบ-พับ' : 'ซัก-อบ'})`,
                    `Washer service (${serviceMode === 'wash_dry_fold' ? 'Wash, Dry & Fold' : 'Wash & Dry'})`
                  )}
                </Text>
                <Text style={styles.billVal}>฿{quote.serviceFee.toFixed(2)}</Text>
              </View>
              <View style={styles.billRow}>
                <Text style={styles.billLabel}>
                  {tr(
                    `ค่าส่งไรเดอร์ 2 ขา (${distanceKm} กม. · ขาละ ฿${quote.leg1DeliveryFee})`,
                    `2-Way Rider Delivery (${distanceKm} km · ฿${quote.leg1DeliveryFee}/leg)`
                  )}
                </Text>
                <Text style={styles.billVal}>฿{quote.deliveryTotal.toFixed(2)}</Text>
              </View>
              <View style={styles.billRow}>
                <Text style={styles.billLabel}>{tr('ค่าระบบ DUMRI', 'DUMRI Platform Fee')}</Text>
                <Text style={styles.billVal}>฿{quote.customerPlatformFee.toFixed(2)}</Text>
              </View>

              <View style={styles.billDivider} />
              <View style={styles.rowBetween}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={styles.totalLabel}>{tr('ยอดสุทธิ', 'Total')}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                    <BankLogo bankId="PROMPTPAY" size={18} style={{ borderRadius: 9 }} />
                    <Text style={[styles.mutedSmall, { flex: 1 }]}>
                      {tr('ชำระพร้อมเพย์ QR หลังกดสั่ง', 'Pay PromptPay QR after ordering')}
                    </Text>
                  </View>
                </View>
                <Text style={styles.totalVal}>฿{quote.totalAmount.toFixed(2)}</Text>
              </View>
            </View>

            <TouchableOpacity
              style={[styles.submitBtn, submitting && { opacity: 0.6 }]}
              onPress={handleSubmit}
              disabled={submitting}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.submitBtnText}>
                  {tr(
                    `สั่งซัก-อบผ้า & เปิด QR ชำระเงิน (฿${quote.totalAmount.toFixed(2)})`,
                    `Place Laundry Order & Open QR (฿${quote.totalAmount.toFixed(2)})`
                  )}
                </Text>
              )}
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#F6F5F0',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E2D9',
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F7F7F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: {
    fontSize: 18,
    color: '#0A0A0A',
    ...makeFontStyle('800'),
  },
  headerTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerTitle: {
    fontSize: 15.5,
    color: '#0A0A0A',
    ...makeFontStyle('800'),
  },
  headerSub: {
    fontSize: 11,
    color: '#52524C',
    marginTop: 1,
  },
  skyPill: {
    backgroundColor: '#CCFBF1',
    borderWidth: 1,
    borderColor: '#99F6E4',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  skyPillText: {
    fontSize: 11,
    color: '#115E59',
    ...makeFontStyle('800'),
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 14,
    gap: 12,
  },
  centerBox: {
    paddingVertical: 60,
    alignItems: 'center',
    gap: 12,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E2D9',
    padding: 14,
  },
  cardTitle: {
    fontSize: 16,
    color: '#0A0A0A',
    ...makeFontStyle('800'),
  },
  sectionTitle: {
    fontSize: 14,
    color: '#0A0A0A',
    marginBottom: 8,
    ...makeFontStyle('800'),
  },
  mutedText: {
    fontSize: 12.5,
    color: '#52524C',
    marginBottom: 8,
  },
  mutedSmall: {
    fontSize: 11,
    color: '#52524C',
    marginTop: 2,
  },
  infoBannerSky: {
    marginTop: 10,
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#99F6E4',
    borderRadius: 12,
    padding: 10,
  },
  infoBannerSkyTitle: {
    fontSize: 12.5,
    color: '#115E59',
    ...makeFontStyle('700'),
  },
  infoBannerSkySub: {
    fontSize: 11.5,
    color: '#0A0A0A',
    marginTop: 2,
  },
  warnBanner: {
    marginTop: 8,
    backgroundColor: '#FFF8E1',
    borderWidth: 1,
    borderColor: '#F5D35C',
    borderRadius: 12,
    padding: 10,
  },
  warnText: {
    fontSize: 12,
    color: '#9A6B00',
    ...makeFontStyle('700'),
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  linkText: {
    fontSize: 12.5,
    color: '#0F766E',
    ...makeFontStyle('700'),
  },
  input: {
    borderWidth: 1,
    borderColor: '#D6D3C9',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    color: '#0A0A0A',
    backgroundColor: '#FFFFFF',
  },
  fieldLabel: {
    fontSize: 12.5,
    color: '#3F3F3A',
    marginTop: 10,
    marginBottom: 6,
    ...makeFontStyle('700'),
  },
  modeGrid: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  modeBtn: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: '#D6D3C9',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: '#FFFFFF',
  },
  modeBtnActive: {
    borderColor: '#0A0A0A',
    backgroundColor: '#0A0A0A',
  },
  modeTitle: {
    fontSize: 13.5,
    color: '#0A0A0A',
    ...makeFontStyle('800'),
  },
  modePrice: {
    fontSize: 12,
    color: '#52524C',
    marginTop: 2,
    ...makeFontStyle('600'),
  },
  modeTitleActive: {
    color: '#F5B800',
  },
  twoCol: {
    flexDirection: 'row',
    gap: 10,
  },
  emptyPhotoBox: {
    height: 112,
    borderRadius: 12,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#5EEAD4',
    backgroundColor: '#F0FDFA',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 10,
  },
  emptyPhotoText: {
    fontSize: 12.5,
    color: '#115E59',
    ...makeFontStyle('700'),
  },
  previewImg: {
    width: '100%',
    height: 170,
    borderRadius: 12,
    marginBottom: 10,
    backgroundColor: '#E5E2D9',
  },
  photoBtnOutline: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#D6D3C9',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#F7F7F5',
  },
  photoBtnOutlineText: {
    fontSize: 12.5,
    color: '#0A0A0A',
    ...makeFontStyle('700'),
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginTop: 12,
  },
  checkboxBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#8C8A82',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  checkboxBoxActive: {
    backgroundColor: '#0A0A0A',
    borderColor: '#0A0A0A',
  },
  checkboxTick: {
    color: '#F5B800',
    fontSize: 13,
    ...makeFontStyle('800'),
  },
  checkboxLabel: {
    flex: 1,
    fontSize: 12.5,
    color: '#3F3F3A',
    lineHeight: 18,
  },
  emeraldPill: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  emeraldPillText: {
    fontSize: 11,
    color: '#15803D',
    ...makeFontStyle('700'),
  },
  billRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 6,
  },
  billLabel: {
    flex: 1,
    fontSize: 12.5,
    color: '#52524C',
  },
  billVal: {
    fontSize: 12.5,
    color: '#0A0A0A',
    ...makeFontStyle('700'),
  },
  billDivider: {
    height: 1,
    backgroundColor: '#ECEAE3',
    marginVertical: 10,
  },
  totalLabel: {
    fontSize: 14,
    color: '#0A0A0A',
    ...makeFontStyle('800'),
  },
  totalVal: {
    fontSize: 20,
    color: '#0A0A0A',
    ...makeFontStyle('800'),
  },
  submitBtn: {
    backgroundColor: '#F5B800',
    borderRadius: 16,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnText: {
    fontSize: 14.5,
    color: '#0A0A0A',
    ...makeFontStyle('900'),
  },
});
