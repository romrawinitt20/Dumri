import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Pressable,
  Modal,
  StyleSheet,
  ScrollView,
  TextInput,
  Alert,
  useWindowDimensions,
} from 'react-native';
import { TabIcon } from './TabIcon';
import {
  THAI_REGIONS,
  THAI_PROVINCES,
  type ProvinceEntry,
  type DistrictEntry,
  getProvinceByCode,
} from '../constants/thaiGeography';

// ==========================================
// 1. PROVINCE MULTI-SELECT DROPDOWN
// ==========================================

interface ProvinceSelectProps {
  selectedCodes: string[];
  maxProvinces?: number;
  allowedProvinceCodes?: string[];
  onToggleProvince: (code: string) => void;
  label?: string;
  inlineMode?: boolean;
}

export function ProvinceMultiSelectDropdown({
  selectedCodes,
  maxProvinces = 2,
  allowedProvinceCodes,
  onToggleProvince,
  label = 'เลือกจังหวัดที่ดูแล',
  inlineMode = false,
}: ProvinceSelectProps) {
  const { height: winHeight } = useWindowDimensions();
  const modalCardMaxHeight = Math.max(380, Math.round(winHeight * 0.82));
  const listMaxHeight = Math.max(220, Math.round(winHeight * 0.46));
  const [modalVisible, setModalVisible] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [selectedRegionId, setSelectedRegionId] = useState<string>('all');

  const selectedProvinces = useMemo(() => {
    return selectedCodes
      .map((c) => getProvinceByCode(c))
      .filter((p): p is ProvinceEntry => Boolean(p));
  }, [selectedCodes]);

  const filteredProvinces = useMemo(() => {
    let list = THAI_PROVINCES;
    if (Array.isArray(allowedProvinceCodes) && allowedProvinceCodes.length > 0) {
      const allowedSet = new Set(allowedProvinceCodes);
      list = list.filter((p) => allowedSet.has(p.code));
    }
    if (selectedRegionId !== 'all') {
      const reg = THAI_REGIONS.find((r) => r.id === selectedRegionId);
      if (reg) {
        const codes = new Set(reg.province_codes);
        list = list.filter((p) => codes.has(p.code));
      }
    }

    const q = searchText.trim().toLowerCase();
    if (!q) return list;

    return list.filter(
      (p) =>
        p.name_th.toLowerCase().includes(q) ||
        p.name_en.toLowerCase().includes(q) ||
        p.districts.some((d) => d.name_th.toLowerCase().includes(q))
    );
  }, [searchText, selectedRegionId, allowedProvinceCodes]);

  const handleSelect = (code: string) => {
    const isAlready = selectedCodes.includes(code);
    if (!isAlready && selectedCodes.length >= maxProvinces) {
      Alert.alert(
        `เลือกได้สูงสุด ${maxProvinces} จังหวัด`,
        'แอดมิน 1 คนดูแลข้ามจังหวัดได้สูงสุดไม่เกิน 2 จังหวัด กรุณาแตะยกเลิกจังหวัดเดิมก่อนเลือกจังหวัดใหม่'
      );
      return;
    }
    onToggleProvince(code);
  };

  const triggerLabel = useMemo(() => {
    if (selectedProvinces.length === 0) {
      return 'แตะเพื่อเลือกจังหวัดที่รับผิดชอบ...';
    }
    return selectedProvinces.map((p) => `จ.${p.name_th}`).join(' • ');
  }, [selectedProvinces]);

  return (
    <View style={styles.container}>
      {/* Label and Count */}
      <View style={styles.labelRow}>
        <Text style={styles.label}>{label}</Text>
        <View style={styles.countBadge}>
          <Text style={styles.countBadgeText}>
            {selectedCodes.length}/{maxProvinces} จังหวัด
          </Text>
        </View>
      </View>

      {/* Dropdown Trigger Box */}
      <TouchableOpacity
        style={[styles.triggerBox, inlineMode && modalVisible && { borderColor: '#0F172A' }]}
        onPress={() => {
          if (inlineMode) {
            setModalVisible((prev) => !prev);
          } else {
            setModalVisible(true);
          }
        }}
        activeOpacity={0.8}
      >
        <View style={styles.triggerLeft}>
          <Text style={styles.triggerIcon}>📍</Text>
          <Text
            style={[
              styles.triggerText,
              selectedCodes.length === 0 && styles.triggerTextPlaceholder,
            ]}
            numberOfLines={1}
          >
            {triggerLabel}
          </Text>
        </View>
        <View style={styles.chevronBox}>
          <Text style={styles.chevron}>{inlineMode && modalVisible ? '▴' : '▾'}</Text>
        </View>
      </TouchableOpacity>

      {/* Selected Province Pills */}
      {selectedProvinces.length > 0 && (
        <View style={styles.pillsRow}>
          {selectedProvinces.map((p) => (
            <View key={p.code} style={styles.selectedPill}>
              <Text style={styles.selectedPillText}>จ.{p.name_th} ({p.districts.length} อำเภอ)</Text>
              <TouchableOpacity
                onPress={() => onToggleProvince(p.code)}
                style={styles.pillRemoveBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <TabIcon name="close" size={12} color="#854D0E" />
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}

      {/* Inline Dropdown Panel (Modal-safe on iOS when already inside a parent Modal) */}
      {inlineMode && modalVisible && (
        <View style={{ marginTop: 8, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 14, overflow: 'hidden' }}>
          <View style={[styles.searchWrap, { marginHorizontal: 10, marginTop: 10 }]}>
            <TabIcon name="search" size={15} color="#94A3B8" />
            <TextInput
              style={styles.searchInput}
              value={searchText}
              onChangeText={setSearchText}
              placeholder="ค้นหาชื่อจังหวัด หรืออำเภอ..."
              placeholderTextColor="#94A3B8"
            />
            {searchText.length > 0 && (
              <TouchableOpacity onPress={() => setSearchText('')} style={styles.clearBtn}>
                <TabIcon name="close" size={13} color="#64748B" />
              </TouchableOpacity>
            )}
          </View>
          <View style={[styles.regionScrollWrap, { paddingHorizontal: 10 }]}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.regionChipsContainer}>
              <TouchableOpacity
                style={[styles.regionChip, selectedRegionId === 'all' && styles.regionChipActive]}
                onPress={() => setSelectedRegionId('all')}
              >
                <Text style={[styles.regionChipText, selectedRegionId === 'all' && styles.regionChipTextActive]}>
                  🌐 ทั้งหมด (77 จ.)
                </Text>
              </TouchableOpacity>
              {THAI_REGIONS.map((reg) => {
                const isActive = selectedRegionId === reg.id;
                return (
                  <TouchableOpacity
                    key={`inline-reg-${reg.id}`}
                    style={[styles.regionChip, isActive && styles.regionChipActive]}
                    onPress={() => setSelectedRegionId(reg.id)}
                  >
                    <Text style={[styles.regionChipText, isActive && styles.regionChipTextActive]}>
                      {reg.icon} {reg.name_th.split(' ')[0]} ({reg.province_codes.length})
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
          <ScrollView
            style={[styles.optionsList, { maxHeight: 220, paddingHorizontal: 10 }]}
            showsVerticalScrollIndicator={true}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {filteredProvinces.map((prov) => {
              const isSelected = selectedCodes.includes(prov.code);
              const reg = THAI_REGIONS.find((r) => r.id === prov.region_id);
              const isLaunchProv = prov.code === '46' || prov.code === '41';
              return (
                <TouchableOpacity
                  key={`inline-prov-${prov.code}`}
                  style={[styles.optionRow, isSelected && styles.optionRowActive]}
                  onPress={() => handleSelect(prov.code)}
                  activeOpacity={0.75}
                >
                  <View style={styles.optionLeft}>
                    <Text style={styles.optionIcon}>{reg?.icon || '📍'}</Text>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={[styles.optionText, isSelected && styles.optionTextActive]}>
                          จ.{prov.name_th}
                        </Text>
                        {isLaunchProv && (
                          <View style={styles.launchTag}>
                            <Text style={styles.launchTagText}>พื้นที่เริ่มต้น</Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.optionSubText}>
                        {prov.name_en} • {prov.districts.length} อำเภอ
                      </Text>
                    </View>
                  </View>
                  <View style={[styles.checkbox, isSelected && styles.checkboxActive]}>
                    {isSelected ? <TabIcon name="check" size={13} color="#FFFFFF" /> : null}
                  </View>
                </TouchableOpacity>
              );
            })}
            {filteredProvinces.length === 0 && (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>ไม่พบจังหวัดที่ตรงกับการค้นหา</Text>
              </View>
            )}
          </ScrollView>
          <View style={[styles.modalFooter, { paddingVertical: 8, paddingHorizontal: 10 }]}>
            <TouchableOpacity style={styles.doneBtn} onPress={() => setModalVisible(false)} activeOpacity={0.8}>
              <Text style={styles.doneBtnText}>
                เสร็จสิ้น (เลือกแล้ว {selectedCodes.length}/{maxProvinces} จังหวัด)
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Modal Dropdown */}
      {!inlineMode && (
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setModalVisible(false)}
          />
          <View style={[styles.modalCard, { maxHeight: modalCardMaxHeight }]}>
            {/* Header */}
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>เลือกจังหวัดที่ดูแล</Text>
                <Text style={styles.modalSub}>
                  เลือกได้สูงสุด {maxProvinces} จังหวัด (เลือกแล้ว {selectedCodes.length}/{maxProvinces})
                </Text>
              </View>
              <TouchableOpacity
                style={styles.closeBtn}
                onPress={() => setModalVisible(false)}
                activeOpacity={0.7}
              >
                <TabIcon name="close" size={16} color="#64748B" />
              </TouchableOpacity>
            </View>

            {/* Search Box */}
            <View style={styles.searchWrap}>
              <TabIcon name="search" size={15} color="#94A3B8" />
              <TextInput
                style={styles.searchInput}
                value={searchText}
                onChangeText={setSearchText}
                placeholder="ค้นหาชื่อจังหวัด หรืออำเภอ..."
                placeholderTextColor="#94A3B8"
              />
              {searchText.length > 0 && (
                <TouchableOpacity onPress={() => setSearchText('')} style={styles.clearBtn}>
                  <TabIcon name="close" size={13} color="#64748B" />
                </TouchableOpacity>
              )}
            </View>

            {/* Region Filter Chips */}
            <View style={styles.regionScrollWrap}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.regionChipsContainer}>
                <TouchableOpacity
                  style={[styles.regionChip, selectedRegionId === 'all' && styles.regionChipActive]}
                  onPress={() => setSelectedRegionId('all')}
                >
                  <Text style={[styles.regionChipText, selectedRegionId === 'all' && styles.regionChipTextActive]}>
                    🌐 ทั้งหมด (77 จ.)
                  </Text>
                </TouchableOpacity>
                {THAI_REGIONS.map((reg) => {
                  const isActive = selectedRegionId === reg.id;
                  return (
                    <TouchableOpacity
                      key={reg.id}
                      style={[styles.regionChip, isActive && styles.regionChipActive]}
                      onPress={() => setSelectedRegionId(reg.id)}
                    >
                      <Text style={[styles.regionChipText, isActive && styles.regionChipTextActive]}>
                        {reg.icon} {reg.name_th.split(' ')[0]} ({reg.province_codes.length})
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            {/* Province List */}
            <ScrollView
              style={[styles.optionsList, { maxHeight: listMaxHeight }]}
              showsVerticalScrollIndicator={true}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
            >
              {filteredProvinces.map((prov) => {
                const isSelected = selectedCodes.includes(prov.code);
                const reg = THAI_REGIONS.find((r) => r.id === prov.region_id);
                const isLaunchProv = prov.code === '46' || prov.code === '41';

                return (
                  <TouchableOpacity
                    key={prov.code}
                    style={[styles.optionRow, isSelected && styles.optionRowActive]}
                    onPress={() => handleSelect(prov.code)}
                    activeOpacity={0.75}
                  >
                    <View style={styles.optionLeft}>
                      <Text style={styles.optionIcon}>{reg?.icon || '📍'}</Text>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Text style={[styles.optionText, isSelected && styles.optionTextActive]}>
                            จ.{prov.name_th}
                          </Text>
                          {isLaunchProv && (
                            <View style={styles.launchTag}>
                              <Text style={styles.launchTagText}>พื้นที่เริ่มต้น</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.optionSubText}>
                          {prov.name_en} • {prov.districts.length} อำเภอ
                        </Text>
                      </View>
                    </View>

                    <View
                      style={[
                        styles.checkbox,
                        isSelected && styles.checkboxActive,
                      ]}
                    >
                      {isSelected ? (
                        <TabIcon name="check" size={13} color="#FFFFFF" />
                      ) : null}
                    </View>
                  </TouchableOpacity>
                );
              })}

              {filteredProvinces.length === 0 && (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyText}>ไม่พบจังหวัดที่ตรงกับการค้นหา</Text>
                </View>
              )}
            </ScrollView>

            {/* Footer */}
            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.doneBtn}
                onPress={() => setModalVisible(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.doneBtnText}>
                  เสร็จสิ้น (เลือกแล้ว {selectedCodes.length}/{maxProvinces} จังหวัด)
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      )}
    </View>
  );
}

// ==========================================
// 2. DISTRICT MULTI-SELECT DROPDOWN
// ==========================================

interface DistrictSelectProps {
  provinceCode: string;
  selectedDistrictCodes: string[];
  allowedDistrictCodes?: string[];
  onToggleDistrict: (code: string) => void;
  onSetDistrictsForProvince: (provinceCode: string, nextCodes: string[]) => void;
  inlineMode?: boolean;
}

export function DistrictMultiSelectDropdown({
  provinceCode,
  selectedDistrictCodes,
  allowedDistrictCodes,
  onToggleDistrict,
  onSetDistrictsForProvince,
  inlineMode = false,
}: DistrictSelectProps) {
  const { height: winHeight } = useWindowDimensions();
  const modalCardMaxHeight = Math.max(380, Math.round(winHeight * 0.82));
  const listMaxHeight = Math.max(220, Math.round(winHeight * 0.48));
  const [modalVisible, setModalVisible] = useState(false);
  const [searchText, setSearchText] = useState('');

  const province = useMemo(() => getProvinceByCode(provinceCode), [provinceCode]);
  if (!province) return null;

  const provinceDistrictCodes = useMemo(
    () => new Set(province.districts.map((d) => d.code)),
    [province]
  );

  const selectedInThisProvince = useMemo(() => {
    return selectedDistrictCodes.filter((c) => provinceDistrictCodes.has(c));
  }, [selectedDistrictCodes, provinceDistrictCodes]);

  const availableDistricts = useMemo(() => {
    if (Array.isArray(allowedDistrictCodes) && allowedDistrictCodes.length > 0) {
      const allowedSet = new Set(allowedDistrictCodes);
      return province.districts.filter((d) => allowedSet.has(d.code));
    }
    return province.districts;
  }, [province, allowedDistrictCodes]);

  const filteredDistricts = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return availableDistricts;
    return availableDistricts.filter(
      (d) =>
        d.name_th.toLowerCase().includes(q) ||
        (d.name_en && d.name_en.toLowerCase().includes(q)) ||
        d.aliases.some((al) => al.toLowerCase().includes(q))
    );
  }, [availableDistricts, searchText]);

  const handleSelectAll = () => {
    const allCodes = availableDistricts.map((d) => d.code);
    onSetDistrictsForProvince(provinceCode, allCodes);
  };

  const handleClearAll = () => {
    onSetDistrictsForProvince(provinceCode, []);
  };

  const triggerLabel = useMemo(() => {
    if (selectedInThisProvince.length === 0) {
      return `แตะเพื่อเลือกอำเภอใน จ.${province.name_th}...`;
    }
    if (selectedInThisProvince.length === province.districts.length) {
      return `ทุกอำเภอใน จ.${province.name_th} (${province.districts.length} อำเภอ)`;
    }
    const sampleNames = selectedInThisProvince
      .slice(0, 2)
      .map((c) => province.districts.find((d) => d.code === c)?.name_th)
      .filter(Boolean);
    const more =
      selectedInThisProvince.length > 2 ? ` และอีก ${selectedInThisProvince.length - 2} อำเภอ` : '';
    return `อ.${sampleNames.join(', อ.')}${more}`;
  }, [selectedInThisProvince, province]);

  return (
    <View style={styles.container}>
      {/* Label and Count */}
      <View style={styles.labelRow}>
        <Text style={styles.label}>อำเภอใน จ.{province.name_th}</Text>
        <View style={styles.countBadge}>
          <Text style={styles.countBadgeText}>
            เลือกแล้ว {selectedInThisProvince.length}/{province.districts.length} อำเภอ
          </Text>
        </View>
      </View>

      {/* Trigger Box */}
      <TouchableOpacity
        style={[styles.triggerBox, inlineMode && modalVisible && { borderColor: '#0F172A' }]}
        onPress={() => {
          if (inlineMode) {
            setModalVisible((prev) => !prev);
          } else {
            setModalVisible(true);
          }
        }}
        activeOpacity={0.8}
      >
        <View style={styles.triggerLeft}>
          <Text style={styles.triggerIcon}>🏢</Text>
          <Text
            style={[
              styles.triggerText,
              selectedInThisProvince.length === 0 && styles.triggerTextPlaceholder,
            ]}
            numberOfLines={1}
          >
            {triggerLabel}
          </Text>
        </View>
        <View style={styles.chevronBox}>
          <Text style={styles.chevron}>{inlineMode && modalVisible ? '▴' : '▾'}</Text>
        </View>
      </TouchableOpacity>

      {/* Selected District Pills */}
      {selectedInThisProvince.length > 0 && (
        <View style={styles.pillsRow}>
          {selectedInThisProvince.map((dCode) => {
            const dist = province.districts.find((d) => d.code === dCode);
            if (!dist) return null;
            const isLaunchDist =
              dist.code === '4611' || dist.code === '4109' || typeof dist.linked_zone_id === 'number';

            return (
              <View
                key={dist.code}
                style={[styles.selectedPill, isLaunchDist && styles.selectedLaunchPill]}
              >
                <Text
                  style={[
                    styles.selectedPillText,
                    isLaunchDist && styles.selectedLaunchPillText,
                  ]}
                >
                  {isLaunchDist ? '⭐ ' : ''}อ.{dist.name_th}
                </Text>
                <TouchableOpacity
                  onPress={() => onToggleDistrict(dist.code)}
                  style={styles.pillRemoveBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <TabIcon
                    name="close"
                    size={12}
                    color={isLaunchDist ? '#B45309' : '#854D0E'}
                  />
                </TouchableOpacity>
              </View>
            );
          })}
        </View>
      )}

      {/* Inline District Dropdown Panel (Modal-safe on iOS when already inside a parent Modal) */}
      {inlineMode && modalVisible && (
        <View style={{ marginTop: 8, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 14, overflow: 'hidden' }}>
          <View style={[styles.searchWrap, { marginHorizontal: 10, marginTop: 10 }]}>
            <TabIcon name="search" size={15} color="#94A3B8" />
            <TextInput
              style={styles.searchInput}
              value={searchText}
              onChangeText={setSearchText}
              placeholder={`ค้นหาอำเภอใน จ.${province.name_th}...`}
              placeholderTextColor="#94A3B8"
            />
            {searchText.length > 0 && (
              <TouchableOpacity onPress={() => setSearchText('')} style={styles.clearBtn}>
                <TabIcon name="close" size={13} color="#64748B" />
              </TouchableOpacity>
            )}
          </View>
          <View style={[styles.quickActionBar, { paddingHorizontal: 10 }]}>
            <TouchableOpacity style={styles.quickActionBtn} onPress={handleSelectAll} activeOpacity={0.7}>
              <TabIcon name="check" size={13} color="#0284C7" />
              <Text style={styles.quickActionBtnText}>เลือกทุกอำเภอ ({province.districts.length})</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.quickActionBtn, styles.quickActionBtnClear]} onPress={handleClearAll} activeOpacity={0.7}>
              <TabIcon name="close" size={13} color="#DC2626" />
              <Text style={[styles.quickActionBtnText, { color: '#DC2626' }]}>ล้างที่เลือก</Text>
            </TouchableOpacity>
          </View>
          <ScrollView
            style={[styles.optionsList, { maxHeight: 220, paddingHorizontal: 10 }]}
            showsVerticalScrollIndicator={true}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {filteredDistricts.map((dist) => {
              const isSelected = selectedDistrictCodes.includes(dist.code);
              const isLaunchDist =
                dist.code === '4611' || dist.code === '4109' || typeof dist.linked_zone_id === 'number';
              return (
                <TouchableOpacity
                  key={`inline-dist-${dist.code}`}
                  style={[styles.optionRow, isSelected && styles.optionRowActive]}
                  onPress={() => onToggleDistrict(dist.code)}
                  activeOpacity={0.75}
                >
                  <View style={styles.optionLeft}>
                    <Text style={styles.optionIcon}>{isLaunchDist ? '⭐' : '🏢'}</Text>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={[styles.optionText, isSelected && styles.optionTextActive]}>
                          อ.{dist.name_th}
                        </Text>
                        {isLaunchDist && (
                          <View style={styles.launchTag}>
                            <Text style={styles.launchTagText}>
                              พื้นที่หลัก {dist.linked_zone_id ? `#${dist.linked_zone_id}` : ''}
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.optionSubText}>
                        {dist.name_en || ''} • รหัส: {dist.code}
                      </Text>
                    </View>
                  </View>
                  <View style={[styles.checkbox, isSelected && styles.checkboxActive]}>
                    {isSelected ? <TabIcon name="check" size={13} color="#FFFFFF" /> : null}
                  </View>
                </TouchableOpacity>
              );
            })}
            {filteredDistricts.length === 0 && (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>ไม่พบอำเภอที่ตรงกับการค้นหา</Text>
              </View>
            )}
          </ScrollView>
          <View style={[styles.modalFooter, { paddingVertical: 8, paddingHorizontal: 10 }]}>
            <TouchableOpacity style={styles.doneBtn} onPress={() => setModalVisible(false)} activeOpacity={0.8}>
              <Text style={styles.doneBtnText}>
                เสร็จสิ้น (เลือกแล้ว {selectedInThisProvince.length} อำเภอ)
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* District Modal */}
      {!inlineMode && (
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setModalVisible(false)}
          />
          <View style={[styles.modalCard, { maxHeight: modalCardMaxHeight }]}>
            {/* Header */}
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>เลือกอำเภอใน จ.{province.name_th}</Text>
                <Text style={styles.modalSub}>
                  เลือกแล้ว {selectedInThisProvince.length} จากทั้งหมด {province.districts.length} อำเภอ
                </Text>
              </View>
              <TouchableOpacity
                style={styles.closeBtn}
                onPress={() => setModalVisible(false)}
                activeOpacity={0.7}
              >
                <TabIcon name="close" size={16} color="#64748B" />
              </TouchableOpacity>
            </View>

            {/* Search Box */}
            <View style={styles.searchWrap}>
              <TabIcon name="search" size={15} color="#94A3B8" />
              <TextInput
                style={styles.searchInput}
                value={searchText}
                onChangeText={setSearchText}
                placeholder={`ค้นหาอำเภอใน จ.${province.name_th}...`}
                placeholderTextColor="#94A3B8"
              />
              {searchText.length > 0 && (
                <TouchableOpacity onPress={() => setSearchText('')} style={styles.clearBtn}>
                  <TabIcon name="close" size={13} color="#64748B" />
                </TouchableOpacity>
              )}
            </View>

            {/* Quick Action Buttons */}
            <View style={styles.quickActionBar}>
              <TouchableOpacity
                style={styles.quickActionBtn}
                onPress={handleSelectAll}
                activeOpacity={0.7}
              >
                <TabIcon name="check" size={13} color="#0284C7" />
                <Text style={styles.quickActionBtnText}>
                  เลือกทุกอำเภอ ({province.districts.length})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.quickActionBtn, styles.quickActionBtnClear]}
                onPress={handleClearAll}
                activeOpacity={0.7}
              >
                <TabIcon name="close" size={13} color="#DC2626" />
                <Text style={[styles.quickActionBtnText, { color: '#DC2626' }]}>
                  ล้างที่เลือก
                </Text>
              </TouchableOpacity>
            </View>

            {/* Districts List */}
            <ScrollView
              style={[styles.optionsList, { maxHeight: listMaxHeight }]}
              showsVerticalScrollIndicator={true}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
            >
              {filteredDistricts.map((dist) => {
                const isSelected = selectedDistrictCodes.includes(dist.code);
                const isLaunchDist =
                  dist.code === '4611' || dist.code === '4109' || typeof dist.linked_zone_id === 'number';

                return (
                  <TouchableOpacity
                    key={dist.code}
                    style={[styles.optionRow, isSelected && styles.optionRowActive]}
                    onPress={() => onToggleDistrict(dist.code)}
                    activeOpacity={0.75}
                  >
                    <View style={styles.optionLeft}>
                      <Text style={styles.optionIcon}>{isLaunchDist ? '⭐' : '🏢'}</Text>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Text style={[styles.optionText, isSelected && styles.optionTextActive]}>
                            อ.{dist.name_th}
                          </Text>
                          {isLaunchDist && (
                            <View style={styles.launchTag}>
                              <Text style={styles.launchTagText}>
                                พื้นที่หลัก {dist.linked_zone_id ? `#${dist.linked_zone_id}` : ''}
                              </Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.optionSubText}>
                          {dist.name_en || ''} • รหัส: {dist.code}
                        </Text>
                      </View>
                    </View>

                    <View
                      style={[
                        styles.checkbox,
                        isSelected && styles.checkboxActive,
                      ]}
                    >
                      {isSelected ? (
                        <TabIcon name="check" size={13} color="#FFFFFF" />
                      ) : null}
                    </View>
                  </TouchableOpacity>
                );
              })}

              {filteredDistricts.length === 0 && (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyText}>ไม่พบอำเภอที่ตรงกับการค้นหา</Text>
                </View>
              )}
            </ScrollView>

            {/* Footer */}
            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.doneBtn}
                onPress={() => setModalVisible(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.doneBtnText}>
                  เสร็จสิ้น (เลือกแล้ว {selectedInThisProvince.length} อำเภอ)
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      )}
    </View>
  );
}

// ==========================================
// STYLES
// ==========================================

const styles = StyleSheet.create({
  container: {
    width: '100%',
    marginBottom: 8,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
  },
  countBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    backgroundColor: '#FEF9C3',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FDE047',
  },
  countBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#854D0E',
  },
  triggerBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    shadowColor: '#000000',
    shadowOpacity: 0.03,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  triggerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    marginRight: 8,
  },
  triggerIcon: {
    fontSize: 16,
  },
  triggerText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    flexShrink: 1,
  },
  triggerTextPlaceholder: {
    color: '#94A3B8',
    fontWeight: '500',
  },
  chevronBox: {
    paddingLeft: 4,
  },
  chevron: {
    fontSize: 14,
    fontWeight: '800',
    color: '#64748B',
  },
  pillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  selectedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  selectedLaunchPill: {
    backgroundColor: '#FEF3C7',
    borderColor: '#F59E0B',
  },
  selectedPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#854D0E',
  },
  selectedLaunchPillText: {
    color: '#B45309',
  },
  pillRemoveBtn: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: 'rgba(0,0,0,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '80%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    shadowColor: '#000000',
    shadowOpacity: 0.25,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#F8FAFC',
  },
  modalTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  modalSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: '#0F172A',
    padding: 0,
  },
  clearBtn: {
    padding: 4,
  },
  regionScrollWrap: {
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  regionChipsContainer: {
    gap: 6,
    paddingVertical: 2,
  },
  regionChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  regionChipActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#EAB308',
  },
  regionChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  regionChipTextActive: {
    color: '#854D0E',
    fontWeight: '800',
  },
  quickActionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 8,
  },
  quickActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  quickActionBtnClear: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  quickActionBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0369A1',
  },
  optionsList: {
    flexGrow: 0,
    flexShrink: 1,
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
    marginBottom: 6,
  },
  optionRowActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  optionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  optionIcon: {
    fontSize: 16,
  },
  optionText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
  },
  optionTextActive: {
    color: '#854D0E',
    fontWeight: '800',
  },
  optionSubText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  launchTag: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    backgroundColor: '#FEF3C7',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  launchTagText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#B45309',
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxActive: {
    backgroundColor: '#EAB308',
    borderColor: '#CA8A04',
  },
  emptyBox: {
    padding: 24,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 12,
    color: '#94A3B8',
  },
  modalFooter: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#F8FAFC',
  },
  doneBtn: {
    backgroundColor: '#F59E0B',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#000000',
  },
});
