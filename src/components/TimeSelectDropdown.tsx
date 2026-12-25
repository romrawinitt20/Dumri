import React, { useMemo, useState, useEffect } from 'react';
import { View, Text, TextInput, StyleSheet } from 'react-native';
import { CompactSelectDropdown } from './CompactSelectDropdown';
import {
  TIME_SLOTS_15M,
  formatTimeTypingInput,
  parseCustomTimeHHMM,
} from '../utils/timeFormat';
import { MERCHANT_COLORS, MERCHANT_RADIUS } from '../constants/merchantTheme';
import { makeFontStyle } from '../theme/typography';

interface Props {
  label: string;
  title: string;
  value: string;
  onChange: (hhmm: string) => void;
  disabled?: boolean;
  inlineMode?: boolean;
}

/**
 * Professional Time Selector combining:
 * 1) Compact searchable vertical Dropdown (15-min standard slots)
 * 2) Direct HH:MM numeric input (e.g., type "0735" or "07:35" freely)
 */
export function TimeSelectDropdown({
  label,
  title,
  value,
  onChange,
  disabled = false,
  inlineMode = false,
}: Props) {
  const [draftText, setDraftText] = useState(value);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setDraftText(value);
    setHasError(false);
  }, [value]);

  const dropdownOptions = useMemo(() => {
    const validVal = parseCustomTimeHHMM(value);
    const merged = validVal ? Array.from(new Set([validVal, ...TIME_SLOTS_15M])).sort() : TIME_SLOTS_15M;
    return merged.map((slot) => ({
      label: `${slot} น.`,
      value: slot,
    }));
  }, [value]);

  const handleTyping = (raw: string) => {
    const formatted = formatTimeTypingInput(raw);
    setDraftText(formatted);
    const parsed = parseCustomTimeHHMM(formatted);
    if (parsed) {
      setHasError(false);
      onChange(parsed);
    } else if (formatted.length >= 4) {
      setHasError(true);
    } else {
      setHasError(false);
    }
  };

  const handleBlur = () => {
    const parsed = parseCustomTimeHHMM(draftText);
    if (parsed) {
      setDraftText(parsed);
      setHasError(false);
      onChange(parsed);
    } else {
      setHasError(true);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row}>
        {/* Left: Compact Searchable Dropdown */}
        <View style={styles.dropdownCol}>
          <CompactSelectDropdown
            title={title}
            value={parseCustomTimeHHMM(value) || value}
            options={dropdownOptions}
            disabled={disabled}
            inlineMode={inlineMode}
            onSelect={(val) => {
              const str = String(val);
              setDraftText(str);
              setHasError(false);
              onChange(str);
            }}
          />
        </View>

        {/* Right: Direct Typing Input (e.g. 07:35) */}
        <View style={styles.inputCol}>
          <View style={[styles.inputBox, hasError && styles.inputBoxError]}>
            <TextInput
              style={styles.textInput}
              value={draftText}
              editable={!disabled}
              placeholder="เช่น 07:35"
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
              keyboardType="numbers-and-punctuation"
              maxLength={5}
              onChangeText={handleTyping}
              onBlur={handleBlur}
            />
            <Text style={styles.unitText}>น.</Text>
          </View>
        </View>
      </View>
      {hasError && (
        <Text style={styles.errorText}>ระบุเวลา 00:00 – 23:59 เช่น 07:35</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: 12,
  },
  label: {
    fontSize: 12.5,
    color: MERCHANT_COLORS.textSecondary,
    marginBottom: 6,
    ...makeFontStyle('700'),
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dropdownCol: {
    flex: 1.15,
  },
  inputCol: {
    flex: 0.85,
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderRadius: MERCHANT_RADIUS.sm,
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 12,
    height: 44,
  },
  inputBoxError: {
    borderColor: MERCHANT_COLORS.red,
    backgroundColor: MERCHANT_COLORS.redBg,
  },
  textInput: {
    flex: 1,
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    paddingVertical: 0,
    ...makeFontStyle('700'),
  },
  unitText: {
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
    marginLeft: 4,
    ...makeFontStyle('600'),
  },
  errorText: {
    fontSize: 11,
    color: MERCHANT_COLORS.red,
    marginTop: 4,
    ...makeFontStyle('600'),
  },
});
