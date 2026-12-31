import React, { useCallback, useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Platform,
  ActivityIndicator,
  RefreshControl,
  TouchableOpacity,
  Modal,
  TextInput,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../../src/context/AuthContext';
import { useFocusEffect, useRouter } from 'expo-router';
import { showAlert } from '../../src/utils/alert';
import { pickImageWithSourceChoice } from '../../src/utils/imagePickerHelper';
import { supabase } from '../../src/lib/supabase';
import { DemoStore, type DemoOrder } from '../../src/services/demoStore';
import { LaundryService } from '../../src/services/laundryService';
import {
  WithdrawalService,
  WithdrawalRequest,
} from '../../src/services/withdrawalService';
import {
  RiderCreditWalletService,
  type PlatformPromptPayTarget,
  type RiderCreditTopupRequest,
  type RiderCreditTransaction,
  type RiderCreditWalletSnapshot,
} from '../../src/services/riderCreditWalletService';
import {
  ClaimsAccountingService,
  type ClaimPayoutItem,
} from '../../src/services/claimsAccountingService';
import { PromptPayQRCodeCard } from '../../src/components/PromptPayQRCodeCard';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { DumriHeaderLogo } from '../../src/components/DumriBrandHeader';
import { ScreenGuideHelpButton } from '../../src/components/ScreenGuideHelpButton';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon } from '../../src/components/TabIcon';
import { RollingCurrencyText } from '../../src/components/DumriNumberMotions';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { registerScreenCacheClearer } from '../../src/utils/screenCacheRegistry';

type PeriodType = 'today' | 'month' | 'all';

type RiderBonusWalletState = {
  total_earned: number;
  converted_to_credit: number;
  paid_monthly: number;
  available_balance: number;
  qualifying_single_count: number;
  unpaired_single_count: number;
  multishop_jobs_count: number;
  events: Array<{
    id: number;
    event_type: string;
    amount: number;
    balance_after: number;
    description: string;
    created_at: string;
  }>;
};

type RiderWalletCacheSnapshot = {
  riderProfileMeta: {
    vehiclePlate: string;
    bankName: string;
    bankAccount: string;
    bankAccountName: string;
  };
  balance: number;
  withdrawableBalance: number;
  lockedTodayBalance: number;
  completedJobs: DemoOrder[];
  activeJobs: DemoOrder[];
  riderWithdrawals: WithdrawalRequest[];
  riderReview: { average: number; count: number; newCount: number };
  creditBalance: number;
  creditPolicy: RiderCreditWalletSnapshot | null;
  creditTransactions: RiderCreditTransaction[];
  topupRequests: RiderCreditTopupRequest[];
  claimPayouts: ClaimPayoutItem[];
  platformPromptPay: PlatformPromptPayTarget;
  bonusWallet: RiderBonusWalletState | null;
};

const riderWalletCache = new Map<number, RiderWalletCacheSnapshot>();
registerScreenCacheClearer('riderWalletCache', () => {
  riderWalletCache.clear();
});

const DEFAULT_PLATFORM_PROMPTPAY: PlatformPromptPayTarget = {
  bankName: 'พร้อมเพย์บัญชีกลาง DUMRI',
  promptPayId: '',
  accountName: 'บริษัท ดำริ เดลิเวอรี (DUMRI Platform)',
};

export default function RiderWalletScreen() {
  const router = useRouter();
  const { profile, signOut } = useAuth();
  const sheetBottomPad = useSafeSheetPadding(16);
  const riderId = Number(profile?.id || 0);
  const initialWalletSnap = riderId > 0 ? riderWalletCache.get(riderId) : undefined;
  const [period, setPeriod] = useState<PeriodType>('today');
  const [riderProfileMeta, setRiderProfileMeta] = useState<{
    vehiclePlate: string;
    bankName: string;
    bankAccount: string;
    bankAccountName: string;
  }>(
    initialWalletSnap?.riderProfileMeta ?? {
      vehiclePlate: '',
      bankName: 'พร้อมเพย์ (PromptPay)',
      bankAccount: '',
      bankAccountName: '',
    }
  );
  const [balance, setBalance] = useState(initialWalletSnap?.balance ?? 0);
  const [withdrawableBalance, setWithdrawableBalance] = useState(
    initialWalletSnap?.withdrawableBalance ?? 0
  );
  const [lockedTodayBalance, setLockedTodayBalance] = useState(
    initialWalletSnap?.lockedTodayBalance ?? 0
  );
  const [completedJobs, setCompletedJobs] = useState<DemoOrder[]>(
    initialWalletSnap?.completedJobs ?? []
  );
  const [activeJobs, setActiveJobs] = useState<DemoOrder[]>(
    initialWalletSnap?.activeJobs ?? []
  );
  const [riderWithdrawals, setRiderWithdrawals] = useState<WithdrawalRequest[]>(
    initialWalletSnap?.riderWithdrawals ?? []
  );
  const [riderReview, setRiderReview] = useState<{ average: number; count: number; newCount: number }>(
    initialWalletSnap?.riderReview ?? {
      average: 0,
      count: 0,
      newCount: 0,
    }
  );
  const [loading, setLoading] = useState(!initialWalletSnap);
  const [refreshing, setRefreshing] = useState(false);

  // Withdraw & Top-up modal state
  const [showWithdrawModal, setShowWithdrawModal] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawing, setWithdrawing] = useState(false);
  const [previewSlipUrl, setPreviewSlipUrl] = useState<string | null>(null);
  const [previewSlipTitle, setPreviewSlipTitle] = useState<string>(
    '🖼️ หลักฐานสลิปโอนเงินจาก Super Admin'
  );
  const [previewSlipModalVisible, setPreviewSlipModalVisible] = useState(false);
  const [resolvingSlip, setResolvingSlip] = useState(false);

  const [showTopUpModal, setShowTopUpModal] = useState(false);
  const [topUpAmount, setTopUpAmount] = useState('300');
  const [topUpSlipUri, setTopUpSlipUri] = useState<string | null>(null);
  const [topUpSlipBase64, setTopUpSlipBase64] = useState<string | null>(null);
  const [topUpRefNote, setTopUpRefNote] = useState('');
  const [submittingTopUp, setSubmittingTopUp] = useState(false);

  // Dual-Wallet State (Option 1 Hybrid Credit Wallet: float + today transfer + auto-offset + 24h lock)
  const [creditBalance, setCreditBalance] = useState(initialWalletSnap?.creditBalance ?? 0);
  const [creditPolicy, setCreditPolicy] = useState<RiderCreditWalletSnapshot | null>(
    initialWalletSnap?.creditPolicy ?? null
  );
  const [creditTransactions, setCreditTransactions] = useState<RiderCreditTransaction[]>(
    initialWalletSnap?.creditTransactions ?? []
  );
  const [topupRequests, setTopupRequests] = useState<RiderCreditTopupRequest[]>(
    initialWalletSnap?.topupRequests ?? []
  );
  const [claimPayouts, setClaimPayouts] = useState<ClaimPayoutItem[]>(
    initialWalletSnap?.claimPayouts ?? []
  );
  const [platformPromptPay, setPlatformPromptPay] = useState<PlatformPromptPayTarget>(
    initialWalletSnap?.platformPromptPay ?? DEFAULT_PLATFORM_PROMPTPAY
  );
  const hasPlatformPromptPay = Boolean(platformPromptPay.promptPayId.trim());

  // Instant 0฿ Earnings -> Credit Transfer Modal
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferAmount, setTransferAmount] = useState('');
  const [transferring, setTransferring] = useState(false);

  // v7.48 Live DB Rider Bonus Wallet (Month-end Bank Payout OR Instant 0฿ Prepaid Cash-Job Credit Conversion)
  const [bonusWallet, setBonusWallet] = useState<RiderBonusWalletState | null>(
    initialWalletSnap?.bonusWallet ?? null
  );
  const [convertingBonus, setConvertingBonus] = useState(false);

  const skipInitialFocusRef = useRef<number>(0);

  useEffect(() => {
    loadWalletData();

    const unsubOrders = DemoStore.subscribeOrders(() => {
      loadWalletData();
    });

    const unsubWithdrawals = WithdrawalService.subscribe(() => {
      loadWalletData();
    });

    const unsubLaundry = LaundryService.subscribeLaundryOrders(
      () => {
        loadWalletData();
      },
      riderId ? { riderId, debounceMs: 350 } : { debounceMs: 350 }
    );

    return () => {
      unsubOrders();
      unsubWithdrawals();
      unsubLaundry();
    };
  }, [profile]);

  useFocusEffect(
    useCallback(() => {
      if (!riderId) return;
      if (skipInitialFocusRef.current !== riderId) {
        skipInitialFocusRef.current = riderId;
        return;
      }
      void loadWalletData();
    }, [riderId])
  );

  const handlePreviewTransferSlip = async (rawUrl?: string | null, title?: string) => {
    const cleaned = String(rawUrl || '').trim();
    if (!cleaned) return;
    setPreviewSlipTitle(title || '🖼️ หลักฐานสลิปโอนเงินจาก Super Admin');
    if (/^https?:\/\//i.test(cleaned)) {
      setPreviewSlipUrl(cleaned);
      setResolvingSlip(false);
      setPreviewSlipModalVisible(true);
      return;
    }
    setPreviewSlipUrl(null);
    setResolvingSlip(true);
    setPreviewSlipModalVisible(true);
    try {
      const resolved = await WithdrawalService.resolveTransferSlipUrl(cleaned);
      if (!resolved) {
        setPreviewSlipModalVisible(false);
        showAlert('ไม่พบภาพสลิป', 'ไม่สามารถเปิดหลักฐานสลิปโอนเงินรายการนี้ได้ในขณะนี้');
        return;
      }
      setPreviewSlipUrl(resolved);
    } catch {
      setPreviewSlipModalVisible(false);
      showAlert('โหลดภาพสลิปไม่สำเร็จ', 'กรุณาลองแตะเปิดใหม่อีกครั้ง');
    } finally {
      setResolvingSlip(false);
    }
  };

  const loadWalletData = async () => {
    if (!riderId) {
      setBalance(0);
      setWithdrawableBalance(0);
      setLockedTodayBalance(0);
      setCompletedJobs([]);
      setActiveJobs([]);
      setRiderWithdrawals([]);
      setLoading(false);
      setRefreshing(false);
      return;
    }
    const prevSnap = riderWalletCache.get(riderId);
    try {
      if (!prevSnap) {
        setLoading(true);
      }

      const [
        rpRes,
        tPlusOneRes,
        ordersRes,
        laundryRes,
        wListRes,
        reviewRes,
        creditRes,
        claimsRes,
        bonusRes,
      ] = await Promise.all([
        (async () => {
          try {
            return await supabase
              .from('rider_profiles')
              .select('vehicle_plate, bank_name, bank_account, bank_account_name')
              .eq('user_id', riderId)
              .maybeSingle();
          } catch {
            return { data: null, error: true };
          }
        })(),
        WithdrawalService.getWithdrawableSummary('rider', riderId).catch(() => null),
        (async () => {
          try {
            return await supabase
              .from('orders')
              .select(
                'id, order_no, service_type, delivery_mode, status, rider_id, merchant_id, customer_id, pickup_address, drop_address, distance_km, subtotal, delivery_fee, rider_payout, platform_fee, gp_exclusion_reason, total_amount, payment_method, payment_status, placed_at, delivered_at'
              )
              .eq('rider_id', riderId)
              .in('status', ['delivered', 'rider_assigned', 'picked_up', 'delivering'])
              .order('placed_at', { ascending: false })
              .limit(300);
          } catch (ordFetchErr) {
            console.warn('Rider wallet orders query note:', ordFetchErr);
            return { data: null, error: ordFetchErr };
          }
        })(),
        (async () => {
          try {
            return await supabase
              .from('laundry_orders')
              .select('*')
              .or(`leg1_rider_id.eq.${riderId},leg2_rider_id.eq.${riderId}`)
              .order('created_at', { ascending: false })
              .limit(200);
          } catch (laundryFetchErr) {
            console.warn('Rider wallet laundry query note:', laundryFetchErr);
            return { data: null, error: laundryFetchErr };
          }
        })(),
        WithdrawalService.getAllRequests(
          {
            requester_type: 'rider',
            requester_id: riderId,
          },
          { signSlips: false }
        ).catch(() => null),
        DemoStore.getRiderReviewSummary(riderId).catch(() => null),
        RiderCreditWalletService.getCreditWallet(riderId).catch((creditErr: any) => {
          console.warn('Credit wallet cloud sync warning:', creditErr?.message || creditErr);
          return null;
        }),
        ClaimsAccountingService.getMyPartnerClaims('rider', riderId).catch(() => null),
        (async () => {
          try {
            return await supabase.rpc('fn_get_my_rider_bonus_wallet');
          } catch (bonusLoadErr: any) {
            console.warn('Rider bonus wallet load warning:', bonusLoadErr?.message || bonusLoadErr);
            return { data: null, error: bonusLoadErr };
          }
        })(),
      ]);

      // 0. Rider plate & bank profile
      const nextMeta = rpRes?.data
        ? {
            vehiclePlate: rpRes.data.vehicle_plate || '',
            bankName: rpRes.data.bank_name || 'พร้อมเพย์ (PromptPay)',
            bankAccount: rpRes.data.bank_account || '',
            bankAccountName: rpRes.data.bank_account_name || '',
          }
        : prevSnap?.riderProfileMeta ?? {
            vehiclePlate: '',
            bankName: 'พร้อมเพย์ (PromptPay)',
            bankAccount: '',
            bankAccountName: '',
          };
      if (rpRes?.data) {
        setRiderProfileMeta(nextMeta);
      }

      // 1. Balance & T+1 Settlement Breakdown (Rule #24)
      const nextBalance = tPlusOneRes ? tPlusOneRes.totalBalance : prevSnap?.balance ?? 0;
      const nextWithdrawable = tPlusOneRes
        ? tPlusOneRes.withdrawableAmount
        : prevSnap?.withdrawableBalance ?? 0;
      const nextLocked = tPlusOneRes
        ? tPlusOneRes.lockedTodayAmount
        : prevSnap?.lockedTodayBalance ?? 0;
      if (tPlusOneRes) {
        setBalance(nextBalance);
        setWithdrawableBalance(nextWithdrawable);
        setLockedTodayBalance(nextLocked);
      }

      // 2. Completed & Active Jobs directly from Supabase `orders` + `laundry_orders` (no redundant DemoStore.getOrders())
      const completedMap = new Map<string, DemoOrder>();
      const activeMap = new Map<string, DemoOrder>();

      const { data: liveRiderOrders, error: ordErr } = ordersRes;
      if (!ordErr && Array.isArray(liveRiderOrders)) {
        const walletOrderMetaMap = new Map<number, any>();
        const liveOrderIds = liveRiderOrders
          .map((r: any) => Number(r?.id))
          .filter((id: number) => Number.isFinite(id) && id > 0);
        if (liveOrderIds.length > 0) {
          try {
            const { data: metaRows } = await supabase.rpc('fn_get_orders_participant_meta', {
              p_order_ids: liveOrderIds,
            });
            if (Array.isArray(metaRows)) {
              metaRows.forEach((mr: any) => {
                if (mr && mr.order_id != null) {
                  walletOrderMetaMap.set(Number(mr.order_id), mr);
                }
              });
            }
          } catch {}
        }

        for (const row of liveRiderOrders as any[]) {
          if (row.gp_exclusion_reason === 'DUMRI Laundry GP 0% pass-through') continue;
          const meta = walletOrderMetaMap.get(Number(row.id));
          const mappedOrder: DemoOrder = {
            id: Number(row.id),
            order_no: String(row.order_no || `#${row.id}`),
            order_type: (row.service_type || 'food') as any,
            delivery_mode: row.delivery_mode || 'delivery',
            merchant_id: Number(row.merchant_id || 0),
            shop_name:
              meta?.shop_name ||
              (row.service_type === 'ride'
                ? 'บริการเรียกรถ Dumri Ride'
                : row.service_type === 'parcel'
                ? 'ส่งพัสดุด่วน Dumri Express'
                : 'ร้านค้า DUMRI'),
            shop_address: meta?.shop_address || row.pickup_address || '',
            customer_id: Number(row.customer_id || 0),
            customer_name: 'ลูกค้า DUMRI',
            customer_phone: '',
            delivery_address: row.drop_address || 'จุดส่งลูกค้า',
            distance_km: Number(row.distance_km ?? 0),
            subtotal: Number(row.subtotal ?? 0),
            delivery_fee: Number(row.delivery_fee ?? 0),
            rider_payout: Number(row.rider_payout ?? row.delivery_fee ?? 0),
            platform_fee: Number(row.platform_fee ?? 2),
            gp_percent: 0,
            gp_amount: 0,
            merchant_payout: 0,
            total_amount: Number(row.total_amount ?? 0),
            payment_method: (row.payment_method || 'promptpay') as any,
            payment_status: (row.payment_status || 'paid') as any,
            status: row.status,
            rider_id: Number(row.rider_id || riderId),
            items: [],
            placed_at: String(row.placed_at || new Date().toISOString()),
            completed_at: row.delivered_at ? String(row.delivered_at) : undefined,
          };
          if (row.status === 'delivered') {
            completedMap.set(`order_${row.id}`, mappedOrder);
          } else if (['rider_assigned', 'picked_up', 'delivering'].includes(row.status)) {
            activeMap.set(`order_${row.id}`, mappedOrder);
          }
        }
      } else if (prevSnap) {
        prevSnap.completedJobs
          .filter((o) => !String(o.order_no || '').includes('(ซัก-อบ'))
          .forEach((o) => completedMap.set(`order_${o.id}`, o));
        prevSnap.activeJobs
          .filter((o) => !String(o.order_no || '').includes('(ซัก-อบ'))
          .forEach((o) => activeMap.set(`order_${o.id}`, o));
      }

      const { data: liveLaundryRows, error: laundryErr } = laundryRes;
      if (!laundryErr && Array.isArray(liveLaundryRows)) {
        for (const lo of liveLaundryRows as any[]) {
          if (lo.status === 'cancelled') continue;
          const postLeg1Statuses = new Set([
            'received_inspecting_payment',
            'waiting_machine',
            'washing',
            'drying',
            'ready_for_return',
            'returning',
            'returning_to_customer',
            'completed',
            'delivered',
          ]);

          if (Number(lo.leg1_rider_id) === Number(riderId)) {
            const leg1Done =
              ['dropped_at_shop', 'completed', 'delivered'].includes(String(lo.leg1_status || '')) ||
              (postLeg1Statuses.has(String(lo.status || '')) &&
                !['assigned', 'picked_up'].includes(String(lo.leg1_status || '')));
            const leg1Active =
              !leg1Done && ['assigned', 'picked_up'].includes(String(lo.leg1_status || ''));
            const leg1Fee = Number(lo.leg1_delivery_fee ?? 0);
            const leg1Entry: DemoOrder = {
              id: -(Number(lo.id) * 10 + 1),
              order_no: `${lo.order_no || `LND-${lo.id}`} (ซัก-อบ ขา 1)`,
              order_type: 'parcel' as any,
              merchant_id: Number(lo.merchant_id || 0),
              shop_name: `${lo.customer_name || 'ลูกค้า'} → ${lo.shop_name || 'ร้านซัก-อบ'}`,
              shop_address: lo.pickup_address || '',
              customer_id: Number(lo.customer_id || 0),
              customer_name: lo.shop_name || 'ร้านซัก-อบ',
              customer_phone: lo.customer_phone || '',
              delivery_address: lo.shop_address || 'ร้านซัก-อบผ้า',
              distance_km: Number(lo.distance_km ?? 0),
              subtotal: 0,
              delivery_fee: leg1Fee,
              rider_payout: leg1Fee,
              platform_fee: 0,
              gp_percent: 0,
              gp_amount: 0,
              merchant_payout: 0,
              total_amount: leg1Fee,
              payment_method: 'promptpay' as any,
              payment_status: 'paid' as any,
              status: leg1Done ? 'delivered' : 'delivering',
              rider_id: riderId,
              items: [],
              placed_at: String(lo.created_at || new Date().toISOString()),
              completed_at: String(
                lo.leg1_dropped_at || lo.updated_at || lo.created_at || new Date().toISOString()
              ),
            };
            if (leg1Done) {
              completedMap.set(`laundry_leg1_${lo.id}`, leg1Entry);
            } else if (leg1Active) {
              activeMap.set(`laundry_leg1_${lo.id}`, leg1Entry);
            }
          }

          if (Number(lo.leg2_rider_id) === Number(riderId)) {
            const leg2Done =
              ['delivered', 'completed'].includes(String(lo.leg2_status || '')) ||
              ['completed', 'delivered'].includes(String(lo.status || ''));
            const leg2Active =
              !leg2Done &&
              ['assigned', 'picked_up', 'delivering'].includes(String(lo.leg2_status || ''));
            const leg2Fee = Number(lo.leg2_delivery_fee ?? 0);
            const leg2Entry: DemoOrder = {
              id: -(Number(lo.id) * 10 + 2),
              order_no: `${lo.order_no || `LND-${lo.id}`} (ซัก-อบ ขา 2)`,
              order_type: 'parcel' as any,
              merchant_id: Number(lo.merchant_id || 0),
              shop_name: lo.shop_name || 'ร้านซัก-อบผ้า',
              shop_address: lo.shop_address || '',
              customer_id: Number(lo.customer_id || 0),
              customer_name: lo.customer_name || 'ลูกค้า DUMRI',
              customer_phone: lo.customer_phone || '',
              delivery_address: lo.pickup_address || 'บ้านลูกค้า',
              distance_km: Number(lo.distance_km ?? 0),
              subtotal: 0,
              delivery_fee: leg2Fee,
              rider_payout: leg2Fee,
              platform_fee: 0,
              gp_percent: 0,
              gp_amount: 0,
              merchant_payout: 0,
              total_amount: leg2Fee,
              payment_method: 'promptpay' as any,
              payment_status: 'paid' as any,
              status: leg2Done ? 'delivered' : 'delivering',
              rider_id: riderId,
              items: [],
              placed_at: String(lo.created_at || new Date().toISOString()),
              completed_at: String(
                lo.leg2_delivered_at || lo.completed_at || lo.updated_at || lo.created_at || new Date().toISOString()
              ),
            };
            if (leg2Done) {
              completedMap.set(`laundry_leg2_${lo.id}`, leg2Entry);
            } else if (leg2Active) {
              activeMap.set(`laundry_leg2_${lo.id}`, leg2Entry);
            }
          }
        }
      } else if (prevSnap) {
        prevSnap.completedJobs
          .filter((o) => String(o.order_no || '').includes('(ซัก-อบ'))
          .forEach((o, i) => completedMap.set(`laundry_prev_done_${o.id}_${i}`, o));
        prevSnap.activeJobs
          .filter((o) => String(o.order_no || '').includes('(ซัก-อบ'))
          .forEach((o, i) => activeMap.set(`laundry_prev_act_${o.id}_${i}`, o));
      }

      const sortedCompleted = Array.from(completedMap.values()).sort(
        (a, b) =>
          new Date(b.completed_at || b.placed_at).getTime() -
          new Date(a.completed_at || a.placed_at).getTime()
      );
      const nextActiveJobs = Array.from(activeMap.values());
      setCompletedJobs(sortedCompleted);
      setActiveJobs(nextActiveJobs);

      // 3. Withdrawal Requests (lazy slip signing on tap!)
      const nextWithdrawals = wListRes ?? prevSnap?.riderWithdrawals ?? [];
      if (wListRes) {
        setRiderWithdrawals(wListRes);
      }

      // 4. Customer review score
      const nextReview = reviewRes ?? prevSnap?.riderReview ?? { average: 0, count: 0, newCount: 0 };
      if (reviewRes) {
        setRiderReview(reviewRes);
      }

      // 5. Dual-Wallet Credit Balance, Policy, Transactions & Top-Up Requests
      const nextCreditBalance = creditRes ? creditRes.creditBalance || 0 : prevSnap?.creditBalance ?? 0;
      const nextCreditPolicy = creditRes ?? prevSnap?.creditPolicy ?? null;
      const nextCreditTxs = creditRes ? creditRes.transactions || [] : prevSnap?.creditTransactions ?? [];
      const nextTopups = creditRes ? creditRes.topupRequests || [] : prevSnap?.topupRequests ?? [];
      const nextPromptPay = creditRes?.platformPromptPay ?? prevSnap?.platformPromptPay ?? DEFAULT_PLATFORM_PROMPTPAY;
      if (creditRes) {
        setCreditBalance(nextCreditBalance);
        setCreditPolicy(nextCreditPolicy);
        setCreditTransactions(nextCreditTxs);
        setTopupRequests(nextTopups);
        if (creditRes.platformPromptPay) {
          setPlatformPromptPay(creditRes.platformPromptPay);
        }
      }

      // 6. Claim payouts
      const nextClaims = claimsRes ?? prevSnap?.claimPayouts ?? [];
      if (claimsRes) {
        setClaimPayouts(claimsRes);
      }

      // 7. Authoritative Rider Bonus Wallet (`fn_get_my_rider_bonus_wallet`)
      let nextBonusWallet = prevSnap?.bonusWallet ?? null;
      if (!bonusRes?.error && bonusRes?.data) {
        const bRow: any = Array.isArray(bonusRes.data) ? bonusRes.data[0] : bonusRes.data;
        if (bRow) {
          nextBonusWallet = {
            total_earned: Number(bRow.total_earned || 0),
            converted_to_credit: Number(bRow.converted_to_credit || 0),
            paid_monthly: Number(bRow.paid_monthly || 0),
            available_balance: Number(bRow.available_balance || 0),
            qualifying_single_count: Number(bRow.qualifying_single_count || 0),
            unpaired_single_count: Number(bRow.unpaired_single_count || 0),
            multishop_jobs_count: Number(bRow.multishop_jobs_count || 0),
            events: Array.isArray(bRow.events) ? bRow.events : [],
          };
          setBonusWallet(nextBonusWallet);
        }
      }

      riderWalletCache.set(riderId, {
        riderProfileMeta: nextMeta,
        balance: nextBalance,
        withdrawableBalance: nextWithdrawable,
        lockedTodayBalance: nextLocked,
        completedJobs: sortedCompleted,
        activeJobs: nextActiveJobs,
        riderWithdrawals: nextWithdrawals,
        riderReview: nextReview,
        creditBalance: nextCreditBalance,
        creditPolicy: nextCreditPolicy,
        creditTransactions: nextCreditTxs,
        topupRequests: nextTopups,
        claimPayouts: nextClaims,
        platformPromptPay: nextPromptPay,
        bonusWallet: nextBonusWallet,
      });
    } catch (err: any) {
      console.warn('Error loading rider wallet:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Filter completed jobs by period (guard invalid dates cleanly)
  const now = new Date();
  const filteredJobs = completedJobs.filter((job) => {
    const jobDate = new Date(job.completed_at || job.placed_at);
    if (Number.isNaN(jobDate.getTime())) return false;
    if (period === 'today') {
      return jobDate.toDateString() === now.toDateString();
    }
    if (period === 'month') {
      return (
        jobDate.getMonth() === now.getMonth() &&
        jobDate.getFullYear() === now.getFullYear()
      );
    }
    return true;
  });

  // Calculate earnings and cash vs online breakdown
  const deliveryEarnings = filteredJobs.reduce((sum, j) => sum + (j.rider_payout || 0), 0);
  const cashJobs = filteredJobs.filter((j) => j.payment_method === 'cash');
  const cashCollectedTotal = cashJobs.reduce((sum, j) => sum + (j.total_amount || j.rider_payout || 0), 0);
  const promptpayJobs = filteredJobs.filter((j) => j.payment_method !== 'cash');
  const promptpayCredited = promptpayJobs.reduce((sum, j) => sum + (j.rider_payout || 0), 0);

  // Bonus: +1 THB per 2 qualifying single orders (subtotal >= 100 THB) + +1 THB immediately per multi-shop bundle job
  const qualifyingOrders = filteredJobs.filter((j) => (j.subtotal || 0) >= 100).length;
  const periodBonusEstimate = Math.floor(qualifyingOrders / 2);
  const bonusEarnings =
    period === 'all' && bonusWallet
      ? Number(bonusWallet.total_earned || 0)
      : Math.max(periodBonusEstimate, period === 'all' ? 0 : periodBonusEstimate);
  const totalEarnings = deliveryEarnings + bonusEarnings;
  const pendingEarnings = activeJobs.reduce((sum, j) => sum + (j.rider_payout || 0), 0);

  const convertingBonusRef = useRef(false);

  const handleConvertBonusToCredit = async () => {
    if (convertingBonusRef.current || convertingBonus) return;
    const avail = Number(bonusWallet?.available_balance || 0);
    if (avail < 1) {
      showAlert(
        'ยอดโบนัสยังไม่ถึงขั้นต่ำ',
        'ต้องมียอดโบนัสสะสมคงเหลือตั้งแต่ ฿1.00 ขึ้นไปจึงจะโยกเป็นเครดิตรับงานเงินสดได้ครับ'
      );
      return;
    }
    try {
      convertingBonusRef.current = true;
      setConvertingBonus(true);
      const { data, error } = await supabase.rpc('fn_rider_convert_bonus_to_credit', {
        p_amount: null,
      });
      if (error || !data) {
        throw new Error(error?.message || 'ไม่สามารถโยกโบนัสเป็นเครดิตได้');
      }
      const res: any = Array.isArray(data) ? data[0] : data;
      RiderCreditWalletService.invalidateCreditWalletCache(riderId);
      await loadWalletData();
      showAlert(
        '⚡ โยกโบนัสเป็นเครดิตรับงานเงินสดสำเร็จ!',
        `โยกโบนัสสะสม ฿${Number(res?.converted_amount || avail).toFixed(2)} เข้ากระเป๋าเติมเงินรับงานเงินสดเรียบร้อยแล้ว (ค่าธรรมเนียม 0฿)\nยอดเครดิตใหม่: ฿${Number(res?.new_credit_balance || 0).toLocaleString()}`
      );
    } catch (err: any) {
      showAlert('โยกโบนัสไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      convertingBonusRef.current = false;
      setConvertingBonus(false);
    }
  };

  const isWithdrawingRef = useRef(false);

  const handleWithdraw = async () => {
    if (!riderId || isWithdrawingRef.current) return;
    const num = Number(withdrawAmount);
    if (!Number.isFinite(num) || num <= 0) {
      showAlert('จำนวนเงินไม่ถูกต้อง', 'กรุณาระบุจำนวนเงินที่ต้องการถอน');
      return;
    }
    if (num > withdrawableBalance) {
      showAlert(
        'เกินยอดพร้อมถอนก่อนสรุปรายวัน',
        lockedTodayBalance > 0
          ? `ยอดพร้อมถอนขณะนี้คือ ฿${withdrawableBalance.toLocaleString()}\n(ยอดของวันนี้ ฿${lockedTodayBalance.toLocaleString()} จะถอนได้ในวันพรุ่งนี้หลัง 00:00 น.)`
          : `ยอดเงินพร้อมถอนของคุณคือ ฿${withdrawableBalance.toLocaleString()}`
      );
      return;
    }

    const riderPhone = profile?.phone || '';
    const payoutAccount = riderProfileMeta.bankAccount || riderPhone;
    if (!payoutAccount) {
      showAlert('ไม่พบข้อมูลบัญชีรับเงิน', 'กรุณาระบุเบอร์โทรศัพท์หรือบัญชีธนาคารในหน้าโปรไฟล์ไรเดอร์ก่อนแจ้งถอนเงิน');
      return;
    }

    try {
      isWithdrawingRef.current = true;
      setWithdrawing(true);
      const riderName = profile?.full_name || 'ไรเดอร์ DUMRI';
      const newReq = await WithdrawalService.createWithdrawalRequest({
        requester_type: 'rider',
        requester_id: riderId,
        requester_name: riderName,
        requester_phone: riderPhone,
        vehicle_plate: riderProfileMeta.vehiclePlate || '',
        amount: num,
        bank_name: riderProfileMeta.bankName || 'พร้อมเพย์ (PromptPay)',
        account_number: payoutAccount,
        account_holder_name: riderProfileMeta.bankAccountName || riderName,
      });

      const [updatedSummary, updatedList] = await Promise.all([
        WithdrawalService.getWithdrawableSummary('rider', riderId),
        WithdrawalService.getAllRequests(
          {
            requester_type: 'rider',
            requester_id: riderId,
          },
          { signSlips: false }
        ),
      ]);
      setBalance(updatedSummary.totalBalance);
      setWithdrawableBalance(updatedSummary.withdrawableAmount);
      setLockedTodayBalance(updatedSummary.lockedTodayAmount);
      setRiderWithdrawals(updatedList);
      setShowWithdrawModal(false);
      setWithdrawAmount('');
      showAlert(
        'แจ้งถอนเงินสำเร็จ!',
        `ระบบส่งคำขอถอนเงินจำนวน ฿${num.toLocaleString()} ไปยังแอดมินแล้ว (รหัสคำขอ: ${newReq.id})\n\nระบบโอนเงินตามคำขอถอนในยอดก่อนสรุปรายวัน (ยอดของวันนี้จะปลดล็อกให้ถอนได้ในวันพรุ่งนี้หลัง 00:00 น.)`
      );
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err.message);
    } finally {
      isWithdrawingRef.current = false;
      setWithdrawing(false);
    }
  };

  const handlePickTopUpSlip = async () => {
    if (!hasPlatformPromptPay) {
      showAlert(
        'ยังไม่มีบัญชีพร้อมเพย์แพลตฟอร์ม',
        'กรุณากด "โหลดบัญชีพร้อมเพย์แพลตฟอร์มอีกครั้ง" ก่อนแนบสลิปโอนเงินครับ'
      );
      return;
    }
    try {
      const asset = await pickImageWithSourceChoice({
        title: 'แนบสลิปเติมเครดิต',
        allowsEditing: false,
        quality: 0.8,
        base64: true,
      });
      if (asset?.uri) {
        setTopUpSlipUri(asset.uri);
        setTopUpSlipBase64(
          asset.base64
            ? `data:${asset.mimeType || 'image/jpeg'};base64,${asset.base64}`
            : null
        );
      }
    } catch (err: any) {
      showAlert('เลือกรูปสลิปไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    }
  };

  const handleOpenWithdraw = () => {
    if (creditBalance < 0) {
      const debt = Math.abs(creditBalance);
      showAlert(
        '🔒 กรุณาเคลียร์ยอดค้างส่งก่อนถอนเงิน',
        `ขณะนี้คุณมียอดเงินสดค้างส่งคืนระบบ ฿${debt.toLocaleString(undefined, { minimumFractionDigits: 2 })}\n\nกรุณาโอนคืนผ่าน QR พร้อมเพย์ หรือโยกเงินจากกระเป๋ารายได้มาหักกลบให้เป็น ฿0 ก่อนแจ้งถอนเงินครับ`,
        [
          { text: 'ปิด', style: 'cancel' },
          ...(balance > 0
            ? [
                {
                  text: 'โยกจากรายได้ (0฿)',
                  onPress: () => {
                    setTransferAmount(String(Math.min(balance, Math.ceil(debt))));
                    setShowTransferModal(true);
                  },
                },
              ]
            : []),
          {
            text: 'โอนคืนผ่าน QR',
            onPress: () => {
              setTopUpAmount(String(Math.max(1, Math.ceil(debt))));
              setShowTopUpModal(true);
            },
          },
        ]
      );
      return;
    }
    setShowWithdrawModal(true);
  };

  const isSubmittingTopUpRef = useRef(false);
  const isTransferringRef = useRef(false);

  const handleSubmitTopUp = async () => {
    if (!riderId || isSubmittingTopUpRef.current) return;
    const num = Number(topUpAmount);
    const minAmt = creditBalance < 0 ? 1 : 20;
    if (!Number.isFinite(num) || num < minAmt || num > 50000) {
      showAlert(
        'จำนวนเงินไม่ถูกต้อง',
        creditBalance < 0
          ? 'กรุณาระบุยอดโอนคืนตั้งแต่ ฿1 ถึง ฿50,000 บาทครับ'
          : 'กรุณาระบุยอดเติมเครดิตตั้งแต่ ฿20 ถึง ฿50,000 บาทครับ'
      );
      return;
    }
    if (!hasPlatformPromptPay) {
      showAlert(
        'ยังไม่มีบัญชีพร้อมเพย์แพลตฟอร์ม',
        'ไม่สามารถส่งสลิปเติมเงินได้จนกว่าจะโหลดข้อมูลบัญชีพร้อมเพย์แพลตฟอร์มสำเร็จ กรุณากดโหลดใหม่อีกครั้งครับ'
      );
      return;
    }
    if (!topUpSlipUri) {
      showAlert('กรุณาแนบสลิปโอนเงิน', 'กรุณาโอนผ่านพร้อมเพย์ QR และแนบภาพสลิปเพื่อป้องกันการสร้างยอดเงินเท็จครับ');
      return;
    }
    isSubmittingTopUpRef.current = true;
    try {
      setSubmittingTopUp(true);
      const res = await RiderCreditWalletService.submitTopupRequest({
        riderId,
        riderName: profile?.full_name || 'ไรเดอร์ DUMRI',
        riderPhone: profile?.phone || '',
        amount: num,
        slipUri: topUpSlipUri,
        slipBase64: topUpSlipBase64,
        bankTransRef: topUpRefNote.trim(),
      });
      setShowTopUpModal(false);
      setTopUpSlipUri(null);
      setTopUpSlipBase64(null);
      setTopUpRefNote('');
      await loadWalletData();
      if (res.autoVerified) {
        showAlert(
          '✅ ตรวจสลิปอัตโนมัติผ่านแล้ว!',
          `เติมเงินรับงานทันที +฿${num.toLocaleString()} เรียบร้อยแล้ว${
            res.newCreditBalance !== undefined
              ? `\nยอดเงินเติมคงเหลือใหม่: ฿${Number(res.newCreditBalance).toLocaleString()}`
              : ''
          }\n(รหัสอ้างอิง: ${res.request.request_code})`
        );
      } else {
        showAlert(
          'ส่งคำขอเติมเงินสำเร็จ! 💳',
          `รหัสคำขอ: ${res.request.request_code}\nยอดเติม: ฿${num.toLocaleString()}\n\nระบบตรวจสอบสลิปกันซ้ำเรียบร้อยแล้ว และแจ้งเตือนแอดมินเพื่ออนุมัติเติมเข้ากระเป๋าเติมเงินให้ทันทีครับ`
        );
      }
    } catch (err: any) {
      showAlert('ส่งคำขอเติมเงินไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      isSubmittingTopUpRef.current = false;
      setSubmittingTopUp(false);
    }
  };

  const handleTransferEarningsToCredit = async () => {
    if (isTransferringRef.current) return;
    const num = Number(transferAmount);
    if (!Number.isFinite(num) || num <= 0) {
      showAlert('จำนวนเงินไม่ถูกต้อง', 'กรุณาระบุจำนวนเงินที่ต้องการโยกเข้ากระเป๋าเติมเงินรับงาน');
      return;
    }
    if (num > balance) {
      showAlert(
        'ยอดกระเป๋ารายได้ไม่เพียงพอ',
        `กระเป๋ารายได้คงเหลือของคุณคือ ฿${balance.toLocaleString()}`
      );
      return;
    }
    isTransferringRef.current = true;
    try {
      setTransferring(true);
      const res = await RiderCreditWalletService.transferEarningsToCredit(num);
      setShowTransferModal(false);
      setTransferAmount('');
      await loadWalletData();
      showAlert(
        'โยกเงินเข้ากระเป๋าเติมเงินสำเร็จ! ⚡',
        `โยกเงิน ฿${res.transferredAmount.toLocaleString()} จากกระเป๋ารายได้ → กระเป๋าเติมเงินรับงานเรียบร้อยแล้ว (ค่าธรรมเนียม 0฿)\nยอดเงินเติมคงเหลือใหม่: ฿${res.newCreditBalance.toLocaleString()}`
      );
    } catch (err: any) {
      showAlert('โยกเงินไม่สำเร็จ', err?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      isTransferringRef.current = false;
      setTransferring(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Header */}
      <View style={styles.header}>
        <DumriHeaderLogo
          pageTitle="กระเป๋าเงินไรเดอร์"
          pageSubtitle={`${profile?.full_name || 'ไรเดอร์ DUMRI'} (ไรเดอร์)`}
          style={{ flex: 1, minWidth: 0 }}
        />

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <ScreenGuideHelpButton app="rider" topic="rider_wallets" compact />
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => router.push('/(rider)')}
            activeOpacity={0.8}
            accessibilityLabel="กลับหน้าหลักไรเดอร์"
          >
            <WhiteHomeIcon size={18} color="#0F172A" />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              setRefreshing(true);
              loadWalletData();
            }}
            style={styles.refreshBtn}
            activeOpacity={0.8}
            accessibilityLabel="รีเฟรชข้อมูล"
          >
            <WhiteRefreshIcon size={18} color="#0F172A" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadWalletData();
            }}
            tintColor="#FACC15"
          />
        }
      >
        {loading && !riderWalletCache.has(riderId) ? (
          <View
            style={{
              paddingVertical: 64,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
            }}
          >
            <ActivityIndicator size="large" color="#FACC15" />
            <Text style={{ fontSize: 13.5, fontWeight: '700', color: '#475569' }}>
              กำลังโหลดข้อมูลกระเป๋าเงิน...
            </Text>
          </View>
        ) : (
          <>
        {claimPayouts.length > 0 && (
          <View
            style={{
              backgroundColor: '#ECFDF5',
              borderWidth: 1,
              borderColor: '#6EE7B7',
              borderRadius: 12,
              padding: 12,
              marginBottom: 12,
            }}
          >
            <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#065F46' }}>
              🛡️ เงินเคลม/คืนทุนจากระบบ DUMRI (รวมอยู่ในยอดกระเป๋าแล้ว)
            </Text>
            <Text style={{ fontSize: 12, color: '#047857', marginTop: 2 }}>
              ฿
              {claimPayouts
                .reduce(
                  (sum, c) =>
                    sum + (c.rider_delivery_fee_comp || 0) + (c.rider_food_reimbursement || 0),
                  0
                )
                .toLocaleString(undefined, { minimumFractionDigits: 2 })}{' '}
              • {claimPayouts.length} รายการ (ล่าสุด: {claimPayouts[0]?.claim_code})
            </Text>
          </View>
        )}
        {/* Option 1 Debt Alert Banner (when creditBalance < 0) */}
        {creditBalance < 0 && (
          <View
            style={{
              backgroundColor: creditPolicy?.isDebtOverdue ? '#FEF2F2' : '#FFFBEB',
              borderWidth: 1.5,
              borderColor: creditPolicy?.isDebtOverdue ? '#EF4444' : '#F59E0B',
              borderRadius: 14,
              padding: 14,
              marginBottom: 12,
              gap: 8,
            }}
          >
            <Text
              style={{
                fontSize: 13.5,
                fontWeight: '900',
                color: creditPolicy?.isDebtOverdue ? '#991B1B' : '#92400E',
              }}
            >
              {creditPolicy?.isDebtOverdue
                ? `🔒 บัญชีถูกล็อกชั่วคราว — ค้างส่งเงินสด ฿${Math.abs(creditBalance).toLocaleString(undefined, { minimumFractionDigits: 2 })} เกิน ${creditPolicy.lockHours || 24} ชม.`
                : `⚠️ ยอดเงินสดค้างส่งคืนระบบ ฿${Math.abs(creditBalance).toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
            </Text>
            <Text
              style={{
                fontSize: 11.5,
                color: creditPolicy?.isDebtOverdue ? '#7F1D1D' : '#78350F',
                lineHeight: 17,
              }}
            >
              {creditPolicy?.debtOverdueAt
                ? `ครบกำหนดเคลียร์ก่อน ${new Date(creditPolicy.debtOverdueAt).toLocaleString('th-TH', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} น. • `
                : ''}
              งานพร้อมเพย์จะหักกลบยอดนี้ให้อัตโนมัติ หรือโอนคืนผ่าน QR / โยกจากรายได้ได้ทันที (ปลดล็อกเปิดรับงานอัตโนมัติ)
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                style={{
                  flex: 1.1,
                  backgroundColor: creditPolicy?.isDebtOverdue ? '#DC2626' : '#0F172A',
                  paddingVertical: 10,
                  borderRadius: 9,
                  alignItems: 'center',
                }}
                onPress={() => {
                  setTopUpAmount(String(Math.max(1, Math.ceil(Math.abs(creditBalance)))));
                  setShowTopUpModal(true);
                }}
                activeOpacity={0.85}
              >
                <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 12 }}>
                  โอนคืนผ่าน QR (ตรวจออโต้)
                </Text>
              </TouchableOpacity>
              {balance > 0 && (
                <TouchableOpacity
                  style={{
                    flex: 1,
                    backgroundColor: '#FFFFFF',
                    borderWidth: 1,
                    borderColor: '#D97706',
                    paddingVertical: 10,
                    borderRadius: 9,
                    alignItems: 'center',
                  }}
                  onPress={() => {
                    setTransferAmount(String(Math.min(balance, Math.ceil(Math.abs(creditBalance)))));
                    setShowTransferModal(true);
                  }}
                  activeOpacity={0.85}
                >
                  <Text style={{ color: '#92400E', fontWeight: '900', fontSize: 12 }}>
                    โยกจากรายได้มาเคลียร์ (0฿)
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        )}

        {/* DUAL WALLET 1: 100% Prepaid Top-Up Wallet for Cash Orders (Deep Navy) */}
        <View
          style={[
            styles.balanceCard,
            {
              backgroundColor: '#0F172A',
              borderColor: '#1E293B',
              borderTopWidth: 1,
              borderTopColor: '#1E293B',
              marginBottom: 14,
            },
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: '100%', marginBottom: 6 }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#FDE047' }}>
              💳 กระเป๋าเติมเงินรับงานเงินสด (Prepaid)
            </Text>
            <View style={{ backgroundColor: 'rgba(245, 184, 0, 0.16)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99 }}>
              <Text style={{ fontSize: 10.5, fontWeight: '800', color: '#F5B800' }}>
                ไม่มีวงเงินติดลบ
              </Text>
            </View>
          </View>

          <Text style={{ fontSize: 34, fontWeight: '900', color: creditBalance < 0 ? '#FCA5A5' : '#FFFFFF', marginVertical: 4 }}>
            {creditBalance < 0 ? '-' : ''}฿{Math.abs(creditBalance).toLocaleString()}
          </Text>

          <Text style={{ fontSize: 11.5, color: '#CBD5E1', textAlign: 'center', lineHeight: 17, marginBottom: 12 }}>
            งานพร้อมเพย์ใช้ยอด ฿0 รับได้ทันที • งานเงินสดต้องเติมเงินล่วงหน้า (หรือโยกค่ารอบวันนี้ฟรี 0฿)
          </Text>

          <View style={{ flexDirection: 'row', gap: 10, width: '100%' }}>
            <TouchableOpacity
              style={{
                flex: 1.15,
                backgroundColor: '#F5B800',
                paddingVertical: 12,
                borderRadius: 10,
                alignItems: 'center',
              }}
              onPress={() => {
                if (creditBalance < 0) {
                  setTopUpAmount(String(Math.max(1, Math.ceil(Math.abs(creditBalance)))));
                }
                setShowTopUpModal(true);
              }}
              activeOpacity={0.85}
            >
              <Text style={{ color: '#0F172A', fontWeight: '900', fontSize: 13 }} numberOfLines={1}>
                {creditBalance < 0 ? '💳 โอนคืน/เติมเงิน (QR)' : '➕ เติมเงินรับงาน (พร้อมเพย์)'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={{
                flex: 1,
                backgroundColor: '#1E293B',
                borderWidth: 1,
                borderColor: '#475569',
                paddingVertical: 12,
                borderRadius: 10,
                alignItems: 'center',
              }}
              onPress={() => {
                const defaultAmt =
                  creditBalance < 0
                    ? Math.min(balance, Math.ceil(Math.abs(creditBalance)))
                    : Math.min(balance, 300);
                setTransferAmount(defaultAmt > 0 ? String(defaultAmt) : '');
                setShowTransferModal(true);
              }}
              activeOpacity={0.85}
            >
              <Text style={{ color: '#F8FAFC', fontWeight: '800', fontSize: 12.5 }} numberOfLines={1}>
                🔄 โยกจากรายได้ (0฿)
              </Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={{
              width: '100%',
              marginTop: 10,
              borderWidth: 1,
              borderColor: '#38BDF8',
              backgroundColor: 'rgba(14, 165, 233, 0.14)',
              borderRadius: 10,
              paddingVertical: 9,
              paddingHorizontal: 12,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
            onPress={() => router.push('/(rider)/guide?q=เติมเงิน' as any)}
            activeOpacity={0.85}
          >
            <TabIcon name="book" size={14} color="#7DD3FC" />
            <Text style={{ fontSize: 12, fontWeight: '800', color: '#E0F2FE' }}>
              อ่านกฎการเงิน & เติมเงินรับงานเงินสด (Prepaid) →
            </Text>
          </TouchableOpacity>

          {/* Pending / Recent Top-Up Requests Status */}
          {topupRequests.length > 0 && (
            <View style={{ width: '100%', marginTop: 12, backgroundColor: '#1E293B', borderRadius: 10, padding: 10, gap: 6 }}>
              <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#E2E8F0' }}>
                🧾 สถานะคำขอเติมเครดิตล่าสุด ({topupRequests.slice(0, 3).length} รายการ)
              </Text>
              {topupRequests.slice(0, 3).map((req) => (
                <View
                  key={req.id}
                  style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#334155', paddingTop: 6 }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: '#FFFFFF' }}>
                      {req.request_code} • +฿{Number(req.amount).toLocaleString()}
                    </Text>
                    <Text style={{ fontSize: 10.5, color: '#94A3B8' }}>
                      {req.status === 'pending'
                        ? '⏳ รอแอดมินตรวจสลิปอนุมัติ'
                        : req.status === 'approved'
                        ? '✅ อนุมัติเข้าเครดิตแล้ว'
                        : `❌ ปฏิเสธ: ${req.reject_reason || 'สลิปไม่ผ่าน'}`}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() =>
                      void handlePreviewTransferSlip(
                        req.slip_url,
                        '🖼️ หลักฐานสลิปเติมเงินรับงานเงินสด'
                      )
                    }
                    style={{ paddingHorizontal: 8, paddingVertical: 4, backgroundColor: '#334155', borderRadius: 6 }}
                  >
                    <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#FDE047' }}>ดูสลิป</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}
          {/* Credit Wallet Transaction History (Top-Ups, 0฿ Transfers, Cash Settlements) */}
          {creditTransactions.length > 0 && (
            <View style={{ width: '100%', marginTop: 10, backgroundColor: '#1E293B', borderRadius: 10, padding: 10, gap: 6 }}>
              <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#E2E8F0' }}>
                📜 รายการเคลื่อนไหวเครดิตล่าสุด ({creditTransactions.slice(0, 5).length} รายการ)
              </Text>
              {creditTransactions.slice(0, 5).map((tx) => {
                const isPlus = Number(tx.amount) >= 0;
                return (
                  <View
                    key={tx.id}
                    style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#334155', paddingTop: 6, gap: 8 }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#F8FAFC' }} numberOfLines={2}>
                        {tx.description}
                      </Text>
                      <Text style={{ fontSize: 10, color: '#94A3B8' }}>
                        คงเหลือหลังรายการ: ฿{Number(tx.balance_after).toLocaleString()}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 13, fontWeight: '900', color: isPlus ? '#4ADE80' : '#F87171' }}>
                      {isPlus ? '+' : ''}฿{Number(tx.amount).toLocaleString()}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* DUAL WALLET 2: Earnings Wallet (PromptPay Payouts + Bonus + T+1 Withdrawal) */}
        <View style={styles.balanceCard}>
          <Text style={styles.balanceLabel}>💰 กระเป๋ารายได้รอถอน (Earnings Wallet)</Text>
          <RollingCurrencyText amount={balance} prefix="฿" textStyle={styles.balanceAmount} />

          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              backgroundColor: '#F7F7F5',
              borderWidth: 1,
              borderColor: '#ECEAE3',
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 8,
              marginBottom: 10,
              width: '100%',
            }}
          >
            <View>
              <Text style={{ fontSize: 11, color: '#475569' }}>✅ พร้อมถอน (ก่อนสรุปรายวัน)</Text>
              <RollingCurrencyText
                amount={withdrawableBalance}
                prefix="฿"
                textStyle={{ fontSize: 15, fontWeight: '800', color: '#15803D' }}
              />
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={{ fontSize: 11, color: '#475569' }}>⏳ ยอดวันนี้ (ถอนได้พรุ่งนี้)</Text>
              <Text style={{ fontSize: 15, fontWeight: '800', color: '#0F172A' }}>
                ฿{lockedTodayBalance.toLocaleString()}
              </Text>
            </View>
          </View>

          <View style={styles.guaranteeBadge}>
            <Text style={styles.guaranteeText}>
              🛡️ รับค่ารอบเต็ม 100% ทุกงาน • ไรเดอร์ไม่มีหักค่าบริการระบบ (0฿) ทั้งงานเงินสดและพร้อมเพย์
            </Text>
          </View>

          {creditBalance < 0 && (
            <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#DC2626', marginTop: 10, textAlign: 'center' }}>
              🔒 กรุณาเคลียร์ยอดค้างส่ง ฿{Math.abs(creditBalance).toLocaleString(undefined, { minimumFractionDigits: 2 })} ก่อนแจ้งถอนเงินรายได้
            </Text>
          )}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
            <TouchableOpacity
              style={[styles.withdrawBtn, { flex: 1 }, creditBalance < 0 && { opacity: 0.65 }]}
              onPress={handleOpenWithdraw}
              activeOpacity={0.85}
            >
              <Text style={styles.withdrawBtnText} numberOfLines={1}>
                {creditBalance < 0 ? '🔒 เคลียร์ยอดก่อนถอนเงิน' : '💸 แจ้งถอนเงิน (พร้อมเพย์)'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* DUAL WALLET 3: Live Rider Bonus Wallet (Month-End Payout OR Instant Cash-Job Credit Conversion) */}
        <View
          style={[
            styles.balanceCard,
            {
              backgroundColor: '#FFFBEB',
              borderColor: '#F59E0B',
              borderWidth: 1.5,
              borderTopWidth: 1.5,
              borderTopColor: '#F59E0B',
              marginBottom: 14,
            },
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
            <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#92400E' }}>
              🎁 กระเป๋าโบนัสสะสมไรเดอร์ (Bonus Wallet)
            </Text>
            <View
              style={{
                backgroundColor: '#FEF3C7',
                borderWidth: 1,
                borderColor: '#F59E0B',
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 999,
              }}
            >
              <Text style={{ fontSize: 10.5, fontWeight: '800', color: '#92400E' }}>
                สรุปโอนทุกสิ้นเดือน
              </Text>
            </View>
          </View>

          <Text style={{ fontSize: 30, fontWeight: '900', color: '#B45309', marginVertical: 4 }}>
            ฿{Number(bonusWallet?.available_balance ?? 0).toFixed(2)}
          </Text>
          <Text style={{ fontSize: 11.5, color: '#78350F', textAlign: 'center', lineHeight: 17, marginBottom: 10 }}>
            • งานเดี่ยว ≥฿100 ครบทุก 2 งาน รับโบนัส +฿1.00{'\n'}
            • งานพ่วงหลายร้าน (2–5 ร้าน) รับโบนัส +฿1.00 ทันทีทุกงาน!{'\n'}
            เก็บสะสมรอโอนเข้าบัญชีอัตโนมัติทุกสิ้นเดือน หรือกดโยกเป็นเครดิตไว้รับงานเงินสดได้ทันที (ฟรี 0฿)
          </Text>

          <View
            style={{
              width: '100%',
              backgroundColor: '#FFFFFF',
              borderRadius: 10,
              borderWidth: 1,
              borderColor: '#FDE68A',
              padding: 10,
              gap: 6,
              marginBottom: 10,
            }}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 12, color: '#334155', fontWeight: '700' }}>
                ⚡ งานเดี่ยว ≥฿100 (รอบถัดไป):
              </Text>
              <Text style={{ fontSize: 12, color: '#0F172A', fontWeight: '900' }}>
                {bonusWallet?.unpaired_single_count ?? 0}/2 งาน (รวม {bonusWallet?.qualifying_single_count ?? qualifyingOrders} งาน)
              </Text>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 12, color: '#334155', fontWeight: '700' }}>
                🛍️ งานพ่วงหลายร้าน (+฿1 ทันที):
              </Text>
              <Text style={{ fontSize: 12, color: '#15803D', fontWeight: '900' }}>
                {bonusWallet?.multishop_jobs_count ?? 0} งาน
              </Text>
            </View>
            <View style={{ height: 1, backgroundColor: '#FEF3C7', marginVertical: 2 }} />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <Text style={{ fontSize: 11, color: '#475569', fontWeight: '700' }}>
                สะสมรวม: ฿{Number(bonusWallet?.total_earned ?? bonusEarnings).toFixed(2)}
              </Text>
              <Text style={{ fontSize: 11, color: '#0369A1', fontWeight: '700' }}>
                โยกเป็นเครดิตแล้ว: ฿{Number(bonusWallet?.converted_to_credit ?? 0).toFixed(2)}
              </Text>
              <Text style={{ fontSize: 11, color: '#15803D', fontWeight: '700' }}>
                โอนสิ้นเดือนแล้ว: ฿{Number(bonusWallet?.paid_monthly ?? 0).toFixed(2)}
              </Text>
            </View>
          </View>

          <TouchableOpacity
            style={{
              width: '100%',
              backgroundColor:
                Number(bonusWallet?.available_balance ?? 0) >= 1 ? '#0F172A' : '#CBD5E1',
              paddingVertical: 12,
              borderRadius: 10,
              alignItems: 'center',
            }}
            disabled={convertingBonus || Number(bonusWallet?.available_balance ?? 0) < 1}
            onPress={handleConvertBonusToCredit}
            activeOpacity={0.85}
          >
            {convertingBonus ? (
              <ActivityIndicator color="#FACC15" size="small" />
            ) : (
              <Text
                style={{
                  color:
                    Number(bonusWallet?.available_balance ?? 0) >= 1 ? '#FACC15' : '#64748B',
                  fontSize: 12.5,
                  fontWeight: '900',
                }}
              >
                {Number(bonusWallet?.available_balance ?? 0) >= 1
                  ? `⚡ โยกโบนัส ฿${Number(bonusWallet?.available_balance ?? 0).toFixed(2)} → เป็นเครดิตรับงานเงินสดทันที (0฿)`
                  : '⏳ สะสมโบนัสครบ ฿1.00 เพื่อโยกเป็นเครดิตรับงานเงินสด (หรือรอรับโอนสิ้นเดือน)'}
              </Text>
            )}
          </TouchableOpacity>

          {bonusWallet && bonusWallet.events.length > 0 && (
            <View style={{ width: '100%', marginTop: 10, gap: 5 }}>
              <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#92400E' }}>
                📜 ประวัติโบนัสล่าสุด ({Math.min(4, bonusWallet.events.length)} รายการ)
              </Text>
              {bonusWallet.events.slice(0, 4).map((ev) => {
                const plus = Number(ev.amount) > 0;
                return (
                  <View
                    key={`bonus-ev-${ev.id}`}
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      backgroundColor: '#FFFFFF',
                      borderRadius: 8,
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderWidth: 1,
                      borderColor: '#FEF3C7',
                      gap: 8,
                    }}
                  >
                    <Text style={{ flex: 1, fontSize: 11, color: '#334155', fontWeight: '700' }} numberOfLines={2}>
                      {ev.description}
                    </Text>
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '900',
                        color: plus ? '#15803D' : Number(ev.amount) < 0 ? '#0369A1' : '#64748B',
                      }}
                    >
                      {Number(ev.amount) === 0
                        ? '1/2'
                        : `${plus ? '+' : ''}฿${Number(ev.amount).toFixed(2)}`}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* In-Progress Deliveries (Waiting for Completion) */}
        {activeJobs.length > 0 && (
          <View style={styles.pendingCard}>
            <View style={styles.pendingHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TabIcon name="navigation" size={18} color="#854D0E" />
                <Text style={styles.pendingTitle}>
                  งานที่อยู่ระหว่างนำส่ง ({activeJobs.length} งาน)
                </Text>
              </View>
              <Text style={styles.pendingAmount}>รอรับ ฿{pendingEarnings.toLocaleString()}</Text>
            </View>
            <Text style={styles.pendingSubtitle}>
              ⏳ เงินค่ารอบจะเข้ากระเป๋าทันทีที่ส่งมอบอาหารให้ลูกค้าและถ่ายรูปปิดงานครบขั้นตอน
            </Text>
            {activeJobs.map((job) => (
              <View key={job.id} style={styles.pendingJobItem}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.pendingJobNo}>#{job.order_no} • {job.shop_name}</Text>
                  <Text style={styles.pendingJobCust} numberOfLines={1}>
                    ส่ง: {job.customer_name} ({job.distance_km} กม.)
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={styles.pendingJobPayout}>+฿{job.rider_payout}</Text>
                  <Text style={styles.pendingJobStatus}>
                    {job.status === 'delivering' ? 'กำลังนำส่งลูกค้า' : 'กำลังไปรับที่ร้าน'}
                  </Text>
                </View>
              </View>
            ))}
            <TouchableOpacity
              style={styles.goToActiveJobBtn}
              onPress={() => router.push('/(rider)/active-job')}
              activeOpacity={0.8}
            >
              <Text style={styles.goToActiveJobText}>🛵 ไปที่หน้านำทางและปิดงาน →</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Period Selector Tabs */}
        <View style={styles.periodRow}>
          <TouchableOpacity
            style={[styles.periodTab, period === 'today' && styles.periodTabActive]}
            onPress={() => setPeriod('today')}
          >
            <Text style={[styles.periodText, period === 'today' && styles.periodTextActive]}>
              วันนี้
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.periodTab, period === 'month' && styles.periodTabActive]}
            onPress={() => setPeriod('month')}
          >
            <Text style={[styles.periodText, period === 'month' && styles.periodTextActive]}>
              เดือนนี้ ({['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'][now.getMonth()]})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.periodTab, period === 'all' && styles.periodTabActive]}
            onPress={() => setPeriod('all')}
          >
            <Text style={[styles.periodText, period === 'all' && styles.periodTextActive]}>
              ทั้งหมด
            </Text>
          </TouchableOpacity>
        </View>

        {/* Performance Metrics Grid */}
        <View style={styles.statsGrid}>
          {/* Deliveries Count */}
          <View style={styles.statCard}>
            <View style={{ marginBottom: 6 }}>
              <TabIcon name="scooter" size={24} color="#0F172A" />
            </View>
            <Text style={styles.statLabel}>รอบวิ่งส่งสำเร็จ</Text>
            <Text style={styles.statVal}>{filteredJobs.length} รอบ</Text>
            <Text style={styles.statSub}>100% สำเร็จ</Text>
          </View>

          {/* Cash Collected Directly */}
          <View style={styles.statCard}>
            <View style={{ marginBottom: 6 }}>
              <TabIcon name="wallet" size={24} color="#4ADE80" />
            </View>
            <Text style={styles.statLabel}>เงินสดรับตรงลูกค้า</Text>
            <Text style={[styles.statVal, { color: '#4ADE80' }]}>
              ฿{cashCollectedTotal.toLocaleString()}
            </Text>
            <Text style={styles.statSub}>{cashJobs.length} งานรับสดเข้ามือ</Text>
          </View>

          {/* Rider Customer Review Score */}
          <TouchableOpacity
            style={styles.statCard}
            onPress={() => router.push('/(rider)/profile')}
            activeOpacity={0.85}
            accessibilityLabel="รีวิวไรเดอร์"
          >
            <View style={{ marginBottom: 6 }}>
              <TabIcon name="star" size={24} color="#FACC15" fill="#FACC15" />
            </View>
            <Text style={styles.statLabel}>รีวิวไรเดอร์</Text>
            <Text style={[styles.statVal, { color: '#CA8A04' }]}>
              ⭐ {riderReview.count > 0 ? riderReview.average.toFixed(1) : '0.0'}
            </Text>
            <Text style={styles.statSub}>
              {riderReview.count > 0
                ? `จาก ${riderReview.count} รีวิวลูกค้า${riderReview.newCount > 0 ? ` • ใหม่ ${riderReview.newCount}` : ''}`
                : 'ยังไม่มีรีวิวลูกค้า'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Earnings Breakdown Summary Card (Delivery + bonusEarnings + Cash vs T+1) */}
        <View
          style={{
            backgroundColor: '#F8FAFC',
            borderWidth: 1,
            borderColor: '#E2E8F0',
            borderRadius: 14,
            padding: 14,
            marginBottom: 16,
            gap: 6,
          }}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: 13.5, fontWeight: '900', color: '#0F172A' }}>
              📊 สรุปรายได้ตามช่วงเวลา ({period === 'today' ? 'วันนี้' : period === 'month' ? 'เดือนนี้' : 'ทั้งหมด'})
            </Text>
            <Text style={{ fontSize: 15, fontWeight: '900', color: '#15803D' }}>
              รวมสุทธิ ฿{totalEarnings.toLocaleString()}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: 12.5, color: '#334155', fontWeight: '600' }}>
              ค่ารอบวิ่งงานสำเร็จ ({filteredJobs.length} งาน • รับเต็ม 100%)
            </Text>
            <Text style={{ fontSize: 12.5, color: '#0F172A', fontWeight: '800' }}>
              ฿{deliveryEarnings.toLocaleString()}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: 12.5, color: '#334155', fontWeight: '600' }}>
              🎁 โบนัสขยันวิ่งงาน (+฿1 ทุก 2 ออเดอร์ ≥฿100)
            </Text>
            <Text
              style={{
                fontSize: 12.5,
                color: bonusEarnings > 0 ? '#15803D' : '#64748B',
                fontWeight: '800',
              }}
            >
              +฿{bonusEarnings.toLocaleString()}
            </Text>
          </View>
          <View
            style={{
              height: 1,
              backgroundColor: '#E2E8F0',
              marginVertical: 2,
            }}
          />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
            <Text style={{ fontSize: 11.5, color: '#166534', fontWeight: '700' }}>
              💵 รับเงินสดหน้างานแล้ว: {cashJobs.length} งาน (เก็บสด ฿{cashCollectedTotal.toLocaleString()})
            </Text>
            <Text style={{ fontSize: 11.5, color: '#854D0E', fontWeight: '700' }}>
              📲 โอนเข้ากระเป๋ารายได้ T+1: {promptpayJobs.length} งาน (+฿{promptpayCredited.toLocaleString()})
            </Text>
          </View>
        </View>

        {/* Job History List */}
        <View style={styles.historySection}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 14 }}>
            <TabIcon name="orders" size={18} color="#0F172A" style={{ marginRight: 8 }} />
            <Text style={styles.sectionTitle}>
              ประวัติการรับงาน ({filteredJobs.length} งาน)
            </Text>
          </View>

          {filteredJobs.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>ยังไม่มีประวัติการส่งงานในช่วงเวลานี้</Text>
            </View>
          ) : (
            filteredJobs.map((job) => (
              <View
                key={`${job.id < 0 ? 'laundry' : 'order'}_${job.id}_${job.order_no}`}
                style={styles.jobCard}
              >
                <View style={styles.jobTopRow}>
                  <View>
                    <Text style={styles.jobOrderNo}>#{job.order_no}</Text>
                    <Text style={styles.jobTime}>
                      {new Date(job.placed_at).toLocaleDateString('th-TH')}{' '}
                      {new Date(job.placed_at).toLocaleTimeString('th-TH', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      น.
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.payoutBadge,
                      job.payment_method === 'cash' ? styles.payoutBadgeCash : styles.payoutBadgeOnline,
                    ]}
                  >
                    <Text
                      style={[
                        styles.payoutText,
                        job.payment_method === 'cash' ? { color: '#15803D' } : { color: '#854D0E' },
                      ]}
                    >
                      {job.payment_method === 'cash'
                        ? `💵 รับเงินสดหน้างานแล้ว (฿${job.rider_payout})`
                        : `📲 โอนเข้ากระเป๋ารายได้ T+1 (+฿${job.rider_payout})`}
                    </Text>
                  </View>
                </View>

                <View style={styles.jobRouteBox}>
                  <View style={styles.routeItem}>
                    <TabIcon name="shop" size={16} color="#0F172A" style={{ marginRight: 8 }} />
                    <Text style={styles.routeText} numberOfLines={1}>
                      {job.shop_address && job.shop_address !== job.shop_name
                        ? `${job.shop_name} (${job.shop_address})`
                        : job.shop_name}
                    </Text>
                  </View>
                  <View style={styles.routeItem}>
                    <TabIcon name="navigation" size={16} color="#0F172A" style={{ marginRight: 8 }} />
                    <Text style={styles.routeText} numberOfLines={1}>
                      {job.delivery_address}
                    </Text>
                  </View>
                </View>

                <View style={styles.jobMetaRow}>
                  <Text style={styles.metaLabel}>ระยะทาง: {job.distance_km} กม.</Text>
                  <Text style={styles.metaLabel}>
                    {job.payment_method === 'cash'
                      ? `💵 รับเงินสดหน้างานแล้ว (เก็บสด ฿${job.total_amount || job.rider_payout} • ค่ารอบเต็ม ฿${job.rider_payout})`
                      : `📲 โอนเข้ากระเป๋ารายได้ T+1 (+฿${job.rider_payout})`}
                  </Text>
                  <Text style={[styles.metaLabel, { color: '#15803D', fontWeight: '800' }]}>
                    สถานะ: ส่งสำเร็จ
                  </Text>
                </View>
              </View>
            ))
          )}
        </View>

        {/* Withdrawal Requests Section (On-demand payout) */}
        <View style={styles.historySection}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 18 }}>💸</Text>
              <Text style={styles.sectionTitle}>รายการแจ้งถอนเงิน (โอนตามยอด)</Text>
            </View>
            <View style={styles.onDemandPill}>
              <Text style={styles.onDemandPillText}>ไม่ใช้การโอนตามรอบ</Text>
            </View>
          </View>

          {riderWithdrawals.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>ยังไม่มีรายการแจ้งถอนเงิน</Text>
              <Text style={[styles.emptyText, { fontSize: 11, color: '#71717A', marginTop: 4 }]}>
                เมื่อคุณกดแจ้งถอนเงิน รายการจะแสดงที่นี่และแจ้งเตือนแอดมินเพื่อทำการโอนทันที
              </Text>
            </View>
          ) : (
            riderWithdrawals.map((req) => (
              <View key={req.id} style={styles.withdrawalCard}>
                <View style={styles.withdrawalCardTop}>
                  <View>
                    <Text style={styles.withdrawalIdText}>รหัสคำขอ: {req.id}</Text>
                    <Text style={styles.withdrawalDateText}>
                      {new Date(req.created_at).toLocaleDateString('th-TH')}{' '}
                      {new Date(req.created_at).toLocaleTimeString('th-TH', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      น.
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.riderStatusBadge,
                      req.status === 'pending'
                        ? styles.riderStatusPending
                        : req.status === 'completed'
                        ? styles.riderStatusCompleted
                        : styles.riderStatusRejected,
                    ]}
                  >
                    <Text
                      style={[
                        styles.riderStatusBadgeText,
                        req.status === 'pending'
                          ? styles.riderStatusTextPending
                          : req.status === 'completed'
                          ? styles.riderStatusTextCompleted
                          : styles.riderStatusTextRejected,
                      ]}
                    >
                      {req.status === 'pending'
                        ? '⏳ รอแอดมินโอนเงิน'
                        : req.status === 'completed'
                        ? '✅ โอนเงินแล้ว'
                        : '❌ ปฏิเสธคำขอ'}
                    </Text>
                  </View>
                </View>

                <View style={styles.withdrawalCardBody}>
                  <Text style={styles.withdrawalAmtText}>฿{req.amount.toLocaleString()}</Text>
                  <Text style={styles.withdrawalAccountText}>
                    เข้า: {req.bank_name} ({req.account_number})
                  </Text>
                </View>

                {req.status === 'completed' && (
                  <View style={styles.completedRefBanner}>
                    <Text style={styles.completedRefBannerText}>
                      🧾 รหัสอ้างอิง: {req.transfer_ref || 'TRF-SUCCESS'}
                    </Text>
                    {req.sender_bank_name && (
                      <Text style={[styles.completedRefNoteText, { color: '#93C5FD' }]}>
                        โอนจากบัญชีเจ้าของระบบ: {req.sender_bank_name} {req.sender_account_number || ''}
                      </Text>
                    )}
                    {req.admin_note && (
                      <Text style={styles.completedRefNoteText}>{req.admin_note}</Text>
                    )}
                    {req.transfer_slip_url && (
                      <TouchableOpacity
                        style={styles.riderSlipThumbRow}
                        onPress={() => void handlePreviewTransferSlip(req.transfer_slip_url)}
                        activeOpacity={0.8}
                      >
                        {/^https?:\/\//i.test(req.transfer_slip_url) ? (
                          <Image
                            source={{ uri: req.transfer_slip_url }}
                            style={styles.riderSlipThumbImg}
                          />
                        ) : (
                          <View
                            style={[
                              styles.riderSlipThumbImg,
                              { alignItems: 'center', justifyContent: 'center' },
                            ]}
                          >
                            <Text style={{ fontSize: 16 }}>🧾</Text>
                          </View>
                        )}
                        <Text style={styles.riderSlipThumbLabel}>🖼️ ดูภาพสลิปโอนเงินจาก Super Admin ↗</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}

                {req.status === 'rejected' && (
                  <View style={styles.rejectedBanner}>
                    <Text style={styles.rejectedBannerText}>
                      ⚠️ เหตุผล: {req.reject_reason || 'ข้อมูลไม่ถูกต้อง คืนเงินเข้ากระเป๋าแล้ว'}
                    </Text>
                  </View>
                )}
              </View>
            ))
          )}
        </View>

        {/* Logout Section */}
        <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
          <Text style={styles.logoutText}>ออกจากระบบ</Text>
        </TouchableOpacity>
          </>
        )}
      </ScrollView>

      {/* Withdrawal Modal */}
      <Modal
        visible={showWithdrawModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!withdrawing) setShowWithdrawModal(false);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>แจ้งถอนเงินเข้าบัญชี (กฎสรุปรายวัน T+1)</Text>
            <Text style={styles.modalSub}>
              แจ้งถอนได้ตลอดเวลาในยอดก่อนสรุปรายวัน (ยอดของวันนี้จะปลดล็อกให้ถอนได้ในวันพรุ่งนี้หลัง 00:00 น.)
            </Text>

            <View style={styles.bankAccountCard}>
              <Text style={styles.bankName}>{riderProfileMeta.bankName || 'พร้อมเพย์ (PromptPay)'}</Text>
              <Text style={styles.bankNo}>
                {riderProfileMeta.bankAccount || profile?.phone || 'ยังไม่ระบุบัญชีรับเงิน'} • {riderProfileMeta.bankAccountName || profile?.full_name || 'ไรเดอร์ DUMRI'}
              </Text>
              <Text style={styles.bankLimit}>
                ยอดพร้อมถอนสูงสุดขณะนี้: ฿{withdrawableBalance.toLocaleString()}
                {lockedTodayBalance > 0 ? ` (รอสรุปวันนี้ ฿${lockedTodayBalance.toLocaleString()})` : ''}
              </Text>
            </View>

            <Text style={styles.inputLabel}>ระบุจำนวนเงินที่ต้องการถอน (บาท)</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="เช่น 500"
              placeholderTextColor="#71717A"
              keyboardType="number-pad"
              value={withdrawAmount}
              onChangeText={setWithdrawAmount}
              autoFocus
            />

            <View style={styles.quickAmountRow}>
              {[300, 500, 1000, withdrawableBalance].map((amt, idx) => (
                <TouchableOpacity
                  key={idx}
                  style={styles.quickAmtBtn}
                  onPress={() => setWithdrawAmount(String(amt))}
                >
                  <Text style={styles.quickAmtText}>
                    {idx === 3 ? 'ทั้งหมด' : `฿${amt}`}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setShowWithdrawModal(false)}
                disabled={withdrawing}
              >
                <Text style={styles.modalCancelText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalConfirmBtn}
                onPress={handleWithdraw}
                disabled={withdrawing}
              >
                {withdrawing ? (
                  <ActivityIndicator color="#000000" size="small" />
                ) : (
                  <Text style={styles.modalConfirmText}>ยืนยันส่งคำขอถอนเงิน</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Top-Up Credit Wallet Modal (PromptPay QR + Slip Upload + Anti-Duplicate Hash) */}
      <Modal
        visible={showTopUpModal}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!submittingTopUp) setShowTopUpModal(false);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { maxHeight: '92%', paddingBottom: sheetBottomPad }]}>
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <Text style={styles.modalTitle}>➕ เติมเงินรับงานเงินสด</Text>
              <Text style={styles.modalSubtitle}>
                สแกนพร้อมเพย์ QR แล้วแนบสลิป (ตรวจอัตโนมัติ)
              </Text>

              <Text style={styles.inputLabel}>
                {creditBalance < 0
                  ? 'ยอดโอนคืน / เติมเงิน (฿1 – ฿50,000)'
                  : 'ยอดเติมเงิน (฿20 – ฿50,000)'}
              </Text>
              <TextInput
                style={styles.modalInput}
                placeholder="เช่น 300"
                placeholderTextColor="#71717A"
                keyboardType="number-pad"
                value={topUpAmount}
                onChangeText={setTopUpAmount}
              />

              <View style={styles.quickAmountRow}>
                {(creditBalance < 0
                  ? [Math.max(1, Math.ceil(Math.abs(creditBalance))), 100, 300, 500]
                  : [100, 300, 500, 1000]
                ).map((amt, idx) => (
                  <TouchableOpacity
                    key={`${amt}-${idx}`}
                    style={[
                      styles.quickAmtBtn,
                      Number(topUpAmount) === amt && { backgroundColor: '#FACC15', borderColor: '#CA8A04' },
                    ]}
                    onPress={() => setTopUpAmount(String(amt))}
                  >
                    <Text
                      style={[
                        styles.quickAmtText,
                        Number(topUpAmount) === amt && { color: '#0F172A', fontWeight: '900' },
                      ]}
                    >
                      {creditBalance < 0 && idx === 0 ? `เคลียร์ ฿${amt}` : `฿${amt}`}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {Number(topUpAmount) >= (creditBalance < 0 ? 1 : 20) && (
                <View style={{ marginVertical: 10 }}>
                  {hasPlatformPromptPay ? (
                    <PromptPayQRCodeCard
                      amount={Number(topUpAmount)}
                      promptpayId={platformPromptPay.promptPayId}
                      recipientName={platformPromptPay.accountName}
                      bankName={platformPromptPay.bankName}
                      orderNo={`TOPUP-RIDER-${riderId}`}
                      showSaveButton={true}
                    />
                  ) : (
                    <View
                      style={{
                        backgroundColor: '#FEF2F2',
                        borderWidth: 1,
                        borderColor: '#FCA5A5',
                        borderRadius: 12,
                        padding: 14,
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: '800',
                          color: '#991B1B',
                          textAlign: 'center',
                        }}
                      >
                        กำลังโหลดหรือยังไม่พบบัญชีพร้อมเพย์แพลตฟอร์ม
                      </Text>
                      <Text
                        style={{
                          fontSize: 12,
                          color: '#7F1D1D',
                          textAlign: 'center',
                          lineHeight: 18,
                        }}
                      >
                        เพื่อความปลอดภัยของยอดโอน ระบบจะแสดง QR และเปิดให้แนบสลิปเมื่อโหลดบัญชีกลางจากเซิร์ฟเวอร์สำเร็จเท่านั้น
                      </Text>
                      <TouchableOpacity
                        style={{
                          backgroundColor: '#FACC15',
                          borderRadius: 10,
                          paddingHorizontal: 14,
                          paddingVertical: 10,
                        }}
                        onPress={() => void loadWalletData()}
                        activeOpacity={0.85}
                      >
                        <Text style={{ fontSize: 12.5, fontWeight: '900', color: '#0F172A' }}>
                          โหลดบัญชีพร้อมเพย์แพลตฟอร์มอีกครั้ง
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              )}

              <Text style={styles.inputLabel}>แนบภาพสลิปโอนเงิน (บังคับ)</Text>
              <TouchableOpacity
                style={{
                  borderWidth: 1.5,
                  borderStyle: 'dashed',
                  borderColor: !hasPlatformPromptPay
                    ? '#CBD5E1'
                    : topUpSlipUri
                    ? '#16A34A'
                    : '#94A3B8',
                  backgroundColor: !hasPlatformPromptPay
                    ? '#F1F5F9'
                    : topUpSlipUri
                    ? '#F0FDF4'
                    : '#F8FAFC',
                  borderRadius: 12,
                  padding: 14,
                  alignItems: 'center',
                  marginBottom: 10,
                  opacity: hasPlatformPromptPay ? 1 : 0.6,
                }}
                onPress={handlePickTopUpSlip}
                disabled={!hasPlatformPromptPay || submittingTopUp}
                activeOpacity={0.8}
              >
                {topUpSlipUri ? (
                  <>
                    <Image
                      source={{ uri: topUpSlipUri }}
                      style={{ width: 150, height: 180, borderRadius: 8, marginBottom: 8 }}
                      resizeMode="contain"
                    />
                    <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#15803D' }}>
                      ✅ แนบสลิปแล้ว (แตะเพื่อเปลี่ยนภาพ)
                    </Text>
                  </>
                ) : (
                  <Text style={{ fontSize: 13, fontWeight: '800', color: '#1E293B' }}>
                    {hasPlatformPromptPay
                      ? '📷 แตะเพื่ออัปโหลดรูปสลิปโอนเงินพร้อมเพย์'
                      : '🔒 รอโหลดบัญชีพร้อมเพย์แพลตฟอร์มก่อนแนบสลิป'}
                  </Text>
                )}
              </TouchableOpacity>

              <Text style={styles.inputLabel}>เลขที่อ้างอิงสลิป / หมายเหตุ (ไม่บังคับ)</Text>
              <TextInput
                style={styles.modalInput}
                placeholder="เช่น เวลาโอน หรือเลขที่รายการ 6 หลักท้าย"
                placeholderTextColor="#71717A"
                value={topUpRefNote}
                onChangeText={setTopUpRefNote}
              />

              <View style={styles.modalBtnRow}>
                <TouchableOpacity
                  style={styles.modalCancelBtn}
                  onPress={() => setShowTopUpModal(false)}
                  disabled={submittingTopUp}
                >
                  <Text style={styles.modalCancelText}>ยกเลิก</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.modalConfirmBtn,
                    (!hasPlatformPromptPay || !topUpSlipUri || submittingTopUp) && { opacity: 0.55 },
                  ]}
                  onPress={handleSubmitTopUp}
                  disabled={!hasPlatformPromptPay || !topUpSlipUri || submittingTopUp}
                >
                  {submittingTopUp ? (
                    <ActivityIndicator color="#000000" size="small" />
                  ) : (
                    <Text style={styles.modalConfirmText}>ส่งสลิปเติมเงิน</Text>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Instant 0฿ Earnings -> Credit Transfer Modal */}
      <Modal
        visible={showTransferModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!transferring) setShowTransferModal(false);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>🔄 โยกเงินจากรายได้ → กระเป๋าเติมเงินรับงาน</Text>
            <Text style={styles.modalSubtitle}>
              โอนย้ายทันที ฟรีค่าธรรมเนียม 0฿ ใช้รับงานเงินสดได้ทันที (ยอดพร้อมโยกทันที รวมค่ารอบวันนี้: ฿{balance.toLocaleString()})
            </Text>

            <Text style={styles.inputLabel}>จำนวนเงินที่ต้องการโยก (บาท)</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="เช่น 200"
              placeholderTextColor="#71717A"
              keyboardType="number-pad"
              value={transferAmount}
              onChangeText={setTransferAmount}
            />

            <View style={styles.quickAmountRow}>
              {[100, 200, 500, balance].map((amt, i) => (
                <TouchableOpacity
                  key={i}
                  style={styles.quickAmtBtn}
                  onPress={() => setTransferAmount(String(amt))}
                >
                  <Text style={styles.quickAmtText}>
                    {i === 3 ? 'ทั้งหมด' : `฿${amt}`}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setShowTransferModal(false)}
                disabled={transferring}
              >
                <Text style={styles.modalCancelText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalConfirmBtn}
                onPress={handleTransferEarningsToCredit}
                disabled={transferring || balance <= 0}
              >
                {transferring ? (
                  <ActivityIndicator color="#000000" size="small" />
                ) : (
                  <Text style={styles.modalConfirmText}>ยืนยันโยกเงิน (0฿)</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Slip Proof Fullscreen Viewer Modal */}
      <Modal
        visible={previewSlipModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setPreviewSlipModalVisible(false);
          setPreviewSlipUrl(null);
          setResolvingSlip(false);
        }}
      >
        <View style={styles.riderSlipModalOverlay}>
          <View style={styles.riderSlipModalCard}>
            <Text style={styles.riderSlipModalTitle}>{previewSlipTitle}</Text>
            {resolvingSlip ? (
              <View
                style={[
                  styles.riderSlipModalImage,
                  { alignItems: 'center', justifyContent: 'center', gap: 8 },
                ]}
              >
                <ActivityIndicator size="large" color="#FACC15" />
                <Text style={{ fontSize: 12.5, color: '#475569', fontWeight: '700' }}>
                  กำลังเปิดภาพสลิป...
                </Text>
              </View>
            ) : previewSlipUrl ? (
              <Image
                source={{ uri: previewSlipUrl }}
                style={styles.riderSlipModalImage}
                resizeMode="contain"
              />
            ) : null}
            <TouchableOpacity
              style={styles.riderSlipModalCloseBtn}
              onPress={() => {
                setPreviewSlipModalVisible(false);
                setPreviewSlipUrl(null);
                setResolvingSlip(false);
              }}
            >
              <Text style={styles.riderSlipModalCloseText}>ปิดภาพสลิป</Text>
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
    backgroundColor: '#F6F5F0',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  logoBadge: {
    width: 38,
    height: 38,
    borderRadius: 8,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  logoText: {
    color: '#000000',
    fontSize: 22,
    fontWeight: '900',
  },
  headerTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '900',
  },
  riderSub: {
    color: '#64748B',
    fontSize: 12,
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    flex: 1,
    backgroundColor: '#F6F5F0',
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  balanceCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    borderTopWidth: 3,
    borderTopColor: '#F5B800',
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    marginBottom: 16,
  },
  balanceLabel: {
    fontSize: 14,
    color: '#0F172A',
    fontWeight: '700',
    marginBottom: 6,
  },
  balanceAmount: {
    fontSize: 38,
    fontWeight: '900',
    color: '#16A34A',
    letterSpacing: 1,
    marginBottom: 10,
  },
  guaranteeBadge: {
    backgroundColor: '#FFF8E1',
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 100,
    borderWidth: 1,
    borderColor: '#F5D35C',
    marginBottom: 16,
  },
  guaranteeText: {
    color: '#9A6B00',
    fontSize: 13,
    fontWeight: '800',
  },
  withdrawBtn: {
    height: 50,
    backgroundColor: '#F5B800',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  withdrawBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  topUpBtn: {
    height: 50,
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    paddingHorizontal: 8,
  },
  topUpBtnText: {
    color: '#0F172A',
    fontSize: 13.5,
    fontWeight: '800',
  },
  payoutBadgeCash: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  payoutBadgeOnline: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  periodRow: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    padding: 4,
    marginBottom: 16,
  },
  periodTab: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 8,
  },
  periodTabActive: {
    backgroundColor: '#FACC15',
  },
  periodText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#64748B',
  },
  periodTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  statsGrid: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 20,
  },
  statCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
    alignItems: 'center',
  },
  statIcon: {
    fontSize: 26,
    marginBottom: 6,
  },
  statLabel: {
    fontSize: 13,
    color: '#334155',
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 6,
  },
  statVal: {
    fontSize: 20,
    fontWeight: '900',
    color: '#0F172A',
    marginBottom: 4,
  },
  statSub: {
    fontSize: 12,
    color: '#475569',
    fontWeight: '600',
  },
  historySection: {
    marginTop: 4,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 0,
  },
  emptyBox: {
    padding: 28,
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
  },
  emptyText: {
    color: '#64748B',
    fontSize: 14,
    fontWeight: '600',
  },
  jobCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
  },
  jobTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  jobOrderNo: {
    fontSize: 16,
    fontWeight: '800',
    color: '#B45309',
  },
  jobTime: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 3,
    fontWeight: '500',
  },
  payoutBadge: {
    backgroundColor: '#F0FDF4',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  payoutText: {
    color: '#16A34A',
    fontSize: 12.5,
    fontWeight: '900',
  },
  jobRouteBox: {
    backgroundColor: '#F8FAFC',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
    marginBottom: 12,
  },
  routeItem: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  routeIcon: {
    fontSize: 16,
    marginRight: 8,
  },
  routeText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
    flex: 1,
  },
  jobMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  metaLabel: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '600',
    flexShrink: 1,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 18,
    padding: 20,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 4,
  },
  modalSub: {
    fontSize: 12,
    color: '#64748B',
    marginBottom: 14,
  },
  modalSubtitle: {
    fontSize: 12.5,
    color: '#475569',
    lineHeight: 18,
    marginBottom: 12,
  },
  bankAccountCard: {
    backgroundColor: '#F8FAFC',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 14,
    gap: 3,
  },
  bankName: {
    fontSize: 13,
    fontWeight: '800',
    color: '#16A34A',
  },
  bankNo: {
    fontSize: 12,
    color: '#64748B',
  },
  bankLimit: {
    fontSize: 11,
    color: '#B45309',
    marginTop: 2,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
  },
  modalInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 12,
    color: '#0F172A',
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 12,
  },
  quickAmountRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 18,
  },
  quickAmtBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  quickAmtText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  modalBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  modalCancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: {
    color: '#64748B',
    fontWeight: '700',
    fontSize: 14,
  },
  modalConfirmBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalConfirmText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 14,
  },
  logoutButton: {
    marginTop: 24,
    marginBottom: 20,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutText: {
    color: '#EF4444',
    fontSize: 15,
    fontWeight: '800',
  },
  onDemandPill: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  onDemandPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#854D0E',
  },
  withdrawalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginBottom: 10,
  },
  withdrawalCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  withdrawalIdText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
  },
  withdrawalDateText: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 2,
  },
  riderStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  riderStatusPending: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  riderStatusCompleted: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  riderStatusRejected: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  riderStatusBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  riderStatusTextPending: {
    color: '#854D0E',
  },
  riderStatusTextCompleted: {
    color: '#16A34A',
  },
  riderStatusTextRejected: {
    color: '#EF4444',
  },
  withdrawalCardBody: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  withdrawalAmtText: {
    fontSize: 18,
    fontWeight: '900',
    color: '#0F172A',
    flexShrink: 0,
  },
  withdrawalAccountText: {
    fontSize: 11,
    color: '#64748B',
    flex: 1,
    flexShrink: 1,
    marginLeft: 8,
    textAlign: 'right',
  },
  completedRefBanner: {
    marginTop: 8,
    backgroundColor: '#F0FDF4',
    borderRadius: 6,
    padding: 8,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  completedRefBannerText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#16A34A',
  },
  completedRefNoteText: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 2,
  },
  rejectedBanner: {
    marginTop: 8,
    backgroundColor: '#FEF2F2',
    borderRadius: 6,
    padding: 8,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  rejectedBannerText: {
    fontSize: 11,
    color: '#EF4444',
    fontWeight: '700',
  },
  riderSlipThumbRow: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 8,
    padding: 6,
  },
  riderSlipThumbImg: {
    width: 34,
    height: 34,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
  },
  riderSlipThumbLabel: {
    color: '#16A34A',
    fontSize: 11,
    fontWeight: '700',
    flex: 1,
  },
  riderSlipModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  riderSlipModalCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    gap: 12,
  },
  riderSlipModalTitle: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  riderSlipModalImage: {
    width: '100%',
    height: 320,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
  },
  riderSlipModalCloseBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  riderSlipModalCloseText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 13,
  },

  heroMiniSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 14,
  },
  heroMiniSummaryItem: {
    alignItems: 'center',
    flex: 1,
  },
  heroMiniSummaryDivider: {
    width: 1,
    height: 24,
    backgroundColor: '#E2E8F0',
  },
  heroMiniSummaryLabel: {
    color: '#64748B',
    fontSize: 11,
    marginBottom: 2,
  },
  heroMiniSummaryVal: {
    color: '#16A34A',
    fontSize: 13,
    fontWeight: '800',
  },

  pendingCard: {
    backgroundColor: '#FEF9C3',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#FACC15',
    padding: 16,
    marginBottom: 20,
    gap: 10,
  },
  pendingHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  pendingTitle: {
    color: '#854D0E',
    fontSize: 15,
    fontWeight: '800',
  },
  pendingAmount: {
    color: '#854D0E',
    fontSize: 15,
    fontWeight: '800',
  },
  pendingSubtitle: {
    color: '#713F12',
    fontSize: 12,
    marginBottom: 4,
  },
  pendingJobItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FEF08A',
    borderRadius: 10,
    padding: 10,
  },
  pendingJobNo: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  pendingJobCust: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 2,
  },
  pendingJobPayout: {
    color: '#16A34A',
    fontSize: 13,
    fontWeight: '800',
  },
  pendingJobStatus: {
    color: '#B45309',
    fontSize: 10,
    marginTop: 2,
  },
  goToActiveJobBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    marginTop: 4,
  },
  goToActiveJobText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '800',
  },
});
