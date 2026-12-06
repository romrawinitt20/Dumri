import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { useUserLocation } from '../src/utils/userLocation';
import { calculateDistanceKm, LAUNCH_HUB_COORDINATES } from '../src/utils/pricing';
import { PlatformSettingsService } from '../src/services/platformSettingsService';
import { LaundryService, type PublicLaundryProvider } from '../src/services/laundryService';
import {
  DEFAULT_LAUNDRY_TIERS,
  LAUNDRY_SACHET_QTY_OPTIONS,
  LAUNDRY_WEIGHT_OPTIONS,
  calculateLaundryQuote,
  type LaundryServiceMode,
} from '../src/utils/laundryPricing';
import { CompactSelectDropdown, type SelectOption } from '../src/components/CompactSelectDropdown';
import { ServiceTileSvgIcon } from '../src/components/CustomerGrabIcons';
import { TabIcon } from '../src/components/TabIcon';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';
import { showAlert } from '../src/utils/alert';
import { makeFontStyle } from '../src/theme/typography';

export default function LaundryOrderCreateScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { coords, locationName, refreshLocation } = useUserLocation();
  const sheetBottomPad = useSafeSheetPadding(24);

  const [providers, setProviders] = useState<PublicLaundryProvider[]>([]);
  const [loadingProviders, setLoadingProviders] = useState(true);
  const [selectedProviderId, setSelectedProviderId] = useState<number>(0);

  const [estimatedWeightKg, setEstimatedWeightKg] = useState<number>(14);
  const [serviceMode, setServiceMode] = useState<LaundryServiceMode>('wash_dry');
  const [detergentQty, setDetergentQty] = useState<number>(2);
  const [softenerQty, setSoftenerQty] = useState<number>(2);
  const [pickupAddress, setPickupAddress] = useState<string>('');
  const [customerNote, setCustomerNote] = useState<string>('');
  const [basketPhotoUri, setBasketPhotoUri] = useState<string>('');
  const [basketPhotoBase64, setBasketPhotoBase64] = useState<string | null>(null);
  const [pocketChecked, setPocketChecked] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const [feeSettings, setFeeSettings] = useState(() => PlatformSettingsService.getSettingsSync());

  useEffect(() => {
    if (locationName && !pickupAddress) {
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
          setSelectedProviderId(openOne.user_id);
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

  const activeTiers = useMemo(
    () => (selectedProvider?.tiers && selectedProvider.tiers.length > 0 ? selectedProvider.tiers : DEFAULT_LAUNDRY_TIERS),
    [selectedProvider]
  );

  const selectedTier = useMemo(() => {
    const sorted = [...activeTiers].sort((a, b) => a.max_weight_kg - b.max_weight_kg);
    return sorted.find((t) => estimatedWeightKg <= t.max_weight_kg) || sorted[sorted.length - 1];
  }, [activeTiers, estimatedWeightKg]);

  const userLat = coords?.lat ?? LAUNCH_HUB_COORDINATES.siThat.lat;
  const userLng = coords?.lng ?? LAUNCH_HUB_COORDINATES.siThat.lng;

  const distanceKm = useMemo(() => {
    if (!selectedProvider) return 1.0;
    return calculateDistanceKm(selectedProvider.lat, selectedProvider.lng, userLat, userLng);
  }, [selectedProvider, userLat, userLng]);

  const quote = useMemo(() => {
    return calculateLaundryQuote({
      distanceKm,
      weightKg: estimatedWeightKg,
      washCoinFee: selectedTier?.wash_price ?? 50,
      dryCoinFee: selectedTier?.dry_price ?? 40,
      detergentQty,
      detergentUnitPrice: selectedProvider?.detergent_sachet_price ?? 5,
      softenerQty,
      softenerUnitPrice: selectedProvider?.softener_sachet_price ?? 5,
      serviceMode,
      washDryServiceFee: feeSettings.laundry_wash_dry_fee ?? 20,
      washDryFoldServiceFee: feeSettings.laundry_wash_dry_fold_fee ?? 30,
      customerPlatformFee: feeSettings.laundry_platform_fee ?? 2,
      merchantPlatformFee: feeSettings.laundry_platform_fee ?? 2,
      overweightRatePerKg: feeSettings.laundry_overweight_per_kg ?? 5,
    });
  }, [distanceKm, estimatedWeightKg, selectedTier, detergentQty, softenerQty, selectedProvider, serviceMode, feeSettings]);

  const providerOptions: SelectOption<number>[] = useMemo(
    () =>
      providers.map((p) => ({
        value: p.user_id,
        label: p.shop_name,
        sublabel:
          p.laundry_provider_mode === 'owner_managed'
            ? `ร้านซักผ้าดูแลเอง • ${p.is_open ? 'เปิดรับงาน' : 'ปิดชั่วคราว'}`
            : `พาร์ทเนอร์ KYC @ ตู้ซัก 24 ชม. • ${p.is_open ? 'เปิดรับงาน' : 'ปิดชั่วคราว'}`,
      })),
    [providers]
  );

  const weightOptions: SelectOption<number>[] = useMemo(
    () =>
      LAUNDRY_WEIGHT_OPTIONS.map((w) => ({
        value: w.value,
        label: w.label,
        sublabel: w.sublabel,
      })),
    []
  );

  const detergentOptions: SelectOption<number>[] = useMemo(
    () =>
      LAUNDRY_SACHET_QTY_OPTIONS.map((o) => ({
        value: o.value,
        label:
          o.value === 0
            ? o.label
            : `${o.label} (${o.value * (selectedProvider?.detergent_sachet_price ?? 5)}฿)`,
      })),
    [selectedProvider]
  );

  const softenerOptions: SelectOption<number>[] = useMemo(
    () =>
      LAUNDRY_SACHET_QTY_OPTIONS.map((o) => ({
        value: o.value,
        label:
          o.value === 0
            ? o.label
            : `${o.label} (${o.value * (selectedProvider?.softener_sachet_price ?? 5)}฿)`,
      })),
    [selectedProvider]
  );

  const handlePickBasketPhoto = async (useCamera: boolean) => {
    try {
      if (useCamera && Platform.OS !== 'web') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (perm.status !== 'granted') {
          showAlert('ต้องการสิทธิ์กล้อง', 'กรุณาอนุญาตการใช้กล้องเพื่อถ่ายรูปตะกร้าผ้า');
          return;
        }
      }
      const res = useCamera
        ? await ImagePicker.launchCameraAsync({
            mediaTypes: ['images'],
            quality: 0.72,
            base64: true,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            quality: 0.72,
            base64: true,
          });
      if (!res.canceled && res.assets?.[0]) {
        const asset = res.assets[0];
        setBasketPhotoUri(asset.uri);
        setBasketPhotoBase64(asset.base64 ? `data:image/jpeg;base64,${asset.base64}` : null);
      }
    } catch (err: any) {
      showAlert('เลือกรูปไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    }
  };

  const handleSubmit = async () => {
    if (!profile?.id) {
      showAlert('กรุณาเข้าสู่ระบบ', 'เข้าสู่ระบบด้วยบัญชีลูกค้าก่อนเรียกบริการซัก-อบผ้า');
      return;
    }
    if (!selectedProvider) {
      showAlert('ยังไม่มีร้านซัก-อบผ้าเปิดให้บริการ', 'โปรดรอร้านซักผ้าหรือพาร์ทเนอร์ผ่าน KYC ในพื้นที่ของคุณ');
      return;
    }
    if (!selectedProvider.is_open) {
      showAlert('ร้านปิดรับงานชั่วคราว', 'กรุณาเลือกร้านซักผ้าหรือพาร์ทเนอร์รายอื่นที่กำลังเปิดรับงาน');
      return;
    }
    if (!basketPhotoUri && !basketPhotoBase64) {
      showAlert('กรุณาถ่ายรูปตะกร้าผ้า', 'ระบบต้องแนบรูปตะกร้าผ้าจริงให้ร้านและไรเดอร์ดูก่อนเริ่มรับงาน');
      return;
    }
    if (!pocketChecked) {
      showAlert('กรุณายืนยันการตรวจกระเป๋าผ้า', 'โปรดติ๊กยืนยันว่าได้ตรวจกระเป๋าเสื้อกางเกงและแยกผ้าสีตกเรียบร้อยแล้ว');
      return;
    }

    try {
      setSubmitting(true);
      const created = await LaundryService.createLaundryOrder({
        customerId: Number(profile.id),
        customerName: profile.full_name || 'ลูกค้า DUMRI',
        customerPhone: profile.phone || '',
        pickupAddress: pickupAddress.trim() || locationName || 'จุดรับผ้าตามพิกัด GPS',
        pickupLat: userLat,
        pickupLng: userLng,
        provider: selectedProvider,
        estimatedWeightKg,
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
      showAlert('ส่งคำสั่งซักไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer} edges={['top', 'bottom']}>
      {/* Style A Clean Gold & Sky Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Text style={styles.backText}>←</Text>
        </TouchableOpacity>
        <View style={styles.headerTitleWrap}>
          <ServiceTileSvgIcon type="laundry" size={30} />
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>บริการซัก-อบผ้า DUMRI</Text>
            <Text style={styles.headerSub}>ค่าส่ง 2 ขาตามเรตส่งอาหาร · จ่าย QR หลังเช็กถังจริง</Text>
          </View>
        </View>
        <View style={styles.skyPill}>
          <Text style={styles.skyPillText}>GP 0% ค่าตู้</Text>
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: sheetBottomPad }]}
        showsVerticalScrollIndicator={false}
      >
        {loadingProviders ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#0284C7" />
            <Text style={styles.mutedText}>กำลังค้นหาร้านซักผ้าและพาร์ทเนอร์ที่ผ่าน KYC...</Text>
          </View>
        ) : providers.length === 0 ? (
          <View style={styles.card}>
            <View style={{ alignItems: 'center', paddingVertical: 18, gap: 10 }}>
              <ServiceTileSvgIcon type="laundry" size={48} />
              <Text style={styles.cardTitle}>ยังไม่มีร้านซัก-อบผ้าเปิดให้บริการในพื้นที่</Text>
              <Text style={[styles.mutedText, { textAlign: 'center', lineHeight: 20 }]}>
                ระบบเปิดรับเฉพาะร้านซักผ้าและพาร์ทเนอร์ที่ผ่านการยืนยันตัวตน (KYC) จริงเท่านั้น
                สามารถสมัครเป็นผู้รับซักผ้าหารายได้เสริมได้ที่แอป Dumri Merchant
              </Text>
            </View>
          </View>
        ) : (
          <>
            {/* 1. Provider Picker (Dropdown) */}
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>1. เลือกร้านซักผ้า / พาร์ทเนอร์รับซัก</Text>
              <CompactSelectDropdown
                options={providerOptions}
                value={selectedProvider?.user_id ?? 0}
                onSelect={(v) => setSelectedProviderId(Number(v))}
                title="เลือกร้านซักผ้าหรือพาร์ทเนอร์"
                placeholder="เลือกร้านใกล้บ้าน"
              />
              {selectedProvider && (
                <View style={styles.infoBannerSky}>
                  <Text style={styles.infoBannerSkyTitle}>
                    {selectedProvider.laundry_provider_mode === 'owner_managed'
                      ? 'ร้านซักผ้าดูแลโดยเจ้าของร้าน (ล็อกพิกัดร้าน)'
                      : 'พาร์ทเนอร์รับซักอิสระ (ผ่าน KYC) @ ตู้สะดวกซัก 24 ชม.'}
                  </Text>
                  <Text style={styles.infoBannerSkySub}>
                    ระยะทาง {distanceKm} กม. • ขาไปรับ ฿{quote.baseLegFee} + ขาส่งคืน ฿{quote.baseLegFee}
                  </Text>
                </View>
              )}
            </View>

            {/* 2. Pickup Location */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>2. จุดรับและส่งคืนตะกร้าผ้า</Text>
                <TouchableOpacity onPress={() => refreshLocation()}>
                  <Text style={styles.linkText}>อัปเดต GPS</Text>
                </TouchableOpacity>
              </View>
              <TextInput
                style={styles.input}
                value={pickupAddress}
                onChangeText={setPickupAddress}
                placeholder="ระบุบ้านเลขที่ / ซอย / จุดสังเกต"
                placeholderTextColor="#94A3B8"
              />
            </View>

            {/* 3. Weight Estimate, Service Mode, Sachets */}
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>3. น้ำหนักผ้าคร่าวๆ · โหมดบริการ · ซองน้ำยา</Text>
              <CompactSelectDropdown
                label="ประมาณน้ำหนักผ้า (เพื่อเลือกขนาดถังและรถไรเดอร์)"
                options={weightOptions}
                value={estimatedWeightKg}
                onSelect={(v) => setEstimatedWeightKg(Number(v))}
                title="เลือกช่วงน้ำหนักผ้าคร่าวๆ"
              />
              {quote.overweightKg > 0 && (
                <View style={styles.warnBanner}>
                  <Text style={styles.warnText}>
                    น้ำหนักเกิน 20 กก. ({quote.overweightKg} กก. × ฿{feeSettings.laundry_overweight_per_kg ?? 5}/กก./ขา) — แนะนำแยกเป็น 2 ถังหรือให้รถยนต์รับงาน
                  </Text>
                </View>
              )}

              <Text style={styles.fieldLabel}>รูปแบบบริการคนซัก</Text>
              <View style={styles.modeGrid}>
                <TouchableOpacity
                  style={[styles.modeBtn, serviceMode === 'wash_dry' && styles.modeBtnActive]}
                  onPress={() => setServiceMode('wash_dry')}
                >
                  <Text style={[styles.modeTitle, serviceMode === 'wash_dry' && styles.modeTitleActive]}>
                    ซัก-อบ
                  </Text>
                  <Text style={[styles.modePrice, serviceMode === 'wash_dry' && styles.modeTitleActive]}>
                    ค่าบริการ ฿{feeSettings.laundry_wash_dry_fee ?? 20}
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
                    ซัก-อบ-พับ
                  </Text>
                  <Text
                    style={[
                      styles.modePrice,
                      serviceMode === 'wash_dry_fold' && styles.modeTitleActive,
                    ]}
                  >
                    ค่าบริการ ฿{feeSettings.laundry_wash_dry_fold_fee ?? 30}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <CompactSelectDropdown
                    label={`น้ำยาซัก (ซองละ ฿${selectedProvider?.detergent_sachet_price ?? 5})`}
                    options={detergentOptions}
                    value={detergentQty}
                    onSelect={(v) => setDetergentQty(Number(v))}
                    title="จำนวนซองน้ำยาซักผ้า"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <CompactSelectDropdown
                    label={`ปรับผ้านุ่ม (ซองละ ฿${selectedProvider?.softener_sachet_price ?? 5})`}
                    options={softenerOptions}
                    value={softenerQty}
                    onSelect={(v) => setSoftenerQty(Number(v))}
                    title="จำนวนซองน้ำยาปรับผ้านุ่ม"
                  />
                </View>
              </View>
            </View>

            {/* 4. Mandatory Photo #1 + Safety Checkbox */}
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>4. ถ่ายรูปตะกร้าผ้าจริง (หลักฐานจุดที่ 1 — บังคับ)</Text>
              <Text style={styles.mutedText}>
                ถ่ายเห็นปริมาณผ้าในตะกร้าเพื่อให้ร้านและไรเดอร์ประเมินขนาดถังและรถรับส่งได้ตรงกัน
              </Text>
              {basketPhotoUri ? (
                <Image source={{ uri: basketPhotoUri }} style={styles.previewImg} resizeMode="cover" />
              ) : (
                <View style={styles.emptyPhotoBox}>
                  <TabIcon name="camera" size={26} color="#0284C7" />
                  <Text style={styles.emptyPhotoText}>ยังไม่มีรูปตะกร้าผ้า</Text>
                </View>
              )}
              <View style={styles.twoCol}>
                <TouchableOpacity
                  style={styles.photoBtnOutline}
                  onPress={() => handlePickBasketPhoto(true)}
                >
                  <Text style={styles.photoBtnOutlineText}>ถ่ายรูปกล้อง</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.photoBtnOutline}
                  onPress={() => handlePickBasketPhoto(false)}
                >
                  <Text style={styles.photoBtnOutlineText}>เลือกจากคลังภาพ</Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={styles.checkboxRow}
                onPress={() => setPocketChecked((v) => !v)}
                activeOpacity={0.8}
              >
                <View style={[styles.checkboxBox, pocketChecked && styles.checkboxBoxActive]}>
                  {pocketChecked ? <Text style={styles.checkboxTick}>✓</Text> : null}
                </View>
                <Text style={styles.checkboxLabel}>
                  ยืนยันว่าตรวจกระเป๋าเสื้อกางเกงแล้ว ไม่มีของมีค่า/เอกสารสำคัญ และแยกผ้าสีตกด้วยตนเอง
                </Text>
              </TouchableOpacity>

              <TextInput
                style={[styles.input, { marginTop: 10 }]}
                value={customerNote}
                onChangeText={setCustomerNote}
                placeholder="หมายเหตุถึงคนซัก (เช่น แยกถังผ้าขาว / อบร้อนปานกลาง)"
                placeholderTextColor="#94A3B8"
              />
            </View>

            {/* 5. Transparent Price Summary Card (Style A) */}
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>สรุปยอดประเมินเบื้องต้น</Text>
                <View style={styles.emeraldPill}>
                  <Text style={styles.emeraldPillText}>GP 0% ค่าตู้ &amp; ซอง</Text>
                </View>
              </View>

              <View style={styles.billRow}>
                <Text style={styles.billLabel}>
                  ค่าหยอดตู้จริง ({selectedTier?.label} · ซัก {quote.washCoinFee}฿ + อบ {quote.dryCoinFee}฿)
                </Text>
                <Text style={styles.billVal}>฿{quote.coinTotal.toFixed(2)}</Text>
              </View>
              <View style={styles.billRow}>
                <Text style={styles.billLabel}>
                  ซองน้ำยาซัก {detergentQty} + ปรับผ้านุ่ม {softenerQty} ซอง
                </Text>
                <Text style={styles.billVal}>฿{quote.sachetTotal.toFixed(2)}</Text>
              </View>
              <View style={styles.billRow}>
                <Text style={styles.billLabel}>
                  ค่าบริการคนซัก ({serviceMode === 'wash_dry_fold' ? 'ซัก-อบ-พับ' : 'ซัก-อบ'})
                </Text>
                <Text style={styles.billVal}>฿{quote.serviceFee.toFixed(2)}</Text>
              </View>
              <View style={styles.billRow}>
                <Text style={styles.billLabel}>
                  ค่าส่งไรเดอร์ 2 ขา ({distanceKm} กม. · ขาละ ฿{quote.leg1DeliveryFee})
                </Text>
                <Text style={styles.billVal}>฿{quote.deliveryTotal.toFixed(2)}</Text>
              </View>
              <View style={styles.billRow}>
                <Text style={styles.billLabel}>ค่าระบบ DUMRI</Text>
                <Text style={styles.billVal}>฿{quote.customerPlatformFee.toFixed(2)}</Text>
              </View>

              <View style={styles.billDivider} />
              <View style={styles.rowBetween}>
                <View>
                  <Text style={styles.totalLabel}>ยอดประเมินรวม</Text>
                  <Text style={styles.mutedSmall}>
                    ยังไม่จ่ายตอนนี้ • ชำระ PromptPay QR 100% หลังคนซักเช็กถังจริง
                  </Text>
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
                <Text style={styles.submitBtnText}>ส่งคำสั่งซัก-อบผ้า (เรียกไรเดอร์ไปรับ)</Text>
              )}
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: {
    fontSize: 18,
    color: '#0F172A',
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
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  headerSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  skyPill: {
    backgroundColor: '#E0F2FE',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  skyPillText: {
    fontSize: 11,
    color: '#0369A1',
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
    borderColor: '#E2E8F0',
    padding: 14,
  },
  cardTitle: {
    fontSize: 16,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  sectionTitle: {
    fontSize: 14,
    color: '#0F172A',
    marginBottom: 8,
    ...makeFontStyle('800'),
  },
  mutedText: {
    fontSize: 12.5,
    color: '#64748B',
    marginBottom: 8,
  },
  mutedSmall: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  infoBannerSky: {
    marginTop: 10,
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    borderRadius: 12,
    padding: 10,
  },
  infoBannerSkyTitle: {
    fontSize: 12.5,
    color: '#0369A1',
    ...makeFontStyle('700'),
  },
  infoBannerSkySub: {
    fontSize: 11.5,
    color: '#0F172A',
    marginTop: 2,
  },
  warnBanner: {
    marginTop: 8,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: 12,
    padding: 10,
  },
  warnText: {
    fontSize: 12,
    color: '#92400E',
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
    color: '#0284C7',
    ...makeFontStyle('700'),
  },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
  },
  fieldLabel: {
    fontSize: 12.5,
    color: '#334155',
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
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: '#FFFFFF',
  },
  modeBtnActive: {
    borderColor: '#0F172A',
    backgroundColor: '#0F172A',
  },
  modeTitle: {
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  modePrice: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    ...makeFontStyle('600'),
  },
  modeTitleActive: {
    color: '#FACC15',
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
    borderColor: '#7DD3FC',
    backgroundColor: '#F0F9FF',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 10,
  },
  emptyPhotoText: {
    fontSize: 12.5,
    color: '#0369A1',
    ...makeFontStyle('700'),
  },
  previewImg: {
    width: '100%',
    height: 170,
    borderRadius: 12,
    marginBottom: 10,
    backgroundColor: '#E2E8F0',
  },
  photoBtnOutline: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
  },
  photoBtnOutlineText: {
    fontSize: 12.5,
    color: '#0F172A',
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
    borderColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  checkboxBoxActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  checkboxTick: {
    color: '#FACC15',
    fontSize: 13,
    ...makeFontStyle('800'),
  },
  checkboxLabel: {
    flex: 1,
    fontSize: 12.5,
    color: '#334155',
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
    color: '#047857',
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
    color: '#475569',
  },
  billVal: {
    fontSize: 12.5,
    color: '#0F172A',
    ...makeFontStyle('700'),
  },
  billDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginVertical: 10,
  },
  totalLabel: {
    fontSize: 14,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  totalVal: {
    fontSize: 20,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  submitBtn: {
    backgroundColor: '#0F172A',
    borderRadius: 16,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnText: {
    fontSize: 14.5,
    color: '#FACC15',
    ...makeFontStyle('800'),
  },
});
