import React, { useState } from 'react';
import {
  View,
  Text,
  Modal,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { showAlert } from '../utils/alert';
import { ComplaintService, getComplaintCategoryLabel } from '../services/complaintService';
import type { ComplaintCategory, ComplaintTicket } from '../types/database.types';

export interface ReportIssueModalProps {
  visible: boolean;
  onClose: () => void;
  reporterRole: 'customer' | 'merchant' | 'rider';
  reporterId?: number;
  reporterName?: string;
  reporterPhone?: string;
  orderId?: number | null;
  orderNo?: string | null;
  merchantId?: number | null;
  merchantName?: string | null;
  riderId?: number | null;
  riderName?: string | null;
  addressText?: string | null;
  lat?: number | null;
  lng?: number | null;
  onSuccess?: (ticket: ComplaintTicket) => void;
}

export function ReportIssueModal({
  visible,
  onClose,
  reporterRole,
  reporterId,
  reporterName,
  reporterPhone,
  orderId,
  orderNo,
  merchantId,
  merchantName,
  riderId,
  riderName,
  addressText,
  lat,
  lng,
  onSuccess,
}: ReportIssueModalProps) {
  // Select default category based on role
  const defaultCategory: ComplaintCategory =
    reporterRole === 'merchant'
      ? 'rider_behavior'
      : reporterRole === 'rider'
      ? 'merchant_behavior'
      : 'food_quality';

  const [category, setCategory] = useState<ComplaintCategory>(defaultCategory);
  const [subject, setSubject] = useState('');
  const [detail, setDetail] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Available categories tailored to reporter role
  const categories: ComplaintCategory[] =
    reporterRole === 'merchant'
      ? ['rider_behavior', 'payment', 'app_bug', 'other']
      : reporterRole === 'rider'
      ? ['merchant_behavior', 'late_delivery', 'payment', 'app_bug', 'other']
      : ['food_quality', 'wrong_order', 'late_delivery', 'rider_behavior', 'payment', 'other'];

  const roleLabel =
    reporterRole === 'merchant'
      ? 'ร้านค้า'
      : reporterRole === 'rider'
      ? 'ไรเดอร์'
      : 'ลูกค้า';

  const getCustomCategoryName = (cat: ComplaintCategory): string => {
    if (reporterRole === 'merchant') {
      switch (cat) {
        case 'rider_behavior':
          return '🛵 ไรเดอร์ไม่มารับ / ช้ามาก';
        case 'payment':
          return '💵 ปัญหายอดเงิน / สลิปโอน';
        case 'app_bug':
          return '📱 ปัญหาระบบ / แอปพลิเคชัน';
        default:
          return '⚠️ ลูกค้าไม่รับสาย / ปัญหาอื่นๆ';
      }
    }
    if (reporterRole === 'rider') {
      switch (cat) {
        case 'merchant_behavior':
          return '🏪 ร้านทำอาหารช้ามาก / ร้านปิด';
        case 'late_delivery':
          return '📍 ลูกค้าไม่รับสาย / ปลายทางผิด';
        case 'payment':
          return '💵 ปัญหาเก็บเงินสด / ยอดไม่ตรง';
        case 'app_bug':
          return '🧭 ปัญหาพิกัด GPS / ระบบแอป';
        default:
          return '🛵 รถเสีย / อุบัติเหตุ / อื่นๆ';
      }
    }
    return getComplaintCategoryLabel(cat);
  };

  const handleSubmit = async () => {
    if (!detail.trim()) {
      showAlert('กรุณากรอกรายละเอียด', 'กรุณาระบุรายละเอียดปัญหาที่พบอย่างน้อย 1 ประโยค');
      return;
    }

    try {
      setSubmitting(true);
      const autoSubject =
        subject.trim() ||
        (orderNo || orderId
          ? `[${roleLabel}] แจ้งปัญหาออเดอร์ #${orderNo || orderId}`
          : `[${roleLabel}] แจ้งปัญหาการใช้งานทั่วไป (${getCustomCategoryName(category)})`);

      const ticket = await ComplaintService.createComplaint({
        orderId: orderId ?? undefined,
        orderNo: orderNo ?? undefined,
        category,
        priority: category === 'payment' || category === 'other' ? 1 : 2,
        subject: autoSubject,
        detail: detail.trim(),
        reporterId: reporterId || (reporterRole === 'merchant' ? 2 : reporterRole === 'rider' ? 3 : 7),
        reporterRole,
        reporterName: reporterName || (reporterRole === 'merchant' ? 'ร้านค้า' : reporterRole === 'rider' ? 'ไรเดอร์' : 'ลูกค้า'),
        reporterPhone: reporterPhone || '-',
        merchantId: merchantId ?? undefined,
        merchantName: merchantName ?? undefined,
        riderId: riderId ?? undefined,
        riderName: riderName ?? undefined,
        addressText: addressText || 'พื้นที่บริการ',
        lat: lat ?? undefined,
        lng: lng ?? undefined,
      });

      setDetail('');
      setSubject('');
      onClose();

      showAlert(
        '🎉 ส่งเรื่องถึงแอดมินสำเร็จ!',
        `เคสแจ้งปัญหาเลขที่ ${ticket.ticket_code} ได้รับการบันทึกและส่งแจ้งเตือนด่วนไปยังทีมผู้ดูแลระบบ (Admin) ประจำพื้นที่แล้วครับ`
      );

      onSuccess?.(ticket);
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถส่งเรื่องได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>🎧 แจ้งปัญหาถึงแอดมิน ({roleLabel})</Text>
              <Text style={styles.subtitle}>
                เรื่องแจ้งปัญหาจะถูกส่งตรงไปยังทีมแอดมินประจำโซนและ Super Admin เพื่อช่วยประสานงานทันที
              </Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose} disabled={submitting}>
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* Linked Order Badge if provided */}
          {(orderId || orderNo) && (
            <View style={styles.orderBadge}>
              <Text style={styles.orderBadgeText}>
                📦 เกี่ยวข้องกับออเดอร์: #{orderNo || orderId}
                {merchantName ? ` • ร้าน: ${merchantName}` : ''}
                {riderName ? ` • ไรเดอร์: ${riderName}` : ''}
              </Text>
            </View>
          )}

          {/* Category Selection */}
          <Text style={styles.sectionLabel}>หมวดหมู่ปัญหา:</Text>
          <View style={styles.categoryRow}>
            {categories.map((cat) => {
              const active = category === cat;
              return (
                <TouchableOpacity
                  key={cat}
                  style={[styles.categoryPill, active && styles.categoryPillActive]}
                  onPress={() => setCategory(cat)}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.categoryText, active && styles.categoryTextActive]}>
                    {getCustomCategoryName(cat)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Subject (Optional) */}
          <Text style={styles.sectionLabel}>หัวข้อปัญหา (ย่อ):</Text>
          <TextInput
            style={styles.input}
            placeholder={
              orderNo || orderId
                ? `ปัญหาออเดอร์ #${orderNo || orderId}...`
                : 'ระบุหัวข้อปัญหาคร่าวๆ...'
            }
            placeholderTextColor="#94A3B8"
            value={subject}
            onChangeText={setSubject}
            editable={!submitting}
          />

          {/* Detail (Required) */}
          <Text style={styles.sectionLabel}>รายละเอียดปัญหาที่ต้องการความช่วยเหลือ:</Text>
          <TextInput
            style={[styles.input, styles.textarea]}
            multiline
            numberOfLines={4}
            placeholder={
              reporterRole === 'merchant'
                ? 'อธิบายปัญหา เช่น ไรเดอร์ยังไม่มารับอาหารเกิน 20 นาที, ต้องการแก้ไขเวลาร้าน, หรือปัญหาโอนเงิน...'
                : reporterRole === 'rider'
                ? 'อธิบายปัญหา เช่น ร้านค้าทำอาหารช้าเกิน 25 นาที, ลูกค้าไม่รับสาย, พิกัดในแผนที่ไม่ตรง...'
                : 'ระบุรายละเอียดปัญหาที่พบเพื่อประสานงานเจ้าหน้าที่...'
            }
            placeholderTextColor="#94A3B8"
            value={detail}
            onChangeText={setDetail}
            editable={!submitting}
          />

          {/* Action Buttons */}
          <View style={styles.actionsRow}>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={onClose}
              disabled={submitting}
              activeOpacity={0.8}
            >
              <Text style={styles.cancelText}>ยกเลิก</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.submitBtn, submitting && styles.submitBtnDisabled]}
              onPress={handleSubmit}
              disabled={submitting}
              activeOpacity={0.85}
            >
              {submitting ? (
                <ActivityIndicator color="#000000" size="small" />
              ) : (
                <Text style={styles.submitText}>⚡ ส่งเรื่องถึงแอดมินทันที</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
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
  card: {
    width: '100%',
    maxWidth: 520,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 20,
    ...Platform.select({
      web: {
        boxShadow: '0 20px 40px rgba(0,0,0,0.8)',
      },
      default: {
        elevation: 8,
      },
    }),
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '900',
    color: '#0F172A',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 12,
    color: '#475569',
    lineHeight: 17,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F8FAFC',
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 10,
  },
  closeText: {
    color: '#475569',
    fontSize: 14,
    fontWeight: '800',
  },
  orderBadge: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: 'rgba(250, 204, 21, 0.3)',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginBottom: 12,
  },
  orderBadgeText: {
    color: '#B45309',
    fontSize: 12,
    fontWeight: '800',
  },
  sectionLabel: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 6,
    marginTop: 6,
  },
  categoryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  categoryPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  categoryPillActive: {
    backgroundColor: '#F1F5F9',
    borderColor: '#FACC15',
  },
  categoryText: {
    fontSize: 12,
    color: '#475569',
    fontWeight: '600',
  },
  categoryTextActive: {
    color: '#B45309',
    fontWeight: '800',
  },
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    color: '#0F172A',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    marginBottom: 8,
  },
  textarea: {
    minHeight: 85,
    textAlignVertical: 'top',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    color: '#0F172A',
    fontSize: 13.5,
    fontWeight: '700',
  },
  submitBtn: {
    flex: 2,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnDisabled: {
    opacity: 0.6,
  },
  submitText: {
    color: '#000000',
    fontSize: 13.5,
    fontWeight: '900',
  },
});
