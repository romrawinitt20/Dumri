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
} from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import { DemoStore, type DemoOrder } from '../../src/services/demoStore';

type PeriodType = 'today' | 'week' | 'month' | 'last_month';

export default function MerchantReportsScreen() {
  const { profile, signOut } = useAuth();
  const [period, setPeriod] = useState<PeriodType>('today');
  const [orders, setOrders] = useState<DemoOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [menuSortBy, setMenuSortBy] = useState<'quantity' | 'revenue'>('quantity');

  useEffect(() => {
    loadReportsData();
  }, [profile]);

  const loadReportsData = async () => {
    try {
      setLoading(true);
      const allOrders = await DemoStore.getOrders();
      // Filter for this merchant (ID 2 or profile.id)
      const merchantId = profile?.id || 2;
      const merchantOrders = allOrders.filter(
        (o) => o.merchant_id === merchantId && o.status !== 'cancelled'
      );
      setOrders(merchantOrders);
    } catch (err: any) {
      console.warn('Error loading merchant reports:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Filter orders based on period
  const now = new Date();
  const filteredOrders = orders.filter((o) => {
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

  // Calculate totals
  const totalSales = filteredOrders.reduce((sum, o) => sum + o.subtotal, 0);
  const totalGp = Number(((totalSales * 7) / 100).toFixed(2));
  const netIncome = Number((totalSales - totalGp).toFixed(2));
  const orderCount = filteredOrders.length;
  const avgOrderValue = orderCount > 0 ? Math.round(totalSales / orderCount) : 0;

  // Mock daily breakdown for monthly view
  const dailyBreakdown = [
    { date: 'วันนี้ (9 พ.ย.)', count: 4, sales: 1135, gp: 79.45, net: 1055.55 },
    { date: '8 พ.ย.', count: 6, sales: 1820, gp: 127.4, net: 1692.6 },
    { date: '7 พ.ย.', count: 5, sales: 1450, gp: 101.5, net: 1348.5 },
    { date: '6 พ.ย.', count: 7, sales: 2100, gp: 147.0, net: 1953.0 },
    { date: '5 พ.ย.', count: 4, sales: 1250, gp: 87.5, net: 1162.5 },
  ];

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

    // 1. Aggregate from actual orders in filteredOrders
    filteredOrders.forEach((order) => {
      order.items?.forEach((item) => {
        const current = map.get(item.name) || { quantity: 0, revenue: 0, price: item.price };
        current.quantity += item.quantity;
        current.revenue += item.price * item.quantity;
        map.set(item.name, current);
      });
    });

    // 2. Expand with realistic shop catalog scaled to period
    const shopName = profile?.full_name || 'ร้าน เส้น • สาย • ดึก';
    const isChickenShop = shopName.includes('ไก่');

    const defaultCatalog = isChickenShop
      ? [
          { name: 'ข้าวมันไก่ตอนเนื้อน่องพิเศษ', baseQty: 18, price: 65 },
          { name: 'ข้าวมันไก่ทอดกรอบเนื้อสะโพก', baseQty: 14, price: 65 },
          { name: 'ข้าวมันไก่ผสม (ต้ม+ทอด)', baseQty: 12, price: 75 },
          { name: 'ต้มยำไก่ฉีกมะนาวสด', baseQty: 9, price: 80 },
          { name: 'ต้มแซ่บซุปเปอร์ขาไก่ดึก', baseQty: 6, price: 90 },
          { name: 'ชาดำเย็นโบราณ', baseQty: 10, price: 25 },
          { name: 'ชาไทยเย็น หวานมัน', baseQty: 8, price: 35 },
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
              {profile?.full_name || 'ร้าน เส้น • สาย • ดึก'} (GP 7%)
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            style={styles.headerBtn}
            onPress={() => {
              setRefreshing(true);
              loadReportsData();
            }}
          >
            <Text style={{ fontSize: 18 }}>🔄</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.headerBtn} onPress={signOut}>
            <Text style={{ fontSize: 18 }}>🚪</Text>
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

        {/* Big Net Income Card */}
        <View style={styles.heroIncomeCard}>
          <Text style={styles.heroIncomeLabel}>
            💵 รายได้สุทธิที่ร้านค้าได้รับ ({period === 'today' ? 'วันนี้' : period === 'week' ? '7 วันนี้' : 'ประจำเดือน'})
          </Text>
          <Text style={styles.heroIncomeValue}>
            ฿{netIncome.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
          </Text>
          <View style={styles.heroBadgeRow}>
            <View style={styles.gpPill}>
              <Text style={styles.gpPillText}>หัก GP แพลตฟอร์ม 7% ถูกต้องตามสัญญา</Text>
            </View>
          </View>
        </View>

        {/* 3 Metric Cards Grid */}
        <View style={styles.metricGrid}>
          {/* Gross Sales */}
          <View style={styles.metricCard}>
            <Text style={styles.metricIcon}>💰</Text>
            <Text style={styles.metricLabel}>ยอดขายรวม (อาหาร)</Text>
            <Text style={styles.metricValue}>฿{totalSales.toLocaleString()}</Text>
            <Text style={styles.metricSub}>ก่อนหัก GP</Text>
          </View>

          {/* GP Fee */}
          <View style={styles.metricCard}>
            <Text style={styles.metricIcon}>🏷️</Text>
            <Text style={styles.metricLabel}>ค่าบริการ GP (7%)</Text>
            <Text style={[styles.metricValue, { color: '#F87171' }]}>
              -฿{totalGp.toLocaleString('th-TH', { minimumFractionDigits: 2 })}
            </Text>
            <Text style={styles.metricSub}>Tier มาตรฐาน 7%</Text>
          </View>

          {/* Orders Count */}
          <View style={styles.metricCard}>
            <Text style={styles.metricIcon}>📦</Text>
            <Text style={styles.metricLabel}>จำนวนออเดอร์</Text>
            <Text style={[styles.metricValue, { color: '#FACC15' }]}>{orderCount} รายการ</Text>
            <Text style={styles.metricSub}>เฉลี่ย ฿{avgOrderValue}/บิล</Text>
          </View>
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

        {/* Settlement Payout Schedule Box */}
        <View style={styles.settlementCard}>
          <View style={styles.settlementHeader}>
            <Text style={styles.settlementTitle}>🏦 รอบการโอนเงินเข้าบัญชี (Settlement)</Text>
            <View style={styles.statusActiveBadge}>
              <Text style={styles.statusActiveText}>อัตโนมัติทุกวัน</Text>
            </View>
          </View>

          <View style={styles.settlementDetails}>
            <View style={styles.settleRow}>
              <Text style={styles.settleKey}>⏰ เวลาตัดรอบยอดขาย:</Text>
              <Text style={styles.settleVal}>ทุกวัน เวลา 02:00 น. (กทม.)</Text>
            </View>
            <View style={styles.settleRow}>
              <Text style={styles.settleKey}>💸 ช่วงเวลาโอนเงิน:</Text>
              <Text style={styles.settleVal}>10:00 – 12:00 น. ของวันถัดไป</Text>
            </View>
            <View style={styles.settleRow}>
              <Text style={styles.settleKey}>🏧 บัญชีรับเงินของร้าน:</Text>
              <Text style={styles.settleVal}>ธนาคารไทยพาณิชย์ (SCB) xxx-x-xx128-9</Text>
            </View>
            <View style={styles.settleRow}>
              <Text style={styles.settleKey}>✅ สถานะรอบล่าสุด:</Text>
              <Text style={[styles.settleVal, { color: '#4ADE80', fontWeight: '800' }]}>
                โอนเรียบร้อยแล้ว (฿1,692.60)
              </Text>
            </View>
          </View>
        </View>

        {/* Daily Breakdown Table */}
        <View style={styles.tableCard}>
          <Text style={styles.tableHeaderTitle}>
            📅 สรุปยอดขายรายวันของร้านคุณ (เดือนพฤศจิกายน)
          </Text>

          <View style={styles.tableHeaderRow}>
            <Text style={[styles.thText, { flex: 2 }]}>วันที่</Text>
            <Text style={[styles.thText, { flex: 1, textAlign: 'center' }]}>ออเดอร์</Text>
            <Text style={[styles.thText, { flex: 1.5, textAlign: 'right' }]}>ยอดขาย</Text>
            <Text style={[styles.thText, { flex: 1.5, textAlign: 'right' }]}>GP 7%</Text>
            <Text style={[styles.thText, { flex: 1.8, textAlign: 'right' }]}>สุทธิ (บาท)</Text>
          </View>

          {dailyBreakdown.map((row, idx) => (
            <View key={idx} style={[styles.tableRow, idx % 2 === 1 && styles.tableRowAlt]}>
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
            </View>
          ))}
        </View>

        {/* Orders in this Period */}
        <View style={styles.ordersSection}>
          <Text style={styles.sectionTitle}>
            📝 รายการคำสั่งซื้อของร้าน ({filteredOrders.length} รายการ)
          </Text>

          {filteredOrders.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>ไม่มีรายการออเดอร์ในช่วงเวลานี้</Text>
            </View>
          ) : (
            filteredOrders.map((o) => (
              <View key={o.id} style={styles.orderCard}>
                <View style={styles.orderTopRow}>
                  <View>
                    <Text style={styles.orderNo}>#{o.order_no}</Text>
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
              </View>
            ))
          )}
        </View>
      </ScrollView>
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
    fontSize: 11,
    color: '#A1A1AA',
    fontWeight: '600',
    textAlign: 'center',
    marginBottom: 4,
  },
  metricValue: {
    fontSize: 16,
    fontWeight: '900',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  metricSub: {
    fontSize: 9,
    color: '#71717A',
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
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  statusActiveBadge: {
    backgroundColor: '#15301D',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#22C55E',
  },
  statusActiveText: {
    color: '#4ADE80',
    fontSize: 10,
    fontWeight: '800',
  },
  settlementDetails: {
    gap: 8,
  },
  settleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  settleKey: {
    fontSize: 12,
    color: '#9CA3AF',
  },
  settleVal: {
    fontSize: 12,
    color: '#E4E4E7',
    fontWeight: '600',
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
    fontSize: 11,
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
    fontSize: 11,
    color: '#D4D4D8',
  },
  ordersSection: {
    marginTop: 8,
  },
  sectionTitle: {
    fontSize: 15,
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
    fontSize: 13,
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
    fontSize: 13,
    fontWeight: '800',
    color: '#FACC15',
  },
  orderTime: {
    fontSize: 11,
    color: '#71717A',
    marginTop: 2,
  },
  orderStatusBadge: {
    backgroundColor: '#1E1E22',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  orderStatusText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#A1A1AA',
  },
  orderItemsList: {
    gap: 3,
    marginVertical: 6,
  },
  itemLine: {
    fontSize: 12,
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
    fontSize: 11,
    color: '#9CA3AF',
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
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  menuSectionSub: {
    fontSize: 11,
    color: '#A1A1AA',
    lineHeight: 16,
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
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
  },
  sortBtnActive: {
    backgroundColor: '#FACC15',
  },
  sortBtnText: {
    fontSize: 11,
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
    fontSize: 11,
    fontWeight: '900',
  },
  podiumItemName: {
    color: '#FFFFFF',
    fontSize: 15,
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
    fontSize: 13,
  },
  podiumRevText: {
    color: '#4ADE80',
    fontSize: 16,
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
    fontSize: 10,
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
    fontSize: 11,
    fontWeight: '800',
    color: '#E4E4E7',
    marginBottom: 2,
  },
  podiumSubName: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  podiumSubStat: {
    fontSize: 11,
    color: '#A1A1AA',
  },
  allMenuTitle: {
    color: '#E4E4E7',
    fontSize: 13,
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
    fontSize: 11,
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
    fontSize: 12,
    fontWeight: '800',
    color: '#71717A',
    width: 24,
  },
  rankTop: {
    fontSize: 13,
  },
  menuItemName: {
    color: '#FFFFFF',
    fontSize: 12,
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
    fontSize: 12,
  },
  sharePercentText: {
    color: '#71717A',
    fontSize: 10,
    marginTop: 2,
  },
});
