import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DEFAULT_APP_LANGUAGE,
  LANGUAGE_STORAGE_KEY,
  normalizeAppLanguage,
  pickLocalizedText,
  translateCustomerKey,
  type AppLanguage,
  type CustomerTranslationKey,
} from '../i18n/customerTranslations';

type LanguageContextValue = {
  language: AppLanguage;
  isEn: boolean;
  isLoaded: boolean;
  setLanguage: (next: AppLanguage) => Promise<void>;
  toggleLanguage: () => Promise<void>;
  t: (key: CustomerTranslationKey, vars?: Record<string, string | number>) => string;
  tr: (thText: string, enText: string) => string;
};

function readInitialLanguageSync(): AppLanguage {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
    try {
      const saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
      if (saved) return normalizeAppLanguage(saved);
    } catch {}
  }
  return DEFAULT_APP_LANGUAGE;
}

const defaultFallbackValue: LanguageContextValue = {
  language: DEFAULT_APP_LANGUAGE,
  isEn: false,
  isLoaded: true,
  setLanguage: async () => {},
  toggleLanguage: async () => {},
  t: (key, vars) => translateCustomerKey(DEFAULT_APP_LANGUAGE, key, vars),
  tr: (thText) => thText,
};

const LanguageContext = createContext<LanguageContextValue>(defaultFallbackValue);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<AppLanguage>(() => readInitialLanguageSync());
  const [isLoaded, setIsLoaded] = useState<boolean>(Platform.OS === 'web');

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(LANGUAGE_STORAGE_KEY)
      .then((saved) => {
        if (!active) return;
        if (saved) {
          setLanguageState(normalizeAppLanguage(saved));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setIsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const setLanguage = useCallback(async (next: AppLanguage) => {
    const normalized = normalizeAppLanguage(next);
    setLanguageState(normalized);
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, normalized);
      } catch {}
    }
    try {
      await AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, normalized);
    } catch {}
  }, []);

  const toggleLanguage = useCallback(async () => {
    await setLanguage(language === 'th' ? 'en' : 'th');
  }, [language, setLanguage]);

  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      isEn: language === 'en',
      isLoaded,
      setLanguage,
      toggleLanguage,
      t: (key, vars) => translateCustomerKey(language, key, vars),
      tr: (thText, enText) => pickLocalizedText(language, thText, enText),
    }),
    [language, isLoaded, setLanguage, toggleLanguage]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
