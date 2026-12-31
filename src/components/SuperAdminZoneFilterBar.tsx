import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Pressable,
  StyleSheet,
  ScrollView,
  Modal,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { TabIcon } from './TabIcon';
import { DEFAULT_ALL_ZONE_FILTER, getProvinceByCode } from '../constants/thaiGeography';
import { SuperAdminZoneFilterService } from '../services/superAdminZoneFilterService';
import {
  OperationalZoneService,
  type UnlockedZoneConfig,
} from '../services/operationalZoneService';
import { ZoneUnlockModal } from './ZoneUnlockModal';
import { switchModalSafely } from '../utils/modalTransition';
import type { SuperAdminZoneFilter } from '../types/database.types';

export function useSuperAdminZoneFilter(): [
  SuperAdminZoneFilter,
  (next: SuperAdminZoneFilter) => Promise<SuperAdminZoneFilter>,
] {
  const [zoneFilter, setZoneFilter] = useState<SuperAdminZoneFilter>(() =>
    SuperAdminZoneFilterService.getCachedFilter()
  );

  useEffect(() => {
    let mounted = true;
    SuperAdminZoneFilterService.getFilter().then((saved) => {
      if (mounted) setZoneFilter(saved);
    });
    const unsub = SuperAdminZoneFilterService.subscribe((next) => {
      if (mounted) setZoneFilter(next);
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  const updateFilter = async (next: SuperAdminZoneFilter) => {
    setZoneFilter(next);
    return SuperAdminZoneFilterService.setFilter(next);
  };

  return [zoneFilter, updateFilter];
}

interface Props {
  visible: boolean;
  filter: SuperAdminZoneFilter;
  onChange: (next: SuperAdminZoneFilter) => void | Promise<any>;
  summaryText?: string;
  compact?: boolean;
}

export function SuperAdminZoneFilterBar({
  visible,
  filter,
  onChange,
  summaryText,
  compact = false,
}: Props) {
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const isCompactMobile = winWidth < 430;
  const dropdownCardMaxHeight = Math.max(360, Math.round(winHeight * 0.82));
  const dropdownScrollMaxHeight = Math.max(240, Math.round(winHeight * 0.56));
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);
  const [zoneConfig, setZoneConfig] = useState<UnlockedZoneConfig>(() =>
    OperationalZoneService.getCachedConfig()
  );

  useEffect(() => {
    OperationalZoneService.getConfig().then((cfg) => {
      setZoneConfig(cfg);
    });
    const unsub = OperationalZoneService.subscribe((cfg) => {
      setZoneConfig(cfg);
    });
    return () => {
      unsub();
    };
  }, []);

  // Compute unlocked provinces & districts list for the dropdown
  const unlockedDistricts = useMemo(() => {
    return OperationalZoneService.getUnlockedDistricts();
  }, [zoneConfig]);

  const unlockedProvinces = useMemo(() => {
    return OperationalZoneService.getUnlockedProvinces();
  }, [zoneConfig]);

  // Group unlocked districts by province
  const groupedProvinces = useMemo(() => {
    return unlockedProvinces.map((prov) => {
      const dists = unlockedDistricts.filter((d) => d.province_code === prov.code);
      return {
        province: prov,
        districts: dists,
      };
    });
  }, [unlockedProvinces, unlockedDistricts]);

  if (!visible) return null;

  const isFiltered = filter.mode !== 'all';

  const currentLabel =
    filter.mode === 'all'
      ? 'ทุกโซนที่เปิดให้บริการ (ทั้งหมด)'
      : filter.label;

  return (
    <View
      style={[
        styles.container,
        isFiltered && styles.containerActive,
        compact && styles.containerCompact,
      ]}
    >
      <View style={styles.mainRow}>
        {/* Left: Active Scope & Summary */}
        <View style={[styles.leftInfoBlock, isCompactMobile && styles.leftInfoBlockCompact]}>
          <View style={styles.badgeRow}>
            <TabIcon
              name="mapPin"
              size={15}
              color={isFiltered ? '#B45309' : '#047857'}
            />
            <Text
              style={[styles.scopeTitle, isFiltered && styles.scopeTitleActive]}
              numberOfLines={1}
            >
              {isFiltered ? `กำลังดูเฉพาะโซน: ${filter.label}` : 'มุมมองข้อมูล: ทุกโซนที่เปิดให้บริการ (ทั้งหมด)'}
            </Text>
          </View>
          {summaryText ? (
            <Text style={styles.summaryText} numberOfLines={1}>
              {summaryText}
            </Text>
          ) : null}
        </View>

        {/* Right: Clean Dropdown & Unlock Button */}
        <View style={[styles.rightActionsRow, isCompactMobile && styles.rightActionsRowCompact]}>
          {isFiltered && (
            <TouchableOpacity
              style={styles.resetBtn}
              onPress={() => onChange(DEFAULT_ALL_ZONE_FILTER)}
              activeOpacity={0.8}
            >
              <Text style={styles.resetBtnText}>✕ ดูทั้งหมด</Text>
            </TouchableOpacity>
          )}

          {/* Sleek Dropdown Trigger */}
          <TouchableOpacity
            style={[
              styles.dropdownBtn,
              !isCompactMobile && styles.dropdownBtnWide,
              isFiltered && styles.dropdownBtnActive,
            ]}
            onPress={() => setDropdownOpen(true)}
            activeOpacity={0.85}
          >
            <TabIcon
              name="mapPin"
              size={14}
              color={isFiltered ? '#B45309' : '#DC2626'}
            />
            <Text style={styles.dropdownBtnText} numberOfLines={1}>
              {currentLabel}
            </Text>
            <Text style={styles.dropdownChevron}>▾</Text>
          </TouchableOpacity>

          {/* Golden Zone Unlock Button */}
          <TouchableOpacity
            style={styles.unlockBtn}
            onPress={() => setUnlockModalOpen(true)}
            activeOpacity={0.85}
          >
            <TabIcon name="zoneUnlock" size={14} color="#FFFFFF" />
            <Text style={styles.unlockBtnText}>ปลดล็อกพื้นที่</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* DROPDOWN POPOVER MODAL */}
      <Modal
        visible={dropdownOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setDropdownOpen(false)}
      >
        <View style={styles.dropdownOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setDropdownOpen(false)}
          />
          <View style={[styles.dropdownCard, { maxHeight: dropdownCardMaxHeight }]}>
            <View style={styles.dropdownHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.dropdownTitle}>เลือกดูข้อมูลตามโซนพื้นที่</Text>
                <Text style={styles.dropdownSub}>
                  เฉพาะ {unlockedDistricts.length} อำเภอใน {unlockedProvinces.length} จังหวัดที่เปิดให้บริการแล้ว
                </Text>
              </View>
              <TouchableOpacity
                style={styles.closeDropdownBtn}
                onPress={() => setDropdownOpen(false)}
              >
                <TabIcon name="close" size={16} color="#64748B" />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={[styles.dropdownScroll, { maxHeight: dropdownScrollMaxHeight }]}
              contentContainerStyle={{ paddingBottom: 16 }}
              showsVerticalScrollIndicator={true}
              nestedScrollEnabled
            >
              {/* Option 1: ALL UNLOCKED ZONES */}
              <TouchableOpacity
                style={[
                  styles.dropdownOption,
                  filter.mode === 'all' && styles.dropdownOptionActive,
                ]}
                onPress={() => {
                  onChange(DEFAULT_ALL_ZONE_FILTER);
                  setDropdownOpen(false);
                }}
                activeOpacity={0.8}
              >
                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      styles.optionTitle,
                      filter.mode === 'all' && styles.optionTitleActive,
                    ]}
                  >
                    🌐 เลือกทั้งหมด (ทุกโซนที่เปิดให้บริการ)
                  </Text>
                  <Text style={styles.optionSub}>
                    แสดงข้อมูลรวมจากทุกพื้นที่เปิดบริการ ({unlockedDistricts.map(d => d.name_th).join(', ')})
                  </Text>
                </View>
                {filter.mode === 'all' && (
                  <View style={styles.checkBadge}>
                    <TabIcon name="check" size={14} color="#FFFFFF" />
                  </View>
                )}
              </TouchableOpacity>

              {/* Grouped Provinces & Districts (Only Unlocked ones!) */}
              {groupedProvinces.map(({ province, districts }) => {
                const isProvSelected =
                  filter.mode === 'province' && filter.province_code === province.code;

                return (
                  <View key={province.code} style={styles.provinceDropdownGroup}>
                    {/* Province Level Header */}
                    <View style={styles.provinceGroupHeader}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.provGroupName}>จ.{province.name_th}</Text>
                        <Text style={styles.provGroupSub}>
                          เปิดบริการแล้ว {districts.length} อำเภอ
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={[
                          styles.selectProvBtn,
                          isProvSelected && styles.selectProvBtnActive,
                        ]}
                        onPress={() => {
                          onChange({
                            mode: 'province',
                            province_code: province.code,
                            province_name: province.name_th,
                            label: `จ.${province.name_th}`,
                          });
                          setDropdownOpen(false);
                        }}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={[
                            styles.selectProvBtnText,
                            isProvSelected && styles.selectProvBtnTextActive,
                          ]}
                        >
                          {isProvSelected ? '✓ ดูทั้งจังหวัด' : 'ดูทั้งจังหวัด'}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    {/* Districts List */}
                    <View style={styles.districtsGrid}>
                      {districts.map((dist) => {
                        const isDistSelected =
                          filter.mode === 'district' && filter.district_code === dist.code;

                        return (
                          <TouchableOpacity
                            key={dist.code}
                            style={[
                              styles.districtPill,
                              isDistSelected && styles.districtPillActive,
                            ]}
                            onPress={() => {
                              onChange({
                                mode: 'district',
                                province_code: province.code,
                                province_name: province.name_th,
                                district_code: dist.code,
                                district_name: dist.name_th,
                                zone_id: dist.linked_zone_id ?? null,
                                label: `อ.${dist.name_th} (${province.name_th})`,
                              });
                              setDropdownOpen(false);
                            }}
                            activeOpacity={0.8}
                          >
                            <Text
                              style={[
                                styles.districtPillText,
                                isDistSelected && styles.districtPillTextActive,
                              ]}
                            >
                              {dist.linked_zone_id ? '⭐ ' : ''}อ.{dist.name_th}
                            </Text>
                            {isDistSelected && (
                              <TabIcon name="check" size={12} color="#000000" />
                            )}
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                );
              })}
            </ScrollView>

            {/* Bottom action to open ZoneUnlockModal */}
            <View style={styles.dropdownFooter}>
              <TouchableOpacity
                style={styles.openUnlockModalBtn}
                onPress={() => {
                  switchModalSafely(
                    () => setDropdownOpen(false),
                    () => setUnlockModalOpen(true)
                  );
                }}
                activeOpacity={0.85}
              >
                <Text style={styles.openUnlockModalBtnText}>
                  🔓 จัดการ / ปลดล็อกพื้นที่เพิ่มเติม (ระดับ ภาค, จังหวัด, อำเภอ)...
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ZONE UNLOCK MODAL */}
      <ZoneUnlockModal
        visible={unlockModalOpen}
        onClose={() => setUnlockModalOpen(false)}
        onSaved={(newConfig) => {
          setZoneConfig(newConfig);
          // If active filter was locked, reset to all
          if (
            filter.mode === 'district' &&
            filter.district_code &&
            !newConfig.unlocked_districts.includes(filter.district_code)
          ) {
            onChange(DEFAULT_ALL_ZONE_FILTER);
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
  },
  containerActive: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE047',
  },
  containerCompact: {
    marginBottom: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  mainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  leftInfoBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  leftInfoBlockCompact: {
    minWidth: '100%',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  scopeTitle: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '800',
    flex: 1,
    flexShrink: 1,
  },
  scopeTitleActive: {
    color: '#92400E',
  },
  summaryText: {
    color: '#64748B',
    fontSize: 11,
    marginLeft: 21,
  },
  rightActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  rightActionsRowCompact: {
    width: '100%',
  },
  resetBtn: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
    flexShrink: 0,
  },
  resetBtnText: {
    color: '#B91C1C',
    fontSize: 11,
    fontWeight: '700',
  },
  dropdownBtn: {
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    gap: 6,
    shadowColor: '#000000',
    shadowOpacity: 0.05,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  dropdownBtnWide: {
    maxWidth: 240,
  },
  dropdownBtnActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  dropdownPinIcon: {
    fontSize: 12,
  },
  dropdownBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E293B',
    flex: 1,
    flexShrink: 1,
  },
  dropdownChevron: {
    fontSize: 12,
    fontWeight: '800',
    color: '#64748B',
    flexShrink: 0,
  },
  unlockBtn: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#D97706',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    gap: 5,
    shadowColor: '#D97706',
    shadowOpacity: 0.25,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  unlockBtnIcon: {
    fontSize: 12,
  },
  unlockBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  dropdownOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  dropdownCard: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '80%',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    shadowColor: '#000000',
    shadowOpacity: 0.2,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  dropdownHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#F8FAFC',
  },
  dropdownTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  dropdownSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  closeDropdownBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropdownScroll: {
    flexGrow: 0,
    flexShrink: 1,
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  dropdownOption: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    marginBottom: 10,
    gap: 8,
  },
  dropdownOptionActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  optionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
  },
  optionTitleActive: {
    color: '#854D0E',
    fontWeight: '800',
  },
  optionSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  checkBadge: {
    backgroundColor: '#D97706',
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  provinceDropdownGroup: {
    backgroundColor: '#FAFAFA',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
  },
  provinceGroupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  provGroupName: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  provGroupSub: {
    fontSize: 10.5,
    color: '#16A34A',
    fontWeight: '600',
  },
  selectProvBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  selectProvBtnActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  selectProvBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  selectProvBtnTextActive: {
    color: '#854D0E',
  },
  districtsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  districtPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  districtPillActive: {
    backgroundColor: '#FACC15',
    borderColor: '#EAB308',
  },
  districtPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
  },
  districtPillTextActive: {
    color: '#000000',
    fontWeight: '800',
  },
  dropdownFooter: {
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    padding: 12,
    backgroundColor: '#FFFBEB',
  },
  openUnlockModalBtn: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
  },
  openUnlockModalBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B45309',
  },
});
