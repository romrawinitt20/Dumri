import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ShopViewStats, ShopViewPeriodData } from '../services/demoStore';
import { makeFontStyle } from '../theme/typography';

export interface ShopViewsAnalyticsModalProps {
  visible: boolean;
  onClose: () => void;
  shopViews: ShopViewStats;
  shopName?: string;
  currentTodayOrders?: number;
}

type PeriodKey = 'yesterday' | 'days7' | 'days30' | 'days90';

interface PeriodConfig {
  key: PeriodKey;
  label: string;
  shortLabel: string;
  days: number;
}

const PERIODS: PeriodConfig[] = [
  { key: 'yesterday', label: 'เมื่อวาน', shortLabel: 'เมื่อวาน', days: 1 },
  { key: 'days7', label: '7 วันที่ผ่านมา', shortLabel: '7 วัน', days: 7 },
  { key: 'days30', label: '30 วันที่ผ่านมา', shortLabel: '30 วัน', days: 30 },
  { key: 'days90', label: '90 วัน (ไตรมาส)', shortLabel: '90 วัน', days: 90 },
];

const EMPTY_PERIOD_DATA: ShopViewPeriodData = {
  views: 0,
  orders: 0,
  conversionRate: 0,
  revenue: 0,
  priorViews: 0,
  growthPercent: 0,
};

export function ShopViewsAnalyticsModal({
  visible,
  onClose,
  shopViews,
  shopName = 'ร้านอาหารของคุณ',
  currentTodayOrders = 0,
}: ShopViewsAnalyticsModalProps) {
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodKey>('days7');

  const breakdown = {
    yesterday: shopViews?.breakdown?.yesterday || EMPTY_PERIOD_DATA,
    days7: shopViews?.breakdown?.days7 || EMPTY_PERIOD_DATA,
    days30: shopViews?.breakdown?.days30 || EMPTY_PERIOD_DATA,
    days90: shopViews?.breakdown?.days90 || EMPTY_PERIOD_DATA,
  };

  const activeData: ShopViewPeriodData = breakdown[selectedPeriod] || EMPTY_PERIOD_DATA;
  const activeConfig = PERIODS.find((p) => p.key === selectedPeriod) || PERIODS[1];

  // Build real visual bars strictly from actual recorded metrics (0 when 0 views — never synthetic mock spikes)
  const rawBars: Array<{ label: string; views: number; isPeak?: boolean }> = [
    { label: 'เมื่อวาน', views: breakdown.yesterday.views },
    { label: '7 วัน', views: breakdown.days7.views },
    { label: '30 วัน', views: breakdown.days30.views },
    { label: '90 วัน', views: breakdown.days90.views },
  ];
  const maxBarViews = Math.max(...rawBars.map((b) => b.views), 0);
  const chartBars = rawBars.map((b) => ({
    label: b.label,
    views: b.views,
    height: maxBarViews > 0 ? Math.max(8, Math.round((b.views / maxBarViews) * 100)) : 0,
    isPeak: maxBarViews > 0 && b.views === maxBarViews,
  }));

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <SafeAreaView style={styles.safeContainer}>
          <View style={styles.modalCard}>
            {/* Modal Header */}
            <View style={styles.headerRow}>
              <View style={styles.headerTitleBox}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ fontSize: 24 }}>👁️</Text>
                  <View>
                    <Text style={styles.headerTitle}>รายละเอียดการเข้าชม & วิเคราะห์ยอดขาย</Text>
                    <Text style={styles.headerSub}>
                      {shopName} • ออเดอร์วันนี้ {currentTodayOrders.toLocaleString()} บิล • ข้อมูลย้อนหลังจริง
                    </Text>
                  </View>
                </View>
              </View>
              <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.8}>
                <Text style={styles.closeBtnText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
              {/* Period Selector Tabs: เมื่อวาน / 7 วัน / 30 วัน / 90 วัน */}
              <View style={styles.periodTabsRow}>
                {PERIODS.map((period) => {
                  const isActive = selectedPeriod === period.key;
                  return (
                    <TouchableOpacity
                      key={period.key}
                      style={[styles.periodTab, isActive && styles.periodTabActive]}
                      onPress={() => setSelectedPeriod(period.key)}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.periodTabText, isActive && styles.periodTabTextActive]}>
                        {period.label}
                      </Text>
                      {isActive && <View style={styles.periodTabIndicator} />}
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* KPI Metrics Grid for Active Period */}
              <View style={styles.metricsGrid}>
                {/* 1. Page Views */}
                <View style={styles.metricBox}>
                  <Text style={styles.metricLabel}>ยอดเข้าชมหน้าร้าน</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
                    <Text style={styles.metricValWhite}>{activeData.views.toLocaleString()}</Text>
                    <Text style={styles.metricUnit}>ครั้ง</Text>
                  </View>
                  <View style={styles.trendRow}>
                    <Text
                      style={[
                        styles.trendGreen,
                        {
                          color:
                            activeData.growthPercent > 0
                              ? '#15803D'
                              : activeData.growthPercent < 0
                              ? '#EF4444'
                              : '#475569',
                        },
                      ]}
                    >
                      {activeData.growthPercent > 0
                        ? `▲ +${activeData.growthPercent}%`
                        : activeData.growthPercent < 0
                        ? `▼ -${Math.abs(activeData.growthPercent)}%`
                        : '0.0%'}
                    </Text>
                    <Text style={styles.trendSub}>เทียบช่วงก่อน ({activeData.priorViews})</Text>
                  </View>
                </View>

                {/* 2. Completed Orders */}
                <View style={styles.metricBox}>
                  <Text style={styles.metricLabel}>คำสั่งซื้อสำเร็จ</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
                    <Text style={styles.metricValWhite}>{activeData.orders.toLocaleString()}</Text>
                    <Text style={styles.metricUnit}>บิล</Text>
                  </View>
                  <Text style={styles.metricNote}>
                    เฉลี่ย {(activeData.orders / activeConfig.days).toFixed(1)} บิล/วัน
                  </Text>
                </View>

                {/* 3. Conversion Rate */}
                <View style={styles.metricBox}>
                  <Text style={styles.metricLabel}>อัตราเปลี่ยนเป็นออเดอร์</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
                    <Text
                      style={[
                        styles.metricValGold,
                        {
                          color:
                            activeData.conversionRate >= 8
                              ? '#15803D'
                              : activeData.conversionRate >= 4
                              ? '#B45309'
                              : '#EF4444',
                        },
                      ]}
                    >
                      {activeData.conversionRate.toFixed(1)}%
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.cvrBenchmarkBadge,
                      {
                        backgroundColor:
                          activeData.views === 0 && activeData.orders === 0
                            ? '#F1F5F9'
                            : activeData.conversionRate >= 8
                            ? '#DCFCE7'
                            : activeData.conversionRate >= 4
                            ? '#FEF9C3'
                            : '#FEE2E2',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.cvrBenchmarkText,
                        {
                          color:
                            activeData.views === 0 && activeData.orders === 0
                              ? '#64748B'
                              : activeData.conversionRate >= 8
                              ? '#15803D'
                              : activeData.conversionRate >= 4
                              ? '#B45309'
                              : '#EF4444',
                        },
                      ]}
                    >
                      {activeData.views === 0 && activeData.orders === 0
                        ? '⚪ ยังไม่มีข้อมูลการเข้าชม'
                        : activeData.conversionRate >= 8
                        ? '🟢 เกณฑ์ดีเยี่ยม (8-12%)'
                        : activeData.conversionRate >= 4
                        ? '🟡 เกณฑ์ปานกลาง (4-7%)'
                        : '🔴 ต่ำกว่าเกณฑ์ (< 4%)'}
                    </Text>
                  </View>
                </View>

                {/* 4. Actual Sales */}
                <View style={styles.metricBox}>
                  <Text style={styles.metricLabel}>ยอดขายรวมจริง</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
                    <Text style={styles.metricValWhite}>฿{activeData.revenue.toLocaleString()}</Text>
                  </View>
                  <Text style={styles.metricNote}>
                    เฉลี่ย ฿{activeData.orders > 0 ? Math.round(activeData.revenue / activeData.orders).toLocaleString() : 0}/บิล
                  </Text>
                </View>
              </View>

              {/* Visual Traffic Comparison Bar Chart (Live Metrics Only) */}
              <View style={styles.chartCard}>
                <View style={styles.chartHeaderRow}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <Text style={styles.chartTitle}>สรุปยอดเข้าชมจริงตามช่วงเวลา ({activeConfig.label})</Text>
                    </View>
                    <Text style={styles.chartSub}>
                      {maxBarViews === 0
                        ? 'ยังไม่มีข้อมูลการเข้าชมจากลูกค้าจริงในระบบ (แสดง 0 ตามความจริง)'
                        : 'เปรียบเทียบจำนวนการเข้าชมจริงในแต่ละช่วงเวลา แถบสีเหลืองคือช่วงที่มียอดเข้าชมสูงสุด'}
                    </Text>
                  </View>
                  <View style={styles.peakBadge}>
                    <Text style={styles.peakBadgeText}>📊 ข้อมูลจริง</Text>
                  </View>
                </View>

                <View style={styles.chartContainer}>
                  {chartBars.map((bar, idx) => (
                    <View key={idx} style={styles.chartBarCol}>
                      <Text style={styles.barValText}>{bar.views.toLocaleString()}</Text>
                      <View style={styles.barTrack}>
                        <View
                          style={[
                            styles.barFill,
                            { height: `${bar.height}%` },
                            bar.isPeak ? styles.barFillPeak : styles.barFillNormal,
                          ]}
                        />
                      </View>
                      <View style={styles.barLabelBox}>
                        <Text style={[styles.barLabel, bar.isPeak && styles.barLabelPeak]}>
                          {bar.label}
                        </Text>
                      </View>
                    </View>
                  ))}
                </View>
              </View>

              {/* Retrospective Comparison Table Across All 4 Periods */}
              <View style={styles.tableCard}>
                <Text style={styles.tableTitle}>ตารางเปรียบเทียบข้อมูลย้อนหลัง 4 ช่วงเวลา</Text>
                <Text style={styles.tableSub}>
                  เปรียบเทียบการเติบโตของยอดเข้าชม จำนวนออเดอร์ และประสิทธิภาพ CVR
                </Text>

                <View style={styles.tableHeaderRow}>
                  <Text style={[styles.thText, { flex: 2 }]}>ช่วงเวลาย้อนหลัง</Text>
                  <Text style={[styles.thText, { flex: 1.5, textAlign: 'right' }]}>เข้าชม</Text>
                  <Text style={[styles.thText, { flex: 1.5, textAlign: 'right' }]}>ออเดอร์</Text>
                  <Text style={[styles.thText, { flex: 1.5, textAlign: 'right' }]}>CVR</Text>
                  <Text style={[styles.thText, { flex: 2, textAlign: 'right' }]}>ยอดขาย</Text>
                  <Text style={[styles.thText, { flex: 1.8, textAlign: 'right' }]}>เทียบก่อน</Text>
                </View>

                {PERIODS.map((p) => {
                  const data = breakdown[p.key];
                  const isCurrent = p.key === selectedPeriod;
                  return (
                    <TouchableOpacity
                      key={p.key}
                      style={[styles.tableRow, isCurrent && styles.tableRowActive]}
                      onPress={() => setSelectedPeriod(p.key)}
                      activeOpacity={0.8}
                    >
                      <View style={{ flex: 2, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={[styles.tdTextBold, isCurrent && { color: '#B45309' }]}>
                          {p.label}
                        </Text>
                      </View>
                      <Text style={[styles.tdText, { flex: 1.5, textAlign: 'right' }]}>
                        {data.views.toLocaleString()}
                      </Text>
                      <Text style={[styles.tdText, { flex: 1.5, textAlign: 'right' }]}>
                        {data.orders.toLocaleString()}
                      </Text>
                      <Text style={[styles.tdTextGold, { flex: 1.5, textAlign: 'right' }]}>
                        {data.conversionRate.toFixed(1)}%
                      </Text>
                      <Text style={[styles.tdText, { flex: 2, textAlign: 'right' }]}>
                        ฿{data.revenue.toLocaleString()}
                      </Text>
                      <Text
                        style={[
                          styles.tdTextGreen,
                          {
                            flex: 1.8,
                            textAlign: 'right',
                            color:
                              data.growthPercent > 0
                                ? '#15803D'
                                : data.growthPercent < 0
                                ? '#EF4444'
                                : '#475569',
                          },
                        ]}
                      >
                        {data.growthPercent > 0
                          ? `+${data.growthPercent}%`
                          : data.growthPercent < 0
                          ? `-${Math.abs(data.growthPercent)}%`
                          : '0.0%'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Conversion Optimization Tips Banner */}
              <View style={styles.tipCard}>
                <Text style={styles.tipIcon}>💡</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.tipTitle}>เคล็ดลับเพิ่มอัตราการเปลี่ยนเป็นออเดอร์ (CVR Boost)</Text>
                  <Text style={styles.tipDesc}>
                    ช่วงที่มีคนเข้าชมสูง (11:00 - 13:00 และ 17:30 - 19:30) แนะนำให้เปิดรับออเดอร์ตรงเวลา และตั้งเมนูแนะนำโปรโมชั่นเซ็ตคู่ จะช่วยเปลี่ยนผู้ชมเป็นลูกค้าที่กดสั่งซื้อได้เพิ่มขึ้น 15-25%
                  </Text>
                </View>
              </View>
            </ScrollView>

            {/* Modal Bottom Action Button */}
            <View style={styles.bottomBar}>
              <TouchableOpacity style={styles.doneBtn} onPress={onClose} activeOpacity={0.85}>
                <Text style={styles.doneBtnText}>ปิดหน้าต่างสถิติ</Text>
              </TouchableOpacity>
            </View>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  safeContainer: {
    width: '100%',
    maxWidth: 720,
    maxHeight: '90%',
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
    maxHeight: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  headerTitleBox: {
    flex: 1,
  },
  headerTitle: {
    color: '#0F172A',
    fontSize: 16,
    ...makeFontStyle('900'),
  },
  headerSub: {
    color: '#475569',
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 12,
  },
  closeBtnText: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '700',
  },
  scrollContent: {
    padding: 20,
    gap: 16,
  },
  periodTabsRow: {
    flexDirection: 'row',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 4,
  },
  periodTab: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    position: 'relative',
  },
  periodTabActive: {
    backgroundColor: '#F1F5F9',
  },
  periodTabText: {
    color: '#475569',
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  periodTabTextActive: {
    color: '#B45309',
    ...makeFontStyle('900'),
  },
  periodTabIndicator: {
    position: 'absolute',
    bottom: 2,
    width: 20,
    height: 3,
    borderRadius: 2,
    backgroundColor: '#FACC15',
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  metricBox: {
    flex: 1,
    minWidth: '46%',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  metricLabel: {
    color: '#0F172A',
    fontSize: 12,
    marginBottom: 6,
    ...makeFontStyle('700'),
  },
  metricValGold: {
    color: '#0F172A',
    fontSize: 22,
    ...makeFontStyle('900'),
  },
  metricValWhite: {
    color: '#0F172A',
    fontSize: 22,
    ...makeFontStyle('900'),
  },
  metricUnit: {
    color: '#64748B',
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  trendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
    flexWrap: 'wrap',
  },
  trendGreen: {
    color: '#15803D',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  trendSub: {
    color: '#64748B',
    fontSize: 11,
  },
  metricNote: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 6,
  },
  cvrBenchmarkBadge: {
    backgroundColor: '#DCFCE7',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    alignSelf: 'flex-start',
    marginTop: 6,
  },
  cvrBenchmarkText: {
    color: '#15803D',
    fontSize: 10,
    ...makeFontStyle('800'),
  },
  chartCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  chartHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  chartTitle: {
    color: '#0F172A',
    fontSize: 14,
    ...makeFontStyle('800'),
  },
  chartSub: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 2,
  },
  peakBadge: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  peakBadgeText: {
    color: '#B45309',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  chartContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    minHeight: 175,
    paddingTop: 10,
    paddingBottom: 14,
    gap: 8,
  },
  chartBarCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  barValText: {
    color: '#334155',
    fontSize: 11,
    marginBottom: 6,
    ...makeFontStyle('700'),
  },
  barTrack: {
    width: '100%',
    maxWidth: 28,
    height: 80,
    backgroundColor: '#F1F5F9',
    borderRadius: 6,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  barFill: {
    width: '100%',
    borderRadius: 6,
  },
  barFillNormal: {
    backgroundColor: '#64748B',
  },
  barFillPeak: {
    backgroundColor: '#FACC15',
  },
  timeAxisBadge: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(250, 204, 21, 0.3)',
  },
  timeAxisBadgeText: {
    color: '#B45309',
    fontSize: 10,
    ...makeFontStyle('700'),
  },
  timeBadge: {
    backgroundColor: '#F1F5F9',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1.5,
    marginBottom: 3,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  timeBadgePeak: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  timeBadgeText: {
    color: '#475569',
    fontSize: 9.5,
    ...makeFontStyle('700'),
    textAlign: 'center',
  },
  timeBadgeTextPeak: {
    color: '#B45309',
    ...makeFontStyle('800'),
  },
  barLabelBox: {
    marginTop: 8,
    minHeight: 52,
    justifyContent: 'flex-start',
    alignItems: 'center',
    width: '100%',
  },
  barLabel: {
    color: '#475569',
    fontSize: 10,
    textAlign: 'center',
    lineHeight: 14,
  },
  barLabelPeak: {
    color: '#B45309',
    ...makeFontStyle('800'),
  },
  tableCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  tableTitle: {
    color: '#0F172A',
    fontSize: 14,
    ...makeFontStyle('800'),
  },
  tableSub: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 2,
    marginBottom: 12,
  },
  tableHeaderRow: {
    flexDirection: 'row',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  thText: {
    color: '#475569',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    borderRadius: 6,
    paddingHorizontal: 4,
  },
  tableRowActive: {
    backgroundColor: '#FEF9C3',
  },
  tdText: {
    color: '#0F172A',
    fontSize: 11,
    ...makeFontStyle('600'),
  },
  tdTextBold: {
    color: '#0F172A',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  tdTextGold: {
    color: '#0F172A',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  tdTextGreen: {
    color: '#15803D',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  tipCard: {
    flexDirection: 'row',
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: 'rgba(250, 204, 21, 0.25)',
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  tipIcon: {
    fontSize: 20,
  },
  tipTitle: {
    color: '#B45309',
    fontSize: 12,
    ...makeFontStyle('800'),
    marginBottom: 3,
  },
  tipDesc: {
    color: '#334155',
    fontSize: 11,
    lineHeight: 16,
  },
  bottomBar: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  doneBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  doneBtnText: {
    color: '#000000',
    fontSize: 14,
    ...makeFontStyle('900'),
  },
});
