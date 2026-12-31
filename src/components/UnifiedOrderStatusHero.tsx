import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { makeFontStyle } from '../theme/typography';

export interface UnifiedOrderStatusHeroProps {
  orderStatus: string;
  serviceType: 'food' | 'parcel' | 'bike' | 'car' | 'laundry' | string;
  isSelfPickup: boolean;
  isBundle: boolean;
  bundleCount: number;
  isScheduled?: boolean;
  scheduledLabel?: string | null;
  placedAt?: string | null;
  acceptedAt?: string | null;
  prepTargetMin: number;
  distanceKm: number;
  proximityEtaMin?: number | null;
  timeLabel: string;
  statusSubtitle?: string | null;
  tr: (th: string, en: string) => string;
}

type IllustrationStage =
  | 'qr'
  | 'waiting'
  | 'cooking'
  | 'riding'
  | 'pickup_ready'
  | 'done'
  | 'cancelled';

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function formatClock(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatEstimatedEtaRange(params: {
  orderStatus: string;
  placedAt?: string | null;
  acceptedAt?: string | null;
  prepTargetMin: number;
  distanceKm: number;
  proximityEtaMin?: number | null;
  isSelfPickup: boolean;
  isScheduled?: boolean;
  scheduledLabel?: string | null;
}): string | null {
  const {
    orderStatus,
    placedAt,
    acceptedAt,
    prepTargetMin,
    distanceKm,
    proximityEtaMin,
    isSelfPickup,
    isScheduled,
    scheduledLabel,
  } = params;

  if (['pending_payment', 'delivered', 'cancelled', 'merchant_rejected'].includes(orderStatus)) {
    return null;
  }

  if (isScheduled && scheduledLabel && orderStatus === 'placed') {
    return scheduledLabel;
  }

  const nowMs = Date.now();
  const baseRaw = acceptedAt || placedAt;
  const parsedBase = baseRaw ? new Date(baseRaw).getTime() : NaN;
  const baseMs = Number.isFinite(parsedBase) ? parsedBase : nowMs;

  const travelMin =
    proximityEtaMin != null && Number.isFinite(proximityEtaMin) && proximityEtaMin > 0
      ? Math.max(1, Math.round(proximityEtaMin))
      : isSelfPickup
      ? 0
      : Math.max(4, Math.round(Math.max(0.5, Number(distanceKm) || 1) * 3.5));

  let startMs: number;
  let windowMin = 12;

  if (orderStatus === 'ready_for_pickup' && isSelfPickup) {
    startMs = nowMs;
    windowMin = 10;
  } else if (orderStatus === 'delivering' || orderStatus === 'picked_up') {
    startMs = nowMs + travelMin * 60_000;
    windowMin = proximityEtaMin != null && proximityEtaMin <= 5 ? 5 : 10;
  } else {
    const safePrep = Math.max(5, Number(prepTargetMin) || 15);
    const estReadyMs = baseMs + safePrep * 60_000;
    startMs = Math.max(nowMs + Math.max(2, travelMin) * 60_000, estReadyMs + travelMin * 60_000);
    windowMin = 15;
  }

  return `${formatClock(startMs)} - ${formatClock(startMs + windowMin * 60_000)}`;
}

function resolveStage(
  orderStatus: string,
  isSelfPickup: boolean
): IllustrationStage {
  switch (orderStatus) {
    case 'pending_payment':
      return 'qr';
    case 'placed':
      return 'waiting';
    case 'merchant_accepted':
    case 'preparing':
      return 'cooking';
    case 'ready_for_pickup':
      return isSelfPickup ? 'pickup_ready' : 'cooking';
    case 'rider_assigned':
    case 'picked_up':
    case 'delivering':
      return 'riding';
    case 'delivered':
      return 'done';
    case 'cancelled':
    case 'merchant_rejected':
      return 'cancelled';
    default:
      return 'waiting';
  }
}

function resolveProgress(orderStatus: string): number {
  switch (orderStatus) {
    case 'pending_payment':
    case 'placed':
      return 0.25;
    case 'merchant_accepted':
      return 1;
    case 'preparing':
      return 1.5;
    case 'ready_for_pickup':
      return 1.85;
    case 'rider_assigned':
      return 2.1;
    case 'picked_up':
    case 'delivering':
      return 2.55;
    case 'delivered':
      return 3;
    default:
      return 0;
  }
}

function StageIllustration({ stage }: { stage: IllustrationStage }) {
  return (
    <View style={styles.illustrationCircle}>
      {stage === 'qr' && (
        <Svg width={42} height={42} viewBox="0 0 42 42" fill="none">
          <Rect x={6} y={6} width={12} height={12} rx={2.5} stroke="#0A0A0A" strokeWidth={2.4} fill="#FFFFFF" />
          <Rect x={10} y={10} width={4} height={4} rx={1} fill="#F5B800" />
          <Rect x={24} y={6} width={12} height={12} rx={2.5} stroke="#0A0A0A" strokeWidth={2.4} fill="#FFFFFF" />
          <Rect x={28} y={10} width={4} height={4} rx={1} fill="#0A0A0A" />
          <Rect x={6} y={24} width={12} height={12} rx={2.5} stroke="#0A0A0A" strokeWidth={2.4} fill="#FFFFFF" />
          <Rect x={10} y={28} width={4} height={4} rx={1} fill="#0A0A0A" />
          <Rect x={24} y={24} width={5} height={5} rx={1} fill="#0A0A0A" />
          <Rect x={31} y={24} width={5} height={5} rx={1} fill="#F5B800" />
          <Rect x={24} y={31} width={5} height={5} rx={1} fill="#F5B800" />
          <Rect x={31} y={31} width={5} height={5} rx={1} fill="#0A0A0A" />
        </Svg>
      )}
      {stage === 'waiting' && (
        <Svg width={42} height={42} viewBox="0 0 42 42" fill="none">
          <Circle cx={21} cy={21} r={14} fill="#FFFFFF" stroke="#0A0A0A" strokeWidth={2.4} />
          <Path d="M21 12.5V21L26.5 24.5" stroke="#F5B800" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
          <Circle cx={21} cy={21} r={2.2} fill="#0A0A0A" />
        </Svg>
      )}
      {stage === 'cooking' && (
        <Svg width={44} height={44} viewBox="0 0 44 44" fill="none">
          <Path d="M16 11c0 2 2 2 2 4s-2 2-2 4" stroke="#9A6B00" strokeWidth={2} strokeLinecap="round" />
          <Path d="M22 9c0 2.5 2 2.5 2 5s-2 2.5-2 5" stroke="#F5B800" strokeWidth={2.2} strokeLinecap="round" />
          <Path d="M28 11c0 2 2 2 2 4s-2 2-2 4" stroke="#9A6B00" strokeWidth={2} strokeLinecap="round" />
          <Path d="M10 22h24v9a5 5 0 0 1-5 5H15a5 5 0 0 1-5-5v-9z" fill="#0A0A0A" />
          <Rect x={7} y={20} width={30} height={3.6} rx={1.8} fill="#F5B800" />
          <Path d="M26 20l6-7" stroke="#0A0A0A" strokeWidth={2.4} strokeLinecap="round" />
        </Svg>
      )}
      {stage === 'riding' && (
        <Svg width={46} height={46} viewBox="0 0 46 46" fill="none">
          <Circle cx={13} cy={31} r={5} fill="#FFFFFF" stroke="#0A0A0A" strokeWidth={2.4} />
          <Circle cx={33} cy={31} r={5} fill="#FFFFFF" stroke="#0A0A0A" strokeWidth={2.4} />
          <Path d="M13 31h12l4-10h5" stroke="#0A0A0A" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
          <Path d="M27 21l4 10" stroke="#0A0A0A" strokeWidth={2.4} strokeLinecap="round" />
          <Rect x={10} y={17} width={11} height={9} rx={2.2} fill="#F5B800" stroke="#0A0A0A" strokeWidth={1.6} />
          <Path d="M28 16h5.5" stroke="#F5B800" strokeWidth={2.8} strokeLinecap="round" />
          <Path d="M6 22h3M5 26h4" stroke="#9A6B00" strokeWidth={1.8} strokeLinecap="round" />
        </Svg>
      )}
      {stage === 'pickup_ready' && (
        <Svg width={42} height={42} viewBox="0 0 42 42" fill="none">
          <Path d="M10 15h22l-2 20a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2L10 15z" fill="#0A0A0A" />
          <Path d="M15.5 15v-2.5a5.5 5.5 0 0 1 11 0V15" stroke="#F5B800" strokeWidth={2.6} strokeLinecap="round" />
          <Path d="M16.5 25.5l3 3 6-6.5" stroke="#F5B800" strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      )}
      {stage === 'done' && (
        <Svg width={42} height={42} viewBox="0 0 42 42" fill="none">
          <Circle cx={21} cy={21} r={14} fill="#15803D" />
          <Path d="M14.5 21.5l4.4 4.5 8.8-9.5" stroke="#FFFFFF" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      )}
      {stage === 'cancelled' && (
        <Svg width={42} height={42} viewBox="0 0 42 42" fill="none">
          <Circle cx={21} cy={21} r={14} fill="#DC2626" />
          <Path d="M15.5 15.5l11 11M26.5 15.5l-11 11" stroke="#FFFFFF" strokeWidth={3} strokeLinecap="round" />
        </Svg>
      )}
    </View>
  );
}

function StepIcon({
  index,
  active,
  isSelfPickup,
}: {
  index: number;
  active: boolean;
  isSelfPickup: boolean;
}) {
  const stroke = active ? '#0A0A0A' : '#94A3B8';
  const accent = active ? '#F5B800' : '#CBD5E1';

  if (index === 0) {
    return (
      <View
        style={[
          styles.stepBrandCircle,
          active ? styles.stepBrandCircleActive : styles.stepBrandCircleIdle,
        ]}
      >
        <Text
          style={[
            styles.stepBrandText,
            { color: active ? '#0A0A0A' : '#64748B' },
          ]}
        >
          D
        </Text>
      </View>
    );
  }

  if (index === 1) {
    return (
      <View style={[styles.stepIconWrap, active && styles.stepIconWrapActive]}>
        <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
          <Path d="M9 4v3M12 3v4M15 4v3" stroke={active ? '#9A6B00' : '#94A3B8'} strokeWidth={1.8} strokeLinecap="round" />
          <Path d="M5 10h14v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4v-6z" fill={active ? '#F5B800' : 'none'} stroke={stroke} strokeWidth={1.8} />
          <Path d="M3 10h18" stroke={stroke} strokeWidth={1.8} strokeLinecap="round" />
        </Svg>
      </View>
    );
  }

  if (index === 2) {
    if (isSelfPickup) {
      return (
        <View style={[styles.stepIconWrap, active && styles.stepIconWrapActive]}>
          <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
            <Path d="M6 8h12l-1.2 11a1.5 1.5 0 0 1-1.5 1.3H8.7a1.5 1.5 0 0 1-1.5-1.3L6 8z" fill={active ? accent : 'none'} stroke={stroke} strokeWidth={1.8} />
            <Path d="M9 8V6.5a3 3 0 0 1 6 0V8" stroke={stroke} strokeWidth={1.8} strokeLinecap="round" />
          </Svg>
        </View>
      );
    }
    return (
      <View style={[styles.stepIconWrap, active && styles.stepIconWrapActive]}>
        <Svg width={20} height={18} viewBox="0 0 24 24" fill="none">
          <Circle cx={6.5} cy={17.5} r={2.5} stroke={stroke} strokeWidth={1.8} />
          <Circle cx={17.5} cy={17.5} r={2.5} stroke={stroke} strokeWidth={1.8} />
          <Path d="M6.5 17.5h6l2.5-6h3" stroke={stroke} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
          <Rect x={5} y={9.5} width={6} height={5} rx={1} fill={active ? accent : 'none'} stroke={stroke} strokeWidth={1.5} />
        </Svg>
      </View>
    );
  }

  return (
    <View style={[styles.stepIconWrap, active && styles.stepIconWrapActive]}>
      <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
        <Path
          d="M4 11l8-7 8 7v8a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19v-8z"
          fill={active ? accent : 'none'}
          stroke={stroke}
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
        <Path d="M9.5 20.5v-5.5h5v5.5" stroke={stroke} strokeWidth={1.6} />
      </Svg>
    </View>
  );
}

export function UnifiedOrderStatusHero({
  orderStatus,
  serviceType,
  isSelfPickup,
  isBundle,
  bundleCount,
  isScheduled,
  scheduledLabel,
  placedAt,
  acceptedAt,
  prepTargetMin,
  distanceKm,
  proximityEtaMin,
  timeLabel,
  statusSubtitle,
  tr,
}: UnifiedOrderStatusHeroProps) {
  const stage = resolveStage(orderStatus, isSelfPickup);
  const progress = resolveProgress(orderStatus);
  const isCancelled = orderStatus === 'cancelled' || orderStatus === 'merchant_rejected';
  const isDelivered = orderStatus === 'delivered';
  const isPendingPayment = orderStatus === 'pending_payment';

  const modePillLabel = isCancelled
    ? tr('ยกเลิกคำสั่งซื้อ', 'Order Cancelled')
    : isDelivered
    ? isSelfPickup
      ? tr('รับเองที่ร้านสำเร็จ', 'Self Pick-up Complete')
      : tr('จัดส่งสำเร็จ', 'Delivered')
    : isPendingPayment
    ? tr('รอชำระพร้อมเพย์ QR', 'Awaiting PromptPay QR')
    : isSelfPickup
    ? tr('รับเองที่ร้าน (Self Pick-up)', 'Self Pick-up')
    : isBundle && bundleCount > 1
    ? tr(`สั่งพ่วง ${bundleCount} ร้าน • ไรเดอร์ 1 คน`, `Bundle ${bundleCount} Stores • 1 Rider`)
    : serviceType === 'parcel'
    ? tr('ส่งพัสดุ Express', 'Express Parcel')
    : serviceType === 'car' || serviceType === 'bike'
    ? tr('เรียกรถ DUMRI', 'DUMRI Ride')
    : tr('สั่งอาหาร • ส่งตรง', 'Food • Direct Delivery');

  const etaRange = formatEstimatedEtaRange({
    orderStatus,
    placedAt,
    acceptedAt,
    prepTargetMin,
    distanceKm,
    proximityEtaMin,
    isSelfPickup,
    isScheduled,
    scheduledLabel,
  });

  const headlineText = isCancelled
    ? tr('ยกเลิกแล้ว', 'Cancelled')
    : isDelivered
    ? isSelfPickup
      ? tr('รับอาหารแล้ว', 'Picked Up')
      : tr('ส่งสำเร็จแล้ว', 'Delivered')
    : isPendingPayment
    ? tr('รอชำระพร้อมเพย์', 'Awaiting QR')
    : etaRange || tr('กำลังดำเนินการ', 'In Progress');

  let leadTag = tr('ตรงเวลา', 'On time');
  let leadColor = '#15803D';
  let statusMessage = tr('ร้านกำลังจัดเตรียมอาหารให้คุณ', 'Store is preparing your order');

  if (isCancelled) {
    leadTag = tr('ยกเลิกแล้ว', 'Cancelled');
    leadColor = '#DC2626';
    statusMessage = tr('ออเดอร์ไม่ได้ดำเนินการต่อ', 'This order will not proceed');
  } else if (isDelivered) {
    leadTag = tr('เสร็จสมบูรณ์', 'Completed');
    leadColor = '#15803D';
    statusMessage = tr('ขอบคุณที่ใช้บริการ DUMRI', 'Thank you for choosing DUMRI');
  } else if (isPendingPayment) {
    leadTag = tr('รอตรวจสอบยอด', 'Pending Payment');
    leadColor = '#9A6B00';
    statusMessage = tr('สแกนพร้อมเพย์ QR ด้านล่าง', 'Scan PromptPay QR below');
  } else if (orderStatus === 'placed') {
    statusMessage = isScheduled
      ? tr('บันทึกออเดอร์ล่วงหน้าแล้ว', 'Pre-order scheduled')
      : tr('รอร้านค้ายืนยันออเดอร์', 'Waiting for store confirmation');
  } else if (orderStatus === 'merchant_accepted' || orderStatus === 'preparing') {
    statusMessage = isSelfPickup
      ? tr('ร้านกำลังจัดเตรียมอาหารสำหรับรับเอง', 'Store is preparing your pickup order')
      : tr('ร้านกำลังจัดเตรียมอาหารให้คุณ', 'Store is preparing your order');
  } else if (orderStatus === 'ready_for_pickup') {
    statusMessage = isSelfPickup
      ? tr('อาหารพร้อมแล้ว เชิญรับที่หน้าร้าน', 'Ready! Please pick up at the store')
      : tr('อาหารพร้อมแล้ว รอไรเดอร์เข้ารับ', 'Order is ready for rider pickup');
  } else if (orderStatus === 'rider_assigned') {
    statusMessage = tr('ไรเดอร์กำลังเดินทางไปรับอาหาร', 'Rider is heading to the store');
  } else if (orderStatus === 'picked_up' || orderStatus === 'delivering') {
    statusMessage =
      serviceType === 'car' || serviceType === 'bike'
        ? tr('คนขับกำลังเดินทางถึงคุณ', 'Driver is on the way')
        : tr('ไรเดอร์กำลังนำส่งถึงคุณ', 'Rider is delivering to you');
  }

  let defaultFooterNote = '';
  if (isPendingPayment) {
    defaultFooterNote = tr('แนบสลิปเพื่อให้ระบบส่งออเดอร์เข้าหน้าร้านทันที', 'Upload slip to send your order to the store immediately');
  } else if (orderStatus === 'placed') {
    defaultFooterNote = tr('หากร้านยังไม่กดรับ คุณสามารถยกเลิกได้ฟรีตามกฎข้อ 26', 'Free cancel before store accepts (Rule #26)');
  } else if (orderStatus === 'merchant_accepted' || orderStatus === 'preparing') {
    defaultFooterNote = isSelfPickup
      ? tr('เราจะแจ้งเตือนทันทีเมื่ออาหารพร้อมรับที่หน้าร้าน', 'We will notify you once ready for pickup')
      : tr('คนขับกำลังไปที่ร้าน', 'Rider is heading to the store');
  } else if (orderStatus === 'ready_for_pickup') {
    defaultFooterNote = isSelfPickup
      ? tr('แสดงหมายเลขออเดอร์ให้พนักงานหน้าร้านเพื่อรับของ', 'Show your order number at the counter')
      : tr('ไรเดอร์กำลังตรวจสอบรายการก่อนออกจากร้าน', 'Rider is picking up your order');
  } else if (orderStatus === 'rider_assigned') {
    defaultFooterNote = tr('เราจะแจ้งให้คุณทราบเมื่อไรเดอร์รับของเสร็จแล้ว', 'We will notify you once picked up');
  } else if (orderStatus === 'picked_up' || orderStatus === 'delivering') {
    defaultFooterNote = tr('แผนที่จะเปิดอัตโนมัติเมื่อใกล้ถึง 300 ม. / 2 นาที', 'Live map opens automatically within 300m / 2 min');
  }

  const footerText = statusSubtitle || defaultFooterNote;

  const getSegmentFillPct = (segmentIdx: number): number => {
    const raw = progress - segmentIdx;
    if (raw <= 0) return 0;
    if (raw >= 1) return 100;
    return Math.round(raw * 100);
  };

  return (
    <View style={styles.container}>
      {/* Top Row: Obsidian Mode Pill + Real Order Time */}
      <View style={styles.topRow}>
        <View style={styles.modePill}>
          <Text style={styles.modePillText} numberOfLines={1}>
            {modePillLabel}
          </Text>
        </View>
        <Text style={styles.timeText}>{timeLabel}</Text>
      </View>

      {/* Main Hero Row: ETA + Headline + Dynamic Vector Illustration */}
      <View style={styles.heroRow}>
        <View style={styles.heroLeft}>
          <Text style={styles.etaHeadline} numberOfLines={1} adjustsFontSizeToFit>
            {headlineText}
          </Text>
          <Text style={styles.statusHeadline}>
            <Text style={[styles.leadTagText, { color: leadColor }]}>{leadTag}</Text>
            <Text style={styles.statusDot}> · </Text>
            <Text style={styles.statusMessageText}>{statusMessage}</Text>
          </Text>
        </View>
        <StageIllustration stage={stage} />
      </View>

      {/* 4-Step DUMRI Brand Progress Track */}
      {!isCancelled && (
        <View style={styles.trackRow}>
          {[0, 1, 2, 3].map((stepIdx) => {
            const nodeActive =
              stepIdx === 0 ||
              (stepIdx === 1 && progress >= 1) ||
              (stepIdx === 2 && progress >= 2) ||
              (stepIdx === 3 && progress >= 3);
            return (
              <React.Fragment key={`step-${stepIdx}`}>
                <StepIcon
                  index={stepIdx}
                  active={nodeActive}
                  isSelfPickup={isSelfPickup}
                />
                {stepIdx < 3 && (
                  <View style={styles.trackSegmentBg}>
                    <View
                      style={[
                        styles.trackSegmentFill,
                        { width: `${getSegmentFillPct(stepIdx)}%` as any },
                      ]}
                    />
                  </View>
                )}
              </React.Fragment>
            );
          })}
        </View>
      )}

      {/* Concise Live Sub-status Line */}
      {!!footerText && !isCancelled && !isDelivered && (
        <Text style={styles.footerNote}>{footerText}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 12,
  },
  modePill: {
    backgroundColor: '#0A0A0A',
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    flexShrink: 1,
    maxWidth: '72%',
  },
  modePillText: {
    color: '#F5B800',
    fontSize: 12,
    ...makeFontStyle('800', 'thai'),
  },
  timeText: {
    color: '#52524C',
    fontSize: 12,
    flexShrink: 0,
    ...makeFontStyle('600', 'thai'),
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  heroLeft: {
    flex: 1,
    minWidth: 0,
    paddingRight: 4,
  },
  etaHeadline: {
    color: '#0A0A0A',
    fontSize: 25,
    lineHeight: 32,
    letterSpacing: -0.3,
    ...makeFontStyle('900', 'thai'),
  },
  statusHeadline: {
    marginTop: 4,
    fontSize: 13.5,
    lineHeight: 20,
    color: '#0A0A0A',
    ...makeFontStyle('600', 'thai'),
  },
  leadTagText: {
    ...makeFontStyle('800', 'thai'),
  },
  statusDot: {
    color: '#52524C',
  },
  statusMessageText: {
    color: '#0A0A0A',
    ...makeFontStyle('600', 'thai'),
  },
  illustrationCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#FFF8E1',
    borderWidth: 1.5,
    borderColor: '#F5B800',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 16,
    paddingHorizontal: 2,
  },
  stepBrandCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  stepBrandCircleActive: {
    backgroundColor: '#F5B800',
    borderWidth: 1.5,
    borderColor: '#0A0A0A',
  },
  stepBrandCircleIdle: {
    backgroundColor: '#F6F5F0',
    borderWidth: 1,
    borderColor: '#E5E2D9',
  },
  stepBrandText: {
    fontSize: 14,
    ...makeFontStyle('900', 'inter'),
  },
  stepIconWrap: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F6F5F0',
    borderWidth: 1,
    borderColor: '#E5E2D9',
    flexShrink: 0,
  },
  stepIconWrapActive: {
    backgroundColor: '#FFF8E1',
    borderColor: '#F5B800',
  },
  trackSegmentBg: {
    flex: 1,
    height: 4,
    backgroundColor: '#E5E2D9',
    borderRadius: 2,
    marginHorizontal: 4,
    overflow: 'hidden',
  },
  trackSegmentFill: {
    height: '100%',
    backgroundColor: '#F5B800',
    borderRadius: 2,
  },
  footerNote: {
    marginTop: 11,
    color: '#52524C',
    fontSize: 13,
    lineHeight: 19,
    ...makeFontStyle('500', 'thai'),
  },
});
