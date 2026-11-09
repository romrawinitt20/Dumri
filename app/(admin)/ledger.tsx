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
} from 'react-native';
import { supabase } from '../../src/lib/supabase';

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

export default function AdminLedgerScreen() {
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
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    loadLedgerData();
  }, []);

  const loadLedgerData = async () => {
    try {
      // 1. Finance summary
      const { data: sumData } = await supabase.rpc('fn_admin_platform_finance_summary');
      if (sumData && sumData.length > 0) {
        setSummary(sumData[0]);
      }

      // 2. Reconciliation check
      const { data: recData } = await supabase.rpc('fn_admin_financial_reconciliation');
      if (recData) {
        setReconciliation(recData);
      }

      // 3. Ledger history
      const { data: legData } = await supabase.rpc('fn_admin_platform_finance_ledger', {
        p_limit: 30,
        p_account_code: null,
      });
      if (legData) {
        setLedgerEntries(legData);
      }
    } catch (err: any) {
      console.warn('Admin ledger load error:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>บัญชีระบบ & ภาษีสำรอง 7%</Text>
        <TouchableOpacity
          onPress={() => {
            setRefreshing(true);
            loadLedgerData();
          }}
          style={styles.refreshBtn}
        >
          <Text style={{ fontSize: 18 }}>🔄</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังโหลดข้อมูลบัญชีแยกประเภท...</Text>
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
                loadLedgerData();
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
      )}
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
    fontSize: 10,
    marginTop: 2,
  },
  summaryVal: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  summaryValPrimary: {
    color: '#FACC15',
    fontSize: 18,
    fontWeight: '900',
  },
  summaryValTax: {
    color: '#38BDF8',
    fontSize: 16,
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
    marginBottom: 12,
  },
  cardTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    flex: 1,
  },
  allPassBadge: {
    backgroundColor: '#0F2916',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#166534',
  },
  allPassText: {
    color: '#4ADE80',
    fontSize: 11,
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
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 2,
  },
  recCheckName: {
    color: '#71717A',
    fontSize: 10,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusOk: {
    backgroundColor: '#0F2916',
  },
  statusMismatch: {
    backgroundColor: '#261212',
  },
  statusBadgeText: {
    fontSize: 10,
    fontWeight: '900',
  },
  statusTextOk: {
    color: '#4ADE80',
  },
  statusTextMismatch: {
    color: '#F87171',
  },
  emptyBox: {
    padding: 20,
    alignItems: 'center',
  },
  emptyText: {
    color: '#71717A',
    fontSize: 12,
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
    fontSize: 13,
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
    fontSize: 10,
    fontWeight: '700',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#854D0E',
  },
  entryTime: {
    color: '#71717A',
    fontSize: 11,
  },
  entryAmount: {
    fontSize: 14,
    fontWeight: '900',
  },
});
