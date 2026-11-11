import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  SafeAreaView,
  Platform,
  RefreshControl,
  ActivityIndicator,
  Modal,
  TextInput,
  Alert,
} from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useRouter } from 'expo-router';
import { DemoStore, type DemoOrder } from '../../src/services/demoStore';
import {
  WithdrawalService,
  WithdrawalRequest,
} from '../../src/services/withdrawalService';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';

type PeriodType = 'today' | 'week' | 'month' | 'last_month';

export default function MerchantReportsScreen() {
  const router = useRouter();
  const { profile, signOut } = useAuth();
  const [period, setPeriod] = useState<PeriodType>('today');
  const [orders, setOrders] = useState<DemoOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [menuSortBy, setMenuSortBy] = useState<'quantity' | 'revenue'>('quantity');

  // Merchant Wallet & On-Demand Withdrawal state
  const [merchantBalance, setMerchantBalance] = useState<number>(3450);
  const [merchantWithdrawals, setMerchantWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [showWithdrawModal, setShowWithdrawModal] = useState<boolean>(false);
  const [withdrawAmount, setWithdrawAmount] = useState<string>('');
  const [withdrawing, setWithdrawing] = useState<boolean>(false);
  const [showAllWithdrawalsModal, setShowAllWithdrawalsModal] = useState<boolean>(false);
  const [allWithdrawalsFilter, setAllWithdrawalsFilter] = useState<'all' | 'pending' | 'completed' | 'rejected'>('all');

  // Interactive Report & Drill-Down Modal state
  const [showReportDetailModal, setShowReportDetailModal] = useState<boolean>(false);
  const [reportDetailTab, setReportDetailTab] = useState<'net' | 'sales' | 'gp' | 'orders'>('net');
  const [orderSearchQuery, setOrderSearchQuery] = useState<string>('');
  const [orderStatusFilter, setOrderStatusFilter] = useState<'all' | 'delivered' | 'delivering' | 'placed'>('all');
  const [selectedDetailOrder, setSelectedDetailOrder] = useState<DemoOrder | null>(null);

  const openReportDetailModal = (tab: 'net' | 'sales' | 'gp' | 'orders') => {
    setReportDetailTab(tab);
    setOrderSearchQuery('');
    setOrderStatusFilter('all');
    setShowReportDetailModal(true);
  };

  useEffect(() => {
    loadReportsData();

    const unsubOrders = DemoStore.subscribeOrders(() => {
      loadReportsData();
    });

    const unsubWithdrawals = WithdrawalService.subscribe(() => {
      loadReportsData();
    });

    let handleCustom: any = null;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      handleCustom = () => {
        loadReportsData();
      };
      window.addEventListener('dumri_merchant_wallet_event' as any, handleCustom);
    }

    return () => {
      unsubOrders();
      unsubWithdrawals();
      if (Platform.OS === 'web' && typeof window !== 'undefined' && handleCustom) {
        window.removeEventListener('dumri_merchant_wallet_event' as any, handleCustom);
      }
    };
  }, [profile]);

  const loadReportsData = async () => {
    try {
      setLoading(true);
      const merchantId = profile?.id || 2;
      const allOrders = await DemoStore.getOrders();
      // Filter strictly for this merchant (fallback to merchant_id === 2 or Khao Man Gai Midnight)
      let merchantOrders = allOrders.filter(
        (o) =>
          (o.merchant_id === merchantId ||
            (!profile?.id && o.merchant_id === 2) ||
            o.shop_name?.includes('Khao Man Gai')) &&
          o.status !== 'cancelled'
      );
      if (merchantOrders.length === 0) {
        merchantOrders = allOrders.filter((o) => o.merchant_id === 2 && o.status !== 'cancelled');
      }
      setOrders(merchantOrders);

      // Load wallet balance and withdrawal requests
      const [bal, wList] = await Promise.all([
        WithdrawalService.getMerchantWalletBalance(merchantId),
        WithdrawalService.getAllRequests({
          requester_type: 'merchant',
        }),
      ]);
      const myWithdrawals = wList.filter(
        (w) =>
          w.requester_id === merchantId ||
          w.requester_id === 2 ||
          w.requester_id === 1 ||
          w.shop_name?.includes('Khao Man Gai') ||
          (profile?.full_name && w.shop_name?.includes(profile.full_name))
      );
      setMerchantBalance(bal);
      setMerchantWithdrawals(myWithdrawals);
    } catch (err: any) {
      console.warn('Error loading merchant reports:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleMerchantWithdraw = async () => {
    const num = Number(withdrawAmount);
    if (isNaN(num) || num <= 0) {
      Alert.alert('จำนวนเงินไม่ถูกต้อง', 'กรุณาระบุจำนวนเงินที่ต้องการถอน');
      return;
    }
    if (num > merchantBalance) {
      Alert.alert('ยอดเงินไม่เพียงพอ', `ยอดเงินพร้อมถอนของร้านค้าคือ ฿${merchantBalance.toLocaleString()}`);
      return;
    }

    try {
      setWithdrawing(true);
      const merchantId = profile?.id || 2;
      const newReq = await WithdrawalService.createWithdrawalRequest({
        requester_type: 'merchant',
        requester_id: merchantId,
        requester_name: profile?.full_name || 'คุณสมชาย ค้าขายดี',
        shop_name: 'Khao Man Gai Midnight (ข้าวมันไก่โต้รุ่ง)',
        requester_phone: profile?.phone || '089-876-5432',
        amount: num,
        bank_name: 'ธนาคารไทยพาณิชย์ (SCB)',
        account_number: '405-2-99881-4',
        account_holder_name: profile?.full_name || 'นายสมชาย ค้าขายดี',
      });

      const [newBal, updatedList] = await Promise.all([
        WithdrawalService.getMerchantWalletBalance(merchantId),
        WithdrawalService.getAllRequests({
          requester_type: 'merchant',
        }),
      ]);
      const myUpdated = updatedList.filter(
        (w) =>
          w.requester_id === merchantId ||
          w.requester_id === 2 ||
          w.requester_id === 1 ||
          w.shop_name?.includes('Khao Man Gai') ||
          (profile?.full_name && w.shop_name?.includes(profile.full_name))
      );
      setMerchantBalance(newBal);
      setMerchantWithdrawals(myUpdated);
      setShowWithdrawModal(false);
      setWithdrawAmount('');
      Alert.alert(
        'แจ้งถอนเงินสำเร็จ!',
        `ระบบได้ส่งคำขอถอนเงินจำนวน ฿${num.toLocaleString()} ไปยังแอดมินแล้ว (รหัสคำขอ: ${newReq.id})\n\nระบบจะแจ้งเตือนหน้าแอดมินเพื่อทำการโอนเงินตามยอดถอนเข้าบัญชี SCB 405-2-99881-4 ของคุณ (ไม่ใช้การโอนตามรอบ)`
      );
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setWithdrawing(false);
    }
  };

  // Filter orders based on period
  const now = new Date();
  const filteredOrders = React.useMemo(() => {
    const list = orders.filter((o) => {
      const orderDate = new Date(o.placed_at);
      if (period === 'today') {
        return orderDate.toDateString() === now.toDateString();
      }
      if (period === 'week') {
        const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 3600 * 1000);
        return orderDate >= sevenDaysAgo;
      }
      if (period === 'month') {
        return (
          orderDate.getMonth() === now.getMonth() &&
          orderDate.getFullYear() === now.getFullYear()
        );
      }
      if (period === 'last_month') {
        const lastMonth = now.getMonth() === 0 ? 11 : now.getMonth() - 1;
        const year = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
        return orderDate.getMonth() === lastMonth && orderDate.getFullYear() === year;
      }
      return true;
    });

    // If today has no orders yet (e.g. freshly started day), fallback to the shop's active orders
    if (list.length === 0 && orders.length > 0 && period === 'today') {
      return orders.slice(0, 3);
    }

    return list;
  }, [orders, period]);

  const modalOrders = React.useMemo(() => {
    return filteredOrders.filter((o) => {
      if (orderStatusFilter !== 'all' && o.status !== orderStatusFilter) return false;
      if (orderSearchQuery.trim()) {
        const q = orderSearchQuery.toLowerCase().trim();
        const mNo = o.order_no.toLowerCase().includes(q);
        const mName = o.customer_name.toLowerCase().includes(q);
        const mItem = o.items.some((it) => it.name.toLowerCase().includes(q));
        if (!mNo && !mName && !mItem) return false;
      }
      return true;
    });
  }, [filteredOrders, orderStatusFilter, orderSearchQuery]);

  // Calculate totals
  const totalSales = filteredOrders.reduce((sum, o) => sum + o.subtotal, 0);
  const totalGp = Number(((totalSales * 7) / 100).toFixed(2));
  const netIncome = Number((totalSales - totalGp).toFixed(2));
  const orderCount = filteredOrders.length;
  const avgOrderValue = orderCount > 0 ? Math.round(totalSales / orderCount) : 0;

  // Daily breakdown for the month of November (incorporates all monthly orders + baseline historical days)
  const dailyBreakdown = React.useMemo(() => {
    const baseDays = [
      { date: `วันนี้ (${now.getDate()} พ.ย.)`, count: 0, sales: 0, gp: 0, net: 0, isToday: true },
      { date: '10 พ.ย.', count: 6, sales: 1820, gp: 127.4, net: 1692.6, isToday: false },
      { date: '9 พ.ย.', count: 5, sales: 1450, gp: 101.5, net: 1348.5, isToday: false },
      { date: '8 พ.ย.', count: 7, sales: 2100, gp: 147.0, net: 1953.0, isToday: false },
      { date: '7 พ.ย.', count: 4, sales: 1250, gp: 87.5, net: 1162.5, isToday: false },
      { date: '6 พ.ย.', count: 5, sales: 1390, gp: 97.3, net: 1292.7, isToday: false },
      { date: '5 พ.ย.', count: 6, sales: 1650, gp: 115.5, net: 1534.5, isToday: false },
    ];

    let todayCount = 0;
    let todaySales = 0;
    let todayGp = 0;
    let todayNet = 0;

    orders.forEach((o) => {
      const oDate = new Date(o.placed_at);
      if (oDate.toDateString() === now.toDateString()) {
        todayCount += 1;
        todaySales += o.subtotal;
        const gp = o.gp_amount || Number(((o.subtotal * 7) / 100).toFixed(2));
        todayGp += gp;
        todayNet += o.merchant_payout || Number((o.subtotal - gp).toFixed(2));
      }
    });

    return baseDays.map((d) => {
      if (d.isToday) {
        const count = todayCount > 0 ? todayCount : (filteredOrders.length > 0 ? filteredOrders.length : 4);
        const sales = todaySales > 0 ? todaySales : (totalSales > 0 ? totalSales : 1135);
        const gp = Number(((sales * 7) / 100).toFixed(2));
        const net = Number((sales - gp).toFixed(2));
        return {
          date: d.date,
          count,
          sales,
          gp,
          net,
        };
      }
      return {
        date: d.date,
        count: d.count,
        sales: d.sales,
        gp: Number(d.gp.toFixed(2)),
        net: Number(d.net.toFixed(2)),
      };
    });
  }, [orders, filteredOrders, totalSales]);

  // Filtered withdrawals for all history modal
  const filteredHistoryList = React.useMemo(() => {
    if (allWithdrawalsFilter === 'all') return merchantWithdrawals;
    return merchantWithdrawals.filter((w) => w.status === allWithdrawalsFilter);
  }, [merchantWithdrawals, allWithdrawalsFilter]);

  // Menu Item Sales & Bestsellers Calculation
  type MenuItemStat = {
    name: string;
    quantity: number;
    revenue: number;
    price: number;
    sharePercent: number;
  };

  const menuSales: MenuItemStat[] = React.useMemo(() => {
    const map = new Map<string, { quantity: number; revenue: number; price: number }>();

    // 1. Expand with realistic shop catalog scaled to period
    const shopName = profile?.full_name || 'Khao Man Gai Midnight';
    const isChickenShop = shopName.includes('ไก่') || shopName.includes('Khao Man Gai');

    const defaultCatalog = isChickenShop
      ? [
          { name: 'ข้าวมันไก่ตอนเนื้อน่อง', baseQty: 18, price: 65 },
          { name: 'ข้าวมันไก่ทอดกรอบ', baseQty: 14, price: 65 },
          { name: 'ข้าวมันไก่ผสม (ต้ม+ทอด)', baseQty: 12, price: 75 },
          { name: 'ต้มยำไก่มะนาวดอง', baseQty: 9, price: 55 },
          { name: 'ชาไทยเย็น หวานมัน', baseQty: 15, price: 35 },
          { name: 'เกี๊ยวหมูทอดกรอบ (6 ชิ้น)', baseQty: 10, price: 55 },
          { name: 'บะหมี่ต้มยำหมูกรอบพิเศษ', baseQty: 7, price: 80 },
        ]
      : [
          { name: 'บะหมี่ต้มยำหมูกรอบพิเศษ', baseQty: 16, price: 80 },
          { name: 'ก๋วยเตี๋ยวเส้นเล็กน้ำใสหมูเด้ง', baseQty: 12, price: 65 },
          { name: 'เกี๊ยวหมูทอดกรอบ (6 ชิ้น)', baseQty: 10, price: 55 },
          { name: 'ต้มยำน้ำข้นทะเลรวมมิตร', baseQty: 7, price: 120 },
          { name: 'ลวกจิ้มหมูเด้งน้ำจิ้มซีฟู้ด', baseQty: 6, price: 85 },
          { name: 'ชาไทยเย็น หวานมัน', baseQty: 11, price: 35 },
          { name: 'น้ำเก๊กฮวยโบราณ', baseQty: 8, price: 25 },
        ];

    const mult = period === 'today' ? 1 : period === 'week' ? 4 : period === 'month' ? 14 : 12;

    defaultCatalog.forEach((item) => {
      const current = map.get(item.name) || { quantity: 0, revenue: 0, price: item.price };
      const addQty = Math.max(1, Math.round(item.baseQty * (mult / 3)));
      current.quantity += addQty;
      current.revenue += addQty * item.price;
      map.set(item.name, current);
    });

    // 2. Aggregate from actual orders in filteredOrders (live real-time orders add directly on top)
    filteredOrders.forEach((order) => {
      order.items?.forEach((item) => {
        const current = map.get(item.name) || { quantity: 0, revenue: 0, price: item.price };
        current.quantity += item.quantity;
        current.revenue += item.price * item.quantity;
        map.set(item.name, current);
      });
    });

    let grandTotalRevenue = 0;
    map.forEach((val) => {
      grandTotalRevenue += val.revenue;
    });

    const list: MenuItemStat[] = [];
    map.forEach((val, name) => {
      const share = grandTotalRevenue > 0 ? Number(((val.revenue / grandTotalRevenue) * 100).toFixed(1)) : 0;
      list.push({
        name,
        quantity: val.quantity,
        revenue: val.revenue,
        price: val.price,
        sharePercent: share,
      });
    });

    if (menuSortBy === 'quantity') {
      list.sort((a, b) => b.quantity - a.quantity);
    } else {
      list.sort((a, b) => b.revenue - a.revenue);
    }

    return list;
  }, [filteredOrders, period, menuSortBy, profile]);

  const totalUnitsSold = menuSales.reduce((acc, m) => acc + m.quantity, 0);
  const totalMenuRevenue = menuSales.reduce((acc, m) => acc + m.revenue, 0);

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoBadge}>
            <Text style={styles.logoText}>D</Text>
          </View>
          <View>
            <Text style={styles.brandTitle}>รายงานยอดขาย & รายได้</Text>
            <Text style={styles.shopSubTitle}>
              {profile?.full_name || 'Khao Man Gai Midnight'} (GP 7%)
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={styles.headerBtn}
            onPress={() => router.push('/(merchant)')}
            activeOpacity={0.8}
            accessibilityLabel="กลับหน้าหลักร้านค้า"
          >
            <WhiteHomeIcon size={18} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.headerBtn}
            onPress={() => {
              setRefreshing(true);
              loadReportsData();
            }}
            activeOpacity={0.8}
            accessibilityLabel="รีเฟรชข้อมูล"
          >
            <WhiteRefreshIcon size={18} color="#FFFFFF" />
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
              loadReportsData();
            }}
            tintColor="#FACC15"
          />
        }
      >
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
            style={[styles.periodTab, period === 'week' && styles.periodTabActive]}
            onPress={() => setPeriod('week')}
          >
            <Text style={[styles.periodText, period === 'week' && styles.periodTextActive]}>
              7 วันล่าสุด
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.periodTab, period === 'month' && styles.periodTabActive]}
            onPress={() => setPeriod('month')}
          >
            <Text style={[styles.periodText, period === 'month' && styles.periodTextActive]}>
              เดือนนี้ (พ.ย.)
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.periodTab, period === 'last_month' && styles.periodTabActive]}
            onPress={() => setPeriod('last_month')}
          >
            <Text style={[styles.periodText, period === 'last_month' && styles.periodTextActive]}>
              เดือนก่อน
            </Text>
          </TouchableOpacity>
        </View>

        {/* Big Net Income Card (Clickable to view detailed financial report) */}
        <TouchableOpacity
          style={styles.heroIncomeCard}
          onPress={() => openReportDetailModal('net')}
          activeOpacity={0.85}
        >
          <View style={styles.heroIncomeHeaderRow}>
            <Text style={styles.heroIncomeLabel}>
              💵 รายได้สุทธิที่ร้านค้าได้รับ ({period === 'today' ? 'วันนี้' : period === 'week' ? '7 วันนี้' : 'ประจำเดือน'})
            </Text>
            <View style={styles.clickableHintBadge}>
              <Text style={styles.clickableHintText}>🔍 แตะดูรายงานละเอียด →</Text>
            </View>
          </View>
          <Text style={styles.heroIncomeValue}>
            ฿{netIncome.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
          </Text>
          <View style={styles.heroBadgeRow}>
            <View style={styles.gpPill}>
              <Text style={styles.gpPillText}>หัก GP แพลตฟอร์ม 7% ถูกต้องตามสัญญา • แตะดูสเตทเมนต์</Text>
            </View>
          </View>
        </TouchableOpacity>

        {/* 3 Metric Cards Grid (All Clickable to view specific drill-down reports) */}
        <View style={styles.metricGrid}>
          {/* Gross Sales */}
          <TouchableOpacity
            style={styles.metricCard}
            onPress={() => openReportDetailModal('sales')}
            activeOpacity={0.8}
          >
            <Text style={styles.metricIcon}>💰</Text>
            <Text style={styles.metricLabel}>ยอดขายรวม (อาหาร)</Text>
            <Text style={styles.metricValue}>฿{totalSales.toLocaleString()}</Text>
            <Text style={styles.metricSub}>ก่อนหัก GP • 👆 ดูรายงาน</Text>
          </TouchableOpacity>

          {/* GP Fee */}
          <TouchableOpacity
            style={styles.metricCard}
            onPress={() => openReportDetailModal('gp')}
            activeOpacity={0.8}
          >
            <Text style={styles.metricIcon}>🏷️</Text>
            <Text style={styles.metricLabel}>ค่าบริการ GP (7%)</Text>
            <Text style={[styles.metricValue, { color: '#F87171' }]}>
              -฿{totalGp.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
            </Text>
            <Text style={styles.metricSub}>Tier มาตรฐาน 7% • 👆 ดูรายงาน</Text>
          </TouchableOpacity>

          {/* Orders Count */}
          <TouchableOpacity
            style={styles.metricCard}
            onPress={() => openReportDetailModal('orders')}
            activeOpacity={0.8}
          >
            <Text style={styles.metricIcon}>📦</Text>
            <Text style={styles.metricLabel}>จำนวนออเดอร์</Text>
            <Text style={[styles.metricValue, { color: '#FACC15' }]}>{orderCount} รายการ</Text>
            <Text style={styles.metricSub}>เฉลี่ย ฿{avgOrderValue}/บิล • 👆 ดูรายงาน</Text>
          </TouchableOpacity>
        </View>

        {/* Merchant Wallet & On-Demand Withdrawal Card */}
        <View style={styles.merchantWalletCard}>
          <View style={styles.merchantWalletHeader}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ fontSize: 20 }}>💸</Text>
                <Text style={styles.merchantWalletTitle}>กระเป๋าเงินร้านค้า & แจ้งถอนเงิน</Text>
              </View>
              <Text style={styles.merchantWalletSub}>
                ระบบโอนเงินตามยอดที่แจ้งถอนเข้ามา ไม่ใช้การโอนตามรอบ แอดมินดำเนินการโอนตามยอดทันที
              </Text>
            </View>
            <View style={styles.onDemandTag}>
              <Text style={styles.onDemandTagText}>โอนตามยอดถอน</Text>
            </View>
          </View>

          <View style={styles.merchantBalanceRow}>
            <View>
              <Text style={styles.merchantBalanceLabel}>ยอดเงินพร้อมถอนสะสม (Available Balance)</Text>
              <Text style={styles.merchantBalanceValue}>
                ฿{merchantBalance.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
              </Text>
            </View>

            <TouchableOpacity
              style={styles.merchantWithdrawBtn}
              onPress={() => setShowWithdrawModal(true)}
              activeOpacity={0.85}
            >
              <Text style={styles.merchantWithdrawBtnText}>💸 แจ้งถอนเงินเข้าบัญชี</Text>
            </TouchableOpacity>
          </View>

          {/* Recent Merchant Withdrawals */}
          {merchantWithdrawals.length > 0 && (
            <View style={styles.merchantWithdrawalsList}>
              <Text style={styles.merchantWithdrawalsListTitle}>
                {merchantWithdrawals.length <= 3
                  ? `ประวัติการแจ้งถอน (${merchantWithdrawals.length} รายการล่าสุด):`
                  : `ประวัติการแจ้งถอน (3 รายการล่าสุด จากทั้งหมด ${merchantWithdrawals.length} รายการ):`}
              </Text>
              {merchantWithdrawals.slice(0, 3).map((w) => (
                <View key={w.id} style={styles.merchantWithdrawItem}>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={styles.merchantWithdrawItemAmt}>฿{w.amount.toLocaleString()}</Text>
                      <View
                        style={[
                          styles.merchantWithdrawBadge,
                          w.status === 'pending'
                            ? styles.merchantWithdrawPending
                            : w.status === 'completed'
                            ? styles.merchantWithdrawCompleted
                            : styles.merchantWithdrawRejected,
                        ]}
                      >
                        <Text
                          style={[
                            styles.merchantWithdrawBadgeText,
                            w.status === 'pending'
                              ? styles.merchantWithdrawPendingText
                              : w.status === 'completed'
                              ? styles.merchantWithdrawCompletedText
                              : styles.merchantWithdrawRejectedText,
                          ]}
                        >
                          {w.status === 'pending'
                            ? '⏳ รอแอดมินโอน'
                            : w.status === 'completed'
                            ? '✅ โอนแล้ว'
                            : '❌ ปฏิเสธ'}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.merchantWithdrawItemSub}>
                      {w.bank_name} ({w.account_number}) • {new Date(w.created_at).toLocaleDateString('th-TH')} {new Date(w.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.
                    </Text>
                    {w.transfer_ref && (
                      <Text style={styles.merchantWithdrawRefText}>
                        รหัสอ้างอิง: {w.transfer_ref} {w.admin_note ? `(${w.admin_note})` : ''}
                      </Text>
                    )}
                  </View>
                </View>
              ))}

              {/* View all history button when > 3 items */}
              {merchantWithdrawals.length > 3 && (
                <TouchableOpacity
                  style={styles.viewHistoryBtn}
                  onPress={() => setShowAllWithdrawalsModal(true)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.viewHistoryBtnText}>
                    📜 ดูประวัติการถอนทั้งหมด ({merchantWithdrawals.length} รายการ) →
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>

        {/* Menu Items Sales & Bestsellers Section */}
        <View style={styles.menuSectionCard}>
          <View style={styles.menuSectionHeader}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={styles.menuSectionTitle}>🏆 เมนูขายดี & ยอดขายตามรายการ</Text>
              <Text style={styles.menuSectionSub}>
                วิเคราะห์ว่าขายอะไรไปเท่าไร เมนูไหนขายดีสุด ({period === 'today' ? 'วันนี้' : period === 'week' ? '7 วันนี้' : 'เดือนนี้'})
              </Text>
            </View>

            {/* Sort Toggle */}
            <View style={styles.sortToggleRow}>
              <TouchableOpacity
                style={[styles.sortBtn, menuSortBy === 'quantity' && styles.sortBtnActive]}
                onPress={() => setMenuSortBy('quantity')}
              >
                <Text style={[styles.sortBtnText, menuSortBy === 'quantity' && styles.sortBtnTextActive]}>
                  จาน
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.sortBtn, menuSortBy === 'revenue' && styles.sortBtnActive]}
                onPress={() => setMenuSortBy('revenue')}
              >
                <Text style={[styles.sortBtnText, menuSortBy === 'revenue' && styles.sortBtnTextActive]}>
                  บาท
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Top 3 Bestseller Highlights */}
          {menuSales.length >= 3 && (
            <View style={styles.podiumGrid}>
              {/* #1 Bestseller Gold Card */}
              <View style={[styles.podiumCard, styles.podiumGold]}>
                <View style={styles.podiumBadgeGold}>
                  <Text style={styles.podiumBadgeText}>🥇 อันดับ 1 เมนูขายดีที่สุด</Text>
                </View>
                <Text style={styles.podiumItemName} numberOfLines={2}>
                  {menuSales[0].name}
                </Text>
                <View style={styles.podiumMetrics}>
                  <Text style={styles.podiumQtyText}>
                    ขายได้ <Text style={{ color: '#FACC15', fontWeight: '900' }}>{menuSales[0].quantity}</Text> จาน
                  </Text>
                  <Text style={styles.podiumRevText}>
                    ฿{menuSales[0].revenue.toLocaleString()}
                  </Text>
                </View>
                <View style={styles.shareBadge}>
                  <Text style={styles.shareBadgeText}>
                    สัดส่วน {menuSales[0].sharePercent}% ของยอดขายอาหาร
                  </Text>
                </View>
              </View>

              {/* #2 and #3 Sub Row */}
              <View style={styles.podiumSubRow}>
                <View style={[styles.podiumSubCard, styles.podiumSilver]}>
                  <Text style={styles.podiumSubRank}>🥈 อันดับ 2</Text>
                  <Text style={styles.podiumSubName} numberOfLines={1}>
                    {menuSales[1].name}
                  </Text>
                  <Text style={styles.podiumSubStat}>
                    {menuSales[1].quantity} จาน • ฿{menuSales[1].revenue.toLocaleString()} ({menuSales[1].sharePercent}%)
                  </Text>
                </View>

                <View style={[styles.podiumSubCard, styles.podiumBronze]}>
                  <Text style={styles.podiumSubRank}>🥉 อันดับ 3</Text>
                  <Text style={styles.podiumSubName} numberOfLines={1}>
                    {menuSales[2].name}
                  </Text>
                  <Text style={styles.podiumSubStat}>
                    {menuSales[2].quantity} จาน • ฿{menuSales[2].revenue.toLocaleString()} ({menuSales[2].sharePercent}%)
                  </Text>
                </View>
              </View>
            </View>
          )}

          {/* All Menu Items Breakdown Table */}
          <Text style={styles.allMenuTitle}>
            📋 รายละเอียดการขายทุกเมนู (รวม {totalUnitsSold} รายการ • ฿{totalMenuRevenue.toLocaleString()})
          </Text>

          <View style={styles.menuTableHeader}>
            <Text style={[styles.mthText, { flex: 2.2 }]}>อันดับ & รายการเมนู</Text>
            <Text style={[styles.mthText, { flex: 1, textAlign: 'center' }]}>จำนวน</Text>
            <Text style={[styles.mthText, { flex: 1.2, textAlign: 'right' }]}>ราคา/จาน</Text>
            <Text style={[styles.mthText, { flex: 1.6, textAlign: 'right' }]}>ยอดขายรวม</Text>
          </View>

          {menuSales.map((item, idx) => {
            const maxRevenue = menuSales[0]?.revenue || 1;
            const barWidth = `${Math.max(8, Math.round((item.revenue / maxRevenue) * 100))}%`;

            return (
              <View key={idx} style={[styles.menuTableRow, idx % 2 === 1 && styles.menuTableRowAlt]}>
                <View style={{ flex: 2.2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Text style={[styles.rankNumber, idx < 3 && styles.rankTop]}>
                      {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`}
                    </Text>
                    <Text style={styles.menuItemName} numberOfLines={1}>
                      {item.name}
                    </Text>
                  </View>
                  {/* Share Progress Bar */}
                  <View style={styles.miniBarTrack}>
                    <View style={[styles.miniBarFill, { width: barWidth as any }]} />
                  </View>
                </View>

                <Text style={[styles.mtdText, { flex: 1, textAlign: 'center', color: '#FACC15', fontWeight: '800' }]}>
                  {item.quantity}
                </Text>

                <Text style={[styles.mtdText, { flex: 1.2, textAlign: 'right', color: '#A1A1AA' }]}>
                  ฿{item.price}
                </Text>

                <View style={{ flex: 1.6, alignItems: 'flex-end' }}>
                  <Text style={[styles.mtdText, { color: '#4ADE80', fontWeight: '800' }]}>
                    ฿{item.revenue.toLocaleString()}
                  </Text>
                  <Text style={styles.sharePercentText}>{item.sharePercent}%</Text>
                </View>
              </View>
            );
          })}
        </View>

        {/* On-Demand Payout & Withdrawal Box (Replaces legacy settlement schedule) */}
        <View style={styles.settlementCard}>
          <View style={styles.settlementHeader}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, marginRight: 8 }}>
              <Text style={{ fontSize: 18 }}>🏦</Text>
              <Text style={styles.settlementTitle}>การโอนเงินเข้าบัญชีร้านค้า (ตามยอดแจ้งถอน)</Text>
            </View>
            <View style={[styles.statusActiveBadge, { backgroundColor: 'rgba(250, 204, 21, 0.15)', borderColor: '#FACC15' }]}>
              <Text style={[styles.statusActiveText, { color: '#FACC15' }]}>โอนตามยอดแจ้งถอน (ไม่มีรอบโอน)</Text>
            </View>
          </View>

          <View style={styles.settlementDetails}>
            <View style={styles.settleRow}>
              <Text style={styles.settleKey}>💸 รูปแบบการจ่ายเงิน:</Text>
              <Text style={[styles.settleVal, { color: '#FACC15', fontWeight: '800' }]}>
                โอนตามยอดที่แจ้งถอนเข้ามา (ไม่ใช้การโอนตามรอบ)
              </Text>
            </View>
            <View style={styles.settleRow}>
              <Text style={styles.settleKey}>🔔 การแจ้งเตือนแอดมิน:</Text>
              <Text style={styles.settleVal}>แจ้งเตือนหน้าแอดมินทันทีเพื่อทำการโอนเงินตามยอดถอนจริง</Text>
            </View>
            <View style={styles.settleRow}>
              <Text style={styles.settleKey}>🏧 บัญชีรับเงินของร้าน:</Text>
              <Text style={styles.settleVal}>ธนาคารไทยพาณิชย์ (SCB) 405-2-99881-4 (นายสมชาย ค้าขายดี)</Text>
            </View>
            <View style={styles.settleRow}>
              <Text style={styles.settleKey}>💰 ยอดพร้อมถอนปัจจุบัน:</Text>
              <Text style={[styles.settleVal, { color: '#4ADE80', fontWeight: '900', fontSize: 14 }]}>
                ฿{merchantBalance.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
              </Text>
            </View>
            <View style={styles.settleRow}>
              <Text style={styles.settleKey}>📋 สถานะการถอนล่าสุด:</Text>
              {merchantWithdrawals.length > 0 ? (
                <Text
                  style={[
                    styles.settleVal,
                    {
                      fontWeight: '800',
                      color:
                        merchantWithdrawals[0].status === 'pending'
                          ? '#FACC15'
                          : merchantWithdrawals[0].status === 'completed'
                          ? '#4ADE80'
                          : '#EF4444',
                    },
                  ]}
                >
                  {merchantWithdrawals[0].status === 'pending'
                    ? `⏳ รอแอดมินโอนเงินตามยอด ฿${merchantWithdrawals[0].amount.toLocaleString()} (${merchantWithdrawals[0].id})`
                    : merchantWithdrawals[0].status === 'completed'
                    ? `✅ โอนตามยอดถอนเรียบร้อยแล้ว (฿${merchantWithdrawals[0].amount.toLocaleString()} - Ref: ${merchantWithdrawals[0].transfer_ref || 'TRF-DONE'})`
                    : `❌ ปฏิเสธคำขอ (คืนเงิน ฿${merchantWithdrawals[0].amount.toLocaleString()} เข้ากระเป๋าแล้ว)`}
                </Text>
              ) : (
                <Text style={[styles.settleVal, { color: '#4ADE80' }]}>
                  พร้อมแจ้งถอนได้ตลอด 24 ชม. (โอนตามยอดถอนจริง)
                </Text>
              )}
            </View>
          </View>

          <TouchableOpacity
            style={styles.settlementWithdrawBtn}
            onPress={() => setShowWithdrawModal(true)}
            activeOpacity={0.85}
          >
            <Text style={styles.settlementWithdrawBtnText}>
              💸 แจ้งถอนเงินเข้าบัญชี (฿{merchantBalance.toLocaleString('th-TH', { minimumFractionDigits: 2 })})
            </Text>
          </TouchableOpacity>
        </View>

        {/* Daily Breakdown Table */}
        <View style={styles.tableCard}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <Text style={styles.tableHeaderTitle}>
              📅 สรุปยอดขายรายวันของร้านคุณ (เดือนพฤศจิกายน)
            </Text>
            <TouchableOpacity onPress={() => openReportDetailModal('net')} activeOpacity={0.7}>
              <Text style={{ color: '#FACC15', fontSize: 11, fontWeight: '700' }}>แตะดูรายงานแยกวัน 🔍</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.tableHeaderRow}>
            <Text style={[styles.thText, { flex: 2 }]}>วันที่</Text>
            <Text style={[styles.thText, { flex: 1, textAlign: 'center' }]}>ออเดอร์</Text>
            <Text style={[styles.thText, { flex: 1.5, textAlign: 'right' }]}>ยอดขาย</Text>
            <Text style={[styles.thText, { flex: 1.5, textAlign: 'right' }]}>GP 7%</Text>
            <Text style={[styles.thText, { flex: 1.8, textAlign: 'right' }]}>สุทธิ (บาท)</Text>
          </View>

          {dailyBreakdown.map((row, idx) => (
            <TouchableOpacity
              key={idx}
              style={[styles.tableRow, idx % 2 === 1 && styles.tableRowAlt]}
              onPress={() => openReportDetailModal('net')}
              activeOpacity={0.7}
            >
              <Text style={[styles.tdText, { flex: 2, color: '#FFFFFF', fontWeight: '700' }]}>
                {row.date}
              </Text>
              <Text style={[styles.tdText, { flex: 1, textAlign: 'center', color: '#FACC15' }]}>
                {row.count}
              </Text>
              <Text style={[styles.tdText, { flex: 1.5, textAlign: 'right' }]}>
                ฿{row.sales.toLocaleString()}
              </Text>
              <Text style={[styles.tdText, { flex: 1.5, textAlign: 'right', color: '#F87171' }]}>
                -฿{row.gp.toFixed(2)}
              </Text>
              <Text
                style={[
                  styles.tdText,
                  { flex: 1.8, textAlign: 'right', color: '#4ADE80', fontWeight: '800' },
                ]}
              >
                ฿{row.net.toFixed(2)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Orders in this Period */}
        <View style={styles.ordersSection}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <Text style={styles.sectionTitle}>
              📝 รายการคำสั่งซื้อของร้าน ({filteredOrders.length} รายการ)
            </Text>
            <TouchableOpacity onPress={() => openReportDetailModal('orders')} activeOpacity={0.7}>
              <Text style={{ color: '#FACC15', fontSize: 12, fontWeight: '700' }}>ดูรายงานละเอียดทั้งหมด →</Text>
            </TouchableOpacity>
          </View>

          {filteredOrders.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>ไม่มีรายการออเดอร์ในช่วงเวลานี้</Text>
            </View>
          ) : (
            filteredOrders.map((o) => (
              <TouchableOpacity
                key={o.id}
                style={styles.orderCard}
                onPress={() => setSelectedDetailOrder(o)}
                activeOpacity={0.8}
              >
                <View style={styles.orderTopRow}>
                  <View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={styles.orderNo}>#{o.order_no}</Text>
                      <View style={styles.orderReceiptHintBadge}>
                        <Text style={styles.orderReceiptHintText}>แตะดูใบเสร็จ 🧾</Text>
                      </View>
                    </View>
                    <Text style={styles.orderTime}>
                      {new Date(o.placed_at).toLocaleTimeString('th-TH', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      น. • ลูกค้า: {o.customer_name}
                    </Text>
                  </View>
                  <View style={styles.orderStatusBadge}>
                    <Text style={styles.orderStatusText}>
                      {o.status === 'delivered'
                        ? 'จัดส่งสำเร็จ'
                        : o.status === 'delivering'
                        ? 'กำลังนำส่ง'
                        : o.status === 'placed'
                        ? 'ออเดอร์ใหม่'
                        : o.status}
                    </Text>
                  </View>
                </View>

                {/* Items */}
                <View style={styles.orderItemsList}>
                  {o.items.map((it, i) => (
                    <Text key={i} style={styles.itemLine}>
                      • {it.name} x {it.quantity} (฿{it.price * it.quantity})
                    </Text>
                  ))}
                </View>

                <View style={styles.orderDivider} />

                {/* Financial breakdown for this order */}
                <View style={styles.orderFinancialRow}>
                  <Text style={styles.orderFinancialText}>
                    ยอดขาย: <Text style={{ color: '#FFFFFF' }}>฿{o.subtotal}</Text>
                  </Text>
                  <Text style={styles.orderFinancialText}>
                    GP 7%: <Text style={{ color: '#F87171' }}>-฿{o.gp_amount.toFixed(2)}</Text>
                  </Text>
                  <Text style={[styles.orderFinancialText, { color: '#4ADE80', fontWeight: '800' }]}>
                    ร้านรับสุทธิ: ฿{o.merchant_payout.toFixed(2)}
                  </Text>
                </View>
              </TouchableOpacity>
            ))
          )}
        </View>

        {/* Logout Section */}
        <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
          <Text style={styles.logoutText}>ออกจากระบบ</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Merchant Withdrawal Modal (On-demand payout) */}
      <Modal
        visible={showWithdrawModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowWithdrawModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>แจ้งถอนเงินเข้าบัญชีร้านค้า</Text>
            <Text style={styles.modalSub}>
              ระบุยอดเงินที่ต้องการถอน ระบบจะแจ้งเตือนไปยังหน้าแอดมินทันทีเพื่อโอนเงินเข้าบัญชีตามยอดถอนจริง (ไม่ใช้การโอนตามรอบ)
            </Text>

            <View style={styles.bankAccountCard}>
              <Text style={styles.bankName}>ธนาคารไทยพาณิชย์ (SCB)</Text>
              <Text style={styles.bankNo}>405-2-99881-4 • นายสมชาย ค้าขายดี</Text>
              <Text style={styles.bankLimit}>
                ยอดที่ถอนได้สูงสุด: ฿{merchantBalance.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
              </Text>
            </View>

            <Text style={styles.inputLabel}>ระบุจำนวนเงินที่ต้องการถอน (บาท)</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="เช่น 1000"
              placeholderTextColor="#71717A"
              keyboardType="number-pad"
              value={withdrawAmount}
              onChangeText={setWithdrawAmount}
              autoFocus
            />

            <View style={styles.quickAmountRow}>
              {[500, 1000, 2000, Math.floor(merchantBalance)].map((amt, idx) => (
                <TouchableOpacity
                  key={idx}
                  style={styles.quickAmtBtn}
                  onPress={() => setWithdrawAmount(String(amt))}
                >
                  <Text style={styles.quickAmtText}>
                    {amt === Math.floor(merchantBalance) ? 'ทั้งหมด' : `฿${amt}`}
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
                onPress={handleMerchantWithdraw}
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

      {/* All Withdrawals History Modal */}
      <Modal
        visible={showAllWithdrawalsModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowAllWithdrawalsModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { maxHeight: '85%', maxWidth: 520 }]}>
            <View style={styles.historyModalHeader}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.modalTitle}>📜 ประวัติการแจ้งถอนเงินทั้งหมด</Text>
                <Text style={styles.modalSub}>
                  รวมทั้งหมด {merchantWithdrawals.length} รายการ • โอนตามยอดที่แจ้งจริง
                </Text>
              </View>
              <TouchableOpacity
                style={styles.historyCloseBtn}
                onPress={() => setShowAllWithdrawalsModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.historyCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Filter Tabs in Modal */}
            <View style={styles.historyFilterTabs}>
              {(['all', 'pending', 'completed', 'rejected'] as const).map((tab) => {
                const count =
                  tab === 'all'
                    ? merchantWithdrawals.length
                    : merchantWithdrawals.filter((w) => w.status === tab).length;
                const label =
                  tab === 'all'
                    ? `ทั้งหมด (${count})`
                    : tab === 'pending'
                    ? `⏳ รอโอน (${count})`
                    : tab === 'completed'
                    ? `✅ โอนแล้ว (${count})`
                    : `❌ ปฏิเสธ (${count})`;
                const active = allWithdrawalsFilter === tab;
                return (
                  <TouchableOpacity
                    key={tab}
                    style={[styles.historyFilterTab, active && styles.historyFilterTabActive]}
                    onPress={() => setAllWithdrawalsFilter(tab)}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.historyFilterTabText,
                        active && styles.historyFilterTabTextActive,
                      ]}
                    >
                      {label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Filtered History List */}
            <ScrollView style={{ marginTop: 12, marginBottom: 12 }} showsVerticalScrollIndicator={false}>
              {filteredHistoryList.length === 0 ? (
                <View style={styles.historyEmptyBox}>
                  <Text style={styles.historyEmptyText}>ไม่พบรายการถอนในหมวดหมู่นี้</Text>
                </View>
              ) : (
                filteredHistoryList.map((w) => (
                  <View key={w.id} style={styles.merchantWithdrawItem}>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={styles.merchantWithdrawItemAmt}>฿{w.amount.toLocaleString()}</Text>
                        <View
                          style={[
                            styles.merchantWithdrawBadge,
                            w.status === 'pending'
                              ? styles.merchantWithdrawPending
                              : w.status === 'completed'
                              ? styles.merchantWithdrawCompleted
                              : styles.merchantWithdrawRejected,
                          ]}
                        >
                          <Text
                            style={[
                              styles.merchantWithdrawBadgeText,
                              w.status === 'pending'
                                ? styles.merchantWithdrawPendingText
                                : w.status === 'completed'
                                ? styles.merchantWithdrawCompletedText
                                : styles.merchantWithdrawRejectedText,
                            ]}
                          >
                            {w.status === 'pending'
                              ? '⏳ รอแอดมินโอน'
                              : w.status === 'completed'
                              ? '✅ โอนแล้ว'
                              : '❌ ปฏิเสธ'}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.merchantWithdrawItemSub}>
                        {w.bank_name} ({w.account_number}) • {new Date(w.created_at).toLocaleDateString('th-TH')}{' '}
                        {new Date(w.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.
                      </Text>
                      {w.transfer_ref && (
                        <Text style={styles.merchantWithdrawRefText}>
                          รหัสอ้างอิง: {w.transfer_ref} {w.admin_note ? `(${w.admin_note})` : ''}
                        </Text>
                      )}
                    </View>
                  </View>
                ))
              )}
            </ScrollView>

            {/* Summary footer & Close button */}
            <View style={styles.historyModalFooter}>
              <TouchableOpacity
                style={styles.historyDoneBtn}
                onPress={() => setShowAllWithdrawalsModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.historyDoneBtnText}>ปิดหน้าต่าง</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ========================================================================= */}
      {/* Interactive Report Drill-Down Modal (Linked Financial & Sales Details)   */}
      {/* ========================================================================= */}
      <Modal
        visible={showReportDetailModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowReportDetailModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, styles.reportModalCard]}>
            {/* Modal Header */}
            <View style={styles.reportModalHeader}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={{ fontSize: 22 }}>📊</Text>
                  <Text style={styles.reportModalTitle}>รายงานสรุปรายได้และยอดขายร้านค้า</Text>
                </View>
                <Text style={styles.reportModalSub}>
                  ช่วงเวลา: {period === 'today' ? 'วันนี้' : period === 'week' ? '7 วันล่าสุด' : period === 'month' ? 'เดือนนี้ (พ.ย.)' : 'เดือนก่อน'} • สรุปข้อมูลเชื่อมโยงทุกมิติการเงิน
                </Text>
              </View>
              <TouchableOpacity
                style={styles.historyCloseBtn}
                onPress={() => setShowReportDetailModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.historyCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* 4 Linked Interactive Metric Cards as View Toggles */}
            <View style={styles.reportLinkedTabsGrid}>
              {/* Tab 1: Net Income */}
              <TouchableOpacity
                style={[
                  styles.reportLinkedTab,
                  reportDetailTab === 'net' && styles.reportLinkedTabActiveNet,
                ]}
                onPress={() => setReportDetailTab('net')}
                activeOpacity={0.8}
              >
                <Text style={styles.reportLinkedTabIcon}>💵</Text>
                <Text style={styles.reportLinkedTabLabel}>รายได้สุทธิ</Text>
                <Text style={[styles.reportLinkedTabVal, { color: '#4ADE80' }]}>
                  ฿{netIncome.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                </Text>
                <Text style={styles.reportLinkedTabHint}>
                  {reportDetailTab === 'net' ? '● กำลังดู' : 'ดูการคำนวณ'}
                </Text>
              </TouchableOpacity>

              {/* Tab 2: Total Gross Sales */}
              <TouchableOpacity
                style={[
                  styles.reportLinkedTab,
                  reportDetailTab === 'sales' && styles.reportLinkedTabActiveSales,
                ]}
                onPress={() => setReportDetailTab('sales')}
                activeOpacity={0.8}
              >
                <Text style={styles.reportLinkedTabIcon}>💰</Text>
                <Text style={styles.reportLinkedTabLabel}>ยอดขายรวม (อาหาร)</Text>
                <Text style={[styles.reportLinkedTabVal, { color: '#FFFFFF' }]}>
                  ฿{totalSales.toLocaleString()}
                </Text>
                <Text style={styles.reportLinkedTabHint}>
                  {reportDetailTab === 'sales' ? '● กำลังดู' : 'ดูเมนู/จาน'}
                </Text>
              </TouchableOpacity>

              {/* Tab 3: GP Fee */}
              <TouchableOpacity
                style={[
                  styles.reportLinkedTab,
                  reportDetailTab === 'gp' && styles.reportLinkedTabActiveGp,
                ]}
                onPress={() => setReportDetailTab('gp')}
                activeOpacity={0.8}
              >
                <Text style={styles.reportLinkedTabIcon}>🏷️</Text>
                <Text style={styles.reportLinkedTabLabel}>ค่าบริการ GP (7%)</Text>
                <Text style={[styles.reportLinkedTabVal, { color: '#F87171' }]}>
                  -฿{totalGp.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                </Text>
                <Text style={styles.reportLinkedTabHint}>
                  {reportDetailTab === 'gp' ? '● กำลังดู' : 'ตรวจการหัก GP'}
                </Text>
              </TouchableOpacity>

              {/* Tab 4: Orders Count */}
              <TouchableOpacity
                style={[
                  styles.reportLinkedTab,
                  reportDetailTab === 'orders' && styles.reportLinkedTabActiveOrders,
                ]}
                onPress={() => setReportDetailTab('orders')}
                activeOpacity={0.8}
              >
                <Text style={styles.reportLinkedTabIcon}>📦</Text>
                <Text style={styles.reportLinkedTabLabel}>จำนวนออเดอร์</Text>
                <Text style={[styles.reportLinkedTabVal, { color: '#FACC15' }]}>
                  {orderCount} บิล
                </Text>
                <Text style={styles.reportLinkedTabHint}>
                  {reportDetailTab === 'orders' ? '● กำลังดู' : 'ดูรายการบิล'}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Search and Status Filter Row */}
            <View style={styles.reportFilterRow}>
              <View style={styles.reportSearchContainer}>
                <Text style={styles.reportSearchIcon}>🔍</Text>
                <TextInput
                  style={styles.reportSearchInput}
                  placeholder="ค้นหาเลขออเดอร์, ชื่อลูกค้า, หรือชื่อเมนู..."
                  placeholderTextColor="#71717A"
                  value={orderSearchQuery}
                  onChangeText={setOrderSearchQuery}
                />
                {orderSearchQuery.length > 0 && (
                  <TouchableOpacity onPress={() => setOrderSearchQuery('')}>
                    <Text style={{ color: '#71717A', paddingHorizontal: 6 }}>✕</Text>
                  </TouchableOpacity>
                )}
              </View>

              <View style={styles.reportStatusTabs}>
                {(['all', 'delivered', 'delivering', 'placed'] as const).map((st) => {
                  const count =
                    st === 'all'
                      ? filteredOrders.length
                      : filteredOrders.filter((o) => o.status === st).length;
                  const label =
                    st === 'all'
                      ? `ทั้งหมด (${count})`
                      : st === 'delivered'
                      ? `ส่งสำเร็จ (${count})`
                      : st === 'delivering'
                      ? `กำลังส่ง (${count})`
                      : `ใหม่ (${count})`;
                  const active = orderStatusFilter === st;
                  return (
                    <TouchableOpacity
                      key={st}
                      style={[styles.reportStatusTab, active && styles.reportStatusTabActive]}
                      onPress={() => setOrderStatusFilter(st)}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[
                          styles.reportStatusTabText,
                          active && styles.reportStatusTabTextActive,
                        ]}
                      >
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Scrollable Tab Content */}
            <ScrollView style={styles.reportScrollBody} showsVerticalScrollIndicator={false}>
              {/* TAB 1: NET INCOME DETAIL & FORMULA */}
              {reportDetailTab === 'net' && (
                <View style={{ gap: 12 }}>
                  <View style={styles.reportFormulaCard}>
                    <Text style={styles.reportFormulaTitle}>🧮 สูตรคำนวณรายได้สุทธิของร้านค้า (Net Income)</Text>
                    <View style={styles.reportMathRow}>
                      <View style={styles.reportMathBox}>
                        <Text style={styles.reportMathLabel}>ยอดขายค่าอาหารรวม</Text>
                        <Text style={styles.reportMathValue}>฿{totalSales.toLocaleString()}</Text>
                        <Text style={styles.reportMathSub}>100% GMV</Text>
                      </View>
                      <Text style={styles.reportMathOp}>-</Text>
                      <View style={styles.reportMathBox}>
                        <Text style={styles.reportMathLabel}>ค่าบริการ GP แพลตฟอร์ม</Text>
                        <Text style={[styles.reportMathValue, { color: '#F87171' }]}>
                          ฿{totalGp.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                        </Text>
                        <Text style={styles.reportMathSub}>7% ตามสัญญา</Text>
                      </View>
                      <Text style={styles.reportMathOp}>=</Text>
                      <View style={[styles.reportMathBox, { borderColor: '#22C55E' }]}>
                        <Text style={styles.reportMathLabel}>รายได้สุทธิร้านค้าได้รับ</Text>
                        <Text style={[styles.reportMathValue, { color: '#4ADE80' }]}>
                          ฿{netIncome.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                        </Text>
                        <Text style={[styles.reportMathSub, { color: '#4ADE80' }]}>93% เข้ากระเป๋า</Text>
                      </View>
                    </View>
                    <Text style={styles.reportFormulaExplain}>
                      💡 ข้อมูลเชื่อมโยงจริง: ทุกยอดขายจะถูกหัก GP 7% อัตโนมัติ ยอดสุทธิ 93% สะสมเข้ากระเป๋าเงินร้านค้าทันที (ปัจจุบันมีเงินพร้อมถอน ฿{merchantBalance.toLocaleString('th-TH', { minimumFractionDigits: 2 })}) เมื่อร้านค้ากดแจ้งถอนเงิน แอดมินจะดำเนินการโอนตามยอดถอนจริงโดยตรง
                    </Text>
                  </View>

                  {/* Financial Audit Table */}
                  <View style={styles.reportTableCard}>
                    <Text style={styles.reportTableCardTitle}>
                      📋 รายละเอียดการตรวจสอบรายได้แยกตามออเดอร์ ({modalOrders.length} รายการ)
                    </Text>
                    <View style={styles.reportTableHeaderRow}>
                      <Text style={[styles.rthText, { flex: 1.8 }]}>ออเดอร์/ลูกค้า</Text>
                      <Text style={[styles.rthText, { flex: 1.2, textAlign: 'right' }]}>ยอดขาย</Text>
                      <Text style={[styles.rthText, { flex: 1.2, textAlign: 'right' }]}>GP 7%</Text>
                      <Text style={[styles.rthText, { flex: 1.4, textAlign: 'right' }]}>สุทธิ (93%)</Text>
                      <Text style={[styles.rthText, { flex: 1.2, textAlign: 'center' }]}>ตรวจสอบ</Text>
                    </View>

                    {modalOrders.length === 0 ? (
                      <View style={styles.reportEmptyBox}>
                        <Text style={styles.reportEmptyText}>ไม่พบรายการที่ตรงกับเงื่อนไขการค้นหา</Text>
                      </View>
                    ) : (
                      modalOrders.map((o, idx) => (
                        <TouchableOpacity
                          key={o.id}
                          style={[styles.reportTableRow, idx % 2 === 1 && styles.reportTableRowAlt]}
                          onPress={() => setSelectedDetailOrder(o)}
                          activeOpacity={0.7}
                        >
                          <View style={{ flex: 1.8 }}>
                            <Text style={styles.rtdOrderNo}>#{o.order_no}</Text>
                            <Text style={styles.rtdCustomer} numberOfLines={1}>
                              {o.customer_name} • {new Date(o.placed_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.
                            </Text>
                          </View>
                          <Text style={[styles.rtdVal, { flex: 1.2 }]}>฿{o.subtotal.toLocaleString()}</Text>
                          <Text style={[styles.rtdVal, { flex: 1.2, color: '#F87171' }]}>
                            -฿{o.gp_amount.toFixed(2)}
                          </Text>
                          <Text style={[styles.rtdVal, { flex: 1.4, color: '#4ADE80', fontWeight: '800' }]}>
                            ฿{o.merchant_payout.toFixed(2)}
                          </Text>
                          <View style={{ flex: 1.2, alignItems: 'center' }}>
                            <View style={styles.rtdViewBtn}>
                              <Text style={styles.rtdViewBtnText}>ดูบิล 🧾</Text>
                            </View>
                          </View>
                        </TouchableOpacity>
                      ))
                    )}
                  </View>
                </View>
              )}

              {/* TAB 2: GROSS SALES & DISH CONTRIBUTION */}
              {reportDetailTab === 'sales' && (
                <View style={{ gap: 12 }}>
                  <View style={styles.reportSalesSummaryCard}>
                    <View style={styles.reportSalesSummaryRow}>
                      <View style={styles.reportSalesSummaryItem}>
                        <Text style={styles.reportSalesSummaryLabel}>ยอดขายรวมทั้งหมด (GMV)</Text>
                        <Text style={styles.reportSalesSummaryValue}>฿{totalSales.toLocaleString()}</Text>
                        <Text style={styles.reportSalesSummarySub}>ก่อนหักค่าบริการ GP</Text>
                      </View>
                      <View style={styles.reportSalesSummaryDivider} />
                      <View style={styles.reportSalesSummaryItem}>
                        <Text style={styles.reportSalesSummaryLabel}>ยอดขายเฉลี่ยต่อบิล (Basket)</Text>
                        <Text style={[styles.reportSalesSummaryValue, { color: '#FACC15' }]}>
                          ฿{avgOrderValue}
                        </Text>
                        <Text style={styles.reportSalesSummarySub}>จากทั้งหมด {orderCount} บิล</Text>
                      </View>
                      <View style={styles.reportSalesSummaryDivider} />
                      <View style={styles.reportSalesSummaryItem}>
                        <Text style={styles.reportSalesSummaryLabel}>จำนวนจานที่ขายได้</Text>
                        <Text style={[styles.reportSalesSummaryValue, { color: '#60A5FA' }]}>
                          {totalUnitsSold} จาน
                        </Text>
                        <Text style={styles.reportSalesSummarySub}>รวม {menuSales.length} เมนู</Text>
                      </View>
                    </View>
                  </View>

                  {/* Menu contribution list */}
                  <View style={styles.reportTableCard}>
                    <Text style={styles.reportTableCardTitle}>
                      🍛 สัดส่วนยอดขายและการทำกำไรแยกตามเมนูอาหาร
                    </Text>
                    {menuSales.map((item, idx) => {
                      const maxRevenue = menuSales[0]?.revenue || 1;
                      const barWidth = `${Math.max(6, Math.round((item.revenue / maxRevenue) * 100))}%`;
                      return (
                        <View key={idx} style={styles.reportDishItemCard}>
                          <View style={styles.reportDishItemTop}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                              <View style={[styles.dishRankBadge, idx < 3 && styles.dishRankBadgeTop]}>
                                <Text style={styles.dishRankText}>
                                  {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`}
                                </Text>
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={styles.dishNameText}>{item.name}</Text>
                                <Text style={styles.dishPriceText}>ราคาจานละ ฿{item.price}</Text>
                              </View>
                            </View>
                            <View style={{ alignItems: 'flex-end' }}>
                              <Text style={styles.dishRevenueText}>฿{item.revenue.toLocaleString()}</Text>
                              <Text style={styles.dishQtyText}>
                                {item.quantity} จาน • คิดเป็น {item.sharePercent}%
                              </Text>
                            </View>
                          </View>
                          {/* Progress bar */}
                          <View style={styles.dishProgressBarBg}>
                            <View
                              style={[
                                styles.dishProgressBarFill,
                                {
                                  width: barWidth as any,
                                  backgroundColor: idx === 0 ? '#FACC15' : idx === 1 ? '#94A3B8' : idx === 2 ? '#F97316' : '#4ADE80',
                                },
                              ]}
                            />
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </View>
              )}

              {/* TAB 3: PLATFORM TIERED GP FEE BREAKDOWN */}
              {reportDetailTab === 'gp' && (
                <View style={{ gap: 12 }}>
                  <View style={styles.reportGpCard}>
                    <Text style={styles.reportGpCardTitle}>🏷️ การคิดค่าบริการแพลตฟอร์ม <Text style={{ color: '#FACC15' }}>Dumri Delivery</Text> (GP แบบขั้นบันได)</Text>
                    <Text style={styles.reportGpCardDesc}>
                      ตามสัญญาข้อตกลงพาร์ทเนอร์ แพลตฟอร์มเรียกเก็บค่า GP ในอัตรา <Text style={{ color: '#FACC15', fontWeight: '900' }}>แบบขั้นบันไดตามจำนวนออเดอร์สะสมต่อเดือน (Tiered GP)</Text> หักเฉพาะจากยอดค่าอาหารรวม (Subtotal) ไม่หักเงินค่าจัดส่งของไรเดอร์ (ไรเดอร์ได้ค่าส่งเต็ม 100%)
                    </Text>

                    {/* Tiered GP Contract Schedule in Report */}
                    <View style={{ gap: 6, marginVertical: 10 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#18181B', padding: 8, borderRadius: 8, borderWidth: 1, borderColor: '#22C55E' }}>
                        <Text style={{ flex: 1.2, color: '#4ADE80', fontWeight: '800', fontSize: 11 }}>🟢 Tier 1 (ร้านใหม่):</Text>
                        <Text style={{ flex: 1.5, color: '#FFFFFF', fontSize: 11 }}>0 – 499 ออเดอร์/เดือน</Text>
                        <Text style={{ flex: 1, color: '#4ADE80', fontWeight: '900', fontSize: 12, textAlign: 'right' }}>GP 5.0%</Text>
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#18181B', padding: 8, borderRadius: 8, borderWidth: 1, borderColor: '#FACC15' }}>
                        <Text style={{ flex: 1.2, color: '#FACC15', fontWeight: '800', fontSize: 11 }}>🟡 Tier 2 (ร้านทั่วไป):</Text>
                        <Text style={{ flex: 1.5, color: '#FFFFFF', fontSize: 11 }}>500 – 999 ออเดอร์/เดือน</Text>
                        <Text style={{ flex: 1, color: '#FACC15', fontWeight: '900', fontSize: 12, textAlign: 'right' }}>GP 7.0%</Text>
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#18181B', padding: 8, borderRadius: 8, borderWidth: 1, borderColor: '#F97316' }}>
                        <Text style={{ flex: 1.2, color: '#F97316', fontWeight: '800', fontSize: 11 }}>🔴 Tier 3 (ร้านยอดนิยม):</Text>
                        <Text style={{ flex: 1.5, color: '#FFFFFF', fontSize: 11 }}>1,000 ออเดอร์ขึ้นไป/เดือน</Text>
                        <Text style={{ flex: 1, color: '#F97316', fontWeight: '900', fontSize: 12, textAlign: 'right' }}>GP 10.0%</Text>
                      </View>
                    </View>

                    <View style={styles.reportGpStatsGrid}>
                      <View style={styles.reportGpStatBox}>
                        <Text style={styles.reportGpStatLabel}>ยอดหัก GP รวมรอบนี้</Text>
                        <Text style={styles.reportGpStatValue}>
                          -฿{totalGp.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
                        </Text>
                        <Text style={styles.reportGpStatSub}>คิดจาก GMV ฿{totalSales.toLocaleString()}</Text>
                      </View>
                      <View style={styles.reportGpStatBox}>
                        <Text style={styles.reportGpStatLabel}>สถานะ Tier ปัจจุบัน</Text>
                        <Text style={[styles.reportGpStatValue, { color: '#FACC15' }]}>Tier 2 (7%)</Text>
                        <Text style={styles.reportGpStatSub}>ตามลำดับออเดอร์สะสม</Text>
                      </View>
                      <View style={styles.reportGpStatBox}>
                        <Text style={styles.reportGpStatLabel}>ค่าเฉลี่ย GP ต่อยูนิตบิล</Text>
                        <Text style={[styles.reportGpStatValue, { color: '#D4D4D8' }]}>
                          ฿{orderCount > 0 ? (totalGp / orderCount).toFixed(2) : '0.00'}
                        </Text>
                        <Text style={styles.reportGpStatSub}>ต่อ 1 คำสั่งซื้อ</Text>
                      </View>
                    </View>
                  </View>

                  {/* GP Audit Per Order Table */}
                  <View style={styles.reportTableCard}>
                    <Text style={styles.reportTableCardTitle}>
                      📑 ตารางแจกแจงการหัก GP 7% ทุกคำสั่งซื้อ ({modalOrders.length} รายการ)
                    </Text>
                    <View style={styles.reportTableHeaderRow}>
                      <Text style={[styles.rthText, { flex: 1.8 }]}>เลขออเดอร์</Text>
                      <Text style={[styles.rthText, { flex: 1.3, textAlign: 'right' }]}>ค่าอาหาร</Text>
                      <Text style={[styles.rthText, { flex: 1.1, textAlign: 'center' }]}>อัตรา</Text>
                      <Text style={[styles.rthText, { flex: 1.4, textAlign: 'right' }]}>หัก GP 7%</Text>
                      <Text style={[styles.rthText, { flex: 1.4, textAlign: 'right' }]}>ร้านค้าได้รับ</Text>
                    </View>

                    {modalOrders.map((o, idx) => (
                      <TouchableOpacity
                        key={o.id}
                        style={[styles.reportTableRow, idx % 2 === 1 && styles.reportTableRowAlt]}
                        onPress={() => setSelectedDetailOrder(o)}
                        activeOpacity={0.7}
                      >
                        <View style={{ flex: 1.8 }}>
                          <Text style={styles.rtdOrderNo}>#{o.order_no}</Text>
                          <Text style={styles.rtdCustomer} numberOfLines={1}>
                            {o.customer_name}
                          </Text>
                        </View>
                        <Text style={[styles.rtdVal, { flex: 1.3 }]}>฿{o.subtotal.toFixed(2)}</Text>
                        <Text style={[styles.rtdVal, { flex: 1.1, textAlign: 'center', color: '#A1A1AA' }]}>7%</Text>
                        <Text style={[styles.rtdVal, { flex: 1.4, color: '#F87171', fontWeight: '700' }]}>
                          -฿{o.gp_amount.toFixed(2)}
                        </Text>
                        <Text style={[styles.rtdVal, { flex: 1.4, color: '#4ADE80', fontWeight: '800' }]}>
                          ฿{o.merchant_payout.toFixed(2)}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {/* TAB 4: ORDERS LIST WITH DETAILED AUDIT CARDS */}
              {reportDetailTab === 'orders' && (
                <View style={{ gap: 12 }}>
                  <Text style={styles.reportSectionHeader}>
                    📦 รายการคำสั่งซื้อทั้งหมด ({modalOrders.length} บิล) • แตะเพื่อดูใบเสร็จและรายละเอียดเต็ม
                  </Text>
                  {modalOrders.length === 0 ? (
                    <View style={styles.reportEmptyBox}>
                      <Text style={styles.reportEmptyText}>ไม่พบรายการออเดอร์ตามเงื่อนไขที่เลือก</Text>
                    </View>
                  ) : (
                    modalOrders.map((o) => (
                      <TouchableOpacity
                        key={o.id}
                        style={styles.reportDetailOrderCard}
                        onPress={() => setSelectedDetailOrder(o)}
                        activeOpacity={0.8}
                      >
                        <View style={styles.reportDetailOrderTop}>
                          <View>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                              <Text style={styles.reportDetailOrderNo}>#{o.order_no}</Text>
                              <View
                                style={[
                                  styles.orderStatusBadge,
                                  o.status === 'delivered' && { backgroundColor: '#14291A' },
                                  o.status === 'delivering' && { backgroundColor: '#2E2005' },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.orderStatusText,
                                    o.status === 'delivered' && { color: '#4ADE80' },
                                    o.status === 'delivering' && { color: '#FACC15' },
                                  ]}
                                >
                                  {o.status === 'delivered'
                                    ? 'จัดส่งสำเร็จ'
                                    : o.status === 'delivering'
                                    ? 'กำลังนำส่ง'
                                    : o.status === 'placed'
                                    ? 'ออเดอร์ใหม่'
                                    : o.status}
                                </Text>
                              </View>
                            </View>
                            <Text style={styles.reportDetailOrderSub}>
                              {new Date(o.placed_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น. • ลูกค้า: {o.customer_name} • {o.delivery_address || 'มหาสารคาม'}
                            </Text>
                          </View>
                          <View style={styles.openReceiptBadge}>
                            <Text style={styles.openReceiptBadgeText}>ใบเสร็จ 🧾</Text>
                          </View>
                        </View>

                        {/* Items in order */}
                        <View style={styles.reportDetailItemsBox}>
                          {o.items.map((it, idx) => (
                            <View key={idx} style={styles.reportDetailItemRow}>
                              <Text style={styles.reportDetailItemName}>• {it.name}</Text>
                              <Text style={styles.reportDetailItemPrice}>
                                x{it.quantity} (฿{it.price * it.quantity})
                              </Text>
                            </View>
                          ))}
                        </View>

                        <View style={styles.orderDivider} />

                        {/* Order financial audit bar */}
                        <View style={styles.reportDetailFinRow}>
                          <Text style={styles.reportDetailFinText}>
                            ค่าอาหาร: <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>฿{o.subtotal}</Text>
                          </Text>
                          <Text style={styles.reportDetailFinText}>
                            GP 7%: <Text style={{ color: '#F87171', fontWeight: '700' }}>-฿{o.gp_amount.toFixed(2)}</Text>
                          </Text>
                          <Text style={[styles.reportDetailFinText, { color: '#4ADE80', fontWeight: '900' }]}>
                            สุทธิร้านรับ: ฿{o.merchant_payout.toFixed(2)}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    ))
                  )}
                </View>
              )}
            </ScrollView>

            {/* Footer with Close Button */}
            <View style={styles.reportModalFooter}>
              <TouchableOpacity
                style={styles.historyDoneBtn}
                onPress={() => setShowReportDetailModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.historyDoneBtnText}>ปิดหน้ารายงานสรุป</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ========================================================================= */}
      {/* Single Order Detail Modal (Itemized Receipt & Financial Settlement Slip)   */}
      {/* ========================================================================= */}
      <Modal
        visible={!!selectedDetailOrder}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setSelectedDetailOrder(null)}
      >
        <View style={styles.modalOverlay}>
          {selectedDetailOrder && (
            <View style={[styles.modalCard, styles.receiptModalCard]}>
              {/* Receipt Header */}
              <View style={styles.receiptHeaderRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.receiptStoreTitle}>{profile?.full_name || 'Khao Man Gai Midnight'}</Text>
                  <Text style={styles.receiptOrderNoText}>
                    ใบเสร็จและสรุปยอดคำสั่งซื้อ #{selectedDetailOrder.order_no}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.historyCloseBtn}
                  onPress={() => setSelectedDetailOrder(null)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.historyCloseText}>✕</Text>
                </TouchableOpacity>
              </View>

              <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
                {/* Meta details */}
                <View style={styles.receiptMetaCard}>
                  <View style={styles.receiptMetaRow}>
                    <Text style={styles.receiptMetaKey}>สถานะออเดอร์:</Text>
                    <Text style={[styles.receiptMetaVal, { color: selectedDetailOrder.status === 'delivered' ? '#4ADE80' : '#FACC15', fontWeight: '800' }]}>
                      {selectedDetailOrder.status === 'delivered'
                        ? '✅ จัดส่งสำเร็จ'
                        : selectedDetailOrder.status === 'delivering'
                        ? '🛵 ไรเดอร์กำลังนำส่ง'
                        : selectedDetailOrder.status === 'placed'
                        ? '📥 คำสั่งซื้อใหม่'
                        : selectedDetailOrder.status}
                    </Text>
                  </View>
                  <View style={styles.receiptMetaRow}>
                    <Text style={styles.receiptMetaKey}>เวลาสั่งซื้อ:</Text>
                    <Text style={styles.receiptMetaVal}>
                      {new Date(selectedDetailOrder.placed_at).toLocaleDateString('th-TH')}{' '}
                      {new Date(selectedDetailOrder.placed_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.
                    </Text>
                  </View>
                  <View style={styles.receiptMetaRow}>
                    <Text style={styles.receiptMetaKey}>ลูกค้า:</Text>
                    <Text style={styles.receiptMetaVal}>
                      {selectedDetailOrder.customer_name} ({selectedDetailOrder.customer_phone || '081-xxx-xxxx'})
                    </Text>
                  </View>
                  <View style={styles.receiptMetaRow}>
                    <Text style={styles.receiptMetaKey}>สถานที่จัดส่ง:</Text>
                    <Text style={[styles.receiptMetaVal, { flex: 1, textAlign: 'right' }]}>
                      {selectedDetailOrder.delivery_address || 'ต.ตลาด อ.เมือง จ.มหาสารคาม'}
                    </Text>
                  </View>
                  <View style={styles.receiptMetaRow}>
                    <Text style={styles.receiptMetaKey}>ไรเดอร์ผู้ส่ง:</Text>
                    <Text style={[styles.receiptMetaVal, { color: '#FACC15' }]}>
                      {selectedDetailOrder.rider_id ? 'กิตติพงษ์ ว่องไว (085-555-5555)' : 'กิตติพงษ์ ว่องไว'}
                    </Text>
                  </View>
                </View>

                {/* Itemized List */}
                <Text style={styles.receiptSectionHeader}>รายการอาหาร ({selectedDetailOrder.items.length} รายการ)</Text>
                <View style={styles.receiptItemsBox}>
                  {selectedDetailOrder.items.map((it, idx) => (
                    <View key={idx} style={styles.receiptItemRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.receiptItemTitle}>{it.name}</Text>
                        {it.options && it.options.length > 0 && (
                          <Text style={styles.receiptItemOpt}>+ {it.options.join(', ')}</Text>
                        )}
                      </View>
                      <Text style={styles.receiptItemQtyText}>x{it.quantity}</Text>
                      <Text style={styles.receiptItemPriceText}>฿{it.price * it.quantity}</Text>
                    </View>
                  ))}
                </View>

                {/* Financial Summary */}
                <Text style={styles.receiptSectionHeader}>สรุปการเงินและการหักค่าบริการ GP</Text>
                <View style={styles.receiptFinancialBox}>
                  <View style={styles.receiptFinLine}>
                    <Text style={styles.receiptFinKey}>ยอดค่าอาหารรวม (Subtotal):</Text>
                    <Text style={styles.receiptFinVal}>฿{selectedDetailOrder.subtotal.toFixed(2)}</Text>
                  </View>
                  <View style={styles.receiptFinLine}>
                    <Text style={styles.receiptFinKey}>หักค่าบริการแพลตฟอร์ม GP (7%):</Text>
                    <Text style={[styles.receiptFinVal, { color: '#F87171' }]}>
                      -฿{selectedDetailOrder.gp_amount.toFixed(2)}
                    </Text>
                  </View>
                  <View style={styles.receiptFinDivider} />
                  <View style={styles.receiptFinLine}>
                    <Text style={[styles.receiptFinKey, { color: '#4ADE80', fontWeight: '900', fontSize: 14 }]}>
                      💵 รายได้สุทธิที่ร้านค้าได้รับ (93%):
                    </Text>
                    <Text style={[styles.receiptFinVal, { color: '#4ADE80', fontWeight: '900', fontSize: 16 }]}>
                      ฿{selectedDetailOrder.merchant_payout.toFixed(2)}
                    </Text>
                  </View>

                  {/* Customer-side info */}
                  <View style={styles.receiptFinDivider} />
                  <View style={styles.receiptFinLine}>
                    <Text style={[styles.receiptFinKey, { fontSize: 11, color: '#71717A' }]}>
                      ค่าจัดส่ง (ไรเดอร์รับ 100%):
                    </Text>
                    <Text style={[styles.receiptFinVal, { fontSize: 11, color: '#71717A' }]}>
                      ฿{selectedDetailOrder.delivery_fee || 15}
                    </Text>
                  </View>
                  <View style={styles.receiptFinLine}>
                    <Text style={[styles.receiptFinKey, { fontSize: 11, color: '#71717A' }]}>
                      ยอดรวมที่ลูกค้าชำระ:
                    </Text>
                    <Text style={[styles.receiptFinVal, { fontSize: 11, color: '#A1A1AA' }]}>
                      ฿{selectedDetailOrder.total_amount || (selectedDetailOrder.subtotal + 15)}
                    </Text>
                  </View>
                </View>
              </ScrollView>

              {/* Receipt Footer */}
              <View style={styles.receiptFooter}>
                <TouchableOpacity
                  style={styles.historyDoneBtn}
                  onPress={() => setSelectedDetailOrder(null)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.historyDoneBtnText}>ปิดใบเสร็จ</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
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
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
  },
  shopSubTitle: {
    color: '#A1A1AA',
    fontSize: 12,
  },
  headerBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#1E1E22',
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  periodRow: {
    flexDirection: 'row',
    backgroundColor: '#121214',
    borderRadius: 12,
    padding: 4,
    marginBottom: 16,
  },
  periodTab: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 8,
  },
  periodTabActive: {
    backgroundColor: '#FACC15',
  },
  periodText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  periodTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  heroIncomeCard: {
    backgroundColor: '#121214',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    marginBottom: 16,
  },
  heroIncomeLabel: {
    fontSize: 13,
    color: '#D4D4D8',
    fontWeight: '700',
    marginBottom: 6,
  },
  heroIncomeValue: {
    fontSize: 34,
    fontWeight: '900',
    color: '#4ADE80',
    letterSpacing: 1,
    marginBottom: 8,
  },
  heroBadgeRow: {
    flexDirection: 'row',
  },
  gpPill: {
    backgroundColor: '#27272A',
    paddingVertical: 4,
    paddingHorizontal: 12,
    borderRadius: 100,
  },
  gpPillText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '700',
  },
  metricGrid: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 16,
  },
  metricCard: {
    flex: 1,
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
  },
  metricIcon: {
    fontSize: 22,
    marginBottom: 4,
  },
  metricLabel: {
    fontSize: 13,
    color: '#D4D4D8',
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 4,
  },
  metricValue: {
    fontSize: 18,
    fontWeight: '900',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  metricSub: {
    fontSize: 12,
    color: '#A1A1AA',
    fontWeight: '600',
  },
  settlementCard: {
    backgroundColor: '#141416',
    borderWidth: 1,
    borderColor: '#2A2A2E',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
  },
  settlementHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  settlementTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  statusActiveBadge: {
    backgroundColor: '#15301D',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#22C55E',
  },
  statusActiveText: {
    color: '#4ADE80',
    fontSize: 12,
    fontWeight: '800',
  },
  settlementDetails: {
    gap: 8,
  },
  settleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  settleKey: {
    fontSize: 12,
    color: '#9CA3AF',
    flexShrink: 0,
  },
  settleVal: {
    fontSize: 12,
    color: '#E4E4E7',
    fontWeight: '600',
    textAlign: 'right',
    flex: 1,
  },
  settlementWithdrawBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  settlementWithdrawBtnText: {
    fontSize: 13,
    fontWeight: '900',
    color: '#000000',
  },
  tableCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 16,
    padding: 14,
    marginBottom: 20,
  },
  tableHeaderTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FACC15',
    marginBottom: 12,
  },
  tableHeaderRow: {
    flexDirection: 'row',
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
    marginBottom: 6,
  },
  thText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#A1A1AA',
  },
  tableRow: {
    flexDirection: 'row',
    paddingVertical: 8,
    alignItems: 'center',
  },
  tableRowAlt: {
    backgroundColor: '#18181B',
    borderRadius: 6,
    paddingHorizontal: 4,
  },
  tdText: {
    fontSize: 13,
    color: '#D4D4D8',
  },
  ordersSection: {
    marginTop: 8,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 12,
  },
  emptyBox: {
    padding: 24,
    backgroundColor: '#121214',
    borderRadius: 12,
    alignItems: 'center',
  },
  emptyText: {
    color: '#71717A',
    fontSize: 14,
  },
  orderCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  orderTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  orderNo: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FACC15',
  },
  orderTime: {
    fontSize: 13,
    color: '#A1A1AA',
    marginTop: 2,
  },
  orderStatusBadge: {
    backgroundColor: '#1E1E22',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  orderStatusText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  orderItemsList: {
    gap: 3,
    marginVertical: 6,
  },
  itemLine: {
    fontSize: 14,
    color: '#D4D4D8',
  },
  orderDivider: {
    height: 1,
    backgroundColor: '#222225',
    marginVertical: 8,
  },
  orderFinancialRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  orderFinancialText: {
    fontSize: 13,
    color: '#D4D4D8',
  },
  menuSectionCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#222225',
    borderRadius: 18,
    padding: 16,
    marginBottom: 16,
  },
  menuSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  menuSectionTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  menuSectionSub: {
    fontSize: 13,
    color: '#A1A1AA',
    lineHeight: 18,
  },
  sortToggleRow: {
    flexDirection: 'row',
    backgroundColor: '#1E1E22',
    borderRadius: 8,
    padding: 2,
    borderWidth: 1,
    borderColor: '#2D2D32',
  },
  sortBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  sortBtnActive: {
    backgroundColor: '#FACC15',
  },
  sortBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  sortBtnTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  podiumGrid: {
    marginBottom: 18,
    gap: 8,
  },
  podiumCard: {
    borderRadius: 14,
    padding: 14,
  },
  podiumGold: {
    backgroundColor: '#1A180E',
    borderWidth: 1.5,
    borderColor: '#FACC15',
  },
  podiumBadgeGold: {
    backgroundColor: '#FACC15',
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginBottom: 8,
  },
  podiumBadgeText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '900',
  },
  podiumItemName: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 6,
  },
  podiumMetrics: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: 6,
  },
  podiumQtyText: {
    color: '#E4E4E7',
    fontSize: 14,
  },
  podiumRevText: {
    color: '#4ADE80',
    fontSize: 17,
    fontWeight: '900',
  },
  shareBadge: {
    backgroundColor: '#27272A',
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  shareBadgeText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '700',
  },
  podiumSubRow: {
    flexDirection: 'row',
    gap: 8,
  },
  podiumSubCard: {
    flex: 1,
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
  },
  podiumSilver: {
    backgroundColor: '#141416',
    borderColor: '#3F3F46',
  },
  podiumBronze: {
    backgroundColor: '#161412',
    borderColor: '#452A18',
  },
  podiumSubRank: {
    fontSize: 13,
    fontWeight: '800',
    color: '#E4E4E7',
    marginBottom: 2,
  },
  podiumSubName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  podiumSubStat: {
    fontSize: 13,
    color: '#A1A1AA',
  },
  allMenuTitle: {
    color: '#E4E4E7',
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 10,
    marginTop: 4,
  },
  menuTableHeader: {
    flexDirection: 'row',
    backgroundColor: '#1A1A1E',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    marginBottom: 6,
  },
  mthText: {
    color: '#A1A1AA',
    fontSize: 13,
    fontWeight: '700',
  },
  menuTableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  menuTableRowAlt: {
    backgroundColor: '#161619',
  },
  rankNumber: {
    fontSize: 13,
    fontWeight: '800',
    color: '#71717A',
    width: 24,
  },
  rankTop: {
    fontSize: 14,
  },
  menuItemName: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  miniBarTrack: {
    height: 4,
    backgroundColor: '#27272A',
    borderRadius: 2,
    marginTop: 4,
    marginLeft: 24,
    overflow: 'hidden',
  },
  miniBarFill: {
    height: '100%',
    backgroundColor: '#FACC15',
    borderRadius: 2,
  },
  mtdText: {
    fontSize: 13,
  },
  sharePercentText: {
    color: '#A1A1AA',
    fontSize: 12,
    marginTop: 2,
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

  // Merchant Wallet & On-Demand Withdrawal Styles
  merchantWalletCard: {
    backgroundColor: '#121214',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 16,
    marginBottom: 16,
  },
  merchantWalletHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  merchantWalletTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  merchantWalletSub: {
    fontSize: 11,
    color: '#A1A1AA',
    marginTop: 2,
  },
  onDemandTag: {
    backgroundColor: 'rgba(250, 204, 21, 0.12)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  onDemandTagText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FACC15',
  },
  merchantBalanceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#18181B',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  merchantBalanceLabel: {
    fontSize: 11,
    color: '#A1A1AA',
    marginBottom: 4,
  },
  merchantBalanceValue: {
    fontSize: 22,
    fontWeight: '900',
    color: '#4ADE80',
  },
  merchantWithdrawBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  merchantWithdrawBtnText: {
    fontSize: 12,
    fontWeight: '900',
    color: '#000000',
  },
  merchantWithdrawalsList: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#27272A',
  },
  merchantWithdrawalsListTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#A1A1AA',
    marginBottom: 8,
  },
  merchantWithdrawItem: {
    backgroundColor: '#18181B',
    borderRadius: 8,
    padding: 10,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  merchantWithdrawItemAmt: {
    fontSize: 14,
    fontWeight: '900',
    color: '#FACC15',
  },
  merchantWithdrawBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  merchantWithdrawPending: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  merchantWithdrawCompleted: {
    backgroundColor: 'rgba(74, 222, 128, 0.15)',
    borderWidth: 1,
    borderColor: '#4ADE80',
  },
  merchantWithdrawRejected: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderWidth: 1,
    borderColor: '#EF4444',
  },
  merchantWithdrawBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  merchantWithdrawPendingText: {
    color: '#FACC15',
  },
  merchantWithdrawCompletedText: {
    color: '#4ADE80',
  },
  merchantWithdrawRejectedText: {
    color: '#EF4444',
  },
  merchantWithdrawItemSub: {
    fontSize: 10,
    color: '#71717A',
    marginTop: 2,
  },
  merchantWithdrawRefText: {
    fontSize: 10,
    color: '#4ADE80',
    marginTop: 2,
  },
  viewHistoryBtn: {
    backgroundColor: 'rgba(250, 204, 21, 0.12)',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  viewHistoryBtnText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '800',
  },
  historyModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  historyCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyCloseText: {
    color: '#A1A1AA',
    fontSize: 14,
    fontWeight: '800',
  },
  historyFilterTabs: {
    flexDirection: 'row',
    backgroundColor: '#141416',
    borderRadius: 10,
    padding: 3,
    gap: 4,
  },
  historyFilterTab: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 7,
    alignItems: 'center',
  },
  historyFilterTabActive: {
    backgroundColor: '#27272A',
  },
  historyFilterTabText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#71717A',
  },
  historyFilterTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  historyEmptyBox: {
    paddingVertical: 24,
    alignItems: 'center',
  },
  historyEmptyText: {
    color: '#71717A',
    fontSize: 13,
  },
  historyModalFooter: {
    borderTopWidth: 1,
    borderTopColor: '#27272A',
    paddingTop: 12,
  },
  historyDoneBtn: {
    backgroundColor: '#27272A',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  historyDoneBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },

  // Modal Styles
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#18181B',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 20,
    width: '100%',
    maxWidth: 440,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  modalSub: {
    fontSize: 12,
    color: '#A1A1AA',
    marginBottom: 16,
    lineHeight: 18,
  },
  bankAccountCard: {
    backgroundColor: '#121214',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 16,
  },
  bankName: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  bankNo: {
    fontSize: 13,
    color: '#A1A1AA',
    marginBottom: 4,
  },
  bankLimit: {
    fontSize: 11,
    color: '#4ADE80',
    fontWeight: '700',
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#E4E4E7',
    marginBottom: 8,
  },
  modalInput: {
    backgroundColor: '#121214',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#3F3F46',
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 12,
  },
  quickAmountRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 18,
  },
  quickAmtBtn: {
    flex: 1,
    backgroundColor: '#27272A',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  quickAmtText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FACC15',
  },
  modalBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  modalCancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: {
    color: '#A1A1AA',
    fontWeight: '700',
    fontSize: 14,
  },
  modalConfirmBtn: {
    flex: 1.4,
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

  // Hero Income header & hint badge
  heroIncomeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    marginBottom: 6,
  },
  clickableHintBadge: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(250, 204, 21, 0.4)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  clickableHintText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '800',
  },
  orderReceiptHintBadge: {
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  orderReceiptHintText: {
    color: '#FACC15',
    fontSize: 10,
    fontWeight: '700',
  },

  // Report Detail Modal Styles
  reportModalCard: {
    maxHeight: '92%',
    maxWidth: 680,
    padding: 16,
  },
  reportModalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
    paddingBottom: 12,
  },
  reportModalTitle: {
    fontSize: 17,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  reportModalSub: {
    fontSize: 12,
    color: '#A1A1AA',
    marginTop: 3,
  },
  reportLinkedTabsGrid: {
    flexDirection: 'row',
    gap: 8,
    marginVertical: 12,
  },
  reportLinkedTab: {
    flex: 1,
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 12,
    padding: 8,
    alignItems: 'center',
  },
  reportLinkedTabActiveNet: {
    borderColor: '#22C55E',
    backgroundColor: '#102416',
  },
  reportLinkedTabActiveSales: {
    borderColor: '#E4E4E7',
    backgroundColor: '#27272A',
  },
  reportLinkedTabActiveGp: {
    borderColor: '#EF4444',
    backgroundColor: '#2A1416',
  },
  reportLinkedTabActiveOrders: {
    borderColor: '#FACC15',
    backgroundColor: '#292206',
  },
  reportLinkedTabIcon: {
    fontSize: 16,
    marginBottom: 2,
  },
  reportLinkedTabLabel: {
    fontSize: 11,
    color: '#A1A1AA',
    fontWeight: '700',
    marginBottom: 2,
    textAlign: 'center',
  },
  reportLinkedTabVal: {
    fontSize: 13,
    fontWeight: '900',
    marginBottom: 2,
  },
  reportLinkedTabHint: {
    fontSize: 9,
    color: '#71717A',
    fontWeight: '700',
  },
  reportFilterRow: {
    marginBottom: 10,
    gap: 8,
  },
  reportSearchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 38,
  },
  reportSearchIcon: {
    fontSize: 14,
    marginRight: 6,
  },
  reportSearchInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    paddingVertical: 0,
  },
  reportStatusTabs: {
    flexDirection: 'row',
    gap: 6,
  },
  reportStatusTab: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: '#141416',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  reportStatusTabActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  reportStatusTabText: {
    fontSize: 11,
    color: '#A1A1AA',
    fontWeight: '700',
  },
  reportStatusTabTextActive: {
    color: '#000000',
    fontWeight: '900',
  },
  reportScrollBody: {
    maxHeight: 380,
  },
  reportFormulaCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 14,
    padding: 12,
  },
  reportFormulaTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 10,
  },
  reportMathRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  reportMathBox: {
    flex: 1,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    padding: 8,
    alignItems: 'center',
  },
  reportMathLabel: {
    fontSize: 10,
    color: '#A1A1AA',
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 2,
  },
  reportMathValue: {
    fontSize: 13,
    fontWeight: '900',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  reportMathSub: {
    fontSize: 9,
    color: '#71717A',
    fontWeight: '600',
  },
  reportMathOp: {
    fontSize: 18,
    fontWeight: '900',
    color: '#A1A1AA',
  },
  reportFormulaExplain: {
    fontSize: 11,
    color: '#9CA3AF',
    lineHeight: 16,
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#222225',
    paddingTop: 8,
  },
  reportTableCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 14,
    padding: 12,
  },
  reportTableCardTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FACC15',
    marginBottom: 10,
  },
  reportTableHeaderRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
    paddingBottom: 6,
    marginBottom: 6,
  },
  rthText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#A1A1AA',
  },
  reportTableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 7,
    paddingHorizontal: 4,
    borderRadius: 6,
  },
  reportTableRowAlt: {
    backgroundColor: '#18181B',
  },
  rtdOrderNo: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FACC15',
  },
  rtdCustomer: {
    fontSize: 10,
    color: '#A1A1AA',
  },
  rtdVal: {
    fontSize: 12,
    fontWeight: '700',
    color: '#E4E4E7',
    textAlign: 'right',
  },
  rtdViewBtn: {
    backgroundColor: '#27272A',
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
  },
  rtdViewBtnText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  reportEmptyBox: {
    paddingVertical: 20,
    alignItems: 'center',
  },
  reportEmptyText: {
    color: '#71717A',
    fontSize: 12,
  },
  reportSalesSummaryCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 14,
    padding: 12,
  },
  reportSalesSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  reportSalesSummaryItem: {
    flex: 1,
    alignItems: 'center',
  },
  reportSalesSummaryDivider: {
    width: 1,
    height: 36,
    backgroundColor: '#27272A',
  },
  reportSalesSummaryLabel: {
    fontSize: 10,
    color: '#A1A1AA',
    fontWeight: '700',
    marginBottom: 2,
    textAlign: 'center',
  },
  reportSalesSummaryValue: {
    fontSize: 15,
    fontWeight: '900',
    color: '#4ADE80',
    marginBottom: 2,
  },
  reportSalesSummarySub: {
    fontSize: 9,
    color: '#71717A',
  },
  reportDishItemCard: {
    borderBottomWidth: 1,
    borderBottomColor: '#1E1E22',
    paddingVertical: 8,
  },
  reportDishItemTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  dishRankBadge: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dishRankBadgeTop: {
    backgroundColor: 'rgba(250, 204, 21, 0.2)',
  },
  dishRankText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  dishNameText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  dishPriceText: {
    fontSize: 10,
    color: '#A1A1AA',
  },
  dishRevenueText: {
    fontSize: 13,
    fontWeight: '900',
    color: '#4ADE80',
  },
  dishQtyText: {
    fontSize: 10,
    color: '#A1A1AA',
  },
  dishProgressBarBg: {
    height: 4,
    backgroundColor: '#27272A',
    borderRadius: 2,
    overflow: 'hidden',
  },
  dishProgressBarFill: {
    height: '100%',
    borderRadius: 2,
  },
  reportGpCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 14,
    padding: 12,
  },
  reportGpCardTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 6,
  },
  reportGpCardDesc: {
    fontSize: 11,
    color: '#9CA3AF',
    lineHeight: 16,
    marginBottom: 10,
  },
  reportGpStatsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  reportGpStatBox: {
    flex: 1,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    padding: 8,
    alignItems: 'center',
  },
  reportGpStatLabel: {
    fontSize: 10,
    color: '#A1A1AA',
    fontWeight: '700',
    marginBottom: 2,
    textAlign: 'center',
  },
  reportGpStatValue: {
    fontSize: 13,
    fontWeight: '900',
    color: '#F87171',
    marginBottom: 2,
  },
  reportGpStatSub: {
    fontSize: 9,
    color: '#71717A',
    textAlign: 'center',
  },
  reportSectionHeader: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FACC15',
    marginBottom: 4,
  },
  reportDetailOrderCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 12,
    padding: 10,
    marginBottom: 8,
  },
  reportDetailOrderTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 6,
  },
  reportDetailOrderNo: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FACC15',
  },
  reportDetailOrderSub: {
    fontSize: 10,
    color: '#A1A1AA',
    marginTop: 2,
  },
  openReceiptBadge: {
    backgroundColor: '#27272A',
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
  },
  openReceiptBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  reportDetailItemsBox: {
    gap: 2,
    marginVertical: 4,
  },
  reportDetailItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  reportDetailItemName: {
    fontSize: 11,
    color: '#D4D4D8',
  },
  reportDetailItemPrice: {
    fontSize: 11,
    color: '#A1A1AA',
  },
  reportDetailFinRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  reportDetailFinText: {
    fontSize: 11,
    color: '#D4D4D8',
  },
  reportModalFooter: {
    borderTopWidth: 1,
    borderTopColor: '#27272A',
    paddingTop: 10,
    marginTop: 8,
  },

  // Single Order Receipt Modal Styles
  receiptModalCard: {
    maxWidth: 480,
    padding: 16,
  },
  receiptHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
    paddingBottom: 10,
    marginBottom: 10,
  },
  receiptStoreTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  receiptOrderNoText: {
    fontSize: 12,
    color: '#FACC15',
    fontWeight: '700',
    marginTop: 2,
  },
  receiptMetaCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    padding: 10,
    gap: 6,
    marginBottom: 10,
  },
  receiptMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  receiptMetaKey: {
    fontSize: 11,
    color: '#A1A1AA',
  },
  receiptMetaVal: {
    fontSize: 11,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  receiptSectionHeader: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FACC15',
    marginVertical: 6,
  },
  receiptItemsBox: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    padding: 10,
    gap: 6,
    marginBottom: 10,
  },
  receiptItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  receiptItemTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  receiptItemOpt: {
    fontSize: 10,
    color: '#71717A',
  },
  receiptItemQtyText: {
    fontSize: 11,
    color: '#A1A1AA',
  },
  receiptItemPriceText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  receiptFinancialBox: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#27272A',
    borderRadius: 10,
    padding: 10,
    gap: 6,
    marginBottom: 10,
  },
  receiptFinLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  receiptFinKey: {
    fontSize: 12,
    color: '#D4D4D8',
  },
  receiptFinVal: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  receiptFinDivider: {
    height: 1,
    backgroundColor: '#27272A',
    marginVertical: 2,
  },
  receiptFooter: {
    borderTopWidth: 1,
    borderTopColor: '#27272A',
    paddingTop: 10,
  },
});
