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
  Platform,
  useWindowDimensions,
} from 'react-native';
import { BankLogo } from './BankLogo';
import { TabIcon } from './TabIcon';
import {
  THAI_BANKS,
  type BankOption,
  filterBanks,
  findBank,
} from '../constants/banks';

interface Props {
  value: string;
  onSelect: (bank: BankOption) => void;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  inlineMode?: boolean;
}

export function BankSelectDropdown({
  value,
  onSelect,
  label,
  placeholder = 'เลือกธนาคารสำหรับรับเงินโอน...',
  disabled = false,
  inlineMode = false,
}: Props) {
  const { height: winHeight } = useWindowDimensions();
  const modalCardMaxHeight = Math.max(360, Math.round(winHeight * 0.8));
  const listMaxHeight = Math.max(240, Math.round(winHeight * 0.54));
  const [modalVisible, setModalVisible] = useState(false);
  const [searchText, setSearchText] = useState('');

  const selectedBank = useMemo(() => {
    return findBank(value) || THAI_BANKS[0];
  }, [value]);

  const filteredList = useMemo(() => {
    return filterBanks(searchText);
  }, [searchText]);

  const handleSelect = (bank: BankOption) => {
    onSelect(bank);
    setModalVisible(false);
    setSearchText('');
  };

  return (
    <View style={styles.container}>
      {label ? <Text style={styles.label}>{label}</Text> : null}

      {/* Sleek Trigger Box */}
      <TouchableOpacity
        style={[
          styles.triggerBox,
          inlineMode && modalVisible && styles.triggerBoxOpen,
          disabled && styles.triggerBoxDisabled,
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
          <BankLogo bankId={selectedBank.id} bankName={selectedBank.name} size={20} />
          <Text style={styles.triggerText} numberOfLines={1}>
            {selectedBank.name}
          </Text>
        </View>
        <Text style={styles.chevron}>{inlineMode && modalVisible ? '▴' : '▾'}</Text>
      </TouchableOpacity>

      {/* Inline Dropdown Panel (Modal-safe on iOS when already inside a parent Modal) */}
      {inlineMode && modalVisible && (
        <View style={styles.inlinePanel}>
          <View style={[styles.searchWrap, { marginHorizontal: 10, marginTop: 10 }]}>
            <TabIcon name="search" size={15} color="#94A3B8" />
            <TextInput
              style={styles.searchInput}
              value={searchText}
              onChangeText={setSearchText}
              placeholder="ค้นหาชื่อธนาคาร (เช่น กสิกร, ไทยพาณิชย์, kbank, scb)..."
              placeholderTextColor="#94A3B8"
            />
            {searchText.length > 0 && (
              <TouchableOpacity onPress={() => setSearchText('')} style={styles.clearBtn}>
                <TabIcon name="close" size={13} color="#64748B" />
              </TouchableOpacity>
            )}
          </View>
          <ScrollView
            style={[styles.banksList, { maxHeight: 220, paddingHorizontal: 10 }]}
            showsVerticalScrollIndicator={true}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {filteredList.map((b) => {
              const isSelected = selectedBank.id === b.id;
              return (
                <TouchableOpacity
                  key={`inline-${b.id}`}
                  style={[styles.bankItemRow, isSelected && styles.bankItemRowActive]}
                  onPress={() => handleSelect(b)}
                  activeOpacity={0.75}
                >
                  <View style={styles.bankItemLeft}>
                    <BankLogo bankId={b.id} bankName={b.name} size={22} />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.bankNameText, isSelected && styles.bankNameTextActive]}>
                        {b.name}
                      </Text>
                      <Text style={styles.bankOfficialText}>{b.officialName}</Text>
                    </View>
                  </View>
                  {isSelected && (
                    <View style={styles.selectedBadge}>
                      <TabIcon name="check" size={14} color="#FFFFFF" />
                    </View>
                  )}
                </TouchableOpacity>
              );
            })}
            {filteredList.length === 0 && (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>ไม่พบธนาคารที่ตรงกับ "{searchText}"</Text>
                <TouchableOpacity onPress={() => setSearchText('')} style={styles.resetBtn}>
                  <Text style={styles.resetBtnText}>แสดงธนาคารทั้งหมด</Text>
                </TouchableOpacity>
              </View>
            )}
          </ScrollView>
        </View>
      )}

      {/* Dropdown Modal */}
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
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>เลือกธนาคารสำหรับรับเงินโอน</Text>
                <Text style={styles.modalSub}>
                  รองรับบัญชีธนาคารชั้นนำทุกแห่งในประเทศไทยและพร้อมเพย์ ({THAI_BANKS.length} ธนาคาร)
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

            {/* Search Input */}
            <View style={styles.searchWrap}>
              <TabIcon name="search" size={15} color="#94A3B8" />
              <TextInput
                style={styles.searchInput}
                value={searchText}
                onChangeText={setSearchText}
                placeholder="ค้นหาชื่อธนาคาร (เช่น กสิกร, ไทยพาณิชย์, kbank, scb)..."
                placeholderTextColor="#94A3B8"
              />
              {searchText.length > 0 && (
                <TouchableOpacity onPress={() => setSearchText('')} style={styles.clearBtn}>
                  <TabIcon name="close" size={13} color="#64748B" />
                </TouchableOpacity>
              )}
            </View>

            {/* Banks List */}
            <ScrollView
              style={[styles.banksList, { maxHeight: listMaxHeight }]}
              showsVerticalScrollIndicator={true}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
            >
              {filteredList.map((b) => {
                const isSelected = selectedBank.id === b.id;
                return (
                  <TouchableOpacity
                    key={b.id}
                    style={[styles.bankItemRow, isSelected && styles.bankItemRowActive]}
                    onPress={() => handleSelect(b)}
                    activeOpacity={0.75}
                  >
                    <View style={styles.bankItemLeft}>
                      <BankLogo bankId={b.id} bankName={b.name} size={22} />
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.bankNameText, isSelected && styles.bankNameTextActive]}>
                          {b.name}
                        </Text>
                        <Text style={styles.bankOfficialText}>{b.officialName}</Text>
                      </View>
                    </View>

                    {isSelected && (
                      <View style={styles.selectedBadge}>
                        <TabIcon name="check" size={14} color="#FFFFFF" />
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}

              {filteredList.length === 0 && (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyText}>ไม่พบธนาคารที่ตรงกับ "{searchText}"</Text>
                  <TouchableOpacity onPress={() => setSearchText('')} style={styles.resetBtn}>
                    <Text style={styles.resetBtnText}>แสดงธนาคารทั้งหมด</Text>
                  </TouchableOpacity>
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
    paddingHorizontal: 14,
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
    gap: 10,
    flex: 1,
    marginRight: 8,
  },
  triggerText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    flexShrink: 1,
  },
  chevron: {
    fontSize: 14,
    fontWeight: '800',
    color: '#64748B',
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
    maxWidth: 500,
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
  banksList: {
    flexGrow: 0,
    flexShrink: 1,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  bankItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
    marginBottom: 8,
  },
  bankItemRowActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#FACC15',
  },
  bankItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  bankNameText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  bankNameTextActive: {
    color: '#854D0E',
    fontWeight: '800',
  },
  bankOfficialText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  selectedBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#D97706',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBox: {
    padding: 30,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 13,
    color: '#94A3B8',
    marginBottom: 10,
  },
  resetBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: '#FEF3C7',
  },
  resetBtnText: {
    color: '#B45309',
    fontSize: 12,
    fontWeight: '700',
  },
});
