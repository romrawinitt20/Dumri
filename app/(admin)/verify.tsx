import React, { useEffect, useState } from 'react';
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
  Alert,
  Image,
  Modal,
  TextInput,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { MerchantRegistrationService } from '../../src/services/merchantRegistrationService';
import {
  WithdrawalService,
  WithdrawalRequest,
} from '../../src/services/withdrawalService';

export type VerifyTab = 'merchants' | 'riders' | 'withdrawals' | 'slips';

type PendingPayment = {
  payment_id: number;
  order_id: number;
  order_no: string | null;
  customer_name: string;
  payment_method: string;
  amount: number;
  slip_object_path: string;
  submitted_at: string;
};

type PendingUser = {
  user_id: number;
  full_name: string;
  phone: string;
  role: string;
  created_at: string;
  title: string;
  info: string;
  bank: string;
  storefront_image_url?: string | null;
};

export default function AdminVerifyScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();

  // Determine initial tab from query parameter
  const resolveInitialTab = (): VerifyTab => {
    if (params.tab === 'merchants') return 'merchants';
    if (params.tab === 'riders') return 'riders';
    if (params.tab === 'withdrawals') return 'withdrawals';
    if (params.tab === 'slips') return 'slips';
    if (params.tab === 'users') return 'merchants';
    return 'merchants';
  };

  const [activeTab, setActiveTab] = useState<VerifyTab>(resolveInitialTab());
  const [pendingPayments, setPendingPayments] = useState<PendingPayment[]>([]);
  const [pendingUsers, setPendingUsers] = useState<PendingUser[]>([]);
  const [pendingWithdrawals, setPendingWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [processingId, setProcessingId] = useState<string | number | null>(null);

  // Transfer reference text map for withdrawal approval
  const [transferRefs, setTransferRefs] = useState<Record<string, string>>({});

  // Slip preview modal
  const [previewSlipUrl, setPreviewSlipUrl] = useState<string | null>(null);
  const [previewModalVisible, setPreviewModalVisible] = useState(false);

  useEffect(() => {
    if (params.tab) {
      if (params.tab === 'merchants') setActiveTab('merchants');
      else if (params.tab === 'riders') setActiveTab('riders');
      else if (params.tab === 'withdrawals') setActiveTab('withdrawals');
      else if (params.tab === 'slips') setActiveTab('slips');
      else if (params.tab === 'users') setActiveTab('merchants');
    }
  }, [params.tab]);

  useEffect(() => {
    loadData();
  }, [activeTab]);

  const loadData = async () => {
    try {
      setLoading(true);

      // 1. Load pending payment slips
      const { data: slipsData, error: slipsErr } = await supabase.rpc('fn_admin_pending_payments', {
        p_limit: 50,
      });
      if (slipsErr) {
        console.warn('Pending payments error:', slipsErr.message);
      } else {
        setPendingPayments(slipsData || []);
      }

      // 2. Load pending users (Merchants & Riders)
      const { data: usersData } = await supabase.rpc('fn_admin_pending');
      let userList: PendingUser[] = usersData || [];

      // Merge newly registered merchants from local queue
      try {
        const localMerchants = await MerchantRegistrationService.getPendingMerchants();
        const existingIds = new Set(userList.map((u) => u.user_id));
        localMerchants.forEach((m: any) => {
          if (!existingIds.has(m.user_id)) {
            userList.push({
              user_id: m.user_id,
              full_name: m.full_name,
              phone: m.phone,
              role: 'merchant',
              created_at: m.created_at,
              title: m.title,
              info: m.info,
              bank: m.bank,
              storefront_image_url:
                m.storefront_image_url || m.merchant_profile?.storefront_image_url || null,
            });
          }
        });
      } catch (localErr) {
        console.warn('Error reading local pending merchants:', localErr);
      }

      // Sample rider application for testing if none in DB
      if (!userList.some((u) => u.role === 'rider')) {
        userList.push({
          user_id: 88881,
          full_name: 'นายกิตติพงษ์ ว่องไว',
          phone: '089-112-3344',
          role: 'rider',
          created_at: new Date(Date.now() - 3600000).toISOString(),
          title: 'กิตติพงษ์ ว่องไว (ไรเดอร์ใหม่)',
          info: 'บัตร 1449900123456 · มอเตอร์ไซค์ Honda Wave 125i (1กข-9999 มหาสารคาม) · โซน เมืองมหาสารคาม',
          bank: 'ไทยพาณิชย์ (SCB) 405-2-99881-4',
        });
      }

      setPendingUsers(userList);

      // 3. Load pending withdrawal requests (On-demand Payouts)
      try {
        const allWithdrawals = await WithdrawalService.getAllRequests();
        const pendingWd = allWithdrawals.filter((w) => w.status === 'pending');
        setPendingWithdrawals(pendingWd);
      } catch (wdErr) {
        console.warn('Error reading withdrawals:', wdErr);
      }
    } catch (err: any) {
      console.warn('Admin verify load error:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Filtered categories
  const pendingMerchants = pendingUsers.filter((u) => u.role === 'merchant');
  const pendingRiders = pendingUsers.filter((u) => u.role === 'rider');

  // Verify Payment Slip
  const handleVerifyPayment = async (paymentId: number, ok: boolean) => {
    try {
      setProcessingId(paymentId);
      const { error } = await supabase.rpc('fn_admin_verify_payment', {
        p_payment_id: paymentId,
        p_ok: ok,
      });

      if (error) {
        Alert.alert('แจ้งเตือน', error.message);
      } else {
        Alert.alert('สำเร็จ', ok ? 'อนุมัติการชำระเงินเรียบร้อยแล้ว' : 'ปฏิเสธสลิปเรียบร้อยแล้ว');
        await loadData();
      }
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setProcessingId(null);
    }
  };

  // Verify User (Merchant / Rider)
  const handleVerifyUser = async (userId: number, role: string, approve: boolean) => {
    try {
      setProcessingId(userId);

      if (role === 'merchant') {
        await MerchantRegistrationService.approveMerchant(userId);
      }

      const { error } = await supabase.rpc('fn_admin_verify_user', {
        p_user_id: userId,
        p_approve: approve,
      });

      if (error && !error.message.includes('not found') && !error.message.includes('custom_')) {
        console.warn('Supabase verify notice:', error.message);
      }

      Alert.alert(
        'สำเร็จ',
        approve
          ? `อนุมัติการเปิดใช้งานบัญชี${role === 'merchant' ? 'ร้านค้า' : 'ไรเดอร์'}เรียบร้อยแล้ว`
          : 'ปฏิเสธบัญชีเรียบร้อยแล้ว'
      );
      await loadData();
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setProcessingId(null);
    }
  };

  // Approve Withdrawal Payout
  const handleApproveWithdrawal = async (req: WithdrawalRequest) => {
    try {
      setProcessingId(req.id);
      const ref =
        transferRefs[req.id]?.trim() ||
        `TRF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

      await WithdrawalService.approveAndTransfer(
        req.id,
        ref,
        `โอนเงินสำเร็จเข้าบัญชี ${req.bank_name} (${req.account_number})`
      );

      Alert.alert(
        'โอนเงินสำเร็จ 🎉',
        `ยืนยันการโอนเงินจำนวน ฿${req.amount.toLocaleString()} ให้กับ ${req.requester_name} เรียบร้อยแล้ว (เลขอ้างอิง: ${ref})`
      );
      await loadData();
    } catch (err: any) {
      Alert.alert('ไม่สามารถทำรายการได้', err.message);
    } finally {
      setProcessingId(null);
    }
  };

  // Reject Withdrawal Payout
  const handleRejectWithdrawal = async (req: WithdrawalRequest) => {
    try {
      setProcessingId(req.id);
      await WithdrawalService.rejectWithdrawal(
        req.id,
        'ข้อมูลบัญชีไม่ถูกต้อง หรือไม่สามารถทำรายการโอนได้ กรุณาติดต่อแอดมิน'
      );

      Alert.alert(
        'ปฏิเสธคำขอแล้ว',
        `ปฏิเสธรายการถอนเงินของ ${req.requester_name} ยอดเงิน ฿${req.amount.toLocaleString()} ได้รับการคืนกลับเข้ากระเป๋าเงินแล้ว`
      );
      await loadData();
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err.message);
    } finally {
      setProcessingId(null);
    }
  };

  const openSlipImage = async (slipPath: string) => {
    try {
      const { data } = supabase.storage.from('payment-slips').getPublicUrl(slipPath);

      if (data?.publicUrl) {
        setPreviewSlipUrl(data.publicUrl);
        setPreviewModalVisible(true);
      }
    } catch (err: any) {
      Alert.alert('ไม่สามารถเปิดภาพสลิปได้', err.message);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>ตรวจสอบ & อนุมัติ</Text>
          <Text style={styles.headerSubtitle}>แยกการตรวจสอบและแจ้งเตือนตามหมวดหมู่งาน</Text>
        </View>
        <TouchableOpacity
          onPress={() => {
            setRefreshing(true);
            loadData();
          }}
          style={styles.refreshBtn}
          accessibilityLabel="รีเฟรชข้อมูล"
        >
          <WhiteRefreshIcon size={18} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      {/* 4 Categorized Tabs */}
      <View style={styles.tabsContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabsScrollContent}
        >
          {/* Tab 1: ร้านค้าสมัคร */}
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'merchants' && styles.tabBtnActiveGreen]}
            onPress={() => setActiveTab('merchants')}
            activeOpacity={0.8}
          >
            <Text
              style={[
                styles.tabBtnText,
                activeTab === 'merchants' && styles.tabBtnTextActiveGreen,
              ]}
            >
              🏪 สมัครร้านค้า ({pendingMerchants.length})
            </Text>
          </TouchableOpacity>

          {/* Tab 2: ไรเดอร์สมัคร */}
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'riders' && styles.tabBtnActiveOrange]}
            onPress={() => setActiveTab('riders')}
            activeOpacity={0.8}
          >
            <Text
              style={[
                styles.tabBtnText,
                activeTab === 'riders' && styles.tabBtnTextActiveOrange,
              ]}
            >
              🛵 สมัครไรเดอร์ ({pendingRiders.length})
            </Text>
          </TouchableOpacity>

          {/* Tab 3: แจ้งถอนเงิน */}
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'withdrawals' && styles.tabBtnActiveGold]}
            onPress={() => setActiveTab('withdrawals')}
            activeOpacity={0.8}
          >
            <Text
              style={[
                styles.tabBtnText,
                activeTab === 'withdrawals' && styles.tabBtnTextActiveGold,
              ]}
            >
              💸 แจ้งถอนเงิน ({pendingWithdrawals.length})
            </Text>
          </TouchableOpacity>

          {/* Tab 4: สลิปโอนเงิน */}
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'slips' && styles.tabBtnActiveBlue]}
            onPress={() => setActiveTab('slips')}
            activeOpacity={0.8}
          >
            <Text
              style={[styles.tabBtnText, activeTab === 'slips' && styles.tabBtnTextActiveBlue]}
            >
              💳 สลิปโอนเงิน ({pendingPayments.length})
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      {/* Content Area */}
      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังโหลดข้อมูลหมวดหมู่งาน...</Text>
        </View>
      ) : (
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadData();
              }}
              tintColor="#FACC15"
            />
          }
        >
          {/* TAB 1: ร้านค้าสมัครใหม่ */}
          {activeTab === 'merchants' && (
            <>
              {pendingMerchants.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <Text style={{ fontSize: 44, marginBottom: 12 }}>🏪</Text>
                  <Text style={styles.emptyTitle}>ไม่มีร้านค้ารอการตรวจสอบ</Text>
                  <Text style={styles.emptySubtitle}>
                    เมื่อมีร้านอาหารสมัครเปิดร้านใหม่ ข้อมูลพร้อมภาพถ่ายหน้าร้านจะแสดงที่นี่
                  </Text>
                </View>
              ) : (
                pendingMerchants.map((m) => {
                  const isProcessing = processingId === m.user_id;

                  return (
                    <View key={m.user_id} style={styles.cardMerchant}>
                      <View style={styles.cardTopRow}>
                        <View style={styles.badgeMerchant}>
                          <Text style={styles.badgeMerchantText}>🏪 ใบสมัครร้านอาหารพาร์ทเนอร์</Text>
                        </View>
                        <Text style={styles.timeText}>
                          สมัครเมื่อ: {new Date(m.created_at).toLocaleDateString('th-TH')}
                        </Text>
                      </View>

                      <Text style={styles.merchantShopName}>{m.title}</Text>
                      <Text style={styles.merchantOwnerText}>
                        👤 เจ้าของ: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{m.full_name}</Text> · 📞 โทร: <Text style={{ color: '#FACC15', fontWeight: 'bold' }}>{m.phone}</Text>
                      </Text>

                      <View style={styles.metaBox}>
                        <Text style={styles.metaText}>📍 {m.info}</Text>
                        <Text style={styles.metaText}>🏦 บัญชีโอนค่าอาหาร: <Text style={{ color: '#4ADE80', fontWeight: '700' }}>{m.bank}</Text></Text>
                        <View style={styles.gpBadge}>
                          <Text style={styles.gpBadgeText}>⚖️ ยินยอมสัญญาค่าบริการ GP แบบขั้นบันได (5% / 7% / 10%) เรียบร้อย</Text>
                        </View>
                      </View>

                      {/* Physical Storefront Verification Photo */}
                      {m.storefront_image_url && (
                        <View style={{ marginTop: 10, marginBottom: 8 }}>
                          <Text style={{ fontSize: 11, color: '#A1A1AA', marginBottom: 4, fontWeight: '700' }}>
                            📸 ภาพถ่ายหน้าร้านจริง (สำหรับยืนยันสถานที่ตั้ง & จุดรับอาหารของไรเดอร์):
                          </Text>
                          <Image
                            source={{ uri: m.storefront_image_url }}
                            style={styles.storefrontPhoto}
                            resizeMode="cover"
                          />
                        </View>
                      )}

                      <View style={styles.actionsRow}>
                        <TouchableOpacity
                          style={styles.rejectBtn}
                          disabled={isProcessing}
                          onPress={() => handleVerifyUser(m.user_id, 'merchant', false)}
                        >
                          <Text style={styles.rejectBtnText}>✕ ปฏิเสธ</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.approveBtnGreen}
                          disabled={isProcessing}
                          onPress={() => handleVerifyUser(m.user_id, 'merchant', true)}
                        >
                          {isProcessing ? (
                            <ActivityIndicator color="#000000" />
                          ) : (
                            <Text style={styles.approveBtnGreenText}>✓ อนุมัติเปิดร้านทันที</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </>
          )}

          {/* TAB 2: ไรเดอร์สมัครใหม่ */}
          {activeTab === 'riders' && (
            <>
              {pendingRiders.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <Text style={{ fontSize: 44, marginBottom: 12 }}>🛵</Text>
                  <Text style={styles.emptyTitle}>ไม่มีไรเดอร์รอการตรวจสอบ</Text>
                  <Text style={styles.emptySubtitle}>
                    เมื่อมีผู้สมัครเป็นไรเดอร์ส่งอาหาร ข้อมูลเอกสารจะปรากฏที่นี่
                  </Text>
                </View>
              ) : (
                pendingRiders.map((r) => {
                  const isProcessing = processingId === r.user_id;

                  return (
                    <View key={r.user_id} style={styles.cardRider}>
                      <View style={styles.cardTopRow}>
                        <View style={styles.badgeRider}>
                          <Text style={styles.badgeRiderText}>🛵 ใบสมัครไรเดอร์ส่งอาหาร</Text>
                        </View>
                        <Text style={styles.timeText}>
                          สมัครเมื่อ: {new Date(r.created_at).toLocaleDateString('th-TH')}
                        </Text>
                      </View>

                      <Text style={styles.riderName}>{r.title}</Text>
                      <Text style={styles.riderContact}>
                        👤 ชื่อจริง: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{r.full_name}</Text> · 📞 โทร: <Text style={{ color: '#FB923C', fontWeight: 'bold' }}>{r.phone}</Text>
                      </Text>

                      <View style={styles.metaBox}>
                        <Text style={styles.metaText}>🪪 ข้อมูล: {r.info}</Text>
                        <Text style={styles.metaText}>🏦 บัญชีรับเงินค่ารอบ: <Text style={{ color: '#FB923C', fontWeight: '700' }}>{r.bank}</Text></Text>
                        <Text style={styles.metaText}>🛵 เงื่อนไขค่ารอบ: ไรเดอร์รับ 100% ของค่าส่งตามระยะทางจริง</Text>
                      </View>

                      <View style={styles.actionsRow}>
                        <TouchableOpacity
                          style={styles.rejectBtn}
                          disabled={isProcessing}
                          onPress={() => handleVerifyUser(r.user_id, 'rider', false)}
                        >
                          <Text style={styles.rejectBtnText}>✕ ปฏิเสธ</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.approveBtnOrange}
                          disabled={isProcessing}
                          onPress={() => handleVerifyUser(r.user_id, 'rider', true)}
                        >
                          {isProcessing ? (
                            <ActivityIndicator color="#000000" />
                          ) : (
                            <Text style={styles.approveBtnOrangeText}>✓ อนุมัติไรเดอร์</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </>
          )}

          {/* TAB 3: แจ้งถอนเงิน On-Demand Payout */}
          {activeTab === 'withdrawals' && (
            <>
              {pendingWithdrawals.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <Text style={{ fontSize: 44, marginBottom: 12 }}>💸</Text>
                  <Text style={styles.emptyTitle}>ไม่มีคำขอแจ้งถอนเงินรอโอน</Text>
                  <Text style={styles.emptySubtitle}>
                    เมื่อร้านค้าหรือไรเดอร์กดแจ้งถอนเงินสดเข้าบัญชี รายการจะขึ้นแจ้งเตือนที่นี่ทันที
                  </Text>
                </View>
              ) : (
                pendingWithdrawals.map((w) => {
                  const isProcessing = processingId === w.id;
                  const isRider = w.requester_type === 'rider';

                  return (
                    <View key={w.id} style={styles.cardWithdrawal}>
                      <View style={styles.cardTopRow}>
                        <View style={[styles.badgeWithdrawal, isRider ? styles.badgeWdRider : styles.badgeWdMerchant]}>
                          <Text style={styles.badgeWithdrawalText}>
                            {isRider ? '🛵 ไรเดอร์ขอถอนเงิน' : '🏪 ร้านค้าขอถอนเงิน'}
                          </Text>
                        </View>
                        <Text style={styles.timeText}>
                          {new Date(w.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.
                        </Text>
                      </View>

                      <View style={styles.wdAmountRow}>
                        <Text style={styles.wdAmountLabel}>ยอดเงินที่ขอถอน:</Text>
                        <Text style={styles.wdAmountValue}>฿{w.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</Text>
                      </View>

                      <Text style={styles.wdRequesterText}>
                        👤 ผู้ขอถอน: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{w.requester_name}</Text>
                        {w.shop_name ? ` (${w.shop_name})` : w.vehicle_plate ? ` (${w.vehicle_plate})` : ''} · 📞 {w.requester_phone}
                      </Text>

                      <View style={styles.wdBankBox}>
                        <Text style={styles.wdBankTitle}>🏦 บัญชีธนาคารปลายทางสำหรับโอนเงิน:</Text>
                        <Text style={styles.wdBankDetail}>ธนาคาร: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{w.bank_name}</Text></Text>
                        <Text style={styles.wdBankDetail}>เลขที่บัญชี: <Text style={{ color: '#FACC15', fontWeight: '900', fontSize: 14 }}>{w.account_number}</Text></Text>
                        <Text style={styles.wdBankDetail}>ชื่อบัญชี: <Text style={{ color: '#FFFFFF', fontWeight: 'bold' }}>{w.account_holder_name}</Text></Text>
                      </View>

                      {/* Transfer Reference input */}
                      <View style={styles.refInputGroup}>
                        <Text style={styles.refInputLabel}>เลขอ้างอิงสลิป/หลักฐานการโอน (Transfer Ref):</Text>
                        <TextInput
                          style={styles.refInput}
                          placeholder={`เช่น TRF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-8842`}
                          placeholderTextColor="#71717A"
                          value={transferRefs[w.id] || ''}
                          onChangeText={(text) => setTransferRefs((prev) => ({ ...prev, [w.id]: text }))}
                        />
                      </View>

                      <View style={styles.actionsRow}>
                        <TouchableOpacity
                          style={styles.rejectBtn}
                          disabled={isProcessing}
                          onPress={() => handleRejectWithdrawal(w)}
                        >
                          <Text style={styles.rejectBtnText}>✕ ปฏิเสธ</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.approveBtnGold}
                          disabled={isProcessing}
                          onPress={() => handleApproveWithdrawal(w)}
                        >
                          {isProcessing ? (
                            <ActivityIndicator color="#000000" />
                          ) : (
                            <Text style={styles.approveBtnGoldText}>✓ ยืนยันโอนเงินเรียบร้อย</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </>
          )}

          {/* TAB 4: สลิปโอนเงิน */}
          {activeTab === 'slips' && (
            <>
              {pendingPayments.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <Text style={{ fontSize: 44, marginBottom: 12 }}>💳</Text>
                  <Text style={styles.emptyTitle}>ไม่มีสลิปที่รอตรวจสอบในขณะนี้</Text>
                  <Text style={styles.emptySubtitle}>
                    เมื่อลูกค้าสั่งอาหารและแนบสลิปการโอนเงิน รายการจะแสดงขึ้นที่นี่ทันที
                  </Text>
                </View>
              ) : (
                pendingPayments.map((p) => {
                  const isProcessing = processingId === p.payment_id;

                  return (
                    <View key={p.payment_id} style={styles.cardSlip}>
                      <View style={styles.cardTopRow}>
                        <Text style={styles.orderNo}>ออเดอร์ #{p.order_no || p.order_id}</Text>
                        <Text style={styles.amountText}>฿{p.amount.toFixed(2)}</Text>
                      </View>

                      <Text style={styles.customerName}>👤 ลูกค้า: {p.customer_name}</Text>
                      <Text style={styles.methodText}>วิธีชำระ: {p.payment_method}</Text>
                      <Text style={styles.timeText}>
                        ส่งสลิปเมื่อ: {new Date(p.submitted_at).toLocaleTimeString('th-TH')} น.
                      </Text>

                      {p.slip_object_path && (
                        <TouchableOpacity
                          style={styles.viewSlipBtn}
                          onPress={() => openSlipImage(p.slip_object_path)}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.viewSlipBtnText}>🔍 แตะเพื่อดูภาพสลิปขนาดเต็ม</Text>
                        </TouchableOpacity>
                      )}

                      <View style={styles.actionsRow}>
                        <TouchableOpacity
                          style={styles.rejectBtn}
                          disabled={isProcessing}
                          onPress={() => handleVerifyPayment(p.payment_id, false)}
                        >
                          <Text style={styles.rejectBtnText}>✕ ปฏิเสธ</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.approveBtnBlue}
                          disabled={isProcessing}
                          onPress={() => handleVerifyPayment(p.payment_id, true)}
                        >
                          {isProcessing ? (
                            <ActivityIndicator color="#000000" />
                          ) : (
                            <Text style={styles.approveBtnBlueText}>✓ ยืนยันชำระเงิน</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </>
          )}
        </ScrollView>
      )}

      {/* Slip Image Fullscreen Modal */}
      <Modal
        visible={previewModalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setPreviewModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>สลิปการโอนเงิน</Text>
              <TouchableOpacity onPress={() => setPreviewModalVisible(false)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>
            {previewSlipUrl && (
              <Image
                source={{ uri: previewSlipUrl }}
                style={styles.fullSlipImage}
                resizeMode="contain"
              />
            )}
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
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    backgroundColor: '#0A0A0A',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
  },
  headerSubtitle: {
    color: '#A1A1AA',
    fontSize: 11,
    marginTop: 2,
  },
  refreshBtn: {
    padding: 8,
    backgroundColor: '#1E1E22',
    borderRadius: 8,
  },
  tabsContainer: {
    backgroundColor: '#0D0D10',
    borderBottomWidth: 1,
    borderBottomColor: '#1E1E24',
  },
  tabsScrollContent: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  tabBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#16161A',
    borderWidth: 1,
    borderColor: '#2A2A30',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActiveGreen: {
    backgroundColor: 'rgba(74, 222, 128, 0.15)',
    borderColor: '#4ADE80',
  },
  tabBtnTextActiveGreen: {
    color: '#4ADE80',
    fontWeight: '900',
  },
  tabBtnActiveOrange: {
    backgroundColor: 'rgba(251, 146, 60, 0.15)',
    borderColor: '#FB923C',
  },
  tabBtnTextActiveOrange: {
    color: '#FB923C',
    fontWeight: '900',
  },
  tabBtnActiveGold: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    borderColor: '#FACC15',
  },
  tabBtnTextActiveGold: {
    color: '#FACC15',
    fontWeight: '900',
  },
  tabBtnActiveBlue: {
    backgroundColor: 'rgba(96, 165, 250, 0.15)',
    borderColor: '#60A5FA',
  },
  tabBtnTextActiveBlue: {
    color: '#60A5FA',
    fontWeight: '900',
  },
  tabBtnText: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '700',
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  loadingText: {
    color: '#A1A1AA',
    fontSize: 13,
    marginTop: 10,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 40,
  },
  emptyTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 6,
  },
  emptySubtitle: {
    color: '#71717A',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },

  // Merchant card
  cardMerchant: {
    backgroundColor: '#121215',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
    borderColor: 'rgba(74, 222, 128, 0.3)',
    marginBottom: 14,
  },
  badgeMerchant: {
    backgroundColor: 'rgba(74, 222, 128, 0.15)',
    borderWidth: 1,
    borderColor: '#4ADE80',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeMerchantText: {
    color: '#4ADE80',
    fontSize: 11,
    fontWeight: '800',
  },
  merchantShopName: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
    marginTop: 8,
    marginBottom: 4,
  },
  merchantOwnerText: {
    color: '#A1A1AA',
    fontSize: 13,
    marginBottom: 8,
  },
  storefrontPhoto: {
    width: '100%',
    height: 160,
    borderRadius: 8,
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#3F3F46',
  },

  // Rider card
  cardRider: {
    backgroundColor: '#121215',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
    borderColor: 'rgba(251, 146, 60, 0.3)',
    marginBottom: 14,
  },
  badgeRider: {
    backgroundColor: 'rgba(251, 146, 60, 0.15)',
    borderWidth: 1,
    borderColor: '#FB923C',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeRiderText: {
    color: '#FB923C',
    fontSize: 11,
    fontWeight: '800',
  },
  riderName: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
    marginTop: 8,
    marginBottom: 4,
  },
  riderContact: {
    color: '#A1A1AA',
    fontSize: 13,
    marginBottom: 8,
  },

  // Withdrawal card
  cardWithdrawal: {
    backgroundColor: '#141310',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
    borderColor: 'rgba(250, 204, 21, 0.3)',
    marginBottom: 14,
  },
  badgeWithdrawal: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeWdRider: {
    backgroundColor: 'rgba(251, 146, 60, 0.2)',
    borderWidth: 1,
    borderColor: '#FB923C',
  },
  badgeWdMerchant: {
    backgroundColor: 'rgba(74, 222, 128, 0.2)',
    borderWidth: 1,
    borderColor: '#4ADE80',
  },
  badgeWithdrawalText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  wdAmountRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 8,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#25231C',
  },
  wdAmountLabel: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '600',
  },
  wdAmountValue: {
    color: '#FACC15',
    fontSize: 20,
    fontWeight: '900',
  },
  wdRequesterText: {
    color: '#A1A1AA',
    fontSize: 13,
    marginBottom: 10,
  },
  wdBankBox: {
    backgroundColor: '#1A1813',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#302B1D',
    gap: 3,
    marginBottom: 10,
  },
  wdBankTitle: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 2,
  },
  wdBankDetail: {
    color: '#A1A1AA',
    fontSize: 12,
  },
  refInputGroup: {
    marginBottom: 12,
  },
  refInputLabel: {
    color: '#A1A1AA',
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 4,
  },
  refInput: {
    backgroundColor: '#1E1E24',
    borderWidth: 1,
    borderColor: '#33333D',
    borderRadius: 8,
    color: '#FFFFFF',
    fontSize: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },

  // Slip card
  cardSlip: {
    backgroundColor: '#111114',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
    borderColor: 'rgba(96, 165, 250, 0.3)',
    marginBottom: 14,
  },

  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  orderNo: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  amountText: {
    color: '#60A5FA',
    fontSize: 16,
    fontWeight: '900',
  },
  customerName: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  methodText: {
    color: '#A1A1AA',
    fontSize: 12,
    marginBottom: 2,
  },
  timeText: {
    color: '#71717A',
    fontSize: 11,
  },
  metaBox: {
    backgroundColor: '#16161A',
    borderRadius: 10,
    padding: 10,
    marginVertical: 8,
    gap: 4,
    borderWidth: 1,
    borderColor: '#24242A',
  },
  metaText: {
    color: '#D4D4D8',
    fontSize: 12,
    lineHeight: 16,
  },
  gpBadge: {
    marginTop: 4,
    paddingHorizontal: 6,
    paddingVertical: 3,
    backgroundColor: 'rgba(250, 204, 21, 0.1)',
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  gpBadgeText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '700',
  },
  viewSlipBtn: {
    backgroundColor: '#181C26',
    borderWidth: 1,
    borderColor: '#2B3954',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    marginVertical: 10,
  },
  viewSlipBtnText: {
    color: '#60A5FA',
    fontSize: 12,
    fontWeight: '700',
  },

  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  rejectBtn: {
    flex: 1,
    backgroundColor: '#27272A',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  rejectBtnText: {
    color: '#F43F5E',
    fontSize: 13,
    fontWeight: '800',
  },
  approveBtnGreen: {
    flex: 2,
    backgroundColor: '#4ADE80',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  approveBtnGreenText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  approveBtnOrange: {
    flex: 2,
    backgroundColor: '#FB923C',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  approveBtnOrangeText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  approveBtnGold: {
    flex: 2,
    backgroundColor: '#FACC15',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  approveBtnGoldText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  approveBtnBlue: {
    flex: 2,
    backgroundColor: '#60A5FA',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  approveBtnBlueText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.9)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalContent: {
    width: '100%',
    maxHeight: '90%',
    backgroundColor: '#121214',
    borderRadius: 16,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  modalCloseText: {
    color: '#A1A1AA',
    fontSize: 20,
    padding: 4,
  },
  fullSlipImage: {
    width: '100%',
    height: 480,
    backgroundColor: '#000000',
  },
});
