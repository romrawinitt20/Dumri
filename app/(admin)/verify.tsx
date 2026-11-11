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
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { supabase } from '../../src/lib/supabase';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';
import { MerchantRegistrationService } from '../../src/services/merchantRegistrationService';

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
  const [activeTab, setActiveTab] = useState<'slips' | 'users'>(
    params.tab === 'users' ? 'users' : 'slips'
  );
  const [pendingPayments, setPendingPayments] = useState<PendingPayment[]>([]);
  const [pendingUsers, setPendingUsers] = useState<PendingUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [processingId, setProcessingId] = useState<number | null>(null);

  // Slip preview modal
  const [previewSlipUrl, setPreviewSlipUrl] = useState<string | null>(null);
  const [previewModalVisible, setPreviewModalVisible] = useState(false);

  useEffect(() => {
    if (params.tab === 'users') {
      setActiveTab('users');
    } else if (params.tab === 'slips') {
      setActiveTab('slips');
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

      // 2. Load pending users & newly registered merchants
      const { data: usersData, error: usersErr } = await supabase.rpc('fn_admin_pending');
      let userList: PendingUser[] = usersData || [];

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
              storefront_image_url: m.storefront_image_url || m.merchant_profile?.storefront_image_url || null,
            });
          }
        });
      } catch (localErr) {
        console.warn('Error reading local pending merchants:', localErr);
      }

      setPendingUsers(userList);
    } catch (err: any) {
      console.warn('Admin verify load error:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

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

  const handleVerifyUser = async (userId: number, approve: boolean) => {
    try {
      setProcessingId(userId);

      // 1. Approve locally if it was a custom registered merchant
      await MerchantRegistrationService.approveMerchant(userId);

      // 2. Try Supabase RPC verification
      const { error } = await supabase.rpc('fn_admin_verify_user', {
        p_user_id: userId,
        p_approve: approve,
      });

      if (error && !error.message.includes('not found') && !error.message.includes('custom_')) {
        console.warn('Supabase verify notice:', error.message);
      }

      Alert.alert(
        'สำเร็จ',
        approve ? 'อนุมัติการเปิดใช้งานบัญชีร้านค้าเรียบร้อยแล้ว' : 'ปฏิเสธบัญชีเรียบร้อยแล้ว'
      );
      await loadData();
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setProcessingId(null);
    }
  };

  const openSlipImage = async (slipPath: string) => {
    try {
      const { data } = supabase.storage
        .from('payment-slips')
        .getPublicUrl(slipPath);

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
      <View style={styles.header}>
        <Text style={styles.headerTitle}>ตรวจสอบ & อนุมัติ</Text>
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

      {/* Tabs */}
      <View style={styles.tabsRow}>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'slips' && styles.tabBtnActive]}
          onPress={() => setActiveTab('slips')}
        >
          <Text
            style={[
              styles.tabBtnText,
              activeTab === 'slips' && styles.tabBtnTextActive,
            ]}
          >
            💳 สลิปโอนเงิน ({pendingPayments.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'users' && styles.tabBtnActive]}
          onPress={() => setActiveTab('users')}
        >
          <Text
            style={[
              styles.tabBtnText,
              activeTab === 'users' && styles.tabBtnTextActive,
            ]}
          >
            👤 ร้าน/ไรเดอร์รออนุมัติ ({pendingUsers.length})
          </Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังโหลดข้อมูลรอตรวจสอบ...</Text>
        </View>
      ) : activeTab === 'slips' ? (
        /* Slips Tab */
        pendingPayments.length === 0 ? (
          <View style={styles.emptyContainer}>
            <Text style={{ fontSize: 48, marginBottom: 12 }}>💳</Text>
            <Text style={styles.emptyTitle}>ไม่มีสลิปที่รอตรวจสอบในขณะนี้</Text>
            <Text style={styles.emptySubtitle}>
              เมื่อลูกค้าโอนเงินและแนบหลักฐาน รายการจะแสดงขึ้นที่นี่ทันที
            </Text>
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
            {pendingPayments.map((p) => {
              const isProcessing = processingId === p.payment_id;

              return (
                <View key={p.payment_id} style={styles.card}>
                  <View style={styles.cardTopRow}>
                    <Text style={styles.orderNo}>
                      {p.order_no ? `#${p.order_no}` : `#${p.order_id}`}
                    </Text>
                    <Text style={styles.amountText}>{p.amount} บาท</Text>
                  </View>

                  <Text style={styles.customerName}>👤 ผู้สั่งซื้อ: {p.customer_name}</Text>
                  <Text style={styles.methodText}>📱 วิธีการ: {p.payment_method}</Text>
                  <Text style={styles.timeText}>
                    🕒 ส่งเมื่อ:{' '}
                    {new Date(p.submitted_at).toLocaleString('th-TH', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </Text>

                  {/* Slip Preview Button */}
                  <TouchableOpacity
                    style={styles.viewSlipBtn}
                    onPress={() => openSlipImage(p.slip_object_path)}
                  >
                    <Text style={styles.viewSlipBtnText}>🖼️ ดูรูปสลิปโอนเงิน</Text>
                  </TouchableOpacity>

                  {/* Actions */}
                  <View style={styles.actionsRow}>
                    <TouchableOpacity
                      style={styles.rejectBtn}
                      disabled={isProcessing}
                      onPress={() => handleVerifyPayment(p.payment_id, false)}
                    >
                      <Text style={styles.rejectBtnText}>✕ ปฏิเสธ</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.approveBtn}
                      disabled={isProcessing}
                      onPress={() => handleVerifyPayment(p.payment_id, true)}
                    >
                      {isProcessing ? (
                        <ActivityIndicator color="#000000" />
                      ) : (
                        <Text style={styles.approveBtnText}>✓ ยืนยันชำระเงิน</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </ScrollView>
        )
      ) : (
        /* Users Tab */
        pendingUsers.length === 0 ? (
          <View style={styles.emptyContainer}>
            <Text style={{ fontSize: 48, marginBottom: 12 }}>👤</Text>
            <Text style={styles.emptyTitle}>ไม่มีสมาชิกรอการอนุมัติ</Text>
            <Text style={styles.emptySubtitle}>
              ร้านค้าและไรเดอร์ทั้งหมดได้รับการตรวจสอบเรียบร้อยแล้ว
            </Text>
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
            {pendingUsers.map((u) => {
              const isProcessing = processingId === u.user_id;

              return (
                <View key={u.user_id} style={styles.card}>
                  <View style={styles.cardTopRow}>
                    <Text style={styles.userRoleTag}>
                      {u.role === 'merchant' ? '🏪 ร้านค้า' : '🛵 ไรเดอร์'}
                    </Text>
                    <Text style={styles.timeText}>
                      สมัครเมื่อ:{' '}
                      {new Date(u.created_at).toLocaleDateString('th-TH')}
                    </Text>
                  </View>

                  <Text style={styles.userNameText}>{u.title}</Text>
                  <Text style={styles.userContactText}>
                    👤 {u.full_name} · 📞 {u.phone}
                  </Text>
                  <Text style={styles.userInfoText}>ℹ️ {u.info}</Text>
                  <Text style={styles.userBankText}>🏦 บัญชี: {u.bank}</Text>

                  {/* Physical Storefront Verification Photo */}
                  {u.storefront_image_url && (
                    <View style={{ marginTop: 10, marginBottom: 8 }}>
                      <Text style={{ fontSize: 11, color: '#A1A1AA', marginBottom: 4, fontWeight: '700' }}>
                        📸 ภาพถ่ายหน้าร้านจริง (สำหรับยืนยันพิกัดตำแหน่งร้าน):
                      </Text>
                      <Image
                        source={{ uri: u.storefront_image_url }}
                        style={{
                          width: '100%',
                          height: 160,
                          borderRadius: 8,
                          backgroundColor: '#18181B',
                          borderWidth: 1,
                          borderColor: '#3F3F46',
                        }}
                        resizeMode="cover"
                      />
                    </View>
                  )}

                  <View style={styles.actionsRow}>
                    <TouchableOpacity
                      style={styles.rejectBtn}
                      disabled={isProcessing}
                      onPress={() => handleVerifyUser(u.user_id, false)}
                    >
                      <Text style={styles.rejectBtnText}>✕ ปฏิเสธ</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.approveBtn}
                      disabled={isProcessing}
                      onPress={() => handleVerifyUser(u.user_id, true)}
                    >
                      {isProcessing ? (
                        <ActivityIndicator color="#000000" />
                      ) : (
                        <Text style={styles.approveBtnText}>✓ อนุมัติใช้งาน</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </ScrollView>
        )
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
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    backgroundColor: '#0A0A0A',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
  },
  refreshBtn: {
    padding: 6,
  },
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#1A1A1E',
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#141416',
    borderWidth: 1,
    borderColor: '#242428',
    alignItems: 'center',
  },
  tabBtnActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  tabBtnText: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '700',
  },
  tabBtnTextActive: {
    color: '#000000',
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
    padding: 32,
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
  },
  card: {
    backgroundColor: '#111113',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 14,
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  orderNo: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  amountText: {
    color: '#FACC15',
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
    fontSize: 13,
    marginBottom: 10,
  },
  viewSlipBtn: {
    backgroundColor: '#1E1B10',
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#854D0E',
    alignItems: 'center',
    marginBottom: 12,
  },
  viewSlipBtnText: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '700',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  rejectBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#261212',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    alignItems: 'center',
  },
  rejectBtnText: {
    color: '#F87171',
    fontSize: 14,
    fontWeight: '800',
  },
  approveBtn: {
    flex: 2,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#FACC15',
    alignItems: 'center',
  },
  approveBtnText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  userRoleTag: {
    backgroundColor: '#27272A',
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  userNameText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 4,
  },
  userContactText: {
    color: '#D4D4D8',
    fontSize: 13,
    marginBottom: 4,
  },
  userInfoText: {
    color: '#A1A1AA',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 4,
  },
  userBankText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 12,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.85)',
    justifyContent: 'center',
    padding: 16,
  },
  modalContent: {
    backgroundColor: '#121214',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#27272A',
    maxHeight: '80%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  modalCloseText: {
    color: '#A1A1AA',
    fontSize: 20,
    fontWeight: '800',
    padding: 4,
  },
  fullSlipImage: {
    width: '100%',
    height: 400,
    backgroundColor: '#050505',
    borderRadius: 10,
  },
});
