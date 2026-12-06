import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import type { OrderStatus } from '../types/database.types';

export interface OrderStepProgressionProps {
  status: OrderStatus;
  isApproaching?: boolean;
  orderTime?: string;
  riderName?: string;
  shopName?: string;
}

type StepDef = {
  key: string;
  label: string;
  sub: string;
  icon: string;
};

const STEPS: StepDef[] = [
  { key: 'placed', label: 'ส่งออเดอร์แล้ว', sub: 'รอยืนยันจากร้านค้า', icon: '📩' },
  { key: 'merchant_accepted', label: 'ร้านรับออเดอร์แล้ว', sub: 'กำลังปรุงอาหารสดใหม่', icon: '👨‍🍳' },
  { key: 'rider_assigned', label: 'คนขับรับออเดอร์แล้ว', sub: 'กำลังไปรับ/ตรวจอาหาร', icon: '🛵' },
  { key: 'delivering', label: 'กำลังนำส่งอาหาร', sub: 'ไรเดอร์กำลังเดินทางมาหาคุณ', icon: '🚀' },
  { key: 'arriving', label: 'ใกล้ถึงแล้ว (อีก 2 นาที)', sub: 'โปรดเตรียมตัวรับอาหาร', icon: '⏰' },
  { key: 'delivered', label: 'จัดส่งสำเร็จ', sub: 'อาหารส่งถึงมือเรียบร้อย', icon: '✅' },
];

export function OrderStepProgressionTimeline({
  status,
  isApproaching,
  orderTime,
  riderName,
  shopName,
}: OrderStepProgressionProps) {
  // Determine current active step index (0 to 5)
  let activeStep = 0;
  if (status === 'placed' || status === 'pending_payment') {
    activeStep = 0;
  } else if (status === 'merchant_accepted' || status === 'preparing') {
    activeStep = 1;
  } else if (status === 'ready_for_pickup' || status === 'rider_assigned') {
    activeStep = 2;
  } else if (status === 'picked_up' || status === 'delivering') {
    activeStep = isApproaching ? 4 : 3;
  } else if (status === 'arriving') {
    activeStep = 4;
  } else if (status === 'delivered') {
    activeStep = 5;
  }

  const isCancelled = status === 'cancelled' || status === 'merchant_rejected';

  if (isCancelled) {
    return (
      <View style={styles.cancelledCard}>
        <Text style={styles.cancelledIcon}>❌</Text>
        <View style={{ flex: 1 }}>
          <Text style={styles.cancelledTitle}>คำสั่งซื้อนี้ถูกยกเลิกแล้ว</Text>
          <Text style={styles.cancelledSub}>
            หากมีการชำระเงินเข้ามา ระบบจะดำเนินการคืนเงินให้ตามเงื่อนไข
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* 2-Minute Imminent Arrival Alert Banner */}
      {(status === 'arriving' || (status === 'delivering' && isApproaching)) && (
        <View style={styles.approachingBanner}>
          <Text style={styles.approachingBannerIcon}>🚨</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.approachingBannerTitle}>
              ไรเดอร์ใกล้ถึงแล้ว! (อีกประมาณ 2 นาที)
            </Text>
            <Text style={styles.approachingBannerSub}>
              {riderName ? `${riderName} กำลังจะถึงจุดส่งของคุณ` : 'อาหารใกล้ถึงจุดส่งแล้ว'} โปรดเตรียมตัวรับอาหารและเปิดโทรศัพท์ไว้ครับ
            </Text>
          </View>
        </View>
      )}

      {/* Timeline Steps Header */}
      <View style={styles.headerRow}>
        <Text style={styles.headerTitle}>📍 สถานะการจัดส่งแบบเรียลไทม์</Text>
        <Text style={styles.headerStepCount}>
          ขั้นตอนที่ {activeStep + 1} จาก {STEPS.length}
        </Text>
      </View>

      {/* Stepper Node List */}
      <View style={styles.stepperContainer}>
        {STEPS.map((step, idx) => {
          const isDone = idx < activeStep;
          const isCurrent = idx === activeStep;
          const isLast = idx === STEPS.length - 1;

          return (
            <View key={step.key} style={styles.stepRow}>
              {/* Left Column: Node + Connector Line */}
              <View style={styles.nodeColumn}>
                <View
                  style={[
                    styles.nodeCircle,
                    isDone && styles.nodeCircleDone,
                    isCurrent && styles.nodeCircleCurrent,
                  ]}
                >
                  <Text style={styles.nodeIconText}>
                    {isDone ? '✓' : step.icon}
                  </Text>
                </View>
                {!isLast && (
                  <View
                    style={[
                      styles.connectorLine,
                      isDone && styles.connectorLineDone,
                    ]}
                  />
                )}
              </View>

              {/* Right Column: Step Label & Description */}
              <View style={[styles.stepTextColumn, !isLast && { paddingBottom: 16 }]}>
                <View style={styles.labelRow}>
                  <Text
                    style={[
                      styles.stepLabel,
                      isCurrent && styles.stepLabelCurrent,
                      isDone && styles.stepLabelDone,
                    ]}
                  >
                    {step.label}
                  </Text>
                  {isCurrent && (
                    <View style={styles.liveTag}>
                      <Text style={styles.liveTagText}>● กำลังดำเนินการ</Text>
                    </View>
                  )}
                </View>

                <Text
                  style={[
                    styles.stepSub,
                    isCurrent && styles.stepSubCurrent,
                  ]}
                >
                  {isCurrent && idx === 1 && shopName
                    ? `${shopName} กำลังปรุงอาหารสดใหม่ให้คุณ`
                    : isCurrent && (idx === 2 || idx === 3) && riderName
                    ? `${riderName} กำลังจัดส่ง`
                    : step.sub}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  headerTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
  },
  headerStepCount: {
    color: '#B45309',
    fontSize: 12,
    fontWeight: '700',
  },
  approachingBanner: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
  },
  approachingBannerIcon: {
    fontSize: 26,
  },
  approachingBannerTitle: {
    color: '#B45309',
    fontSize: 14,
    fontWeight: '800',
  },
  approachingBannerSub: {
    color: '#92400E',
    fontSize: 12,
    marginTop: 2,
    lineHeight: 16,
  },
  cancelledCard: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#EF4444',
    borderRadius: 14,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 16,
  },
  cancelledIcon: {
    fontSize: 24,
  },
  cancelledTitle: {
    color: '#DC2626',
    fontSize: 14,
    fontWeight: '800',
  },
  cancelledSub: {
    color: '#DC2626',
    fontSize: 12,
    marginTop: 2,
  },
  stepperContainer: {
    paddingLeft: 4,
  },
  stepRow: {
    flexDirection: 'row',
  },
  nodeColumn: {
    alignItems: 'center',
    width: 32,
    marginRight: 12,
  },
  nodeCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    zIndex: 2,
  },
  nodeCircleDone: {
    backgroundColor: '#DCFCE7',
    borderColor: '#10B981',
  },
  nodeCircleCurrent: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
    shadowColor: '#FACC15',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.5,
    shadowRadius: 6,
    elevation: 4,
  },
  nodeIconText: {
    fontSize: 13,
    color: '#0F172A',
    fontWeight: '800',
  },
  connectorLine: {
    width: 2,
    flex: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: -2,
    zIndex: 1,
  },
  connectorLineDone: {
    backgroundColor: '#10B981',
  },
  stepTextColumn: {
    flex: 1,
    justifyContent: 'center',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepLabel: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '600',
  },
  stepLabelDone: {
    color: '#334155',
    fontWeight: '700',
  },
  stepLabelCurrent: {
    color: '#B45309',
    fontSize: 14,
    fontWeight: '800',
  },
  liveTag: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#B45309',
  },
  liveTagText: {
    color: '#B45309',
    fontSize: 10,
    fontWeight: '700',
  },
  stepSub: {
    color: '#52525B',
    fontSize: 11,
    marginTop: 2,
  },
  stepSubCurrent: {
    color: '#475569',
  },
});
