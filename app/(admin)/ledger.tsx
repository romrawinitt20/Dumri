import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { supabase } from '../../src/lib/supabase';

export default function AdminLedgerScreen() {
  const [ledgerSummary, setLedgerSummary] = useState({
    total_gp_recorded: 0,
    platform_wallet_balance: 0,
    tax_reserve_balance: 0,
    tax_reserve_percent: 7,
  });

  useEffect(() => {
    async function loadSummary() {
      try {
        const { data, error } = await supabase.rpc('fn_admin_platform_finance_summary');
        if (!error && data && data.length > 0) {
          setLedgerSummary(data[0]);
        }
      } catch (err) {
        console.error('Error fetching ledger summary:', err);
      }
    }
    loadSummary();
  }, []);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.cardHeader}>บัญชีแยกประเภทระบบ (Platform Financial Ledger)</Text>

        <View style={styles.ledgerRow}>
          <Text style={styles.ledgerLabel}>ยอด GP รวมที่บันทึกได้:</Text>
          <Text style={styles.ledgerVal}>
            {Number(ledgerSummary.total_gp_recorded).toFixed(2)} บาท
          </Text>
        </View>

        <View style={styles.ledgerRow}>
          <Text style={styles.ledgerLabel}>รายได้บริษัทสุทธิ (Platform Wallet):</Text>
          <Text style={styles.ledgerValPrimary}>
            {Number(ledgerSummary.platform_wallet_balance).toFixed(2)} บาท
          </Text>
        </View>

        <View style={styles.divider} />

        <View style={styles.ledgerRow}>
          <Text style={styles.ledgerLabel}>
            เงินสำรองภาษี ({ledgerSummary.tax_reserve_percent}%):
          </Text>
          <Text style={styles.ledgerValTax}>
            {Number(ledgerSummary.tax_reserve_balance).toFixed(2)} บาท
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  content: {
    padding: 16,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    elevation: 2,
  },
  cardHeader: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 16,
  },
  ledgerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  ledgerLabel: {
    fontSize: 13,
    color: '#64748B',
  },
  ledgerVal: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  ledgerValPrimary: {
    fontSize: 18,
    fontWeight: '800',
    color: '#16A34A',
  },
  ledgerValTax: {
    fontSize: 16,
    fontWeight: '800',
    color: '#D97706',
  },
  divider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 12,
  },
});
