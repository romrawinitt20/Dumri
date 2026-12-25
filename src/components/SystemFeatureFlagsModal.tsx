import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { MERCHANT_COLORS, MERCHANT_RADIUS } from '../constants/merchantTheme';
import {
  THAI_PROVINCES,
  getDistrictByCode,
  getProvinceByCode,
} from '../constants/thaiGeography';
import { useSafeSheetPadding } from '../hooks/useSafeSheetPadding';
import { FeatureFlagService } from '../services/featureFlagService';
import { makeFontStyle } from '../theme/typography';
import type { AdminAccountRecord } from '../types/database.types';
import { showAlert } from '../utils/alert';
import {
  DEFAULT_FEATURE_FLAGS,
  PILOT_FEATURE_SCOPE,
  normalizeDistrictCode,
  type FeatureFlagAuditLog,
  type FeatureFlagKey,
  type FeatureFlagRolloutScope,
  type SystemFeatureFlagRecord,
} from '../utils/featureFlagEvaluator';
import { CompactSelectDropdown, type SelectOption } from './CompactSelectDropdown';
import {
  DistrictMultiSelectDropdown,
  ProvinceMultiSelectDropdown,
} from './GeoScopeSelectDropdown';
import { TabIcon } from './TabIcon';

interface Props {
  visible: boolean;
  onClose: () => void;
  adminAccess: AdminAccountRecord | null | undefined;
}

const FLAG_ORDER: FeatureFlagKey[] = [
  'RIDE_SERVICE_ENABLED',
  'MART_SERVICE_ENABLED',
  'COMMUNITY_SERVICE_ENABLED',
  'SOS_ACCIDENT_MODULE',
  'SOS_CRIME_POLICE',
  'MOURNING_LOGO_MODE',
];

const QUICK_INSPECTOR_PROVINCES = new Set(['41', '46', '44']);

export function SystemFeatureFlagsModal({ visible, onClose, adminAccess }: Props) {
  const { height: winHeight } = useWindowDimensions();
  const sheetBottomPad = useSafeSheetPadding(16);
  const modalHeight = Math.max(460, Math.min(Math.round(winHeight * 0.9), 860));

  const isSuperAdmin = adminAccess?.sub_role === 'super_admin' && adminAccess?.is_active;

  const [selectedKey, setSelectedKey] = useState<FeatureFlagKey>('RIDE_SERVICE_ENABLED');
  const [flagsMap, setFlagsMap] = useState<Record<FeatureFlagKey, SystemFeatureFlagRecord>>(() =>
    FeatureFlagService.getCachedFlags()
  );
  const [draftEnabled, setDraftEnabled] = useState(false);
  const [draftScope, setDraftScope] = useState<FeatureFlagRolloutScope>('regional');
  const [draftProvinces, setDraftProvinces] = useState<string[]>([]);
  const [draftDistricts, setDraftDistricts] = useState<string[]>([]);
  const [inspectorProvinceCode, setInspectorProvinceCode] = useState<string>('41');
  const [reason, setReason] = useState('');
  const [auditLogs, setAuditLogs] = useState<FeatureFlagAuditLog[]>([]);
  const [showAuditLogs, setShowAuditLogs] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const provinceInspectorOptions: SelectOption<string>[] = useMemo(() => {
    const sorted = [...THAI_PROVINCES].sort((a, b) => {
      const aPilot = QUICK_INSPECTOR_PROVINCES.has(a.code) ? 0 : 1;
      const bPilot = QUICK_INSPECTOR_PROVINCES.has(b.code) ? 0 : 1;
      if (aPilot !== bPilot) return aPilot - bPilot;
      return a.name_th.localeCompare(b.name_th, 'th');
    });
    return sorted.map((p) => ({
      value: p.code,
      label: QUICK_INSPECTOR_PROVINCES.has(p.code) ? `จ.${p.name_th} (พื้นที่นำร่อง)` : `จ.${p.name_th}`,
      sublabel: `${p.districts.length} อำเภอ`,
    }));
  }, []);

  const syncDraftFromMap = (
    map: Record<FeatureFlagKey, SystemFeatureFlagRecord>,
    key: FeatureFlagKey
  ) => {
    const item = map[key] || DEFAULT_FEATURE_FLAGS[key];
    setDraftEnabled(item.is_enabled === true);
    setDraftScope(item.rollout_scope === 'global' ? 'global' : 'regional');
    setDraftProvinces([...item.allowed_provinces]);
    setDraftDistricts([...item.allowed_districts]);
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const [freshFlags, logs] = await Promise.all([
        FeatureFlagService.fetchFlags(true),
        isSuperAdmin ? FeatureFlagService.listAuditLogs(undefined, 15) : Promise.resolve([]),
      ]);
      setFlagsMap(freshFlags);
      setAuditLogs(logs);
      syncDraftFromMap(freshFlags, selectedKey);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (visible) {
      void loadData();
    }
  }, [visible]);

  const handleSelectFlag = (key: FeatureFlagKey) => {
    setSelectedKey(key);
    syncDraftFromMap(flagsMap, key);
    setReason('');
  };

  const handleToggleProvince = (provCode: string) => {
    setDraftProvinces((prev) =>
      prev.includes(provCode) ? prev.filter((c) => c !== provCode) : [...prev, provCode]
    );
  };

  const handleToggleDistrict = (distCode: string) => {
    const normalized = normalizeDistrictCode(distCode);
    setDraftDistricts((prev) =>
      prev.includes(normalized) ? prev.filter((c) => c !== normalized) : [...prev, normalized]
    );
  };

  const handleSetDistrictsForProvince = (provCode: string, nextCodes: string[]) => {
    const prov = getProvinceByCode(provCode);
    if (!prov) return;
    const provSet = new Set(prov.districts.map((d) => d.code));
    const normalizedNext = nextCodes.map((c) => normalizeDistrictCode(c));
    setDraftDistricts((prev) => {
      const outside = prev.filter((c) => !provSet.has(normalizeDistrictCode(c)));
      return Array.from(new Set([...outside, ...normalizedNext]));
    });
  };

  const handleApplyPilotPreset = () => {
    setDraftScope('regional');
    setDraftProvinces([...PILOT_FEATURE_SCOPE.provinces]);
    setDraftDistricts([...PILOT_FEATURE_SCOPE.districts]);
    setInspectorProvinceCode('41');
  };

  const handleSave = async () => {
    if (!isSuperAdmin) {
      showAlert('จำกัดสิทธิ์เฉพาะ Super Admin', 'บัญชีปัจจุบันไม่มีสิทธิ์เปลี่ยนแปลง Feature Flag ระดับระบบ');
      return;
    }

    setSaving(true);
    try {
      const saved = await FeatureFlagService.updateFlag(
        selectedKey,
        {
          is_enabled: draftEnabled,
          rollout_scope: draftScope,
          allowed_provinces: draftProvinces,
          allowed_districts: draftDistricts,
        },
        adminAccess,
        reason.trim() || `อัปเดต ${selectedKey} ผ่าน DUMRI BACK`
      );
      const nextMap = { ...flagsMap, [selectedKey]: saved };
      setFlagsMap(nextMap);
      setReason('');
      const refreshedLogs = await FeatureFlagService.listAuditLogs(undefined, 15);
      setAuditLogs(refreshedLogs);
      showAlert('บันทึกสวิตช์เรียบร้อย', `${saved.title_th} ถูกอัปเดตลงฐานข้อมูลแล้ว`);
    } catch (err: any) {
      showAlert('บันทึกไม่สำเร็จ', err?.message || 'ไม่สามารถอัปเดต Feature Flag ได้');
    } finally {
      setSaving(false);
    }
  };

  const currentFlag = flagsMap[selectedKey] || DEFAULT_FEATURE_FLAGS[selectedKey];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { height: modalHeight, paddingBottom: sheetBottomPad }]}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>สวิตช์เปิด-ปิดฟีเจอร์รายพื้นที่</Text>
              <Text style={styles.subtitle}>
                ควบคุม Ride, ฝากซื้อของ (Mart), บริการชุมชน, SOS และโหมดโลโก้ขาว-ดำ แยกตามจังหวัดหรืออำเภอ (จำกัดเฉพาะ Super Admin)
              </Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.75}>
              <TabIcon name="close" size={18} color={MERCHANT_COLORS.navy} />
            </TouchableOpacity>
          </View>

          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={MERCHANT_COLORS.navy} />
              <Text style={styles.loadingText}>กำลังดึงสถานะสวิตช์ล่าสุด...</Text>
            </View>
          ) : (
            <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.scrollContent}>
              {!isSuperAdmin && (
                <View style={styles.warnBanner}>
                  <Text style={styles.warnText}>
                    บัญชีนี้ดูสถานะได้เท่านั้น — การเปิด-ปิดฟีเจอร์ต้องใช้สิทธิ์ Super Admin
                  </Text>
                </View>
              )}

              {/* 4 Flags Selector Cards */}
              <View style={styles.flagList}>
                {FLAG_ORDER.map((key) => {
                  const item = flagsMap[key] || DEFAULT_FEATURE_FLAGS[key];
                  const selected = key === selectedKey;
                  return (
                    <TouchableOpacity
                      key={key}
                      style={[styles.flagCard, selected && styles.flagCardActive]}
                      onPress={() => handleSelectFlag(key)}
                      activeOpacity={0.8}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.flagKeyText}>{item.flag_key}</Text>
                        <Text style={styles.flagTitle} numberOfLines={1}>
                          {item.title_th}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.statusBadge,
                          item.is_enabled ? styles.statusBadgeOn : styles.statusBadgeOff,
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusBadgeText,
                            item.is_enabled ? styles.statusBadgeTextOn : styles.statusBadgeTextOff,
                          ]}
                        >
                          {item.is_enabled
                            ? item.rollout_scope === 'global'
                              ? 'เปิดทั่วประเทศ'
                              : 'เปิดรายพื้นที่'
                            : 'ปิดอยู่'}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Selected Flag Editor */}
              <View style={styles.editorBox}>
                <Text style={styles.editorTitle}>{currentFlag.title_th}</Text>
                <Text style={styles.editorDesc}>{currentFlag.description_th}</Text>

                {selectedKey === 'MOURNING_LOGO_MODE' && (
                  <View style={styles.mourningInfoBox}>
                    <Text style={styles.mourningInfoText}>
                      โลโก้ Dumri ภายในแอปจะสลับเป็นขาว-ดำทันที ส่วนไอคอนหน้าจอมือถือจะสลับอัตโนมัติเมื่อผู้ใช้ออกจากแอป
                    </Text>
                  </View>
                )}

                <View style={styles.switchRow}>
                  <View style={{ flex: 1, marginRight: 12 }}>
                    <Text style={styles.fieldLabel}>สถานะการทำงานของฟีเจอร์</Text>
                    <Text style={styles.fieldHint}>
                      {draftEnabled
                        ? 'เปิดใช้งานตามขอบเขตพื้นที่ที่กำหนดด้านล่าง'
                        : 'ซ่อนและปิดกั้นฟีเจอร์นี้สำหรับผู้ใช้ทุกคน'}
                    </Text>
                  </View>
                  <Switch
                    value={draftEnabled}
                    onValueChange={setDraftEnabled}
                    disabled={!isSuperAdmin}
                    trackColor={{ false: '#D1D5DB', true: '#10B981' }}
                    thumbColor="#FFFFFF"
                  />
                </View>

                <Text style={[styles.fieldLabel, { marginTop: 12, marginBottom: 6 }]}>
                  ขอบเขตการเปิดใช้งาน (Rollout Scope)
                </Text>
                <View style={styles.scopeRow}>
                  <TouchableOpacity
                    style={[
                      styles.scopeBtn,
                      draftScope === 'regional' && styles.scopeBtnActive,
                    ]}
                    onPress={() => setDraftScope('regional')}
                    disabled={!isSuperAdmin}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.scopeBtnText,
                        draftScope === 'regional' && styles.scopeBtnTextActive,
                      ]}
                    >
                      รายจังหวัด / รายอำเภอ
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.scopeBtn,
                      draftScope === 'global' && styles.scopeBtnActive,
                    ]}
                    onPress={() => setDraftScope('global')}
                    disabled={!isSuperAdmin}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.scopeBtnText,
                        draftScope === 'global' && styles.scopeBtnTextActive,
                      ]}
                    >
                      เปิดทั่วประเทศ (Global)
                    </Text>
                  </TouchableOpacity>
                </View>

                {draftScope === 'regional' && (
                  <View style={styles.regionalBox}>
                    <TouchableOpacity
                      style={styles.pilotBtn}
                      onPress={handleApplyPilotPreset}
                      disabled={!isSuperAdmin}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.pilotBtnText}>
                        ตั้งค่าพื้นที่นำร่อง (อ.ศรีธาตุ • อ.ท่าคันโท • จ.มหาสารคาม)
                      </Text>
                    </TouchableOpacity>

                    <View style={{ marginTop: 10 }}>
                      <ProvinceMultiSelectDropdown
                        inlineMode
                        label="เปิดทั้งจังหวัด (ทุกอำเภอในจังหวัดที่เลือก)"
                        selectedCodes={draftProvinces}
                        maxProvinces={77}
                        onToggleProvince={handleToggleProvince}
                      />
                    </View>

                    <View style={{ marginTop: 12 }}>
                      <CompactSelectDropdown
                        inlineMode
                        label="เลือกจังหวัดเพื่อระบุเปิดเฉพาะบางอำเภอ"
                        title="เลือกจังหวัด"
                        options={provinceInspectorOptions}
                        value={inspectorProvinceCode}
                        onSelect={setInspectorProvinceCode}
                        prefixIcon="📍"
                        disabled={!isSuperAdmin}
                      />
                    </View>

                    <View style={{ marginTop: 8 }}>
                      <DistrictMultiSelectDropdown
                        inlineMode
                        provinceCode={inspectorProvinceCode}
                        selectedDistrictCodes={draftDistricts}
                        onToggleDistrict={handleToggleDistrict}
                        onSetDistrictsForProvince={handleSetDistrictsForProvince}
                      />
                    </View>

                    {draftDistricts.length > 0 && (
                      <View style={styles.summaryStrip}>
                        <Text style={styles.summaryStripTitle}>
                          อำเภอที่เปิดสิทธิ์เฉพาะ ({draftDistricts.length} อำเภอ):
                        </Text>
                        <Text style={styles.summaryStripBody}>
                          {draftDistricts
                            .map((code) => {
                              const d = getDistrictByCode(normalizeDistrictCode(code));
                              if (!d) return code;
                              const p = getProvinceByCode(d.province_code);
                              return `อ.${d.name_th}${p ? ` (${p.name_th})` : ''}`;
                            })
                            .join(' • ')}
                        </Text>
                      </View>
                    )}
                  </View>
                )}

                <Text style={[styles.fieldLabel, { marginTop: 14, marginBottom: 6 }]}>
                  หมายเหตุ / เหตุผลในการบันทึก (Audit Log)
                </Text>
                <TextInput
                  style={styles.reasonInput}
                  placeholder="เช่น ผ่านอนุมัติใบอนุญาตขนส่งแล้ว หรือ เปิดนำร่อง อ.ศรีธาตุ"
                  placeholderTextColor="#9CA3AF"
                  value={reason}
                  onChangeText={setReason}
                  editable={Boolean(isSuperAdmin)}
                />

                <TouchableOpacity
                  style={[
                    styles.saveBtn,
                    (!isSuperAdmin || saving) && styles.saveBtnDisabled,
                  ]}
                  onPress={handleSave}
                  disabled={!isSuperAdmin || saving}
                  activeOpacity={0.85}
                >
                  <Text style={styles.saveBtnText}>
                    {saving ? 'กำลังบันทึก...' : `บันทึกการตั้งค่า ${selectedKey}`}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Recent Audit Logs */}
              {isSuperAdmin && (
                <View style={styles.auditSection}>
                  <TouchableOpacity
                    style={styles.auditHeaderBtn}
                    onPress={() => setShowAuditLogs((v) => !v)}
                    activeOpacity={0.75}
                  >
                    <Text style={styles.auditHeaderText}>
                      ประวัติการเปิด-ปิดสวิตช์ล่าสุด ({auditLogs.length})
                    </Text>
                    <Text style={styles.auditChevron}>{showAuditLogs ? '▴' : '▾'}</Text>
                  </TouchableOpacity>

                  {showAuditLogs && (
                    <View style={styles.auditList}>
                      {auditLogs.length === 0 ? (
                        <Text style={styles.auditEmpty}>ยังไม่มีประวัติการเปลี่ยนแปลง</Text>
                      ) : (
                        auditLogs.map((log) => (
                          <View key={log.id} style={styles.auditRow}>
                            <Text style={styles.auditRowTitle}>
                              {log.flag_key} → {log.new_enabled ? 'เปิด' : 'ปิด'} ({log.new_scope})
                            </Text>
                            <Text style={styles.auditRowMeta}>
                              โดย {log.changed_by_name || 'Super Admin'} •{' '}
                              {log.reason || '-'}
                            </Text>
                          </View>
                        ))
                      )}
                    </View>
                  )}
                </View>
              )}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(11, 25, 44, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#F8FAFC',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  title: {
    fontSize: 17,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  subtitle: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 10,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    fontSize: 13,
    color: '#4B5563',
    ...makeFontStyle('600'),
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 28,
    gap: 12,
  },
  warnBanner: {
    backgroundColor: '#FEF3C7',
    borderColor: '#F59E0B',
    borderWidth: 1,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 10,
  },
  warnText: {
    fontSize: 12.5,
    color: '#92400E',
    ...makeFontStyle('700'),
  },
  flagList: {
    gap: 8,
  },
  flagCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: MERCHANT_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  flagCardActive: {
    borderColor: MERCHANT_COLORS.navy,
    backgroundColor: '#FFFBEB',
  },
  flagKeyText: {
    fontSize: 11,
    color: '#6B7280',
    ...makeFontStyle('700'),
  },
  flagTitle: {
    fontSize: 13.5,
    color: MERCHANT_COLORS.navy,
    marginTop: 1,
    ...makeFontStyle('700'),
  },
  statusBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statusBadgeOn: {
    backgroundColor: '#D1FAE5',
  },
  statusBadgeOff: {
    backgroundColor: '#F3F4F6',
  },
  statusBadgeText: {
    fontSize: 11,
    ...makeFontStyle('700'),
  },
  statusBadgeTextOn: {
    color: '#065F46',
  },
  statusBadgeTextOff: {
    color: '#4B5563',
  },
  editorBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: MERCHANT_RADIUS.lg,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  editorTitle: {
    fontSize: 15,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  editorDesc: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 3,
    lineHeight: 18,
    ...makeFontStyle('500'),
  },
  mourningInfoBox: {
    marginTop: 10,
    backgroundColor: '#F3F4F6',
    borderRadius: MERCHANT_RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#D1D5DB',
  },
  mourningInfoText: {
    fontSize: 11.5,
    color: '#1F2937',
    lineHeight: 17,
    ...makeFontStyle('600'),
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  fieldLabel: {
    fontSize: 13,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('700'),
  },
  fieldHint: {
    fontSize: 11.5,
    color: '#6B7280',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  scopeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  scopeBtn: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: MERCHANT_RADIUS.md,
    borderWidth: 1,
    borderColor: '#D1D5DB',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
  },
  scopeBtnActive: {
    borderColor: MERCHANT_COLORS.navy,
    backgroundColor: MERCHANT_COLORS.navy,
  },
  scopeBtnText: {
    fontSize: 12.5,
    color: '#374151',
    ...makeFontStyle('700'),
  },
  scopeBtnTextActive: {
    color: '#FFFFFF',
  },
  regionalBox: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  pilotBtn: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: MERCHANT_RADIUS.md,
    paddingVertical: 9,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  pilotBtnText: {
    fontSize: 12.5,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  summaryStrip: {
    marginTop: 10,
    backgroundColor: '#EFF6FF',
    borderRadius: MERCHANT_RADIUS.md,
    padding: 10,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  summaryStripTitle: {
    fontSize: 11.5,
    color: '#1E40AF',
    ...makeFontStyle('700'),
  },
  summaryStripBody: {
    fontSize: 11.5,
    color: '#1E3A8A',
    marginTop: 3,
    lineHeight: 17,
    ...makeFontStyle('500'),
  },
  reasonInput: {
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: MERCHANT_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: '#111827',
    backgroundColor: '#F9FAFB',
    ...makeFontStyle('500'),
  },
  saveBtn: {
    marginTop: 14,
    backgroundColor: MERCHANT_COLORS.navy,
    borderRadius: MERCHANT_RADIUS.md,
    paddingVertical: 12,
    alignItems: 'center',
  },
  saveBtnDisabled: {
    opacity: 0.55,
  },
  saveBtnText: {
    fontSize: 14,
    color: MERCHANT_COLORS.gold,
    ...makeFontStyle('800'),
  },
  auditSection: {
    backgroundColor: '#FFFFFF',
    borderRadius: MERCHANT_RADIUS.lg,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    overflow: 'hidden',
  },
  auditHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  auditHeaderText: {
    fontSize: 13,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('700'),
  },
  auditChevron: {
    fontSize: 14,
    color: '#6B7280',
  },
  auditList: {
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 8,
  },
  auditEmpty: {
    fontSize: 12,
    color: '#9CA3AF',
    paddingVertical: 6,
  },
  auditRow: {
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  auditRowTitle: {
    fontSize: 12,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  auditRowMeta: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
});
