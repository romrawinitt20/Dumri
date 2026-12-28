import React, { useEffect, useRef, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
  Image,
  ActivityIndicator,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSafeSheetPadding } from '../hooks/useSafeSheetPadding';
import { makeFontStyle } from '../theme/typography';

interface LiveCameraModalProps {
  visible: boolean;
  onClose: () => void;
  onCapture: (photoUri: string, base64?: string | null) => void;
  title: string;
  subtitle?: string;
  facingMode?: 'environment' | 'user';
  confirmButtonText?: string;
}

export const LiveCameraModal: React.FC<LiveCameraModalProps> = ({
  visible,
  onClose,
  onCapture,
  title,
  subtitle = 'จัดวางอาหารหรือจุดส่งมอบให้อยู่ในกรอบภาพ',
  facingMode = 'environment',
  confirmButtonText = '✅ ยืนยันใช้รูปนี้',
}) => {
  const insets = useSafeAreaInsets();
  const bottomSafePad = useSafeSheetPadding(16);
  const topSafePad = Math.max(insets.top || 0, Platform.OS === 'ios' ? 48 : 34) + 10;
  const [currentFacingMode, setCurrentFacingMode] = useState<'environment' | 'user'>(facingMode);
  const [stream, setStream] = useState<any>(null);
  const streamRef = useRef<any>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [loadingCamera, setLoadingCamera] = useState<boolean>(false);
  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);
  const [capturedBase64, setCapturedBase64] = useState<string | null>(null);
  const [isFlashActive, setIsFlashActive] = useState<boolean>(false);

  const videoRef = useRef<any>(null);

  // Initialize live camera stream when visible (strictly live camera only — no gallery bypass or synthetic fallback!)
  useEffect(() => {
    let active = true;
    if (!visible) {
      stopCameraStream();
      setCapturedPhoto(null);
      setCapturedBase64(null);
      setCameraError(null);
      return;
    }

    if (Platform.OS === 'web') {
      startWebCamera(() => active);
    } else {
      launchNativeCamera();
    }

    return () => {
      active = false;
      stopCameraStream();
    };
  }, [visible, currentFacingMode]);

  const stopCameraStream = () => {
    const current = streamRef.current;
    if (current) {
      try {
        current.getTracks().forEach((track: any) => track.stop());
      } catch {}
      streamRef.current = null;
    }
    if (videoRef.current?.srcObject) {
      videoRef.current.srcObject = null;
    }
    setStream(null);
  };

  const startWebCamera = async (isActive?: () => boolean) => {
    setLoadingCamera(true);
    setCameraError(null);
    stopCameraStream();

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('เบราว์เซอร์นี้ไม่รองรับการเปิดกล้องสด กรุณาเปิดผ่านมือถือหรือเบราว์เซอร์ที่อนุญาตกล้อง');
      setLoadingCamera(false);
      return;
    }

    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: currentFacingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      if (isActive && !isActive()) {
        setLoadingCamera(false);
        try {
          mediaStream.getTracks().forEach((track: any) => track.stop());
        } catch {}
        return;
      }

      streamRef.current = mediaStream;
      setStream(mediaStream);
      setLoadingCamera(false);

      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
        videoRef.current.play().catch(() => {});
      }
    } catch (err: any) {
      console.warn('getUserMedia error:', err);
      if (err?.name === 'NotAllowedError') {
        setCameraError('ยังไม่ได้รับสิทธิ์เข้าถึงกล้อง กรุณากดอนุญาตกล้องสดเพื่อถ่ายหลักฐานงานจริง');
      } else if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
        setCameraError('ไม่พบอุปกรณ์กล้องบนเครื่องนี้ (ระบบบังคับถ่ายภาพสดจากกล้องเท่านั้นเพื่อป้องกันภาพปลอม)');
      } else {
        setCameraError(err?.message || 'ไม่สามารถเปิดกล้องสดได้ กรุณาลองใหม่');
      }
      setLoadingCamera(false);
    }
  };

  // Attach stream when video element renders
  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
      videoRef.current.play().catch(() => {});
    }
  }, [stream]);

  const launchNativeCamera = async () => {
    setCameraError(null);
    setLoadingCamera(true);
    try {
      const camPerm = await ImagePicker.requestCameraPermissionsAsync();
      if (!camPerm.granted) {
        setLoadingCamera(false);
        setCameraError('กรุณาอนุญาตให้แอปเข้าถึงกล้องถ่ายภาพในการตั้งค่าเครื่อง แล้วกดปุ่มถ่ายภาพอีกครั้ง');
        return;
      }

      if (Platform.OS === 'ios') {
        await new Promise((r) => setTimeout(r, 280));
      }

      const res = await ImagePicker.launchCameraAsync({
        allowsEditing: false,
        quality: 0.38,
        base64: true,
        cameraType:
          currentFacingMode === 'user'
            ? ImagePicker.CameraType.front
            : ImagePicker.CameraType.back,
      });

      setLoadingCamera(false);
      if (res && !res.canceled && res.assets && res.assets.length > 0) {
        setCapturedPhoto(res.assets[0].uri);
        setCapturedBase64(res.assets[0].base64 ?? null);
      } else {
        onClose();
      }
    } catch (err: any) {
      setLoadingCamera(false);
      setCameraError(err?.message || 'ไม่สามารถเปิดกล้องได้ กรุณากดลองเชื่อมต่อใหม่');
    }
  };

  const handleToggleFacingMode = () => {
    setCurrentFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  };

  const handleShutterSnap = () => {
    if (Platform.OS !== 'web') {
      void launchNativeCamera();
      return;
    }

    // Flash animation effect
    setIsFlashActive(true);
    setTimeout(() => setIsFlashActive(false), 120);

    if (Platform.OS === 'web') {
      try {
        const video = videoRef.current;
        let photoDataUrl = '';

        if (video && video.videoWidth && video.videoHeight) {
          const canvas = document.createElement('canvas');
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            // Draw a subtle timestamp watermark
            ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
            ctx.fillRect(10, canvas.height - 40, 320, 30);
            ctx.fillStyle = '#FFFFFF';
            ctx.font = '14px sans-serif';
            ctx.fillText(
              `Dumri Delivery • ${new Date().toLocaleDateString('th-TH')} ${new Date().toLocaleTimeString('th-TH')}`,
              16,
              canvas.height - 20
            );
            photoDataUrl = canvas.toDataURL('image/jpeg', 0.6);
          }
        }

        // Strictly require a real live video frame (never generate synthetic/fake proof images!)
        if (!photoDataUrl) {
          setCameraError('ยังไม่พบภาพจากกล้องสด กรุณาอนุญาตกล้องและรอภาพขึ้นก่อนกดถ่าย');
          return;
        }

        setCapturedPhoto(photoDataUrl);
        setCapturedBase64(photoDataUrl);
        stopCameraStream();
      } catch (err: any) {
        console.error('Snap error:', err);
        setCameraError(err?.message || 'ไม่สามารถบันทึกภาพจากกล้องสดได้');
      }
    }
  };

  const handleRetake = () => {
    setCapturedPhoto(null);
    setCapturedBase64(null);
    if (Platform.OS === 'web') {
      startWebCamera();
    } else {
      launchNativeCamera();
    }
  };

  const handleConfirmPhoto = () => {
    if (capturedPhoto) {
      onCapture(capturedPhoto, capturedBase64);
      onClose();
    }
  };

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent statusBarTranslucent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        {/* Flash animation layer */}
        {isFlashActive && <View style={styles.flashLayer} />}

        {/* Top Header Bar */}
        <View style={[styles.headerBar, { paddingTop: topSafePad }]}>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={styles.liveDot} />
              <Text style={styles.headerTitle}>{title}</Text>
            </View>
            <Text style={styles.headerSub}>{subtitle}</Text>
          </View>
          <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.8}>
            <Text style={styles.closeBtnText}>✕</Text>
          </TouchableOpacity>
        </View>

        {/* Camera Viewfinder Area */}
        <View style={styles.viewfinderContainer}>
          {capturedPhoto ? (
            // Photo Preview Screen
            <View style={styles.previewContainer}>
              <Image source={{ uri: capturedPhoto }} style={styles.previewImage} resizeMode="contain" />
              <View style={styles.previewBadge}>
                <Text style={styles.previewBadgeText}>✓ บันทึกภาพเรียบร้อยแล้ว ตรวจสอบภาพก่อนยืนยัน</Text>
              </View>
            </View>
          ) : (
            // Live Camera Screen
            <View style={styles.liveCameraWrapper}>
              {Platform.OS === 'web' && (
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: '#000000',
                    position: 'relative',
                    overflow: 'hidden',
                  }}
                >
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      transform: currentFacingMode === 'user' ? 'scaleX(-1)' : 'none',
                    }}
                  />
                </div>
              )}

              {loadingCamera && (
                <View style={styles.loadingOverlay}>
                  <ActivityIndicator size="large" color="#FACC15" />
                  <Text style={styles.loadingText}>กำลังเชื่อมต่อกล้องถ่ายภาพ...</Text>
                </View>
              )}

              {/* Viewfinder Target Framing Overlay */}
              <View style={styles.framingOverlay} pointerEvents="none">
                <View style={styles.frameCornerTopLeft} />
                <View style={styles.frameCornerTopRight} />
                <View style={styles.frameCornerBottomLeft} />
                <View style={styles.frameCornerBottomRight} />
                <View style={styles.frameCenterTarget}>
                  <Text style={styles.frameTargetText}>📷 เล็งกล้องไปที่อาหารหรือจุดส่ง</Text>
                </View>
              </View>

              {/* Camera Switch Button */}
              {Platform.OS === 'web' && (
                <TouchableOpacity
                  style={styles.switchCameraBtn}
                  onPress={handleToggleFacingMode}
                  activeOpacity={0.8}
                >
                  <Text style={styles.switchCameraText}>
                    🔄 สลับกล้อง ({currentFacingMode === 'environment' ? 'หลัง' : 'หน้า'})
                  </Text>
                </TouchableOpacity>
              )}

              {/* Status info if camera has error */}
              {cameraError && (
                <View style={styles.cameraErrorBanner}>
                  <Text style={styles.cameraErrorText}>⚠️ {cameraError}</Text>
                  <TouchableOpacity
                    style={styles.retryCameraBtn}
                    onPress={() => {
                      if (Platform.OS === 'web') {
                        void startWebCamera();
                      } else {
                        void launchNativeCamera();
                      }
                    }}
                  >
                    <Text style={styles.retryCameraText}>🔄 ลองเชื่อมต่อใหม่</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}
        </View>

        {/* Bottom Shutter & Action Bar (Live camera capture only — no gallery bypass) */}
        <View style={[styles.bottomBar, { paddingBottom: bottomSafePad }]}>
          {capturedPhoto ? (
            <View style={styles.confirmActionsRow}>
              <TouchableOpacity style={styles.retakeBtn} onPress={handleRetake} activeOpacity={0.8}>
                <Text style={styles.retakeBtnText}>🔄 ถ่ายใหม่</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.confirmPhotoBtn}
                onPress={handleConfirmPhoto}
                activeOpacity={0.8}
              >
                <Text style={styles.confirmPhotoText}>{confirmButtonText}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.shutterActionsRow}>
              <View style={{ width: 80, alignItems: 'center' }}>
                <Text style={styles.shutterLabel}>กล้องสดเท่านั้น</Text>
              </View>

              {/* Big Circular Camera Shutter Button */}
              <TouchableOpacity
                style={[styles.shutterOuterRing, !stream && Platform.OS === 'web' && { opacity: 0.45 }]}
                disabled={!stream && Platform.OS === 'web'}
                onPress={handleShutterSnap}
                activeOpacity={0.7}
              >
                <View style={styles.shutterInnerCircle}>
                  <Text style={{ fontSize: 24 }}>📸</Text>
                </View>
              </TouchableOpacity>

              <View style={{ width: 80, alignItems: 'center' }}>
                <Text style={styles.shutterLabel}>กดถ่ายภาพ</Text>
              </View>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    backgroundColor: '#000000',
    justifyContent: 'space-between',
  },
  flashLayer: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#FFFFFF',
    zIndex: 9999,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: Platform.OS === 'ios' ? 54 : 18,
    paddingBottom: 14,
    backgroundColor: '#0B0B0B',
    borderBottomWidth: 1,
    borderBottomColor: '#27272A',
    zIndex: 20,
  },
  liveDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#22C55E',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    ...makeFontStyle('800'),
  },
  headerSub: {
    color: '#A1A1AA',
    fontSize: 12,
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#27272A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    color: '#FFFFFF',
    fontSize: 18,
    ...makeFontStyle('700'),
  },
  viewfinderContainer: {
    flex: 1,
    backgroundColor: '#050505',
    position: 'relative',
    overflow: 'hidden',
  },
  liveCameraWrapper: {
    flex: 1,
    position: 'relative',
    backgroundColor: '#000000',
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.85)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    zIndex: 15,
  },
  loadingText: {
    color: '#FACC15',
    fontSize: 14,
    ...makeFontStyle('700'),
  },
  framingOverlay: {
    ...StyleSheet.absoluteFill,
    margin: 28,
    borderWidth: 2,
    borderColor: 'rgba(250, 204, 21, 0.35)',
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 10,
  },
  frameCornerTopLeft: {
    position: 'absolute',
    top: -2,
    left: -2,
    width: 32,
    height: 32,
    borderTopWidth: 4,
    borderLeftWidth: 4,
    borderColor: '#FACC15',
    borderTopLeftRadius: 16,
  },
  frameCornerTopRight: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 32,
    height: 32,
    borderTopWidth: 4,
    borderRightWidth: 4,
    borderColor: '#FACC15',
    borderTopRightRadius: 16,
  },
  frameCornerBottomLeft: {
    position: 'absolute',
    bottom: -2,
    left: -2,
    width: 32,
    height: 32,
    borderBottomWidth: 4,
    borderLeftWidth: 4,
    borderColor: '#FACC15',
    borderBottomLeftRadius: 16,
  },
  frameCornerBottomRight: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 32,
    height: 32,
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderColor: '#FACC15',
    borderBottomRightRadius: 16,
  },
  frameCenterTarget: {
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  frameTargetText: {
    color: '#E4E4E7',
    fontSize: 13,
    ...makeFontStyle('600'),
  },
  switchCameraBtn: {
    position: 'absolute',
    top: 14,
    right: 14,
    backgroundColor: 'rgba(24, 24, 27, 0.85)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#3F3F46',
    zIndex: 25,
  },
  switchCameraText: {
    color: '#FFFFFF',
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  cameraErrorBanner: {
    position: 'absolute',
    bottom: 14,
    left: 14,
    right: 14,
    backgroundColor: 'rgba(24, 24, 27, 0.95)',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#F59E0B',
    alignItems: 'center',
    gap: 8,
    zIndex: 25,
  },
  cameraErrorText: {
    color: '#FDE68A',
    fontSize: 12,
    textAlign: 'center',
    ...makeFontStyle('500'),
  },
  retryCameraBtn: {
    backgroundColor: '#F59E0B',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
  },
  retryCameraText: {
    color: '#000000',
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  previewContainer: {
    flex: 1,
    backgroundColor: '#000000',
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  previewBadge: {
    position: 'absolute',
    bottom: 16,
    backgroundColor: 'rgba(34, 197, 94, 0.9)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
  },
  previewBadgeText: {
    color: '#FFFFFF',
    fontSize: 13,
    ...makeFontStyle('700'),
  },
  bottomBar: {
    backgroundColor: '#0E0E0E',
    borderTopWidth: 1,
    borderTopColor: '#27272A',
    paddingVertical: 18,
    paddingHorizontal: 24,
    paddingBottom: Platform.OS === 'ios' ? 36 : 20,
  },
  shutterActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pickFileSmallBtn: {
    width: 80,
    paddingVertical: 8,
    backgroundColor: '#1E1E24',
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  pickFileSmallText: {
    color: '#D4D4D8',
    fontSize: 12,
    ...makeFontStyle('600'),
  },
  shutterOuterRing: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 4,
    borderColor: '#FACC15',
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterInnerCircle: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterLabel: {
    color: '#A1A1AA',
    fontSize: 12,
    ...makeFontStyle('600'),
  },
  confirmActionsRow: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  retakeBtn: {
    flex: 1,
    backgroundColor: '#27272A',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  retakeBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    ...makeFontStyle('700'),
  },
  confirmPhotoBtn: {
    flex: 2,
    backgroundColor: '#22C55E',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  confirmPhotoText: {
    color: '#FFFFFF',
    fontSize: 15,
    ...makeFontStyle('800'),
  },
});
