import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { ScreenGuideHelpButton } from '../../src/components/ScreenGuideHelpButton';
import { ServiceTileSvgIcon } from '../../src/components/CustomerGrabIcons';
import { CountdownRingBadge } from '../../src/components/DumriNumberMotions';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { showAlert } from '../../src/utils/alert';
import { registerScreenCacheClearer } from '../../src/utils/screenCacheRegistry';
import { callPhoneNumber } from '../../src/utils/phoneCall';
import { showQuickToast } from '../../src/components/QuickToastHost';
import { makeFontStyle } from '../../src/theme/typography';

type TabKey = 'orders' | 'settings';

interface MerchantLaundrySnapshot {
  config: MerchantLaundryConfig | null;
  orders: LaundryOrder[];
}

const merchantLaundrySnapshotCache = new Map<number, MerchantLaundrySnapshot>();
registerScreenCacheClearer('merchant:laundry', () => {
  merchantLaundrySnapshotCache.clear();
});

export default function MerchantLaundryControlScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { isOwner, can } = useMerchantStaffSession();
  const canManageOrders = isOwner || can('can_manage_orders');
  const denyManageOrders = () => {
    showAlert(
      'ไม่มีสิทธิ์จัดการงานซัก-อบผ้า',
      'บัญชีพนักงานของคุณไม่ได้รับอนุญาตให้รับงาน แจ้งราคา/น้ำหนัก หรืออัปเดตสถานะงาน กรุณาแจ้งหัวหน้าหรือเจ้าของร้าน'
    );
  };
  const merchantId = Number(profile?.id || 0);
  const sheetBottomPad = useSafeSheetPadding(24);
  const initialSnap = merchantId ? merchantLaundrySnapshotCache.get(merchantId) : undefined;
  const mountedMerchantRef = useRef<number>(merchantId);
  mountedMerchantRef.current = merchantId;
  const lastHydratedMerchantRef = useRef<number>(merchantId);

  const [activeTab, setActiveTab] = useState<TabKey>('orders');
  const [loading, setLoading] = useState(!initialSnap);
  const [refreshing, setRefreshing] = useState(false);
  const [orders, setOrders] = useState<LaundryOrder[]>(initialSnap?.orders ?? []);
  const [config, setConfig] = useState<MerchantLaundryConfig | null>(initialSnap?.config ?? null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Extra-weight / drum adjustment per-order selections
  const [inspectWeightByOrder, setInspectWeightByOrder] = useState<Record<number, string>>(() => {
    const next: Record<number, string> = {};
    (initialSnap?.orders ?? []).forEach((o) => {
      next[o.id] = String(o.actual_weight_kg ?? o.estimated_weight_kg ?? 14);
    });
    return next;
  });
  const [inspectTierByOrder, setInspectTierByOrder] = useState<Record<number, string>>(() => {
    const next: Record<number, string> = {};
    (initialSnap?.orders ?? []).forEach((o) => {
      next[o.id] = o.actual_tier_code || o.estimated_tier_code || '14kg';
    });
    return next;
  });
  const [inspectExtraFeeByOrder, setInspectExtraFeeByOrder] = useState<Record<number, string>>({});
  const [inspectNoteByOrder, setInspectNoteByOrder] = useState<Record<number, string>>({});
  const [adjustPanelOpenByOrder, setAdjustPanelOpenByOrder] = useState<Record<number, boolean>>({});
  const [busyOrderId, setBusyOrderId] = useState<number | null>(null);
  const busyOrderIdsRef = useRef<Set<number>>(new Set());
  const savingSettingsRef = useRef(false);

  // Settings Tab State
  const [providerMode, setProviderMode] = useState<LaundryProviderMode>(
    initialSnap?.config?.providerMode || 'open_self_service'
  );
  const [detergentPrice, setDetergentPrice] = useState(
    String(initialSnap?.config?.detergentSachetPrice ?? 5)
  );
  const [softenerPrice, setSoftenerPrice] = useState(
    String(initialSnap?.config?.softenerSachetPrice ?? 5)
  );
  const [supportsFold, setSupportsFold] = useState(initialSnap?.config?.supportsFold ?? true);
  const [tiers, setTiers] = useState<LaundryMachineTier[]>(
    initialSnap?.config?.tiers && initialSnap.config.tiers.length > 0
      ? initialSnap.config.tiers
      : DEFAULT_LAUNDRY_TIERS
  );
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
      if (mountedMerchantRef.current !== merchantId) return;
      merchantLaundrySnapshotCache.set(merchantId, { config: cfg, orders: list });
      setConfig(cfg);
      setProviderMode(cfg.providerMode);
      setDetergentPrice(String(cfg.detergentSachetPrice));
      setSoftenerPrice(String(cfg.softenerSachetPrice));
      setSupportsFold(cfg.supportsFold);
      setTiers(cfg.tiers.length > 0 ? cfg.tiers : DEFAULT_LAUNDRY_TIERS);
      setOrders(list);
      setNowMs(Date.now());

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
      if (mountedMerchantRef.current === merchantId) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [merchantId]);

  useEffect(() => {
    if (lastHydratedMerchantRef.current !== merchantId) {
      lastHydratedMerchantRef.current = merchantId;
      const snap = merchantId ? merchantLaundrySnapshotCache.get(merchantId) : undefined;
      if (snap) {
        setConfig(snap.config);
        setOrders(snap.orders);
        if (snap.config) {
          setProviderMode(snap.config.providerMode);
          setDetergentPrice(String(snap.config.detergentSachetPrice));
          setSoftenerPrice(String(snap.config.softenerSachetPrice));
          setSupportsFold(snap.config.supportsFold);
          setTiers(snap.config.tiers.length > 0 ? snap.config.tiers : DEFAULT_LAUNDRY_TIERS);
        }
        setLoading(false);
      } else {
        setConfig(null);
        setOrders([]);
        setLoading(Boolean(merchantId));
      }
    }
    loadAll();
    const unsub = LaundryService.subscribeLaundryOrders(
      (updated) => {
        if (Number(updated.merchant_id) === merchantId) {
          loadAll();
        }
      },
      { merchantId, debounceMs: 300 }
    );
    return unsub;
  }, [merchantId, loadAll]);

  const hasActiveCycleTimer = useMemo(
    () => orders.some((o) => o.status === 'washing' || o.status === 'drying'),
    [orders]
  );

  const hasUnpaidQuoteTimer = useMemo(
    () =>
      orders.some(
        (o) =>
          o.status === 'received_inspecting_payment' &&
          o.payment_status === 'awaiting_qr_payment' &&
          Boolean(o.qr_requested_at)
      ),
    [orders]
  );

  useEffect(() => {
    if (activeTab !== 'orders' || (!hasActiveCycleTimer && !hasUnpaidQuoteTimer)) return;
    setNowMs(Date.now());
    const t = setInterval(
      () => setNowMs(Date.now()),
      hasActiveCycleTimer ? 1000 : 15000
    );
    return () => clearInterval(t);
  }, [activeTab, hasActiveCycleTimer, hasUnpaidQuoteTimer]);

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
    if (!merchantId || savingSettingsRef.current) return;
    if (!isOwner && !can('can_edit_menu_catalog')) {
      showAlert('ไม่มีสิทธิ์ดำเนินการ', 'เฉพาะเจ้าของร้านหรือผู้มีสิทธิ์แก้ไขรายการ/ราคาเท่านั้นที่บันทึกตั้งค่าซัก-อบผ้าได้');
      return;
    }
    savingSettingsRef.current = true;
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
      savingSettingsRef.current = false;
      setSavingSettings(false);
    }
  };

  const updateTierField = (index: number, field: keyof LaundryMachineTier, raw: string) => {
    if (field === 'label' || field === 'tier_code') {
      setTiers((prev) => prev.map((t, i) => (i === index ? { ...t, [field]: raw } : t)));
      return;
    }
    const val = Number(raw.replace(/[^0-9.]/g, '')) || 0;
    setTiers((prev) => prev.map((t, i) => (i === index ? { ...t, [field]: val } : t)));
  };

  const handleAddDrumTier = () => {
    setTiers((prev) => {
      const nextKg = Math.min(60, Math.max(...prev.map((t) => Number(t.max_weight_kg || 0)), 18) + 4);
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
  };

  const handleRemoveDrumTier = (index: number) => {
    setTiers((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
  };

  const handleAccept = async (order: LaundryOrder) => {
    if (!canManageOrders) {
      denyManageOrders();
      return;
    }
    if (busyOrderIdsRef.current.has(order.id)) return;
    busyOrderIdsRef.current.add(order.id);
    setBusyOrderId(order.id);
    try {
      await LaundryService.merchantAcceptOrder(order.id, merchantId);
      await loadAll();
    } catch (err: any) {
      showAlert('รับงานไม่สำเร็จ', err?.message);
    } finally {
      busyOrderIdsRef.current.delete(order.id);
      setBusyOrderId((prev) => (prev === order.id ? null : prev));
    }
  };

  const handleRejectOrder = async (order: LaundryOrder) => {
    if (!canManageOrders) {
      denyManageOrders();
      return;
    }
    if (!isOwner && !can('can_cancel_orders')) {
      showAlert('ไม่มีสิทธิ์ดำเนินการ', 'เฉพาะเจ้าของร้านหรือผู้มีสิทธิ์ยกเลิกออเดอร์เท่านั้นที่ปฏิเสธงานได้');
      return;
    }
    if (busyOrderIdsRef.current.has(order.id)) return;
    showAlert(
      'ยืนยันปฏิเสธงานซัก-อบผ้า',
      `ต้องการปฏิเสธออเดอร์ซัก-อบผ้า #${order.order_no || order.id} ใช่หรือไม่?`,
      [
        { text: 'ยกเลิก', style: 'cancel' },
        {
          text: 'ยืนยันปฏิเสธงาน',
          style: 'destructive',
          onPress: async () => {
            if (busyOrderIdsRef.current.has(order.id)) return;
            busyOrderIdsRef.current.add(order.id);
            setBusyOrderId(order.id);
            try {
              await LaundryService.cancelLaundryOrder(order.id, 'พาร์ทเนอร์ไม่สะดวกรับงานนี้ในขณะนี้');
              await loadAll();
              showAlert('ปฏิเสธงานแล้ว', 'ระบบแจ้งเตือนลูกค้าและคืนสถานะเรียบร้อยแล้ว');
            } catch (err: any) {
              showAlert('ปฏิเสธงานไม่สำเร็จ', err?.message);
            } finally {
              busyOrderIdsRef.current.delete(order.id);
              setBusyOrderId((prev) => (prev === order.id ? null : prev));
            }
          },
        },
      ]
    );
  };

  const handleSendActualQR = async (order: LaundryOrder) => {
    if (!canManageOrders) {
      denyManageOrders();
      return;
    }
    if (busyOrderIdsRef.current.has(order.id)) return;
    const weight = Number(inspectWeightByOrder[order.id] || order.estimated_weight_kg || 14);
    const tierCode = inspectTierByOrder[order.id] || order.estimated_tier_code || '14kg';
    const tier = tiers.find((t) => t.tier_code === tierCode) || tiers[0];
    const extraManualFee = Math.max(0, Number((inspectExtraFeeByOrder[order.id] || '0').replace(/[^0-9.]/g, '')) || 0);
    const note = (inspectNoteByOrder[order.id] || '').trim();
    if (!Number.isFinite(weight) || weight <= 0) {
      showAlert('น้ำหนักไม่ถูกต้อง', 'กรุณาระบุน้ำหนักผ้าจริงเป็นกิโลกรัม');
      return;
    }
    busyOrderIdsRef.current.add(order.id);
    setBusyOrderId(order.id);
    try {
      const updated = await LaundryService.merchantAdjustWeightAndPrice(order.id, merchantId, {
        actualWeightKg: weight,
        actualTier: tier,
        extraManualFee,
        note: note || undefined,
      });
      setAdjustPanelOpenByOrder((prev) => ({ ...prev, [order.id]: false }));
      await loadAll();
      if (order.payment_status === 'paid' && Number(updated.extra_charge_amount || 0) > 0) {
        showQuickToast(
          `ส่ง QR ส่วนต่าง +฿${Number(updated.extra_charge_amount).toFixed(2)} ให้ลูกค้าแล้ว (กดเริ่มซักได้เลย!) ✓`,
          'success',
          2600
        );
      } else {
        showQuickToast('อัปเดตน้ำหนัก/ราคาและแจ้งเตือน QR ลูกค้าแล้ว ✓', 'success', 2200);
      }
    } catch (err: any) {
      showAlert('แจ้งปรับราคาไม่สำเร็จ', err?.message);
    } finally {
      busyOrderIdsRef.current.delete(order.id);
      setBusyOrderId((prev) => (prev === order.id ? null : prev));
    }
  };

  const handleRemindCustomerQr = async (order: LaundryOrder) => {
    if (!canManageOrders) {
      denyManageOrders();
      return;
    }
    if (busyOrderIdsRef.current.has(order.id)) return;
    busyOrderIdsRef.current.add(order.id);
    setBusyOrderId(order.id);
    try {
      await LaundryService.remindCustomerPayment(order.id);
      showQuickToast('ส่งแจ้งเตือนให้ลูกค้าสแกนชำระ QR แล้ว ✓', 'success', 2200);
    } catch (err: any) {
      showAlert('ส่งแจ้งเตือนไม่สำเร็จ', err?.message);
    } finally {
      busyOrderIdsRef.current.delete(order.id);
      setBusyOrderId((prev) => (prev === order.id ? null : prev));
    }
  };

  const handleCancelUnpaidQrOrder = (order: LaundryOrder) => {
    if (!canManageOrders) {
      denyManageOrders();
      return;
    }
    if (!isOwner && !can('can_cancel_orders')) {
      showAlert('ไม่มีสิทธิ์ดำเนินการ', 'เฉพาะเจ้าของร้านหรือผู้มีสิทธิ์ยกเลิกออเดอร์เท่านั้น');
      return;
    }
    if (busyOrderIdsRef.current.has(order.id)) return;
    showAlert(
      'ยืนยันยกเลิกงานค้างชำระ QR เกิน 30 นาที',
      `ลูกค้ายังไม่ชำระ PromptPay QR ของออเดอร์ #${order.order_no || order.id} เกิน 30 นาที ต้องการยกเลิกงานนี้เพื่อเคลียร์คิวเครื่องใช่หรือไม่?`,
      [
        { text: 'รอลูกค้าต่อ', style: 'cancel' },
        {
          text: 'ยืนยันยกเลิกงาน',
          style: 'destructive',
          onPress: async () => {
            if (busyOrderIdsRef.current.has(order.id)) return;
            busyOrderIdsRef.current.add(order.id);
            setBusyOrderId(order.id);
            try {
              await LaundryService.cancelLaundryOrder(
                order.id,
                'ลูกค้าไม่ชำระ PromptPay QR ภายใน 30 นาทีหลังพาร์ทเนอร์แจ้งน้ำหนักจริง'
              );
              await loadAll();
              showQuickToast('ยกเลิกงานค้างชำระ QR เกิน 30 นาทีเรียบร้อยแล้ว', 'success', 2200);
            } catch (err: any) {
              showAlert('ยกเลิกงานไม่สำเร็จ', err?.message);
            } finally {
              busyOrderIdsRef.current.delete(order.id);
              setBusyOrderId((prev) => (prev === order.id ? null : prev));
            }
          },
        },
      ]
    );
  };

  const handleStartWash = async (order: LaundryOrder) => {
    if (!canManageOrders) {
      denyManageOrders();
      return;
    }
    if (busyOrderIdsRef.current.has(order.id)) return;
    busyOrderIdsRef.current.add(order.id);
    setBusyOrderId(order.id);
    try {
      const pic = await pickRequiredPhoto();
      if (!pic) return;
      await LaundryService.merchantStartWashing(order.id, merchantId, pic.uri, pic.base64);
      await loadAll();
    } catch (err: any) {
      showAlert('เริ่มซักไม่สำเร็จ', err?.message);
    } finally {
      busyOrderIdsRef.current.delete(order.id);
      setBusyOrderId((prev) => (prev === order.id ? null : prev));
    }
  };

  const handleStartDry = async (order: LaundryOrder) => {
    if (!canManageOrders) {
      denyManageOrders();
      return;
    }
    if (busyOrderIdsRef.current.has(order.id)) return;
    busyOrderIdsRef.current.add(order.id);
    setBusyOrderId(order.id);
    try {
      await LaundryService.merchantStartDrying(order.id, merchantId);
      await loadAll();
    } catch (err: any) {
      showAlert('เริ่มอบไม่สำเร็จ', err?.message);
    } finally {
      busyOrderIdsRef.current.delete(order.id);
      setBusyOrderId((prev) => (prev === order.id ? null : prev));
    }
  };

  const handleExtendDry = async (order: LaundryOrder) => {
    if (!canManageOrders) {
      denyManageOrders();
      return;
    }
    if (busyOrderIdsRef.current.has(order.id)) return;
    busyOrderIdsRef.current.add(order.id);
    setBusyOrderId(order.id);
    try {
      await LaundryService.merchantExtendDrying(order.id, merchantId, 10);
      await loadAll();
    } catch (err: any) {
      showAlert('ต่อเวลาอบไม่สำเร็จ', err?.message);
    } finally {
      busyOrderIdsRef.current.delete(order.id);
      setBusyOrderId((prev) => (prev === order.id ? null : prev));
    }
  };

  const handleReadyForReturn = async (order: LaundryOrder) => {
    if (!canManageOrders) {
      denyManageOrders();
      return;
    }
    if (busyOrderIdsRef.current.has(order.id)) return;
    busyOrderIdsRef.current.add(order.id);
    setBusyOrderId(order.id);
    try {
      const pic = await pickRequiredPhoto();
      if (!pic) return;
      await LaundryService.merchantMarkReadyForReturn(order.id, merchantId, pic.uri, pic.base64);
      await loadAll();
      showQuickToast('พร้อมส่งคืนแล้ว แจ้งไรเดอร์มารับทันที ✓', 'success', 2200);
    } catch (err: any) {
      showAlert('อัปเดตพร้อมส่งไม่สำเร็จ', err?.message);
    } finally {
      busyOrderIdsRef.current.delete(order.id);
      setBusyOrderId((prev) => (prev === order.id ? null : prev));
    }
  };

  if (!loading && config && config.businessType !== 'laundry') {
    return (
      <SafeAreaView style={styles.safeContainer} edges={['top']}>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 10 }}>
          <Text style={{ fontSize: 38 }}>🍲</Text>
          <Text style={{ fontSize: 16, color: '#0A0A0A', ...makeFontStyle('800'), textAlign: 'center' }}>
            บัญชีนี้ลงทะเบียนเป็นร้านค้าอาหาร/เครื่องดื่ม ไม่ใช่ร้านซัก-อบผ้า
          </Text>
          <TouchableOpacity
            onPress={() => router.replace('/(merchant)' as any)}
            style={{ backgroundColor: '#0A0A0A', paddingHorizontal: 18, paddingVertical: 10, borderRadius: 10 }}
          >
            <Text style={{ color: '#F5B800', ...makeFontStyle('800') }}>กลับหน้าหลักร้านค้า</Text>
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
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <ScreenGuideHelpButton app="merchant" topic="merchant_laundry" variantStyle="light" compact />
          {isOwner && can('access_wallet_withdraw') && (
            <TouchableOpacity
              style={styles.reportPillBtn}
              onPress={() => router.push('/(merchant)/reports?mode=wallet' as any)}
            >
              <Text style={styles.reportPillText}>กระเป๋าเงิน</Text>
            </TouchableOpacity>
          )}
        </View>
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
            tintColor="#0F766E"
          />
        }
      >
        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color="#0F766E" />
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
                        {order.service_mode === 'wash_dry_fold'
                          ? `ซัก-อบ-พับ (${Number(order.service_fee || 35)}฿)`
                          : `ซัก-อบ (${Number(order.service_fee || 25)}฿)`}{' '}
                        • ซอง {order.detergent_qty}+{order.softener_qty} • หักค่าระบบ {Number(order.merchant_platform_fee || 2)}฿ • รับสุทธิ ฿{Number(order.merchant_payout).toFixed(2)}
                      </Text>
                    </View>
                    <View style={[styles.badge, { backgroundColor: meta.badgeBg }]}>
                      <Text style={[styles.badgeText, { color: meta.badgeText }]}>{meta.label}</Text>
                    </View>
                  </View>

                  {order.basket_photo_url ? (
                    <Image source={{ uri: order.basket_photo_url }} style={styles.basketImg} resizeMode="cover" />
                  ) : null}

                  {(() => {
                    const preferLeg2 =
                      ['ready_for_return', 'returning'].includes(order.status) &&
                      Boolean(order.leg2_rider_phone);
                    const activeRiderPhone = preferLeg2
                      ? order.leg2_rider_phone
                      : order.leg1_rider_phone || order.leg2_rider_phone;
                    const activeRiderName = preferLeg2
                      ? order.leg2_rider_name || 'ไรเดอร์ขา 2'
                      : order.leg1_rider_phone
                      ? order.leg1_rider_name || 'ไรเดอร์ขา 1'
                      : order.leg2_rider_name || 'ไรเดอร์ขา 2';
                    if (!order.customer_phone && !activeRiderPhone) return null;
                    return (
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                        {order.customer_phone ? (
                          <TouchableOpacity
                            style={{
                              flex: 1,
                              minWidth: 130,
                              backgroundColor: '#FEF9C3',
                              borderWidth: 1,
                              borderColor: '#FDE047',
                              borderRadius: 10,
                              paddingVertical: 8,
                              paddingHorizontal: 10,
                              alignItems: 'center',
                            }}
                            onPress={() =>
                              void callPhoneNumber(
                                order.customer_phone,
                                order.customer_name || 'ลูกค้า'
                              )
                            }
                            activeOpacity={0.8}
                          >
                            <Text style={{ fontSize: 12, color: '#854D0E', ...makeFontStyle('800') }}>
                              📞 โทรหาลูกค้า
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                        {activeRiderPhone ? (
                          <TouchableOpacity
                            style={{
                              flex: 1,
                              minWidth: 130,
                              backgroundColor: '#CCFBF1',
                              borderWidth: 1,
                              borderColor: '#99F6E4',
                              borderRadius: 10,
                              paddingVertical: 8,
                              paddingHorizontal: 10,
                              alignItems: 'center',
                            }}
                            onPress={() => void callPhoneNumber(activeRiderPhone, activeRiderName)}
                            activeOpacity={0.8}
                          >
                            <Text style={{ fontSize: 12, color: '#115E59', ...makeFontStyle('800') }}>
                              📞 โทรหาไรเดอร์
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    );
                  })()}

                  <Text style={styles.mutedText}>
                    ถัง {order.actual_tier_code || order.estimated_tier_code} (~{order.actual_weight_kg ?? order.estimated_weight_kg} กก.) • ระยะทาง {order.distance_km} กม. • การชำระ:{' '}
                    {order.payment_status === 'paid'
                      ? Number(order.extra_charge_amount || 0) > 0 && order.extra_charge_status !== 'paid'
                        ? `ชำระบิลหลักแล้ว (รอสแกนส่วนต่าง +฿${Number(order.extra_charge_amount).toFixed(2)})`
                        : 'ชำระ QR ครบ 100% แล้ว'
                      : order.slip_verify_status === 'pending_admin'
                      ? 'ลูกค้าแนบสลิปแล้ว • รอแอดมินยืนยันยอด'
                      : 'เปิด QR รอลูกค้าสแกนชำระ'}
                  </Text>

                  {(order.status === 'washing' || order.status === 'drying') && (
                    <View style={[styles.timerBanner, { alignItems: 'center', gap: 10 }]}>
                      <CountdownRingBadge
                        remainingSec={order.status === 'washing' ? washSec : drySec}
                        totalSec={
                          order.status === 'washing'
                            ? Math.max(60, Number(order.wash_duration_min || 30) * 60)
                            : Math.max(60, (Number(order.dry_duration_min || 30) + Number(order.dry_extra_min || 0)) * 60)
                        }
                        formattedClock={formatCountdownMMSS(order.status === 'washing' ? washSec : drySec)}
                        size={44}
                      />
                      <Text style={[styles.timerLabel, { flex: 1 }]}>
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
                        style={[
                          styles.rejectWashBtn,
                          (!canManageOrders || (!isOwner && !can('can_cancel_orders'))) && { opacity: 0.45 },
                          isBusy && { opacity: 0.6 },
                        ]}
                        onPress={() => handleRejectOrder(order)}
                        disabled={isBusy}
                      >
                        <Text style={styles.rejectWashText}>ปฏิเสธงาน</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.primaryBtnFlex,
                          !canManageOrders && { opacity: 0.45 },
                          isBusy && { opacity: 0.6 },
                        ]}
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
                      <Text style={[styles.inspectTitle, { color: '#B45309' }]}>
                        🔒 ผ้าถึงร้านแล้ว • ระบบล็อกรอลูกค้าสแกนจ่าย QR (฿{Number(order.total_amount).toFixed(2)}) ก่อนหยอดเหรียญ
                      </Text>
                      <Text style={{ fontSize: 11.5, color: '#475569', lineHeight: 17 }}>
                        เพื่อป้องกันคนซักเสียเงินหยอดตู้ฟรี กรุณารอให้ลูกค้าสแกนจ่าย QR ในแอปก่อน (หากผ้าจริงหนักเกินถังที่เลือก กดปุ่มปรับเพิ่มราคาด้านล่างได้เลย)
                      </Text>
                      <View style={styles.twoCol}>
                        <TouchableOpacity
                          style={[
                            styles.goldBtn,
                            { flex: 1, marginTop: 0 },
                            !canManageOrders && { opacity: 0.45 },
                            isBusy && { opacity: 0.6 },
                          ]}
                          onPress={() => handleRemindCustomerQr(order)}
                          disabled={isBusy}
                        >
                          <Text style={styles.goldBtnText}>🔔 แจ้งเตือนลูกค้าจ่าย QR</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            styles.outlineAmberBtn,
                            !canManageOrders && { opacity: 0.45 },
                            isBusy && { opacity: 0.6 },
                          ]}
                          onPress={() => {
                            if (!canManageOrders) {
                              denyManageOrders();
                              return;
                            }
                            setAdjustPanelOpenByOrder((prev) => ({ ...prev, [order.id]: !prev[order.id] }));
                          }}
                          disabled={isBusy}
                        >
                          <Text style={styles.outlineAmberText}>
                            {adjustPanelOpenByOrder[order.id] ? 'ซ่อนช่องปรับราคา ▲' : '⚖️ แจ้งปรับเพิ่มราคา ▼'}
                          </Text>
                        </TouchableOpacity>
                      </View>

                      {adjustPanelOpenByOrder[order.id] && (
                        <View style={{ marginTop: 6, gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#E2E8F0' }}>
                          <Text style={styles.inspectTitle}>ระบุน้ำหนักผ้าจริง &amp; ขนาดถังที่ต้องใช้ (อัปเดตยอด QR ทันที)</Text>
                          <View style={{ flexDirection: 'row', gap: 8 }}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.miniLabel}>น้ำหนักผ้าจริง (กก.)</Text>
                              <TextInput
                                style={styles.input}
                                keyboardType="decimal-pad"
                                value={inspectWeightByOrder[order.id] ?? ''}
                                onChangeText={(txt) =>
                                  setInspectWeightByOrder((prev) => ({ ...prev, [order.id]: txt }))
                                }
                                placeholder="เช่น 16"
                              />
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.miniLabel}>ค่าซัก/อบเพิ่มพิเศษ (฿ ถ้ามี)</Text>
                              <TextInput
                                style={styles.input}
                                keyboardType="numeric"
                                value={inspectExtraFeeByOrder[order.id] ?? ''}
                                onChangeText={(txt) =>
                                  setInspectExtraFeeByOrder((prev) => ({ ...prev, [order.id]: txt }))
                                }
                                placeholder="0"
                              />
                            </View>
                          </View>
                          <CompactSelectDropdown
                            options={tierDropdownOptions}
                            value={inspectTierByOrder[order.id] || order.estimated_tier_code || tiers[0]?.tier_code || '14kg'}
                            onSelect={(v) =>
                              setInspectTierByOrder((prev) => ({ ...prev, [order.id]: String(v) }))
                            }
                            title="เลือกขนาดถังจริง"
                          />
                          <TextInput
                            style={styles.input}
                            value={inspectNoteByOrder[order.id] ?? ''}
                            onChangeText={(txt) =>
                              setInspectNoteByOrder((prev) => ({ ...prev, [order.id]: txt }))
                            }
                            placeholder="หมายเหตุแจ้งลูกค้า (เช่น ผ้านวมหนาต้องขยายเป็นถัง 18 กก.)"
                          />
                          <TouchableOpacity
                            style={[
                              styles.primaryBtn,
                              { marginTop: 2 },
                              !canManageOrders && { opacity: 0.45 },
                              isBusy && { opacity: 0.6 },
                            ]}
                            onPress={() => handleSendActualQR(order)}
                            disabled={isBusy}
                          >
                            <Text style={styles.primaryBtnText}>บันทึกและอัปเดตยอด QR ใหม่ให้ลูกค้าทันที</Text>
                          </TouchableOpacity>
                        </View>
                      )}

                      {order.payment_status === 'awaiting_qr_payment' &&
                        order.qr_requested_at &&
                        nowMs - new Date(order.qr_requested_at).getTime() >= 30 * 60 * 1000 && (
                          <TouchableOpacity
                            style={[
                              styles.outlineAmberBtn,
                              { borderColor: '#FCA5A5', backgroundColor: '#FEF2F2', marginTop: 8 },
                              (!canManageOrders || (!isOwner && !can('can_cancel_orders'))) && { opacity: 0.45 },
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
                    <View style={{ marginTop: 8 }}>
                      <TouchableOpacity
                        style={[
                          styles.skyBtn,
                          { marginTop: 0 },
                          !canManageOrders && { opacity: 0.45 },
                          isBusy && { opacity: 0.6 },
                        ]}
                        onPress={() => handleStartWash(order)}
                        disabled={isBusy}
                      >
                        <Text style={styles.skyBtnText}>
                          📸 ถ่ายรูปนำผ้าลงถัง (จุดที่ 3) &amp; กดเริ่มซักทันที ({order.wash_duration_min} นาที)
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  {order.payment_status === 'paid' &&
                    ['waiting_machine', 'washing', 'drying'].includes(order.status) && (
                      <View style={{ marginTop: 8, gap: 8 }}>
                        {order.extra_charge_status === 'awaiting_qr' &&
                          Number(order.extra_charge_amount || 0) > 0 && (
                            <TouchableOpacity
                              style={[
                                styles.outlineAmberBtn,
                                {
                                  paddingVertical: 9,
                                  backgroundColor: '#FFFBEB',
                                  borderColor: '#F59E0B',
                                },
                                !canManageOrders && { opacity: 0.45 },
                                isBusy && { opacity: 0.6 },
                              ]}
                              onPress={async () => {
                                if (!canManageOrders) {
                                  denyManageOrders();
                                  return;
                                }
                                if (busyOrderIdsRef.current.has(order.id)) return;
                                busyOrderIdsRef.current.add(order.id);
                                setBusyOrderId(order.id);
                                try {
                                  await LaundryService.remindCustomerPayment(order.id);
                                  showQuickToast(
                                    `ส่งแจ้งเตือนยอดส่วนต่าง +฿${Number(order.extra_charge_amount).toFixed(2)} ให้ลูกค้าแล้ว`
                                  );
                                } catch (err: any) {
                                  showAlert('แจ้งเตือนไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
                                } finally {
                                  busyOrderIdsRef.current.delete(order.id);
                                  setBusyOrderId((prev) => (prev === order.id ? null : prev));
                                }
                              }}
                              disabled={isBusy}
                            >
                              <Text style={styles.outlineAmberText}>
                                🔔 แจ้งเตือนลูกค้าชำระยอดส่วนต่าง (+฿{Number(order.extra_charge_amount).toFixed(2)})
                              </Text>
                            </TouchableOpacity>
                          )}

                        {order.extra_charge_status !== 'paid' &&
                          order.extra_charge_status !== 'pending_admin' && (
                            <>
                              <TouchableOpacity
                                style={[
                                  styles.outlineAmberBtn,
                                  { paddingVertical: 9 },
                                  !canManageOrders && { opacity: 0.45 },
                                ]}
                                onPress={() => {
                                  if (!canManageOrders) {
                                    denyManageOrders();
                                    return;
                                  }
                                  setAdjustPanelOpenByOrder((prev) => ({
                                    ...prev,
                                    [order.id]: !prev[order.id],
                                  }));
                                }}
                                disabled={isBusy}
                              >
                                <Text style={styles.outlineAmberText}>
                                  {adjustPanelOpenByOrder[order.id]
                                    ? 'ซ่อนช่องแจ้งส่วนต่าง ▲'
                                    : Number(order.extra_charge_amount || 0) > 0
                                    ? `⚖️ แก้ไขยอดส่วนต่าง (+฿${Number(order.extra_charge_amount).toFixed(2)}) ▼`
                                    : '⚖️ น้ำหนักผ้าเกินถัง? แจ้งปรับเพิ่มราคาส่วนต่าง ▼'}
                                </Text>
                              </TouchableOpacity>

                              {adjustPanelOpenByOrder[order.id] && (
                                <View style={styles.inspectBox}>
                                  <Text style={styles.inspectTitle}>
                                    แจ้งยอดส่วนต่างน้ำหนักผ้าเพิ่ม (คนซักซัก/อบต่อเนื่องได้เลย ลูกค้าจ่ายส่วนต่างก่อนรับผ้าคืน)
                                  </Text>
                                  <View style={{ flexDirection: 'row', gap: 8 }}>
                                    <View style={{ flex: 1 }}>
                                      <Text style={styles.miniLabel}>น้ำหนักผ้าจริง (กก.)</Text>
                                      <TextInput
                                        style={styles.input}
                                        keyboardType="decimal-pad"
                                        value={inspectWeightByOrder[order.id] ?? ''}
                                        onChangeText={(txt) =>
                                          setInspectWeightByOrder((prev) => ({
                                            ...prev,
                                            [order.id]: txt,
                                          }))
                                        }
                                        placeholder="เช่น 18"
                                      />
                                    </View>
                                    <View style={{ flex: 1 }}>
                                      <Text style={styles.miniLabel}>ค่าซัก/อบเพิ่มพิเศษ (฿ ถ้ามี)</Text>
                                      <TextInput
                                        style={styles.input}
                                        keyboardType="numeric"
                                        value={inspectExtraFeeByOrder[order.id] ?? ''}
                                        onChangeText={(txt) =>
                                          setInspectExtraFeeByOrder((prev) => ({
                                            ...prev,
                                            [order.id]: txt,
                                          }))
                                        }
                                        placeholder="0"
                                      />
                                    </View>
                                  </View>
                                  <CompactSelectDropdown
                                    options={tierDropdownOptions}
                                    value={
                                      inspectTierByOrder[order.id] ||
                                      order.estimated_tier_code ||
                                      tiers[0]?.tier_code ||
                                      '14kg'
                                    }
                                    onSelect={(v) =>
                                      setInspectTierByOrder((prev) => ({
                                        ...prev,
                                        [order.id]: String(v),
                                      }))
                                    }
                                    title="เลือกขนาดถังที่ต้องขยาย"
                                  />
                                  <TextInput
                                    style={styles.input}
                                    value={inspectNoteByOrder[order.id] ?? ''}
                                    onChangeText={(txt) =>
                                      setInspectNoteByOrder((prev) => ({
                                        ...prev,
                                        [order.id]: txt,
                                      }))
                                    }
                                    placeholder="หมายเหตุแจ้งลูกค้า (เช่น ผ้าล้นถัง 14 กก. ต้องขยายเป็นถัง 18 กก.)"
                                  />
                                  <TouchableOpacity
                                    style={[
                                      styles.goldBtn,
                                      !canManageOrders && { opacity: 0.45 },
                                      isBusy && { opacity: 0.6 },
                                    ]}
                                    onPress={() => handleSendActualQR(order)}
                                    disabled={isBusy}
                                  >
                                    <Text style={styles.goldBtnText}>
                                      ส่ง QR ยอดส่วนต่างให้ลูกค้า (ซัก/อบต่อได้ทันที)
                                    </Text>
                                  </TouchableOpacity>
                                </View>
                              )}
                            </>
                          )}
                      </View>
                    )}

                  {order.status === 'washing' && (
                    <TouchableOpacity
                      style={[
                        styles.goldBtn,
                        !canManageOrders && { opacity: 0.45 },
                        isBusy && { opacity: 0.6 },
                      ]}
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
                        style={[
                          styles.outlineAmberBtn,
                          !canManageOrders && { opacity: 0.45 },
                          isBusy && { opacity: 0.6 },
                        ]}
                        onPress={() => handleExtendDry(order)}
                        disabled={isBusy}
                      >
                        <Text style={styles.outlineAmberText}>+10 นาที (ผ้าหนา)</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.primaryBtnFlex,
                          !canManageOrders && { opacity: 0.45 },
                          isBusy && { opacity: 0.6 },
                        ]}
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
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>เปิดรับโหมดซัก-อบ-พับ (35฿)</Text>
                  <Text style={styles.mutedSmall}>
                    โหมดซัก-อบมาตรฐาน 25฿ • หักค่าระบบฝั่งคนซัก 2฿/ออเดอร์ (GP 0% ค่าตู้/ซอง)
                  </Text>
                </View>
                <Switch value={supportsFold} onValueChange={setSupportsFold} trackColor={{ true: '#0F766E', false: '#D6D3C9' }} />
              </View>
            </View>

            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>กำหนดขนาดถัง น้ำหนักรองรับ ราคา &amp; เวลา</Text>
                  <Text style={styles.mutedText}>
                    ลูกค้ากดเลือกถังซักจากรายการนี้โดยตรงและสแกนจ่าย QR ได้ทันที (GP 0% ค่าตู้)
                  </Text>
                </View>
                <TouchableOpacity
                  style={{
                    backgroundColor: '#0A0A0A',
                    paddingHorizontal: 10,
                    paddingVertical: 7,
                    borderRadius: 10,
                  }}
                  onPress={handleAddDrumTier}
                >
                  <Text style={{ color: '#F5B800', fontSize: 11.5, ...makeFontStyle('800') }}>
                    + เพิ่มขนาดถัง
                  </Text>
                </TouchableOpacity>
              </View>
              {tiers.map((tier, idx) => (
                <View key={tier.tier_code || `tier-${idx}`} style={styles.tierRowCard}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.miniLabel}>ชื่อขนาดถัง #{idx + 1}</Text>
                      <TextInput
                        style={[styles.miniInput, { textAlign: 'left' }]}
                        value={tier.label}
                        onChangeText={(v) => updateTierField(idx, 'label', v)}
                        placeholder="เช่น ถังกลาง 10–14 กก."
                      />
                    </View>
                    <View style={{ width: 82 }}>
                      <Text style={styles.miniLabel}>สูงสุด (กก.)</Text>
                      <TextInput
                        style={styles.miniInput}
                        keyboardType="decimal-pad"
                        value={String(tier.max_weight_kg)}
                        onChangeText={(v) => updateTierField(idx, 'max_weight_kg', v)}
                      />
                    </View>
                    {tiers.length > 1 && (
                      <TouchableOpacity
                        style={{
                          marginTop: 15,
                          backgroundColor: '#FEE2E2',
                          borderWidth: 1,
                          borderColor: '#FCA5A5',
                          paddingHorizontal: 8,
                          paddingVertical: 7,
                          borderRadius: 8,
                        }}
                        onPress={() => handleRemoveDrumTier(idx)}
                      >
                        <Text style={{ fontSize: 11, color: '#DC2626', ...makeFontStyle('800') }}>ลบ</Text>
                      </TouchableOpacity>
                    )}
                  </View>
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
  backText: { fontSize: 18, color: '#0A0A0A', ...makeFontStyle('800') },
  headerTitle: { fontSize: 15.5, color: '#0A0A0A', ...makeFontStyle('800') },
  headerSub: { fontSize: 11, color: '#52524C' },
  reportPillBtn: {
    backgroundColor: '#0A0A0A',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  reportPillText: { fontSize: 11.5, color: '#F5B800', ...makeFontStyle('800') },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E2D9',
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: '#F7F7F5',
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: '#0A0A0A' },
  tabText: { fontSize: 12.5, color: '#52524C', ...makeFontStyle('700') },
  tabTextActive: { color: '#F5B800', ...makeFontStyle('800') },
  scrollContent: { padding: 14, gap: 12 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E2D9',
    padding: 14,
  },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitle: { fontSize: 14.5, color: '#0A0A0A', ...makeFontStyle('800') },
  mutedText: { fontSize: 12.5, color: '#52524C', marginTop: 4 },
  mutedSmall: { fontSize: 11.5, color: '#52524C', marginTop: 2 },
  badge: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  badgeText: { fontSize: 11, ...makeFontStyle('800') },
  basketImg: { width: '100%', height: 150, borderRadius: 12, marginTop: 10, backgroundColor: '#E5E2D9' },
  timerBanner: {
    marginTop: 10,
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#99F6E4',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  timerLabel: { fontSize: 12.5, color: '#115E59', ...makeFontStyle('700') },
  timerValue: { fontSize: 18, color: '#0B3D3B', ...makeFontStyle('800') },
  inspectBox: {
    marginTop: 10,
    backgroundColor: '#F7F7F5',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E2D9',
    padding: 10,
    gap: 8,
  },
  inspectTitle: { fontSize: 12.5, color: '#0A0A0A', ...makeFontStyle('700') },
  input: {
    borderWidth: 1,
    borderColor: '#D6D3C9',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13.5,
    color: '#0A0A0A',
    backgroundColor: '#FFFFFF',
  },
  primaryBtn: {
    marginTop: 10,
    backgroundColor: '#0A0A0A',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryBtnFlex: {
    flex: 1.4,
    backgroundColor: '#0A0A0A',
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { fontSize: 12.5, color: '#F5B800', textAlign: 'center', ...makeFontStyle('800') },
  goldBtn: {
    marginTop: 6,
    backgroundColor: '#F5B800',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  goldBtnText: { fontSize: 12.5, color: '#0A0A0A', ...makeFontStyle('800') },
  skyBtn: {
    marginTop: 10,
    backgroundColor: '#0F766E',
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
  modePillActive: { borderColor: '#0A0A0A', backgroundColor: '#0A0A0A' },
  modePillText: { fontSize: 12, color: '#334155', ...makeFontStyle('700') },
  modePillTextActive: { color: '#F5B800', ...makeFontStyle('800') },
  fieldLabel: { fontSize: 12.5, color: '#334155', marginBottom: 4, ...makeFontStyle('700') },
  tierRowCard: {
    marginTop: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  tierLabel: { fontSize: 13, color: '#0A0A0A', marginBottom: 6, ...makeFontStyle('800') },
  fourCol: { flexDirection: 'row', gap: 6 },
  miniLabel: { fontSize: 10.5, color: '#64748B', marginBottom: 2 },
  miniInput: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 12.5,
    color: '#0A0A0A',
    backgroundColor: '#FFFFFF',
    textAlign: 'center',
  },
});
