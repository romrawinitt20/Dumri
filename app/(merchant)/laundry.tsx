import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { useMerchantStaffSession } from '../../src/hooks/useMerchantStaffSession';
import {
  LaundryService,
  type LaundryOrder,
  type MerchantLaundryConfig,
} from '../../src/services/laundryService';
import {
  DEFAULT_LAUNDRY_TIERS,
  LAUNDRY_STATUS_META,
  computeCountdownRemainingSec,
  formatCountdownMMSS,
  type LaundryMachineTier,
  type LaundryProviderMode,
} from '../../src/utils/laundryPricing';
import { CompactSelectDropdown, type SelectOption } from '../../src/components/CompactSelectDropdown';
import { ServiceTileSvgIcon } from '../../src/components/CustomerGrabIcons';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { showAlert } from '../../src/utils/alert';
import { showQuickToast } from '../../src/components/QuickToastHost';
import { makeFontStyle } from '../../src/theme/typography';

type TabKey = 'orders' | 'settings';

export default function MerchantLaundryControlScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { isOwner, can } = useMerchantStaffSession();
  const merchantId = Number(profile?.id || 0);
  const sheetBottomPad = useSafeSheetPadding(24);

  const [activeTab, setActiveTab] = useState<TabKey>('orders');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [orders, setOrders] = useState<LaundryOrder[]>([]);
  const [config, setConfig] = useState<MerchantLaundryConfig | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Confirm-Before-Wash per-order selections
  const [inspectWeightByOrder, setInspectWeightByOrder] = useState<Record<number, string>>({});
  const [inspectTierByOrder, setInspectTierByOrder] = useState<Record<number, string>>({});
  const [busyOrderId, setBusyOrderId] = useState<number | null>(null);

  // Settings Tab State
  const [providerMode, setProviderMode] = useState<LaundryProviderMode>('open_self_service');
  const [detergentPrice, setDetergentPrice] = useState('5');
  const [softenerPrice, setSoftenerPrice] = useState('5');
  const [supportsFold, setSupportsFold] = useState(true);
  const [tiers, setTiers] = useState<LaundryMachineTier[]>(DEFAULT_LAUNDRY_TIERS);
  const [savingSettings, setSavingSettings] = useState(false);

  const loadAll = useCallback(async () => {
    if (!merchantId) {
      setLoading(false);
      return;
    }
    try {
      const [cfg, list] = await Promise.all([
        LaundryService.getMerchantLaundryConfig(merchantId),
        LaundryService.listMerchantOrders(merchantId),
      ]);
      setConfig(cfg);
      setProviderMode(cfg.providerMode);
      setDetergentPrice(String(cfg.detergentSachetPrice));
      setSoftenerPrice(String(cfg.softenerSachetPrice));
      setSupportsFold(cfg.supportsFold);
      setTiers(cfg.tiers.length > 0 ? cfg.tiers : DEFAULT_LAUNDRY_TIERS);
      setOrders(list);

      setInspectWeightByOrder((prev) => {
        const next = { ...prev };
        list.forEach((o) => {
          if (next[o.id] === undefined) {
            next[o.id] = String(o.actual_weight_kg ?? o.estimated_weight_kg ?? 14);
          }
        });
        return next;
      });
      setInspectTierByOrder((prev) => {
        const next = { ...prev };
        list.forEach((o) => {
          if (next[o.id] === undefined) {
            next[o.id] = o.actual_tier_code || o.estimated_tier_code || '14kg';
          }
        });
        return next;
      });
    } catch (err: any) {
      console.warn('Load merchant laundry error:', err?.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [merchantId]);

  useEffect(() => {
    loadAll();
    const unsub = LaundryService.subscribeLaundryOrders((updated) => {
      if (Number(updated.merchant_id) === merchantId) {
        loadAll();
      }
    });
    return unsub;
  }, [merchantId, loadAll]);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const tierDropdownOptions: SelectOption<string>[] = useMemo(
    () =>
      tiers.map((t) => ({
        value: t.tier_code,
        label: `${t.label} (ซัก ${t.wash_price}฿/${t.wash_duration_min}น. · อบ ${t.dry_price}฿/${t.dry_duration_min}น.)`,
      })),
    [tiers]
  );

  const pickRequiredPhoto = async (): Promise<{ uri: string; base64: string | null } | null> => {
    if (Platform.OS !== 'web') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (perm.status !== 'granted') {
        const lib = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          quality: 0.72,
          base64: true,
        });
        if (!lib.canceled && lib.assets?.[0]) {
          return {
            uri: lib.assets[0].uri,
            base64: lib.assets[0].base64 ? `data:image/jpeg;base64,${lib.assets[0].base64}` : null,
          };
        }
        return null;
      }
    }
    const cam = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.72,
      base64: true,
    });
    if (!cam.canceled && cam.assets?.[0]) {
      return {
        uri: cam.assets[0].uri,
        base64: cam.assets[0].base64 ? `data:image/jpeg;base64,${cam.assets[0].base64}` : null,
      };
    }
    return null;
  };

  const handleSaveSettings = async () => {
    if (!merchantId) return;
    if (!isOwner && !can('can_edit_menu_catalog')) {
      showAlert('ไม่มีสิทธิ์ดำเนินการ', 'เฉพาะเจ้าของร้านหรือผู้มีสิทธิ์แก้ไขรายการ/ราคาเท่านั้นที่บันทึกตั้งค่าซัก-อบผ้าได้');
      return;
    }
    try {
      setSavingSettings(true);
      await LaundryService.saveMerchantLaundryConfig(merchantId, {
        providerMode,
        spotId: config?.spotId ?? null,
        spotName: config?.spotName || profile?.full_name || 'จุดซัก-อบผ้า DUMRI',
        addressText: config?.addressText || '-',
        lat: config?.lat || 16.9688,
        lng: config?.lng || 103.2185,
        detergentSachetPrice: Math.max(0, Number(detergentPrice || 5)),
        softenerSachetPrice: Math.max(0, Number(softenerPrice || 5)),
        supportsFold,
        tiers,
      });
      await loadAll();
      showAlert('บันทึกตั้งค่าสำเร็จ', 'อัปเดตอัตราค่าซัก-อบ ซองน้ำยา และเวลาถังเรียบร้อยแล้ว');
    } catch (err: any) {
      showAlert('บันทึกไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSavingSettings(false);
    }
  };

  const updateTierField = (index: number, field: keyof LaundryMachineTier, raw: string) => {
    const val = Number(raw.replace(/[^0-9.]/g, '')) || 0;
    setTiers((prev) => prev.map((t, i) => (i === index ? { ...t, [field]: val } : t)));
  };

  const handleAccept = async (order: LaundryOrder) => {
    try {
      setBusyOrderId(order.id);
      await LaundryService.merchantAcceptOrder(order.id, merchantId);
      await loadAll();
    } catch (err: any) {
      showAlert('รับงานไม่สำเร็จ', err?.message);
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleRejectOrder = async (order: LaundryOrder) => {
    if (!isOwner && !can('can_cancel_orders')) {
      showAlert('ไม่มีสิทธิ์ดำเนินการ', 'เฉพาะเจ้าของร้านหรือผู้มีสิทธิ์ยกเลิกออเดอร์เท่านั้นที่ปฏิเสธงานได้');
      return;
    }
    showAlert(
      'ยืนยันปฏิเสธงานซัก-อบผ้า',
      `ต้องการปฏิเสธออเดอร์ซัก-อบผ้า #${order.order_no || order.id} ใช่หรือไม่?`,
      [
        { text: 'ยกเลิก', style: 'cancel' },
        {
          text: 'ยืนยันปฏิเสธงาน',
          style: 'destructive',
          onPress: async () => {
            try {
              setBusyOrderId(order.id);
              await LaundryService.cancelLaundryOrder(order.id, 'พาร์ทเนอร์ไม่สะดวกรับงานนี้ในขณะนี้');
              await loadAll();
              showAlert('ปฏิเสธงานแล้ว', 'ระบบแจ้งเตือนลูกค้าและคืนสถานะเรียบร้อยแล้ว');
            } catch (err: any) {
              showAlert('ปฏิเสธงานไม่สำเร็จ', err?.message);
            } finally {
              setBusyOrderId(null);
            }
          },
        },
      ]
    );
  };

  const handleSendActualQR = async (order: LaundryOrder) => {
    const weight = Number(inspectWeightByOrder[order.id] || order.estimated_weight_kg || 14);
    const tierCode = inspectTierByOrder[order.id] || order.estimated_tier_code || '14kg';
    const tier = tiers.find((t) => t.tier_code === tierCode) || tiers[0];
    if (!Number.isFinite(weight) || weight <= 0) {
      showAlert('น้ำหนักไม่ถูกต้อง', 'กรุณาระบุน้ำหนักผ้าจริงเป็นกิโลกรัม');
      return;
    }
    try {
      setBusyOrderId(order.id);
      await LaundryService.merchantConfirmActualDrumAndRequestQR(order.id, merchantId, {
        actualWeightKg: weight,
        actualTier: tier,
      });
      await loadAll();
      showQuickToast('ส่งน้ำหนักจริงและ QR ให้ลูกค้าชำระแล้ว ✓', 'success', 2200);
    } catch (err: any) {
      showAlert('ส่งแจ้งเตือนไม่สำเร็จ', err?.message);
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleCancelUnpaidQrOrder = (order: LaundryOrder) => {
    if (!isOwner && !can('can_cancel_orders')) {
      showAlert('ไม่มีสิทธิ์ดำเนินการ', 'เฉพาะเจ้าของร้านหรือผู้มีสิทธิ์ยกเลิกออเดอร์เท่านั้น');
      return;
    }
    showAlert(
      'ยืนยันยกเลิกงานค้างชำระ QR เกิน 30 นาที',
      `ลูกค้ายังไม่ชำระ PromptPay QR ของออเดอร์ #${order.order_no || order.id} เกิน 30 นาที ต้องการยกเลิกงานนี้เพื่อเคลียร์คิวเครื่องใช่หรือไม่?`,
      [
        { text: 'รอลูกค้าต่อ', style: 'cancel' },
        {
          text: 'ยืนยันยกเลิกงาน',
          style: 'destructive',
          onPress: async () => {
            try {
              setBusyOrderId(order.id);
              await LaundryService.cancelLaundryOrder(
                order.id,
                'ลูกค้าไม่ชำระ PromptPay QR ภายใน 30 นาทีหลังพาร์ทเนอร์แจ้งน้ำหนักจริง'
              );
              await loadAll();
              showQuickToast('ยกเลิกงานค้างชำระ QR เกิน 30 นาทีเรียบร้อยแล้ว', 'success', 2200);
            } catch (err: any) {
              showAlert('ยกเลิกงานไม่สำเร็จ', err?.message);
            } finally {
              setBusyOrderId(null);
            }
          },
        },
      ]
    );
  };

  const handleStartWash = async (order: LaundryOrder) => {
    try {
      const pic = await pickRequiredPhoto();
      if (!pic) return;
      setBusyOrderId(order.id);
      await LaundryService.merchantStartWashing(order.id, merchantId, pic.uri, pic.base64);
      await loadAll();
    } catch (err: any) {
      showAlert('เริ่มซักไม่สำเร็จ', err?.message);
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleStartDry = async (order: LaundryOrder) => {
    try {
      setBusyOrderId(order.id);
      await LaundryService.merchantStartDrying(order.id, merchantId);
      await loadAll();
    } catch (err: any) {
      showAlert('เริ่มอบไม่สำเร็จ', err?.message);
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleExtendDry = async (order: LaundryOrder) => {
    try {
      setBusyOrderId(order.id);
      await LaundryService.merchantExtendDrying(order.id, merchantId, 10);
      await loadAll();
    } catch (err: any) {
      showAlert('ต่อเวลาอบไม่สำเร็จ', err?.message);
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleReadyForReturn = async (order: LaundryOrder) => {
    try {
      const pic = await pickRequiredPhoto();
      if (!pic) return;
      setBusyOrderId(order.id);
      await LaundryService.merchantMarkReadyForReturn(order.id, merchantId, pic.uri, pic.base64);
      await loadAll();
      showQuickToast('พร้อมส่งคืนแล้ว แจ้งไรเดอร์มารับทันที ✓', 'success', 2200);
    } catch (err: any) {
      showAlert('อัปเดตพร้อมส่งไม่สำเร็จ', err?.message);
    } finally {
      setBusyOrderId(null);
    }
  };

  if (!loading && config && config.businessType !== 'laundry') {
    return (
      <SafeAreaView style={styles.safeContainer} edges={['top']}>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 10 }}>
          <Text style={{ fontSize: 38 }}>🍲</Text>
          <Text style={{ fontSize: 16, color: '#0F172A', ...makeFontStyle('800'), textAlign: 'center' }}>
            บัญชีนี้ลงทะเบียนเป็นร้านค้าอาหาร/เครื่องดื่ม ไม่ใช่ร้านซัก-อบผ้า
          </Text>
          <TouchableOpacity
            onPress={() => router.replace('/(merchant)' as any)}
            style={{ backgroundColor: '#0F172A', paddingHorizontal: 18, paddingVertical: 10, borderRadius: 10 }}
          >
            <Text style={{ color: '#FACC15', ...makeFontStyle('800') }}>กลับหน้าหลักร้านค้า</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeContainer} edges={['top']}>
      {/* Style A Clean Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(merchant)' as any)
          }
        >
          <Text style={styles.backText}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <ServiceTileSvgIcon type="laundry" size={28} />
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>บริการรับซัก-อบผ้า</Text>
            <Text style={styles.headerSub}>
              {providerMode === 'owner_managed'
                ? 'ร้านซักผ้าดูแลเอง (ล็อกพิกัดร้าน)'
                : 'พาร์ทเนอร์รับซัก @ ตู้สะดวกซัก 24 ชม.'}
            </Text>
          </View>
        </View>
        <TouchableOpacity
          style={styles.reportPillBtn}
          onPress={() => router.push('/(merchant)/reports?mode=wallet' as any)}
        >
          <Text style={styles.reportPillText}>กระเป๋าเงิน</Text>
        </TouchableOpacity>
      </View>

      {/* Top Mode Switcher */}
      <View style={styles.tabBar}>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'orders' && styles.tabBtnActive]}
          onPress={() => setActiveTab('orders')}
        >
          <Text style={[styles.tabText, activeTab === 'orders' && styles.tabTextActive]}>
            งานซักผ้า ({orders.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'settings' && styles.tabBtnActive]}
          onPress={() => setActiveTab('settings')}
        >
          <Text style={[styles.tabText, activeTab === 'settings' && styles.tabTextActive]}>
            ตั้งค่าถังซัก &amp; ซองน้ำยา
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: sheetBottomPad }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadAll();
            }}
            tintColor="#0284C7"
          />
        }
      >
        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#0284C7" />
          </View>
        ) : activeTab === 'orders' ? (
          orders.length === 0 ? (
            <View style={styles.card}>
              <View style={{ alignItems: 'center', paddingVertical: 24, gap: 8 }}>
                <ServiceTileSvgIcon type="laundry" size={44} />
                <Text style={styles.cardTitle}>ยังไม่มีงานซักผ้าเข้ามา</Text>
                <Text style={[styles.mutedText, { textAlign: 'center' }]}>
                  เมื่อลูกค้าเรียกบริการซัก-อบผ้า งานจริงพร้อมรูปตะกร้าผ้าจะแสดงที่นี่ทันที
                </Text>
              </View>
            </View>
          ) : (
            orders.map((order) => {
              const meta = LAUNDRY_STATUS_META[order.status] || LAUNDRY_STATUS_META.pending_washer;
              const isBusy = busyOrderId === order.id;
              const washSec = order.status === 'washing' ? computeCountdownRemainingSec(order.wash_ends_at, nowMs) : 0;
              const drySec = order.status === 'drying' ? computeCountdownRemainingSec(order.dry_ends_at, nowMs) : 0;

              return (
                <View key={order.id} style={styles.card}>
                  <View style={styles.rowBetween}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cardTitle}>#{order.order_no} • {order.customer_name}</Text>
                      <Text style={styles.mutedSmall}>
                        {order.service_mode === 'wash_dry_fold' ? 'ซัก-อบ-พับ (30฿)' : 'ซัก-อบ (20฿)'} • ซอง {order.detergent_qty}+{order.softener_qty} • รับสุทธิ ฿{Number(order.merchant_payout).toFixed(2)}
                      </Text>
                    </View>
                    <View style={[styles.badge, { backgroundColor: meta.badgeBg }]}>
                      <Text style={[styles.badgeText, { color: meta.badgeText }]}>{meta.label}</Text>
                    </View>
                  </View>

                  {order.basket_photo_url ? (
                    <Image source={{ uri: order.basket_photo_url }} style={styles.basketImg} resizeMode="cover" />
                  ) : null}

                  <Text style={styles.mutedText}>
                    ลูกค้ากะไว้ ~{order.estimated_weight_kg} กก. • ระยะทาง {order.distance_km} กม. • การชำระ:{' '}
                    {order.payment_status === 'paid'
                      ? 'ชำระ QR แล้ว 100%'
                      : order.slip_verify_status === 'pending_admin'
                      ? 'ลูกค้าแนบสลิปแล้ว • รอแอดมินยืนยันยอด'
                      : order.payment_status === 'awaiting_qr_payment'
                      ? 'รอโอน PromptPay QR'
                      : 'รอตรวจถัง'}
                  </Text>

                  {(order.status === 'washing' || order.status === 'drying') && (
                    <View style={styles.timerBanner}>
                      <Text style={styles.timerLabel}>
                        {order.status === 'washing' ? 'กำลังซัก • เวลาคงเหลือ' : 'กำลังอบ • เวลาคงเหลือ'}
                      </Text>
                      <Text style={styles.timerValue}>
                        {formatCountdownMMSS(order.status === 'washing' ? washSec : drySec)}
                      </Text>
                    </View>
                  )}

                  {order.status === 'pending_washer' && (
                    <View style={styles.twoCol}>
                      <TouchableOpacity
                        style={[styles.rejectWashBtn, isBusy && { opacity: 0.6 }]}
                        onPress={() => handleRejectOrder(order)}
                        disabled={isBusy}
                      >
                        <Text style={styles.rejectWashText}>ปฏิเสธงาน</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.primaryBtnFlex, isBusy && { opacity: 0.6 }]}
                        onPress={() => handleAccept(order)}
                        disabled={isBusy}
                      >
                        <Text style={styles.primaryBtnText}>รับงานซัก (เรียกไรเดอร์ขา 1)</Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  {order.status === 'received_inspecting_payment' &&
                    order.payment_status !== 'paid' &&
                    order.slip_verify_status === 'pending_admin' && (
                      <View style={styles.pendingVerifyBanner}>
                        <Text style={styles.pendingVerifyText}>
                          ⏳ ลูกค้าแนบสลิป PromptPay แล้ว • กำลังรอแอดมินยืนยันยอด (กรุณาอย่าหยอดเหรียญก่อนระบบยืนยัน)
                        </Text>
                      </View>
                    )}

                  {order.status === 'received_inspecting_payment' &&
                    order.payment_status !== 'paid' &&
                    order.slip_verify_status !== 'pending_admin' && (
                    <View style={styles.inspectBox}>
                      <Text style={styles.inspectTitle}>Confirm-Before-Wash: ชั่งน้ำหนัก &amp; เลือกถังจริงก่อนหยอดเหรียญ</Text>
                      <TextInput
                        style={styles.input}
                        keyboardType="decimal-pad"
                        value={inspectWeightByOrder[order.id] ?? ''}
                        onChangeText={(txt) =>
                          setInspectWeightByOrder((prev) => ({ ...prev, [order.id]: txt }))
                        }
                        placeholder="น้ำหนักจริง (กก.)"
                      />
                      <CompactSelectDropdown
                        options={tierDropdownOptions}
                        value={inspectTierByOrder[order.id] || '14kg'}
                        onSelect={(v) =>
                          setInspectTierByOrder((prev) => ({ ...prev, [order.id]: String(v) }))
                        }
                        title="เลือกขนาดถังจริง"
                      />
                      <TouchableOpacity
                        style={[styles.goldBtn, isBusy && { opacity: 0.6 }]}
                        onPress={() => handleSendActualQR(order)}
                        disabled={isBusy}
                      >
                        <Text style={styles.goldBtnText}>
                          {order.payment_status === 'awaiting_qr_payment'
                            ? 'อัปเดตยอด & ส่ง PromptPay QR ซ้ำ'
                            : 'ส่งยอดจริง & แจ้งเตือน PromptPay QR ให้ลูกค้า'}
                        </Text>
                      </TouchableOpacity>
                      {order.payment_status === 'awaiting_qr_payment' &&
                        order.qr_requested_at &&
                        nowMs - new Date(order.qr_requested_at).getTime() >= 30 * 60 * 1000 && (
                          <TouchableOpacity
                            style={[
                              styles.outlineAmberBtn,
                              { borderColor: '#FCA5A5', backgroundColor: '#FEF2F2', marginTop: 8 },
                              isBusy && { opacity: 0.6 },
                            ]}
                            onPress={() => handleCancelUnpaidQrOrder(order)}
                            disabled={isBusy}
                          >
                            <Text style={[styles.outlineAmberText, { color: '#DC2626' }]}>
                              ❌ ยกเลิกงาน (ลูกค้าไม่ชำระ QR เกิน 30 นาที)
                            </Text>
                          </TouchableOpacity>
                        )}
                    </View>
                  )}

                  {order.payment_status === 'paid' && order.status === 'waiting_machine' && (
                    <TouchableOpacity
                      style={[styles.skyBtn, isBusy && { opacity: 0.6 }]}
                      onPress={() => handleStartWash(order)}
                      disabled={isBusy}
                    >
                      <Text style={styles.skyBtnText}>
                        ถ่ายรูปนำผ้าลงถัง (จุดที่ 3) &amp; กดเริ่มซัก ({order.wash_duration_min} นาที)
                      </Text>
                    </TouchableOpacity>
                  )}

                  {order.status === 'washing' && (
                    <TouchableOpacity
                      style={[styles.goldBtn, isBusy && { opacity: 0.6 }]}
                      onPress={() => handleStartDry(order)}
                      disabled={isBusy}
                    >
                      <Text style={styles.goldBtnText}>
                        ซักเสร็จแล้ว · ย้ายเข้าตู้อบ ({order.dry_duration_min} นาที)
                      </Text>
                    </TouchableOpacity>
                  )}

                  {order.status === 'drying' && (
                    <View style={styles.twoCol}>
                      <TouchableOpacity
                        style={styles.outlineAmberBtn}
                        onPress={() => handleExtendDry(order)}
                        disabled={isBusy}
                      >
                        <Text style={styles.outlineAmberText}>+10 นาที (ผ้าหนา)</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.primaryBtnFlex}
                        onPress={() => handleReadyForReturn(order)}
                        disabled={isBusy}
                      >
                        <Text style={styles.primaryBtnText}>ถ่ายรูปพร้อมส่ง · เรียกไรเดอร์ขา 2</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              );
            })
          )
        ) : (
          /* Settings Tab */
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>รูปแบบผู้ให้บริการรับซัก-อบผ้า</Text>
              <Text style={styles.mutedText}>
                เลือกระหว่างร้านซักผ้าที่มีเจ้าของ/พนักงาน (ล็อกพิกัดร้าน) หรือพาร์ทเนอร์อิสระประจำตู้ 24 ชม.
              </Text>
              <View style={styles.twoCol}>
                <TouchableOpacity
                  style={[styles.modePill, providerMode === 'owner_managed' && styles.modePillActive]}
                  onPress={() => setProviderMode('owner_managed')}
                >
                  <Text style={[styles.modePillText, providerMode === 'owner_managed' && styles.modePillTextActive]}>
                    เจ้าของร้านซักดูแลเอง
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modePill, providerMode === 'open_self_service' && styles.modePillActive]}
                  onPress={() => setProviderMode('open_self_service')}
                >
                  <Text style={[styles.modePillText, providerMode === 'open_self_service' && styles.modePillTextActive]}>
                    พาร์ทเนอร์ @ ตู้ 24 ชม.
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={[styles.twoCol, { marginTop: 12 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>น้ำยาซัก (บาท/ซอง)</Text>
                  <TextInput style={styles.input} keyboardType="numeric" value={detergentPrice} onChangeText={setDetergentPrice} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>ปรับผ้านุ่ม (บาท/ซอง)</Text>
                  <TextInput style={styles.input} keyboardType="numeric" value={softenerPrice} onChangeText={setSoftenerPrice} />
                </View>
              </View>

              <View style={[styles.rowBetween, { marginTop: 12 }]}>
                <Text style={styles.fieldLabel}>เปิดรับโหมดซัก-อบ-พับ (30฿)</Text>
                <Switch value={supportsFold} onValueChange={setSupportsFold} trackColor={{ true: '#0284C7', false: '#CBD5E1' }} />
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>กำหนดราคาหยอดเหรียญ &amp; เวลาแต่ละขนาดถัง</Text>
              <Text style={styles.mutedText}>
                แพลตฟอร์มไม่หัก GP บนค่าหยอดตู้และซองน้ำยา (GP 0%)
              </Text>
              {tiers.map((tier, idx) => (
                <View key={tier.tier_code} style={styles.tierRowCard}>
                  <Text style={styles.tierLabel}>{tier.label}</Text>
                  <View style={styles.fourCol}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.miniLabel}>ซัก (฿)</Text>
                      <TextInput
                        style={styles.miniInput}
                        keyboardType="numeric"
                        value={String(tier.wash_price)}
                        onChangeText={(v) => updateTierField(idx, 'wash_price', v)}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.miniLabel}>เวลาซัก(น.)</Text>
                      <TextInput
                        style={styles.miniInput}
                        keyboardType="numeric"
                        value={String(tier.wash_duration_min)}
                        onChangeText={(v) => updateTierField(idx, 'wash_duration_min', v)}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.miniLabel}>อบ (฿)</Text>
                      <TextInput
                        style={styles.miniInput}
                        keyboardType="numeric"
                        value={String(tier.dry_price)}
                        onChangeText={(v) => updateTierField(idx, 'dry_price', v)}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.miniLabel}>เวลาอบ(น.)</Text>
                      <TextInput
                        style={styles.miniInput}
                        keyboardType="numeric"
                        value={String(tier.dry_duration_min)}
                        onChangeText={(v) => updateTierField(idx, 'dry_duration_min', v)}
                      />
                    </View>
                  </View>
                </View>
              ))}

              <TouchableOpacity
                style={[styles.primaryBtn, { marginTop: 12 }, savingSettings && { opacity: 0.6 }]}
                onPress={handleSaveSettings}
                disabled={savingSettings}
              >
                <Text style={styles.primaryBtnText}>
                  {savingSettings ? 'กำลังบันทึก...' : 'บันทึกราคาและเวลาถังซัก'}
                </Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: { flex: 1, backgroundColor: '#F8FAFC' },
  centerBox: { paddingVertical: 60, alignItems: 'center' },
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
  backText: { fontSize: 18, color: '#0F172A', ...makeFontStyle('800') },
  headerTitle: { fontSize: 15.5, color: '#0F172A', ...makeFontStyle('800') },
  headerSub: { fontSize: 11, color: '#64748B' },
  reportPillBtn: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  reportPillText: { fontSize: 11.5, color: '#FACC15', ...makeFontStyle('800') },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: '#0F172A' },
  tabText: { fontSize: 12.5, color: '#475569', ...makeFontStyle('700') },
  tabTextActive: { color: '#FACC15', ...makeFontStyle('800') },
  scrollContent: { padding: 14, gap: 12 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
  },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitle: { fontSize: 14.5, color: '#0F172A', ...makeFontStyle('800') },
  mutedText: { fontSize: 12.5, color: '#64748B', marginTop: 4 },
  mutedSmall: { fontSize: 11.5, color: '#64748B', marginTop: 2 },
  badge: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  badgeText: { fontSize: 11, ...makeFontStyle('800') },
  basketImg: { width: '100%', height: 150, borderRadius: 12, marginTop: 10, backgroundColor: '#E2E8F0' },
  timerBanner: {
    marginTop: 10,
    backgroundColor: '#E0F2FE',
    borderWidth: 1,
    borderColor: '#7DD3FC',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  timerLabel: { fontSize: 12.5, color: '#0369A1', ...makeFontStyle('700') },
  timerValue: { fontSize: 18, color: '#0C4A6E', ...makeFontStyle('800') },
  inspectBox: {
    marginTop: 10,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
    gap: 8,
  },
  inspectTitle: { fontSize: 12.5, color: '#0F172A', ...makeFontStyle('700') },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13.5,
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
  },
  primaryBtn: {
    marginTop: 10,
    backgroundColor: '#0F172A',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryBtnFlex: {
    flex: 1.4,
    backgroundColor: '#0F172A',
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { fontSize: 12.5, color: '#FACC15', textAlign: 'center', ...makeFontStyle('800') },
  goldBtn: {
    marginTop: 6,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  goldBtnText: { fontSize: 12.5, color: '#0F172A', ...makeFontStyle('800') },
  skyBtn: {
    marginTop: 10,
    backgroundColor: '#0284C7',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  skyBtnText: { fontSize: 12.5, color: '#FFFFFF', textAlign: 'center', ...makeFontStyle('800') },
  twoCol: { flexDirection: 'row', gap: 8, marginTop: 10 },
  outlineAmberBtn: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    backgroundColor: '#FFFBEB',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineAmberText: { fontSize: 12.5, color: '#B45309', ...makeFontStyle('800') },
  rejectWashBtn: {
    flex: 0.8,
    borderWidth: 1.5,
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rejectWashText: { fontSize: 12.5, color: '#DC2626', ...makeFontStyle('800') },
  pendingVerifyBanner: {
    marginTop: 10,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 10,
  },
  pendingVerifyText: { fontSize: 12, color: '#92400E', lineHeight: 17, ...makeFontStyle('700') },
  modePill: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },
  modePillActive: { borderColor: '#0F172A', backgroundColor: '#0F172A' },
  modePillText: { fontSize: 12, color: '#334155', ...makeFontStyle('700') },
  modePillTextActive: { color: '#FACC15', ...makeFontStyle('800') },
  fieldLabel: { fontSize: 12.5, color: '#334155', marginBottom: 4, ...makeFontStyle('700') },
  tierRowCard: {
    marginTop: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  tierLabel: { fontSize: 13, color: '#0F172A', marginBottom: 6, ...makeFontStyle('800') },
  fourCol: { flexDirection: 'row', gap: 6 },
  miniLabel: { fontSize: 10.5, color: '#64748B', marginBottom: 2 },
  miniInput: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 12.5,
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
    textAlign: 'center',
  },
});
