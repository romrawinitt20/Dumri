import React, { useEffect } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSafeSheetPadding } from '../hooks/useSafeSheetPadding';
import { makeFontStyle } from '../theme/typography';
import { showAlert } from '../utils/alert';
import type { SosIncidentRecord, SosTrackPoint } from '../services/sosService';

export interface SosEvidencePrintModalProps {
  visible: boolean;
  onClose: () => void;
  incident: SosIncidentRecord | null;
  tracks?: SosTrackPoint[];
}

/**
 * Rule 43: Printable Police / Legal Evidence Report (A4 PDF on Web / Structured View on Mobile)
 * using the DUMRI #dumri-printable-sheet print container pattern.
 */
export function SosEvidencePrintModal({
  visible,
  onClose,
  incident,
  tracks = [],
}: SosEvidencePrintModalProps) {
  const sheetBottomPad = useSafeSheetPadding(16);

  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const existingStyle = document.getElementById('dumri-print-styles');
      if (!existingStyle) {
        const style = document.createElement('style');
        style.id = 'dumri-print-styles';
        style.innerHTML = `
          @page { size: A4 portrait; margin: 8mm; }
          @media print {
            body * { visibility: hidden !important; }
            #dumri-printable-sheet, #dumri-printable-sheet * { visibility: visible !important; }
            #dumri-printable-sheet {
              position: absolute !important; left: 0 !important; top: 0 !important;
              width: 100% !important; background: #fff !important;
            }
          }
        `;
        document.head.appendChild(style);
      }
    }
  }, []);

  if (!incident) return null;

  const handlePrintPdf = () => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.print();
      return;
    }
    showAlert(
      'ส่งออกหลักฐานทางกฎหมาย',
      `รหัสเคส ${incident.incident_code}\nระบบบันทึก Device ID: ${
        incident.reporter_device_id || '-'
      } และพิกัด GPS ${tracks.length} จุดไว้ถาวรแล้ว สามารถสั่งพิมพ์เป็น PDF ได้ทันทีบนเบราว์เซอร์ DUMRI BACK`
    );
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <View style={styles.topBar}>
          <Text style={styles.topTitle}>📄 รายงานหลักฐานแจ้งเหตุฉุกเฉิน</Text>
          <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.75}>
            <Text style={styles.closeText}>✕ ปิด</Text>
          </TouchableOpacity>
        </View>

        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
          <View nativeID="dumri-printable-sheet" style={styles.paperCard}>
            <View style={styles.paperHeader}>
              <Text style={styles.docHeading}>DUMRI • บันทึกหลักฐานระบบแจ้งเหตุฉุกเฉิน</Text>
              <Text style={styles.docSub}>
                เอกสารประกอบการดำเนินคดีแจ้งเหตุเท็จ / บันทึกเหตุการณ์ (PDPA 90 วัน & Legal Hold)
              </Text>
            </View>

            <View style={styles.metaGrid}>
              <Text style={styles.metaRow}>รหัสเคส: {incident.incident_code}</Text>
              <Text style={styles.metaRow}>สถานะเคส: {incident.status}</Text>
              <Text style={styles.metaRow}>
                สถานะเก็บข้อมูล: {incident.legal_hold ? '🔒 ล็อกหลักฐานถาวร (Legal Hold)' : `ครบกำหนดลบ: ${incident.pdpa_expires_at ? String(incident.pdpa_expires_at).slice(0, 10) : '-'}`}
              </Text>
              <Text style={styles.metaRow}>เบอร์ผู้แจ้ง: {incident.reporter_phone || '-'}</Text>
              <Text style={styles.metaRow}>รหัสอุปกรณ์ (Device ID): {incident.reporter_device_id || '-'}</Text>
              <Text style={styles.metaRow}>สถานที่: {incident.address_text || '-'}</Text>
              <Text style={styles.metaRow}>
                พิกัดตั้งต้น: {Number(incident.lat).toFixed(6)}, {Number(incident.lng).toFixed(6)}
              </Text>
              <Text style={styles.metaRow}>เวลาแจ้งเหตุ: {incident.created_at}</Text>
              <Text style={styles.metaRow}>เวลารับเคส: {incident.accepted_at || '-'}</Text>
              <Text style={styles.metaRow}>เวลาถึงจุดเกิดเหตุ: {incident.arrived_at || '-'}</Text>
              <Text style={styles.metaRow}>
                เวลาตอบสนองรวม: {incident.response_seconds !== null ? `${incident.response_seconds} วินาที` : '-'}
              </Text>
              <Text style={styles.metaRow}>รายละเอียดที่แจ้ง: {incident.description || '-'}</Text>
            </View>

            <Text style={styles.sectionTitle}>บันทึกพิกัด GPS ต่อเนื่อง (ล่าสุด {tracks.length} จุด)</Text>
            <View style={styles.trackTable}>
              {tracks.length === 0 ? (
                <Text style={styles.emptyTrack}>ไม่มีจุดพิกัดเพิ่มเติมจากสายติดตามสด</Text>
              ) : (
                tracks.slice(0, 25).map((pt, i) => (
                  <View key={`${pt.recorded_at}-${i}`} style={styles.trackRow}>
                    <Text style={styles.trackCell}>#{i + 1} • {pt.recorded_at}</Text>
                    <Text style={styles.trackCoord}>
                      {Number(pt.lat).toFixed(6)}, {Number(pt.lng).toFixed(6)}
                    </Text>
                  </View>
                ))
              )}
            </View>
          </View>
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: sheetBottomPad }]}>
          <TouchableOpacity style={styles.printBtn} onPress={handlePrintPdf} activeOpacity={0.85}>
            <Text style={styles.printBtnText}>🖨️ พิมพ์ / บันทึกเอกสาร PDF (ส่งสถานีตำรวจ)</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F8FAFC' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  topTitle: { fontSize: 16, color: '#0F172A', ...makeFontStyle('800') },
  closeBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
  },
  closeText: { fontSize: 13, color: '#334155', ...makeFontStyle('700') },
  scroll: { flex: 1 },
  scrollContent: { padding: 16 },
  paperCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    padding: 18,
  },
  paperHeader: {
    borderBottomWidth: 2,
    borderBottomColor: '#0F172A',
    paddingBottom: 10,
    marginBottom: 12,
  },
  docHeading: { fontSize: 17, color: '#0F172A', ...makeFontStyle('900') },
  docSub: { fontSize: 12, color: '#475569', marginTop: 3, ...makeFontStyle('500') },
  metaGrid: { gap: 5, marginBottom: 14 },
  metaRow: { fontSize: 13, color: '#0F172A', lineHeight: 20, ...makeFontStyle('600') },
  sectionTitle: { fontSize: 14, color: '#0F172A', marginBottom: 8, ...makeFontStyle('800') },
  trackTable: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    overflow: 'hidden',
  },
  emptyTrack: { padding: 12, fontSize: 12.5, color: '#64748B', ...makeFontStyle('500') },
  trackRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  trackCell: { fontSize: 11.5, color: '#334155', flex: 1, ...makeFontStyle('500') },
  trackCoord: { fontSize: 11.5, color: '#0F172A', ...makeFontStyle('700') },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 12,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  printBtn: {
    backgroundColor: '#0F172A',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  printBtnText: { fontSize: 14, color: '#FFFFFF', ...makeFontStyle('800') },
});
