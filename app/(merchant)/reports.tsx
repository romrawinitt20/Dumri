import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Platform,
  RefreshControl,
  ActivityIndicator,
  Modal,
  TextInput,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';
import { DemoStore, type DemoOrder } from '../../src/services/demoStore';
import { LaundryService } from '../../src/services/laundryService';
import { CompactSelectDropdown } from '../../src/components/CompactSelectDropdown';
import {
  WithdrawalService,
  type WithdrawalRequest,
} from '../../src/services/withdrawalService';
import { calculateMerchantPlatformFee, getMerchantGpTier } from '../../src/utils/pricing';
import { MerchantProfileService } from '../../src/services/merchantProfileService';
import {
  PlatformSettingsService,
  type MerchantEffectiveTierInfo,
} from '../../src/services/platformSettingsService';
import { DEFAULT_MERCHANT_VAT_CONFIG, type MerchantVatConfig } from '../../src/utils/vat';
import { TabIcon } from '../../src/components/TabIcon';
import { ScreenGuideHelpButton } from '../../src/components/ScreenGuideHelpButton';
import { useMerchantStaffSession } from '../../src/hooks/useMerchantStaffSession';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { makeFontStyle } from '../../src/theme/typography';
import {
  MERCHANT_COLORS,
  MERCHANT_RADIUS,
  MERCHANT_SHADOW,
  MERCHANT_HERO_SHADOW,
} from '../../src/constants/merchantTheme';
import { showAlert } from '../../src/utils/alert';
import { registerScreenCacheClearer } from '../../src/utils/screenCacheRegistry';

type ScreenMode = 'wallet' | 'insights';
type InsightsTab = 'overview' | 'sales' | 'traffic' | 'customers' | 'menu';
type InsightsPeriod = 'today' | 'yesterday' | '7d' | '30d' | '90d';

const PERIOD_OPTIONS: Array<{ key: InsightsPeriod; label: string }> = [
  { key: 'today', label: 'วันนี้' },
  { key: 'yesterday', label: 'เมื่อวาน' },
  { key: '7d', label: '7 วันที่ผ่านมา' },
  { key: '30d', label: '30 วันที่ผ่านมา' },
  { key: '90d', label: '90 วันที่ผ่านมา' },
];

const INSIGHTS_TABS: Array<{ key: InsightsTab; label: string }> = [
  { key: 'overview', label: 'ภาพรวม' },
  { key: 'sales', label: 'ยอดขาย' },
  { key: 'traffic', label: 'การเข้าชม' },
  { key: 'customers', label: 'ลูกค้า' },
  { key: 'menu', label: 'เมนู' },
];

function formatMoney(v: number): string {
  return `฿${Number(v || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatShortThaiDate(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${d.getDate()} ${months[d.getMonth()]}`;
}

function formatTimeHHMM(iso?: string): string {
  if (!iso) return '--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function getPeriodBounds(period: InsightsPeriod): { start: number; end: number; prevStart: number; prevEnd: number } {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 24 * 3600 * 1000;
  if (period === 'today') {
    return { start: startOfToday, end: Date.now(), prevStart: startOfToday - dayMs, prevEnd: startOfToday };
  }
  if (period === 'yesterday') {
    return {
      start: startOfToday - dayMs,
      end: startOfToday,
      prevStart: startOfToday - 2 * dayMs,
      prevEnd: startOfToday - dayMs,
    };
  }
  const days = period === '7d' ? 7 : period === '30d' ? 30 : 90;
  const start = startOfToday - (days - 1) * dayMs;
  return { start, end: Date.now(), prevStart: start - days * dayMs, prevEnd: start };
}

function computeOrderNet(o: DemoOrder, totalCount: number): number {
  if (typeof o.merchant_payout === 'number' && o.merchant_payout > 0) return Number(o.merchant_payout);
  const sub = Number(o.subtotal || 0);
  const tier = getMerchantGpTier(totalCount);
  const gp = (sub * (o.gp_percent ?? tier.gpPercent)) / 100;
  const fee = o.merchant_platform_fee ?? calculateMerchantPlatformFee(sub);
  return Math.max(0, Number((sub - gp - fee).toFixed(2)));
}

/** Clean Zero-Dependency Cross-Platform Area/Bar Trend Chart */
function CleanTrendChart({
  points,
  accentColor = MERCHANT_COLORS.teal,
  unitPrefix = '',
}: {
  points: Array<{ label: string; value: number }>;
  accentColor?: string;
  unitPrefix?: string;
}) {
  const maxVal = Math.max(1, ...points.map((p) => p.value));

  if (Platform.OS === 'web') {
    const W = 560;
    const H = 160;
    const padL = 36;
    const padR = 14;
    const padT = 14;
    const padB = 26;
    const chartW = W - padL - padR;
    const chartH = H - padT - padB;
    const stepX = points.length > 1 ? chartW / (points.length - 1) : chartW;

    const coords = points.map((p, i) => ({
      x: padL + i * stepX,
      y: padT + chartH - (p.value / maxVal) * chartH,
      label: p.label,
      value: p.value,
    }));

    const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
    const areaPath =
      coords.length > 0
        ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + chartH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + chartH).toFixed(1)} Z`
        : '';

    const yTicks = [0, 0.5, 1].map((r) => ({
      y: padT + chartH - r * chartH,
      label: `${unitPrefix}${Math.round(maxVal * r)}`,
    }));

    const labelStep = Math.max(1, Math.ceil(coords.length / 6));

    return (
      <View style={{ width: '100%', paddingTop: 6 }}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 170, display: 'block' }}>
          <defs>
            <linearGradient id="dumriAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={accentColor} stopOpacity="0.32" />
              <stop offset="100%" stopColor={accentColor} stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {yTicks.map((t, idx) => (
            <g key={idx}>
              <line
                x1={padL}
                y1={t.y}
                x2={W - padR}
                y2={t.y}
                stroke="#E2E8F0"
                strokeWidth="1"
                strokeDasharray={idx === 0 ? undefined : '3 3'}
              />
              <text x={padL - 6} y={t.y + 4} textAnchor="end" fontSize="10" fill="#94A3B8">
                {t.label}
              </text>
            </g>
          ))}
          {areaPath ? <path d={areaPath} fill="url(#dumriAreaGrad)" /> : null}
          {linePath ? (
            <path d={linePath} fill="none" stroke={accentColor} strokeWidth="2.2" strokeLinejoin="round" />
          ) : null}
          {coords.map((c, idx) =>
            idx % labelStep === 0 || idx === coords.length - 1 ? (
              <text key={idx} x={c.x} y={H - 6} textAnchor="middle" fontSize="10" fill="#94A3B8">
                {c.label}
              </text>
            ) : null
          )}
        </svg>
      </View>
    );
  }

  // Clean Native Bar Fallback
  return (
    <View style={styles.nativeChartWrap}>
      <View style={styles.nativeBarsRow}>
        {points.slice(-12).map((p, idx) => {
          const pct = p.value > 0 ? Math.max(6, Math.round((p.value / maxVal) * 100)) : 0;
          return (
            <View key={idx} style={styles.nativeBarCol}>
              <View style={styles.nativeBarTrack}>
                <View
                  style={[
                    styles.nativeBarFill,
                    { height: `${pct}%` as any, backgroundColor: accentColor },
                  ]}
                />
              </View>
              <Text style={styles.nativeBarLabel} numberOfLines={1}>
                {p.label}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/** Clean Cross-Platform Customer Donut Chart (Screenshot 2 & 5) */
function CleanDonutChart({
  total,
  segments,
}: {
  total: number;
  segments: Array<{ label: string; count: number; color: string }>;
}) {
  if (Platform.OS === 'web') {
    const size = 128;
    const stroke = 16;
    const r = (size - stroke) / 2;
    const circ = 2 * Math.PI * r;
    const safeTotal = Math.max(1, total);
    let offsetAcc = 0;

    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="#EEF1F5"
            strokeWidth={stroke}
          />
          {total > 0 &&
            segments.map((seg, i) => {
              const frac = seg.count / safeTotal;
              const dash = frac * circ;
              const el = (
                <circle
                  key={i}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={stroke}
                  strokeDasharray={`${dash} ${circ - dash}`}
                  strokeDashoffset={-offsetAcc}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
              );
              offsetAcc += dash;
              return el;
            })}
        </svg>
        <View style={styles.donutCenter}>
          <Text style={styles.donutCenterLabel}>ลูกค้าทั้งหมด</Text>
          <Text style={styles.donutCenterVal}>{total}</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.nativeDonutCircle}>
      <Text style={styles.donutCenterLabel}>ลูกค้าทั้งหมด</Text>
      <Text style={styles.donutCenterVal}>{total}</Text>
    </View>
  );
}

const ACCEPTED_SALE_STATUSES = new Set([
  'merchant_confirmed',
  'merchant_accepted',
  'preparing',
  'ready_for_pickup',
  'rider_assigned',
  'picked_up',
  'delivering',
  'delivered',
]);

function isConfirmedMerchantSale(o: any): boolean {
  return (
    ACCEPTED_SALE_STATUSES.has(String(o?.status || '')) &&
    (o?.payment_method === 'cash' || o?.payment_status === 'paid')
  );
}

interface MerchantReportsSnapshot {
  orders: DemoOrder[];
  businessType: 'food' | 'laundry';
  shopName?: string;
  shopViews: any;
  merchantVat: MerchantVatConfig;
  merchantBalance: number;
  merchantWithdrawable: number;
  merchantLockedToday: number;
  withdrawals: WithdrawalRequest[];
  effectiveTier: MerchantEffectiveTierInfo;
  hasLoadedWallet: boolean;
  hasLoadedInsights: boolean;
}

const merchantReportsSnapshotCache = new Map<number, MerchantReportsSnapshot>();
registerScreenCacheClearer('merchant:reports', () => {
  merchantReportsSnapshotCache.clear();
});

function buildDefaultEffectiveTier(): MerchantEffectiveTierInfo {
  const base = PlatformSettingsService.getMerchantGpTier(0);
  const syncS = PlatformSettingsService.getSettingsSync();
  return {
    ...base,
    source: 'monthly_orders',
    merchantFeeAmount:
      syncS.merchant_fee_enabled && syncS.merchant_fee_type !== 'none'
        ? syncS.merchant_flat_fee ?? 2
        : 0,
    tierLadder: [],
  };
}

export default function MerchantReportsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string }>();
  const { profile } = useAuth();
  const { isOwner, isStaff, can, loaded: sessionLoaded } = useMerchantStaffSession();
  const sheetBottomPad = useSafeSheetPadding(18);
  const merchantId = Number(profile?.id || 0);
  const initialSnap = merchantId ? merchantReportsSnapshotCache.get(merchantId) : undefined;
  const [resolvedShopName, setResolvedShopName] = useState<string>(initialSnap?.shopName || '');
  const shopName = resolvedShopName || profile?.full_name || 'ร้านค้า DUMRI';
  const mountedMerchantRef = useRef<number>(merchantId);
  mountedMerchantRef.current = merchantId;
  const lastHydratedMerchantRef = useRef<number>(merchantId);
  const hasLoadedWalletRef = useRef<boolean>(Boolean(initialSnap?.hasLoadedWallet));
  const hasLoadedInsightsRef = useRef<boolean>(Boolean(initialSnap?.hasLoadedInsights));
  const insightsInFlightRef = useRef<boolean>(false);

  const [mode, setMode] = useState<ScreenMode>(
    params.mode === 'insights' ? 'insights' : 'wallet'
  );
  const modeRef = useRef<ScreenMode>(mode);
  modeRef.current = mode;
  const [insightsTab, setInsightsTab] = useState<InsightsTab>('overview');
  const [period, setPeriod] = useState<InsightsPeriod>('today');
  const [trafficMetric, setTrafficMetric] = useState<'visitors' | 'orders'>('visitors');
  const [customerTrendTab, setCustomerTrendTab] = useState<'new' | 'regular' | 'returning'>('new');

  const [orders, setOrders] = useState<DemoOrder[]>(initialSnap?.orders ?? []);
  const [businessType, setBusinessType] = useState<'food' | 'laundry'>(
    initialSnap?.businessType || 'food'
  );
  const [shopViews, setShopViews] = useState<any>(
    initialSnap?.shopViews || { today: 0, yesterday: 0, last7Days: 0, days30: 0, days90: 0 }
  );
  const [merchantVat, setMerchantVat] = useState<MerchantVatConfig>(
    initialSnap?.merchantVat || DEFAULT_MERCHANT_VAT_CONFIG
  );
  const [loading, setLoading] = useState(!initialSnap?.hasLoadedWallet && !initialSnap?.hasLoadedInsights);
  const [insightsLoading, setInsightsLoading] = useState(!initialSnap?.hasLoadedInsights);
  const [refreshing, setRefreshing] = useState(false);

  // Wallet & T+1 Withdrawal State
  const [merchantBalance, setMerchantBalance] = useState(initialSnap?.merchantBalance ?? 0);
  const [merchantWithdrawable, setMerchantWithdrawable] = useState(
    initialSnap?.merchantWithdrawable ?? 0
  );
  const [merchantLockedToday, setMerchantLockedToday] = useState(
    initialSnap?.merchantLockedToday ?? 0
  );
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>(
    initialSnap?.withdrawals ?? []
  );
  const [showWithdrawModal, setShowWithdrawModal] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawing, setWithdrawing] = useState(false);
  const isWithdrawingRef = useRef(false);
  const [showAllWithdrawalsModal, setShowAllWithdrawalsModal] = useState(false);
  const [allWithdrawalsFilter, setAllWithdrawalsFilter] = useState<'all' | 'pending' | 'completed' | 'rejected'>('all');
  const [previewSlipUrl, setPreviewSlipUrl] = useState<string | null>(null);
  const [effectiveTier, setEffectiveTier] = useState<MerchantEffectiveTierInfo>(
    () => initialSnap?.effectiveTier || buildDefaultEffectiveTier()
  );

  const updateSnapshot = useCallback(
    (patch: Partial<MerchantReportsSnapshot>) => {
      if (!merchantId) return;
      const prev = merchantReportsSnapshotCache.get(merchantId) || {
        orders: [],
        businessType: 'food' as const,
        shopViews: { today: 0, yesterday: 0, last7Days: 0, days30: 0, days90: 0 },
        merchantVat: DEFAULT_MERCHANT_VAT_CONFIG,
        merchantBalance: 0,
        merchantWithdrawable: 0,
        merchantLockedToday: 0,
        withdrawals: [],
        effectiveTier: buildDefaultEffectiveTier(),
        hasLoadedWallet: false,
        hasLoadedInsights: false,
      };
      merchantReportsSnapshotCache.set(merchantId, { ...prev, ...patch });
    },
    [merchantId]
  );

  useEffect(() => {
    if (!sessionLoaded) return;
    if (isStaff) {
      setMode('insights');
      return;
    }
    setMode(params.mode === 'insights' ? 'insights' : 'wallet');
  }, [params.mode, isStaff, sessionLoaded]);

  const loadWalletFast = useCallback(
    async (forceRefresh = false) => {
      if (!merchantId) {
        setWithdrawals([]);
        setLoading(false);
        return;
      }
      try {
        const [tPlusOne, wList, resolvedTier, mpNameRes] = await Promise.all([
          WithdrawalService.getWithdrawableSummary('merchant', merchantId),
          WithdrawalService.getAllRequests(
            {
              requester_type: 'merchant',
              requester_id: merchantId,
            },
            { signSlips: false, forceRefresh }
          ),
          PlatformSettingsService.resolveMerchantEffectiveTier(merchantId),
          (async () => {
            try {
              return await supabase
                .from('merchant_profiles')
                .select('shop_name')
                .eq('user_id', merchantId)
                .maybeSingle();
            } catch {
              return { data: null };
            }
          })(),
        ]);
        if (mountedMerchantRef.current !== merchantId) return;
        const loadedShopName = String(mpNameRes?.data?.shop_name || '').trim();
        if (loadedShopName) {
          setResolvedShopName(loadedShopName);
        }
        const filteredW = wList.filter((w) => w.requester_id === merchantId);
        setMerchantBalance(tPlusOne.totalBalance);
        setMerchantWithdrawable(tPlusOne.withdrawableAmount);
        setMerchantLockedToday(tPlusOne.lockedTodayAmount);
        setWithdrawals(filteredW);
        setEffectiveTier(resolvedTier);
        hasLoadedWalletRef.current = true;
        updateSnapshot({
          ...(loadedShopName ? { shopName: loadedShopName } : {}),
          merchantBalance: tPlusOne.totalBalance,
          merchantWithdrawable: tPlusOne.withdrawableAmount,
          merchantLockedToday: tPlusOne.lockedTodayAmount,
          withdrawals: filteredW,
          effectiveTier: resolvedTier,
          hasLoadedWallet: true,
        });
      } catch (e) {
        console.warn('Wallet fast load warning:', e);
      } finally {
        if (mountedMerchantRef.current === merchantId) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [merchantId, updateSnapshot]
  );

  const loadInsightsData = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!merchantId || insightsInFlightRef.current) return;
      insightsInFlightRef.current = true;
      if (!opts?.silent && !hasLoadedInsightsRef.current) {
        setInsightsLoading(true);
      }
      try {
        const [liveOrdersRes, mpBizRes, liveViewsRes, vatRes] = await Promise.all([
          supabase
            .from('orders')
            .select(
              'id, order_no, customer_id, merchant_id, rider_id, status, delivery_mode, payment_method, payment_status, subtotal, delivery_fee, platform_fee, total_amount, gp_percent, gp_amount, merchant_payout, rider_payout, placed_at, accepted_at, delivered_at, contact_phone, order_items(item_name, quantity, unit_price, line_total)'
            )
            .eq('merchant_id', merchantId)
            .order('placed_at', { ascending: false })
            .limit(300),
          supabase
            .from('merchant_profiles')
            .select('business_type, shop_name')
            .eq('user_id', merchantId)
            .maybeSingle(),
          DemoStore.fetchShopViewStats(merchantId).catch(() =>
            DemoStore.getShopViewStats(merchantId)
          ),
          MerchantProfileService.getMerchantVatConfig(merchantId).catch(() => null),
        ]);
        if (mountedMerchantRef.current !== merchantId) return;

        let sourceOrders: DemoOrder[] = [];
        if (!liveOrdersRes?.error && Array.isArray(liveOrdersRes?.data)) {
          sourceOrders = liveOrdersRes.data.map((row: any) => ({
            id: Number(row.id),
            order_no: String(row.order_no || row.id),
            customer_id: Number(row.customer_id || 0),
            customer_phone: String(row.contact_phone || ''),
            customer_name: row.customer_id ? `ลูกค้า #${row.customer_id}` : 'ลูกค้า',
            merchant_id: Number(row.merchant_id || merchantId),
            rider_id: row.rider_id ? Number(row.rider_id) : null,
            status: row.status,
            delivery_mode: row.delivery_mode || 'delivery',
            payment_method: row.payment_method,
            payment_status: row.payment_status,
            subtotal: Number(row.subtotal || 0),
            delivery_fee: Number(row.delivery_fee || 0),
            platform_fee: Number(row.platform_fee || 0),
            total_amount: Number(row.total_amount || 0),
            gp_percent: row.gp_percent !== null && row.gp_percent !== undefined ? Number(row.gp_percent) : undefined,
            gp_amount: row.gp_amount !== null && row.gp_amount !== undefined ? Number(row.gp_amount) : undefined,
            merchant_payout:
              row.merchant_payout !== null && row.merchant_payout !== undefined
                ? Number(row.merchant_payout)
                : undefined,
            rider_payout:
              row.rider_payout !== null && row.rider_payout !== undefined
                ? Number(row.rider_payout)
                : undefined,
            placed_at: row.placed_at || new Date().toISOString(),
            accepted_at: row.accepted_at || undefined,
            completed_at: row.delivered_at || undefined,
            items: Array.isArray(row.order_items)
              ? row.order_items.map((it: any) => ({
                  name: String(it.item_name || 'เมนูอาหาร'),
                  quantity: Number(it.quantity || 1),
                  price: Number(
                    it.unit_price ??
                      (Number(it.quantity || 1) > 0
                        ? Number(it.line_total || 0) / Number(it.quantity || 1)
                        : 0)
                  ),
                }))
              : [],
          })) as DemoOrder[];
        } else {
          sourceOrders = await DemoStore.getOrders();
        }

        const resolvedBizType: 'food' | 'laundry' =
          mpBizRes?.data?.business_type === 'laundry' ? 'laundry' : 'food';
        const insightsShopName = String(mpBizRes?.data?.shop_name || '').trim();
        if (insightsShopName) {
          setResolvedShopName(insightsShopName);
        }
        if (mpBizRes?.data) {
          setBusinessType(resolvedBizType);
        }

        let validOrders = sourceOrders.filter(
          (o) => Number(o.merchant_id) === merchantId && isConfirmedMerchantSale(o)
        );

        if (resolvedBizType === 'laundry') {
          try {
            const laundryRows = await LaundryService.listMerchantOrders(merchantId);
            const seenOrderIds = new Set(validOrders.map((o) => Number(o.id)));
            const seenOrderNos = new Set(validOrders.map((o) => String(o.order_no || '')));
            const activePaidLaundryStatuses = new Set([
              'waiting_machine',
              'washing',
              'drying',
              'ready_for_return',
              'returning',
              'completed',
            ]);
            for (const lo of laundryRows as any[]) {
              const ledgerOid = Number(lo.ledger_order_id || 0);
              const ordNo = String(lo.order_no || `LDR-${lo.id}`);
              const isPaidOrDone =
                lo.payment_status === 'paid' || activePaidLaundryStatuses.has(String(lo.status || ''));
              if (!isPaidOrDone) continue;
              if ((ledgerOid > 0 && seenOrderIds.has(ledgerOid)) || seenOrderNos.has(ordNo)) {
                continue;
              }
              const computedLaundrySub =
                Number(lo.wash_coin_fee || 0) +
                Number(lo.dry_coin_fee || 0) +
                Number(lo.sachet_total || 0) +
                Number(lo.service_fee || 0);
              const sub = Number(
                (
                  computedLaundrySub > 0
                    ? computedLaundrySub
                    : Number(lo.merchant_payout ?? lo.total_amount ?? 0)
                ).toFixed(2)
              );
              const total = Number(lo.total_amount ?? sub);
              const tierLabel = String(
                lo.actual_tier_code || lo.estimated_tier_code || '14kg'
              );
              validOrders.push({
                id: ledgerOid > 0 ? ledgerOid : 900_000_000 + Number(lo.id || 0),
                order_no: ordNo,
                customer_id: Number(lo.customer_id || 0),
                customer_name: lo.customer_name || (lo.customer_id ? `ลูกค้า #${lo.customer_id}` : 'ลูกค้าซักอบ'),
                customer_phone: String(lo.customer_phone || ''),
                merchant_id: merchantId,
                rider_id: lo.leg2_rider_id || lo.leg1_rider_id || null,
                order_type: 'food',
                delivery_mode: 'delivery',
                shop_name: insightsShopName || shopName,
                shop_address: String(lo.shop_address || ''),
                delivery_address: String(lo.pickup_address || ''),
                distance_km: Number(lo.distance_km || 0),
                status: lo.status === 'completed' ? 'delivered' : 'preparing',
                payment_method: 'promptpay',
                payment_status: 'paid',
                subtotal: sub,
                delivery_fee: Number(lo.leg1_delivery_fee || 0) + Number(lo.leg2_delivery_fee || 0),
                platform_fee: Number(lo.customer_platform_fee ?? 2),
                total_amount: total,
                merchant_payout:
                  lo.merchant_payout !== null && lo.merchant_payout !== undefined
                    ? Number(lo.merchant_payout)
                    : undefined,
                placed_at: lo.created_at || new Date().toISOString(),
                completed_at: lo.completed_at || undefined,
                items: [
                  {
                    name: `บริการซัก-อบผ้า (${tierLabel})`,
                    quantity: 1,
                    price: sub,
                  },
                ],
              } as DemoOrder);
            }
            validOrders.sort(
              (a, b) => new Date(b.placed_at).getTime() - new Date(a.placed_at).getTime()
            );
          } catch {}
        }

        if (mountedMerchantRef.current !== merchantId) return;
        setOrders(validOrders);
        setShopViews(liveViewsRes);
        if (vatRes) setMerchantVat(vatRes);
        hasLoadedInsightsRef.current = true;
        updateSnapshot({
          orders: validOrders,
          businessType: resolvedBizType,
          ...(insightsShopName ? { shopName: insightsShopName } : {}),
          shopViews: liveViewsRes,
          ...(vatRes ? { merchantVat: vatRes } : {}),
          hasLoadedInsights: true,
        });
      } catch (e) {
        console.warn('Insights load warning:', e);
      } finally {
        insightsInFlightRef.current = false;
        if (mountedMerchantRef.current === merchantId) {
          setInsightsLoading(false);
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [merchantId, shopName, updateSnapshot]
  );

  const loadData = useCallback(
    async (opts?: { forceRefresh?: boolean }) => {
      if (!merchantId) {
        setOrders([]);
        setWithdrawals([]);
        setLoading(false);
        setInsightsLoading(false);
        setRefreshing(false);
        return;
      }
      if (modeRef.current === 'wallet') {
        // Fast-path Wallet mode: resolve balance, withdrawals, and GP tier first before heavy insights
        await loadWalletFast(Boolean(opts?.forceRefresh));
        void loadInsightsData({ silent: true });
      } else {
        await Promise.all([
          loadInsightsData({ silent: false }),
          loadWalletFast(Boolean(opts?.forceRefresh)),
        ]);
      }
    },
    [merchantId, loadWalletFast, loadInsightsData]
  );

  const handleOpenTransferSlip = useCallback(async (rawUrl?: string | null) => {
    if (!rawUrl) return;
    try {
      const resolved = await WithdrawalService.resolveTransferSlipUrl(rawUrl);
      if (resolved) {
        setPreviewSlipUrl(resolved);
      } else {
        setPreviewSlipUrl(rawUrl);
      }
    } catch {
      setPreviewSlipUrl(rawUrl);
    }
  }, []);

  useEffect(() => {
    if (lastHydratedMerchantRef.current !== merchantId) {
      lastHydratedMerchantRef.current = merchantId;
      const snap = merchantId ? merchantReportsSnapshotCache.get(merchantId) : undefined;
      hasLoadedWalletRef.current = Boolean(snap?.hasLoadedWallet);
      hasLoadedInsightsRef.current = Boolean(snap?.hasLoadedInsights);
      setOrders(snap?.orders ?? []);
      setBusinessType(snap?.businessType || 'food');
      setResolvedShopName(snap?.shopName || '');
      setShopViews(snap?.shopViews || { today: 0, yesterday: 0, last7Days: 0, days30: 0, days90: 0 });
      setMerchantVat(snap?.merchantVat || DEFAULT_MERCHANT_VAT_CONFIG);
      setMerchantBalance(snap?.merchantBalance ?? 0);
      setMerchantWithdrawable(snap?.merchantWithdrawable ?? 0);
      setMerchantLockedToday(snap?.merchantLockedToday ?? 0);
      setWithdrawals(snap?.withdrawals ?? []);
      setEffectiveTier(snap?.effectiveTier || buildDefaultEffectiveTier());
      setLoading(!snap?.hasLoadedWallet && !snap?.hasLoadedInsights);
      setInsightsLoading(!snap?.hasLoadedInsights);
    }
    void loadData();
    const unsubOrders = DemoStore.subscribeOrders(() => {
      void loadInsightsData({ silent: true });
    });
    const unsubW = WithdrawalService.subscribe(() => {
      void loadWalletFast(true);
    });
    return () => {
      unsubOrders();
      unsubW();
    };
  }, [merchantId, loadData, loadInsightsData, loadWalletFast]);

  useEffect(() => {
    if (!merchantId || mode !== 'insights') return;
    if (!hasLoadedInsightsRef.current) {
      void loadInsightsData({ silent: false });
    }
  }, [mode, merchantId, loadInsightsData]);

  // Period Analytics (Strictly computed from real orders)
  const analytics = useMemo(() => {
    const { start, end, prevStart, prevEnd } = getPeriodBounds(period);
    const inPeriod = orders.filter((o) => {
      const t = new Date(o.placed_at).getTime();
      return t >= start && t <= end;
    });
    const inPrev = orders.filter((o) => {
      const t = new Date(o.placed_at).getTime();
      return t >= prevStart && t < prevEnd;
    });

    const grossSales = inPeriod.reduce((s, o) => s + Number(o.subtotal || 0), 0);
    const prevGrossSales = inPrev.reduce((s, o) => s + Number(o.subtotal || 0), 0);
    const netRevenue = inPeriod.reduce((s, o) => s + computeOrderNet(o, orders.length), 0);
    const prevNetRevenue = inPrev.reduce((s, o) => s + computeOrderNet(o, orders.length), 0);
    const orderCount = inPeriod.length;
    const prevOrderCount = inPrev.length;
    const avgOrder = orderCount > 0 ? grossSales / orderCount : 0;
    const prevAvgOrder = prevOrderCount > 0 ? prevGrossSales / prevOrderCount : 0;

    // Customer segmentation from real order history
    const lifetimeCountByCustomer = new Map<string, number>();
    orders.forEach((o) => {
      const key = o.customer_phone || String(o.customer_id || o.customer_name || o.id);
      lifetimeCountByCustomer.set(key, (lifetimeCountByCustomer.get(key) || 0) + 1);
    });
    const periodCustomerKeys = new Set<string>();
    inPeriod.forEach((o) => {
      const key = o.customer_phone || String(o.customer_id || o.customer_name || o.id);
      periodCustomerKeys.add(key);
    });
    let newCust = 0;
    let regularCust = 0;
    let returningCust = 0;
    periodCustomerKeys.forEach((k) => {
      const c = lifetimeCountByCustomer.get(k) || 1;
      if (c <= 1) newCust += 1;
      else if (c >= 3) regularCust += 1;
      else returningCust += 1;
    });
    const totalCust = periodCustomerKeys.size;

    // Views & real organic conversion metrics (100% real tracked data — zero synthetic multipliers)
    const rawVisitors =
      period === 'today'
        ? Number(shopViews?.today || 0)
        : period === 'yesterday'
        ? Number(shopViews?.yesterday || 0)
        : period === '7d'
        ? Number(shopViews?.last7Days || 0)
        : period === '30d'
        ? Number(shopViews?.days30 || shopViews?.month || 0)
        : Number(shopViews?.days90 || shopViews?.month || 0);
    const visitors = orderCount > 0 ? Math.max(rawVisitors, totalCust) : rawVisitors;
    const orderRate = visitors > 0 ? Math.min(100, Math.round((orderCount / visitors) * 100)) : 0;

    // Top 10 best-selling menu items
    const menuMap = new Map<string, { name: string; qty: number; sales: number }>();
    const pairMap = new Map<string, { a: string; b: string; count: number; priceA: number; priceB: number }>();

    inPeriod.forEach((o) => {
      const items = Array.isArray(o.items) ? o.items : [];
      items.forEach((it) => {
        const key = it.name || 'เมนูอาหาร';
        const cur = menuMap.get(key) || { name: key, qty: 0, sales: 0 };
        cur.qty += Number(it.quantity || 1);
        cur.sales += Number(it.price || 0) * Number(it.quantity || 1);
        menuMap.set(key, cur);
      });
      // Co-occurrence combos (real paired orders)
      const uniqueNames = Array.from(new Set(items.map((it) => it.name).filter(Boolean))).sort();
      for (let i = 0; i < uniqueNames.length; i++) {
        for (let j = i + 1; j < uniqueNames.length; j++) {
          const pk = `${uniqueNames[i]}|||${uniqueNames[j]}`;
          const itemA = items.find((x) => x.name === uniqueNames[i]);
          const itemB = items.find((x) => x.name === uniqueNames[j]);
          const prev = pairMap.get(pk) || {
            a: uniqueNames[i],
            b: uniqueNames[j],
            count: 0,
            priceA: Number(itemA?.price || 0),
            priceB: Number(itemB?.price || 0),
          };
          prev.count += 1;
          pairMap.set(pk, prev);
        }
      }
    });

    const topMenus = Array.from(menuMap.values())
      .sort((a, b) => b.qty - a.qty || b.sales - a.sales)
      .slice(0, 10);
    const pairedCombos = Array.from(pairMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    // Trend buckets (100% real orders & real customer segments)
    let salesTrend: Array<{ label: string; value: number }> = [];
    let orderTrend: Array<{ label: string; value: number }> = [];
    let newCustTrend: Array<{ label: string; value: number }> = [];
    let regularCustTrend: Array<{ label: string; value: number }> = [];
    let returningCustTrend: Array<{ label: string; value: number }> = [];
    const classifyCustomer = (o: DemoOrder): 'new' | 'regular' | 'returning' => {
      const key = o.customer_phone || String(o.customer_id || o.customer_name || o.id);
      const c = lifetimeCountByCustomer.get(key) || 1;
      if (c <= 1) return 'new';
      if (c >= 3) return 'regular';
      return 'returning';
    };
    if (period === 'today' || period === 'yesterday') {
      const buckets = [0, 4, 8, 12, 16, 20];
      salesTrend = buckets.map((h) => ({ label: `${String(h).padStart(2, '0')}:00`, value: 0 }));
      orderTrend = buckets.map((h) => ({ label: `${String(h).padStart(2, '0')}:00`, value: 0 }));
      newCustTrend = buckets.map((h) => ({ label: `${String(h).padStart(2, '0')}:00`, value: 0 }));
      regularCustTrend = buckets.map((h) => ({ label: `${String(h).padStart(2, '0')}:00`, value: 0 }));
      returningCustTrend = buckets.map((h) => ({ label: `${String(h).padStart(2, '0')}:00`, value: 0 }));
      inPeriod.forEach((o) => {
        const hr = new Date(o.placed_at).getHours();
        const bIdx = Math.min(buckets.length - 1, Math.floor(hr / 4));
        salesTrend[bIdx].value += Number(o.subtotal || 0);
        orderTrend[bIdx].value += 1;
        const seg = classifyCustomer(o);
        if (seg === 'new') newCustTrend[bIdx].value += 1;
        else if (seg === 'regular') regularCustTrend[bIdx].value += 1;
        else returningCustTrend[bIdx].value += 1;
      });
    } else {
      const numDays = period === '7d' ? 7 : 10;
      const spanMs = Math.max(1, end - start);
      const stepMs = spanMs / numDays;
      salesTrend = Array.from({ length: numDays }, (_, i) => {
        const d = new Date(start + i * stepMs);
        return { label: `${d.getDate()}/${d.getMonth() + 1}`, value: 0 };
      });
      orderTrend = salesTrend.map((p) => ({ ...p, value: 0 }));
      newCustTrend = salesTrend.map((p) => ({ ...p, value: 0 }));
      regularCustTrend = salesTrend.map((p) => ({ ...p, value: 0 }));
      returningCustTrend = salesTrend.map((p) => ({ ...p, value: 0 }));
      inPeriod.forEach((o) => {
        const t = new Date(o.placed_at).getTime();
        const bIdx = Math.min(numDays - 1, Math.max(0, Math.floor((t - start) / stepMs)));
        salesTrend[bIdx].value += Number(o.subtotal || 0);
        orderTrend[bIdx].value += 1;
        const seg = classifyCustomer(o);
        if (seg === 'new') newCustTrend[bIdx].value += 1;
        else if (seg === 'regular') regularCustTrend[bIdx].value += 1;
        else returningCustTrend[bIdx].value += 1;
      });
    }

    const visitorTrend: Array<{ label: string; value: number }> = (() => {
      if (
        period === 'today' &&
        Array.isArray(shopViews?.hourlyToday) &&
        shopViews.hourlyToday.length > 0
      ) {
        return shopViews.hourlyToday.map((pt: any) => ({
          label: `${String(Number(pt.hour || 0)).padStart(2, '0')}:00`,
          value: Number(pt.views || 0),
        }));
      }
      if (
        (period === '7d' || period === '30d' || period === '90d') &&
        Array.isArray(shopViews?.dailyTrend) &&
        shopViews.dailyTrend.length > 0
      ) {
        const sliced =
          period === '7d'
            ? shopViews.dailyTrend.slice(-7)
            : shopViews.dailyTrend.slice(-10);
        return sliced.map((pt: any) => {
          const parts = String(pt.date || '').split('-');
          const lbl =
            parts.length === 3 ? `${Number(parts[2])}/${Number(parts[1])}` : String(pt.date || '');
          return { label: lbl, value: Number(pt.views || 0) };
        });
      }
      return orderTrend;
    })();

    const latestTodayOrder = orders.find(
      (o) => new Date(o.placed_at).toDateString() === new Date().toDateString()
    );

    return {
      grossSales,
      grossDelta: grossSales - prevGrossSales,
      netRevenue,
      netDelta: netRevenue - prevNetRevenue,
      orderCount,
      orderDelta: orderCount - prevOrderCount,
      avgOrder,
      avgDelta: avgOrder - prevAvgOrder,
      visitors,
      orderRate,
      totalCust,
      newCust,
      regularCust,
      returningCust,
      topMenus,
      pairedCombos,
      salesTrend,
      orderTrend,
      visitorTrend,
      newCustTrend,
      regularCustTrend,
      returningCustTrend,
      latestTodayOrder,
    };
  }, [orders, period, shopViews]);

  // Daily grouped transferred history for Wallet Mode (Screenshot 7)
  const completedTransfers = useMemo(
    () => withdrawals.filter((w) => w.status === 'completed'),
    [withdrawals]
  );

  const handleWithdrawSubmit = async () => {
    if (!merchantId) return;
    if (!isOwner || !can('access_wallet_withdraw')) {
      showAlert('สงวนสิทธิ์เฉพาะเจ้าของร้าน', 'พนักงานไม่สามารถถอนเงินออกจากกระเป๋าร้านค้าได้');
      return;
    }
    if (isWithdrawingRef.current) return;
    const num = Number(withdrawAmount);
    if (!Number.isFinite(num) || num <= 0) {
      showAlert('จำนวนเงินไม่ถูกต้อง', 'กรุณากรอกจำนวนเงินที่ต้องการถอน');
      return;
    }
    if (num > merchantWithdrawable) {
      showAlert(
        'เกินยอดพร้อมถอน',
        merchantLockedToday > 0
          ? `ยอดพร้อมถอนขณะนี้คือ ${formatMoney(merchantWithdrawable)} (ยอดขายวันนี้ ${formatMoney(merchantLockedToday)} จะถอนได้พรุ่งนี้หลัง 00:00 น.)`
          : `ยอดพร้อมถอนขณะนี้คือ ${formatMoney(merchantWithdrawable)}`
      );
      return;
    }

    try {
      isWithdrawingRef.current = true;
      setWithdrawing(true);
      let effectiveShopName = resolvedShopName.trim();
      if (!effectiveShopName) {
        try {
          const { data: mpRow } = await supabase
            .from('merchant_profiles')
            .select('shop_name')
            .eq('user_id', merchantId)
            .maybeSingle();
          const dbShopName = String(mpRow?.shop_name || '').trim();
          if (dbShopName) {
            effectiveShopName = dbShopName;
            setResolvedShopName(dbShopName);
            updateSnapshot({ shopName: dbShopName });
          }
        } catch {}
      }
      const finalShopName = effectiveShopName || profile?.full_name || 'ร้านค้า DUMRI';
      const newReq = await WithdrawalService.createWithdrawalRequest({
        requester_type: 'merchant',
        requester_id: merchantId,
        requester_name: finalShopName,
        shop_name: finalShopName,
        requester_phone: profile?.phone || '',
        amount: num,
        bank_name: 'บัญชีธนาคารร้านค้าที่ลงทะเบียน',
        account_number: profile?.phone || 'ตามข้อมูลบัญชีในโปรไฟล์ร้าน',
        account_holder_name: finalShopName,
      });
      setShowWithdrawModal(false);
      setWithdrawAmount('');
      await loadData({ forceRefresh: true });
      showAlert(
        'แจ้งถอนเงินสำเร็จ',
        `ส่งคำขอถอนเงิน ${formatMoney(num)} เรียบร้อยแล้ว (รหัส: ${newReq.id})`
      );
    } catch (err: any) {
      showAlert('แจ้งถอนเงินไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      isWithdrawingRef.current = false;
      setWithdrawing(false);
    }
  };

  const renderDeltaText = (delta: number, isCurrency = false) => {
    if (delta === 0) return <Text style={styles.deltaNeutral}>— 0</Text>;
    const up = delta > 0;
    const absStr = isCurrency ? formatMoney(Math.abs(delta)) : String(Math.abs(delta));
    return (
      <Text style={up ? styles.deltaUp : styles.deltaDown}>
        {up ? '▲ +' : '▼ -'}
        {absStr}
      </Text>
    );
  };

  const filteredModalWithdrawals = useMemo(() => {
    if (allWithdrawalsFilter === 'all') return withdrawals;
    return withdrawals.filter((w) => w.status === allWithdrawalsFilter);
  }, [withdrawals, allWithdrawalsFilter]);

  const updatedLabel = `อัปเดตล่าสุด ${formatTimeHHMM(new Date().toISOString())} ${formatShortThaiDate(
    new Date().toISOString()
  )}`;

  if (!sessionLoaded) {
    return (
      <SafeAreaView style={styles.safeContainer}>
        <View style={styles.topHeader}>
          <View style={styles.topHeaderLeft}>
            <TouchableOpacity
              style={styles.backBtn}
              onPress={() => router.push('/(merchant)' as any)}
            >
              <Text style={styles.backArrow}>←</Text>
            </TouchableOpacity>
            <Text style={styles.headerTitle}>
              {params.mode === 'insights' ? 'ข้อมูลเชิงลึก' : 'กระเป๋าเงิน'}
            </Text>
          </View>
        </View>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
          <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
        </View>
      </SafeAreaView>
    );
  }

  // Hard RBAC Screen Guard for non-owners without Insights permission
  if (!isOwner && !can('can_view_insights')) {
    return (
      <SafeAreaView style={styles.safeContainer}>
        <View style={styles.topHeader}>
          <View style={styles.topHeaderLeft}>
            <TouchableOpacity
              style={styles.backBtn}
              onPress={() => router.push('/(merchant)' as any)}
            >
              <Text style={styles.backArrow}>←</Text>
            </TouchableOpacity>
            <Text style={styles.headerTitle}>ข้อมูลเชิงลึก</Text>
          </View>
        </View>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
          <Text style={{ fontSize: 16, color: MERCHANT_COLORS.textPrimary, ...makeFontStyle('800') }}>
            🔒 สงวนสิทธิ์เฉพาะเจ้าของร้าน / ผู้จัดการ
          </Text>
          <Text style={{ fontSize: 13, color: MERCHANT_COLORS.textMuted, textAlign: 'center', marginTop: 8 }}>
            บัญชีพนักงานของคุณไม่ได้รับอนุญาตให้เข้าถึงกระเป๋าเงินและรายงานยอดขาย
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  const effectiveMode: ScreenMode = isOwner ? mode : 'insights';

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Clean Top Header */}
      <View style={styles.topHeader}>
        <View style={styles.topHeaderLeft}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => router.push('/(merchant)' as any)}
          >
            <Text style={styles.backArrow}>←</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>
            {effectiveMode === 'wallet' ? 'กระเป๋าเงิน' : 'ข้อมูลเชิงลึก'}
          </Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <ScreenGuideHelpButton app="merchant" topic="merchant_wallet_insights" compact />
          {/* Clean 2-Mode Switcher (Wallet option strictly Owner-Only) */}
          {isOwner && (
            <View style={styles.modeSwitchPill}>
              <TouchableOpacity
                style={[styles.modePillBtn, effectiveMode === 'wallet' && styles.modePillBtnActive]}
                onPress={() => {
                  setMode('wallet');
                  try {
                    router.setParams({ mode: 'wallet' } as any);
                  } catch {}
                }}
              >
                <Text
                  style={[styles.modePillText, effectiveMode === 'wallet' && styles.modePillTextActive]}
                >
                  กระเป๋าเงิน
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modePillBtn, effectiveMode === 'insights' && styles.modePillBtnActive]}
                onPress={() => {
                  setMode('insights');
                  try {
                    router.setParams({ mode: 'insights' } as any);
                  } catch {}
                }}
              >
                <Text
                  style={[styles.modePillText, effectiveMode === 'insights' && styles.modePillTextActive]}
                >
                  เชิงลึก
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>

      {/* ============================================================
          MODE 1: WALLET (Screenshot 7 — Strictly Owner-Only!)
         ============================================================ */}
      {effectiveMode === 'wallet' && isOwner && (
        !hasLoadedWalletRef.current && loading ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
            <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
            <Text style={{ marginTop: 12, fontSize: 13.5, color: MERCHANT_COLORS.textMuted, ...makeFontStyle('700') }}>
              กำลังโหลดข้อมูลกระเป๋าเงิน...
            </Text>
          </View>
        ) : (
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void loadData({ forceRefresh: true });
              }}
              tintColor={MERCHANT_COLORS.goldDark}
            />
          }
        >
          {/* DUMRI Navy & Gold Balance Hero Card */}
          <View style={styles.walletHeroCard}>
            <View style={styles.walletHeroTop}>
              <Text style={styles.walletHeroLabel}>ยอดเงินคงเหลือ (พร้อมถอน)</Text>
              <View style={styles.walletStorePill}>
                <Text style={styles.walletStorePillText}>รอบ T+1</Text>
              </View>
            </View>

            <View style={styles.walletAmountRow}>
              <Text
                style={styles.walletHeroAmount}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.72}
              >
                {!hasLoadedWalletRef.current && loading
                  ? 'กำลังโหลด...'
                  : formatMoney(merchantWithdrawable)}
              </Text>
              <TouchableOpacity
                style={styles.withdrawGoldBtn}
                onPress={() => {
                  setWithdrawAmount(merchantWithdrawable > 0 ? String(merchantWithdrawable) : '');
                  setShowWithdrawModal(true);
                }}
              >
                <Text style={styles.withdrawGoldBtnText}>แจ้งถอนเงิน</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.walletSubMeta}>
              {businessType === 'laundry'
                ? `ยอดคงเหลือรวมในกระเป๋า ${!hasLoadedWalletRef.current && loading ? 'กำลังโหลด...' : formatMoney(merchantBalance)} • บริการรับซัก-อบผ้า (GP 0% ค่าเครื่อง/น้ำยา + ค่าระบบ ฿${effectiveTier.merchantFeeAmount})`
                : `ยอดคงเหลือรวมในกระเป๋า ${!hasLoadedWalletRef.current && loading ? 'กำลังโหลด...' : formatMoney(merchantBalance)} • ระดับ${effectiveTier.tierName} (GP ${effectiveTier.gpPercent}% + ค่าระบบ ฿${effectiveTier.merchantFeeAmount})`}
            </Text>

            <TouchableOpacity
              style={styles.walletHistoryStrip}
              onPress={() => setShowAllWithdrawalsModal(true)}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <TabIcon name="wallet" size={16} color={MERCHANT_COLORS.gold} />
                <Text style={styles.walletHistoryStripText}>รายละเอียดการถอนเงินทั้งหมด</Text>
              </View>
              <Text style={styles.walletHistoryArrow}>›</Text>
            </TouchableOpacity>
          </View>

          {merchantVat.vatEnabled && (
            <View style={styles.vatNoteBanner}>
              <Text style={styles.vatNoteText}>
                ร้านค้าจดทะเบียน VAT {merchantVat.vatRate}% • DUMRI คิด GP เฉพาะฐานราคาก่อน VAT และคืน VAT 100% ให้ร้าน
              </Text>
            </View>
          )}

          {/* Section: รายงานการโอนเงิน */}
          <Text style={styles.sectionHeading}>รายงานการโอนเงิน</Text>

          {/* Pending Settlement Card (T+1 Today's Sales) */}
          <View style={styles.cleanCard}>
            <View style={styles.cardHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={[styles.miniIconBadge, { backgroundColor: MERCHANT_COLORS.goldSoft }]}>
                  <TabIcon name="clock" size={14} color={MERCHANT_COLORS.goldDark} />
                </View>
                <Text style={styles.cardHeaderTitle}>รอดำเนินการ (ยอดวันนี้ T+1)</Text>
              </View>
              <TouchableOpacity onPress={() => setShowAllWithdrawalsModal(true)}>
                <Text style={styles.seeMoreLink}>ดูทั้งหมด ›</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.pendingAmountRow}>
              <Text style={styles.pendingAmountLabel}>ยอดขายวันนี้ (ปลดล็อกพรุ่งนี้)</Text>
              <Text style={styles.pendingAmountValue}>
                {!hasLoadedWalletRef.current && loading
                  ? 'กำลังโหลด...'
                  : formatMoney(merchantLockedToday)}
              </Text>
            </View>

            <View style={styles.latestCreditBox}>
              <Text style={styles.latestCreditText}>
                {analytics.latestTodayOrder
                  ? `รายการล่าสุด: ยอดคำสั่งซื้อ +${formatMoney(
                      computeOrderNet(analytics.latestTodayOrder, orders.length)
                    )} เวลา ${formatTimeHHMM(analytics.latestTodayOrder.placed_at)}`
                  : 'ยังไม่มีรายการคำสั่งซื้อวันนี้'}
              </Text>
            </View>
          </View>

          {/* Transferred History Card */}
          <View style={styles.cleanCard}>
            <View style={styles.cardHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={[styles.miniIconBadge, { backgroundColor: MERCHANT_COLORS.emeraldBg }]}>
                  <TabIcon name="check" size={14} color={MERCHANT_COLORS.emerald} />
                </View>
                <Text style={styles.cardHeaderTitle}>โอนเงินแล้ว</Text>
              </View>
              <TouchableOpacity onPress={() => setShowAllWithdrawalsModal(true)}>
                <Text style={styles.seeMoreLink}>ดูทั้งหมด ›</Text>
              </TouchableOpacity>
            </View>

            {completedTransfers.length === 0 ? (
              <Text style={styles.emptyCardNote}>ยังไม่มีประวัติการโอนเงินเข้าบัญชี</Text>
            ) : (
              completedTransfers.slice(0, 6).map((w) => (
                <TouchableOpacity
                  key={w.id}
                  style={styles.transferRow}
                  onPress={() => {
                    if (w.transfer_slip_url) void handleOpenTransferSlip(w.transfer_slip_url);
                    else setShowAllWithdrawalsModal(true);
                  }}
                >
                  <Text style={styles.transferDate}>{formatShortThaiDate(w.completed_at || w.created_at)}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={styles.transferAmount}>{formatMoney(w.amount)}</Text>
                    <Text style={styles.rowChevron}>›</Text>
                  </View>
                </TouchableOpacity>
              ))
            )}
          </View>
        </ScrollView>
        )
      )}

      {/* ============================================================
          MODE 2: 5-TAB INSIGHTS (Screenshots 2-6 — ZERO Ad Traffic!)
         ============================================================ */}
      {effectiveMode === 'insights' && (
        <View style={{ flex: 1 }}>
          {/* 5 Clean Sub-Tabs */}
          <View style={styles.subTabsBar}>
            {INSIGHTS_TABS.map((t) => {
              const active = insightsTab === t.key;
              return (
                <TouchableOpacity
                  key={t.key}
                  style={styles.subTabBtn}
                  onPress={() => setInsightsTab(t.key)}
                >
                  <Text style={[styles.subTabLabel, active && styles.subTabLabelActive]}>
                    {t.label}
                  </Text>
                  {active && <View style={styles.subTabUnderline} />}
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Compact Period Filter Dropdown (Rule #53: >= 5 options) */}
          <View style={[styles.periodBarWrap, { paddingHorizontal: 16, paddingVertical: 8 }]}>
            <CompactSelectDropdown
              label="ช่วงเวลารายงาน"
              title="เลือกช่วงเวลารายงานร้านค้า"
              value={period}
              options={PERIOD_OPTIONS.map((p) => ({
                value: p.key,
                label: p.label,
              }))}
              onSelect={(val) => setPeriod(val as InsightsPeriod)}
            />
          </View>

          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {insightsLoading && !hasLoadedInsightsRef.current ? (
              <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} style={{ marginTop: 40 }} />
            ) : (
              <>
                {/* TAB 1: OVERVIEW (Screenshot 2) */}
                {insightsTab === 'overview' && (
                  <>
                    {/* Sales 2x2 Grid */}
                    <View style={styles.cleanCard}>
                      <View style={styles.cardHeaderRow}>
                        <View>
                          <Text style={styles.cardHeaderTitle}>ยอดขาย</Text>
                          <Text style={styles.cardSubTimestamp}>{updatedLabel}</Text>
                        </View>
                        <TouchableOpacity onPress={() => setInsightsTab('sales')}>
                          <Text style={styles.seeMoreLink}>ดูเพิ่มเติม ›</Text>
                        </TouchableOpacity>
                      </View>

                      <View style={styles.kpiGrid2x2}>
                        <View style={styles.kpiTile}>
                          <Text style={styles.kpiLabel}>ยอดขายรวม</Text>
                          <Text style={styles.kpiValue}>{formatMoney(analytics.grossSales)}</Text>
                          {renderDeltaText(analytics.grossDelta, true)}
                        </View>
                        <View style={styles.kpiTile}>
                          <Text style={styles.kpiLabel}>คำสั่งซื้อทั้งหมด</Text>
                          <Text style={styles.kpiValue}>{analytics.orderCount}</Text>
                          {renderDeltaText(analytics.orderDelta)}
                        </View>
                        <View style={styles.kpiTile}>
                          <Text style={styles.kpiLabel}>รายได้ที่ได้รับ (สุทธิ)</Text>
                          <Text style={styles.kpiValue}>{formatMoney(analytics.netRevenue)}</Text>
                          {renderDeltaText(analytics.netDelta, true)}
                        </View>
                        <View style={styles.kpiTile}>
                          <Text style={styles.kpiLabel}>ยอดเฉลี่ยต่อคำสั่งซื้อ</Text>
                          <Text style={styles.kpiValue}>{formatMoney(analytics.avgOrder)}</Text>
                          {renderDeltaText(analytics.avgDelta, true)}
                        </View>
                      </View>
                    </View>

                    {/* Traffic 2x2 Grid */}
                    <View style={styles.cleanCard}>
                      <View style={styles.cardHeaderRow}>
                        <View>
                          <Text style={styles.cardHeaderTitle}>การเข้าชม</Text>
                          <Text style={styles.cardSubTimestamp}>{updatedLabel}</Text>
                        </View>
                        <TouchableOpacity onPress={() => setInsightsTab('traffic')}>
                          <Text style={styles.seeMoreLink}>ดูเพิ่มเติม ›</Text>
                        </TouchableOpacity>
                      </View>
                      <View style={styles.kpiGrid2x2}>
                        <View style={styles.kpiTile}>
                          <Text style={styles.kpiLabel}>ผู้เยี่ยมชมหน้าร้าน</Text>
                          <Text style={styles.kpiValue}>{analytics.visitors}</Text>
                        </View>
                        <View style={styles.kpiTile}>
                          <Text style={styles.kpiLabel}>คำสั่งซื้อทั้งหมด</Text>
                          <Text style={styles.kpiValue}>{analytics.orderCount}</Text>
                        </View>
                        <View style={styles.kpiTile}>
                          <Text style={styles.kpiLabel}>อัตราการสั่งซื้อ</Text>
                          <Text style={styles.kpiValue}>{analytics.orderRate}%</Text>
                        </View>
                        <View style={styles.kpiTile}>
                          <Text style={styles.kpiLabel}>ลูกค้าไม่ซ้ำ (คน)</Text>
                          <Text style={styles.kpiValue}>{analytics.totalCust}</Text>
                        </View>
                      </View>
                    </View>

                    {/* Customers Donut Overview */}
                    <View style={styles.cleanCard}>
                      <View style={styles.cardHeaderRow}>
                        <View>
                          <Text style={styles.cardHeaderTitle}>กลุ่มลูกค้า</Text>
                          <Text style={styles.cardSubTimestamp}>{updatedLabel}</Text>
                        </View>
                        <TouchableOpacity onPress={() => setInsightsTab('customers')}>
                          <Text style={styles.seeMoreLink}>ดูเพิ่มเติม ›</Text>
                        </TouchableOpacity>
                      </View>
                      <View style={styles.donutSectionRow}>
                        <CleanDonutChart
                          total={analytics.totalCust}
                          segments={[
                            { label: 'ลูกค้าใหม่', count: analytics.newCust, color: MERCHANT_COLORS.gold },
                            { label: 'ลูกค้าประจำ', count: analytics.regularCust, color: MERCHANT_COLORS.teal },
                            { label: 'ลูกค้าเก่า', count: analytics.returningCust, color: MERCHANT_COLORS.navy },
                          ]}
                        />
                        <View style={{ flex: 1, gap: 8 }}>
                          {[
                            { label: 'ลูกค้าใหม่', count: analytics.newCust, color: MERCHANT_COLORS.gold },
                            { label: 'ลูกค้าประจำ', count: analytics.regularCust, color: MERCHANT_COLORS.teal },
                            { label: 'ลูกค้าเก่า', count: analytics.returningCust, color: MERCHANT_COLORS.navy },
                          ].map((seg) => {
                            const pct =
                              analytics.totalCust > 0
                                ? Math.round((seg.count / analytics.totalCust) * 100)
                                : 0;
                            return (
                              <View key={seg.label} style={styles.segmentMiniBox}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                  <View style={[styles.segDot, { backgroundColor: seg.color }]} />
                                  <Text style={styles.segLabel}>{seg.label}</Text>
                                </View>
                                <Text style={styles.segCount}>
                                  {seg.count}{' '}
                                  <Text style={styles.segPct}>({pct}%)</Text>
                                </Text>
                              </View>
                            );
                          })}
                        </View>
                      </View>
                    </View>

                    {/* Top 3 Best Sellers Preview */}
                    <View style={styles.cleanCard}>
                      <View style={styles.cardHeaderRow}>
                        <View>
                          <Text style={styles.cardHeaderTitle}>10 เมนูขายดี</Text>
                          <Text style={styles.cardSubTimestamp}>{updatedLabel}</Text>
                        </View>
                        <TouchableOpacity onPress={() => setInsightsTab('menu')}>
                          <Text style={styles.seeMoreLink}>ดูเพิ่มเติม ›</Text>
                        </TouchableOpacity>
                      </View>
                      {analytics.topMenus.length === 0 ? (
                        <Text style={styles.emptyCardNote}>ยังไม่มียอดขายเมนูในช่วงเวลานี้</Text>
                      ) : (
                        analytics.topMenus.slice(0, 3).map((m, idx) => (
                          <View key={m.name} style={styles.rankRow}>
                            <View
                              style={[
                                styles.rankBadge,
                                idx === 0
                                  ? { backgroundColor: MERCHANT_COLORS.gold }
                                  : idx === 1
                                  ? { backgroundColor: '#CBD5E1' }
                                  : { backgroundColor: '#D97706' },
                              ]}
                            >
                              <Text style={styles.rankBadgeText}>{idx + 1}</Text>
                            </View>
                            <Text style={styles.rankName} numberOfLines={2}>
                              {m.name}
                            </Text>
                            <Text style={styles.rankQty}>{m.qty}</Text>
                            <Text style={styles.rankSales}>{formatMoney(m.sales)}</Text>
                          </View>
                        ))
                      )}
                    </View>
                  </>
                )}

                {/* TAB 2: SALES (Screenshot 3) */}
                {insightsTab === 'sales' && (
                  <View style={styles.cleanCard}>
                    <View style={styles.cardHeaderRow}>
                      <Text style={styles.cardHeaderTitle}>ตัวชี้วัดยอดขาย</Text>
                      <Text style={styles.cardSubTimestamp}>{updatedLabel}</Text>
                    </View>
                    <View style={styles.kpiGrid2x2}>
                      <View style={[styles.kpiTile, styles.kpiTileActive]}>
                        <Text style={styles.kpiLabel}>ยอดขายรวม</Text>
                        <Text style={styles.kpiValue}>{formatMoney(analytics.grossSales)}</Text>
                        {renderDeltaText(analytics.grossDelta, true)}
                      </View>
                      <View style={styles.kpiTile}>
                        <Text style={styles.kpiLabel}>คำสั่งซื้อทั้งหมด</Text>
                        <Text style={styles.kpiValue}>{analytics.orderCount}</Text>
                        {renderDeltaText(analytics.orderDelta)}
                      </View>
                      <View style={styles.kpiTile}>
                        <Text style={styles.kpiLabel}>รายได้ที่ได้รับ (สุทธิ)</Text>
                        <Text style={styles.kpiValue}>{formatMoney(analytics.netRevenue)}</Text>
                        {renderDeltaText(analytics.netDelta, true)}
                      </View>
                      <View style={styles.kpiTile}>
                        <Text style={styles.kpiLabel}>ยอดเฉลี่ยต่อคำสั่งซื้อ</Text>
                        <Text style={styles.kpiValue}>{formatMoney(analytics.avgOrder)}</Text>
                        {renderDeltaText(analytics.avgDelta, true)}
                      </View>
                    </View>

                    <Text style={[styles.cardHeaderTitle, { marginTop: 18, marginBottom: 6 }]}>
                      แนวโน้มยอดขายรวม
                    </Text>
                    <CleanTrendChart
                      points={analytics.salesTrend}
                      accentColor={MERCHANT_COLORS.teal}
                      unitPrefix="฿"
                    />
                  </View>
                )}

                {/* TAB 3: TRAFFIC (100% Real Organic Data — Zero Synthetic Estimates) */}
                {insightsTab === 'traffic' && (
                  <>
                    <View style={styles.cleanCard}>
                      <View style={styles.cardHeaderRow}>
                        <Text style={styles.cardHeaderTitle}>สถิติการเข้าชมร้านจริง</Text>
                        <Text style={styles.cardSubTimestamp}>{updatedLabel}</Text>
                      </View>
                      <View style={styles.funnelWrap}>
                        <View style={styles.funnelBarsCol}>
                          <View
                            style={[
                              styles.funnelBar,
                              {
                                width: analytics.visitors > 0 ? '100%' : '40%',
                                backgroundColor: '#99F6E4',
                              },
                            ]}
                          >
                            <Text style={styles.funnelBarText}>
                              ผู้เยี่ยมชมหน้าร้าน: {analytics.visitors}
                            </Text>
                          </View>
                          <View
                            style={[
                              styles.funnelBar,
                              {
                                width:
                                  analytics.visitors > 0
                                    ? (`${Math.max(40, Math.min(100, Math.round((analytics.orderCount / analytics.visitors) * 100)))}%` as any)
                                    : analytics.orderCount > 0
                                    ? '100%'
                                    : '40%',
                                backgroundColor: '#5EEAD4',
                              },
                            ]}
                          >
                            <Text style={styles.funnelBarText}>
                              คำสั่งซื้อจริง: {analytics.orderCount}
                            </Text>
                          </View>
                        </View>
                        <View style={styles.funnelRatesCol}>
                          <View style={styles.funnelRateBox}>
                            <Text style={styles.funnelRateLabel}>อัตราการสั่งซื้อ</Text>
                            <Text style={styles.funnelRateVal}>{analytics.orderRate}%</Text>
                          </View>
                          <View style={styles.funnelRateBox}>
                            <Text style={styles.funnelRateLabel}>ลูกค้าไม่ซ้ำ</Text>
                            <Text style={styles.funnelRateVal}>{analytics.totalCust} คน</Text>
                          </View>
                        </View>
                      </View>
                    </View>

                    <View style={styles.cleanCard}>
                      <Text style={styles.cardHeaderTitle}>แนวโน้มคำสั่งซื้อจริงในช่วงเวลา</Text>
                      <View style={styles.metricSegmentRow}>
                        {[
                          { key: 'visitors' as const, label: 'ผู้เยี่ยมชมจริง', val: analytics.visitors },
                          { key: 'orders' as const, label: 'คำสั่งซื้อจริง', val: analytics.orderCount },
                        ].map((m) => {
                          const active = trafficMetric === m.key;
                          return (
                            <TouchableOpacity
                              key={m.key}
                              style={[styles.metricSegBtn, active && styles.metricSegBtnActive]}
                              onPress={() => setTrafficMetric(m.key)}
                            >
                              <Text style={[styles.metricSegLabel, active && styles.metricSegLabelActive]}>
                                {m.label}
                              </Text>
                              <Text style={styles.metricSegVal}>{m.val}</Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                      <CleanTrendChart
                        points={
                          trafficMetric === 'visitors'
                            ? analytics.visitorTrend
                            : analytics.orderTrend
                        }
                        accentColor={MERCHANT_COLORS.teal}
                      />
                    </View>

                    <View style={styles.cleanCard}>
                      <Text style={styles.cardHeaderTitle}>ช่องทางการเข้าชม (ออร์แกนิก 100%)</Text>
                      <Text style={styles.cardSubTimestamp}>
                        DUMRI แสดงผลร้านค้าอย่างยุติธรรมตามระยะทางและคุณภาพ โดยไม่มีระบบซื้อโฆษณา และแสดงเฉพาะยอดจริงจากระบบ
                      </Text>
                      <View style={styles.tableHeaderRow}>
                        <Text style={[styles.tableHeadText, { flex: 1.6 }]}>ช่องทาง</Text>
                        <Text style={styles.tableHeadText}>ผู้เยี่ยมชม</Text>
                        <Text style={styles.tableHeadText}>คำสั่งซื้อ</Text>
                        <Text style={styles.tableHeadText}>อัตราซื้อ</Text>
                      </View>
                      <View style={styles.tableBodyRow}>
                        <Text style={[styles.tableCellName, { flex: 1.6 }]}>
                          การเข้าชมหน้าร้านทั้งหมด (ออร์แกนิก)
                        </Text>
                        <Text style={styles.tableCellVal}>{analytics.visitors}</Text>
                        <Text style={styles.tableCellVal}>{analytics.orderCount}</Text>
                        <Text style={styles.tableCellVal}>{analytics.orderRate}%</Text>
                      </View>
                    </View>
                  </>
                )}

                {/* TAB 4: CUSTOMERS (Screenshot 5) */}
                {insightsTab === 'customers' && (
                  <>
                    <View style={styles.cleanCard}>
                      <View style={styles.cardHeaderRow}>
                        <Text style={styles.cardHeaderTitle}>กลุ่มลูกค้า</Text>
                        <Text style={styles.cardSubTimestamp}>{updatedLabel}</Text>
                      </View>
                      <View style={styles.donutSectionRow}>
                        <CleanDonutChart
                          total={analytics.totalCust}
                          segments={[
                            { label: 'ลูกค้าใหม่', count: analytics.newCust, color: MERCHANT_COLORS.gold },
                            { label: 'ลูกค้าประจำ', count: analytics.regularCust, color: MERCHANT_COLORS.teal },
                            { label: 'ลูกค้าเก่า', count: analytics.returningCust, color: MERCHANT_COLORS.navy },
                          ]}
                        />
                        <View style={{ flex: 1, gap: 8 }}>
                          {[
                            { label: 'ลูกค้าใหม่', count: analytics.newCust, color: MERCHANT_COLORS.gold },
                            { label: 'ลูกค้าประจำ', count: analytics.regularCust, color: MERCHANT_COLORS.teal },
                            { label: 'ลูกค้าเก่า', count: analytics.returningCust, color: MERCHANT_COLORS.navy },
                          ].map((seg) => {
                            const pct =
                              analytics.totalCust > 0
                                ? Math.round((seg.count / analytics.totalCust) * 100)
                                : 0;
                            return (
                              <View key={seg.label} style={styles.segmentMiniBox}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                  <View style={[styles.segDot, { backgroundColor: seg.color }]} />
                                  <Text style={styles.segLabel}>{seg.label}</Text>
                                </View>
                                <Text style={styles.segCount}>
                                  {seg.count} <Text style={styles.segPct}>({pct}%)</Text>
                                </Text>
                              </View>
                            );
                          })}
                        </View>
                      </View>
                    </View>

                    <View style={styles.cleanCard}>
                      <Text style={styles.cardHeaderTitle}>แนวโน้มลูกค้า</Text>
                      <View style={styles.metricSegmentRow}>
                        {[
                          { key: 'new' as const, label: 'ลูกค้าใหม่', val: analytics.newCust },
                          { key: 'regular' as const, label: 'ลูกค้าประจำ', val: analytics.regularCust },
                          { key: 'returning' as const, label: 'ลูกค้าเก่า', val: analytics.returningCust },
                        ].map((m) => {
                          const active = customerTrendTab === m.key;
                          return (
                            <TouchableOpacity
                              key={m.key}
                              style={[styles.metricSegBtn, active && styles.metricSegBtnActive]}
                              onPress={() => setCustomerTrendTab(m.key)}
                            >
                              <Text style={[styles.metricSegLabel, active && styles.metricSegLabelActive]}>
                                {m.label}
                              </Text>
                              <Text style={styles.metricSegVal}>{m.val}</Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                      <CleanTrendChart
                        points={
                          customerTrendTab === 'new'
                            ? analytics.newCustTrend
                            : customerTrendTab === 'regular'
                            ? analytics.regularCustTrend
                            : analytics.returningCustTrend
                        }
                        accentColor={MERCHANT_COLORS.goldDark}
                      />
                    </View>
                  </>
                )}

                {/* TAB 5: MENU BEST SELLERS & COMBOS (Screenshot 6) */}
                {insightsTab === 'menu' && (
                  <>
                    <View style={styles.cleanCard}>
                      <View style={styles.cardHeaderRow}>
                        <Text style={styles.cardHeaderTitle}>เมนูแนะนำสำหรับจัดเซต</Text>
                        <Text style={styles.cardSubTimestamp}>สั่งคู่กันบ่อย</Text>
                      </View>
                      {analytics.pairedCombos.length === 0 ? (
                        <Text style={styles.emptyCardNote}>
                          ระบบจะวิเคราะห์เมนูที่ลูกค้าสั่งคู่กันบ่อยโดยอัตโนมัติเมื่อมีออเดอร์หลายรายการ
                        </Text>
                      ) : (
                        analytics.pairedCombos.map((pair, idx) => (
                          <View key={`${pair.a}-${pair.b}`} style={styles.comboRow}>
                            <View style={[styles.rankBadge, { backgroundColor: MERCHANT_COLORS.gold }]}>
                              <Text style={styles.rankBadgeText}>{idx + 1}</Text>
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.comboItemName}>
                                {pair.a} ({formatMoney(pair.priceA)})
                              </Text>
                              <Text style={styles.comboPlus}>+</Text>
                              <Text style={styles.comboItemName}>
                                {pair.b} ({formatMoney(pair.priceB)})
                              </Text>
                            </View>
                            <View style={{ alignItems: 'flex-end' }}>
                              <Text style={styles.comboCount}>{pair.count}</Text>
                              <Text style={styles.comboCountSub}>ครั้ง</Text>
                            </View>
                          </View>
                        ))
                      )}
                    </View>

                    <View style={styles.cleanCard}>
                      <View style={styles.cardHeaderRow}>
                        <Text style={styles.cardHeaderTitle}>10 เมนูขายดี</Text>
                        <Text style={styles.cardSubTimestamp}>{updatedLabel}</Text>
                      </View>
                      <View style={styles.tableHeaderRow}>
                        <Text style={[styles.tableHeadText, { width: 40, textAlign: 'left' }]}>อันดับ</Text>
                        <Text style={[styles.tableHeadText, { flex: 1.6, textAlign: 'left' }]}>ชื่อเมนู</Text>
                        <Text style={[styles.tableHeadText, { width: 58 }]}>จำนวน</Text>
                        <Text style={[styles.tableHeadText, { width: 84, textAlign: 'right' }]}>ยอดขาย</Text>
                      </View>
                      {analytics.topMenus.length === 0 ? (
                        <Text style={styles.emptyCardNote}>ยังไม่มียอดขายเมนูในช่วงเวลานี้</Text>
                      ) : (
                        analytics.topMenus.map((m, idx) => (
                          <View key={m.name} style={styles.rankRow}>
                            {idx < 3 ? (
                              <View
                                style={[
                                  styles.rankBadge,
                                  idx === 0
                                    ? { backgroundColor: MERCHANT_COLORS.gold }
                                    : idx === 1
                                    ? { backgroundColor: '#CBD5E1' }
                                    : { backgroundColor: '#D97706' },
                                ]}
                              >
                                <Text style={styles.rankBadgeText}>{idx + 1}</Text>
                              </View>
                            ) : (
                              <Text style={styles.rankNumberPlain}>{idx + 1}</Text>
                            )}
                            <Text style={styles.rankName} numberOfLines={2}>
                              {m.name}
                            </Text>
                            <Text style={styles.rankQty}>{m.qty}</Text>
                            <Text style={styles.rankSales}>{formatMoney(m.sales)}</Text>
                          </View>
                        ))
                      )}
                    </View>
                  </>
                )}
              </>
            )}
          </ScrollView>
        </View>
      )}

      {/* Withdrawal Request Modal */}
      <Modal
        visible={showWithdrawModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowWithdrawModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { paddingBottom: sheetBottomPad }]}>
            <Text style={styles.modalTitle}>แจ้งถอนเงินเข้าบัญชีร้านค้า</Text>
            <Text style={styles.modalSub}>
              ยอดพร้อมถอนขณะนี้: {formatMoney(merchantWithdrawable)} (ยอดวันนี้ {formatMoney(merchantLockedToday)} ถอนได้พรุ่งนี้)
            </Text>
            <TextInput
              style={styles.modalInput}
              placeholder="ระบุจำนวนเงิน (บาท)"
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
              keyboardType="numeric"
              value={withdrawAmount}
              onChangeText={setWithdrawAmount}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setShowWithdrawModal(false)}
              >
                <Text style={styles.modalCancelText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalPrimaryBtn}
                onPress={handleWithdrawSubmit}
                disabled={withdrawing}
              >
                <Text style={styles.modalPrimaryText}>
                  {withdrawing ? 'กำลังส่งคำขอ...' : 'ยืนยันแจ้งถอน'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* All Withdrawals History Modal */}
      <Modal
        visible={showAllWithdrawalsModal}
        animationType="slide"
        onRequestClose={() => setShowAllWithdrawalsModal(false)}
      >
        <SafeAreaView style={styles.safeContainer}>
          <View style={styles.topHeader}>
            <View style={styles.topHeaderLeft}>
              <TouchableOpacity
                style={styles.backBtn}
                onPress={() => setShowAllWithdrawalsModal(false)}
              >
                <Text style={styles.backArrow}>←</Text>
              </TouchableOpacity>
              <Text style={styles.headerTitle}>ประวัติการถอนเงินทั้งหมด</Text>
            </View>
          </View>
          <View style={styles.periodBarWrap}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.periodRow}>
              {[
                { key: 'all' as const, label: 'ทั้งหมด' },
                { key: 'pending' as const, label: 'รอโอน' },
                { key: 'completed' as const, label: 'โอนสำเร็จ' },
                { key: 'rejected' as const, label: 'ถูกปฏิเสธ' },
              ].map((f) => (
                <TouchableOpacity
                  key={f.key}
                  style={[styles.periodChip, allWithdrawalsFilter === f.key && styles.periodChipActive]}
                  onPress={() => setAllWithdrawalsFilter(f.key)}
                >
                  <Text
                    style={[
                      styles.periodChipText,
                      allWithdrawalsFilter === f.key && styles.periodChipTextActive,
                    ]}
                  >
                    {f.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
          <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent}>
            {filteredModalWithdrawals.length === 0 ? (
              <Text style={[styles.emptyCardNote, { textAlign: 'center', marginTop: 40 }]}>
                ไม่พบรายการถอนเงินในหมวดนี้
              </Text>
            ) : (
              filteredModalWithdrawals.map((w) => (
                <View key={w.id} style={styles.cleanCard}>
                  <View style={styles.cardHeaderRow}>
                    <Text style={styles.cardHeaderTitle}>{formatMoney(w.amount)}</Text>
                    <Text
                      style={{
                        fontSize: 12,
                        color:
                          w.status === 'completed'
                            ? MERCHANT_COLORS.emerald
                            : w.status === 'rejected'
                            ? MERCHANT_COLORS.red
                            : MERCHANT_COLORS.amber,
                        ...makeFontStyle('800'),
                      }}
                    >
                      {w.status === 'completed'
                        ? 'โอนสำเร็จ'
                        : w.status === 'rejected'
                        ? 'ไม่สำเร็จ'
                        : 'รอแอดมินโอน'}
                    </Text>
                  </View>
                  <Text style={styles.cardSubTimestamp}>
                    {formatShortThaiDate(w.created_at)} {formatTimeHHMM(w.created_at)} • รหัส {w.id}
                  </Text>
                  {w.transfer_slip_url ? (
                    <TouchableOpacity
                      style={{ marginTop: 8 }}
                      onPress={() => void handleOpenTransferSlip(w.transfer_slip_url)}
                    >
                      <Text style={styles.seeMoreLink}>ดูสลิปการโอนเงิน ›</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              ))
            )}
          </ScrollView>

          {/* In-Modal Transfer Slip Overlay when opened inside All Withdrawals Modal */}
          {previewSlipUrl ? (
            <View style={[styles.modalBackdrop, StyleSheet.absoluteFill, { zIndex: 9999 }]}>
              <View style={[styles.modalSheet, { alignItems: 'center', paddingBottom: sheetBottomPad }]}>
                <Text style={styles.modalTitle}>หลักฐานสลิปโอนเงิน</Text>
                <Image
                  source={{ uri: previewSlipUrl }}
                  style={{ width: 260, height: 340, borderRadius: 12, marginVertical: 14 }}
                  resizeMode="contain"
                />
                <TouchableOpacity
                  style={[styles.modalPrimaryBtn, { width: '100%' }]}
                  onPress={() => setPreviewSlipUrl(null)}
                >
                  <Text style={styles.modalPrimaryText}>ปิด</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}
        </SafeAreaView>
      </Modal>

      {/* Transfer Slip Preview Modal (standalone when All Withdrawals Modal is closed) */}
      <Modal
        visible={!!previewSlipUrl && !showAllWithdrawalsModal}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewSlipUrl(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalSheet, { alignItems: 'center', paddingBottom: sheetBottomPad }]}>
            <Text style={styles.modalTitle}>หลักฐานสลิปโอนเงิน</Text>
            {previewSlipUrl ? (
              <Image
                source={{ uri: previewSlipUrl }}
                style={{ width: 260, height: 340, borderRadius: 12, marginVertical: 14 }}
                resizeMode="contain"
              />
            ) : null}
            <TouchableOpacity
              style={[styles.modalPrimaryBtn, { width: '100%' }]}
              onPress={() => setPreviewSlipUrl(null)}
            >
              <Text style={styles.modalPrimaryText}>ปิด</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.canvas,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'android' ? 38 : 10,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  topHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  backBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: {
    fontSize: 22,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('700'),
  },
  headerTitle: {
    fontSize: 19,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  modeSwitchPill: {
    flexDirection: 'row',
    backgroundColor: MERCHANT_COLORS.canvas,
    borderRadius: MERCHANT_RADIUS.pill,
    padding: 3,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  modePillBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: MERCHANT_RADIUS.pill,
  },
  modePillBtnActive: {
    backgroundColor: MERCHANT_COLORS.navy,
  },
  modePillText: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('700'),
  },
  modePillTextActive: {
    color: MERCHANT_COLORS.gold,
    ...makeFontStyle('800'),
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 12,
    paddingBottom: 32,
    gap: 12,
  },
  // Wallet Hero Card (DUMRI Deep Navy / Gold)
  walletHeroCard: {
    backgroundColor: MERCHANT_COLORS.navy,
    borderRadius: MERCHANT_RADIUS.lg,
    overflow: 'hidden',
    ...MERCHANT_HERO_SHADOW,
  },
  walletHeroTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  walletHeroLabel: {
    fontSize: 13,
    color: '#CBD5E1',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('600'),
  },
  walletStorePill: {
    backgroundColor: 'rgba(245, 184, 0, 0.2)',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: MERCHANT_RADIUS.pill,
  },
  walletStorePillText: {
    fontSize: 11,
    color: MERCHANT_COLORS.gold,
    ...makeFontStyle('800'),
  },
  walletAmountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  walletHeroAmount: {
    fontSize: 30,
    color: '#FFFFFF',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('900'),
  },
  withdrawGoldBtn: {
    backgroundColor: MERCHANT_COLORS.gold,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: MERCHANT_RADIUS.sm,
  },
  withdrawGoldBtnText: {
    fontSize: 13,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  walletSubMeta: {
    fontSize: 11,
    color: '#94A3B8',
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 14,
  },
  walletHistoryStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: MERCHANT_COLORS.navySoft,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
  },
  walletHistoryStripText: {
    fontSize: 13,
    color: '#F8FAFC',
    ...makeFontStyle('700'),
  },
  walletHistoryArrow: {
    fontSize: 18,
    color: '#94A3B8',
  },
  vatNoteBanner: {
    backgroundColor: MERCHANT_COLORS.blueBg,
    borderRadius: MERCHANT_RADIUS.sm,
    padding: 12,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.blueBorder,
  },
  vatNoteText: {
    fontSize: 12,
    color: '#1E3A8A',
    ...makeFontStyle('600'),
  },
  sectionHeading: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    marginTop: 4,
    paddingHorizontal: 2,
    ...makeFontStyle('800'),
  },
  cleanCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 16,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    ...MERCHANT_SHADOW,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  miniIconBadge: {
    width: 26,
    height: 26,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardHeaderTitle: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
    ...makeFontStyle('800'),
  },
  cardSubTimestamp: {
    fontSize: 11,
    color: MERCHANT_COLORS.textSubtle,
    marginTop: 2,
  },
  seeMoreLink: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    ...makeFontStyle('700'),
  },
  pendingAmountRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
  },
  pendingAmountLabel: {
    fontSize: 14,
    color: MERCHANT_COLORS.textSecondary,
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  pendingAmountValue: {
    fontSize: 16,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  latestCreditBox: {
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 4,
  },
  latestCreditText: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('600'),
  },
  transferRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 13,
    borderTopWidth: 1,
    borderTopColor: MERCHANT_COLORS.divider,
  },
  transferDate: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('600'),
  },
  transferAmount: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  rowChevron: {
    fontSize: 17,
    color: MERCHANT_COLORS.textSubtle,
  },
  emptyCardNote: {
    fontSize: 13,
    color: MERCHANT_COLORS.textSubtle,
    paddingVertical: 12,
  },
  // Insights Sub-Tabs & Periods
  subTabsBar: {
    flexDirection: 'row',
    backgroundColor: MERCHANT_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  subTabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 11,
    position: 'relative',
  },
  subTabLabel: {
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
    ...makeFontStyle('700'),
  },
  subTabLabelActive: {
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  subTabUnderline: {
    position: 'absolute',
    bottom: 0,
    left: '14%',
    right: '14%',
    height: 3,
    backgroundColor: MERCHANT_COLORS.goldDeep,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
  },
  periodBarWrap: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  periodRow: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8,
  },
  periodChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: MERCHANT_RADIUS.sm,
    backgroundColor: MERCHANT_COLORS.canvas,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  periodChipActive: {
    backgroundColor: MERCHANT_COLORS.goldTint,
    borderColor: MERCHANT_COLORS.goldDeep,
  },
  periodChipText: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('600'),
  },
  periodChipTextActive: {
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  kpiGrid2x2: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  kpiTile: {
    width: '48.6%',
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderRadius: MERCHANT_RADIUS.sm,
    padding: 12,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    gap: 4,
  },
  kpiTileActive: {
    borderColor: MERCHANT_COLORS.goldDeep,
    backgroundColor: MERCHANT_COLORS.goldTint,
  },
  kpiLabel: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    ...makeFontStyle('600'),
  },
  kpiValue: {
    fontSize: 18,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('900'),
  },
  deltaUp: {
    fontSize: 11,
    color: MERCHANT_COLORS.emerald,
    ...makeFontStyle('700'),
  },
  deltaDown: {
    fontSize: 11,
    color: MERCHANT_COLORS.red,
    ...makeFontStyle('700'),
  },
  deltaNeutral: {
    fontSize: 11,
    color: MERCHANT_COLORS.textSubtle,
  },
  // Donut & Segments
  donutSectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  donutCenter: {
    position: 'absolute',
    alignItems: 'center',
  },
  donutCenterLabel: {
    fontSize: 10,
    color: MERCHANT_COLORS.textMuted,
    ...makeFontStyle('600'),
  },
  donutCenterVal: {
    fontSize: 20,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('900'),
  },
  nativeDonutCircle: {
    width: 116,
    height: 116,
    borderRadius: 58,
    borderWidth: 14,
    borderColor: MERCHANT_COLORS.teal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentMiniBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: MERCHANT_RADIUS.sm,
  },
  segDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  segLabel: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('600'),
  },
  segCount: {
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  segPct: {
    fontSize: 11,
    color: MERCHANT_COLORS.textMuted,
    ...makeFontStyle('600'),
  },
  // Funnel & Tables
  funnelWrap: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  funnelBarsCol: {
    flex: 1.4,
    gap: 8,
  },
  funnelBar: {
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 6,
  },
  funnelBarText: {
    fontSize: 12,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('700'),
  },
  funnelRatesCol: {
    flex: 0.9,
    gap: 12,
  },
  funnelRateBox: {
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    padding: 10,
    borderRadius: MERCHANT_RADIUS.sm,
  },
  funnelRateLabel: {
    fontSize: 11,
    color: MERCHANT_COLORS.textMuted,
  },
  funnelRateVal: {
    fontSize: 16,
    color: MERCHANT_COLORS.navy,
    marginTop: 2,
    ...makeFontStyle('800'),
  },
  metricSegmentRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    marginBottom: 8,
  },
  metricSegBtn: {
    flex: 1,
    padding: 10,
    borderRadius: MERCHANT_RADIUS.sm,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    alignItems: 'center',
  },
  metricSegBtnActive: {
    backgroundColor: MERCHANT_COLORS.goldTint,
    borderColor: MERCHANT_COLORS.goldDeep,
  },
  metricSegLabel: {
    fontSize: 11,
    color: MERCHANT_COLORS.textMuted,
    ...makeFontStyle('600'),
  },
  metricSegLabelActive: {
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  metricSegVal: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    marginTop: 2,
    ...makeFontStyle('800'),
  },
  tableHeaderRow: {
    flexDirection: 'row',
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
    marginTop: 8,
  },
  tableHeadText: {
    flex: 1,
    fontSize: 11,
    color: MERCHANT_COLORS.textSubtle,
    textAlign: 'center',
    ...makeFontStyle('700'),
  },
  tableBodyRow: {
    flexDirection: 'row',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
    alignItems: 'center',
  },
  tableCellName: {
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('600'),
  },
  tableCellVal: {
    flex: 1,
    fontSize: 13,
    color: MERCHANT_COLORS.textSecondary,
    textAlign: 'center',
    ...makeFontStyle('600'),
  },
  // Ranking & Combos
  rankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
    gap: 10,
  },
  rankBadge: {
    width: 24,
    height: 24,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankBadgeText: {
    fontSize: 12,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('900'),
  },
  rankNumberPlain: {
    width: 24,
    textAlign: 'center',
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
    ...makeFontStyle('700'),
  },
  rankName: {
    flex: 1,
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  rankQty: {
    width: 44,
    textAlign: 'center',
    fontSize: 13,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('700'),
  },
  rankSales: {
    width: 82,
    textAlign: 'right',
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  comboRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: MERCHANT_RADIUS.sm,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    marginBottom: 8,
  },
  comboItemName: {
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  comboPlus: {
    fontSize: 11,
    color: MERCHANT_COLORS.textSubtle,
    marginVertical: 2,
  },
  comboCount: {
    fontSize: 18,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('900'),
  },
  comboCountSub: {
    fontSize: 10,
    color: MERCHANT_COLORS.textMuted,
  },
  // Native Bar Fallback
  nativeChartWrap: {
    paddingTop: 12,
  },
  nativeBarsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 120,
    gap: 6,
  },
  nativeBarCol: {
    flex: 1,
    alignItems: 'center',
    height: '100%',
  },
  nativeBarTrack: {
    flex: 1,
    width: '100%',
    justifyContent: 'flex-end',
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderRadius: 4,
    overflow: 'hidden',
  },
  nativeBarFill: {
    width: '100%',
    borderRadius: 4,
  },
  nativeBarLabel: {
    fontSize: 9,
    color: MERCHANT_COLORS.textSubtle,
    marginTop: 4,
  },
  // Modals
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    padding: 20,
  },
  modalSheet: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderRadius: MERCHANT_RADIUS.lg,
    padding: 20,
  },
  modalTitle: {
    fontSize: 17,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  modalSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 4,
    marginBottom: 14,
  },
  modalInput: {
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 16,
    color: MERCHANT_COLORS.textPrimary,
    marginBottom: 16,
  },
  modalCancelBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalCancelText: {
    fontSize: 14,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('700'),
  },
  modalPrimaryBtn: {
    flex: 1.3,
    backgroundColor: MERCHANT_COLORS.gold,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalPrimaryText: {
    fontSize: 14,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
});
