import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  Modal,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  ScrollView,
  TextInput,
  Switch,
  ActivityIndicator,
  Alert,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { TabIcon } from './TabIcon';
import {
  THAI_REGIONS,
  THAI_PROVINCES,
  type ThaiRegionEntry,
  type ProvinceEntry,
  type DistrictEntry,
  getProvinceByCode,
  getDistrictByCode,
} from '../constants/thaiGeography';
import {
  OperationalZoneService,
  DEFAULT_UNLOCKED_ZONES,
  type UnlockedZoneConfig,
} from '../services/operationalZoneService';

interface Props {
  visible: boolean;
  onClose: () => void;
  onSaved?: (newConfig: UnlockedZoneConfig) => void;
}

export function ZoneUnlockModal({ visible, onClose, onSaved }: Props) {
  const { height: winHeight } = useWindowDimensions();
  const modalCardHeight = Math.max(420, Math.min(Math.round(winHeight * 0.88), 820));
  const [config, setConfig] = useState<UnlockedZoneConfig>(() =>
    OperationalZoneService.getCachedConfig()
  );
  const [selectedRegionId, setSelectedRegionId] = useState<string>('northeast');
  const [searchText, setSearchText] = useState<string>('');
  const [expandedProvinces, setExpandedProvinces] = useState<Record<string, boolean>>({
    '46': true, // Kalasin expanded by default
    '41': true, // Udon Thani expanded by default
  });
  const [saving, setSaving] = useState(false);
  const [saveSuccessNotice, setSaveSuccessNotice] = useState(false);

  useEffect(() => {
    if (visible) {
      OperationalZoneService.getConfig().then((cfg) => {
        setConfig(cfg);
      });
    }
  }, [visible]);

  const unlockedDistrictSet = useMemo(
    () => new Set(config.unlocked_districts),
    [config.unlocked_districts]
  );
  const unlockedProvinceSet = useMemo(
    () => new Set(config.unlocked_provinces),
    [config.unlocked_provinces]
  );
  const unlockedRegionSet = useMemo(
    () => new Set(config.unlocked_regions),
    [config.unlocked_regions]
  );

  // Region stats
  const regionStats = useMemo(() => {
    const stats: Record<string, { activeProvinces: number; activeDistricts: number }> = {};
    THAI_REGIONS.forEach((reg) => {
      let aP = 0;
      let aD = 0;
      reg.province_codes.forEach((pCode) => {
        const prov = getProvinceByCode(pCode);
        if (prov) {
          const hasProvActive =
            unlockedProvinceSet.has(pCode) ||
            prov.districts.some((d) => unlockedDistrictSet.has(d.code));
          if (hasProvActive) aP++;
          prov.districts.forEach((d) => {
            if (unlockedDistrictSet.has(d.code)) aD++;
          });
        }
      });
      stats[reg.id] = { activeProvinces: aP, activeDistricts: aD };
    });
    return stats;
  }, [unlockedDistrictSet, unlockedProvinceSet]);

  const toggleExpand = (provCode: string) => {
    setExpandedProvinces((prev) => ({
      ...prev,
      [provCode]: !prev[provCode],
    }));
  };

  const showSaveError = (err: any) => {
    const msg = err?.message || 'บันทึกโซนพื้นที่ลงคลาวด์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.alert(msg);
    } else {
      Alert.alert('บันทึกไม่สำเร็จ', msg);
    }
  };

  const handleToggleDistrict = async (districtCode: string) => {
    setSaving(true);
    try {
      const updated = await OperationalZoneService.toggleDistrict(districtCode, 'super_admin');
      setConfig(updated);
      triggerSuccessBadge();
      onSaved?.(updated);
    } catch (err) {
      showSaveError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleProvince = async (provinceCode: string, currentlyActive: boolean) => {
    setSaving(true);
    try {
      const updated = await OperationalZoneService.toggleProvince(
        provinceCode,
        !currentlyActive,
        'super_admin'
      );
      setConfig(updated);
      triggerSuccessBadge();
      onSaved?.(updated);
    } catch (err) {
      showSaveError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRegion = async (regionId: string, currentlyActive: boolean) => {
    setSaving(true);
    try {
      const updated = await OperationalZoneService.toggleRegion(
        regionId,
        !currentlyActive,
        'super_admin'
      );
      setConfig(updated);
      triggerSuccessBadge();
      onSaved?.(updated);
    } catch (err) {
      showSaveError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleResetToLaunchDefaults = async () => {
    const confirmReset = async () => {
      setSaving(true);
      try {
        const updated = await OperationalZoneService.saveConfig(() => ({
          ...DEFAULT_UNLOCKED_ZONES,
          updated_at: new Date().toISOString(),
          updated_by: 'super_admin_reset_defaults',
        }));
        setConfig(updated);
        triggerSuccessBadge();
        onSaved?.(updated);
      } catch (err) {
        showSaveError(err);
      } finally {
        setSaving(false);
      }
    };

    if (Platform.OS === 'web') {
      if (
        window.confirm(
          'ยืนยันการคืนค่าเริ่มต้นระบบ?\nจะเปิดเฉพาะ 2 อำเภอหลัก: อ.ท่าคันโท (กาฬสินธุ์) และ อ.ศรีธาตุ (อุดรธานี)'
        )
      ) {
        confirmReset();
      }
    } else {
      Alert.alert(
        'ยืนยันการคืนค่าเริ่มต้น',
        'จะเปิดเฉพาะ 2 อำเภอหลัก: อ.ท่าคันโท (กาฬสินธุ์) และ อ.ศรีธาตุ (อุดรธานี)',
        [
          { text: 'ยกเลิก', style: 'cancel' },
          { text: 'คืนค่าเริ่มต้น', style: 'destructive', onPress: confirmReset },
        ]
      );
    }
  };

  const triggerSuccessBadge = () => {
    setSaveSuccessNotice(true);
    setTimeout(() => {
      setSaveSuccessNotice(false);
    }, 2500);
  };

  // Provinces to render: either search results or selected region
  const searchResults = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return null;

    const matchedProvinces: { province: ProvinceEntry; matchedDistricts: DistrictEntry[] }[] = [];

    THAI_PROVINCES.forEach((p) => {
      const pNameMatch =
        p.name_th.toLowerCase().includes(q) || p.name_en.toLowerCase().includes(q);
      const matchedDist = p.districts.filter(
        (d) =>
          d.name_th.toLowerCase().includes(q) ||
          d.aliases.some((al) => al.toLowerCase().includes(q))
      );

      if (pNameMatch || matchedDist.length > 0) {
        matchedProvinces.push({
          province: p,
          matchedDistricts: pNameMatch ? p.districts : matchedDist,
        });
      }
    });

    return matchedProvinces;
  }, [searchText]);

  const currentRegion = useMemo(
    () => THAI_REGIONS.find((r) => r.id === selectedRegionId) || THAI_REGIONS[0],
    [selectedRegionId]
  );

  const regionProvinces = useMemo(() => {
    const pCodes = new Set(currentRegion.province_codes);
    return THAI_PROVINCES.filter((p) => pCodes.has(p.code));
  }, [currentRegion]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.card, { height: modalCardHeight }]}>
          {/* Header */}
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <View style={styles.titleRow}>
                <View style={styles.goldBadge}>
                  <Text style={styles.goldBadgeText}>Super Admin Only</Text>
                </View>
                {saveSuccessNotice && (
                  <View style={styles.savedNoticeBadge}>
                    <Text style={styles.savedNoticeText}>✓ บันทึกการเปลี่ยนแปลงแล้ว</Text>
                  </View>
                )}
              </View>
              <Text style={styles.title}>🔓 ปลดล็อกพื้นที่บริการ (Operational Zones)</Text>
              <Text style={styles.subtitle}>
                เปิด-ปิดการให้บริการระดับ ภาค, จังหวัด, และอำเภอ
                เฉพาะโซนที่เปิดบริการแล้วเท่านั้นที่จะแสดงในระบบและให้ลูกค้าสั่งงานได้
              </Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.7}>
              <TabIcon name="close" size={18} color="#0F172A" />
            </TouchableOpacity>
          </View>

          {/* Current Launch Stats Bar */}
          <View style={styles.statsBar}>
            <View style={styles.statsLeft}>
              <Text style={styles.statsLabel}>🟢 โซนที่เปิดให้บริการจริงขณะนี้:</Text>
              <Text style={styles.statsValue}>
                {config.unlocked_districts.length} อำเภอ • {config.unlocked_provinces.length} จังหวัด
                ({config.unlocked_regions.length} ภาค)
              </Text>
            </View>
            <TouchableOpacity
              style={styles.resetDefaultsBtn}
              onPress={handleResetToLaunchDefaults}
              disabled={saving}
              activeOpacity={0.8}
            >
              <Text style={styles.resetDefaultsBtnText}>↺ คืนค่า 2 อำเภอเริ่มต้น</Text>
            </TouchableOpacity>
          </View>

          {/* Search Box */}
          <View style={styles.searchBox}>
            <TabIcon name="search" size={16} color="#64748B" />
            <TextInput
              style={styles.searchInput}
              value={searchText}
              onChangeText={setSearchText}
              placeholder="ค้นหาชื่อจังหวัด หรือ อำเภอ (เช่น ท่าคันโท, ศรีธาตุ, กาฬสินธุ์, ขอนแก่น)..."
              placeholderTextColor="#94A3B8"
            />
            {searchText.length > 0 && (
              <TouchableOpacity onPress={() => setSearchText('')} style={styles.clearSearchBtn}>
                <TabIcon name="close" size={14} color="#64748B" />
              </TouchableOpacity>
            )}
          </View>

          {/* Search Mode or Region Tabs */}
          {searchResults ? (
            <View style={styles.searchHeaderRow}>
              <Text style={styles.searchHeaderTitle}>
                ผลการค้นหา: พบ {searchResults.length} จังหวัดที่ตรงกับ "{searchText}"
              </Text>
              <TouchableOpacity onPress={() => setSearchText('')}>
                <Text style={styles.cancelSearchText}>ล้างการค้นหา</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.regionTabsScroll}
              contentContainerStyle={styles.regionTabsContent}
            >
              {THAI_REGIONS.map((reg) => {
                const isSelected = reg.id === selectedRegionId;
                const stats = regionStats[reg.id] || { activeProvinces: 0, activeDistricts: 0 };
                const hasActive = stats.activeDistricts > 0;
                return (
                  <TouchableOpacity
                    key={reg.id}
                    style={[styles.regionTab, isSelected && styles.regionTabActive]}
                    onPress={() => setSelectedRegionId(reg.id)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.regionTabIcon}>{reg.icon}</Text>
                    <Text
                      style={[styles.regionTabText, isSelected && styles.regionTabTextActive]}
                      numberOfLines={1}
                    >
                      {reg.name_th}
                    </Text>
                    {hasActive ? (
                      <View style={styles.regionActiveBadge}>
                        <Text style={styles.regionActiveBadgeText}>{stats.activeDistricts}</Text>
                      </View>
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}

          {/* Content Scroll View */}
          <ScrollView style={styles.scrollArea} showsVerticalScrollIndicator={false}>
            {saving && (
              <View style={styles.savingOverlay}>
                <ActivityIndicator size="small" color="#D97706" />
                <Text style={styles.savingText}>กำลังอัปเดตระบบ...</Text>
              </View>
            )}

            {searchResults ? (
              // SEARCH RESULTS VIEW
              searchResults.length === 0 ? (
                <View style={styles.emptySearchWrap}>
                  <Text style={styles.emptySearchText}>ไม่พบจังหวัดหรืออำเภอที่ค้นหา</Text>
                </View>
              ) : (
                searchResults.map(({ province, matchedDistricts }) => {
                  const isProvActive =
                    unlockedProvinceSet.has(province.code) ||
                    province.districts.some((d) => unlockedDistrictSet.has(d.code));
                  const isExpanded = expandedProvinces[province.code] ?? true;

                  return (
                    <View key={province.code} style={styles.provinceCard}>
                      <View style={styles.provinceHeaderRow}>
                        <TouchableOpacity
                          style={styles.provinceTitleWrap}
                          onPress={() => toggleExpand(province.code)}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.expandChevron}>{isExpanded ? '▾' : '▸'}</Text>
                          <View>
                            <Text style={styles.provinceName}>จ.{province.name_th}</Text>
                            <Text style={styles.provinceCode}>
                              รหัส: {province.code} • {province.districts.length} อำเภอ
                            </Text>
                          </View>
                        </TouchableOpacity>

                        <View style={styles.provinceActions}>
                          <View
                            style={[
                              styles.statusPill,
                              isProvActive ? styles.statusPillActive : styles.statusPillInactive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.statusPillText,
                                isProvActive
                                  ? styles.statusPillTextActive
                                  : styles.statusPillTextInactive,
                              ]}
                            >
                              {isProvActive ? '🟢 เปิดบริการ' : '🔒 ยังไม่เปิด'}
                            </Text>
                          </View>
                          <Switch
                            value={isProvActive}
                            onValueChange={() => handleToggleProvince(province.code, isProvActive)}
                            trackColor={{ false: '#E2E8F0', true: '#FDE68A' }}
                            thumbColor={isProvActive ? '#D97706' : '#94A3B8'}
                          />
                        </View>
                      </View>

                      {isExpanded && (
                        <View style={styles.districtsList}>
                          {matchedDistricts.map((dist) => {
                            const isDistActive = unlockedDistrictSet.has(dist.code);
                            return (
                              <View key={dist.code} style={styles.districtRow}>
                                <View style={{ flex: 1 }}>
                                  <Text
                                    style={[
                                      styles.districtName,
                                      isDistActive && styles.districtNameActive,
                                    ]}
                                  >
                                    อ.{dist.name_th}
                                  </Text>
                                  <Text style={styles.districtMeta}>รหัสอำเภอ: {dist.code}</Text>
                                </View>
                                <View style={styles.districtToggleWrap}>
                                  <Text
                                    style={[
                                      styles.districtStatusText,
                                      isDistActive
                                        ? styles.districtStatusActive
                                        : styles.districtStatusInactive,
                                    ]}
                                  >
                                    {isDistActive ? 'เปิดบริการแล้ว' : 'ปิด'}
                                  </Text>
                                  <Switch
                                    value={isDistActive}
                                    onValueChange={() => handleToggleDistrict(dist.code)}
                                    trackColor={{ false: '#CBD5E1', true: '#86EFAC' }}
                                    thumbColor={isDistActive ? '#16A34A' : '#94A3B8'}
                                  />
                                </View>
                              </View>
                            );
                          })}
                        </View>
                      )}
                    </View>
                  );
                })
              )
            ) : (
              // REGION VIEW
              <>
                {/* Region Master Toggle */}
                <View style={styles.regionMasterBanner}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.regionMasterTitle}>
                      {currentRegion.icon} {currentRegion.name_th}
                    </Text>
                    <Text style={styles.regionMasterSub}>
                      มีทั้งหมด {currentRegion.province_codes.length} จังหวัด
                    </Text>
                  </View>
                  <View style={styles.regionMasterToggle}>
                    <Text style={styles.regionMasterToggleLabel}>
                      {unlockedRegionSet.has(currentRegion.id)
                        ? '🟢 ภาคนี้เปิดบริการอยู่'
                        : '🔒 ปิดทั้งภาค'}
                    </Text>
                    <Switch
                      value={unlockedRegionSet.has(currentRegion.id)}
                      onValueChange={() =>
                        handleToggleRegion(
                          currentRegion.id,
                          unlockedRegionSet.has(currentRegion.id)
                        )
                      }
                      trackColor={{ false: '#E2E8F0', true: '#FDE68A' }}
                      thumbColor={
                        unlockedRegionSet.has(currentRegion.id) ? '#D97706' : '#94A3B8'
                      }
                    />
                  </View>
                </View>

                {/* Provinces List */}
                {regionProvinces.map((prov) => {
                  const isProvActive =
                    unlockedProvinceSet.has(prov.code) ||
                    prov.districts.some((d) => unlockedDistrictSet.has(d.code));
                  const isExpanded = expandedProvinces[prov.code] ?? (prov.code === '46' || prov.code === '41');
                  const activeDistCount = prov.districts.filter((d) =>
                    unlockedDistrictSet.has(d.code)
                  ).length;

                  return (
                    <View
                      key={prov.code}
                      style={[styles.provinceCard, isProvActive && styles.provinceCardActive]}
                    >
                      <View style={styles.provinceHeaderRow}>
                        <TouchableOpacity
                          style={styles.provinceTitleWrap}
                          onPress={() => toggleExpand(prov.code)}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.expandChevron}>{isExpanded ? '▾' : '▸'}</Text>
                          <View>
                            <View style={styles.provTitleBadgeRow}>
                              <Text
                                style={[
                                  styles.provinceName,
                                  isProvActive && styles.provinceNameActive,
                                ]}
                              >
                                จ.{prov.name_th}
                              </Text>
                              {activeDistCount > 0 && (
                                <View style={styles.activeDistCountBadge}>
                                  <Text style={styles.activeDistCountText}>
                                    เปิด {activeDistCount}/{prov.districts.length} อำเภอ
                                  </Text>
                                </View>
                              )}
                            </View>
                            <Text style={styles.provinceCode}>
                              {prov.name_en} • รหัส: {prov.code}
                            </Text>
                          </View>
                        </TouchableOpacity>

                        <View style={styles.provinceActions}>
                          <TouchableOpacity
                            style={[
                              styles.statusPill,
                              isProvActive ? styles.statusPillActive : styles.statusPillInactive,
                            ]}
                            onPress={() => handleToggleProvince(prov.code, isProvActive)}
                            activeOpacity={0.8}
                          >
                            <Text
                              style={[
                                styles.statusPillText,
                                isProvActive
                                  ? styles.statusPillTextActive
                                  : styles.statusPillTextInactive,
                              ]}
                            >
                              {isProvActive ? '🟢 เปิดทั้งจังหวัด' : '🔒 ปิดทั้งจังหวัด'}
                            </Text>
                          </TouchableOpacity>
                          <Switch
                            value={isProvActive}
                            onValueChange={() => handleToggleProvince(prov.code, isProvActive)}
                            trackColor={{ false: '#E2E8F0', true: '#FDE68A' }}
                            thumbColor={isProvActive ? '#D97706' : '#94A3B8'}
                          />
                        </View>
                      </View>

                      {isExpanded && (
                        <View style={styles.districtsList}>
                          <Text style={styles.districtsListTitle}>รายชื่ออำเภอใน จ.{prov.name_th}:</Text>
                          {prov.districts.map((dist) => {
                            const isDistActive = unlockedDistrictSet.has(dist.code);
                            const isLaunchDistrict =
                              dist.code === '4611' ||
                              dist.code === '4109' ||
                              dist.code === '4610' ||
                              dist.code === '4119' ||
                              typeof dist.linked_zone_id === 'number';

                            return (
                              <View
                                key={dist.code}
                                style={[
                                  styles.districtRow,
                                  isDistActive && styles.districtRowActive,
                                ]}
                              >
                                <View style={{ flex: 1 }}>
                                  <View style={styles.districtNameRow}>
                                    <Text
                                      style={[
                                        styles.districtName,
                                        isDistActive && styles.districtNameActive,
                                      ]}
                                    >
                                      อ.{dist.name_th}
                                    </Text>
                                    {isLaunchDistrict && (
                                      <View style={styles.launchDistrictBadge}>
                                        <Text style={styles.launchDistrictBadgeText}>
                                          ⭐ พื้นที่หลักเริ่มต้น
                                        </Text>
                                      </View>
                                    )}
                                  </View>
                                  <Text style={styles.districtMeta}>
                                    รหัส: {dist.code}
                                    {dist.linked_zone_id ? ` • โซนระบบ #${dist.linked_zone_id}` : ''}
                                  </Text>
                                </View>

                                <View style={styles.districtToggleWrap}>
                                  <Text
                                    style={[
                                      styles.districtStatusText,
                                      isDistActive
                                        ? styles.districtStatusActive
                                        : styles.districtStatusInactive,
                                    ]}
                                  >
                                    {isDistActive ? 'เปิดบริการแล้ว' : 'ปิด'}
                                  </Text>
                                  <Switch
                                    value={isDistActive}
                                    onValueChange={() => handleToggleDistrict(dist.code)}
                                    trackColor={{ false: '#CBD5E1', true: '#86EFAC' }}
                                    thumbColor={isDistActive ? '#16A34A' : '#94A3B8'}
                                  />
                                </View>
                              </View>
                            );
                          })}
                        </View>
                      )}
                    </View>
                  );
                })}
              </>
            )}
          </ScrollView>

          {/* Footer */}
          <View style={styles.footer}>
            <View style={styles.footerNoteWrap}>
              <Text style={styles.footerNote}>
                💡 สั่งอาหาร / สั่งพ่วง / ส่งพัสดุ / ซัก-อบผ้า เปิดใช้ได้ทันทีในทุกอำเภอที่มีพาร์ทเนอร์ที่อนุมัติแล้ว
                ส่วนการเปิดใช้บริการเรียกรถ (Ride) / ชุมชน (Community) / SOS รายพื้นที่ ควบคุมที่เมนู "เปิด-ปิดฟีเจอร์" (SystemFeatureFlagsModal)
              </Text>
            </View>
            <TouchableOpacity style={styles.doneBtn} onPress={onClose} activeOpacity={0.85}>
              <Text style={styles.doneBtnText}>เสร็จสิ้น</Text>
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
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  card: {
    width: '100%',
    maxWidth: 820,
    height: '88%',
    maxHeight: '92%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#FFFBEB',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  goldBadge: {
    backgroundColor: '#F59E0B',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  goldBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  savedNoticeBadge: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  savedNoticeText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '700',
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 12,
    color: '#64748B',
    lineHeight: 18,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 12,
  },
  statsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  statsLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  statsLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  statsValue: {
    fontSize: 12,
    fontWeight: '600',
    color: '#15803D',
  },
  resetDefaultsBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  resetDefaultsBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#B91C1C',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    marginHorizontal: 20,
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
  clearSearchBtn: {
    padding: 4,
  },
  searchHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 8,
    backgroundColor: '#FEF3C7',
  },
  searchHeaderTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
  },
  cancelSearchText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B45309',
    textDecorationLine: 'underline',
  },
  regionTabsScroll: {
    height: 46,
    maxHeight: 46,
    flexGrow: 0,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  regionTabsContent: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    gap: 8,
  },
  regionTab: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    gap: 6,
  },
  regionTabActive: {
    backgroundColor: '#F59E0B',
  },
  regionTabIcon: {
    fontSize: 13,
  },
  regionTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  regionTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  regionActiveBadge: {
    backgroundColor: '#16A34A',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 10,
  },
  regionActiveBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  scrollArea: {
    flex: 1,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  savingOverlay: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FEF3C7',
    padding: 6,
    borderRadius: 6,
    gap: 8,
    marginBottom: 8,
  },
  savingText: {
    fontSize: 11,
    color: '#92400E',
    fontWeight: '600',
  },
  emptySearchWrap: {
    padding: 40,
    alignItems: 'center',
  },
  emptySearchText: {
    fontSize: 13,
    color: '#94A3B8',
  },
  regionMasterBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FEF9C3',
    padding: 12,
    borderRadius: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#FDE047',
  },
  regionMasterTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#854D0E',
  },
  regionMasterSub: {
    fontSize: 11,
    color: '#A16207',
    marginTop: 2,
  },
  regionMasterToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  regionMasterToggleLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#854D0E',
  },
  provinceCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    marginBottom: 10,
    overflow: 'hidden',
  },
  provinceCardActive: {
    borderColor: '#FCD34D',
    backgroundColor: '#FFFEFA',
  },
  provinceHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
  },
  provinceTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 8,
  },
  expandChevron: {
    fontSize: 14,
    color: '#64748B',
    fontWeight: '800',
    width: 14,
  },
  provTitleBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  provinceName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  provinceNameActive: {
    color: '#B45309',
  },
  activeDistCountBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  activeDistCountText: {
    color: '#15803D',
    fontSize: 10,
    fontWeight: '700',
  },
  provinceCode: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 1,
  },
  provinceActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusPillActive: {
    backgroundColor: '#DCFCE7',
  },
  statusPillInactive: {
    backgroundColor: '#F1F5F9',
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  statusPillTextActive: {
    color: '#15803D',
  },
  statusPillTextInactive: {
    color: '#64748B',
  },
  districtsList: {
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#FAFAFA',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  districtsListTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
    marginBottom: 6,
  },
  districtRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  districtRowActive: {
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  districtNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  districtName: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
  },
  districtNameActive: {
    color: '#166534',
    fontWeight: '700',
  },
  launchDistrictBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  launchDistrictBadgeText: {
    color: '#B45309',
    fontSize: 9,
    fontWeight: '800',
  },
  districtMeta: {
    fontSize: 10,
    color: '#94A3B8',
    marginTop: 1,
  },
  districtToggleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  districtStatusText: {
    fontSize: 11,
    fontWeight: '600',
  },
  districtStatusActive: {
    color: '#15803D',
  },
  districtStatusInactive: {
    color: '#94A3B8',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  footerNoteWrap: {
    flex: 1,
    marginRight: 12,
  },
  footerNote: {
    fontSize: 11,
    color: '#64748B',
    lineHeight: 16,
  },
  doneBtn: {
    backgroundColor: '#D97706',
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 10,
  },
  doneBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
});
