import React, { useEffect, useState, useRef, useMemo } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  SafeAreaView,
  Platform,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  Modal,
  Alert,
  Linking,
} from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';
import { DemoStore } from '../../src/services/demoStore';
import { FleetService, FleetRider, FleetShop, DispatchMessage } from '../../src/services/fleetService';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { TabIcon } from '../../src/components/TabIcon';
import { showAlert } from '../../src/utils/alert';
import {
  MerchantBreakdownService,
  ShopBreakdown,
} from '../../src/services/merchantBreakdownService';
import {
  MonthlyAnalyticsService,
  MonthData,
  AnnualAnalyticsSummary,
} from '../../src/services/monthlyAnalyticsService';
import {
  WithdrawalService,
  WithdrawalRequest,
  WithdrawalStatus,
  WithdrawalRequesterType,
} from '../../src/services/withdrawalService';
import { MerchantRegistrationService } from '../../src/services/merchantRegistrationService';
import { RiderRegistrationService } from '../../src/services/riderRegistrationService';
import { MerchantProfileService } from '../../src/services/merchantProfileService';
import { RiderProfileService } from '../../src/services/riderProfileService';

export default function AdminDashboardScreen() {
  const router = useRouter();
  const { signOut } = useAuth();
  const scrollRef = useRef<ScrollView>(null);
  const modalScrollRef = useRef<ScrollView>(null);
  const [latestPendingMerchant, setLatestPendingMerchant] = useState<any | null>(null);
  const [latestPendingRider, setLatestPendingRider] = useState<any | null>(null);
  const [latestPendingMerchantEdit, setLatestPendingMerchantEdit] = useState<any | null>(null);
  const [latestPendingRiderEdit, setLatestPendingRiderEdit] = useState<any | null>(null);
  const [pendingMerchantsCount, setPendingMerchantsCount] = useState<number>(0);
  const [pendingRidersCount, setPendingRidersCount] = useState<number>(0);
  const [pendingMerchantEditsCount, setPendingMerchantEditsCount] = useState<number>(0);
  const [pendingRiderEditsCount, setPendingRiderEditsCount] = useState<number>(0);
  const [stats, setStats] = useState({
    today_orders: 0,
    today_gmv: 0,
    today_revenue: 0,
    month_orders: 0,
    month_gmv: 0,
    month_revenue: 0,
    year_orders: 0,
    year_gmv: 0,
    year_gross_revenue: 0,
    year_tax: 0,
    year_net: 0,
    online_riders: 8,
    open_merchants: 5,
    pending_approvals: 0,
    problem_orders: 0,
    unpaid_slips: 0,
  });
  const [recentOrders, setRecentOrders] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Fleet & Google Maps state
  const [riders, setRiders] = useState<FleetRider[]>([]);
  const [shops, setShops] = useState<FleetShop[]>([]);
  const [showMapModal, setShowMapModal] = useState(false);
  const [mapTab, setMapTab] = useState<'all' | 'riders' | 'shops'>('riders');
  const [mapViewMode, setMapViewMode] = useState<'multi' | 'single'>('multi');
  const [selectedRider, setSelectedRider] = useState<FleetRider | null>(null);
  const [selectedShop, setSelectedShop] = useState<FleetShop | null>(null);
  const [focusTarget, setFocusTarget] = useState<{
    type: 'rider' | 'shop';
    id: number;
    zoom?: number;
  } | null>(null);

  // Set Location modal state
  const [showSetLocModal, setShowSetLocModal] = useState(false);
  const [targetType, setTargetType] = useState<'rider' | 'shop'>('rider');
  const [targetItem, setTargetItem] = useState<FleetRider | FleetShop | null>(null);
  const [customLat, setCustomLat] = useState('16.1914');
  const [customLng, setCustomLng] = useState('103.2893');
  const [customLocName, setCustomLocName] = useState('');
  const [savingLoc, setSavingLoc] = useState(false);

  // Dispatch messenger state
  const [showMessageModal, setShowMessageModal] = useState(false);
  const [messageText, setMessageText] = useState('');
  const [sendingMessage, setSendingMessage] = useState(false);
  const [riderMessages, setRiderMessages] = useState<DispatchMessage[]>([]);

  // Merchant Orders & GP Breakdown state
  const [showBreakdownModal, setShowBreakdownModal] = useState(false);
  const [breakdownData, setBreakdownData] = useState<ShopBreakdown[]>([]);
  const [breakdownFilter, setBreakdownFilter] = useState<'all' | 'gmv' | 'gp' | 'orders'>('all');
  const [breakdownSearch, setBreakdownSearch] = useState('');
  const [expandedShopIds, setExpandedShopIds] = useState<Record<number, boolean>>({ 1: true });

  // Monthly & 1-Year Historical Analytics state
  const [showMonthlyModal, setShowMonthlyModal] = useState(false);
  const [annualSummary, setAnnualSummary] = useState<AnnualAnalyticsSummary | null>(null);
  const [selectedMonthId, setSelectedMonthId] = useState<string>('2026-11');

  // Withdrawal & Payout Management state (On-demand payout, no periodic batching)
  const [showWithdrawalModal, setShowWithdrawalModal] = useState(false);
  const [withdrawalList, setWithdrawalList] = useState<WithdrawalRequest[]>([]);
  const [pendingWithdrawalSummary, setPendingWithdrawalSummary] = useState({
    count: 2,
    totalAmount: 1700,
    riderCount: 1,
    merchantCount: 1,
  });
  const [withdrawalStatusFilter, setWithdrawalStatusFilter] = useState<'all' | 'pending' | 'completed' | 'rejected'>('pending');
  const [withdrawalTypeFilter, setWithdrawalTypeFilter] = useState<'all' | 'rider' | 'merchant'>('all');
  const [selectedWithdrawal, setSelectedWithdrawal] = useState<WithdrawalRequest | null>(null);
  const [showTransferConfirmModal, setShowTransferConfirmModal] = useState(false);
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [transferRefInput, setTransferRefInput] = useState('');
  const [adminNoteInput, setAdminNoteInput] = useState('');
  const [rejectReasonInput, setRejectReasonInput] = useState('');
  const [processingWithdrawal, setProcessingWithdrawal] = useState(false);

  const filteredWithdrawals = useMemo(() => {
    return withdrawalList.filter((item) => {
      const matchStatus =
        withdrawalStatusFilter === 'all' ? true : item.status === withdrawalStatusFilter;
      const matchType =
        withdrawalTypeFilter === 'all' ? true : item.requester_type === withdrawalTypeFilter;
      return matchStatus && matchType;
    });
  }, [withdrawalList, withdrawalStatusFilter, withdrawalTypeFilter]);

  const withdrawalStatusCounts = useMemo(() => {
    const pending = withdrawalList.filter((w) => w.status === 'pending').length;
    const completed = withdrawalList.filter((w) => w.status === 'completed').length;
    const rejected = withdrawalList.filter((w) => w.status === 'rejected').length;
    const riders = withdrawalList.filter((w) => w.requester_type === 'rider').length;
    const merchants = withdrawalList.filter((w) => w.requester_type === 'merchant').length;
    return {
      all: withdrawalList.length,
      pending,
      completed,
      rejected,
      riders,
      merchants,
    };
  }, [withdrawalList]);

  const selectedMonthData = useMemo<MonthData | null>(() => {
    if (!annualSummary || !annualSummary.months) return null;
    return annualSummary.months.find((m) => m.month_id === selectedMonthId) || annualSummary.months[0] || null;
  }, [annualSummary, selectedMonthId]);

  const filteredBreakdown = useMemo(() => {
    let list = [...breakdownData];
    if (breakdownSearch.trim()) {
      const q = breakdownSearch.trim().toLowerCase();
      list = list.filter(
        (s) =>
          s.shop_name.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q) ||
          s.orders.some((o) => o.order_no.toLowerCase().includes(q) || o.customer_name.toLowerCase().includes(q))
      );
    }
    if (breakdownFilter === 'gmv') {
      list.sort((a, b) => b.gmv - a.gmv);
    } else if (breakdownFilter === 'gp') {
      list.sort((a, b) => b.gp_amount - a.gp_amount);
    } else if (breakdownFilter === 'orders') {
      list.sort((a, b) => b.total_orders - a.total_orders);
    }
    return list;
  }, [breakdownData, breakdownSearch, breakdownFilter]);

  const breakdownTotals = useMemo(() => {
    return MerchantBreakdownService.getTotals(breakdownData);
  }, [breakdownData]);

  const toggleExpandShop = (shopId: number) => {
    setExpandedShopIds((prev) => ({
      ...prev,
      [shopId]: !prev[shopId],
    }));
  };

  const onlineRidersCount = useMemo(() => {
    return riders.length > 0 ? riders.filter((r) => r.status !== 'offline').length : stats.online_riders;
  }, [riders, stats.online_riders]);

  const handleHomePress = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    loadDashboard();
  };

  useEffect(() => {
    loadDashboard();

    const unsubOrders = DemoStore.subscribeOrders(() => {
      loadDashboard();
    });

    const unsubFleet = FleetService.subscribeToFleet(() => {
      loadDashboard();
    });

    const unsubWithdrawals = WithdrawalService.subscribe(() => {
      loadDashboard();
    });

    return () => {
      unsubOrders();
      unsubFleet();
      unsubWithdrawals();
    };
  }, []);

  const loadDashboard = async () => {
    try {
      setLoading(true);

      // 1. Load actual orders from DemoStore and calculate dynamic platform stats
      const demoOrders = await DemoStore.getOrders();
      const now = new Date();
      const todayStr = now.toDateString();
      const todayOrders = demoOrders.filter(
        (o) => new Date(o.placed_at).toDateString() === todayStr
      );
      const todayGmv = Number(todayOrders.reduce((sum, o) => sum + (o.subtotal || 0), 0).toFixed(2));
      const todayRevenue = Number(
        todayOrders.reduce(
          (sum, o) => sum + (o.gp_amount || Number(((o.subtotal * 7) / 100).toFixed(2))),
          0
        ).toFixed(2)
      );

      const thisMonth = now.getMonth();
      const thisYear = now.getFullYear();
      const monthOrders = demoOrders.filter((o) => {
        const d = new Date(o.placed_at);
        return d.getMonth() === thisMonth && d.getFullYear() === thisYear;
      });
      const monthGmv = Number(monthOrders.reduce((sum, o) => sum + (o.subtotal || 0), 0).toFixed(2));
      const monthRevenue = Number(
        monthOrders.reduce(
          (sum, o) => sum + (o.gp_amount || Number(((o.subtotal * 7) / 100).toFixed(2))),
          0
        ).toFixed(2)
      );

      // Annual 2026 totals (100% linked with Ledger)
      const yearOrders = demoOrders.filter((o) => {
        const d = new Date(o.placed_at);
        return d.getFullYear() === thisYear;
      });
      const yearCompleted = yearOrders.filter(
        (o) => o.status === 'delivered' || o.payment_status === 'paid'
      );
      const yearGmv = Number(yearCompleted.reduce((sum, o) => sum + (o.subtotal || 0), 0).toFixed(2));
      const yearGp = Number(
        yearCompleted.reduce(
          (sum, o) => sum + (o.gp_amount || Number(((o.subtotal * 7) / 100).toFixed(2))),
          0
        ).toFixed(2)
      );
      const yearFee = Number(yearCompleted.reduce((sum, o) => sum + (o.platform_fee || 2), 0).toFixed(2));
      const yearGross = Number((yearGp + yearFee).toFixed(2));
      const yearTax = Number(((yearGross * 7) / 100).toFixed(2));
      const yearNet = Number((yearGross - yearTax).toFixed(2));

      // 2. Load live fleet riders and partner shops
      const [ridersList, shopsList] = await Promise.all([
        FleetService.getOnlineRiders(),
        FleetService.getPartnerShops(),
      ]);
      setRiders(ridersList);
      setShops(shopsList);
      if (ridersList.length > 0 && !selectedRider) setSelectedRider(ridersList[0]);
      if (shopsList.length > 0 && !selectedShop) setSelectedShop(shopsList[0]);

      const onlineCount = ridersList.filter((r) => r.status !== 'offline').length;

      // Load real-time pending merchants & riders for approval alerts
      let mCount = 0;
      let rCount = 0;
      try {
        const [localMerchants, localRiders] = await Promise.all([
          MerchantRegistrationService.getPendingMerchants(),
          RiderRegistrationService.getPendingRiders(),
        ]);

        mCount = localMerchants.length;
        setPendingMerchantsCount(localMerchants.length);
        if (localMerchants.length > 0) {
          setLatestPendingMerchant(localMerchants[0]);
        } else {
          setLatestPendingMerchant(null);
        }

        rCount = localRiders.length;
        setPendingRidersCount(localRiders.length);
        if (localRiders.length > 0) {
          setLatestPendingRider(localRiders[0]);
        } else {
          setLatestPendingRider(null);
        }

        let disqualifiedSet = new Set<number>();
        try {
          const rawDisq = await AsyncStorage.getItem('dumri_disqualified_applications');
          if (rawDisq) {
            disqualifiedSet = new Set(JSON.parse(rawDisq).map((d: any) => d.user_id));
          }
        } catch {}

        const { data: usersData } = await supabase.rpc('fn_admin_pending');
        if (usersData) {
          const validRiders = usersData.filter(
            (u: any) => u.role === 'rider' && !disqualifiedSet.has(u.user_id)
          );
          if (validRiders.length > 0) {
            rCount = Math.max(rCount, validRiders.length);
            setPendingRidersCount(rCount);
          }
        }
      } catch (err) {
        console.warn('Error reading pending merchants/riders in admin:', err);
      }

      // Load pending withdrawal summary
      try {
        const wdSummary = await WithdrawalService.getPendingSummary();
        setPendingWithdrawalSummary(wdSummary);
      } catch (wdErr) {
        console.warn('Error loading withdrawal summary in admin:', wdErr);
      }

      // Load pending merchant profile edit requests
      let localEditsCount = 0;
      try {
        const localEdits = await MerchantProfileService.getPendingChangeRequests();
        localEditsCount = localEdits.length;
        setPendingMerchantEditsCount(localEdits.length);
        if (localEdits.length > 0) {
          setLatestPendingMerchantEdit(localEdits[0]);
        } else {
          setLatestPendingMerchantEdit(null);
        }
      } catch (editErr) {
        console.warn('Error loading merchant edits in admin:', editErr);
      }

      // Load pending rider profile edit requests
      let localRiderEditsCount = 0;
      try {
        const localRiderEdits = await RiderProfileService.getPendingChangeRequests();
        localRiderEditsCount = localRiderEdits.length;
        setPendingRiderEditsCount(localRiderEdits.length);
        if (localRiderEdits.length > 0) {
          setLatestPendingRiderEdit(localRiderEdits[0]);
        } else {
          setLatestPendingRiderEdit(null);
        }
      } catch (rEditErr) {
        console.warn('Error loading rider edits in admin:', rEditErr);
      }

      setStats({
        today_orders: todayOrders.length,
        today_gmv: todayGmv,
        today_revenue: todayRevenue,
        month_orders: monthOrders.length,
        month_gmv: monthGmv,
        month_revenue: monthRevenue,
        year_orders: yearCompleted.length,
        year_gmv: yearGmv,
        year_gross_revenue: yearGross,
        year_tax: yearTax,
        year_net: yearNet,
        online_riders: onlineCount > 0 ? onlineCount : 8,
        open_merchants: shopsList.length > 0 ? shopsList.length : 5,
        pending_approvals: mCount + rCount + localEditsCount + localRiderEditsCount,
        problem_orders: 0,
        unpaid_slips: 0,
      });

      // 3. Recent orders list
      let ordersList = demoOrders.map((o) => ({
        id: o.id,
        order_no: o.order_no,
        shop_name: o.shop_name,
        customer_name: o.customer_name,
        rider_name: o.rider_id ? 'กิตติพงษ์ ว่องไว' : 'รอไรเดอร์',
        total_amount: o.total_amount,
        gp_amount: o.gp_amount,
        status: o.status,
        created_at: o.placed_at,
      }));
      setRecentOrders(ordersList.slice(0, 10));

      // 4. Load merchant breakdown data dynamically from actual orders
      try {
        const bd = await MerchantBreakdownService.getBreakdowns();
        setBreakdownData(bd);
      } catch (e) {
        console.warn('Breakdown data fallback:', e);
      }

      // 5. Load Monthly & 1-Year Historical Analytics
      try {
        const annualData = await MonthlyAnalyticsService.getAnnualData();
        setAnnualSummary(annualData);
      } catch (e) {
        console.warn('Annual analytics fallback:', e);
      }

      // 6. Load Withdrawal Requests & Pending Summary (On-demand payout)
      try {
        const [wList, wSumm] = await Promise.all([
          WithdrawalService.getAllRequests(),
          WithdrawalService.getPendingSummary(),
        ]);
        setWithdrawalList(wList);
        setPendingWithdrawalSummary(wSumm);
      } catch (e) {
        console.warn('Withdrawals fallback:', e);
      }
    } catch (err: any) {
      console.warn('Admin dashboard error:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleOpenTransferModal = (req: WithdrawalRequest) => {
    setSelectedWithdrawal(req);
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = Math.floor(1000 + Math.random() * 9000);
    setTransferRefInput(`TRF-${dateStr}-${rand}`);
    setAdminNoteInput(`โอนเงินตามยอดถอน ฿${req.amount.toLocaleString()} เรียบร้อยแล้ว`);
    setShowTransferConfirmModal(true);
  };

  const handleConfirmTransfer = async () => {
    if (!selectedWithdrawal) return;
    try {
      setProcessingWithdrawal(true);
      await WithdrawalService.approveAndTransfer(
        selectedWithdrawal.id,
        transferRefInput.trim(),
        adminNoteInput.trim()
      );
      const [wList, wSumm] = await Promise.all([
        WithdrawalService.getAllRequests(),
        WithdrawalService.getPendingSummary(),
      ]);
      setWithdrawalList(wList);
      setPendingWithdrawalSummary(wSumm);
      setShowTransferConfirmModal(false);
      const transferredName = selectedWithdrawal.requester_name;
      const transferredAmt = selectedWithdrawal.amount;
      setSelectedWithdrawal(null);
      showAlert(
        'โอนเงินสำเร็จ',
        `บันทึกการโอนเงินตามยอดถอน ฿${transferredAmt.toLocaleString()} ให้กับ ${transferredName} เรียบร้อยแล้ว (รหัสอ้างอิง: ${transferRefInput})`
      );
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err.message || 'ไม่สามารถบันทึกการโอนเงินได้');
    } finally {
      setProcessingWithdrawal(false);
    }
  };

  const handleOpenRejectModal = (req: WithdrawalRequest) => {
    setSelectedWithdrawal(req);
    setRejectReasonInput('ข้อมูลบัญชีธนาคารไม่ถูกต้อง กรุณาติดต่อแอดมิน');
    setShowRejectModal(true);
  };

  const handleConfirmReject = async () => {
    if (!selectedWithdrawal) return;
    try {
      setProcessingWithdrawal(true);
      await WithdrawalService.rejectWithdrawal(
        selectedWithdrawal.id,
        rejectReasonInput.trim() || 'คำขอไม่ถูกต้อง คืนเงินเข้ากระเป๋าเรียบร้อย'
      );
      const [wList, wSumm] = await Promise.all([
        WithdrawalService.getAllRequests(),
        WithdrawalService.getPendingSummary(),
      ]);
      setWithdrawalList(wList);
      setPendingWithdrawalSummary(wSumm);
      setShowRejectModal(false);
      const rejectedName = selectedWithdrawal.requester_name;
      const refundedAmt = selectedWithdrawal.amount;
      setSelectedWithdrawal(null);
      showAlert(
        'ปฏิเสธคำขอเรียบร้อย',
        `ได้ทำการยกเลิกคำขอและคืนเงิน ฿${refundedAmt.toLocaleString()} กลับเข้ากระเป๋าของ ${rejectedName} เรียบร้อยแล้ว`
      );
    } catch (err: any) {
      showAlert('ข้อผิดพลาด', err.message || 'ไม่สามารถปฏิเสธคำขอได้');
    } finally {
      setProcessingWithdrawal(false);
    }
  };

  const handleSearch = async () => {
    try {
      const demoOrders = await DemoStore.getOrders();
      const q = searchQuery.trim().toLowerCase();
      if (!q) {
        setRecentOrders(demoOrders);
        return;
      }
      const filtered = demoOrders.filter(
        (o) =>
          o.order_no.toLowerCase().includes(q) ||
          o.shop_name.toLowerCase().includes(q) ||
          o.customer_name.toLowerCase().includes(q)
      );
      setRecentOrders(filtered);
    } catch (err: any) {
      console.warn('Admin search error:', err.message);
    }
  };

  const handleTabChange = (newTab: 'riders' | 'shops' | 'all') => {
    setMapTab(newTab);
    setFocusTarget(null);

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        const iframe = document.getElementById('fleet-map-iframe') as HTMLIFrameElement;
        if (iframe && iframe.contentWindow) {
          iframe.contentWindow.postMessage(
            {
              type: 'SET_TAB_FILTER',
              tab: newTab,
              fit: true,
            },
            '*'
          );
        }
      } catch (e) {
        console.warn('postMessage tab filter error:', e);
      }
    }
  };

  const openMapForRiders = () => {
    setMapTab('riders');
    setFocusTarget(null);
    if (riders.length > 0 && !selectedRider) setSelectedRider(riders[0]);
    setShowMapModal(true);
    setTimeout(() => {
      handleTabChange('riders');
    }, 150);
  };

  const openMapForShops = () => {
    setMapTab('shops');
    setFocusTarget(null);
    if (shops.length > 0 && !selectedShop) setSelectedShop(shops[0]);
    setShowMapModal(true);
    setTimeout(() => {
      handleTabChange('shops');
    }, 150);
  };

  const handleOpenMessageModal = async (rider: FleetRider) => {
    setSelectedRider(rider);
    try {
      const msgs = await FleetService.getDispatchMessages(rider.id);
      setRiderMessages(msgs);
    } catch {}
    setMessageText('');
    setShowMessageModal(true);
  };

  const handleSendMessage = async () => {
    if (!selectedRider || !messageText.trim()) {
      showAlert('แจ้งเตือน', 'กรุณาระบุข้อความก่อนกดส่ง');
      return;
    }
    setSendingMessage(true);
    try {
      const newMsg = await FleetService.sendDispatchMessage(
        selectedRider.id,
        selectedRider.name,
        messageText
      );
      setRiderMessages((prev) => [newMsg, ...prev]);
      setMessageText('');
      showAlert('ส่งข้อความสำเร็จ 🚀', `ส่งข้อความถึง ${selectedRider.name} เรียบร้อยแล้ว`);
    } catch (e: any) {
      showAlert('เกิดข้อผิดพลาด', e.message || 'ไม่สามารถส่งข้อความได้');
    } finally {
      setSendingMessage(false);
    }
  };

  const handleFocusRider = (rider: FleetRider) => {
    setSelectedRider(rider);
    setFocusTarget({ type: 'rider', id: rider.id, zoom: 16 });

    // Send postMessage to Leaflet iframe for instant smooth flyTo + popup
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const sendPost = () => {
        try {
          const iframe = document.getElementById('fleet-map-iframe') as HTMLIFrameElement;
          if (iframe && iframe.contentWindow) {
            iframe.contentWindow.postMessage(
              {
                type: 'FOCUS_MARKER',
                targetType: 'rider',
                targetId: rider.id,
                zoom: 16,
              },
              '*'
            );
          }
        } catch (e) {
          console.warn('postMessage to map iframe error:', e);
        }
      };
      sendPost();
      setTimeout(sendPost, 150);
    }

    // Scroll up smoothly so the admin sees the map focused
    modalScrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const handleFocusShop = (shop: FleetShop) => {
    setSelectedShop(shop);
    setFocusTarget({ type: 'shop', id: shop.id, zoom: 16 });

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const sendPost = () => {
        try {
          const iframe = document.getElementById('fleet-map-iframe') as HTMLIFrameElement;
          if (iframe && iframe.contentWindow) {
            iframe.contentWindow.postMessage(
              {
                type: 'FOCUS_MARKER',
                targetType: 'shop',
                targetId: shop.id,
                zoom: 16,
              },
              '*'
            );
          }
        } catch (e) {
          console.warn('postMessage to map iframe error:', e);
        }
      };
      sendPost();
      setTimeout(sendPost, 150);
    }

    modalScrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  // Listen for actions originating inside the map iframe (e.g. click "ส่งข้อความ" inside marker popup)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const handleWindowMessage = (event: MessageEvent) => {
      if (!event.data) return;
      if (event.data.type === 'OPEN_MESSAGE' && event.data.riderId) {
        const targetRider = riders.find((r) => r.id === event.data.riderId);
        if (targetRider) {
          handleOpenMessageModal(targetRider);
        }
      } else if (event.data.type === 'MAP_READY') {
        const iframe = document.getElementById('fleet-map-iframe') as HTMLIFrameElement;
        if (iframe && iframe.contentWindow) {
          iframe.contentWindow.postMessage(
            {
              type: 'SET_TAB_FILTER',
              tab: mapTab,
              fit: !focusTarget,
            },
            '*'
          );
          if (focusTarget) {
            iframe.contentWindow.postMessage(
              {
                type: 'FOCUS_MARKER',
                targetType: focusTarget.type,
                targetId: focusTarget.id,
                zoom: focusTarget.zoom || 16,
              },
              '*'
            );
          }
        }
      }
    };
    window.addEventListener('message', handleWindowMessage);
    return () => window.removeEventListener('message', handleWindowMessage);
  }, [riders, focusTarget, mapTab]);

  const activeLat =
    focusTarget?.type === 'shop' && selectedShop
      ? selectedShop.lat
      : focusTarget?.type === 'rider' && selectedRider
      ? selectedRider.lat
      : mapTab === 'shops' && selectedShop
      ? selectedShop.lat
      : selectedRider
      ? selectedRider.lat
      : riders[0]?.lat || 16.1914;

  const activeLng =
    focusTarget?.type === 'shop' && selectedShop
      ? selectedShop.lng
      : focusTarget?.type === 'rider' && selectedRider
      ? selectedRider.lng
      : mapTab === 'shops' && selectedShop
      ? selectedShop.lng
      : selectedRider
      ? selectedRider.lng
      : riders[0]?.lng || 103.2893;

  const activeTitle =
    focusTarget?.type === 'shop' && selectedShop
      ? selectedShop.name
      : focusTarget?.type === 'rider' && selectedRider
      ? selectedRider.name
      : mapTab === 'shops' && selectedShop
      ? selectedShop.name
      : selectedRider
      ? selectedRider.name
      : 'ตำแหน่งกองยานพาหนะ Dumri';

  const multiMarkerHtml = useMemo(() => {
    const centerLat = riders[0]?.lat || 16.1914;
    const centerLng = riders[0]?.lng || 103.2893;
    return FleetService.generateMultiMarkerMapHtml(
      riders,
      shops,
      centerLat,
      centerLng,
      null,
      mapTab
    );
  }, [riders, shops]);

  const handleOpenSetLocation = (item: FleetRider | FleetShop, type: 'rider' | 'shop') => {
    setTargetItem(item);
    setTargetType(type);
    setCustomLat(item.lat.toString());
    setCustomLng(item.lng.toString());
    setCustomLocName('location_name' in item ? item.location_name : item.address);
    setShowSetLocModal(true);
  };

  const handleSaveLocation = async () => {
    if (!targetItem) return;
    const latNum = parseFloat(customLat);
    const lngNum = parseFloat(customLng);
    if (isNaN(latNum) || isNaN(lngNum)) {
      showAlert('ข้อมูลไม่ถูกต้อง', 'กรุณาระบุพิกัด Latitude และ Longitude เป็นตัวเลข');
      return;
    }

    setSavingLoc(true);
    try {
      if (targetType === 'rider') {
        await FleetService.updateRiderLocation(targetItem.id, latNum, lngNum, customLocName.trim());
      } else {
        await FleetService.updateShopLocation(targetItem.id, latNum, lngNum, customLocName.trim());
      }

      // Reload fleet
      const [newRiders, newShops] = await Promise.all([
        FleetService.getOnlineRiders(),
        FleetService.getPartnerShops(),
      ]);
      setRiders(newRiders);
      setShops(newShops);

      // Keep selected references up to date
      if (targetType === 'rider') {
        const updatedR = newRiders.find((r) => r.id === targetItem.id);
        if (updatedR) setSelectedRider(updatedR);
      } else {
        const updatedS = newShops.find((s) => s.id === targetItem.id);
        if (updatedS) setSelectedShop(updatedS);
      }

      setShowSetLocModal(false);
      showAlert('กำหนดจุดสำเร็จ 📍', `อัปเดตตำแหน่งพิกัดของ ${targetItem.name} เรียบร้อยแล้ว`);
    } catch (e: any) {
      showAlert('เกิดข้อผิดพลาด', e.message || 'ไม่สามารถบันทึกตำแหน่งได้');
    } finally {
      setSavingLoc(false);
    }
  };

  const handleAutoDistributeAll = async () => {
    showAlert(
      '⚡ กำหนดจุดทุกคนอัตโนมัติ',
      'ต้องการจัดสรรพิกัดให้ไรเดอร์ทั้ง 8 คัน และร้านค้า 5 ร้าน กระจายตัวรอบพิกัดปัจจุบันหรือไม่?',
      [
        { text: 'ยกเลิก', style: 'cancel' },
        {
          text: 'ยืนยันกำหนดจุดทุกคน',
          onPress: async () => {
            setLoading(true);
            try {
              await FleetService.autoDistributeAllLocations();
              const [newRiders, newShops] = await Promise.all([
                FleetService.getOnlineRiders(),
                FleetService.getPartnerShops(),
              ]);
              setRiders(newRiders);
              setShops(newShops);
              setFocusTarget(null);
              showAlert('สำเร็จ 🎯', 'กำหนดจุดพิกัดกระจายตัวของไรเดอร์และร้านค้าทุกคนรอบพื้นที่เรียบร้อยแล้ว!');
            } catch (err: any) {
              showAlert('ข้อผิดพลาด', err.message);
            } finally {
              setLoading(false);
            }
          },
        },
      ]
    );
  };

  const handleQuickPreset = (latOffset: number, lngOffset: number, nameLabel: string) => {
    const baseLat = riders[0]?.lat || 16.1914;
    const baseLng = riders[0]?.lng || 103.2893;
    const newLat = (baseLat + latOffset).toFixed(4);
    const newLng = (baseLng + lngOffset).toFixed(4);
    setCustomLat(newLat);
    setCustomLng(newLng);
    setCustomLocName(nameLabel);
  };

  const handleStepAdjust = (latDelta: number, lngDelta: number) => {
    const curLat = parseFloat(customLat) || riders[0]?.lat || 16.1914;
    const curLng = parseFloat(customLng) || riders[0]?.lng || 103.2893;
    setCustomLat((curLat + latDelta).toFixed(4));
    setCustomLng((curLng + lngDelta).toFixed(4));
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoBadge}>
            <Text style={styles.logoText}>D</Text>
          </View>
          <Text style={styles.brandTitle}>DUM—RI</Text>
          <View style={styles.portalBadge}>
            <Text style={styles.portalText}>แอดมิน</Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={handleHomePress}
            activeOpacity={0.8}
            accessibilityLabel="กลับหน้าหลักแอดมิน"
          >
            <WhiteHomeIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={() => {
              setRefreshing(true);
              loadDashboard();
            }}
            activeOpacity={0.8}
            accessibilityLabel="รีเฟรชข้อมูล"
          >
            <WhiteRefreshIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังโหลดข้อมูลสถิติระบบ...</Text>
        </View>
      ) : (
        <ScrollView
          ref={scrollRef}
          style={styles.container}
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadDashboard();
              }}
              tintColor="#FACC15"
            />
          }
        >
          {/* Categorized Notification & Action Center */}
          <View style={styles.alertCard}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <Text style={styles.alertHeader}>⚡ ศูนย์แจ้งเตือนงานเร่งด่วน (แยกหมวดหมู่งาน)</Text>
              <Text style={{ fontSize: 11, color: '#A1A1AA' }}>อัปเดต Real-time</Text>
            </View>

            {/* 1. แจ้งสมัครร้านค้าใหม่ (Merchants) */}
            <TouchableOpacity
              style={[
                styles.categoryAlertRow,
                pendingMerchantsCount > 0 && styles.categoryAlertRowGreen,
              ]}
              onPress={() => router.push('/(admin)/verify?tab=merchants')}
              activeOpacity={0.8}
            >
              <View style={[styles.categoryIconBox, { backgroundColor: 'rgba(74, 222, 128, 0.15)' }]}>
                <Text style={{ fontSize: 18 }}>🏪</Text>
              </View>
              <View style={{ flex: 1, paddingHorizontal: 10 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[styles.categoryAlertTitle, pendingMerchantsCount > 0 && { color: '#4ADE80' }]}>
                    แจ้งสมัครร้านค้าใหม่ (รอตรวจหน้าร้าน & GP)
                  </Text>
                  <View style={[styles.categoryAlertBadge, pendingMerchantsCount > 0 ? styles.badgeGreen : styles.badgeInactive]}>
                    <Text style={[styles.categoryAlertBadgeText, pendingMerchantsCount > 0 && { color: '#000000', fontWeight: '900' }]}>
                      {pendingMerchantsCount} ร้าน
                    </Text>
                  </View>
                </View>
                {latestPendingMerchant ? (
                  <Text style={styles.categoryAlertSub} numberOfLines={1}>
                    ล่าสุด: ร้าน "{latestPendingMerchant.title}" ({latestPendingMerchant.phone})
                  </Text>
                ) : (
                  <Text style={styles.categoryAlertSubMuted}>ไม่มีร้านค้ารอการตรวจสอบในขณะนี้</Text>
                )}
              </View>
              <Text style={{ color: '#71717A', fontSize: 14 }}>→</Text>
            </TouchableOpacity>

            <View style={styles.alertDivider} />

            {/* 2. แจ้งสมัครไรเดอร์ใหม่ (Riders) */}
            <TouchableOpacity
              style={[
                styles.categoryAlertRow,
                pendingRidersCount > 0 && styles.categoryAlertRowOrange,
              ]}
              onPress={() => router.push('/(admin)/verify?tab=riders')}
              activeOpacity={0.8}
            >
              <View style={[styles.categoryIconBox, { backgroundColor: 'rgba(251, 146, 60, 0.15)' }]}>
                <Text style={{ fontSize: 18 }}>🛵</Text>
              </View>
              <View style={{ flex: 1, paddingHorizontal: 10 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[styles.categoryAlertTitle, pendingRidersCount > 0 && { color: '#FB923C' }]}>
                    แจ้งสมัครไรเดอร์ใหม่ (รอตรวจใบขับขี่ & รถ)
                  </Text>
                  <View style={[styles.categoryAlertBadge, pendingRidersCount > 0 ? styles.badgeOrange : styles.badgeInactive]}>
                    <Text style={[styles.categoryAlertBadgeText, pendingRidersCount > 0 && { color: '#000000', fontWeight: '900' }]}>
                      {pendingRidersCount} คน
                    </Text>
                  </View>
                </View>
                {latestPendingRider ? (
                  <Text style={styles.categoryAlertSub} numberOfLines={1}>
                    ล่าสุด: {latestPendingRider.full_name} ({latestPendingRider.vehicle_plate || latestPendingRider.phone}) · มีใบขับขี่พร้อมตรวจ
                  </Text>
                ) : (
                  <Text style={styles.categoryAlertSub} numberOfLines={1}>
                    มีผู้สมัครเป็นไรเดอร์ส่งอาหาร รอตรวจสอบเอกสารใบขับขี่
                  </Text>
                )}
              </View>
              <Text style={{ color: '#71717A', fontSize: 14 }}>→</Text>
            </TouchableOpacity>

            <View style={styles.alertDivider} />

            {/* 3. ขอแก้ข้อมูลสำคัญร้านค้า (Merchant Profile Edits) */}
            <TouchableOpacity
              style={[
                styles.categoryAlertRow,
                pendingMerchantEditsCount > 0 && styles.categoryAlertRowAmber,
              ]}
              onPress={() => router.push('/(admin)/verify?tab=merchant_edits')}
              activeOpacity={0.8}
            >
              <View style={[styles.categoryIconBox, { backgroundColor: 'rgba(245, 158, 11, 0.15)' }]}>
                <Text style={{ fontSize: 18 }}>📝</Text>
              </View>
              <View style={{ flex: 1, paddingHorizontal: 10 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[styles.categoryAlertTitle, pendingMerchantEditsCount > 0 && { color: '#F59E0B' }]}>
                    ขอแก้ข้อมูลสำคัญร้านค้า (เบอร์/บัญชี/เจ้าของ)
                  </Text>
                  <View style={[styles.categoryAlertBadge, pendingMerchantEditsCount > 0 ? styles.badgeAmber : styles.badgeInactive]}>
                    <Text style={[styles.categoryAlertBadgeText, pendingMerchantEditsCount > 0 && { color: '#000000', fontWeight: '900' }]}>
                      {pendingMerchantEditsCount} คำขอ
                    </Text>
                  </View>
                </View>
                {latestPendingMerchantEdit ? (
                  <Text style={styles.categoryAlertSub} numberOfLines={1}>
                    ล่าสุด: ร้าน "{latestPendingMerchantEdit.shop_name}" (ยื่นขอแก้ {latestPendingMerchantEdit.requested_data.bank_name ? 'บัญชี' : 'ข้อมูล'})
                  </Text>
                ) : (
                  <Text style={styles.categoryAlertSubMuted}>ไม่มีคำขอแก้ไขข้อมูลสำคัญในขณะนี้</Text>
                )}
              </View>
              <Text style={{ color: '#71717A', fontSize: 14 }}>→</Text>
            </TouchableOpacity>

            <View style={styles.alertDivider} />

            {/* 4. ขอแก้ข้อมูลสำคัญไรเดอร์ (Rider Profile Edits) */}
            <TouchableOpacity
              style={[
                styles.categoryAlertRow,
                pendingRiderEditsCount > 0 && styles.categoryAlertRowOrange,
              ]}
              onPress={() => router.push('/(admin)/verify?tab=rider_edits')}
              activeOpacity={0.8}
            >
              <View style={[styles.categoryIconBox, { backgroundColor: 'rgba(251, 146, 60, 0.15)' }]}>
                <Text style={{ fontSize: 18 }}>🛵</Text>
              </View>
              <View style={{ flex: 1, paddingHorizontal: 10 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[styles.categoryAlertTitle, pendingRiderEditsCount > 0 && { color: '#FB923C' }]}>
                    ขอแก้ข้อมูลสำคัญไรเดอร์ (ใบขับขี่/รถ/บัญชี)
                  </Text>
                  <View style={[styles.categoryAlertBadge, pendingRiderEditsCount > 0 ? styles.badgeOrange : styles.badgeInactive]}>
                    <Text style={[styles.categoryAlertBadgeText, pendingRiderEditsCount > 0 && { color: '#000000', fontWeight: '900' }]}>
                      {pendingRiderEditsCount} คำขอ
                    </Text>
                  </View>
                </View>
                {latestPendingRiderEdit ? (
                  <Text style={styles.categoryAlertSub} numberOfLines={1}>
                    ล่าสุด: {latestPendingRiderEdit.rider_name} (ยื่นขอแก้ {latestPendingRiderEdit.requested_data.license_no ? 'ใบขับขี่' : 'ข้อมูล'})
                  </Text>
                ) : (
                  <Text style={styles.categoryAlertSubMuted}>ไม่มีคำขอแก้ไขข้อมูลไรเดอร์ในขณะนี้</Text>
                )}
              </View>
              <Text style={{ color: '#71717A', fontSize: 14 }}>→</Text>
            </TouchableOpacity>

            <View style={styles.alertDivider} />

            {/* 4. แจ้งถอนเงิน On-Demand Payout (Withdrawals) */}
            <TouchableOpacity
              style={[
                styles.categoryAlertRow,
                pendingWithdrawalSummary.count > 0 && styles.categoryAlertRowGold,
              ]}
              onPress={() => router.push('/(admin)/verify?tab=withdrawals')}
              activeOpacity={0.8}
            >
              <View style={[styles.categoryIconBox, { backgroundColor: 'rgba(250, 204, 21, 0.15)' }]}>
                <Text style={{ fontSize: 18 }}>💸</Text>
              </View>
              <View style={{ flex: 1, paddingHorizontal: 10 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[styles.categoryAlertTitle, pendingWithdrawalSummary.count > 0 && { color: '#FACC15' }]}>
                    แจ้งถอนเงิน On-Demand (รอแอดมินโอนเงิน)
                  </Text>
                  <View style={[styles.categoryAlertBadge, pendingWithdrawalSummary.count > 0 ? styles.badgeGold : styles.badgeInactive]}>
                    <Text style={[styles.categoryAlertBadgeText, pendingWithdrawalSummary.count > 0 && { color: '#000000', fontWeight: '900' }]}>
                      {pendingWithdrawalSummary.count} รายการ
                    </Text>
                  </View>
                </View>
                {pendingWithdrawalSummary.count > 0 ? (
                  <Text style={styles.categoryAlertSub} numberOfLines={1}>
                    ยอดรอโอนรวม <Text style={{ color: '#FACC15', fontWeight: 'bold' }}>฿{pendingWithdrawalSummary.totalAmount.toLocaleString()}</Text> (ไรเดอร์ {pendingWithdrawalSummary.riderCount} รายการ • ร้านค้า {pendingWithdrawalSummary.merchantCount} รายการ)
                  </Text>
                ) : (
                  <Text style={styles.categoryAlertSubMuted}>ไม่มีคำขอแจ้งถอนเงินตกค้างในระบบ</Text>
                )}
              </View>
              <Text style={{ color: '#71717A', fontSize: 14 }}>→</Text>
            </TouchableOpacity>

            <View style={styles.alertDivider} />

            {/* 4. สลิปโอนเงินค่าอาหาร (Slips) */}
            <TouchableOpacity
              style={[
                styles.categoryAlertRow,
                stats.unpaid_slips > 0 && styles.categoryAlertRowBlue,
              ]}
              onPress={() => router.push('/(admin)/verify?tab=slips')}
              activeOpacity={0.8}
            >
              <View style={[styles.categoryIconBox, { backgroundColor: 'rgba(96, 165, 250, 0.15)' }]}>
                <Text style={{ fontSize: 18 }}>💳</Text>
              </View>
              <View style={{ flex: 1, paddingHorizontal: 10 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={[styles.categoryAlertTitle, stats.unpaid_slips > 0 && { color: '#60A5FA' }]}>
                    สลิปโอนเงินค่าอาหาร (รอยืนยันยอดเงิน)
                  </Text>
                  <View style={[styles.categoryAlertBadge, stats.unpaid_slips > 0 ? styles.badgeBlue : styles.badgeInactive]}>
                    <Text style={[styles.categoryAlertBadgeText, stats.unpaid_slips > 0 && { color: '#000000', fontWeight: '900' }]}>
                      {stats.unpaid_slips} สลิป
                    </Text>
                  </View>
                </View>
                <Text style={styles.categoryAlertSubMuted}>
                  {stats.unpaid_slips > 0 ? 'มีสลิปชำระเงินค่าอาหารรอแอดมินตรวจสอบ' : 'ไม่มีสลิปรอตรวจสอบในขณะนี้'}
                </Text>
              </View>
              <Text style={{ color: '#71717A', fontSize: 14 }}>→</Text>
            </TouchableOpacity>
          </View>

          {/* Today Overview Grid */}
          <View style={styles.todayHeaderRow}>
            <Text style={styles.sectionTitle}>ภาพรวมประจำวัน (Today)</Text>
            <TouchableOpacity
              style={styles.viewBreakdownHeaderBtn}
              onPress={() => setShowBreakdownModal(true)}
              activeOpacity={0.8}
            >
              <Text style={styles.viewBreakdownHeaderText}>📊 ดูแยกรายร้าน & ค่า GP ↗</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.statsGrid}>
            <TouchableOpacity
              style={styles.statCardClickable}
              onPress={() => setShowBreakdownModal(true)}
              activeOpacity={0.8}
            >
              <Text style={styles.statIcon}>📦</Text>
              <Text style={styles.statLabel}>ออเดอร์วันนี้</Text>
              <Text style={styles.statVal}>{stats.today_orders} ออเดอร์</Text>
              <Text style={styles.statClickHint}>แตะดูแยกรายร้าน ↗</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.statCardClickable}
              onPress={() => setShowBreakdownModal(true)}
              activeOpacity={0.8}
            >
              <Text style={styles.statIcon}>💰</Text>
              <Text style={styles.statLabel}>ยอดขายรวม (GMV)</Text>
              <Text style={styles.statVal}>฿{Number(stats.today_gmv).toLocaleString()}</Text>
              <Text style={styles.statClickHint}>แตะดูแยกรายร้าน ↗</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.statCardClickable}
              onPress={() => setShowBreakdownModal(true)}
              activeOpacity={0.8}
            >
              <Text style={styles.statIcon}>🏷️</Text>
              <Text style={styles.statLabel}>รายได้แพลตฟอร์ม (GP 7%)</Text>
              <Text style={[styles.statVal, { color: '#4ADE80' }]}>
                ฿{Number(stats.today_revenue).toLocaleString()}
              </Text>
              <Text style={styles.statClickHint}>แตะดูแยกรายร้าน ↗</Text>
            </TouchableOpacity>
          </View>

          {/* Active Fleet & Operations */}
          <View style={styles.fleetRow}>
            <TouchableOpacity
              style={styles.fleetCard}
              activeOpacity={0.8}
              onPress={openMapForRiders}
            >
              <Text style={styles.fleetIcon}>🛵</Text>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={styles.fleetVal}>{onlineRidersCount} คัน</Text>
                  <View style={styles.mapPillBadge}>
                    <Text style={styles.mapPillText}>🗺️ แผนที่</Text>
                  </View>
                </View>
                <Text style={styles.fleetLabel}>ไรเดอร์ออนไลน์พร้อมวิ่ง (คลิกดูสด)</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.fleetCard}
              activeOpacity={0.8}
              onPress={openMapForShops}
            >
              <Text style={styles.fleetIcon}>🏪</Text>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={styles.fleetVal}>{shops.length > 0 ? shops.length : stats.open_merchants} ร้าน</Text>
                  <View style={styles.mapPillBadge}>
                    <Text style={styles.mapPillText}>🗺️ พิกัด</Text>
                  </View>
                </View>
                <Text style={styles.fleetLabel}>ร้านค้าเปิดให้บริการ</Text>
              </View>
            </TouchableOpacity>
          </View>

          {/* Live GPS Fleet Tracking Banner */}
          <TouchableOpacity
            style={styles.liveTrackingBanner}
            activeOpacity={0.85}
            onPress={() => {
              setMapTab('all');
              setShowMapModal(true);
            }}
          >
            <View style={styles.liveTrackingLeft}>
              <View style={styles.livePulseDot} />
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <Text style={styles.liveTrackingTitle}>🛰️ ติดตาม Google Maps เรียลไทม์</Text>
                  <View style={styles.liveBadgeOnline}>
                    <Text style={styles.liveBadgeOnlineText}>LIVE GPS</Text>
                  </View>
                </View>
                <Text style={styles.liveTrackingSubtitle}>
                  ดูตำแหน่งไรเดอร์ทุกคันและร้านค้าพาร์ทเนอร์บนแผนที่ พร้อมวิทยุสื่อสารส่งข้อความหาไรเดอร์
                </Text>
              </View>
            </View>
            <View style={styles.liveTrackingActionBtn}>
              <Text style={styles.liveTrackingActionText}>เปิดแผนที่สด 🗺️</Text>
            </View>
          </TouchableOpacity>

          {/* Monthly Performance Hero */}
          <TouchableOpacity
            style={styles.monthlyCardClickable}
            onPress={() => setShowMonthlyModal(true)}
            activeOpacity={0.85}
          >
            <View style={styles.monthlyHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={styles.monthlyTitle}>📈 ยอดรวมสะสมเดือนนี้ (MTD)</Text>
                <View style={styles.monthlyLiveTag}>
                  <Text style={styles.monthlyLiveTagText}>พ.ย. 69</Text>
                </View>
              </View>
              <View style={styles.monthlyClickBadge}>
                <Text style={styles.monthlyClickBadgeText}>แตะดูสรุปยอด & ย้อนหลัง 1 ปี ↗</Text>
              </View>
            </View>

            <View style={styles.monthlyGrid}>
              <View>
                <Text style={styles.monthlySub}>ยอดขายหมุนเวียนรวม</Text>
                <Text style={styles.monthlyAmount}>
                  ฿{Number(stats.month_gmv).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                </Text>
                <Text style={styles.monthlySubNote}>คำสั่งซื้อ {stats.month_orders} รายการ</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.monthlySub}>รายได้ค่าคอมมิชชั่น GP</Text>
                <Text style={[styles.monthlyAmount, { color: '#4ADE80' }]}>
                  ฿{Number(stats.month_revenue).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </Text>
                <Text style={[styles.monthlySubNote, { color: '#4ADE80' }]}>ส่วนแบ่งแพลตฟอร์ม 7%</Text>
              </View>
            </View>
          </TouchableOpacity>

          {/* Annual Performance Card (Year 2026) Linking to Ledger */}
          <TouchableOpacity
            style={styles.annualOverviewCard}
            onPress={() => router.push('/(admin)/ledger')}
            activeOpacity={0.85}
          >
            <View style={styles.monthlyHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={styles.monthlyTitle}>📅 บัญชีสะสมประจำปี 2026 (พ.ศ. 2569)</Text>
                <View style={styles.annualStatusPill}>
                  <Text style={styles.annualStatusPillText}>กำลังสะสม (Active)</Text>
                </View>
              </View>
              <View style={styles.monthlyClickBadge}>
                <Text style={styles.monthlyClickBadgeText}>ไปที่ระบบบัญชี & ภาษี 7% ➔</Text>
              </View>
            </View>

            <View style={styles.annualOverviewGrid}>
              <View style={styles.annualOverviewCol}>
                <Text style={styles.annualOverviewLabel}>ยอดขายรวม (GMV)</Text>
                <Text style={styles.annualOverviewVal}>฿{stats.year_gmv.toLocaleString(undefined, { minimumFractionDigits: 2 })}</Text>
                <Text style={styles.annualOverviewSub}>{stats.year_orders} ออเดอร์สำเร็จ</Text>
              </View>
              <View style={styles.annualOverviewCol}>
                <Text style={styles.annualOverviewLabel}>รวมรายได้แอป</Text>
                <Text style={[styles.annualOverviewVal, { color: '#FACC15' }]}>
                  ฿{stats.year_gross_revenue.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </Text>
                <Text style={styles.annualOverviewSub}>GP + ค่าธรรมเนียม</Text>
              </View>
              <View style={styles.annualOverviewCol}>
                <Text style={styles.annualOverviewLabel}>เงินสำรองภาษี 7%</Text>
                <Text style={[styles.annualOverviewVal, { color: '#EF4444' }]}>
                  -฿{stats.year_tax.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </Text>
                <Text style={styles.annualOverviewSub}>คำนวณอัตโนมัติ</Text>
              </View>
              <View style={styles.annualOverviewCol}>
                <Text style={styles.annualOverviewLabel}>รายได้บริษัทสุทธิ</Text>
                <Text style={[styles.annualOverviewVal, { color: '#22C55E' }]}>
                  +฿{stats.year_net.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </Text>
                <Text style={styles.annualOverviewSub}>Platform Net</Text>
              </View>
            </View>
          </TouchableOpacity>

          {/* Withdrawal & Payout Banner (On-demand payout, no periodic batching) */}
          <TouchableOpacity
            style={[
              styles.withdrawalBanner,
              pendingWithdrawalSummary.count > 0 && styles.withdrawalBannerActive,
            ]}
            onPress={() => {
              setWithdrawalStatusFilter('pending');
              setShowWithdrawalModal(true);
            }}
            activeOpacity={0.85}
          >
            <View style={styles.withdrawalBannerLeft}>
              <View style={styles.withdrawalIconBox}>
                <Text style={{ fontSize: 24 }}>💸</Text>
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <Text style={styles.withdrawalBannerTitle}>ระบบแจ้งถอนเงิน & โอนตามยอด</Text>
                  {pendingWithdrawalSummary.count > 0 ? (
                    <View style={styles.withdrawalPendingBadge}>
                      <Text style={styles.withdrawalPendingBadgeText}>
                        รอโอน {pendingWithdrawalSummary.count} รายการ
                      </Text>
                    </View>
                  ) : (
                    <View style={styles.withdrawalCompletedBadge}>
                      <Text style={styles.withdrawalCompletedBadgeText}>ไม่มีคำขอค้าง</Text>
                    </View>
                  )}
                </View>
                <Text style={styles.withdrawalBannerSubtitle}>
                  {pendingWithdrawalSummary.count > 0
                    ? `มียอดรอโอน ฿${pendingWithdrawalSummary.totalAmount.toLocaleString()} (ไรเดอร์ ${pendingWithdrawalSummary.riderCount} • ร้าน ${pendingWithdrawalSummary.merchantCount}) แตะเพื่อโอนตามยอด`
                    : 'โอนเงินตามคำขอถอนจริงของไรเดอร์และร้านค้า ไม่ใช้การโอนตามรอบ'}
                </Text>
              </View>
            </View>
            <View style={styles.withdrawalBannerRightBtn}>
              <Text style={styles.withdrawalBannerRightBtnText}>จัดการยอดถอน ↗</Text>
            </View>
          </TouchableOpacity>

          {/* Logout Button */}
          <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
            <Text style={styles.logoutText}>ออกจากระบบ</Text>
          </TouchableOpacity>
        </ScrollView>
      )}

      {/* 1. Google Maps & Fleet Modal */}
      <Modal
        visible={showMapModal}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setShowMapModal(false)}
      >
        <SafeAreaView style={styles.modalSafeContainer}>
          {/* Modal Header */}
          <View style={styles.modalHeader}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Text style={styles.modalTitle}>🗺️ แผนที่พิกัดเรียลไทม์</Text>
                <View style={styles.liveBadgeOnline}>
                  <Text style={styles.liveBadgeOnlineText}>LIVE GPS</Text>
                </View>
              </View>
              <Text style={styles.modalSubtitle}>
                ระบบติดตามและกำหนดจุดพิกัดตำแหน่งของไรเดอร์และร้านค้าในระบบ Dumri
              </Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <TouchableOpacity
                style={styles.autoDistributeHeaderBtn}
                onPress={handleAutoDistributeAll}
                activeOpacity={0.8}
              >
                <Text style={styles.autoDistributeHeaderText}>⚡ กำหนดจุดทุกคน</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowMapModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Map Tabs (All / Riders / Shops) */}
          <View style={styles.tabContainer}>
            <TouchableOpacity
              style={[styles.tabBtn, mapTab === 'riders' && styles.tabBtnActive]}
              onPress={() => handleTabChange('riders')}
            >
              <Text style={[styles.tabText, mapTab === 'riders' && styles.tabTextActive]}>
                🛵 ไรเดอร์ ({onlineRidersCount}/{riders.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tabBtn, mapTab === 'shops' && styles.tabBtnActive]}
              onPress={() => handleTabChange('shops')}
            >
              <Text style={[styles.tabText, mapTab === 'shops' && styles.tabTextActive]}>
                🏪 ร้านค้า ({shops.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tabBtn, mapTab === 'all' && styles.tabBtnActive]}
              onPress={() => handleTabChange('all')}
            >
              <Text style={[styles.tabText, mapTab === 'all' && styles.tabTextActive]}>
                🌐 ทั้งหมด ({riders.length + shops.length})
              </Text>
            </TouchableOpacity>
          </View>

          {/* Map View Mode Switcher (Multi-marker vs Single Google Maps) */}
          <View style={styles.viewModeRow}>
            <TouchableOpacity
              style={[styles.viewModeBtn, mapViewMode === 'multi' && styles.viewModeBtnActive]}
              onPress={() => {
                setMapViewMode('multi');
                handleTabChange(mapTab);
              }}
            >
              <Text style={[styles.viewModeText, mapViewMode === 'multi' && styles.viewModeTextActive]}>
                {mapTab === 'riders'
                  ? `🛵 แผนที่ Google สดเฉพาะไรเดอร์ (${onlineRidersCount}/${riders.length} คันออนไลน์)`
                  : mapTab === 'shops'
                  ? `🏪 แผนที่ Google สดเฉพาะร้านค้า (${shops.length} ร้านพาร์ทเนอร์)`
                  : `🌐 แผนที่ Google สดรวมทุกคน (${riders.length + shops.length} จุดออนไลน์)`}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.viewModeBtn, mapViewMode === 'single' && styles.viewModeBtnActive]}
              onPress={() => setMapViewMode('single')}
            >
              <Text style={[styles.viewModeText, mapViewMode === 'single' && styles.viewModeTextActive]}>
                🛰️ Google Maps ดาวเทียมเจาะจง
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView ref={modalScrollRef} style={styles.modalBody} contentContainerStyle={{ paddingBottom: 60 }}>
            {/* Live Interactive Map Box */}
            <View style={styles.mapFrameCard}>
              <View style={styles.mapFrameHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, marginRight: 8 }}>
                  <Text style={styles.mapPinIcon}>{focusTarget ? '🎯' : mapViewMode === 'multi' ? '🌐' : '📍'}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.mapTargetTitle} numberOfLines={1}>
                      {focusTarget
                        ? `📍 กำลังชี้พิกัด: ${activeTitle}`
                        : mapViewMode === 'multi'
                        ? mapTab === 'riders'
                          ? `🛵 แผนที่พิกัดสดเฉพาะไรเดอร์ (${onlineRidersCount}/${riders.length} คัน)`
                          : mapTab === 'shops'
                          ? `🏪 แผนที่พิกัดสดเฉพาะร้านค้า (${shops.length} ร้านค้า)`
                          : `🌐 แผนที่พิกัดสดรวมทุกคน (${riders.length + shops.length} จุด)`
                        : activeTitle}
                    </Text>
                    <Text style={styles.mapCoordsText}>
                      {focusTarget
                        ? `พิกัด GPS: ${activeLat.toFixed(4)}, ${activeLng.toFixed(4)} (ซูมเจาะจงระดับ 16)`
                        : mapViewMode === 'multi'
                        ? mapTab === 'riders'
                          ? `แสดงเฉพาะตำแหน่งไรเดอร์ ${onlineRidersCount} คันที่ออนไลน์อยู่บน Google Maps`
                          : mapTab === 'shops'
                          ? `แสดงเฉพาะตำแหน่งร้านค้าพาร์ทเนอร์ ${shops.length} ร้านบน Google Maps`
                          : `ออนไลน์ในแมพจริงบน Google พร้อมเรดาร์สัญญาณสด (กด "ชี้พิกัด" เพื่อซูมเจาะจง)`
                        : `พิกัด GPS: ${activeLat.toFixed(4)}, ${activeLng.toFixed(4)}`}
                    </Text>
                  </View>
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {focusTarget && (
                    <TouchableOpacity
                      style={styles.resetFocusBtn}
                      onPress={() => {
                        setFocusTarget(null);
                        if (Platform.OS === 'web' && typeof window !== 'undefined') {
                          const iframe = document.getElementById('fleet-map-iframe') as HTMLIFrameElement;
                          iframe?.contentWindow?.postMessage({ type: 'FIT_ALL_BOUNDS' }, '*');
                        }
                      }}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.resetFocusText}>🌐 รวมทุกคน</Text>
                    </TouchableOpacity>
                  )}
                  {mapViewMode === 'multi' && (
                    <TouchableOpacity
                      style={styles.autoDistributeQuickBtn}
                      onPress={handleAutoDistributeAll}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.autoDistributeQuickText}>⚡ กระจายจุดทุกคน</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.openExternalMapBtn}
                    onPress={() =>
                      FleetService.openInGoogleMaps(
                        focusTarget ? activeLat : (mapViewMode === 'multi' ? (riders[0]?.lat || 16.1914) : activeLat),
                        focusTarget ? activeLng : (mapViewMode === 'multi' ? (riders[0]?.lng || 103.2893) : activeLng),
                        focusTarget ? activeTitle : (mapViewMode === 'multi' ? 'Dumri Live Fleet Center' : activeTitle)
                      )
                    }
                    activeOpacity={0.8}
                  >
                    <Text style={styles.openExternalMapText}>เปิด Google Maps ↗</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Embedded Web Map or Native Fallback */}
              {Platform.OS === 'web' ? (
                mapViewMode === 'multi' ? (
                  // @ts-ignore
                  <iframe
                    id="fleet-map-iframe"
                    title="All Fleet Markers Map"
                    srcDoc={multiMarkerHtml}
                    width="100%"
                    height="340"
                    style={{ border: 0, borderRadius: 12 }}
                  />
                ) : (
                  // @ts-ignore
                  <iframe
                    id="fleet-map-iframe"
                    title="Google Maps Fleet View"
                    src={`https://maps.google.com/maps?q=${activeLat},${activeLng}&z=16&output=embed`}
                    width="100%"
                    height="340"
                    style={{ border: 0, borderRadius: 12 }}
                    loading="lazy"
                  />
                )
              ) : (
                <View style={styles.nativeMapPlaceholder}>
                  <Text style={{ fontSize: 36, marginBottom: 8 }}>🗺️</Text>
                  <Text style={styles.nativeMapTitle}>Google Maps Real-time Tracking</Text>
                  <Text style={styles.nativeMapDesc}>
                    พิกัด GPS: {activeLat.toFixed(4)}, {activeLng.toFixed(4)}
                  </Text>
                  <TouchableOpacity
                    style={styles.openExternalMapBtnLarge}
                    onPress={() => FleetService.openInGoogleMaps(activeLat, activeLng, activeTitle)}
                  >
                    <Text style={styles.openExternalMapTextLarge}>
                      คลิกเปิดนำทางบน Google Maps App
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            {/* List Section: Riders */}
            {(mapTab === 'riders' || mapTab === 'all') && (
              <View style={styles.fleetListSection}>
                <View style={styles.listSectionHeader}>
                  <Text style={styles.listSectionTitle}>🛵 รายชื่อไรเดอร์ในระบบ ({onlineRidersCount}/{riders.length} ออนไลน์)</Text>
                  <Text style={styles.listSectionHint}>คลิกเลือกเพื่อดูพิกัดสด หรือกดส่งข้อความ</Text>
                </View>

                {riders.map((r) => {
                  const isSelected = selectedRider?.id === r.id;
                  const isOffline = r.status === 'offline';
                  const isFocused = focusTarget?.type === 'rider' && focusTarget.id === r.id;
                  return (
                    <View
                      key={`rider-${r.id}`}
                      style={[
                        styles.itemCard,
                        (isFocused || isSelected) && styles.itemCardSelected,
                        isOffline && { borderColor: '#27272A', opacity: 0.8 },
                      ]}
                    >
                      <View style={styles.itemHeader}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                          <View style={[styles.riderAvatarBadge, isOffline && { backgroundColor: '#27272A' }]}>
                            <Text style={styles.riderAvatarText}>🛵</Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.itemTitle, isOffline && { color: '#9CA3AF' }]}>{r.name}</Text>
                            <Text style={styles.itemMeta}>
                              ทะเบียน: {r.plate} • โทร: {r.phone}
                            </Text>
                          </View>
                        </View>
                        <View
                          style={[
                            styles.statusPill,
                            r.status === 'available'
                              ? styles.statusPillGreen
                              : isOffline
                              ? styles.statusPillRed
                              : styles.statusPillYellow,
                          ]}
                        >
                          <Text
                            style={[
                              styles.statusPillText,
                              r.status === 'available'
                                ? styles.statusPillTextGreen
                                : isOffline
                                ? styles.statusPillTextRed
                                : styles.statusPillTextYellow,
                            ]}
                          >
                            {r.status_text}
                          </Text>
                        </View>
                      </View>

                      {/* Location & telemetry */}
                      <View style={styles.itemTelemetryRow}>
                        <Text style={styles.itemTelemetryText}>
                          📍 {r.location_name}
                        </Text>
                        <View style={styles.telemetryBadges}>
                          <Text style={styles.telemetryTag}>🔋 {r.battery}%</Text>
                          <Text style={styles.telemetryTag}>⚡ {r.speed_kmh} กม./ชม.</Text>
                        </View>
                      </View>

                      <View style={styles.itemDivider} />

                      {/* Action buttons */}
                      <View style={styles.itemActionRow}>
                        <TouchableOpacity
                          style={[styles.actionBtn, styles.actionBtnSetLoc]}
                          onPress={() => handleOpenSetLocation(r, 'rider')}
                        >
                          <Text style={styles.actionBtnTextSetLoc}>📍 กำหนดจุด</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.actionBtn,
                            styles.actionBtnMap,
                            isFocused && styles.actionBtnActive,
                          ]}
                          onPress={() => handleFocusRider(r)}
                          activeOpacity={0.8}
                        >
                          <Text style={[styles.actionBtnText, isFocused && styles.actionBtnTextActive]}>
                            {isFocused ? '📍 ชี้อยู่' : '🗺️ ชี้พิกัด'}
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.actionBtn, styles.actionBtnExternal]}
                          onPress={() =>
                            FleetService.openInGoogleMaps(
                              r.lat,
                              r.lng,
                              `Dumri Rider: ${r.name}`
                            )
                          }
                        >
                          <Text style={styles.actionBtnText}>↗ Maps</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.actionBtn, styles.actionBtnMessage]}
                          onPress={() => handleOpenMessageModal(r)}
                        >
                          <Text style={styles.actionBtnTextMessage}>💬 ส่งข้อความ</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}

            {/* List Section: Partner Shops */}
            {(mapTab === 'shops' || mapTab === 'all') && (
              <View style={styles.fleetListSection}>
                <View style={styles.listSectionHeader}>
                  <Text style={styles.listSectionTitle}>🏪 ร้านค้าพาร์ทเนอร์ในระบบ ({shops.length} ร้าน)</Text>
                  <Text style={styles.listSectionHint}>คลิกเลือกเพื่อดูพิกัดร้านบนแผนที่</Text>
                </View>

                {shops.map((s) => {
                  const isSelected = selectedShop?.id === s.id;
                  const isFocused = focusTarget?.type === 'shop' && focusTarget.id === s.id;
                  return (
                    <View
                      key={`shop-${s.id}`}
                      style={[styles.itemCard, (isFocused || isSelected) && styles.itemCardSelected]}
                    >
                      <View style={styles.itemHeader}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                          <View style={styles.shopAvatarBadge}>
                            <Text style={styles.riderAvatarText}>🏪</Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.itemTitle}>{s.name}</Text>
                            <Text style={styles.itemMeta}>
                              หมวดหมู่: {s.category} • <Text style={{ color: '#FACC15' }}>★</Text> {s.rating}
                            </Text>
                          </View>
                        </View>
                        <View style={[styles.statusPill, styles.statusPillGreen]}>
                          <Text style={[styles.statusPillText, styles.statusPillTextGreen]}>
                            เปิดให้บริการ
                          </Text>
                        </View>
                      </View>

                      <View style={styles.itemTelemetryRow}>
                        <Text style={styles.itemTelemetryText}>📍 {s.address}</Text>
                        <View style={styles.telemetryBadges}>
                          <Text style={styles.telemetryTag}>
                            📦 ออเดอร์กำลังทำ {s.active_orders}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.itemDivider} />

                      <View style={styles.itemActionRow}>
                        <TouchableOpacity
                          style={[styles.actionBtn, styles.actionBtnSetLoc]}
                          onPress={() => handleOpenSetLocation(s, 'shop')}
                        >
                          <Text style={styles.actionBtnTextSetLoc}>📍 กำหนดจุด</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.actionBtn,
                            styles.actionBtnMap,
                            isFocused && styles.actionBtnActive,
                          ]}
                          onPress={() => handleFocusShop(s)}
                          activeOpacity={0.8}
                        >
                          <Text style={[styles.actionBtnText, isFocused && styles.actionBtnTextActive]}>
                            {isFocused ? '📍 ชี้อยู่' : '🗺️ ชี้พิกัด'}
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.actionBtn, styles.actionBtnExternal]}
                          onPress={() =>
                            FleetService.openInGoogleMaps(s.lat, s.lng, `ร้าน: ${s.name}`)
                          }
                        >
                          <Text style={styles.actionBtnText}>↗ Maps</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.actionBtn, styles.actionBtnCall]}
                          onPress={() => Linking.openURL(`tel:${s.phone}`)}
                        >
                          <Text style={styles.actionBtnTextCall}>📞 โทร</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* 2. Dispatch Messenger Modal */}
      <Modal
        visible={showMessageModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowMessageModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.dispatchModalContent}>
            <View style={styles.dispatchModalHeader}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={styles.dispatchModalTitle}>💬 ส่งข้อความหาไรเดอร์ (Dispatch)</Text>
                <Text style={styles.dispatchModalSub}>
                  ส่งข้อความด่วนจากศูนย์ควบคุมถึงไรเดอร์โดยตรงแบบเรียลไทม์
                </Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowMessageModal(false)}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Target Rider Card */}
            {selectedRider && (
              <View style={styles.targetRiderCard}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={styles.riderAvatarBadge}>
                    <Text style={{ fontSize: 22 }}>🛵</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.targetRiderName}>{selectedRider.name}</Text>
                    <Text style={styles.targetRiderMeta}>
                      ทะเบียน: {selectedRider.plate} • โทร: {selectedRider.phone}
                    </Text>
                    <Text style={styles.targetRiderLocation}>
                      📍 {selectedRider.location_name} ({selectedRider.status_text})
                    </Text>
                  </View>
                </View>
              </View>
            )}

            {/* Quick Template Chips */}
            <Text style={styles.quickChipTitle}>⚡ ข้อความด่วนสำเร็จรูป (คลิกเพื่อเลือก):</Text>
            <View style={styles.chipRow}>
              {[
                '🚀 มีออเดอร์หนาแน่นในโซนคุณ กรุณาสแตนด์บายรับงาน',
                '📍 ลูกค้าสอบถามตำแหน่งจัดส่ง กำลังรอนำส่งอาหารครับ',
                '⚠️ สภาพอากาศมีฝนตก โปรดขับขี่ด้วยความระมัดระวัง',
                '🏪 ร้านค้าเตรียมอาหารพร้อมแล้ว สามารถเข้ารับได้ทันที',
                '🎉 ทำรอบได้ตามเป้าหมายโบนัสแล้ว ยอดเยี่ยมมากครับ!',
              ].map((tmpl, idx) => (
                <TouchableOpacity
                  key={idx}
                  style={styles.quickChip}
                  onPress={() => setMessageText(tmpl)}
                >
                  <Text style={styles.quickChipText}>{tmpl}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Custom Input */}
            <Text style={styles.inputLabel}>ข้อความที่ต้องการส่ง:</Text>
            <TextInput
              style={styles.messageTextInput}
              placeholder="พิมพ์ข้อความวิทยุสื่อสารส่งหาไรเดอร์..."
              placeholderTextColor="#71717A"
              multiline
              numberOfLines={3}
              value={messageText}
              onChangeText={setMessageText}
            />

            {/* Send Button */}
            <TouchableOpacity
              style={[
                styles.sendDispatchBtn,
                (!messageText.trim() || sendingMessage) && styles.sendDispatchBtnDisabled,
              ]}
              onPress={handleSendMessage}
              disabled={!messageText.trim() || sendingMessage}
            >
              {sendingMessage ? (
                <ActivityIndicator color="#000000" size="small" />
              ) : (
                <Text style={styles.sendDispatchText}>🚀 ส่งข้อความวิทยุสื่อสารทันที</Text>
              )}
            </TouchableOpacity>

            {/* History of messages sent to this rider */}
            <Text style={styles.historyTitle}>ประวัติข้อความที่ส่ง ({riderMessages.length}):</Text>
            <ScrollView style={styles.historyList} nestedScrollEnabled>
              {riderMessages.length === 0 ? (
                <Text style={styles.emptyHistoryText}>ยังไม่มีประวัติการส่งข้อความถึงไรเดอร์คนนี้</Text>
              ) : (
                riderMessages.map((m) => (
                  <View key={m.id} style={styles.historyItem}>
                    <View style={styles.historyHeader}>
                      <Text style={styles.historySender}>{m.sender}</Text>
                      <Text style={styles.historyTime}>
                        {new Date(m.created_at).toLocaleTimeString('th-TH', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })} น.
                      </Text>
                    </View>
                    <Text style={styles.historyText}>{m.message}</Text>
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* 3. Set Location Modal */}
      <Modal
        visible={showSetLocModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowSetLocModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.setLocModalContent}>
            <View style={styles.dispatchModalHeader}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={styles.dispatchModalTitle}>📍 กำหนดจุดพิกัดตำแหน่ง</Text>
                <Text style={styles.dispatchModalSub}>
                  ระบุหรือปรับย้ายพิกัด GPS ของ{targetType === 'rider' ? 'ไรเดอร์' : 'ร้านค้า'} บนแผนที่
                </Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowSetLocModal(false)}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {targetItem && (
              <View style={styles.targetRiderCard}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={styles.riderAvatarBadge}>
                    <Text style={{ fontSize: 20 }}>{targetType === 'rider' ? '🛵' : '🏪'}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.targetRiderName}>{targetItem.name}</Text>
                    <Text style={styles.targetRiderLocation}>
                      พิกัดเดิม: {targetItem.lat.toFixed(4)}, {targetItem.lng.toFixed(4)}
                    </Text>
                  </View>
                </View>
              </View>
            )}

            <ScrollView style={{ maxHeight: 380 }} nestedScrollEnabled>
              {/* Quick Presets */}
              <Text style={styles.quickChipTitle}>⚡ เลือกจุดพิกัดตามแลนด์มาร์กสำคัญในพื้นที่:</Text>
              <View style={styles.chipRow}>
                {[
                  { label: '📍 จุดศูนย์กลาง (GPS สด)', dLat: 0, dLng: 0, name: 'จุดศูนย์กลางพื้นที่ (GPS สด)' },
                  { label: '📍 โซนใจกลางเมือง / หอนาฬิกา', dLat: 0.0115, dLng: 0.0042, name: 'โซนเหนือ (หอนาฬิกา)' },
                  { label: '📍 โซนเสริมไทยคอมเพล็กซ์', dLat: 0.0075, dLng: -0.0062, name: 'โซนตะวันตก (เสริมไทยคอมเพล็กซ์)' },
                  { label: '📍 โซนหน้า ม.มหาสารคาม', dLat: -0.0084, dLng: 0.0091, name: 'โซนตะวันออก (หน้า มมส.)' },
                  { label: '📍 โซน รพ.ศูนย์ / ศูนย์ราชการ', dLat: -0.0068, dLng: -0.0075, name: 'โซนใต้ (รพ.มหาสารคาม)' },
                  { label: '📍 โซน มรภ.มหาสารคาม', dLat: 0.0035, dLng: 0.0108, name: 'โซน มรภ.มหาสารคาม' },
                  { label: '📍 โซน บขส. มหาสารคาม', dLat: 0.0082, dLng: 0.0086, name: 'โซน บขส. มหาสารคาม' },
                  { label: '📍 โซนอ่างเก็บน้ำแก่งเลิงจาน', dLat: -0.0112, dLng: -0.0035, name: 'โซนแก่งเลิงจาน' },
                ].map((preset, idx) => (
                  <TouchableOpacity
                    key={idx}
                    style={styles.presetChip}
                    onPress={() => handleQuickPreset(preset.dLat, preset.dLng, preset.name)}
                  >
                    <Text style={styles.presetChipText}>{preset.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Step Adjusters */}
              <Text style={styles.quickChipTitle}>🎯 ปรับเลื่อนพิกัดละเอียด (Step Adjust ±0.003):</Text>
              <View style={styles.stepGrid}>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => handleStepAdjust(0.003, 0)}
                >
                  <Text style={styles.stepBtnText}>⬆ เหนือ (+0.003)</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => handleStepAdjust(-0.003, 0)}
                >
                  <Text style={styles.stepBtnText}>⬇ ใต้ (-0.003)</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => handleStepAdjust(0, -0.003)}
                >
                  <Text style={styles.stepBtnText}>⬅ ตก (-0.003)</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => handleStepAdjust(0, 0.003)}
                >
                  <Text style={styles.stepBtnText}>➡ ออก (+0.003)</Text>
                </TouchableOpacity>
              </View>

              {/* Inputs */}
              <View style={styles.inputsRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Latitude (ละติจูด):</Text>
                  <TextInput
                    style={styles.coordTextInput}
                    value={customLat}
                    onChangeText={setCustomLat}
                    keyboardType="numeric"
                    placeholder="16.1914"
                    placeholderTextColor="#71717A"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Longitude (ลองจิจูด):</Text>
                  <TextInput
                    style={styles.coordTextInput}
                    value={customLng}
                    onChangeText={setCustomLng}
                    keyboardType="numeric"
                    placeholder="103.2893"
                    placeholderTextColor="#71717A"
                  />
                </View>
              </View>

              <Text style={styles.inputLabel}>ชื่อสถานที่ / คำอธิบายจุดประจำการ:</Text>
              <TextInput
                style={styles.coordTextInput}
                value={customLocName}
                onChangeText={setCustomLocName}
                placeholder="เช่น หน้าห้างเสริมไทยคอมเพล็กซ์"
                placeholderTextColor="#71717A"
              />
            </ScrollView>

            {/* Save Button */}
            <TouchableOpacity
              style={[styles.saveLocBtn, savingLoc && { opacity: 0.6 }]}
              onPress={handleSaveLocation}
              disabled={savingLoc}
            >
              {savingLoc ? (
                <ActivityIndicator color="#000000" size="small" />
              ) : (
                <Text style={styles.saveLocBtnText}>💾 บันทึกกำหนดจุดพิกัดนี้</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* 4. Merchant Orders & GP Breakdown Modal */}
      <Modal
        visible={showBreakdownModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowBreakdownModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.breakdownModalContent}>
            {/* Modal Header */}
            <View style={styles.breakdownHeader}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ fontSize: 22 }}>📊</Text>
                  <Text style={styles.breakdownTitle}>ยอดขาย & ค่า GP แยกรายร้านค้า</Text>
                </View>
                <Text style={styles.breakdownSub}>
                  สรุปคำสั่งซื้อและส่วนแบ่งรายได้แพลตฟอร์ม (GP 7%) ของแต่ละร้านประจำวันนี้
                </Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowBreakdownModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Platform KPI Banner */}
            <View style={styles.breakdownKpiBanner}>
              <View style={styles.breakdownKpiItem}>
                <Text style={styles.breakdownKpiLabel}>🏪 ร้านค้าที่มีออเดอร์</Text>
                <Text style={styles.breakdownKpiVal}>{breakdownTotals.total_shops} ร้าน</Text>
              </View>
              <View style={styles.breakdownKpiDivider} />
              <View style={styles.breakdownKpiItem}>
                <Text style={styles.breakdownKpiLabel}>📦 ออเดอร์ทั้งหมด</Text>
                <Text style={styles.breakdownKpiVal}>{breakdownTotals.total_orders} รายการ</Text>
              </View>
              <View style={styles.breakdownKpiDivider} />
              <View style={styles.breakdownKpiItem}>
                <Text style={styles.breakdownKpiLabel}>💰 ยอดขายรวม (GMV)</Text>
                <Text style={styles.breakdownKpiVal}>฿{breakdownTotals.total_gmv.toLocaleString()}</Text>
              </View>
              <View style={styles.breakdownKpiDivider} />
              <View style={styles.breakdownKpiItem}>
                <Text style={[styles.breakdownKpiLabel, { color: '#4ADE80' }]}>🏷️ รายได้ GP 7% รวม</Text>
                <Text style={[styles.breakdownKpiVal, { color: '#4ADE80' }]}>฿{breakdownTotals.total_gp.toFixed(2)}</Text>
              </View>
            </View>

            {/* Net Payout Callout */}
            <View style={styles.netPayoutCallout}>
              <Text style={styles.netPayoutCalloutText}>
                💵 ยอดที่ต้องโอนให้ร้านค้าสุทธิ (93%): <Text style={{ color: '#4ADE80', fontWeight: '900' }}>฿{breakdownTotals.total_payout.toFixed(2)} บาท</Text> • โอนตามยอดที่ร้านค้าแจ้งถอนเข้ามา (ไม่ใช้รอบโอน)
              </Text>
            </View>

            {/* Search & Sort Filters */}
            <View style={styles.breakdownControlsRow}>
              <View style={styles.breakdownSearchBox}>
                <Text style={{ fontSize: 13, marginRight: 6 }}>🔍</Text>
                <TextInput
                  style={styles.breakdownSearchInput}
                  placeholder="ค้นหาชื่อร้านค้า หรือเลขออเดอร์..."
                  placeholderTextColor="#71717A"
                  value={breakdownSearch}
                  onChangeText={setBreakdownSearch}
                />
                {breakdownSearch ? (
                  <TouchableOpacity onPress={() => setBreakdownSearch('')}>
                    <Text style={{ color: '#A1A1AA', fontSize: 14 }}>✕</Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              <View style={styles.breakdownFilterTabs}>
                <TouchableOpacity
                  style={[styles.filterChip, breakdownFilter === 'all' && styles.filterChipActive]}
                  onPress={() => setBreakdownFilter('all')}
                >
                  <Text style={[styles.filterChipText, breakdownFilter === 'all' && styles.filterChipTextActive]}>
                    ทั้งหมด ({breakdownData.length})
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.filterChip, breakdownFilter === 'gmv' && styles.filterChipActive]}
                  onPress={() => setBreakdownFilter('gmv')}
                >
                  <Text style={[styles.filterChipText, breakdownFilter === 'gmv' && styles.filterChipTextActive]}>
                    💰 ยอดขายสูงสุด
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.filterChip, breakdownFilter === 'gp' && styles.filterChipActive]}
                  onPress={() => setBreakdownFilter('gp')}
                >
                  <Text style={[styles.filterChipText, breakdownFilter === 'gp' && styles.filterChipTextActive]}>
                    🏷️ GP สูงสุด
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.filterChip, breakdownFilter === 'orders' && styles.filterChipActive]}
                  onPress={() => setBreakdownFilter('orders')}
                >
                  <Text style={[styles.filterChipText, breakdownFilter === 'orders' && styles.filterChipTextActive]}>
                    📦 ออเดอร์สูงสุด
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Shop Breakdown List */}
            <ScrollView style={styles.breakdownListScroll} contentContainerStyle={{ paddingBottom: 30 }}>
              {filteredBreakdown.length === 0 ? (
                <View style={styles.emptyBreakdown}>
                  <Text style={{ fontSize: 32, marginBottom: 8 }}>🔍</Text>
                  <Text style={styles.emptyBreakdownText}>ไม่พบร้านค้าที่ตรงกับเงื่อนไขการค้นหา</Text>
                </View>
              ) : (
                filteredBreakdown.map((shop) => {
                  const isExpanded = !!expandedShopIds[shop.shop_id];
                  const percentOfGmv = ((shop.gmv / breakdownTotals.total_gmv) * 100).toFixed(1);

                  return (
                    <View key={`shop-bd-${shop.shop_id}`} style={styles.shopBreakdownCard}>
                      {/* Shop Header */}
                      <View style={styles.shopBreakdownHeader}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                          <View style={styles.shopBreakdownIconBox}>
                            <Text style={{ fontSize: 22 }}>{shop.shop_icon}</Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Text style={styles.shopBreakdownName}>{shop.shop_name}</Text>
                              <View style={styles.gpRateBadge}>
                                <Text style={styles.gpRateText}>GP {shop.gp_percent}%</Text>
                              </View>
                            </View>
                            <Text style={styles.shopBreakdownMeta}>
                              {shop.category} • โทร: {shop.phone}
                            </Text>
                            <Text style={styles.shopBreakdownAddress} numberOfLines={1}>
                              📍 {shop.address}
                            </Text>
                          </View>
                        </View>
                      </View>

                      {/* Shop Financial Metrics Strip */}
                      <View style={styles.shopMetricsStrip}>
                        <View style={styles.shopMetricCol}>
                          <Text style={styles.shopMetricLabel}>📦 จำนวนออเดอร์</Text>
                          <Text style={styles.shopMetricVal}>{shop.total_orders} รายการ</Text>
                        </View>
                        <View style={styles.shopMetricCol}>
                          <Text style={styles.shopMetricLabel}>💰 ยอดขาย (GMV)</Text>
                          <Text style={styles.shopMetricVal}>฿{shop.gmv.toLocaleString()} ({percentOfGmv}%)</Text>
                        </View>
                        <View style={styles.shopMetricCol}>
                          <Text style={[styles.shopMetricLabel, { color: '#FACC15' }]}>🏷️ GP 7% (แพลตฟอร์ม)</Text>
                          <Text style={[styles.shopMetricVal, { color: '#FACC15', fontWeight: '900' }]}>
                            ฿{shop.gp_amount.toFixed(2)}
                          </Text>
                        </View>
                        <View style={styles.shopMetricCol}>
                          <Text style={[styles.shopMetricLabel, { color: '#4ADE80' }]}>💵 ยอดโอนร้านสุทธิ (93%)</Text>
                          <Text style={[styles.shopMetricVal, { color: '#4ADE80', fontWeight: '900' }]}>
                            ฿{shop.merchant_payout.toFixed(2)}
                          </Text>
                        </View>
                      </View>

                      {/* Toggle Orders Button */}
                      <TouchableOpacity
                        style={styles.toggleOrdersBtn}
                        onPress={() => toggleExpandShop(shop.shop_id)}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.toggleOrdersText}>
                          {isExpanded
                            ? `▲ ซ่อนรายการคำสั่งซื้อ (${shop.orders.length} ออเดอร์)`
                            : `▼ ดูรายการคำสั่งซื้อ & รายละเอียดอาหาร (${shop.orders.length} ออเดอร์)`}
                        </Text>
                      </TouchableOpacity>

                      {/* Expanded Orders List */}
                      {isExpanded && (
                        <View style={styles.shopOrdersContainer}>
                          {shop.orders.map((o) => (
                            <View key={`ord-${o.id}`} style={styles.orderDetailCard}>
                              <View style={styles.orderDetailHeader}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                  <Text style={styles.orderNoBold}>{o.order_no}</Text>
                                  <Text style={styles.orderPlacedTime}>• {o.placed_at}</Text>
                                </View>
                                <View
                                  style={[
                                    styles.bdOrderStatusBadge,
                                    o.status === 'delivered'
                                      ? styles.bdOrderStatusBadgeGreen
                                      : o.status === 'delivering'
                                      ? styles.bdOrderStatusBadgeYellow
                                      : styles.bdOrderStatusBadgeBlue,
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.bdOrderStatusBadgeText,
                                      o.status === 'delivered'
                                        ? styles.bdOrderStatusBadgeTextGreen
                                        : o.status === 'delivering'
                                        ? styles.bdOrderStatusBadgeTextYellow
                                        : styles.bdOrderStatusBadgeTextBlue,
                                    ]}
                                  >
                                    {o.status_text}
                                  </Text>
                                </View>
                              </View>

                              {/* Customer & Rider Info */}
                              <View style={styles.orderCustomerRow}>
                                <Text style={styles.orderCustomerText}>
                                  👤 {o.customer_name} ({o.customer_phone})
                                </Text>
                                <Text style={styles.orderRiderText}>
                                  🛵 ไรเดอร์: <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>{o.rider_name}</Text>
                                </Text>
                              </View>
                              <Text style={styles.orderAddressText} numberOfLines={1}>
                                📍 ส่งที่: {o.delivery_address}
                              </Text>

                              {/* Itemized food list */}
                              <View style={styles.orderItemsList}>
                                {o.items.map((it, itIdx) => (
                                  <View key={itIdx} style={styles.orderItemRow}>
                                    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
                                      <Text style={styles.orderItemBullet}>• </Text>
                                      <Text style={styles.orderItemName}>{it.name} x{it.quantity}</Text>
                                      {it.options && it.options.length > 0 && (
                                        <Text style={styles.orderItemOptions}> ({it.options.join(', ')})</Text>
                                      )}
                                    </View>
                                    <Text style={styles.orderItemPrice}>฿{it.price * it.quantity}</Text>
                                  </View>
                                ))}
                              </View>

                              {/* Order Financial Breakdown */}
                              <View style={styles.orderFinRow}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                                  <Text style={styles.orderFinText}>
                                    ยอดอาหาร: <Text style={styles.orderFinBold}>฿{o.subtotal}</Text>
                                  </Text>
                                  <Text style={styles.orderFinText}>
                                    ค่าส่ง: <Text style={styles.orderFinBold}>฿{o.delivery_fee}</Text>
                                  </Text>
                                </View>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                                  <Text style={[styles.orderFinText, { color: '#4ADE80' }]}>
                                    GP 7%: <Text style={[styles.orderFinBold, { color: '#4ADE80' }]}>฿{o.gp_amount.toFixed(2)}</Text>
                                  </Text>
                                  <Text style={[styles.orderFinText, { color: '#4ADE80' }]}>
                                    ร้านรับสุทธิ: <Text style={[styles.orderFinBold, { color: '#4ADE80' }]}>฿{o.merchant_payout.toFixed(2)}</Text>
                                  </Text>
                                </View>
                              </View>
                            </View>
                          ))}
                        </View>
                      )}
                    </View>
                  );
                })
              )}
            </ScrollView>

            {/* Modal Footer */}
            <View style={styles.breakdownFooter}>
              <TouchableOpacity
                style={styles.breakdownCloseBtn}
                onPress={() => setShowBreakdownModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.breakdownCloseBtnText}>ปิดหน้าต่าง</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 5. Monthly & 1-Year Historical Analytics Modal */}
      <Modal
        visible={showMonthlyModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowMonthlyModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.monthlyModalContent}>
            {/* Modal Header */}
            <View style={styles.monthlyModalHeader}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Text style={{ fontSize: 22 }}>📈</Text>
                  <Text style={styles.monthlyModalTitle}>สรุปยอดรายเดือน & ย้อนหลัง 1 ปี</Text>
                  <View style={styles.annualBadge}>
                    <Text style={styles.annualBadgeText}>12 เดือนสะสม</Text>
                  </View>
                </View>
                <Text style={styles.monthlyModalSub}>
                  วิเคราะห์ยอดขายรวม (GMV) ค่าคอมมิชชั่น GP 7% และคำสั่งซื้อย้อนหลัง 12 เดือนเต็ม
                </Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowMonthlyModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.monthlyModalScroll} showsVerticalScrollIndicator={false}>
              {/* 1-Year Annual Snapshot Hero Card */}
              {annualSummary && (
                <View style={styles.annualHeroCard}>
                  <View style={styles.annualHeroHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={{ fontSize: 16 }}>🏆</Text>
                      <Text style={styles.annualHeroTitle}>ภาพรวมรอบปีสะสม (1 Year Overview)</Text>
                    </View>
                    <View style={styles.annualGrowthPill}>
                      <Text style={styles.annualGrowthText}>+{annualSummary.annual_growth_percent}% YoY 🚀</Text>
                    </View>
                  </View>

                  <View style={styles.annualStatsRow}>
                    <View style={styles.annualStatBox}>
                      <Text style={styles.annualStatLabel}>ยอดขายรวมทั้งปี</Text>
                      <Text style={styles.annualStatVal}>฿{annualSummary.annual_gmv.toLocaleString()}</Text>
                      <Text style={styles.annualStatHint}>เฉลี่ย ฿{annualSummary.avg_monthly_gmv.toLocaleString()}/เดือน</Text>
                    </View>
                    <View style={styles.annualStatDivider} />
                    <View style={styles.annualStatBox}>
                      <Text style={styles.annualStatLabel}>รายได้ GP แพลตฟอร์ม (7%)</Text>
                      <Text style={[styles.annualStatVal, { color: '#4ADE80' }]}>
                        ฿{annualSummary.annual_gp.toLocaleString()}
                      </Text>
                      <Text style={styles.annualStatHint}>คอมมิชชั่นสะสม</Text>
                    </View>
                    <View style={styles.annualStatDivider} />
                    <View style={styles.annualStatBox}>
                      <Text style={styles.annualStatLabel}>ออเดอร์สำเร็จทั้งปี</Text>
                      <Text style={[styles.annualStatVal, { color: '#38BDF8' }]}>
                        {annualSummary.annual_orders.toLocaleString()}
                      </Text>
                      <Text style={styles.annualStatHint}>รายการอาหาร</Text>
                    </View>
                  </View>

                  {/* 12-Month Bar Chart */}
                  <View style={styles.chartContainer}>
                    <View style={styles.chartHeaderRow}>
                      <Text style={styles.chartTitle}>📊 กราฟแท่งเปรียบเทียบยอดขาย 12 เดือน (แตะแท่งเพื่อเลือกเดือน)</Text>
                      <Text style={styles.chartPeakHint}>เดือนยอดสูงสุด: {annualSummary.best_month_name}</Text>
                    </View>

                    <View style={styles.chartBarsRow}>
                      {annualSummary.months.map((m) => {
                        const isSelected = m.month_id === selectedMonthId;
                        const maxGmv = annualSummary.best_month_gmv || 1000;
                        const heightPct = Math.max(18, Math.round((m.total_gmv / maxGmv) * 100));
                        return (
                          <TouchableOpacity
                            key={`bar-${m.month_id}`}
                            style={styles.chartBarCol}
                            onPress={() => setSelectedMonthId(m.month_id)}
                            activeOpacity={0.7}
                          >
                            <Text style={[styles.barValText, isSelected && styles.barValTextActive]}>
                              {m.total_gmv >= 1000 ? `${(m.total_gmv / 1000).toFixed(1)}k` : `${m.total_gmv}`}
                            </Text>
                            <View style={styles.barTrack}>
                              <View
                                style={[
                                  styles.barFill,
                                  { height: `${heightPct}%` },
                                  isSelected ? styles.barFillActive : styles.barFillInactive,
                                ]}
                              />
                            </View>
                            <Text style={[styles.barMonthLabel, isSelected && styles.barMonthLabelActive]}>
                              {m.month_short_th.split(' ')[0]}
                            </Text>
                            <Text style={styles.barYearLabel}>
                              {m.month_short_th.split(' ')[1] || ''}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                </View>
              )}

              {/* Month Selector Pills (Horizontal Scroll) */}
              <View style={styles.monthPillsSection}>
                <Text style={styles.monthPillsTitle}>🗓️ เลือกเดือนที่ต้องการดูรายละเอียด (ย้อนหลัง 12 เดือน):</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.monthPillsScroll}>
                  {annualSummary?.months.map((m) => {
                    const isSelected = m.month_id === selectedMonthId;
                    return (
                      <TouchableOpacity
                        key={`pill-${m.month_id}`}
                        style={[styles.monthPill, isSelected && styles.monthPillActive]}
                        onPress={() => setSelectedMonthId(m.month_id)}
                        activeOpacity={0.8}
                      >
                        <Text style={[styles.monthPillText, isSelected && styles.monthPillTextActive]}>
                          {m.month_short_th} {m.is_current ? '(เดือนนี้)' : ''}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>

              {/* Selected Month Deep-Dive Details */}
              {selectedMonthData && (
                <View style={styles.monthDetailsCard}>
                  {/* Selected Month Title & Badge */}
                  <View style={styles.monthDetailsHeader}>
                    <View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Text style={styles.monthDetailsTitle}>{selectedMonthData.month_name_th}</Text>
                        {selectedMonthData.is_current && (
                          <View style={styles.currentMonthBadge}>
                            <Text style={styles.currentMonthBadgeText}>เดือนปัจจุบัน (MTD)</Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.monthDetailsSub}>
                        สรุปยอดจำหน่าย ค่าคอมมิชชั่น GP 7% และสถิติตลอดทั้งเดือน
                      </Text>
                    </View>
                    {selectedMonthData.growth_mom_percent > 0 && (
                      <View style={styles.momBadge}>
                        <Text style={styles.momBadgeText}>
                          +{selectedMonthData.growth_mom_percent}% MoM
                        </Text>
                      </View>
                    )}
                  </View>

                  {/* 4 Selected Month KPI Cards */}
                  <View style={styles.monthKpiGrid}>
                    <View style={styles.monthKpiBox}>
                      <Text style={styles.monthKpiIcon}>💰</Text>
                      <Text style={styles.monthKpiLabel}>ยอดขายรวม (GMV)</Text>
                      <Text style={styles.monthKpiVal}>฿{selectedMonthData.total_gmv.toLocaleString()}</Text>
                      <Text style={styles.monthKpiSub}>ยอดเงินหมุนเวียน</Text>
                    </View>

                    <View style={styles.monthKpiBox}>
                      <Text style={styles.monthKpiIcon}>🏷️</Text>
                      <Text style={styles.monthKpiLabel}>รายได้แพลตฟอร์ม (GP 7%)</Text>
                      <Text style={[styles.monthKpiVal, { color: '#4ADE80' }]}>
                        ฿{selectedMonthData.total_gp.toLocaleString()}
                      </Text>
                      <Text style={styles.monthKpiSub}>ค่าคอมมิชชั่นสุทธิ</Text>
                    </View>

                    <View style={styles.monthKpiBox}>
                      <Text style={styles.monthKpiIcon}>📦</Text>
                      <Text style={styles.monthKpiLabel}>จำนวนคำสั่งซื้อ</Text>
                      <Text style={styles.monthKpiVal}>{selectedMonthData.total_orders} ออเดอร์</Text>
                      <Text style={styles.monthKpiSub}>เฉลี่ย ฿{selectedMonthData.avg_order_value.toFixed(1)}/บิล</Text>
                    </View>

                    <View style={styles.monthKpiBox}>
                      <Text style={styles.monthKpiIcon}>🤝</Text>
                      <Text style={styles.monthKpiLabel}>ยอดจ่ายร้านค้าพาร์ทเนอร์</Text>
                      <Text style={[styles.monthKpiVal, { color: '#FACC15' }]}>
                        ฿{selectedMonthData.merchant_payout.toLocaleString()}
                      </Text>
                      <Text style={styles.monthKpiSub}>{selectedMonthData.active_shops} ร้านค้า • {selectedMonthData.active_riders} ไรเดอร์</Text>
                    </View>
                  </View>

                  {/* 4-Week Breakdown */}
                  {selectedMonthData.weekly_stats && selectedMonthData.weekly_stats.length > 0 && (
                    <View style={styles.weeklySection}>
                      <Text style={styles.subSectionTitle}>📅 ความคืบหน้ารายสัปดาห์ (Weekly Breakdown)</Text>
                      <View style={styles.weeklyGrid}>
                        {selectedMonthData.weekly_stats.map((w, idx) => (
                          <View key={`week-${idx}`} style={styles.weekCard}>
                            <View style={styles.weekHeader}>
                              <Text style={styles.weekName}>{w.week_name}</Text>
                              <Text style={styles.weekDates}>{w.date_range}</Text>
                            </View>
                            <View style={styles.weekRow}>
                              <Text style={styles.weekMetricLabel}>ยอดขาย (GMV):</Text>
                              <Text style={styles.weekMetricVal}>฿{w.gmv.toLocaleString()}</Text>
                            </View>
                            <View style={styles.weekRow}>
                              <Text style={styles.weekMetricLabel}>ค่า GP 7%:</Text>
                              <Text style={[styles.weekMetricVal, { color: '#4ADE80' }]}>฿{w.gp_amount.toLocaleString()}</Text>
                            </View>
                            <View style={styles.weekRow}>
                              <Text style={styles.weekMetricLabel}>ออเดอร์:</Text>
                              <Text style={styles.weekMetricVal}>{w.orders} บิล</Text>
                            </View>
                          </View>
                        ))}
                      </View>
                    </View>
                  )}

                  {/* Partner Shops Breakdown for the Month */}
                  {selectedMonthData.shop_stats && selectedMonthData.shop_stats.length > 0 && (
                    <View style={styles.shopsMonthlySection}>
                      <View style={styles.subSectionHeader}>
                        <Text style={styles.subSectionTitle}>🏪 ยอดขาย & ค่าคอมมิชชั่น GP แยกรายร้านค้า</Text>
                        <Text style={styles.subSectionHint}>สัดส่วนยอดขายตลอดทั้งเดือน</Text>
                      </View>

                      {selectedMonthData.shop_stats.map((shop, sIdx) => (
                        <View key={`shop-stat-${shop.shop_id || sIdx}`} style={styles.monthlyShopCard}>
                          <View style={styles.monthlyShopHeader}>
                            <View style={styles.monthlyShopInfo}>
                              <View style={styles.monthlyShopAvatar}>
                                <Text style={{ fontSize: 18 }}>{shop.shop_icon}</Text>
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={styles.monthlyShopName}>{shop.shop_name}</Text>
                                <Text style={styles.monthlyShopCat}>{shop.category} • {shop.total_orders} ออเดอร์</Text>
                              </View>
                            </View>
                            <View style={styles.monthlyShopSharePill}>
                              <Text style={styles.monthlyShopShareText}>{shop.share_percent}% ของยอดขาย</Text>
                            </View>
                          </View>

                          {/* Progress bar of share */}
                          <View style={styles.shareTrack}>
                            <View style={[styles.shareFill, { width: `${Math.min(100, shop.share_percent * 3.5)}%` }]} />
                          </View>

                          <View style={styles.monthlyShopFinanceRow}>
                            <View style={styles.financeCol}>
                              <Text style={styles.financeLabel}>ยอดขายรวม (GMV)</Text>
                              <Text style={styles.financeVal}>฿{shop.gmv.toLocaleString()}</Text>
                            </View>
                            <View style={styles.financeCol}>
                              <Text style={styles.financeLabel}>ค่า GP 7%</Text>
                              <Text style={[styles.financeVal, { color: '#4ADE80' }]}>฿{shop.gp_amount.toLocaleString()}</Text>
                            </View>
                            <View style={[styles.financeCol, { alignItems: 'flex-end' }]}>
                              <Text style={styles.financeLabel}>จ่ายให้ร้านค้า</Text>
                              <Text style={[styles.financeVal, { color: '#FACC15' }]}>฿{shop.merchant_payout.toLocaleString()}</Text>
                            </View>
                          </View>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              )}
            </ScrollView>

            {/* Modal Footer */}
            <View style={styles.monthlyModalFooter}>
              <TouchableOpacity
                style={styles.monthlyCloseBtn}
                onPress={() => setShowMonthlyModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.monthlyCloseBtnText}>ปิดหน้าต่างสรุปยอด</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 6. Withdrawal & Payout Management Modal */}
      <Modal
        visible={showWithdrawalModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowWithdrawalModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.withdrawalModalContent}>
            {/* Modal Header */}
            <View style={styles.monthlyModalHeader}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Text style={{ fontSize: 22 }}>💸</Text>
                  <Text style={styles.monthlyModalTitle}>จัดการการโอนเงินตามยอดถอน</Text>
                  <View style={styles.onDemandTag}>
                    <Text style={styles.onDemandTagText}>โอนตามยอดถอนจริง</Text>
                  </View>
                </View>
                <Text style={styles.monthlyModalSub}>
                  ไรเดอร์และร้านค้าแจ้งถอนเงินเข้ามา แอดมินตรวจสอบบัญชีและทำการโอนเงินตามยอดถอน (ไม่ใช้การโอนตามรอบ)
                </Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setShowWithdrawalModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Summary Top Cards */}
            <View style={styles.withdrawalSummaryGrid}>
              <View style={[styles.withdrawalSummaryCard, { borderColor: '#FACC15' }]}>
                <Text style={styles.withdrawalSummaryLabel}>⏳ รอโอนตามยอดถอน</Text>
                <Text style={[styles.withdrawalSummaryVal, { color: '#FACC15' }]}>
                  ฿{pendingWithdrawalSummary.totalAmount.toLocaleString()}
                </Text>
                <Text style={styles.withdrawalSummarySub}>
                  {pendingWithdrawalSummary.count} คำขอรอดำเนินการ
                </Text>
              </View>

              <View style={styles.withdrawalSummaryCard}>
                <Text style={styles.withdrawalSummaryLabel}>🛵 ไรเดอร์ขอถอน</Text>
                <Text style={styles.withdrawalSummaryVal}>
                  {pendingWithdrawalSummary.riderCount} รายการ
                </Text>
                <Text style={styles.withdrawalSummarySub}>ค่ารอบ 100%</Text>
              </View>

              <View style={styles.withdrawalSummaryCard}>
                <Text style={styles.withdrawalSummaryLabel}>🏬 ร้านค้าขอถอน</Text>
                <Text style={styles.withdrawalSummaryVal}>
                  {pendingWithdrawalSummary.merchantCount} รายการ
                </Text>
                <Text style={styles.withdrawalSummarySub}>ยอดขายหลังหัก GP 7%</Text>
              </View>
            </View>

            {/* Filter Tabs - Status */}
            <View style={styles.withdrawalFilterTabs}>
              <TouchableOpacity
                style={[
                  styles.withdrawalFilterTab,
                  withdrawalStatusFilter === 'pending' && styles.withdrawalFilterTabActive,
                ]}
                onPress={() => setWithdrawalStatusFilter('pending')}
              >
                <Text
                  style={[
                    styles.withdrawalFilterTabText,
                    withdrawalStatusFilter === 'pending' && styles.withdrawalFilterTabTextActive,
                  ]}
                >
                  ⏳ รอโอน ({withdrawalStatusCounts.pending})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.withdrawalFilterTab,
                  withdrawalStatusFilter === 'completed' && styles.withdrawalFilterTabActive,
                ]}
                onPress={() => setWithdrawalStatusFilter('completed')}
              >
                <Text
                  style={[
                    styles.withdrawalFilterTabText,
                    withdrawalStatusFilter === 'completed' && styles.withdrawalFilterTabTextActive,
                  ]}
                >
                  ✅ โอนแล้ว ({withdrawalStatusCounts.completed})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.withdrawalFilterTab,
                  withdrawalStatusFilter === 'rejected' && styles.withdrawalFilterTabActive,
                ]}
                onPress={() => setWithdrawalStatusFilter('rejected')}
              >
                <Text
                  style={[
                    styles.withdrawalFilterTabText,
                    withdrawalStatusFilter === 'rejected' && styles.withdrawalFilterTabTextActive,
                  ]}
                >
                  ❌ ปฏิเสธ ({withdrawalStatusCounts.rejected})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.withdrawalFilterTab,
                  withdrawalStatusFilter === 'all' && styles.withdrawalFilterTabActive,
                ]}
                onPress={() => setWithdrawalStatusFilter('all')}
              >
                <Text
                  style={[
                    styles.withdrawalFilterTabText,
                    withdrawalStatusFilter === 'all' && styles.withdrawalFilterTabTextActive,
                  ]}
                >
                  ทั้งหมด ({withdrawalStatusCounts.all})
                </Text>
              </TouchableOpacity>
            </View>

            {/* Sub-filter: Requester Type */}
            <View style={styles.withdrawalTypeRow}>
              <Text style={styles.withdrawalTypeLabel}>ผู้ขอถอน:</Text>
              <TouchableOpacity
                style={[
                  styles.withdrawalTypePill,
                  withdrawalTypeFilter === 'all' && styles.withdrawalTypePillActive,
                ]}
                onPress={() => setWithdrawalTypeFilter('all')}
              >
                <Text
                  style={[
                    styles.withdrawalTypePillText,
                    withdrawalTypeFilter === 'all' && styles.withdrawalTypePillTextActive,
                  ]}
                >
                  ทั้งหมด
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.withdrawalTypePill,
                  withdrawalTypeFilter === 'rider' && styles.withdrawalTypePillActive,
                ]}
                onPress={() => setWithdrawalTypeFilter('rider')}
              >
                <Text
                  style={[
                    styles.withdrawalTypePillText,
                    withdrawalTypeFilter === 'rider' && styles.withdrawalTypePillTextActive,
                  ]}
                >
                  🛵 ไรเดอร์ ({withdrawalStatusCounts.riders})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.withdrawalTypePill,
                  withdrawalTypeFilter === 'merchant' && styles.withdrawalTypePillActive,
                ]}
                onPress={() => setWithdrawalTypeFilter('merchant')}
              >
                <Text
                  style={[
                    styles.withdrawalTypePillText,
                    withdrawalTypeFilter === 'merchant' && styles.withdrawalTypePillTextActive,
                  ]}
                >
                  🏬 ร้านค้า ({withdrawalStatusCounts.merchants})
                </Text>
              </TouchableOpacity>
            </View>

            {/* Requests List */}
            <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}>
              {filteredWithdrawals.length === 0 ? (
                <View style={styles.emptyWithdrawalBox}>
                  <Text style={{ fontSize: 32, marginBottom: 8 }}>📭</Text>
                  <Text style={styles.emptyWithdrawalText}>ไม่พบรายการคำขอถอนเงินในหมวดนี้</Text>
                  <Text style={styles.emptyWithdrawalSub}>
                    เมื่อไรเดอร์หรือร้านค้ากดแจ้งถอนเงิน รายการจะแสดงขึ้นที่นี่พร้อมแจ้งเตือนแอดมินทันที
                  </Text>
                </View>
              ) : (
                filteredWithdrawals.map((item) => (
                  <View key={item.id} style={styles.withdrawalItemCard}>
                    {/* Header Row */}
                    <View style={styles.withdrawalCardHeader}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                        <View
                          style={[
                            styles.rolePill,
                            item.requester_type === 'rider'
                              ? styles.rolePillRider
                              : styles.rolePillMerchant,
                          ]}
                        >
                          <Text
                            style={[
                              styles.rolePillText,
                              item.requester_type === 'rider'
                                ? styles.rolePillTextRider
                                : styles.rolePillTextMerchant,
                            ]}
                          >
                            {item.requester_type === 'rider' ? '🛵 ไรเดอร์' : '🏬 ร้านค้า'}
                          </Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.withdrawalRequesterName}>
                            {item.requester_name}
                          </Text>
                          <Text style={styles.withdrawalRequesterSub}>
                            {item.shop_name || item.vehicle_plate || 'สมาชิก Dumri'} • 📞 {item.requester_phone}
                          </Text>
                        </View>
                      </View>

                      {/* Status Tag */}
                      <View
                        style={[
                          styles.withdrawalStatusBadge,
                          item.status === 'pending'
                            ? styles.withdrawalStatusPending
                            : item.status === 'completed'
                            ? styles.withdrawalStatusCompleted
                            : styles.withdrawalStatusRejected,
                        ]}
                      >
                        <Text
                          style={[
                            styles.withdrawalStatusText,
                            item.status === 'pending'
                              ? styles.withdrawalStatusTextPending
                              : item.status === 'completed'
                              ? styles.withdrawalStatusTextCompleted
                              : styles.withdrawalStatusTextRejected,
                          ]}
                        >
                          {item.status === 'pending'
                            ? '⏳ รอโอนเงิน'
                            : item.status === 'completed'
                            ? '✅ โอนเงินแล้ว'
                            : '❌ ปฏิเสธคำขอ'}
                        </Text>
                      </View>
                    </View>

                    {/* Middle Info Row: Amount & Bank details */}
                    <View style={styles.withdrawalCardBody}>
                      <View style={styles.withdrawalAmountCol}>
                        <Text style={styles.withdrawalAmountLabel}>ยอดเงินที่ขอถอน</Text>
                        <Text style={styles.withdrawalAmountValue}>
                          ฿{item.amount.toLocaleString()}
                        </Text>
                        <Text style={styles.withdrawalDateText}>
                          คำขอ: {new Date(item.created_at).toLocaleDateString('th-TH')}{' '}
                          {new Date(item.created_at).toLocaleTimeString('th-TH', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          น.
                        </Text>
                      </View>

                      <View style={styles.withdrawalBankCol}>
                        <Text style={styles.withdrawalBankLabel}>ข้อมูลบัญชีปลายทาง</Text>
                        <Text style={styles.withdrawalBankName}>{item.bank_name}</Text>
                        <Text style={styles.withdrawalAccountNo}>{item.account_number}</Text>
                        <Text style={styles.withdrawalAccountHolder}>
                          ชื่อ: {item.account_holder_name}
                        </Text>
                      </View>
                    </View>

                    {/* Completed / Rejected Details */}
                    {item.status === 'completed' && (
                      <View style={styles.completedDetailBox}>
                        <Text style={styles.completedRefText}>
                          🧾 รหัสอ้างอิงโอนเงิน: <Text style={{ color: '#4ADE80', fontWeight: 'bold' }}>{item.transfer_ref}</Text>
                        </Text>
                        {item.completed_at && (
                          <Text style={styles.completedTimeText}>
                            โอนสำเร็จเมื่อ: {new Date(item.completed_at).toLocaleDateString('th-TH')}{' '}
                            {new Date(item.completed_at).toLocaleTimeString('th-TH', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}{' '}
                            น.
                          </Text>
                        )}
                        {item.admin_note && (
                          <Text style={styles.adminNoteText}>บันทึก: {item.admin_note}</Text>
                        )}
                      </View>
                    )}

                    {item.status === 'rejected' && (
                      <View style={styles.rejectedDetailBox}>
                        <Text style={styles.rejectedReasonText}>
                          ⚠️ เหตุผลการปฏิเสธ: {item.reject_reason}
                        </Text>
                        <Text style={styles.rejectedRefundNotice}>
                          * คืนยอดเงิน ฿{item.amount.toLocaleString()} กลับเข้ากระเป๋าเรียบร้อยแล้ว
                        </Text>
                      </View>
                    )}

                    {/* Action Buttons for Pending */}
                    {item.status === 'pending' && (
                      <View style={styles.withdrawalActionRow}>
                        <TouchableOpacity
                          style={styles.transferActionBtn}
                          onPress={() => handleOpenTransferModal(item)}
                          activeOpacity={0.85}
                        >
                          <Text style={styles.transferActionBtnText}>
                            💳 ทำการโอนเงินตามยอดถอน (฿{item.amount.toLocaleString()})
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.rejectActionBtn}
                          onPress={() => handleOpenRejectModal(item)}
                          activeOpacity={0.85}
                        >
                          <Text style={styles.rejectActionBtnText}>❌ ปฏิเสธ</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                ))
              )}
            </ScrollView>

            {/* Modal Footer */}
            <View style={styles.monthlyModalFooter}>
              <TouchableOpacity
                style={styles.monthlyCloseBtn}
                onPress={() => setShowWithdrawalModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.monthlyCloseBtnText}>ปิดหน้าต่างจัดการยอดถอน</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Sub-modal: Confirm Transfer */}
      <Modal
        visible={showTransferConfirmModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowTransferConfirmModal(false)}
      >
        <View style={styles.subModalBackdrop}>
          <View style={styles.subModalCard}>
            <View style={styles.subModalHeader}>
              <Text style={{ fontSize: 24, marginRight: 8 }}>💳</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.subModalTitle}>ยืนยันการโอนเงินตามยอดถอน</Text>
                <Text style={styles.subModalSubtitle}>
                  โอนตามยอดที่แจ้งถอนเข้ามา ไม่ใช้การโอนตามรอบ
                </Text>
              </View>
            </View>

            {selectedWithdrawal && (
              <View style={styles.subModalContentBox}>
                <View style={styles.subModalDetailRow}>
                  <Text style={styles.subModalDetailLabel}>ผู้รับเงิน:</Text>
                  <Text style={styles.subModalDetailVal}>
                    {selectedWithdrawal.requester_name} ({selectedWithdrawal.requester_type === 'rider' ? 'ไรเดอร์' : 'ร้านค้า'})
                  </Text>
                </View>

                <View style={styles.subModalDetailRow}>
                  <Text style={styles.subModalDetailLabel}>ปลายทาง:</Text>
                  <Text style={styles.subModalDetailVal}>
                    {selectedWithdrawal.bank_name}
                  </Text>
                </View>

                <View style={styles.subModalDetailRow}>
                  <Text style={styles.subModalDetailLabel}>เลขบัญชี/พร้อมเพย์:</Text>
                  <Text style={[styles.subModalDetailVal, { color: '#FACC15', fontWeight: 'bold' }]}>
                    {selectedWithdrawal.account_number}
                  </Text>
                </View>

                <View style={styles.subModalDetailRow}>
                  <Text style={styles.subModalDetailLabel}>ชื่อบัญชี:</Text>
                  <Text style={styles.subModalDetailVal}>
                    {selectedWithdrawal.account_holder_name}
                  </Text>
                </View>

                <View style={styles.subModalAmountHero}>
                  <Text style={styles.subModalAmountHeroLabel}>ยอดเงินที่ต้องโอนสุทธิ</Text>
                  <Text style={styles.subModalAmountHeroVal}>
                    ฿{selectedWithdrawal.amount.toLocaleString()}
                  </Text>
                </View>

                <Text style={styles.inputFieldLabel}>รหัสอ้างอิงการโอนเงิน (Transfer Reference):</Text>
                <TextInput
                  style={styles.subModalInput}
                  value={transferRefInput}
                  onChangeText={setTransferRefInput}
                  placeholder="เช่น TRF-20261110-8842"
                  placeholderTextColor="#71717A"
                />

                <Text style={styles.inputFieldLabel}>บันทึกช่วยจำแอดมิน (ไม่บังคับ):</Text>
                <TextInput
                  style={styles.subModalInput}
                  value={adminNoteInput}
                  onChangeText={setAdminNoteInput}
                  placeholder="เช่น โอนผ่าน K-Biz เรียบร้อย"
                  placeholderTextColor="#71717A"
                />
              </View>
            )}

            <View style={styles.subModalBtnRow}>
              <TouchableOpacity
                style={styles.subModalCancelBtn}
                onPress={() => setShowTransferConfirmModal(false)}
                disabled={processingWithdrawal}
              >
                <Text style={styles.subModalCancelText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.subModalConfirmBtn}
                onPress={handleConfirmTransfer}
                disabled={processingWithdrawal}
              >
                {processingWithdrawal ? (
                  <ActivityIndicator color="#000000" size="small" />
                ) : (
                  <Text style={styles.subModalConfirmText}>
                    ✅ ยืนยันว่าได้โอนเงินแล้ว
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Sub-modal: Reject Request */}
      <Modal
        visible={showRejectModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowRejectModal(false)}
      >
        <View style={styles.subModalBackdrop}>
          <View style={styles.subModalCard}>
            <View style={styles.subModalHeader}>
              <Text style={{ fontSize: 24, marginRight: 8 }}>❌</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.subModalTitle}>ปฏิเสธคำขอถอนเงิน</Text>
                <Text style={styles.subModalSubtitle}>
                  ยอดเงินจะถูกคืนกลับเข้ากระเป๋าเงินของผู้ขอทันที
                </Text>
              </View>
            </View>

            {selectedWithdrawal && (
              <View style={styles.subModalContentBox}>
                <View style={styles.subModalDetailRow}>
                  <Text style={styles.subModalDetailLabel}>ผู้ขอถอน:</Text>
                  <Text style={styles.subModalDetailVal}>
                    {selectedWithdrawal.requester_name}
                  </Text>
                </View>

                <View style={styles.subModalDetailRow}>
                  <Text style={styles.subModalDetailLabel}>ยอดเงินที่ขอถอน:</Text>
                  <Text style={[styles.subModalDetailVal, { color: '#F87171', fontWeight: 'bold' }]}>
                    ฿{selectedWithdrawal.amount.toLocaleString()}
                  </Text>
                </View>

                <Text style={styles.inputFieldLabel}>ระบุเหตุผลในการปฏิเสธคำขอ:</Text>
                <TextInput
                  style={[styles.subModalInput, { height: 70, textAlignVertical: 'top' }]}
                  multiline
                  value={rejectReasonInput}
                  onChangeText={setRejectReasonInput}
                  placeholder="ระบุเหตุผล เช่น ข้อมูลบัญชีไม่ถูกต้อง หรือชื่อบัญชีไม่ตรง"
                  placeholderTextColor="#71717A"
                />
              </View>
            )}

            <View style={styles.subModalBtnRow}>
              <TouchableOpacity
                style={styles.subModalCancelBtn}
                onPress={() => setShowRejectModal(false)}
                disabled={processingWithdrawal}
              >
                <Text style={styles.subModalCancelText}>ยกเลิก</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.subModalConfirmBtn, { backgroundColor: '#EF4444' }]}
                onPress={handleConfirmReject}
                disabled={processingWithdrawal}
              >
                {processingWithdrawal ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={[styles.subModalConfirmText, { color: '#FFFFFF' }]}>
                    ❌ ปฏิเสธและคืนเงินเข้ากระเป๋า
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#050505',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    backgroundColor: '#0A0A0A',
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
  brandTitle: {
    color: '#FACC15',
    fontSize: 18,
    fontWeight: '900',
    letterSpacing: 1,
    marginRight: 8,
  },
  portalBadge: {
    backgroundColor: '#1E1E22',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#2F2F35',
  },
  portalText: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '800',
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#1E1E22',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: '#A1A1AA',
    fontSize: 13,
    marginTop: 12,
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  newMerchantNotificationBanner: {
    backgroundColor: '#1E1B13',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
  },
  newMerchantNotifTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  newMerchantBadge: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  newMerchantBadgeText: {
    color: '#000000',
    fontSize: 11,
    fontWeight: '900',
  },
  newMerchantNotifTime: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '600',
  },
  newMerchantNotifTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
    marginBottom: 4,
  },
  newMerchantNotifSub: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
  newMerchantNotifInfo: {
    color: '#A1A1AA',
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 10,
  },
  newMerchantNotifFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  newMerchantNotifPill: {
    flex: 1,
    backgroundColor: '#141416',
    borderWidth: 1,
    borderColor: '#2E2E33',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  newMerchantNotifPillText: {
    color: '#D4D4D8',
    fontSize: 11,
  },
  newMerchantNotifBtn: {
    backgroundColor: '#4ADE80',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  newMerchantNotifBtnText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '900',
  },
  alertCard: {
    backgroundColor: '#161310',
    borderWidth: 1,
    borderColor: '#78350F',
    borderRadius: 16,
    padding: 16,
    marginBottom: 20,
  },
  alertHeader: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FACC15',
  },
  categoryAlertRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  categoryAlertRowGreen: {
    backgroundColor: 'rgba(74, 222, 128, 0.06)',
  },
  categoryAlertRowOrange: {
    backgroundColor: 'rgba(251, 146, 60, 0.06)',
  },
  categoryAlertRowAmber: {
    backgroundColor: 'rgba(245, 158, 11, 0.08)',
  },
  categoryAlertRowGold: {
    backgroundColor: 'rgba(250, 204, 21, 0.06)',
  },
  categoryAlertRowBlue: {
    backgroundColor: 'rgba(96, 165, 250, 0.06)',
  },
  categoryIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryAlertTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  categoryAlertSub: {
    fontSize: 11,
    color: '#D4D4D8',
    marginTop: 3,
  },
  categoryAlertSubMuted: {
    fontSize: 11,
    color: '#71717A',
    marginTop: 3,
  },
  categoryAlertBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeGreen: {
    backgroundColor: '#4ADE80',
  },
  badgeOrange: {
    backgroundColor: '#FB923C',
  },
  badgeAmber: {
    backgroundColor: '#F59E0B',
  },
  badgeGold: {
    backgroundColor: '#FACC15',
  },
  badgeBlue: {
    backgroundColor: '#60A5FA',
  },
  badgeInactive: {
    backgroundColor: '#27272A',
  },
  categoryAlertBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  alertRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  alertLabel: {
    fontSize: 13,
    color: '#E4E4E7',
    fontWeight: '600',
    flex: 1,
  },
  alertBadge: {
    backgroundColor: '#27272A',
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  alertBadgeHighlight: {
    backgroundColor: '#EF4444',
  },
  alertBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  alertBadgeTextHighlight: {
    color: '#FFFFFF',
    fontWeight: '900',
  },
  alertDivider: {
    height: 1,
    backgroundColor: '#292524',
    marginVertical: 8,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 12,
  },
  todayHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  viewBreakdownHeaderBtn: {
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#FACC15',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  viewBreakdownHeaderText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '800',
  },
  statsGrid: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  statCard: {
    flex: 1,
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
  },
  statCardClickable: {
    flex: 1,
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#2F2F36',
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
  },
  statClickHint: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FACC15',
    marginTop: 6,
  },
  statIcon: {
    fontSize: 20,
    marginBottom: 4,
  },
  statLabel: {
    fontSize: 12,
    color: '#A1A1AA',
    marginBottom: 4,
    textAlign: 'center',
  },
  statVal: {
    fontSize: 16,
    fontWeight: '900',
    color: '#FFFFFF',
    textAlign: 'center',
  },
  fleetRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  fleetCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 14,
    padding: 14,
  },
  fleetIcon: {
    fontSize: 26,
    marginRight: 10,
  },
  fleetVal: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  fleetLabel: {
    fontSize: 13,
    color: '#71717A',
  },
  monthlyCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 16,
    padding: 16,
    marginBottom: 20,
  },
  monthlyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 12,
  },
  monthlyGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  monthlySub: {
    fontSize: 13,
    color: '#A1A1AA',
    marginBottom: 4,
  },
  monthlyAmount: {
    fontSize: 22,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  ordersSection: {
    marginTop: 6,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#121214',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#222225',
    paddingHorizontal: 12,
    height: 46,
    marginBottom: 14,
  },
  searchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 14,
  },
  searchBtn: {
    padding: 6,
  },
  orderItemCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  orderItemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  orderItemNo: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FACC15',
  },
  orderStatusBadge: {
    backgroundColor: '#1E1E22',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  orderStatusText: {
    fontSize: 13,
    color: '#D4D4D8',
    fontWeight: '700',
  },
  orderItemShop: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  orderItemCust: {
    fontSize: 13,
    color: '#71717A',
  },
  orderItemDivider: {
    height: 1,
    backgroundColor: '#1F1F23',
    marginVertical: 10,
  },
  orderItemFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  orderItemAmount: {
    fontSize: 12,
    color: '#FFFFFF',
    fontWeight: '700',
  },
  orderItemGp: {
    fontSize: 12,
    color: '#4ADE80',
    fontWeight: '700',
  },
  logoutButton: {
    marginTop: 20,
    marginBottom: 30,
    backgroundColor: '#1E1212',
    borderWidth: 1,
    borderColor: '#7F1D1D',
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
  mapPillBadge: {
    backgroundColor: '#27272A',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  mapPillText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '700',
  },
  liveTrackingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#1E3A8A',
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
    gap: 12,
  },
  liveTrackingLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  livePulseDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#22C55E',
  },
  liveTrackingTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  liveBadgeOnline: {
    backgroundColor: '#15803D',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  liveBadgeOnlineText: {
    fontSize: 10,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  liveTrackingSubtitle: {
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 2,
  },
  liveTrackingActionBtn: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    alignSelf: 'center',
  },
  liveTrackingActionText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  modalSafeContainer: {
    flex: 1,
    backgroundColor: '#09090B',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 14,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
    backgroundColor: '#121214',
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  modalSubtitle: {
    fontSize: 12,
    color: '#A1A1AA',
    marginTop: 2,
  },
  modalCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCloseText: {
    fontSize: 16,
    color: '#E4E4E7',
    fontWeight: '700',
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#121214',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
    gap: 8,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#1E1E22',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: {
    backgroundColor: '#FACC15',
  },
  tabText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  tabTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  modalBody: {
    flex: 1,
    padding: 16,
  },
  mapFrameCard: {
    backgroundColor: '#121214',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 12,
    marginBottom: 16,
  },
  mapFrameHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  mapPinIcon: {
    fontSize: 22,
  },
  mapTargetTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  mapCoordsText: {
    fontSize: 11,
    color: '#71717A',
    marginTop: 1,
  },
  openExternalMapBtn: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#38BDF8',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  openExternalMapText: {
    color: '#38BDF8',
    fontSize: 12,
    fontWeight: '800',
  },
  nativeMapPlaceholder: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nativeMapTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 4,
  },
  nativeMapDesc: {
    color: '#A1A1AA',
    fontSize: 12,
    marginBottom: 14,
  },
  openExternalMapBtnLarge: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  openExternalMapTextLarge: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '800',
  },
  fleetListSection: {
    marginTop: 4,
  },
  listSectionHeader: {
    marginBottom: 10,
  },
  listSectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  listSectionHint: {
    fontSize: 12,
    color: '#71717A',
    marginTop: 2,
  },
  itemCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  itemCardSelected: {
    borderColor: '#FACC15',
    backgroundColor: '#18181B',
  },
  itemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  riderAvatarBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shopAvatarBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#1E293B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  riderAvatarText: {
    fontSize: 18,
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  itemMeta: {
    fontSize: 12,
    color: '#A1A1AA',
    marginTop: 1,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusPillGreen: {
    backgroundColor: '#052E16',
    borderWidth: 1,
    borderColor: '#15803D',
  },
  statusPillYellow: {
    backgroundColor: '#422006',
    borderWidth: 1,
    borderColor: '#A16207',
  },
  statusPillRed: {
    backgroundColor: '#450A0A',
    borderWidth: 1,
    borderColor: '#B91C1C',
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  statusPillTextGreen: {
    color: '#4ADE80',
  },
  statusPillTextYellow: {
    color: '#FDE047',
  },
  statusPillTextRed: {
    color: '#F87171',
  },
  itemTelemetryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 4,
  },
  itemTelemetryText: {
    fontSize: 12,
    color: '#D4D4D8',
    flex: 1,
  },
  telemetryBadges: {
    flexDirection: 'row',
    gap: 6,
  },
  telemetryTag: {
    fontSize: 11,
    color: '#A1A1AA',
    backgroundColor: '#1E1E22',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  itemDivider: {
    height: 1,
    backgroundColor: '#1F1F23',
    marginVertical: 10,
  },
  itemActionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  actionBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnMap: {
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  actionBtnActive: {
    borderColor: '#FACC15',
    backgroundColor: '#372E08',
  },
  actionBtnTextActive: {
    color: '#FACC15',
    fontWeight: '800',
  },
  resetFocusBtn: {
    backgroundColor: '#27272A',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#52525B',
  },
  resetFocusText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '800',
  },
  actionBtnExternal: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#38BDF8',
  },
  actionBtnMessage: {
    backgroundColor: '#14532D',
    borderWidth: 1,
    borderColor: '#22C55E',
  },
  actionBtnCall: {
    backgroundColor: '#312E81',
    borderWidth: 1,
    borderColor: '#6366F1',
  },
  actionBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  actionBtnTextMessage: {
    fontSize: 12,
    fontWeight: '800',
    color: '#86EFAC',
  },
  actionBtnTextCall: {
    fontSize: 12,
    fontWeight: '800',
    color: '#C7D2FE',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'flex-end',
  },
  dispatchModalContent: {
    backgroundColor: '#121214',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 18,
    maxHeight: '90%',
  },
  dispatchModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  dispatchModalTitle: {
    fontSize: 17,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  dispatchModalSub: {
    fontSize: 12,
    color: '#A1A1AA',
    marginTop: 2,
  },
  targetRiderCard: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 14,
  },
  targetRiderName: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  targetRiderMeta: {
    fontSize: 12,
    color: '#A1A1AA',
    marginTop: 1,
  },
  targetRiderLocation: {
    fontSize: 12,
    color: '#4ADE80',
    marginTop: 2,
    fontWeight: '600',
  },
  quickChipTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#E4E4E7',
    marginBottom: 6,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  quickChip: {
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  quickChipText: {
    fontSize: 12,
    color: '#D4D4D8',
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#E4E4E7',
    marginBottom: 6,
  },
  messageTextInput: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#3F3F46',
    padding: 12,
    color: '#FFFFFF',
    fontSize: 14,
    minHeight: 70,
    textAlignVertical: 'top',
    marginBottom: 12,
  },
  sendDispatchBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  sendDispatchBtnDisabled: {
    opacity: 0.5,
  },
  sendDispatchText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  historyTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  historyList: {
    maxHeight: 140,
  },
  emptyHistoryText: {
    fontSize: 12,
    color: '#71717A',
    fontStyle: 'italic',
    textAlign: 'center',
    paddingVertical: 12,
  },
  historyItem: {
    backgroundColor: '#18181B',
    borderRadius: 8,
    padding: 10,
    marginBottom: 6,
    borderLeftWidth: 3,
    borderLeftColor: '#FACC15',
  },
  historyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  historySender: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FACC15',
  },
  historyTime: {
    fontSize: 10,
    color: '#71717A',
  },
  historyText: {
    fontSize: 12,
    color: '#E4E4E7',
  },
  autoDistributeHeaderBtn: {
    backgroundColor: '#78350F',
    borderWidth: 1,
    borderColor: '#FACC15',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  autoDistributeHeaderText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FEF08A',
  },
  autoDistributeQuickBtn: {
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#EAB308',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  autoDistributeQuickText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FACC15',
  },
  viewModeRow: {
    flexDirection: 'row',
    backgroundColor: '#121214',
    paddingHorizontal: 16,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
    gap: 8,
  },
  viewModeBtn: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#3F3F46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewModeBtnActive: {
    backgroundColor: '#27272A',
    borderColor: '#FACC15',
  },
  viewModeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  viewModeTextActive: {
    color: '#FACC15',
    fontWeight: '800',
  },
  actionBtnSetLoc: {
    backgroundColor: '#3730A3',
    borderWidth: 1,
    borderColor: '#818CF8',
  },
  actionBtnTextSetLoc: {
    fontSize: 12,
    fontWeight: '800',
    color: '#E0E7FF',
  },
  setLocModalContent: {
    backgroundColor: '#121214',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 18,
    maxHeight: '92%',
  },
  presetChip: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  presetChipText: {
    fontSize: 12,
    color: '#E4E4E7',
    fontWeight: '600',
  },
  stepGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  stepBtn: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#D4D4D8',
  },
  inputsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
  },
  coordTextInput: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#FFFFFF',
    fontSize: 14,
    marginBottom: 10,
  },
  saveLocBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
    marginBottom: 8,
  },
  saveLocBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  breakdownModalContent: {
    backgroundColor: '#121214',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#27272A',
    width: '95%',
    maxWidth: 820,
    maxHeight: '90%',
    padding: 20,
  },
  breakdownHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#222225',
  },
  breakdownTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  breakdownSub: {
    fontSize: 12,
    color: '#A1A1AA',
    marginTop: 3,
  },
  breakdownKpiBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: '#18181B',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 12,
    marginVertical: 10,
    justifyContent: 'space-around',
    gap: 8,
  },
  breakdownKpiItem: {
    alignItems: 'center',
    minWidth: 120,
    flex: 1,
  },
  breakdownKpiLabel: {
    fontSize: 11,
    color: '#A1A1AA',
  },
  breakdownKpiVal: {
    fontSize: 16,
    fontWeight: '900',
    color: '#FFFFFF',
    marginTop: 2,
  },
  breakdownKpiDivider: {
    width: 1,
    backgroundColor: '#27272A',
  },
  netPayoutCallout: {
    backgroundColor: '#052E16',
    borderWidth: 1,
    borderColor: '#15803D',
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 12,
    marginBottom: 10,
  },
  netPayoutCalloutText: {
    fontSize: 12,
    color: '#D4D4D8',
    textAlign: 'center',
  },
  breakdownControlsRow: {
    gap: 8,
    marginBottom: 10,
  },
  breakdownSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 38,
  },
  breakdownSearchInput: {
    flex: 1,
    fontSize: 13,
    color: '#FFFFFF',
  },
  breakdownFilterTabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  filterChip: {
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 8,
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  filterChipActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  filterChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#D4D4D8',
  },
  filterChipTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  breakdownListScroll: {
    maxHeight: 460,
  },
  emptyBreakdown: {
    alignItems: 'center',
    paddingVertical: 40,
  },
  emptyBreakdownText: {
    fontSize: 14,
    color: '#A1A1AA',
  },
  shopBreakdownCard: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  shopBreakdownHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shopBreakdownIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shopBreakdownName: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  shopBreakdownMeta: {
    fontSize: 12,
    color: '#A1A1AA',
    marginTop: 1,
  },
  shopBreakdownAddress: {
    fontSize: 11,
    color: '#71717A',
    marginTop: 2,
  },
  gpRateBadge: {
    backgroundColor: '#422006',
    borderWidth: 1,
    borderColor: '#A16207',
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  gpRateText: {
    color: '#FDE047',
    fontSize: 10,
    fontWeight: '800',
  },
  shopMetricsStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: '#121214',
    borderRadius: 10,
    padding: 10,
    marginVertical: 10,
    justifyContent: 'space-between',
    gap: 8,
  },
  shopMetricCol: {
    minWidth: 110,
    flex: 1,
  },
  shopMetricLabel: {
    fontSize: 11,
    color: '#A1A1AA',
  },
  shopMetricVal: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 2,
  },
  toggleOrdersBtn: {
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 8,
    paddingVertical: 7,
    alignItems: 'center',
  },
  toggleOrdersText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '800',
  },
  shopOrdersContainer: {
    marginTop: 10,
    gap: 8,
  },
  orderDetailCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    padding: 10,
  },
  orderDetailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  orderNoBold: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FACC15',
  },
  orderPlacedTime: {
    fontSize: 11,
    color: '#A1A1AA',
  },
  bdOrderStatusBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  bdOrderStatusBadgeGreen: {
    backgroundColor: '#052E16',
    borderWidth: 1,
    borderColor: '#15803D',
  },
  bdOrderStatusBadgeYellow: {
    backgroundColor: '#422006',
    borderWidth: 1,
    borderColor: '#A16207',
  },
  bdOrderStatusBadgeBlue: {
    backgroundColor: '#082F49',
    borderWidth: 1,
    borderColor: '#0284C7',
  },
  bdOrderStatusBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  bdOrderStatusBadgeTextGreen: {
    color: '#4ADE80',
  },
  bdOrderStatusBadgeTextYellow: {
    color: '#FDE047',
  },
  bdOrderStatusBadgeTextBlue: {
    color: '#38BDF8',
  },
  orderCustomerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 3,
  },
  orderCustomerText: {
    fontSize: 11,
    color: '#D4D4D8',
  },
  orderRiderText: {
    fontSize: 11,
    color: '#A1A1AA',
  },
  orderAddressText: {
    fontSize: 11,
    color: '#71717A',
    marginBottom: 6,
  },
  orderItemsList: {
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#222225',
    paddingVertical: 6,
    marginVertical: 4,
  },
  orderItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 1,
  },
  orderItemBullet: {
    color: '#FACC15',
    fontWeight: '900',
  },
  orderItemName: {
    fontSize: 12,
    color: '#E4E4E7',
  },
  orderItemOptions: {
    fontSize: 11,
    color: '#A1A1AA',
  },
  orderItemPrice: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  orderFinRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  orderFinText: {
    fontSize: 11,
    color: '#A1A1AA',
  },
  orderFinBold: {
    fontWeight: '800',
    color: '#FFFFFF',
  },
  breakdownFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#222225',
  },
  breakdownCloseBtn: {
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 22,
  },
  breakdownCloseBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },

  // Monthly Performance Hero & 1-Year History Modal Styles
  annualOverviewCard: {
    backgroundColor: '#0F172A',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#38BDF8',
    marginBottom: 16,
  },
  annualStatusPill: {
    backgroundColor: '#064E3B',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#059669',
  },
  annualStatusPillText: {
    color: '#34D399',
    fontSize: 10,
    fontWeight: '800',
  },
  annualOverviewGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  annualOverviewCol: {
    flex: 1,
    minWidth: 70,
  },
  annualOverviewLabel: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 2,
  },
  annualOverviewVal: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 2,
  },
  annualOverviewSub: {
    color: '#64748B',
    fontSize: 10,
    fontWeight: '500',
  },
  monthlyCardClickable: {
    backgroundColor: '#121214',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 16,
  },
  monthlyHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    flexWrap: 'wrap',
    gap: 8,
  },
  monthlyLiveTag: {
    backgroundColor: '#372E08',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#A16207',
  },
  monthlyLiveTagText: {
    color: '#FACC15',
    fontSize: 10,
    fontWeight: '800',
  },
  monthlyClickBadge: {
    backgroundColor: '#27272A',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  monthlyClickBadgeText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '800',
  },
  monthlySubNote: {
    fontSize: 11,
    color: '#71717A',
    marginTop: 2,
  },
  monthlyModalContent: {
    backgroundColor: '#121214',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#27272A',
    width: '100%',
    maxWidth: 840,
    maxHeight: '92%',
    padding: 20,
  },
  monthlyModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
  },
  monthlyModalTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  monthlyModalSub: {
    fontSize: 12,
    color: '#A1A1AA',
    marginTop: 4,
    lineHeight: 1.4,
  },
  annualBadge: {
    backgroundColor: '#422006',
    borderWidth: 1,
    borderColor: '#CA8A04',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 12,
  },
  annualBadgeText: {
    color: '#FDE047',
    fontSize: 11,
    fontWeight: '800',
  },
  monthlyModalScroll: {
    flex: 1,
  },
  annualHeroCard: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 14,
    marginBottom: 16,
  },
  annualHeroHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  annualHeroTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  annualGrowthPill: {
    backgroundColor: '#052E16',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#15803D',
  },
  annualGrowthText: {
    color: '#4ADE80',
    fontSize: 11,
    fontWeight: '800',
  },
  annualStatsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#0E0E10',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  annualStatBox: {
    flex: 1,
    alignItems: 'center',
  },
  annualStatDivider: {
    width: 1,
    height: 36,
    backgroundColor: '#27272A',
  },
  annualStatLabel: {
    fontSize: 11,
    color: '#94A3B8',
    marginBottom: 2,
  },
  annualStatVal: {
    fontSize: 15,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  annualStatHint: {
    fontSize: 10,
    color: '#71717A',
    marginTop: 2,
  },
  chartContainer: {
    backgroundColor: '#0E0E10',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  chartHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    flexWrap: 'wrap',
    gap: 6,
  },
  chartTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#D4D4D8',
  },
  chartPeakHint: {
    fontSize: 11,
    color: '#FACC15',
    fontWeight: '700',
  },
  chartBarsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 120,
    paddingTop: 8,
    paddingBottom: 4,
    gap: 4,
  },
  chartBarCol: {
    flex: 1,
    alignItems: 'center',
    height: '100%',
    justifyContent: 'flex-end',
  },
  barValText: {
    fontSize: 9,
    color: '#71717A',
    marginBottom: 2,
  },
  barValTextActive: {
    color: '#FACC15',
    fontWeight: '800',
  },
  barTrack: {
    width: '100%',
    maxWidth: 24,
    height: 70,
    backgroundColor: '#18181B',
    borderRadius: 4,
    justifyContent: 'flex-end',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#27272A',
  },
  barFill: {
    width: '100%',
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
  },
  barFillActive: {
    backgroundColor: '#FACC15',
  },
  barFillInactive: {
    backgroundColor: '#38BDF8',
    opacity: 0.7,
  },
  barMonthLabel: {
    fontSize: 10,
    color: '#94A3B8',
    marginTop: 4,
  },
  barMonthLabelActive: {
    color: '#FACC15',
    fontWeight: '800',
  },
  barYearLabel: {
    fontSize: 8,
    color: '#52525B',
  },
  monthPillsSection: {
    marginBottom: 16,
  },
  monthPillsTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#A1A1AA',
    marginBottom: 8,
  },
  monthPillsScroll: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 4,
  },
  monthPill: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
  },
  monthPillActive: {
    backgroundColor: '#FACC15',
    borderColor: '#EAB308',
  },
  monthPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  monthPillTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  monthDetailsCard: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 16,
    marginBottom: 16,
  },
  monthDetailsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
    flexWrap: 'wrap',
    gap: 8,
  },
  monthDetailsTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  monthDetailsSub: {
    fontSize: 11,
    color: '#A1A1AA',
    marginTop: 2,
  },
  currentMonthBadge: {
    backgroundColor: '#372E08',
    borderWidth: 1,
    borderColor: '#CA8A04',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  currentMonthBadgeText: {
    color: '#FACC15',
    fontSize: 10,
    fontWeight: '800',
  },
  momBadge: {
    backgroundColor: '#052E16',
    borderWidth: 1,
    borderColor: '#15803D',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  momBadgeText: {
    color: '#4ADE80',
    fontSize: 11,
    fontWeight: '800',
  },
  monthKpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  monthKpiBox: {
    flex: 1,
    minWidth: 150,
    backgroundColor: '#121214',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 12,
  },
  monthKpiIcon: {
    fontSize: 18,
    marginBottom: 4,
  },
  monthKpiLabel: {
    fontSize: 11,
    color: '#94A3B8',
    marginBottom: 4,
  },
  monthKpiVal: {
    fontSize: 16,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  monthKpiSub: {
    fontSize: 10,
    color: '#71717A',
    marginTop: 2,
  },
  weeklySection: {
    marginTop: 8,
    marginBottom: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#27272A',
  },
  subSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  subSectionTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  subSectionHint: {
    fontSize: 11,
    color: '#71717A',
  },
  weeklyGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  weekCard: {
    flex: 1,
    minWidth: 140,
    backgroundColor: '#121214',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 10,
  },
  weekHeader: {
    marginBottom: 6,
    paddingBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#1E1E22',
  },
  weekName: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FACC15',
  },
  weekDates: {
    fontSize: 9,
    color: '#71717A',
  },
  weekRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginVertical: 2,
  },
  weekMetricLabel: {
    fontSize: 10,
    color: '#A1A1AA',
  },
  weekMetricVal: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  shopsMonthlySection: {
    marginTop: 8,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#27272A',
  },
  monthlyShopCard: {
    backgroundColor: '#121214',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 12,
    marginBottom: 10,
  },
  monthlyShopHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  monthlyShopInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  monthlyShopAvatar: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthlyShopName: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  monthlyShopCat: {
    fontSize: 10,
    color: '#71717A',
  },
  monthlyShopSharePill: {
    backgroundColor: '#18181B',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  monthlyShopShareText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FACC15',
  },
  shareTrack: {
    height: 4,
    backgroundColor: '#1E1E22',
    borderRadius: 2,
    marginBottom: 8,
    overflow: 'hidden',
  },
  shareFill: {
    height: '100%',
    backgroundColor: '#FACC15',
    borderRadius: 2,
  },
  monthlyShopFinanceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#1A1A1E',
  },
  financeCol: {
    flex: 1,
  },
  financeLabel: {
    fontSize: 10,
    color: '#71717A',
    marginBottom: 2,
  },
  financeVal: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  monthlyModalFooter: {
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#27272A',
    marginTop: 8,
  },
  monthlyCloseBtn: {
    backgroundColor: '#27272A',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  monthlyCloseBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },

  // Withdrawal Banner & Modal Styles
  withdrawalBanner: {
    backgroundColor: '#121214',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 14,
    marginBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  withdrawalBannerActive: {
    borderColor: '#FACC15',
    backgroundColor: '#181815',
  },
  withdrawalBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  withdrawalIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  withdrawalBannerTitle: {
    fontSize: 15,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  withdrawalPendingBadge: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  withdrawalPendingBadgeText: {
    fontSize: 10,
    fontWeight: '900',
    color: '#000000',
  },
  withdrawalCompletedBadge: {
    backgroundColor: '#27272A',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  withdrawalCompletedBadgeText: {
    fontSize: 10,
    color: '#A1A1AA',
  },
  withdrawalBannerSubtitle: {
    fontSize: 11,
    color: '#A1A1AA',
    marginTop: 2,
  },
  withdrawalBannerRightBtn: {
    backgroundColor: '#27272A',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  withdrawalBannerRightBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FACC15',
  },
  withdrawalModalContent: {
    backgroundColor: '#121214',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#27272A',
    maxHeight: '92%',
    padding: 16,
    width: '100%',
    maxWidth: Platform.OS === 'web' ? 760 : undefined,
    alignSelf: 'center',
    flex: 1,
  },
  onDemandTag: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  onDemandTagText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FACC15',
  },
  withdrawalSummaryGrid: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  withdrawalSummaryCard: {
    flex: 1,
    backgroundColor: '#18181B',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  withdrawalSummaryLabel: {
    fontSize: 11,
    color: '#A1A1AA',
    marginBottom: 4,
  },
  withdrawalSummaryVal: {
    fontSize: 16,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  withdrawalSummarySub: {
    fontSize: 10,
    color: '#71717A',
    marginTop: 2,
  },
  withdrawalFilterTabs: {
    flexDirection: 'row',
    backgroundColor: '#18181B',
    borderRadius: 10,
    padding: 3,
    marginBottom: 10,
  },
  withdrawalFilterTab: {
    flex: 1,
    paddingVertical: 7,
    alignItems: 'center',
    borderRadius: 7,
  },
  withdrawalFilterTabActive: {
    backgroundColor: '#27272A',
  },
  withdrawalFilterTabText: {
    fontSize: 11,
    color: '#71717A',
    fontWeight: '600',
  },
  withdrawalFilterTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  withdrawalTypeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 12,
  },
  withdrawalTypeLabel: {
    fontSize: 11,
    color: '#71717A',
  },
  withdrawalTypePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 14,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
  },
  withdrawalTypePillActive: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    borderColor: '#FACC15',
  },
  withdrawalTypePillText: {
    fontSize: 11,
    color: '#A1A1AA',
    fontWeight: '600',
  },
  withdrawalTypePillTextActive: {
    color: '#FACC15',
    fontWeight: '800',
  },
  emptyWithdrawalBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
    paddingHorizontal: 20,
  },
  emptyWithdrawalText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#A1A1AA',
    marginBottom: 4,
  },
  emptyWithdrawalSub: {
    fontSize: 11,
    color: '#71717A',
    textAlign: 'center',
  },
  withdrawalItemCard: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 14,
    marginBottom: 12,
  },
  withdrawalCardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  rolePill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  rolePillRider: {
    backgroundColor: 'rgba(6, 182, 212, 0.15)',
    borderColor: '#06B6D4',
  },
  rolePillMerchant: {
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderColor: '#F59E0B',
  },
  rolePillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  rolePillTextRider: {
    color: '#06B6D4',
  },
  rolePillTextMerchant: {
    color: '#F59E0B',
  },
  withdrawalRequesterName: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  withdrawalRequesterSub: {
    fontSize: 11,
    color: '#A1A1AA',
    marginTop: 1,
  },
  withdrawalStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  withdrawalStatusPending: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  withdrawalStatusCompleted: {
    backgroundColor: 'rgba(74, 222, 128, 0.15)',
    borderWidth: 1,
    borderColor: '#4ADE80',
  },
  withdrawalStatusRejected: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderWidth: 1,
    borderColor: '#EF4444',
  },
  withdrawalStatusText: {
    fontSize: 10,
    fontWeight: '800',
  },
  withdrawalStatusTextPending: {
    color: '#FACC15',
  },
  withdrawalStatusTextCompleted: {
    color: '#4ADE80',
  },
  withdrawalStatusTextRejected: {
    color: '#EF4444',
  },
  withdrawalCardBody: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#121214',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    gap: 12,
  },
  withdrawalAmountCol: {
    flex: 1,
  },
  withdrawalAmountLabel: {
    fontSize: 10,
    color: '#71717A',
    marginBottom: 2,
  },
  withdrawalAmountValue: {
    fontSize: 20,
    fontWeight: '900',
    color: '#FACC15',
  },
  withdrawalDateText: {
    fontSize: 10,
    color: '#71717A',
    marginTop: 4,
  },
  withdrawalBankCol: {
    flex: 1.2,
    borderLeftWidth: 1,
    borderLeftColor: '#27272A',
    paddingLeft: 12,
  },
  withdrawalBankLabel: {
    fontSize: 10,
    color: '#71717A',
    marginBottom: 2,
  },
  withdrawalBankName: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  withdrawalAccountNo: {
    fontSize: 13,
    fontWeight: '900',
    color: '#4ADE80',
    letterSpacing: 0.5,
    marginTop: 2,
  },
  withdrawalAccountHolder: {
    fontSize: 11,
    color: '#A1A1AA',
    marginTop: 2,
  },
  completedDetailBox: {
    backgroundColor: 'rgba(74, 222, 128, 0.08)',
    borderRadius: 8,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(74, 222, 128, 0.25)',
    marginBottom: 8,
  },
  completedRefText: {
    fontSize: 12,
    color: '#FFFFFF',
  },
  completedTimeText: {
    fontSize: 10,
    color: '#A1A1AA',
    marginTop: 2,
  },
  adminNoteText: {
    fontSize: 11,
    color: '#71717A',
    marginTop: 2,
  },
  rejectedDetailBox: {
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
    borderRadius: 8,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.25)',
    marginBottom: 8,
  },
  rejectedReasonText: {
    fontSize: 12,
    color: '#EF4444',
    fontWeight: '600',
  },
  rejectedRefundNotice: {
    fontSize: 10,
    color: '#A1A1AA',
    marginTop: 2,
  },
  withdrawalActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  transferActionBtn: {
    flex: 1,
    backgroundColor: '#FACC15',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  transferActionBtnText: {
    fontSize: 12,
    fontWeight: '900',
    color: '#000000',
  },
  rejectActionBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#EF4444',
    alignItems: 'center',
  },
  rejectActionBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#EF4444',
  },
  subModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  subModalCard: {
    backgroundColor: '#121214',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 18,
    width: '100%',
    maxWidth: 480,
  },
  subModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  subModalTitle: {
    fontSize: 17,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  subModalSubtitle: {
    fontSize: 11,
    color: '#A1A1AA',
    marginTop: 2,
  },
  subModalContentBox: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
  },
  subModalDetailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
  },
  subModalDetailLabel: {
    fontSize: 12,
    color: '#71717A',
  },
  subModalDetailVal: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  subModalAmountHero: {
    alignItems: 'center',
    paddingVertical: 12,
    marginVertical: 8,
    backgroundColor: '#121214',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  subModalAmountHeroLabel: {
    fontSize: 11,
    color: '#A1A1AA',
    marginBottom: 2,
  },
  subModalAmountHeroVal: {
    fontSize: 26,
    fontWeight: '900',
    color: '#FACC15',
  },
  inputFieldLabel: {
    fontSize: 11,
    color: '#A1A1AA',
    marginTop: 8,
    marginBottom: 4,
  },
  subModalInput: {
    backgroundColor: '#121214',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#3F3F46',
    color: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
  },
  subModalBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  subModalCancelBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 8,
    backgroundColor: '#27272A',
    alignItems: 'center',
  },
  subModalCancelText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  subModalConfirmBtn: {
    flex: 1.5,
    paddingVertical: 11,
    borderRadius: 8,
    backgroundColor: '#4ADE80',
    alignItems: 'center',
  },
  subModalConfirmText: {
    color: '#000000',
    fontWeight: '900',
    fontSize: 13,
  },
});
