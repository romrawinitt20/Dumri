import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, SafeAreaView, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { getUserNotifications, UserNotificationItem } from '../src/services/notificationService';

export default function PendingApprovalScreen() {
  const { profile, refreshProfile, signOut } = useAuth();
  const [refreshing, setRefreshing] = useState(false);
  const [notifications, setNotifications] = useState<UserNotificationItem[]>([]);
  const router = useRouter();

  const isDisqualified = profile?.status === 'disqualified';
  const isRejected = (profile?.status === 'rejected' || profile?.status === 'needs_revision') && !isDisqualified;
  const roleText = profile?.role === 'merchant' ? 'ร้านอาหาร' : 'ไรเดอร์ส่งอาหาร';

  useEffect(() => {
    if (profile?.id) {
      getUserNotifications(profile.id).then(setNotifications);
    }
  }, [profile?.id]);

  const handleCheckStatus = async () => {
    setRefreshing(true);
    await refreshProfile();
    if (profile?.id) {
      const notifs = await getUserNotifications(profile.id);
      setNotifications(notifs);
    }
    setRefreshing(false);

    if (profile?.status === 'active') {
      if (profile.role === 'merchant') router.replace('/(merchant)');
      else if (profile.role === 'rider') router.replace('/(rider)');
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <View style={styles.card}>
          <View style={[styles.iconCircle, (isRejected || isDisqualified) && styles.iconCircleRejected]}>
            <Text style={styles.icon}>{isDisqualified ? '❌' : isRejected ? '⚠️' : '⏳'}</Text>
          </View>

          <Text style={[styles.title, (isRejected || isDisqualified) && styles.titleRejected]}>
            {isDisqualified
              ? 'ใบสมัครไม่ผ่านคุณสมบัติ (ถูกยกเลิก)'
              : isRejected
              ? 'เอกสารไม่ผ่านการอนุมัติ (รอแก้ไข)'
              : 'อยู่ระหว่างการตรวจสอบ (รอตรวจสอบ)'}
          </Text>
          <View style={[styles.roleBadge, (isRejected || isDisqualified) && styles.roleBadgeRejected]}>
            <Text style={[styles.roleBadgeText, (isRejected || isDisqualified) && styles.roleBadgeTextRejected]}>
              บทบาท: {roleText} • สถานะ: {isDisqualified ? 'ไม่ผ่านคุณสมบัติ' : isRejected ? 'รอแก้ไข' : 'รอตรวจสอบ'}
            </Text>
          </View>

          {/* In-App Notification Alert Banner */}
          {notifications.length > 0 && notifications[0].type === 'rejection' && (
            <View style={styles.notifBanner}>
              <Text style={styles.notifBannerTitle}>🔔 การแจ้งเตือนล่าสุดจากระบบ:</Text>
              <Text style={styles.notifBannerText}>{notifications[0].body}</Text>
            </View>
          )}

          <Text style={styles.description}>
            {isDisqualified
              ? 'ขออภัย ใบสมัครของคุณไม่ผ่านการพิจารณาตามเกณฑ์คุณสมบัติที่ Dumri Delivery กำหนด และระบบได้ยกเลิกใบสมัครของคุณแล้ว'
              : isRejected
              ? 'ผู้ดูแลระบบ (Admin) ได้ตรวจสอบข้อมูลของคุณแล้ว และพบข้อมูลหรือเอกสารที่ต้องดำเนินการแก้ไขเพิ่มเติมเพื่อความถูกต้องและปลอดภัย:'
              : 'บัญชีของคุณได้รับการลงทะเบียนเรียบร้อยแล้ว ขณะนี้เจ้าหน้าที่ผู้ดูแลระบบ (Admin) กำลังตรวจสอบข้อมูลและเอกสารเพื่อความปลอดภัยและมาตรฐานของระบบ'}
          </Text>

          {/* Rejection / Disqualification Reason Notice Box */}
          {(isRejected || isDisqualified) && (
            <View style={styles.rejectionBox}>
              <Text style={styles.rejectionLabel}>
                {isDisqualified ? '❌ ข้อมูลการพิจารณา:' : '⚠️ รายละเอียดและเหตุผลจากผู้ดูแลระบบ:'}
              </Text>
              <Text style={styles.rejectionText}>
                {profile?.rejection_reason ||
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
                  router.replace('/(auth)/merchant-register');
                } else {
                  router.replace('/(auth)/rider-register');
                }
              }}
              activeOpacity={0.85}
            >
              <Text style={styles.editDocsBtnText}>📝 ไปแก้ไขเอกสารและส่งข้อมูลใหม่ →</Text>
            </TouchableOpacity>
          )}

          {isDisqualified && (
            <TouchableOpacity
              style={[styles.editDocsBtn, { backgroundColor: '#3F1212', borderColor: '#EF4444' }]}
              onPress={() => {
                if (profile?.role === 'merchant') {
                  router.replace('/(auth)/merchant-register');
                } else {
                  router.replace('/(auth)/rider-register');
                }
              }}
              activeOpacity={0.85}
            >
              <Text style={[styles.editDocsBtnText, { color: '#FCA5A5' }]}>🔄 ลงทะเบียนสมัครใหม่อีกครั้ง →</Text>
            </TouchableOpacity>
          )}

          {!isRejected && !isDisqualified && (
            <View style={styles.tipBox}>
              <Text style={styles.tipText}>
                💡 เมื่อได้รับการอนุมัติแล้ว คุณจะสามารถเข้าใช้งานระบบและเริ่มรับออเดอร์/งานส่งอาหารได้ทันที
              </Text>
            </View>
          )}

          <TouchableOpacity
            style={[styles.refreshButton, isRejected && styles.refreshButtonSecondary]}
            onPress={handleCheckStatus}
            disabled={refreshing}
          >
            {refreshing ? (
              <ActivityIndicator color={isRejected ? '#FFFFFF' : '#000000'} />
            ) : (
              <Text style={[styles.refreshButtonText, isRejected && styles.refreshButtonTextSecondary]}>
                ตรวจเช็กสถานะการอนุมัติ
              </Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
            <Text style={styles.logoutText}>ออกจากระบบ</Text>
          </TouchableOpacity>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#050505',
  },
  container: {
    flex: 1,
    backgroundColor: '#050505',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#121214',
    borderRadius: 20,
    padding: 26,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#222225',
  },
  iconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#1C1917',
    borderWidth: 1,
    borderColor: '#44403C',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  iconCircleRejected: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    borderColor: '#EF4444',
  },
  icon: {
    fontSize: 32,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8,
    textAlign: 'center',
  },
  titleRejected: {
    color: '#EF4444',
  },
  roleBadge: {
    backgroundColor: 'rgba(250, 204, 21, 0.15)',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
    marginBottom: 16,
  },
  roleBadgeRejected: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
  },
  roleBadgeText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FACC15',
  },
  roleBadgeTextRejected: {
    color: '#EF4444',
  },
  description: {
    fontSize: 13,
    color: '#A1A1AA',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 16,
  },
  notifBanner: {
    backgroundColor: '#271710',
    borderWidth: 1,
    borderColor: '#F97316',
    borderRadius: 12,
    padding: 12,
    width: '100%',
    marginBottom: 14,
  },
  notifBannerTitle: {
    color: '#FB923C',
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 4,
  },
  notifBannerText: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 18,
  },
  rejectionBox: {
    backgroundColor: '#1E1214',
    borderWidth: 1,
    borderColor: '#EF4444',
    borderRadius: 12,
    padding: 14,
    width: '100%',
    marginBottom: 16,
  },
  rejectionLabel: {
    color: '#EF4444',
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 4,
  },
  rejectionText: {
    color: '#FFFFFF',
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
    backgroundColor: '#18181B',
    borderRadius: 12,
    padding: 14,
    marginBottom: 24,
    width: '100%',
    borderWidth: 1,
    borderColor: '#27272A',
  },
  tipText: {
    fontSize: 12,
    color: '#D4D4D8',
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
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  refreshButtonText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  refreshButtonTextSecondary: {
    color: '#FFFFFF',
  },
  logoutButton: {
    paddingVertical: 10,
  },
  logoutText: {
    color: '#71717A',
    fontSize: 13,
    fontWeight: '600',
  },
});
