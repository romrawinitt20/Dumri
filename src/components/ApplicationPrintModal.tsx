import React, { useEffect } from 'react';
import {
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { showAlert } from '../utils/alert';

export interface ApplicationPrintData {
  applicationId: string;
  role: 'rider' | 'merchant';
  fullName: string;
  phone: string;
  email?: string;
  nationalId?: string;
  submittedAt: string;
  // Merchant specific
  shopName?: string;
  category?: string;
  address?: string;
  prepTimeMinutes?: number;
  openHours?: string;
  // Rider specific
  vehicleType?: 'motorcycle' | 'car' | 'dual';
  motorcycleModel?: string;
  motorcyclePlate?: string;
  motorcycleLicenseNo?: string;
  carModel?: string;
  carPlate?: string;
  carLicenseNo?: string;
  // Bank
  bankName: string;
  bankAccountNo: string;
  bankAccountName: string;
  // Verification Document Photos
  idCardPhotoUrl?: string | null;
  passbookPhotoUrl?: string | null;
  driverLicensePhotoUrl?: string | null;
  motorcycleLicensePhotoUrl?: string | null;
  carLicensePhotoUrl?: string | null;
  vehiclePhotoUrl?: string | null;
  motorcyclePhotoUrl?: string | null;
  carPhotoUrl?: string | null;
  storefrontPhotoUrl?: string | null;
  // Status
  status?: string;
  approvedBy?: string;
  approvedAt?: string;
}

export interface ApplicationPrintModalProps {
  visible: boolean;
  onClose: () => void;
  data: ApplicationPrintData | null;
}

export function ApplicationPrintModal({ visible, onClose, data }: ApplicationPrintModalProps) {
  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const existingStyle = document.getElementById('dumri-print-styles');
      if (!existingStyle) {
        const style = document.createElement('style');
        style.id = 'dumri-print-styles';
        style.innerHTML = `
          @page {
            size: A4 portrait;
            margin: 6mm 8mm;
          }
          @media print {
            html, body {
              margin: 0 !important;
              padding: 0 !important;
              background: #ffffff !important;
              height: 100% !important;
              overflow: hidden !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            body * {
              visibility: hidden !important;
            }
            #dumri-printable-sheet, #dumri-printable-sheet * {
              visibility: visible !important;
            }
            #dumri-printable-sheet {
              position: absolute !important;
              left: 0 !important;
              top: 0 !important;
              width: 100% !important;
              max-width: 195mm !important;
              height: auto !important;
              max-height: 282mm !important;
              margin: 0 auto !important;
              padding: 4mm 6mm !important;
              background: #ffffff !important;
              border: 1.5px solid #0F172A !important;
              box-shadow: none !important;
              box-sizing: border-box !important;
              page-break-after: avoid !important;
              page-break-inside: avoid !important;
            }
            .no-print {
              display: none !important;
            }
          }
        `;
        document.head.appendChild(style);
      }
    }
  }, []);

  if (!data) return null;

  const handlePrint = () => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.print();
    } else {
      showAlert(
        'บันทึกเอกสาร A4',
        'สำหรับการบันทึกเอกสาร A4 ในแอปมือถือ สามารถแคปหน้าจอเอกสารนี้ หรือสั่งพิมพ์ผ่านเบราว์เซอร์ได้ทันที'
      );
    }
  };

  const isRider = data.role === 'rider';
  const isDual = isRider && data.vehicleType === 'dual';
  const roleLabel = isRider ? 'พาร์ทเนอร์ไรเดอร์ส่งอาหาร/เรียกรถ' : 'พาร์ทเนอร์ร้านอาหาร/ร้านค้า';

  const isApproved = data.status === 'active' || data.status === 'approved';
  const isRevision = data.status === 'needs_revision' || data.status === 'rejected';

  const stampColor = isApproved ? '#15803D' : isRevision ? '#B45309' : '#0F172A';
  const stampBg = isApproved ? '#DCFCE7' : isRevision ? '#FEF3C7' : '#FEF9C3';
  const stampBorder = isApproved ? '#86EFAC' : isRevision ? '#FDE68A' : '#FACC15';
  const stampText = isApproved ? '✅ ผ่านการอนุมัติ (APPROVED)' : isRevision ? '⚠️ รอแก้ไขเอกสาร (REVISION)' : '⏳ รอการอนุมัติ (PENDING)';

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <SafeAreaView style={styles.safeContainer}>
          {/* Top Control Bar (Hidden when printing) */}
          <View style={styles.topControlBar}>
            <View>
              <Text style={styles.controlTitle}>แบบฟอร์มใบสมัครทางการ คมชัด 1 หน้าจบ (A4)</Text>
              <Text style={styles.controlSub}>
                แบบที่ 1: ตราประทับสถานะ • ข้อมูล 3 คอลัมน์ • ตารางรูปภาพ 4 ช่อง (2x2 Grid) • ช่องลายมือชื่อ
              </Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity style={styles.printActionBtn} onPress={handlePrint} activeOpacity={0.85}>
                <Text style={styles.printActionBtnText}>🖨️ สั่งพิมพ์ (Print / บันทึก PDF)</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.85}>
                <Text style={styles.closeBtnText}>✕ ปิด</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Printable Scroll Area */}
          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={true}
          >
            {/* The A4 Paper Sheet - Single Page Layout */}
            <View
              // @ts-ignore
              nativeID="dumri-printable-sheet"
              style={styles.a4Sheet}
            >
              {/* 1. หัวเอกสาร: โลโก้ DUMRI + ตราประทับสถานะ + รหัสคำขอสมัคร (Ref ID) + วันเวลา */}
              <View style={styles.docHeader}>
                <View style={styles.docBrandRow}>
                  <View style={styles.logoCircle}>
                    <Text style={styles.logoLetter}>D</Text>
                  </View>
                  <View>
                    <Text style={styles.docBrandName}>DUMRI PLATFORM (ดำริ)</Text>
                    <Text style={styles.docBrandSub}>ใบสมัครพาร์ทเนอร์ทางการ (OFFICIAL APPLICATION FORM) • {roleLabel}</Text>
                  </View>
                </View>

                {/* ตราประทับสถานะ (Stamp Badge) */}
                <View style={[styles.stampBadge, { backgroundColor: stampBg, borderColor: stampBorder }]}>
                  <Text style={[styles.stampBadgeText, { color: stampColor }]}>{stampText}</Text>
                </View>

                {/* รหัสคำขอสมัคร (Ref ID) + วันเวลา */}
                <View style={styles.docMetaRight}>
                  <View style={styles.refBadge}>
                    <Text style={styles.refBadgeText}>Ref ID: {data.applicationId}</Text>
                  </View>
                  <Text style={styles.docDateText}>
                    ยื่น: {data.submittedAt ? new Date(data.submittedAt).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}
                  </Text>
                </View>
              </View>

              <View style={styles.dividerThin} />

              {/* 2. เนื้อหา 3 คอลัมน์กะทัดรัด (3-Column Info Cards) */}
              <View style={styles.threeColRow}>
                {/* Column 1: ข้อมูลส่วนตัว / ร้านค้า */}
                <View style={styles.colCard}>
                  <View style={styles.colHeader}>
                    <Text style={styles.colHeaderIcon}>👤</Text>
                    <Text style={styles.colHeaderTitle}>ข้อมูลส่วนตัว / ร้านค้า</Text>
                  </View>
                  <View style={styles.colBody}>
                    <Text style={styles.colLine}>
                      <Text style={styles.colKey}>ชื่อ-สกุล: </Text>
                      <Text style={styles.colValBold}>{data.fullName || '—'}</Text>
                    </Text>
                    <Text style={styles.colLine}>
                      <Text style={styles.colKey}>เบอร์โทร: </Text>
                      <Text style={styles.colVal}>{data.phone || '—'}</Text>
                    </Text>
                    <Text style={styles.colLine}>
                      <Text style={styles.colKey}>บัตร ปชช.: </Text>
                      <Text style={styles.colVal}>{data.nationalId || '—'}</Text>
                    </Text>
                    {isRider ? (
                      <Text style={styles.colLine}>
                        <Text style={styles.colKey}>สิทธิ์พื้นที่: </Text>
                        <Text style={[styles.colVal, { color: '#059669', fontWeight: '700' }]}>ทุกโซนทั่วประเทศ</Text>
                      </Text>
                    ) : (
                      <>
                        <Text style={styles.colLine}>
                          <Text style={styles.colKey}>ชื่อร้าน: </Text>
                          <Text style={styles.colValBold}>{data.shopName || '—'}</Text>
                        </Text>
                        <Text style={styles.colLine} numberOfLines={1}>
                          <Text style={styles.colKey}>ที่ตั้ง: </Text>
                          <Text style={styles.colVal}>{data.address || '—'}</Text>
                        </Text>
                      </>
                    )}
                  </View>
                </View>

                {/* Column 2: ข้อมูลบัญชีธนาคารรับเงิน */}
                <View style={styles.colCard}>
                  <View style={styles.colHeader}>
                    <Text style={styles.colHeaderIcon}>🏦</Text>
                    <Text style={styles.colHeaderTitle}>บัญชีธนาคารรับเงิน</Text>
                  </View>
                  <View style={styles.colBody}>
                    <Text style={styles.colLine}>
                      <Text style={styles.colKey}>ธนาคาร: </Text>
                      <Text style={styles.colValBold}>{data.bankName || '—'}</Text>
                    </Text>
                    <Text style={styles.colLine}>
                      <Text style={styles.colKey}>เลขบัญชี: </Text>
                      <Text style={[styles.colValBold, { color: '#0F172A', letterSpacing: 0.5 }]}>
                        {data.bankAccountNo || '—'}
                      </Text>
                    </Text>
                    <Text style={styles.colLine}>
                      <Text style={styles.colKey}>ชื่อบัญชี: </Text>
                      <Text style={styles.colVal}>{data.bankAccountName || data.fullName || '—'}</Text>
                    </Text>
                    <Text style={styles.colLine}>
                      <Text style={styles.colKey}>ตรวจสมุด: </Text>
                      <Text style={[styles.colVal, { color: data.passbookPhotoUrl ? '#059669' : '#B45309', fontWeight: '700' }]}>
                        {data.passbookPhotoUrl ? '✓ แนบหลักฐานแล้ว' : 'รอตรวจสอบ'}
                      </Text>
                    </Text>
                  </View>
                </View>

                {/* Column 3: ข้อมูลยานพาหนะ / ประเภทอาหาร */}
                <View style={styles.colCard}>
                  <View style={styles.colHeader}>
                    <Text style={styles.colHeaderIcon}>{isRider ? '🛵' : '🍽️'}</Text>
                    <Text style={styles.colHeaderTitle}>
                      {isRider ? (isDual ? 'ยานพาหนะ (2 คัน)' : 'ยานพาหนะ') : 'ข้อมูลอาหาร/เวลา'}
                    </Text>
                  </View>
                  <View style={styles.colBody}>
                    {isRider ? (
                      isDual ? (
                        <>
                          <Text style={styles.colLine} numberOfLines={1}>
                            <Text style={styles.colKey}>🛵 จยย.: </Text>
                            <Text style={styles.colVal}>{data.motorcycleModel || 'Honda Wave'}</Text>
                          </Text>
                          <Text style={styles.colLine}>
                            <Text style={styles.colKey}>ทะเบียน: </Text>
                            <Text style={styles.colValBold}>{data.motorcyclePlate || '—'}</Text>
                          </Text>
                          <Text style={styles.colLine} numberOfLines={1}>
                            <Text style={styles.colKey}>🚗 รถยนต์: </Text>
                            <Text style={styles.colVal}>{data.carModel || 'Toyota Yaris'}</Text>
                          </Text>
                          <Text style={styles.colLine}>
                            <Text style={styles.colKey}>ทะเบียน: </Text>
                            <Text style={styles.colValBold}>{data.carPlate || '—'}</Text>
                          </Text>
                        </>
                      ) : data.vehicleType === 'car' ? (
                        <>
                          <Text style={styles.colLine}>
                            <Text style={styles.colKey}>รุ่น/สี: </Text>
                            <Text style={styles.colValBold}>{data.carModel || '—'}</Text>
                          </Text>
                          <Text style={styles.colLine}>
                            <Text style={styles.colKey}>ทะเบียน: </Text>
                            <Text style={styles.colValBold}>{data.carPlate || '—'}</Text>
                          </Text>
                          <Text style={styles.colLine}>
                            <Text style={styles.colKey}>ใบขับขี่: </Text>
                            <Text style={styles.colVal}>{data.carLicenseNo || '—'}</Text>
                          </Text>
                        </>
                      ) : (
                        <>
                          <Text style={styles.colLine}>
                            <Text style={styles.colKey}>รุ่น/สี: </Text>
                            <Text style={styles.colValBold}>{data.motorcycleModel || '—'}</Text>
                          </Text>
                          <Text style={styles.colLine}>
                            <Text style={styles.colKey}>ทะเบียน: </Text>
                            <Text style={styles.colValBold}>{data.motorcyclePlate || '—'}</Text>
                          </Text>
                          <Text style={styles.colLine}>
                            <Text style={styles.colKey}>ใบขับขี่: </Text>
                            <Text style={styles.colVal}>{data.motorcycleLicenseNo || '—'}</Text>
                          </Text>
                        </>
                      )
                    ) : (
                      <>
                        <Text style={styles.colLine}>
                          <Text style={styles.colKey}>หมวดหมู่: </Text>
                          <Text style={styles.colValBold}>{data.category || 'อาหารจานเดียว'}</Text>
                        </Text>
                        <Text style={styles.colLine}>
                          <Text style={styles.colKey}>เตรียมอาหาร: </Text>
                          <Text style={styles.colValBold}>{data.prepTimeMinutes ? `${data.prepTimeMinutes} นาที` : '15 นาที'}</Text>
                        </Text>
                        <Text style={styles.colLine}>
                          <Text style={styles.colKey}>รูปแบบ: </Text>
                          <Text style={styles.colVal}>ปรุงสดใหม่ตามสั่ง</Text>
                        </Text>
                      </>
                    )}
                  </View>
                </View>
              </View>

              {/* 3. ตารางรูปภาพ 4 ช่อง (2x2 Grid) จัดสัดส่วนพอดีหน้ากระดาษ */}
              <View style={styles.photoGridCard}>
                <View style={styles.gridSectionHeader}>
                  <Text style={styles.gridSectionTitle}>เอกสารและภาพถ่ายประกอบการยืนยันตัวตน (2x2 Grid)</Text>
                  <Text style={styles.gridSectionSub}>ตรวจทานความถูกต้องคู่ข้อมูลบัตร ประชาชน • สมุดธนาคาร • ใบอนุญาต • ยานพาหนะ/ร้านค้า</Text>
                </View>

                <View style={styles.grid2x2}>
                  {/* Slot 1: รูปถ่ายบัตรประจำตัวประชาชน */}
                  <View style={styles.gridSlot}>
                    <View style={styles.slotHeader}>
                      <Text style={styles.slotTitle}>1. 🪪 รูปถ่ายบัตรประชาชน (หน้าบัตร)</Text>
                    </View>
                    <View style={styles.slotImageBox}>
                      {data.idCardPhotoUrl ? (
                        <Image source={{ uri: data.idCardPhotoUrl }} style={styles.slotImage} resizeMode="contain" />
                      ) : (
                        <View style={styles.noPhotoPlaceholder}>
                          <Text style={styles.noPhotoText}>ไม่มีภาพในระบบ</Text>
                        </View>
                      )}
                    </View>
                  </View>

                  {/* Slot 2: รูปถ่ายหน้าสมุดธนาคาร (Passbook) */}
                  <View style={styles.gridSlot}>
                    <View style={styles.slotHeader}>
                      <Text style={styles.slotTitle}>2. 🏦 รูปถ่ายหน้าสมุดบัญชีธนาคาร</Text>
                    </View>
                    <View style={styles.slotImageBox}>
                      {data.passbookPhotoUrl ? (
                        <Image source={{ uri: data.passbookPhotoUrl }} style={styles.slotImage} resizeMode="contain" />
                      ) : (
                        <View style={styles.noPhotoPlaceholder}>
                          <Text style={styles.noPhotoText}>ไม่มีภาพในระบบ</Text>
                        </View>
                      )}
                    </View>
                  </View>

                  {/* Slot 3: รูปถ่ายใบอนุญาตขับขี่ (หรือ หน้าร้านค้า) */}
                  <View style={styles.gridSlot}>
                    <View style={styles.slotHeader}>
                      <Text style={styles.slotTitle}>
                        {isRider
                          ? isDual
                            ? '3. 🪪 ใบขับขี่ (จยย. + รถยนต์)'
                            : data.vehicleType === 'car'
                            ? '3. 🪪 ใบขับขี่รถยนต์ส่วนบุคคล'
                            : '3. 🪪 ใบขับขี่รถจักรยานยนต์'
                          : '3. 🏪 ภาพถ่ายหน้าร้าน / เมนูแนะนำ'}
                      </Text>
                    </View>
                    <View style={styles.slotImageBox}>
                      {isRider ? (
                        isDual ? (
                          <View style={{ flexDirection: 'row', width: '100%', height: '100%', gap: 4 }}>
                            {data.motorcycleLicensePhotoUrl || data.driverLicensePhotoUrl ? (
                              <Image
                                source={{ uri: (data.motorcycleLicensePhotoUrl || data.driverLicensePhotoUrl)! }}
                                style={[styles.slotImage, { flex: 1 }]}
                                resizeMode="contain"
                              />
                            ) : (
                              <View style={[styles.noPhotoPlaceholder, { flex: 1 }]}>
                                <Text style={styles.noPhotoText}>ไม่มีภาพ จยย.</Text>
                              </View>
                            )}
                            {data.carLicensePhotoUrl ? (
                              <Image
                                source={{ uri: data.carLicensePhotoUrl }}
                                style={[styles.slotImage, { flex: 1 }]}
                                resizeMode="contain"
                              />
                            ) : (
                              <View style={[styles.noPhotoPlaceholder, { flex: 1 }]}>
                                <Text style={styles.noPhotoText}>ไม่มีภาพรถยนต์</Text>
                              </View>
                            )}
                          </View>
                        ) : (() => {
                          const singleLicenseUri =
                            data.vehicleType === 'car'
                              ? data.carLicensePhotoUrl
                              : data.motorcycleLicensePhotoUrl || data.driverLicensePhotoUrl;
                          return singleLicenseUri ? (
                            <Image
                              source={{ uri: singleLicenseUri }}
                              style={styles.slotImage}
                              resizeMode="contain"
                            />
                          ) : (
                            <View style={styles.noPhotoPlaceholder}>
                              <Text style={styles.noPhotoText}>ไม่มีภาพในระบบ</Text>
                            </View>
                          );
                        })()
                      ) : data.storefrontPhotoUrl ? (
                        <Image source={{ uri: data.storefrontPhotoUrl }} style={styles.slotImage} resizeMode="contain" />
                      ) : (
                        <View style={styles.noPhotoPlaceholder}>
                          <Text style={styles.noPhotoText}>ไม่มีภาพในระบบ</Text>
                        </View>
                      )}
                    </View>
                  </View>

                  {/* Slot 4: รูปถ่ายยานพาหนะคู่ป้ายทะเบียน (หรือ ป้ายหน้าร้าน/สินค้า) */}
                  <View style={styles.gridSlot}>
                    <View style={styles.slotHeader}>
                      <Text style={styles.slotTitle}>
                        {isRider
                          ? isDual
                            ? '4. 🛵+🚗 รูปถ่ายรถคู่ป้ายทะเบียน (2 คัน)'
                            : data.vehicleType === 'car'
                            ? '4. 🚗 รูปถ่ายรถยนต์คู่ป้ายทะเบียน'
                            : '4. 🛵 รูปถ่ายรถ จยย. คู่ป้ายทะเบียน'
                          : '4. 🍜 ป้ายหน้าร้าน / เมนูอาหารเด่น'}
                      </Text>
                    </View>
                    <View style={styles.slotImageBox}>
                      {isRider ? (
                        isDual ? (
                          <View style={{ flexDirection: 'row', width: '100%', height: '100%', gap: 4 }}>
                            {data.motorcyclePhotoUrl || data.vehiclePhotoUrl ? (
                              <Image
                                source={{ uri: (data.motorcyclePhotoUrl || data.vehiclePhotoUrl)! }}
                                style={[styles.slotImage, { flex: 1 }]}
                                resizeMode="contain"
                              />
                            ) : (
                              <View style={[styles.noPhotoPlaceholder, { flex: 1 }]}>
                                <Text style={styles.noPhotoText}>ไม่มีภาพ จยย.</Text>
                              </View>
                            )}
                            {data.carPhotoUrl ? (
                              <Image
                                source={{ uri: data.carPhotoUrl }}
                                style={[styles.slotImage, { flex: 1 }]}
                                resizeMode="contain"
                              />
                            ) : (
                              <View style={[styles.noPhotoPlaceholder, { flex: 1 }]}>
                                <Text style={styles.noPhotoText}>ไม่มีภาพรถยนต์</Text>
                              </View>
                            )}
                          </View>
                        ) : (() => {
                          const singleVehicleUri =
                            data.vehicleType === 'car'
                              ? data.carPhotoUrl
                              : data.motorcyclePhotoUrl || data.vehiclePhotoUrl;
                          return singleVehicleUri ? (
                            <Image
                              source={{ uri: singleVehicleUri }}
                              style={styles.slotImage}
                              resizeMode="contain"
                            />
                          ) : (
                            <View style={styles.noPhotoPlaceholder}>
                              <Text style={styles.noPhotoText}>ไม่มีภาพในระบบ</Text>
                            </View>
                          );
                        })()
                      ) : data.storefrontPhotoUrl ? (
                        <Image source={{ uri: data.storefrontPhotoUrl }} style={styles.slotImage} resizeMode="contain" />
                      ) : (
                        <View style={styles.noPhotoPlaceholder}>
                          <Text style={styles.noPhotoText}>ไม่มีภาพในระบบ</Text>
                        </View>
                      )}
                    </View>
                  </View>
                </View>
              </View>

              {/* 4. ท้ายเอกสาร: ข้อความรับรอง + ช่องลายมือชื่อผู้สมัคร + ช่องลายมือชื่อเจ้าหน้าที่แอดมิน */}
              <View style={styles.signatureSection}>
                <Text style={styles.legalNoticeText}>
                  ข้าพเจ้าขอรับรองว่าข้อมูล เอกสาร และภาพถ่ายทั้งหมดข้างต้นเป็นความจริงทุกประการ ยินยอมปฏิบัติตามมาตรฐานการบริการ กฎหมาย PDPA และข้อตกลงแพลตฟอร์ม DUMRI
                </Text>

                <View style={styles.signatureRow}>
                  {/* ช่องลายมือชื่อผู้สมัคร */}
                  <View style={styles.signBox}>
                    <View style={styles.signLine} />
                    <Text style={styles.signNameText}>ลงชื่อ ({data.fullName || '................................................'})</Text>
                    <Text style={styles.signRoleText}>ผู้สมัครพาร์ทเนอร์ DUMRI</Text>
                    <Text style={styles.signDateText}>วันที่: ................................................</Text>
                  </View>

                  {/* ช่องลายมือชื่อเจ้าหน้าที่แอดมินผู้อนุมัติ */}
                  <View style={styles.signBox}>
                    <View style={styles.signLine} />
                    <Text style={styles.signNameText}>
                      ลงชื่อ ({data.approvedBy || 'ฝ่ายตรวจสอบและอนุมัติ'})
                    </Text>
                    <Text style={styles.signRoleText}>เจ้าหน้าที่ฝ่ายตรวจสอบคุณสมบัติและอนุมัติระบบ</Text>
                    <Text style={styles.signDateText}>
                      วันที่อนุมัติ: {data.approvedAt ? new Date(data.approvedAt).toLocaleDateString('th-TH') : '................................................'}
                    </Text>
                  </View>
                </View>
              </View>

              {/* Footer Notice */}
              <View style={styles.docFooter}>
                <Text style={styles.docFooterText}>
                  เอกสารทางราชการและสัญญาดิจิทัล · DUMRI PLATFORM (THAI OFF-LINE/ON-LINE SYSTEM) · สิทธิประโยชน์ผู้ถือเหรียญและพาร์ทเนอร์
                </Text>
              </View>
            </View>
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.8)',
  },
  safeContainer: {
    flex: 1,
  },
  topControlBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#0F172A',
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  controlTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#F8FAFC',
  },
  controlSub: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 2,
  },
  printActionBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  printActionBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  closeBtn: {
    backgroundColor: '#334155',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  closeBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  scrollArea: {
    flex: 1,
    backgroundColor: '#334155',
  },
  scrollContent: {
    padding: 16,
    alignItems: 'center',
  },
  a4Sheet: {
    width: '100%',
    maxWidth: 820,
    backgroundColor: '#FFFFFF',
    borderRadius: 6,
    padding: 20,
    borderWidth: 1.5,
    borderColor: '#0F172A',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 8,
  },
  docHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  docBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1.5,
  },
  logoCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FACC15',
    borderWidth: 2,
    borderColor: '#EAB308',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoLetter: {
    fontSize: 20,
    fontWeight: '900',
    color: '#0F172A',
  },
  docBrandName: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
  },
  docBrandSub: {
    fontSize: 10,
    color: '#64748B',
    marginTop: 1,
  },
  stampBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stampBadgeText: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  docMetaRight: {
    alignItems: 'flex-end',
    flex: 1,
  },
  refBadge: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
    marginBottom: 2,
  },
  refBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0F172A',
  },
  docDateText: {
    fontSize: 10,
    color: '#64748B',
  },
  dividerThin: {
    height: 1.5,
    backgroundColor: '#0F172A',
    marginVertical: 10,
  },
  threeColRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  colCard: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 6,
    padding: 8,
  },
  colHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingBottom: 4,
    marginBottom: 6,
  },
  colHeaderIcon: {
    fontSize: 12,
  },
  colHeaderTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0F172A',
  },
  colBody: {
    gap: 3,
  },
  colLine: {
    fontSize: 10,
    lineHeight: 14,
  },
  colKey: {
    color: '#64748B',
    fontWeight: '600',
  },
  colVal: {
    color: '#334155',
    fontWeight: '600',
  },
  colValBold: {
    color: '#0F172A',
    fontWeight: '800',
  },
  photoGridCard: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 6,
    padding: 8,
    backgroundColor: '#FFFFFF',
    marginBottom: 10,
  },
  gridSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    paddingBottom: 4,
  },
  gridSectionTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0F172A',
  },
  gridSectionSub: {
    fontSize: 9,
    color: '#94A3B8',
  },
  grid2x2: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  gridSlot: {
    width: '49%',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 4,
    padding: 4,
    backgroundColor: '#F8FAFC',
  },
  slotHeader: {
    marginBottom: 4,
  },
  slotTitle: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1E293B',
  },
  slotImageBox: {
    width: '100%',
    height: 105,
    backgroundColor: '#FFFFFF',
    borderRadius: 3,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  slotImage: {
    width: '100%',
    height: '100%',
    backgroundColor: '#FFFFFF',
  },
  noPhotoPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  noPhotoText: {
    fontSize: 10,
    color: '#94A3B8',
    fontWeight: '600',
  },
  signatureSection: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 6,
    padding: 8,
    backgroundColor: '#FAFAFA',
    marginBottom: 6,
  },
  legalNoticeText: {
    fontSize: 9,
    color: '#475569',
    lineHeight: 13,
    marginBottom: 10,
    textAlign: 'center',
  },
  signatureRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
  },
  signBox: {
    alignItems: 'center',
    width: 220,
  },
  signLine: {
    width: 170,
    borderBottomWidth: 1,
    borderBottomColor: '#64748B',
    marginBottom: 4,
  },
  signNameText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#0F172A',
  },
  signRoleText: {
    fontSize: 9,
    color: '#64748B',
    marginTop: 1,
  },
  signDateText: {
    fontSize: 9,
    color: '#64748B',
    marginTop: 3,
  },
  docFooter: {
    alignItems: 'center',
    paddingTop: 4,
  },
  docFooterText: {
    fontSize: 8.5,
    color: '#94A3B8',
  },
});
