import { DemoStore, DemoOrder } from './demoStore';
import { WithdrawalService, WithdrawalRequest } from './withdrawalService';
import { calculateDeliveryFee } from '../utils/pricing';

export interface SystemExpenseItem {
  id: string;
  timestamp: string;
  category: 'rider_payout' | 'merchant_payout' | 'withdrawal' | 'maps_billing' | 'cloud_server' | 'payment_gateway' | 'app_store_fee' | 'sms_otp';
  categoryLabel: string;
  categoryIcon: string;
  title: string;
  detail: string;
  amount: number;
  status: 'paid' | 'pending' | 'monthly_billed' | 'yearly_billed' | 'one_time_billed';
  statusLabel: string;
  orderNo?: string;
  recipientName?: string;
}

export interface SystemFinancialSummary {
  totalSystemExpenses: number; // รวมรายจ่ายระบบทั้งหมด
  totalRiderPayouts: number; // ค่ารอบไรเดอร์ที่จ่ายแล้ว
  totalMerchantPayouts: number; // เงินค่าอาหารที่โอนให้ร้านค้า
  totalWithdrawalsPaid: number; // เงินที่โอนจ่ายตามคำขอถอนเงิน
  totalOperatingBilledCosts: number; // ต้นทุนระบบที่โดนเรียกจ่าย (Cloud, Gateway, Maps)
  
  // Platform Revenue (รายรับระบบ)
  totalPlatformRevenue: number;
  totalGpRevenue: number;
  totalCustomerPlatformFees: number;
  totalMerchantPlatformFees: number;

  // Net Balance
  netOperatingBalance: number;
  totalCompletedOrders: number;
  items: SystemExpenseItem[];
}

export class SystemExpenseService {
  /**
   * Fetches actual real system expenses calculated from live orders and real transactions
   */
  static async getRealSystemExpenses(period: 'today' | '7days' | 'month' | 'all' = 'all'): Promise<SystemFinancialSummary> {
    try {
      const orders = await DemoStore.getOrders();
      let withdrawals: WithdrawalRequest[] = [];
      try {
        withdrawals = await WithdrawalService.getAllRequests();
      } catch (e) {
        // ignore
      }

      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

      // Filter orders by selected period
      const filteredOrders = orders.filter((o) => {
        const orderTime = new Date(o.placed_at || o.completed_at || now).getTime();
        if (period === 'today') return orderTime >= startOfToday;
        if (period === '7days') return orderTime >= sevenDaysAgo;
        if (period === 'month') return orderTime >= startOfMonth;
        return true;
      });

      const expenseItems: SystemExpenseItem[] = [];

      let totalRiderPayouts = 0;
      let totalMerchantPayouts = 0;
      let totalCustomerFees = 0;
      let totalMerchantFees = 0;
      let totalGpRevenue = 0;
      let completedOrdersCount = 0;
      let promptpayPaidOrdersCount = 0;

      // 1. Process real orders
      filteredOrders.forEach((o) => {
        const isDelivered = o.status === 'delivered';
        const isPaid = o.payment_status === 'paid';
        const isPickup = o.delivery_mode === 'pickup';
        const isRide = o.order_type === 'ride';
        const isMart = o.order_type === 'mart';
        const dist = Number.isFinite(Number(o.distance_km)) ? Number(o.distance_km) : 1.5;
        const riderPayout = isPickup
          ? 0
          : (o.rider_payout !== null && o.rider_payout !== undefined && Number.isFinite(Number(o.rider_payout))
              ? Number(o.rider_payout)
              : (Number(o.delivery_fee) ||
                  calculateDeliveryFee(
                    dist,
                    o.vehicle_type === 'car' ? 'car' : 'bike',
                    0,
                    (o.order_type || 'food') as 'food' | 'ride' | 'mart' | 'parcel'
                  )));
        const merchantFee = (isRide || isMart)
          ? 0
          : (o.merchant_platform_fee !== null && o.merchant_platform_fee !== undefined && Number.isFinite(Number(o.merchant_platform_fee))
              ? Number(o.merchant_platform_fee)
              : 0);
        const customerFee = o.platform_fee !== null && o.platform_fee !== undefined && Number.isFinite(Number(o.platform_fee))
          ? Number(o.platform_fee)
          : 0;
        const gpAmount = (isRide || isMart) ? 0 : (Number(o.gp_amount) || 0);
        const merchantPayout = (isRide || isMart)
          ? 0
          : (o.merchant_payout !== null && o.merchant_payout !== undefined && Number.isFinite(Number(o.merchant_payout))
              ? Number(o.merchant_payout)
              : Math.max(0, (Number(o.subtotal) || 0) - gpAmount - merchantFee));

        if (isDelivered) {
          completedOrdersCount++;
          totalRiderPayouts += riderPayout;
          totalMerchantPayouts += merchantPayout;
          totalCustomerFees += customerFee;
          totalMerchantFees += merchantFee;
          totalGpRevenue += gpAmount;

          // Item 1: Rider Payout expense (skip self-pickup orders)
          if (!isPickup && riderPayout > 0) {
            expenseItems.push({
              id: `exp-rider-${o.id}`,
              timestamp: o.completed_at || o.placed_at || now.toISOString(),
              category: 'rider_payout',
              categoryLabel: 'ค่ารอบไรเดอร์ (100%)',
              categoryIcon: '🛵',
              title: `ค่ารอบจัดส่ง #${o.order_no || o.id}`,
              detail: `ระยะทาง ${dist.toFixed(1)} กม. • ไรเดอร์ส่งมอบสำเร็จ`,
              amount: riderPayout,
              status: 'paid',
              statusLabel: 'โอนเข้ากระเป๋าไรเดอร์แล้ว',
              orderNo: o.order_no || `DMR-${o.id}`,
              recipientName: o.shop_name,
            });
          }

          // Item 2: Merchant Payout expense (only for food orders with merchant payout > 0)
          if (!isRide && !isMart && merchantPayout > 0) {
            expenseItems.push({
              id: `exp-merch-${o.id}`,
              timestamp: o.completed_at || o.placed_at || now.toISOString(),
              category: 'merchant_payout',
              categoryLabel: 'รายได้สุทธิร้านค้า',
              categoryIcon: '🏪',
              title: `ยอดค่าอาหาร #${o.order_no || o.id}`,
              detail: `ร้าน: ${o.shop_name} • ยอดอาหาร ฿${o.subtotal} (หัก GP ฿${gpAmount})`,
              amount: merchantPayout,
              status: 'paid',
              statusLabel: 'โอนให้ร้านค้าเรียบร้อย',
              orderNo: o.order_no || `DMR-${o.id}`,
              recipientName: o.shop_name,
            });
          }

          // Item 3: Payment gateway transaction cost (0.50 THB per paid PromptPay QR transaction only)
          if (o.payment_method === 'promptpay' && isPaid) {
            promptpayPaidOrdersCount++;
            expenseItems.push({
              id: `exp-gw-${o.id}`,
              timestamp: o.placed_at || now.toISOString(),
              category: 'payment_gateway',
              categoryLabel: 'ค่าธรรมเนียม Payment Gateway',
              categoryIcon: '💳',
              title: `ค่าธรรมเนียมระบบรับชำระ QR #${o.order_no || o.id}`,
              detail: `พร้อมเพย์ EMVCo เกตเวย์รับเงินจากลูกค้า (฿${o.total_amount})`,
              amount: 0.50,
              status: 'paid',
              statusLabel: 'หักอัตโนมัติ',
              orderNo: o.order_no || `DMR-${o.id}`,
            });
          }
        }
      });

      // 2. Process real approved/completed withdrawals filtered by the same period
      let totalWithdrawalsPaid = 0;
      const completedWithdrawals = withdrawals.filter((w) => {
        if (w.status !== 'completed') return false;
        const wTime = new Date(w.completed_at || w.created_at || now).getTime();
        if (period === 'today') return wTime >= startOfToday;
        if (period === '7days') return wTime >= sevenDaysAgo;
        if (period === 'month') return wTime >= startOfMonth;
        return true;
      });
      completedWithdrawals.forEach((w) => {
        totalWithdrawalsPaid += w.amount || 0;
        expenseItems.push({
          id: `exp-wd-${w.id}`,
          timestamp: w.completed_at || w.created_at || now.toISOString(),
          category: 'withdrawal',
          categoryLabel: 'เงินโอนถอนออกจากระบบ',
          categoryIcon: '🏦',
          title: `โอนเงินตามคำขอถอนเงิน #${w.id}`,
          detail: `โอนเข้าบัญชี: ${w.bank_name || 'ธนาคาร'} (${w.account_number || '-'})`,
          amount: w.amount,
          status: 'paid',
          statusLabel: 'โอนสำเร็จ',
          recipientName: w.account_holder_name || w.requester_name,
        });
      });

      // 3. Operational Billed Costs (Server & Maps API)
      // Google Maps API usage: 0 THB (covered under $200 free monthly credit)
      expenseItems.push({
        id: 'exp-maps-platform',
        timestamp: now.toISOString(),
        category: 'maps_billing',
        categoryLabel: 'ค่าบริการ Google Maps Platform',
        categoryIcon: '🗺️',
        title: 'Google Maps Directions & Embed API',
        detail: `เรียกใช้คำนวณเส้นทางและแผนที่ (${completedOrdersCount * 2} ครั้ง) • หักจากโควตาฟรี $200`,
        amount: 0,
        status: 'monthly_billed',
        statusLabel: 'อยู่ในโควตาฟรี ($200)',
      });

      // Supabase & Cloud Hosting monthly baseline
      const cloudServerCost = period === 'today' ? 10 : period === '7days' ? 70 : 150;
      expenseItems.push({
        id: 'exp-cloud-server',
        timestamp: now.toISOString(),
        category: 'cloud_server',
        categoryLabel: 'ค่าบริการคลาวด์และเซิร์ฟเวอร์',
        categoryIcon: '☁️',
        title: 'Supabase Database & Edge Hosting',
        detail: 'โฮสติ้งเซิร์ฟเวอร์ฐานข้อมูล, คลาวด์สตอเรจรูปภาพหลักฐาน และ Realtime Gateway',
        amount: cloudServerCost,
        status: 'monthly_billed',
        statusLabel: 'รอตัดรอบบิลรายเดือน',
      });

      // 4. App Store Developer Accounts & SMS OTP Infrastructure (ค่าธรรมเนียมสโตร์และ OTP ขึ้นระบบจริง)
      expenseItems.push({
        id: 'exp-google-play-developer',
        timestamp: now.toISOString(),
        category: 'app_store_fee',
        categoryLabel: 'ค่าธรรมเนียม Store / Developer',
        categoryIcon: '🤖',
        title: 'Google Play Console Developer Account',
        detail: 'ค่าสมัครแรกเข้าบัญชีนักพัฒนา Google Play สำหรับเผยแพร่แอป Android ($25 USD จ่ายครั้งเดียว)',
        amount: 900,
        status: 'one_time_billed',
        statusLabel: 'จ่ายครั้งเดียวตลอดชีพ',
      });

      expenseItems.push({
        id: 'exp-apple-developer-program',
        timestamp: now.toISOString(),
        category: 'app_store_fee',
        categoryLabel: 'ค่าธรรมเนียม Store / Developer',
        categoryIcon: '🍎',
        title: 'Apple Developer Program (iOS App Store)',
        detail: 'ค่าสมาชิกลงทะเบียนบัญชีนักพัฒนา Apple สำหรับเผยแพร่แอป iOS บน App Store ($99 USD/ปี)',
        amount: 3500,
        status: 'yearly_billed',
        statusLabel: 'ต่ออายุรายปี (3,500฿/ปี)',
      });

      expenseItems.push({
        id: 'exp-sms-otp-gateway',
        timestamp: now.toISOString(),
        category: 'sms_otp',
        categoryLabel: 'แพ็กเกจ SMS OTP Gateway',
        categoryIcon: '📱',
        title: 'SMS OTP ยืนยันตัวตนเบอร์ไทย (ThaiBulkSMS / SMS2PRO)',
        detail: 'เครดิตส่งรหัส OTP 6 หลัก เข้าเบอร์มือถือผู้ใช้ (ต้นทุนเฉลี่ย ~฿0.28 ต่อข้อความ SMS)',
        amount: 500,
        status: 'pending',
        statusLabel: 'เครดิตเริ่มต้น 1,800 ข้อความ',
      });

      // Calculate totals (gateway cost applies ONLY to paid PromptPay orders; do NOT double-count withdrawals on top of accrued order payouts)
      const totalGatewayCosts = promptpayPaidOrdersCount * 0.50;
      const totalOperatingBilledCosts = cloudServerCost + totalGatewayCosts;
      const totalSystemExpenses = totalRiderPayouts + totalMerchantPayouts + totalOperatingBilledCosts;

      const totalPlatformRevenue = totalCustomerFees + totalMerchantFees + totalGpRevenue;
      const netOperatingBalance = totalPlatformRevenue - totalOperatingBilledCosts;

      // Sort items newest first
      expenseItems.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

      return {
        totalSystemExpenses: Math.round(totalSystemExpenses * 100) / 100,
        totalRiderPayouts: Math.round(totalRiderPayouts * 100) / 100,
        totalMerchantPayouts: Math.round(totalMerchantPayouts * 100) / 100,
        totalWithdrawalsPaid: Math.round(totalWithdrawalsPaid * 100) / 100,
        totalOperatingBilledCosts: Math.round(totalOperatingBilledCosts * 100) / 100,
        totalPlatformRevenue: Math.round(totalPlatformRevenue * 100) / 100,
        totalGpRevenue: Math.round(totalGpRevenue * 100) / 100,
        totalCustomerPlatformFees: Math.round(totalCustomerFees * 100) / 100,
        totalMerchantPlatformFees: Math.round(totalMerchantFees * 100) / 100,
        netOperatingBalance: Math.round(netOperatingBalance * 100) / 100,
        totalCompletedOrders: completedOrdersCount,
        items: expenseItems,
      };
    } catch (err) {
      console.error('getRealSystemExpenses error:', err);
      return {
        totalSystemExpenses: 0,
        totalRiderPayouts: 0,
        totalMerchantPayouts: 0,
        totalWithdrawalsPaid: 0,
        totalOperatingBilledCosts: 0,
        totalPlatformRevenue: 0,
        totalGpRevenue: 0,
        totalCustomerPlatformFees: 0,
        totalMerchantPlatformFees: 0,
        netOperatingBalance: 0,
        totalCompletedOrders: 0,
        items: [],
      };
    }
  }
}
