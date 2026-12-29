import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { APP_VARIANT } from '../src/config/appVariant';
import { useAuth } from '../src/context/AuthContext';
import { useLanguage } from '../src/context/LanguageContext';
import { DumriHeaderLogo } from '../src/components/DumriBrandHeader';
import { VisualUserGuideView } from '../src/components/VisualUserGuideView';
import type { VisualGuideAppId } from '../src/constants/appVisualUserGuide';
import { makeFontStyle } from '../src/theme/typography';

export default function VisualUserGuideScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { tr } = useLanguage();
  const params = useLocalSearchParams<{
    app?: string;
    topic?: string;
    from?: string;
  }>();

  // Strict Admin exclusion per Founder instruction (DUMRI BACK has zero user guide)
  if (APP_VARIANT === 'admin' || profile?.role === 'admin') {
    return <Redirect href="/(admin)" />;
  }

  const resolvedApp: VisualGuideAppId =
    params.app === 'merchant' || params.app === 'rider' || params.app === 'customer'
      ? params.app
      : APP_VARIANT === 'merchant' || profile?.role === 'merchant'
      ? 'merchant'
      : APP_VARIANT === 'rider' || profile?.role === 'rider'
      ? 'rider'
      : 'customer';

  const isInline = params.from === 'inline';

  const pageTitle =
    resolvedApp === 'merchant'
      ? 'คู่มือใช้งาน Dumri Merchant'
      : resolvedApp === 'rider'
      ? 'คู่มือใช้งาน Dumri Rider'
      : tr('คู่มือใช้งานแอป Dumri', 'Dumri Visual Guide');

  const pageSubtitle =
    resolvedApp === 'merchant'
      ? 'ภาพประกอบทีละหน้า • ครบ 7 หน้าทั้งร้านอาหาร & ซัก-อบผ้า'
      : resolvedApp === 'rider'
      ? 'ภาพประกอบทีละหน้า • ครบ 9 หน้า • ส่งอาหาร/ส่งคน/กู้ชีพ SOS'
      : tr(
          'ภาพประกอบทีละหน้า • ครบ 12 หน้าทุกบริการ & ระบบเตรียมเปิดเฟส 2',
          'Illustrated guide across all 12 screens including Phase-2 modules'
        );

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else if (resolvedApp === 'merchant') {
      router.replace('/(merchant)' as any);
    } else if (resolvedApp === 'rider') {
      router.replace('/(rider)' as any);
    } else {
      router.replace('/(customer)' as any);
    }
  };

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={handleBack}
          style={styles.backBtn}
          accessibilityLabel={isInline ? 'กลับไปหน้าเดิม' : 'ย้อนกลับ'}
          activeOpacity={0.8}
        >
          <Text style={styles.backArrow}>
            {isInline
              ? resolvedApp === 'customer'
                ? tr('← กลับหน้าเดิม', '← Back')
                : '← กลับหน้าเดิม'
              : resolvedApp === 'customer'
              ? tr('← กลับ', '← Back')
              : '← กลับ'}
          </Text>
        </TouchableOpacity>
        <DumriHeaderLogo
          pageTitle={pageTitle}
          pageSubtitle={pageSubtitle}
          style={{ flex: 1 }}
        />
      </View>

      <VisualUserGuideView
        app={resolvedApp}
        initialTopic={typeof params.topic === 'string' ? params.topic : undefined}
        inlineReturn={isInline}
        onBack={handleBack}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  backBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexShrink: 0,
  },
  backArrow: {
    fontSize: 12.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
});
