import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { CompactSelectDropdown } from './CompactSelectDropdown';
import {
  buildMonthDropdownOptions,
  buildYearDropdownOptions,
  type InvestorPeriodMode,
} from '../utils/investorDividendRules';

interface Props {
  period: InvestorPeriodMode;
  year: number;
  month: number;
  onChangePeriod: (next: InvestorPeriodMode) => void;
  onChangeYear: (year: number) => void;
  onChangeMonth: (month: number) => void;
}

export const InvestorPeriodBar: React.FC<Props> = ({
  period,
  year,
  month,
  onChangePeriod,
  onChangeYear,
  onChangeMonth,
}) => {
  const monthOptions = useMemo(() => buildMonthDropdownOptions(), []);
  const yearOptions = useMemo(() => buildYearDropdownOptions(2027), []);

  const periodTabs: Array<{ key: InvestorPeriodMode; label: string }> = [
    { key: 'daily', label: 'รายวัน (วันนี้)' },
    { key: 'monthly', label: 'รายเดือน' },
    { key: 'yearly', label: 'รายปี' },
  ];

  return (
    <View style={styles.card}>
      <View style={styles.pillRow}>
        {periodTabs.map((tab) => {
          const active = period === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.pillBtn, active && styles.pillBtnActive]}
              onPress={() => onChangePeriod(tab.key)}
              activeOpacity={0.8}
            >
              <Text style={[styles.pillText, active && styles.pillTextActive]}>{tab.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {period === 'monthly' && (
        <View style={styles.dropdownRow}>
          <View style={{ flex: 1 }}>
            <CompactSelectDropdown
              label="เลือกเดือน"
              title="เลือกเดือนบัญชี"
              options={monthOptions}
              value={month}
              onSelect={(v) => onChangeMonth(Number(v))}
            />
          </View>
          <View style={{ flex: 1 }}>
            <CompactSelectDropdown
              label="เลือกปีบัญชี"
              title="เลือกปีบัญชี (พ.ศ. / ค.ศ.)"
              options={yearOptions}
              value={year}
              onSelect={(v) => onChangeYear(Number(v))}
            />
          </View>
        </View>
      )}

      {period === 'yearly' && (
        <View style={styles.dropdownRow}>
          <View style={{ flex: 1 }}>
            <CompactSelectDropdown
              label="เลือกปีบัญชี"
              title="เลือกปีบัญชี (พ.ศ. / ค.ศ.)"
              options={yearOptions}
              value={year}
              onSelect={(v) => onChangeYear(Number(v))}
            />
          </View>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 12,
    gap: 10,
  },
  pillRow: {
    flexDirection: 'row',
    gap: 8,
  },
  pillBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
  },
  pillBtnActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  pillText: {
    color: '#334155',
    fontSize: 12.5,
    fontWeight: '700',
  },
  pillTextActive: {
    color: '#FACC15',
    fontWeight: '900',
  },
  dropdownRow: {
    flexDirection: 'row',
    gap: 10,
  },
});
