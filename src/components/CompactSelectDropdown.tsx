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
  StyleProp,
  ViewStyle,
  useWindowDimensions,
} from 'react-native';
import { TabIcon } from './TabIcon';
import { useLanguage } from '../context/LanguageContext';

export interface SelectOption<T = string | number> {
  label: string;
  value: T;
  icon?: string;
  sublabel?: string;
}

interface Props<T = string | number> {
  options: SelectOption<T>[];
  value: T;
  onSelect: (value: T) => void;
  label?: string;
  title?: string;
  placeholder?: string;
  prefixIcon?: string;
  disabled?: boolean;
  inlineMode?: boolean;
  style?: StyleProp<ViewStyle>;
  buttonStyle?: StyleProp<ViewStyle>;
}

export function CompactSelectDropdown<T = string | number>({
  options,
  value,
  onSelect,
  label,
  title,
  placeholder,
  prefixIcon,
  disabled = false,
  inlineMode = false,
  style,
  buttonStyle,
}: Props<T>) {
  const { tr } = useLanguage();
  const resolvedTitle = title ?? tr('เลือกรายการ', 'Select an option');
  const resolvedPlaceholder = placeholder ?? tr('แตะเพื่อเลือก...', 'Tap to select...');
  const { height: winHeight } = useWindowDimensions();
  const modalCardMaxHeight = Math.max(320, Math.round(winHeight * 0.78));
  const listMaxHeight = Math.max(220, Math.round(winHeight * 0.52));
  const [modalVisible, setModalVisible] = useState(false);
  const [searchText, setSearchText] = useState('');

  const selectedOption = useMemo(() => {
    const exact = options.find((o) => o.value === value);
    if (exact) return exact;
    return placeholder !== undefined ? undefined : options[0];
  }, [options, value, placeholder]);

  const filteredOptions = useMemo(() => {
    const rawQuery = searchText.toLowerCase().trim();
    if (!rawQuery) return options;
    const stripTones = (s: string) => s.replace(/[\u0E48-\u0E4C]/g, '');
    const q = stripTones(rawQuery);
    return options.filter((o) => {
      const labelNorm = stripTones(o.label.toLowerCase());
      const subNorm = o.sublabel ? stripTones(o.sublabel.toLowerCase()) : '';
      return labelNorm.includes(q) || subNorm.includes(q);
    });
  }, [options, searchText]);

  const handleSelect = (val: T) => {
    onSelect(val);
    setModalVisible(false);
    setSearchText('');
  };

  const showSearch = options.length >= 5;

  return (
    <View style={[styles.container, style]}>
      {label ? <Text style={styles.label}>{label}</Text> : null}

      {/* Trigger Button */}
      <TouchableOpacity
        style={[
          styles.triggerBox,
          inlineMode && modalVisible && styles.triggerBoxOpen,
          disabled && styles.triggerBoxDisabled,
          buttonStyle,
        ]}
        onPress={() => {
          if (disabled) return;
          if (inlineMode) {
            setModalVisible((prev) => !prev);
            if (modalVisible) setSearchText('');
          } else {
            setModalVisible(true);
          }
        }}
        activeOpacity={0.8}
        disabled={disabled}
      >
        <View style={styles.triggerLeft}>
          {prefixIcon ? <Text style={styles.prefixIcon}>{prefixIcon}</Text> : null}
          {selectedOption?.icon ? (
            <Text style={styles.prefixIcon}>{selectedOption.icon}</Text>
          ) : null}
          <Text
            style={styles.triggerText}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.84}
          >
            {selectedOption ? selectedOption.label : resolvedPlaceholder}
          </Text>
        </View>
        <Text style={styles.chevron}>{inlineMode && modalVisible ? '▴' : '▾'}</Text>
      </TouchableOpacity>

      {/* Inline Dropdown Panel (Modal-safe for iOS when already inside a parent Modal) */}
      {inlineMode && modalVisible && (
        <View style={styles.inlinePanel}>
          {showSearch && (
            <View style={[styles.searchWrap, { marginHorizontal: 10, marginTop: 10 }]}>
              <TabIcon name="search" size={15} color="#94A3B8" />
              <TextInput
                style={styles.searchInput}
                value={searchText}
                onChangeText={setSearchText}
                placeholder={tr('ค้นหาตัวเลือก...', 'Search options...')}
                placeholderTextColor="#94A3B8"
              />
              {searchText.length > 0 && (
                <TouchableOpacity onPress={() => setSearchText('')} style={styles.clearBtn}>
                  <TabIcon name="close" size={13} color="#64748B" />
                </TouchableOpacity>
              )}
            </View>
          )}
          <ScrollView
            style={[styles.optionsList, { maxHeight: 200, paddingHorizontal: 10 }]}
            showsVerticalScrollIndicator={true}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {filteredOptions.map((opt, idx) => {
              const isSelected = opt.value === value;
              return (
                <TouchableOpacity
                  key={`inline-${opt.value}-${idx}`}
                  style={[styles.optionRow, isSelected && styles.optionRowActive]}
                  onPress={() => handleSelect(opt.value)}
                  activeOpacity={0.75}
                >
                  <View style={styles.optionLeft}>
                    {opt.icon ? <Text style={styles.optionIcon}>{opt.icon}</Text> : null}
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.optionText, isSelected && styles.optionTextActive]}>
                        {opt.label}
                      </Text>
                      {opt.sublabel ? (
                        <Text style={styles.optionSubText}>{opt.sublabel}</Text>
                      ) : null}
                    </View>
                  </View>
                  {isSelected && (
                    <View style={styles.selectedBadge}>
                      <TabIcon name="check" size={13} color="#FFFFFF" />
                    </View>
                  )}
                </TouchableOpacity>
              );
            })}
            {filteredOptions.length === 0 && (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>
                  {tr('ไม่พบตัวเลือกที่ตรงกับการค้นหา', 'No matching options found')}
                </Text>
              </View>
            )}
          </ScrollView>
        </View>
      )}

      {/* Modal */}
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
                <Text style={styles.modalTitle}>{resolvedTitle}</Text>
                <Text style={styles.modalSub}>
                  {tr(
                    `เลือก 1 รายการจากตัวเลือกทั้งหมด (${options.length} รายการ)`,
                    `Choose 1 of ${options.length} options`
                  )}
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

            {/* Search if many options */}
            {showSearch && (
              <View style={styles.searchWrap}>
                <TabIcon name="search" size={15} color="#94A3B8" />
                <TextInput
                  style={styles.searchInput}
                  value={searchText}
                  onChangeText={setSearchText}
                  placeholder={tr('ค้นหาตัวเลือก...', 'Search options...')}
                  placeholderTextColor="#94A3B8"
                />
                {searchText.length > 0 && (
                  <TouchableOpacity onPress={() => setSearchText('')} style={styles.clearBtn}>
                    <TabIcon name="close" size={13} color="#64748B" />
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* Options List */}
            <ScrollView
              style={[styles.optionsList, { maxHeight: listMaxHeight }]}
              showsVerticalScrollIndicator={true}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
            >
              {filteredOptions.map((opt, idx) => {
                const isSelected = opt.value === value;
                return (
                  <TouchableOpacity
                    key={`${opt.value}-${idx}`}
                    style={[styles.optionRow, isSelected && styles.optionRowActive]}
                    onPress={() => handleSelect(opt.value)}
                    activeOpacity={0.75}
                  >
                    <View style={styles.optionLeft}>
                      {opt.icon ? <Text style={styles.optionIcon}>{opt.icon}</Text> : null}
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.optionText, isSelected && styles.optionTextActive]}>
                          {opt.label}
                        </Text>
                        {opt.sublabel ? (
                          <Text style={styles.optionSubText}>{opt.sublabel}</Text>
                        ) : null}
                      </View>
                    </View>

                    {isSelected && (
                      <View style={styles.selectedBadge}>
                        <TabIcon name="check" size={13} color="#FFFFFF" />
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}

              {filteredOptions.length === 0 && (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyText}>
                    {tr('ไม่พบตัวเลือกที่ตรงกับการค้นหา', 'No matching options found')}
                  </Text>
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
  },
  triggerBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 12,
    shadowColor: '#000000',
    shadowOpacity: 0.04,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  triggerBoxDisabled: {
    backgroundColor: '#F1F5F9',
    opacity: 0.7,
  },
  triggerBoxOpen: {
    borderColor: '#0F172A',
  },
  inlinePanel: {
    marginTop: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    overflow: 'hidden',
  },
  triggerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
    marginRight: 6,
  },
  prefixIcon: {
    fontSize: 16,
  },
  triggerText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
    flex: 1,
    flexShrink: 1,
  },
  chevron: {
    fontSize: 14,
    fontWeight: '800',
    color: '#64748B',
    flexShrink: 0,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '75%',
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
  optionsList: {
    flexGrow: 0,
    flexShrink: 1,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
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
  selectedBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#D97706',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBox: {
    padding: 24,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 12,
    color: '#94A3B8',
  },
});
