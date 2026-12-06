import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';

export interface AppPermissionsStatus {
  camera: {
    granted: boolean;
    canAskAgain: boolean;
    status: string;
  };
  mediaLibrary: {
    granted: boolean;
    canAskAgain: boolean;
    status: string;
  };
  requestedAt?: string;
}

class AppPermissionsService {
  private cachedStatus: AppPermissionsStatus = {
    camera: { granted: false, canAskAgain: true, status: 'undetermined' },
    mediaLibrary: { granted: false, canAskAgain: true, status: 'undetermined' },
  };
  private hasRequestedOnStartup = false;

  async checkPermissions(): Promise<AppPermissionsStatus> {
    try {
      const camStatus = await ImagePicker.getCameraPermissionsAsync();
      const libStatus = await ImagePicker.getMediaLibraryPermissionsAsync();
      this.cachedStatus = {
        camera: {
          granted: camStatus.granted,
          canAskAgain: camStatus.canAskAgain,
          status: camStatus.status,
        },
        mediaLibrary: {
          granted: libStatus.granted,
          canAskAgain: libStatus.canAskAgain,
          status: libStatus.status,
        },
      };
      return this.cachedStatus;
    } catch (e) {
      console.warn('checkPermissions error:', e);
      return this.cachedStatus;
    }
  }

  async requestAllPermissions(): Promise<AppPermissionsStatus> {
    try {
      // 1. Request Camera Permission
      let camGranted = false;
      let camStatus = 'undetermined';
      let camCanAskAgain = true;

      try {
        const camRes = await ImagePicker.requestCameraPermissionsAsync();
        camGranted = camRes.granted;
        camStatus = camRes.status;
        camCanAskAgain = camRes.canAskAgain;
      } catch (camErr) {
        console.warn('Native camera perm request err:', camErr);
      }

      // If on Web and not granted yet, invoke navigator.mediaDevices.getUserMedia
      // to trigger the browser's native camera permission prompt ("dumri wants to use your camera")
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
        try {
          const testStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          camGranted = true;
          camStatus = 'granted';
          // Immediately stop all tracks so we don't hold the camera stream open
          testStream.getTracks().forEach((track) => track.stop());
        } catch (webCamErr: any) {
          console.warn('Web getUserMedia camera permission response:', webCamErr?.name || webCamErr?.message);
          if (webCamErr?.name === 'NotAllowedError' || webCamErr?.name === 'PermissionDeniedError') {
            camGranted = false;
            camStatus = 'denied';
          }
        }
      }

      // 2. Request Media Library / Files Permission
      let libGranted = false;
      let libStatus = 'undetermined';
      let libCanAskAgain = true;

      try {
        const libRes = await ImagePicker.requestMediaLibraryPermissionsAsync();
        libGranted = libRes.granted;
        libStatus = libRes.status;
        libCanAskAgain = libRes.canAskAgain;
      } catch (libErr) {
        console.warn('Media library perm request err:', libErr);
      }

      if (Platform.OS === 'web') {
        // Web file input doesn't need explicit OS permission outside browser
        libGranted = true;
        libStatus = 'granted';
      }

      this.cachedStatus = {
        camera: { granted: camGranted, canAskAgain: camCanAskAgain, status: camStatus },
        mediaLibrary: { granted: libGranted, canAskAgain: libCanAskAgain, status: libStatus },
        requestedAt: new Date().toISOString(),
      };
      this.hasRequestedOnStartup = true;
      return this.cachedStatus;
    } catch (err) {
      console.error('requestAllPermissions failed:', err);
      return this.cachedStatus;
    }
  }

  async requestOnStartup(): Promise<AppPermissionsStatus> {
    if (this.hasRequestedOnStartup) {
      return this.cachedStatus;
    }
    return await this.requestAllPermissions();
  }

  getStatus(): AppPermissionsStatus {
    return this.cachedStatus;
  }
}

export const appPermissionsService = new AppPermissionsService();
