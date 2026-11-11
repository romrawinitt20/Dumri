import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  SafeAreaView,
  Platform,
  ActivityIndicator,
  RefreshControl,
  TouchableOpacity,
  Alert,
  Modal,
  TextInput,
} from 'react-native';
import { supabase } from '../../src/lib/supabase';
import { WhiteRefreshIcon } from '../../src/components/WhiteRefreshIcon';

type ReconciliationItem = {
  check_name: string;
  expected_amount: number;
  recorded_amount: number;
  difference: number;
  check_status: string;
  details: string;
};

type LedgerEntry = {
  ledger_id: number;
  order_id: number | null;
  account_code: string;
  entry_type: string;
  amount: number;
  description: string;
  created_at: string;
};

type MerchantInvoice = {
  id: number;
  merchant_id: number;
  period_start: string;
  period_end: string;
  total_orders: number;
  total_sales: number;
  gp_amount: number;
  merchant_payout: number;
  status: string;
  paid_at: string | null;
  payout_reference: string | null;
  merchant_profiles?: {
    shop_name: string;
    bank_name: string | null;
    bank_account: string | null;
  } | null;
};

export default function AdminLedgerScreen() {
  const [activeSubTab, setActiveSubTab] = useState<'ledger' | 'settlement' | 'rider_bonus'>('ledger');

  // Ledger state
  const [summary, setSummary] = useState({
    tax_reserve_percent: 7,
    platform_wallet_balance: 0,
    tax_reserve_balance: 0,
    gp_pending_balance: 0,
    total_gp_recorded: 0,
    last_ledger_entry_at: null,
  });
  const [reconciliation, setReconciliation] = useState<ReconciliationItem[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);

  // Invoices & settlement state
  const [invoices, setInvoices] = useState<MerchantInvoice[]>([]);
  const [generatingInvoices, setGeneratingInvoices] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<MerchantInvoice | null>(null);
  const [payoutRef, setPayoutRef] = useState('');
  const [payoutNote, setPayoutNote] = useState('');
  const [payingInvoice, setPayingInvoice] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    loadData();
  }, [activeSubTab]);

  const loadData = async () => {
    try {
      setLoading(true);
      if (activeSubTab === 'ledger') {
        const { data: sumData } = await supabase.rpc('fn_admin_platform_finance_summary');
        if (sumData && sumData.length > 0) setSummary(sumData[0]);

        const { data: recData } = await supabase.rpc('fn_admin_financial_reconciliation');
        if (recData) setReconciliation(recData);

        const { data: legData } = await supabase.rpc('fn_admin_platform_finance_ledger', {
          p_limit: 30,
          p_account_code: null,
        });
        if (legData) setLedgerEntries(legData);
      } else if (activeSubTab === 'settlement') {
        const { data: invData, error } = await supabase
          .from('merchant_invoices')
          .select(`
            *,
            merchant_profiles (
              shop_name,
              bank_name,
              bank_account
            )
          `)
          .order('period_start', { ascending: false });

        if (!error && invData) {
          setInvoices(invData as any);
        }
      }
    } catch (err: any) {
      console.warn('Admin ledger load error:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleGenerateDailyInvoices = async () => {
    try {
      setGeneratingInvoices(true);
      const today = new Date();
      const yesterday = new Date(today);
      yesterday.setDate(yesterday.getDate() - 1);

      const startStr = yesterday.toISOString().split('T')[0];
      const endStr = today.toISOString().split('T')[0];

      const { data, error } = await supabase.rpc('fn_admin_generate_merchant_invoices', {
        p_period_start: startStr,
        p_period_end: endStr,
      });

      if (error) {
        Alert.alert('แจ้งเตือน', error.message);
      } else {
        Alert.alert(
          'ตัดรอบบิลสำเร็จ!',
          `สร้างรอบบิลร้านค้าจำนวน ${data?.length || 0} รายการ (รอบเวลาโอนสุทธิ 10:00 - 12:00 น.)`
        );
        await loadData();
      }
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setGeneratingInvoices(false);
    }
  };

  const handleConfirmPayout = async () => {
    if (!selectedInvoice) return;
    if (!payoutRef.trim()) {
      Alert.alert('ข้อมูลไม่ครบ', 'กรุณาระบุเลขที่อ้างอิงการโอนเงิน (เช่น เลขที่สลิปธนาคาร)');
      return;
    }

    try {
      setPayingInvoice(true);
      const { error } = await supabase.rpc('fn_admin_mark_merchant_invoice_paid', {
        p_invoice_id: selectedInvoice.id,
        p_payout_reference: payoutRef.trim(),
        p_note: payoutNote.trim() || null,
      });

      if (error) {
        Alert.alert('แจ้งเตือน', error.message);
      } else {
        Alert.alert('สำเร็จ', 'บันทึกการโอนเงินสุทธิให้ร้านค้าเรียบร้อยแล้ว');
        setSelectedInvoice(null);
        setPayoutRef('');
        setPayoutNote('');
        await loadData();
      }
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setPayingInvoice(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>บัญชีระบบ & การเงิน</Text>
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

      {/* Sub Tabs */}
      <View style={styles.tabsRow}>
        <TouchableOpacity
          style={[styles.tabBtn, activeSubTab === 'ledger' && styles.tabBtnActive]}
          onPress={() => setActiveSubTab('ledger')}
        >
          <Text
            style={[
              styles.tabBtnText,
              activeSubTab === 'ledger' && styles.tabBtnTextActive,
            ]}
          >
            📑 บัญชี & ภาษี 7%
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, activeSubTab === 'settlement' && styles.tabBtnActive]}
          onPress={() => setActiveSubTab('settlement')}
        >
          <Text
            style={[
              styles.tabBtnText,
              activeSubTab === 'settlement' && styles.tabBtnTextActive,
            ]}
          >
            🏦 โอนร้านค้า (10-12น.)
          </Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังโหลดข้อมูลการเงิน...</Text>
        </View>
      ) : activeSubTab === 'ledger' ? (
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
          {/* Main Account Balances */}
          <View style={styles.balanceCard}>
            <Text style={styles.cardHeader}>💼 บัญชีแยกประเภทระบบ (Platform Ledger)</Text>

            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>ยอด GP รวมที่ระบบบันทึกได้:</Text>
              <Text style={styles.summaryVal}>
                {Number(summary.total_gp_recorded).toLocaleString()} ฿
              </Text>
            </View>

            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>รายได้บริษัทสุทธิ (Platform Wallet):</Text>
              <Text style={styles.summaryValPrimary}>
                {Number(summary.platform_wallet_balance).toLocaleString()} ฿
              </Text>
            </View>

            <View style={styles.divider} />

            <View style={styles.summaryRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.summaryLabel}>
                  เงินสำรองภาษี ({summary.tax_reserve_percent}% Tax Reserve):
                </Text>
                <Text style={styles.taxSub}>กันไว้จ่ายภาษีตามกฎหมาย ห้ามนำไปใช้หมุนเวียน</Text>
              </View>
              <Text style={styles.summaryValTax}>
                {Number(summary.tax_reserve_balance).toLocaleString()} ฿
              </Text>
            </View>
          </View>

          {/* Reconciliation Audit Card */}
          <View style={styles.card}>
            <View style={styles.cardTitleRow}>
              <Text style={styles.cardTitle}>🛡️ การตรวจสอบความถูกต้องทางบัญชี (Audit)</Text>
              <View style={styles.allPassBadge}>
                <Text style={styles.allPassText}>
                  {reconciliation.every((r) => r.check_status === 'ok')
                    ? '✓ บัญชีตรง 100%'
                    : '⚠️ พบส่วนต่าง'}
                </Text>
              </View>
            </View>

            {reconciliation.map((r, idx) => (
              <View key={idx} style={styles.recItemRow}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={styles.recDetailsText}>{r.details}</Text>
                  <Text style={styles.recCheckName}>{r.check_name}</Text>
                </View>
                <View
                  style={[
                    styles.statusBadge,
                    r.check_status === 'ok' ? styles.statusOk : styles.statusMismatch,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusBadgeText,
                      r.check_status === 'ok' ? styles.statusTextOk : styles.statusTextMismatch,
                    ]}
                  >
                    {r.check_status === 'ok' ? 'OK' : 'MISMATCH'}
                  </Text>
                </View>
              </View>
            ))}
          </View>

          {/* Ledger Transactions */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>📜 รายการเคลื่อนไหวในบัญชีแยกประเภท</Text>
            {ledgerEntries.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>ยังไม่มีรายการเคลื่อนไหว</Text>
              </View>
            ) : (
              ledgerEntries.map((entry) => (
                <View key={entry.ledger_id} style={styles.entryRow}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <Text style={styles.entryDesc}>{entry.description}</Text>
                    <View style={styles.entryMetaRow}>
                      <Text style={styles.accountBadge}>{entry.account_code}</Text>
                      <Text style={styles.entryTime}>
                        {new Date(entry.created_at).toLocaleString('th-TH', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}
                      </Text>
                    </View>
                  </View>
                  <Text
                    style={[
                      styles.entryAmount,
                      { color: entry.amount >= 0 ? '#4ADE80' : '#EF4444' },
                    ]}
                  >
                    {entry.amount >= 0 ? `+${entry.amount}` : entry.amount} ฿
                  </Text>
                </View>
              ))
            )}
          </View>
        </ScrollView>
      ) : (
        /* Settlement Tab */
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
          {/* Daily Accounting & Shop Invoices Card */}
          <View style={styles.cutoffCard}>
            <Text style={styles.cutoffHeader}>📊 สรุปยอดบัญชี & บิลร้านค้า</Text>
            <Text style={styles.cutoffDesc}>
              คำนวณยอดขายสำเร็จ หัก GP 7% และสรุปยอดสุทธิของร้านค้าเพื่อตรวจสอบกับยอดแจ้งถอนเงิน
            </Text>
            <TouchableOpacity
              style={styles.cutoffBtn}
              disabled={generatingInvoices}
              onPress={handleGenerateDailyInvoices}
            >
              {generatingInvoices ? (
                <ActivityIndicator color="#000000" />
              ) : (
                <Text style={styles.cutoffBtnText}>⚡ กดประมวลผลสรุปบิลร้านค้า</Text>
              )}
            </TouchableOpacity>
          </View>

          <Text style={styles.sectionTitle}>
            📋 รายการบิลร้านค้า ({invoices.length} บิล)
          </Text>

          {invoices.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>ยังไม่มีบิลที่สร้างในระบบ</Text>
            </View>
          ) : (
            invoices.map((inv) => (
              <View key={inv.id} style={styles.card}>
                <View style={styles.cardTitleRow}>
                  <Text style={styles.invoiceShop}>
                    🏪 {inv.merchant_profiles?.shop_name || `ร้าน ID #${inv.merchant_id}`}
                  </Text>
                  <View
                    style={[
                      styles.statusBadge,
                      inv.status === 'paid' ? styles.statusOk : styles.statusPending,
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusBadgeText,
                        inv.status === 'paid' ? styles.statusTextOk : styles.statusTextPending,
                      ]}
                    >
                      {inv.status === 'paid' ? 'โอนแล้ว' : 'รอโอนเงิน'}
                    </Text>
                  </View>
                </View>

                <Text style={styles.periodText}>
                  รอบ: {inv.period_start} ถึง {inv.period_end} ({inv.total_orders} ออเดอร์)
                </Text>

                <View style={styles.invoiceFinancialRow}>
                  <View>
                    <Text style={styles.invFinLbl}>ยอดขายรวม</Text>
                    <Text style={styles.invFinVal}>{inv.total_sales} ฿</Text>
                  </View>
                  <View>
                    <Text style={styles.invFinLbl}>หัก GP</Text>
                    <Text style={[styles.invFinVal, { color: '#EF4444' }]}>
                      -{inv.gp_amount} ฿
                    </Text>
                  </View>
                  <View>
                    <Text style={styles.invFinLbl}>ยอดโอนสุทธิ</Text>
                    <Text style={[styles.invFinVal, { color: '#4ADE80' }]}>
                      {inv.merchant_payout} ฿
                    </Text>
                  </View>
                </View>

                {inv.merchant_profiles?.bank_account && (
                  <Text style={styles.bankText}>
                    🏦 ธนาคาร: {inv.merchant_profiles.bank_name || '-'}{' '}
                    เลขบัญชี: {inv.merchant_profiles.bank_account}
                  </Text>
                )}

                {inv.status === 'paid' ? (
                  <View style={styles.paidInfoBox}>
                    <Text style={styles.paidInfoText}>
                      ✓ โอนเมื่อ: {new Date(inv.paid_at || '').toLocaleString('th-TH')}{'\n'}
                      เลขอ้างอิง: {inv.payout_reference}
                    </Text>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.payoutActionBtn}
                    onPress={() => setSelectedInvoice(inv)}
                  >
                    <Text style={styles.payoutActionBtnText}>
                      💸 บันทึกการโอนเงินสุทธิ ({inv.merchant_payout} ฿)
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ))
          )}
        </ScrollView>
      )}

      {/* Payout Confirmation Modal */}
      <Modal
        visible={!!selectedInvoice}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setSelectedInvoice(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.cardTitleRow}>
              <Text style={styles.modalTitle}>บันทึกการโอนเงินสุทธิให้ร้านค้า</Text>
              <TouchableOpacity onPress={() => setSelectedInvoice(null)}>
                <Text style={{ color: '#A1A1AA', fontSize: 18, fontWeight: '700' }}>✕</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.modalSub}>
              ยอดเงินที่ต้องโอน:{' '}
              <Text style={{ color: '#FACC15', fontWeight: '900' }}>
                {selectedInvoice?.merchant_payout} บาท
              </Text>
            </Text>

            <Text style={styles.fieldLabel}>เลขอ้างอิงการโอน / Transaction Ref *</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="เช่น KBANK-TX-987654321"
              placeholderTextColor="#71717A"
              value={payoutRef}
              onChangeText={setPayoutRef}
            />

            <Text style={styles.fieldLabel}>หมายเหตุเพิ่มเติม (ไม่บังคับ)</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="หมายเหตุการโอน..."
              placeholderTextColor="#71717A"
              value={payoutNote}
              onChangeText={setPayoutNote}
            />

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setSelectedInvoice(null)}
              >
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.confirmPayoutBtn}
                disabled={payingInvoice}
                onPress={handleConfirmPayout}
              >
                {payingInvoice ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.confirmPayoutBtnText}>✓ ยืนยันการโอนเงิน</Text>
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
  balanceCard: {
    backgroundColor: '#16130B',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#854D0E',
    marginBottom: 16,
  },
  cardHeader: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '900',
    marginBottom: 12,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  summaryLabel: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '600',
  },
  taxSub: {
    color: '#71717A',
    fontSize: 12,
    marginTop: 2,
  },
  summaryVal: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  summaryValPrimary: {
    color: '#FACC15',
    fontSize: 19,
    fontWeight: '900',
  },
  summaryValTax: {
    color: '#38BDF8',
    fontSize: 17,
    fontWeight: '900',
  },
  divider: {
    height: 1,
    backgroundColor: '#2E220D',
    marginVertical: 10,
  },
  card: {
    backgroundColor: '#111113',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 16,
  },
  cardTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  cardTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    flex: 1,
  },
  allPassBadge: {
    backgroundColor: '#0F2916',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#166534',
  },
  allPassText: {
    color: '#4ADE80',
    fontSize: 13,
    fontWeight: '800',
  },
  recItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#1A1A1E',
  },
  recDetailsText: {
    color: '#E4E4E7',
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 2,
  },
  recCheckName: {
    color: '#71717A',
    fontSize: 12,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusOk: {
    backgroundColor: 'rgba(34, 197, 94, 0.15)',
    borderWidth: 1,
    borderColor: '#22C55E',
  },
  statusPending: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  statusMismatch: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderWidth: 1,
    borderColor: '#EF4444',
  },
  statusBadgeText: {
    fontSize: 12,
    fontWeight: '900',
  },
  statusTextOk: {
    color: '#4ADE80',
  },
  statusTextPending: {
    color: '#FACC15',
  },
  statusTextMismatch: {
    color: '#EF4444',
  },
  emptyBox: {
    padding: 20,
    alignItems: 'center',
  },
  emptyText: {
    color: '#71717A',
    fontSize: 13,
  },
  entryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#1A1A1E',
  },
  entryDesc: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
    marginBottom: 4,
  },
  entryMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  accountBadge: {
    backgroundColor: '#1E1B10',
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#854D0E',
  },
  entryTime: {
    color: '#71717A',
    fontSize: 13,
  },
  entryAmount: {
    fontSize: 16,
    fontWeight: '900',
  },
  cutoffCard: {
    backgroundColor: '#16130B',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#854D0E',
    marginBottom: 16,
  },
  cutoffHeader: {
    color: '#FACC15',
    fontSize: 17,
    fontWeight: '900',
    marginBottom: 6,
  },
  cutoffDesc: {
    color: '#D4D4D8',
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 12,
  },
  cutoffBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  cutoffBtnText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 12,
  },
  invoiceShop: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    flex: 1,
  },
  periodText: {
    color: '#71717A',
    fontSize: 13,
    marginBottom: 10,
  },
  invoiceFinancialRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#18181B',
    padding: 10,
    borderRadius: 10,
    marginBottom: 8,
  },
  invFinLbl: {
    color: '#71717A',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 2,
  },
  invFinVal: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  bankText: {
    color: '#A1A1AA',
    fontSize: 13,
    marginBottom: 10,
  },
  paidInfoBox: {
    backgroundColor: '#0F2916',
    padding: 8,
    borderRadius: 8,
  },
  paidInfoText: {
    color: '#4ADE80',
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  payoutActionBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  payoutActionBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.8)',
    justifyContent: 'center',
    padding: 20,
  },
  modalContent: {
    backgroundColor: '#121214',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  modalSub: {
    color: '#D4D4D8',
    fontSize: 13,
    marginVertical: 10,
  },
  fieldLabel: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '700',
    marginTop: 8,
    marginBottom: 4,
  },
  modalInput: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    padding: 10,
    color: '#FFFFFF',
    fontSize: 13,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 16,
  },
  cancelBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#27272A',
  },
  cancelBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  confirmPayoutBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#FACC15',
  },
  confirmPayoutBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
});
