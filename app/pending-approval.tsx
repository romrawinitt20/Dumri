import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Platform, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { supabase } from '../src/lib/supabase';
import { useAuth } from '../src/context/AuthContext';
import {
  getUserNotifications,
  subscribeToUserNotifications,
  UserNotificationItem,
} from '../src/services/notificationService';
import { registerDevicePushToken } from '../src/services/pushTokenService';
import { DumriBrandHeader } from '../src/components/DumriBrandHeader';
import { ApplicationPrintModal, ApplicationPrintData } from '../src/components/ApplicationPrintModal';
import { RiderProfileService } from '../src/services/riderProfileService';
import { MerchantProfileService } from '../src/services/merchantProfileService';
import { APP_VARIANT, isRoleAllowedInCurrentApp, isSingleRoleApp } from '../src/config/appVariant';
import { checkPartnerProfileSubmitted } from '../src/utils/partnerOnboardingHelper';
import { showAlert } from '../src/utils/alert';
import { callPhoneNumber } from '../src/utils/phoneCall';

export default function PendingApprovalScreen() {
  const { session, profile, loading, refreshProfile, signOut } = useAuth();
  const [refreshing, setRefreshing] = useState(false);
  const [notifications, setNotifications] = useState<UserNotificationItem[]>([]);
  const [dbRevisionReason, setDbRevisionReason] = useState<string | null>(null);
  const [dbLiveStatus, setDbLiveStatus] = useState<string | null>(null);
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [printData, setPrintData] = useState<ApplicationPrintData | null>(null);
  const [loadingPrint, setLoadingPrint] = useState(false);
  const [hasSubmittedApplication, setHasSubmittedApplication] = useState<boolean | null>(null);
  const [merchantBusinessType, setMerchantBusinessType] = useState<'food' | 'laundry' | null>(null);
  const router = useRouter();

  const effectiveStatus = dbLiveStatus || profile?.status || 'pending';
  const isSuspended = effectiveStatus === 'suspended' || effectiveStatus === 'banned';
  const isBanned = effectiveStatus === 'banned';
  const isCustomerRestricted = profile?.role === 'customer' && isSuspended;
  const isDisqualified = effectiveStatus === 'disqualified' && !isSuspended;
  const effectiveRevisionReason = dbRevisionReason || profile?.rejection_reason || null;
  const isRejected =
    (Boolean(dbRevisionReason) ||
      effectiveStatus === 'rejected' ||
      effectiveStatus === 'needs_revision') &&
    !isDisqualified &&
    !isSuspended;
  const isUnsubmittedShell =
    effectiveStatus === 'pending' &&
    !isRejected &&
    !isDisqualified &&
    !isSuspended &&
    hasSubmittedApplication === false &&
    (profile?.role === 'merchant' || profile?.role === 'rider');
  const displayPhone =
    profile?.phone && !String(profile.phone).startsWith('g') && !String(profile.phone).startsWith('u')
      ? profile.phone
      : '';
  const activeAccountIdentity =
    [profile?.email, displayPhone].filter(Boolean).join(' • ') ||
    profile?.full_name ||
    `รหัสผู้ใช้ #${profile?.id || '-'}`;
  const roleText =
    profile?.role === 'merchant'
      ? merchantBusinessType === 'laundry'
        ? 'ร้านซัก-อบผ้า DUMRI'
        : 'ร้านอาหาร'
      : profile?.role === 'rider'
      ? 'ไรเดอร์ส่งอาหาร'
      : profile?.role === 'customer'
      ? 'ลูกค้า'
      : 'ผู้ใช้งานระบบ';

  const loginFallbackRoute = APP_VARIANT === 'admin' ? ('/admin/login' as const) : ('/(auth)/login' as const);

  useEffect(() => {
    if (!loading && (!session || !profile)) {
      router.replace(loginFallbackRoute);
    }
  }, [loading, session, profile, router, loginFallbackRoute]);

  const syncApplicationStatusFromDb = async () => {
    if (!profile?.id) return;
    if (profile.role === 'merchant' || profile.role === 'rider') {
      try {
        const submitted = await checkPartnerProfileSubmitted(profile.role, profile.id);
        setHasSubmittedApplication(submitted);
      } catch {
        setHasSubmittedApplication(null);
      }
      if (profile.role === 'merchant') {
        try {
          const { data: mpRow } = await supabase
            .from('merchant_profiles')
            .select('business_type, category')
            .eq('user_id', profile.id)
            .maybeSingle();
          if (mpRow) {
            setMerchantBusinessType(
              mpRow.business_type === 'laundry' || mpRow.category === 'บริการรับซัก-อบผ้า'
                ? 'laundry'
                : 'food'
            );
          }
        } catch {}
      }
    }
    try {
      const { data: appRes } = await supabase.rpc('fn_my_application_status');
      if (appRes && typeof appRes === 'object' && (appRes as any).ok) {
        const srvStatus = String((appRes as any).status || '');
        const srvReason = (appRes as any).application_revision_reason
          ? String((appRes as any).application_revision_reason).trim()
          : null;
        setDbLiveStatus(srvStatus || null);
        setDbRevisionReason(srvReason);
        if (Array.isArray((appRes as any).notifications) && (appRes as any).notifications.length > 0) {
          setNotifications((appRes as any).notifications);
        } else {
          const fallbackNotifs = await getUserNotifications(profile.id);
          setNotifications(fallbackNotifs);
        }
        if (srvStatus === 'active') {
          await refreshProfile();
          if (profile.role === 'merchant') router.replace('/(merchant)');
          else if (profile.role === 'rider') router.replace('/(rider)');
          else if (profile.role === 'customer') router.replace('/(customer)');
        }
        return;
      }
    } catch {}
    const notifs = await getUserNotifications(profile.id);
    setNotifications(notifs);
  };

  useEffect(() => {
    if (!profile?.id) return;
    void syncApplicationStatusFromDb();

    // Register push token & listen for realtime approval/revision even while waiting on pending screen
    if (profile.role === 'merchant' || profile.role === 'rider') {
      void registerDevicePushToken(profile.id, profile.role);
    }
    const unsubNotifs = subscribeToUserNotifications(
      profile.id,
      () => {
        void syncApplicationStatusFromDb();
      },
      { skipLocalNotification: false }
    );
    return () => {
      unsubNotifs();
    };
  }, [profile?.id, profile?.role]);

  const handleCheckStatus = async () => {
    setRefreshing(true);
    try {
      await syncApplicationStatusFromDb();
      const latestProfile = (await refreshProfile()) || profile;
      if (latestProfile?.id) {
        const notifs = await getUserNotifications(latestProfile.id);
        setNotifications(notifs);
      }

      if (latestProfile && isSingleRoleApp && !isRoleAllowedInCurrentApp(latestProfile.role)) {
        await signOut();
        router.replace(loginFallbackRoute);
        return;
      }

      if (latestProfile?.status === 'active') {
        if (latestProfile.role === 'merchant') router.replace('/(merchant)');
        else if (latestProfile.role === 'rider') router.replace('/(rider)');
        else if (latestProfile.role === 'admin') router.replace('/(admin)');
        else router.replace('/(customer)');
      }
    } finally {
      setRefreshing(false);
    }
  };

  const handleOpenPrintModal = async () => {
    if (!profile) return;
    setLoadingPrint(true);
    try {
      if (profile.role === 'merchant') {
        const mData = await MerchantProfileService.getMerchantProfile(profile.id);
        const mProf = mData.profile;
        setPrintData({
          applicationId: `APP-M${profile.id.toString().padStart(5, '0')}`,
          role: 'merchant',
          fullName: profile.full_name || mData.ownerName || 'ผู้ประกอบการร้านอาหาร',
          phone: profile.phone || mData.phone || '',
          email: profile.email || mData.email || '',
          nationalId: mProf?.national_id || '',
          submittedAt: profile.created_at || new Date().toISOString(),
          shopName: mProf?.shop_name || 'ร้านอาหารพาร์ทเนอร์ DUMRI',
          category: mProf?.category || '-',
          address: mProf?.address_text || '-',
          prepTimeMinutes: mProf?.prep_time_min || 15,
          bankName: mProf?.bank_name || '-',
          bankAccountNo: mProf?.bank_account || '-',
          bankAccountName: mProf?.bank_account_name || profile.full_name || '',
          idCardPhotoUrl: mProf?.id_card_photo_url || null,
          passbookPhotoUrl: mProf?.passbook_photo_url || null,
          storefrontPhotoUrl: mProf?.storefront_image_url || mProf?.cover_url || null,
          status: profile.status,
        });
      } else {
        const rData = await RiderProfileService.getRiderProfile(profile.id);
        const rProf = rData.profile;
        setPrintData({
          applicationId: `APP-R${profile.id.toString().padStart(5, '0')}`,
          role: 'rider',
          fullName: profile.full_name || rData.fullName || 'ไรเดอร์ DUMRI',
          phone: profile.phone || rData.phone || '',
          email: profile.email || rData.email || '',
          nationalId: rProf?.national_id || '',
          submittedAt: profile.created_at || new Date().toISOString(),
          vehicleType: (rProf?.vehicle_type as any) || 'motorcycle',
          motorcycleModel: rProf?.motorcycle_model || rProf?.vehicle_model || '',
          motorcyclePlate: rProf?.motorcycle_plate || rProf?.vehicle_plate || '',
          motorcycleLicenseNo: rProf?.motorcycle_license_no || rProf?.license_no || '',
          carModel: rProf?.car_model || '',
          carPlate: rProf?.car_plate || '',
          carLicenseNo: rProf?.car_license_no || '',
          bankName: rProf?.bank_name || '-',
          bankAccountNo: rProf?.bank_account || '-',
          bankAccountName: rProf?.bank_account_name || profile.full_name || '',
          idCardPhotoUrl: rProf?.id_card_photo_url || null,
          passbookPhotoUrl: rProf?.passbook_photo_url || null,
          driverLicensePhotoUrl: null,
          motorcycleLicensePhotoUrl: rProf?.motorcycle_license_photo_url || null,
          carLicensePhotoUrl: rProf?.car_license_photo_url || null,
          vehiclePhotoUrl: rProf?.vehicle_photo_url || null,
          motorcyclePhotoUrl: rProf?.motorcycle_photo_url || null,
          carPhotoUrl: rProf?.car_photo_url || null,
          status: profile.status,
        });
      }
      setShowPrintModal(true);
    } catch (err: any) {
      showAlert('ไม่สามารถโหลดข้อมูลใบสมัครได้', err?.message || 'เกิดข้อผิดพลาด');
    } finally {
      setLoadingPrint(false);
    }
  };

  const handleContactSupport = async () => {
    const called = await callPhoneNumber('0637249191', 'ศูนย์ช่วยเหลือ DUMRI');
    if (!called) {
      showAlert(
        'ติดต่อฝ่ายดูแลระบบ DUMRI',
        'กรุณาติดต่อศูนย์ช่วยเหลือ DUMRI ได้ที่เบอร์ 063-724-9191 (ทุกวัน) เพื่อตรวจสอบสถานะบัญชีของคุณ'
      );
    }
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      <DumriBrandHeader
        pageTitle={isCustomerRestricted ? 'สถานะบัญชีลูกค้า' : 'สถานะการสมัคร & ตรวจสอบ'}
        pageSubtitle={
          isCustomerRestricted
            ? 'บัญชีลูกค้าถูกระงับการใช้งาน'
            : `ประเภทบัญชี: ${roleText}`
        }
      />
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        {isCustomerRestricted ? (
          <View style={styles.card}>
            <View style={[styles.iconCircle, styles.iconCircleRejected]}>
              <Text style={styles.icon}>🚫</Text>
            </View>

            <Text style={[styles.title, styles.titleRejected]}>
              {isBanned
                ? 'บัญชีลูกค้าของคุณถูกระงับการใช้งาน'
                : 'บัญชีลูกค้าของคุณถูกระงับชั่วคราว'}
            </Text>

            <View style={[styles.roleBadge, styles.roleBadgeRejected]}>
              <Text style={[styles.roleBadgeText, styles.roleBadgeTextRejected]}>
                ประเภทบัญชี: ลูกค้า • สถานะ: {isBanned ? 'ถูกแบนบัญชี' : 'ถูกระงับบัญชี'}
              </Text>
            </View>

            <View
              style={{
                backgroundColor: '#FFFFFF',
                borderWidth: 1,
                borderColor: '#CBD5E1',
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 7,
                marginBottom: 14,
                width: '100%',
              }}
            >
              <Text style={{ fontSize: 11.5, color: '#64748B', textAlign: 'center', fontWeight: '600' }}>
                บัญชีที่เข้าสู่ระบบอยู่:{' '}
                <Text style={{ color: '#0F172A', fontWeight: '800' }}>{activeAccountIdentity}</Text>
              </Text>
            </View>

            <Text style={styles.description}>
              {isBanned
                ? 'บัญชีลูกค้านี้ถูกระงับการใช้งานตามนโยบายความปลอดภัยของแพลตฟอร์ม DUMRI หากคุณคิดว่าเกิดความผิดพลาดหรือต้องการสอบถามรายละเอียด กรุณาติดต่อฝ่ายดูแลระบบ'
                : 'บัญชีลูกค้านี้ถูกระงับการใช้งานชั่วคราวเพื่อตรวจสอบความปลอดภัย กรุณาติดต่อฝ่ายดูแลระบบ DUMRI เพื่อขอรับการตรวจสอบและปลดระงับ'}
            </Text>

            {effectiveRevisionReason ? (
              <View style={styles.rejectionBox}>
                <Text style={styles.rejectionLabel}>⚠️ รายละเอียดจากผู้ดูแลระบบ:</Text>
                <Text style={styles.rejectionText}>{effectiveRevisionReason}</Text>
              </View>
            ) : null}

            <TouchableOpacity
              style={styles.refreshButton}
              onPress={handleContactSupport}
              activeOpacity={0.85}
            >
              <Text style={styles.refreshButtonText}>
                📞 ติดต่อฝ่ายดูแลระบบ (063-724-9191)
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.refreshButton, styles.refreshButtonSecondary]}
              onPress={handleCheckStatus}
              disabled={refreshing}
              activeOpacity={0.85}
            >
              {refreshing ? (
                <ActivityIndicator color="#0F172A" />
              ) : (
                <Text style={[styles.refreshButtonText, styles.refreshButtonTextSecondary]}>
                  ตรวจสอบสถานะบัญชีอีกครั้ง
                </Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.logoutButton}
              onPress={async () => {
                await signOut();
                router.replace(loginFallbackRoute);
              }}
            >
              <Text style={styles.logoutText}>ออกจากระบบ</Text>
            </TouchableOpacity>
          </View>
        ) : (
        <View style={styles.card}>
          <View style={[styles.iconCircle, (isRejected || isDisqualified || isSuspended) && styles.iconCircleRejected]}>
            <Text style={styles.icon}>
              {isSuspended ? '🚫' : isDisqualified ? '❌' : isRejected ? '⚠️' : isUnsubmittedShell ? '📋' : '⏳'}
            </Text>
          </View>

          <Text style={[styles.title, (isRejected || isDisqualified || isSuspended) && styles.titleRejected]}>
            {isSuspended
              ? 'บัญชีของคุณถูกระงับการใช้งานชั่วคราว'
              : isDisqualified
              ? 'ใบสมัครไม่ผ่านคุณสมบัติ (ถูกยกเลิก)'
              : isRejected
              ? 'เอกสารไม่ผ่านการอนุมัติ (รอแก้ไข)'
              : isUnsubmittedShell
              ? `บัญชีนี้ยังไม่ได้ส่งใบสมัคร${roleText}`
              : 'อยู่ระหว่างการตรวจสอบ (รอตรวจสอบ)'}
          </Text>
          <View style={[styles.roleBadge, (isRejected || isDisqualified || isSuspended) && styles.roleBadgeRejected]}>
            <Text style={[styles.roleBadgeText, (isRejected || isDisqualified || isSuspended) && styles.roleBadgeTextRejected]}>
              ประเภทบัญชี: {roleText} • สถานะ:{' '}
              {isSuspended
                ? 'ถูกระงับบัญชี'
                : isDisqualified
                ? 'ไม่ผ่านคุณสมบัติ'
                : isRejected
                ? 'รอแก้ไข'
                : isUnsubmittedShell
                ? 'ยังไม่ได้กรอกใบสมัคร'
                : 'รอตรวจสอบ'}
            </Text>
          </View>

          <View
            style={{
              backgroundColor: '#FFFFFF',
              borderWidth: 1,
              borderColor: '#CBD5E1',
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 7,
              marginBottom: 14,
              width: '100%',
            }}
          >
            <Text style={{ fontSize: 11.5, color: '#64748B', textAlign: 'center', fontWeight: '600' }}>
              บัญชีที่เข้าสู่ระบบอยู่:{' '}
              <Text style={{ color: '#0F172A', fontWeight: '800' }}>{activeAccountIdentity}</Text>
            </Text>
          </View>

          {/* In-App Notification Alert Banner */}
          {notifications.length > 0 &&
            (notifications[0].type === 'rejection' ||
              notifications[0].type === 'approval' ||
              String((notifications[0] as any)?.data?.event || '').includes('revision')) && (
            <View style={styles.notifBanner}>
              <Text style={styles.notifBannerTitle}>🔔 {notifications[0].title || 'การแจ้งเตือนล่าสุดจากระบบ:'}</Text>
              <Text style={styles.notifBannerText}>{notifications[0].body}</Text>
            </View>
          )}

          <Text style={styles.description}>
            {isSuspended
              ? 'บัญชีของคุณถูกระงับการใช้งานชั่วคราวหรือถูกจำกัดสิทธิ์ตามนโยบายความปลอดภัยของแพลตฟอร์ม กรุณาติดต่อฝ่ายดูแลระบบ DUMRI เพื่อตรวจสอบข้อมูล'
              : isDisqualified
              ? 'ขออภัย ใบสมัครของคุณไม่ผ่านการพิจารณาตามเกณฑ์คุณสมบัติที่ Dumri Delivery กำหนด และระบบได้ยกเลิกใบสมัครของคุณแล้ว'
              : isRejected
              ? 'ผู้ดูแลระบบ (Admin) ได้ตรวจสอบข้อมูลของคุณแล้ว และพบข้อมูลหรือเอกสารที่ต้องดำเนินการแก้ไขเพิ่มเติมเพื่อความถูกต้องและปลอดภัย:'
              : isUnsubmittedShell
              ? `อีเมล/บัญชี (${activeAccountIdentity}) นี้ยังไม่มีประวัติส่งใบสมัคร${roleText}ในระบบ — หากคุณมีบัญชี${roleText}ที่อนุมัติแล้ว (เช่น สมัครไว้ด้วยเบอร์โทรหรืออีเมลอื่น) กด "สลับไปล็อกอินบัญชีอื่น" ด้านล่างได้เลยครับ`
              : 'บัญชีของคุณได้รับการลงทะเบียนเรียบร้อยแล้ว ขณะนี้เจ้าหน้าที่ผู้ดูแลระบบ (Admin) กำลังตรวจสอบข้อมูลและเอกสารเพื่อความปลอดภัยและมาตรฐานของระบบ'}
          </Text>

          {isUnsubmittedShell && (
            <View style={{ width: '100%', gap: 10, marginBottom: 14 }}>
              <TouchableOpacity
                style={styles.refreshButton}
                onPress={async () => {
                  await signOut();
                  router.replace(loginFallbackRoute);
                }}
                activeOpacity={0.85}
              >
                <Text style={styles.refreshButtonText}>
                  🔑 สลับไปล็อกอินบัญชีอื่น (เบอร์โทร / อีเมลที่อนุมัติแล้ว)
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.printButton}
                onPress={() => {
                  if (profile?.role === 'merchant') {
                    router.push('/(auth)/merchant-register?mode=edit' as any);
                  } else {
                    router.push('/(auth)/rider-register?mode=edit' as any);
                  }
                }}
                activeOpacity={0.85}
              >
                <Text style={styles.printButtonText}>
                  📝 กรอกใบสมัคร{roleText}ใหม่สำหรับบัญชีนี้ →
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Rejection / Disqualification Reason Notice Box */}
          {(isRejected || isDisqualified) && (
            <View style={styles.rejectionBox}>
              <Text style={styles.rejectionLabel}>
                {isDisqualified ? '❌ ข้อมูลการพิจารณา:' : '⚠️ รายละเอียดและเหตุผลจากผู้ดูแลระบบ:'}
              </Text>
              <Text style={styles.rejectionText}>
                {effectiveRevisionReason ||
                  (isDisqualified
                    ? 'ไม่ผ่านคุณสมบัติตามเกณฑ์ที่ระบบกำหนด'
                    : 'เอกสารภาพถ่ายไม่ชัดเจน หรือข้อมูลไม่ครบถ้วน กรุณาถ่ายใหม่และแก้ไขข้อมูล')}
              </Text>
            </View>
          )}

          {/* Edit Documents Action Button */}
          {isRejected && (
            <TouchableOpacity
              style={styles.editDocsBtn}
              onPress={() => {
                if (profile?.role === 'merchant') {
                  router.push('/(auth)/merchant-register?mode=edit' as any);
                } else {
                  router.push('/(auth)/rider-register?mode=edit' as any);
                }
              }}
              activeOpacity={0.85}
            >
              <Text style={styles.editDocsBtnText}>📝 ไปแก้ไขเอกสารและส่งข้อมูลใหม่ →</Text>
            </TouchableOpacity>
          )}

          {isDisqualified && !isSuspended && (
            <TouchableOpacity
              style={[styles.editDocsBtn, { backgroundColor: '#FEE2E2', borderWidth: 1, borderColor: '#FCA5A5' }]}
              onPress={() => {
                if (profile?.role === 'merchant') {
                  router.push('/(auth)/merchant-register?mode=edit' as any);
                } else {
                  router.push('/(auth)/rider-register?mode=edit' as any);
                }
              }}
              activeOpacity={0.85}
            >
              <Text style={[styles.editDocsBtnText, { color: '#DC2626' }]}>🔄 ลงทะเบียนสมัครใหม่อีกครั้ง →</Text>
            </TouchableOpacity>
          )}

          {!isRejected && !isDisqualified && !isUnsubmittedShell && (
            <View style={styles.tipBox}>
              <Text style={styles.tipText}>
                💡 เมื่อได้รับการอนุมัติแล้ว คุณจะสามารถเข้าใช้งานระบบและเริ่มรับออเดอร์/งานส่งอาหารได้ทันที
              </Text>
            </View>
          )}

          {/* Suspended Merchant / Rider Contact Support Button */}
          {isSuspended && (
            <TouchableOpacity
              style={styles.refreshButton}
              onPress={handleContactSupport}
              activeOpacity={0.85}
            >
              <Text style={styles.refreshButtonText}>
                📞 ติดต่อฝ่ายดูแลระบบ (063-724-9191)
              </Text>
            </TouchableOpacity>
          )}

          {/* Print A4 Application Button (hidden on suspended/banned accounts) */}
          {!isUnsubmittedShell && !isSuspended && (
            <TouchableOpacity
              style={styles.printButton}
              onPress={handleOpenPrintModal}
              disabled={loadingPrint}
              activeOpacity={0.85}
            >
              {loadingPrint ? (
                <ActivityIndicator color="#0F172A" size="small" />
              ) : (
                <Text style={styles.printButtonText}>🖨️ พิมพ์ใบสมัคร / บันทึก PDF (ขนาด A4)</Text>
              )}
            </TouchableOpacity>
          )}

          {!isUnsubmittedShell && (
            <TouchableOpacity
              style={[styles.refreshButton, isRejected && styles.refreshButtonSecondary]}
              onPress={handleCheckStatus}
              disabled={refreshing}
            >
              {refreshing ? (
                <ActivityIndicator color="#0F172A" />
              ) : (
                <Text style={[styles.refreshButtonText, isRejected && styles.refreshButtonTextSecondary]}>
                  ตรวจเช็กสถานะการอนุมัติ
                </Text>
              )}
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.logoutButton}
            onPress={async () => {
              await signOut();
              router.replace(loginFallbackRoute);
            }}
          >
            <Text style={styles.logoutText}>ออกจากระบบ</Text>
          </TouchableOpacity>
        </View>
        )}
      </ScrollView>

      <ApplicationPrintModal
        visible={showPrintModal}
        onClose={() => setShowPrintModal(false)}
        data={printData}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  scrollView: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  container: {
    flexGrow: 1,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#F8FAFC',
    borderRadius: 20,
    padding: 26,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  iconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  iconCircleRejected: {
    backgroundColor: '#FEE2E2',
    borderColor: '#FCA5A5',
  },
  icon: {
    fontSize: 32,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 8,
    textAlign: 'center',
  },
  titleRejected: {
    color: '#DC2626',
  },
  roleBadge: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
    marginBottom: 16,
  },
  roleBadgeRejected: {
    backgroundColor: '#FEE2E2',
    borderColor: '#FCA5A5',
  },
  roleBadgeText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#854D0E',
  },
  roleBadgeTextRejected: {
    color: '#DC2626',
  },
  description: {
    fontSize: 13,
    color: '#475569',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 16,
  },
  notifBanner: {
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FDBA74',
    borderRadius: 12,
    padding: 12,
    width: '100%',
    marginBottom: 14,
  },
  notifBannerTitle: {
    color: '#C2410C',
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 4,
  },
  notifBannerText: {
    color: '#0F172A',
    fontSize: 12,
    lineHeight: 18,
  },
  rejectionBox: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 12,
    padding: 14,
    width: '100%',
    marginBottom: 16,
  },
  rejectionLabel: {
    color: '#DC2626',
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 4,
  },
  rejectionText: {
    color: '#0F172A',
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
  },
  editDocsBtn: {
    width: '100%',
    backgroundColor: '#FACC15',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  editDocsBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  tipBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    marginBottom: 24,
    width: '100%',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  tipText: {
    fontSize: 12,
    color: '#334155',
    lineHeight: 18,
  },
  refreshButton: {
    width: '100%',
    height: 50,
    backgroundColor: '#FACC15',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  refreshButtonSecondary: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  refreshButtonText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  refreshButtonTextSecondary: {
    color: '#0F172A',
  },
  printButton: {
    width: '100%',
    backgroundColor: '#FEF9C3',
    borderWidth: 1.5,
    borderColor: '#EAB308',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  printButtonText: {
    color: '#854D0E',
    fontSize: 14,
    fontWeight: '800',
  },
  logoutButton: {
    paddingVertical: 10,
  },
  logoutText: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '600',
  },
});
