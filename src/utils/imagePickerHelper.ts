import { Alert, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { showAlert } from './alert';
import {
  compressImageIfPossible,
  getCompressionPresetConfig,
  type ImageCompressionPreset,
} from './imageCompression';

export interface PickImageOptions {
  title?: string;
  message?: string;
  allowsEditing?: boolean;
  aspect?: [number, number];
  quality?: number;
  preset?: ImageCompressionPreset;
  base64?: boolean;
  cameraLabel?: string;
  libraryLabel?: string;
}

/**
 * Captures or picks an image directly from `'camera'` or `'library'`, handling runtime permissions safely.
 */
export async function pickImageFromSource(
  source: 'camera' | 'library',
  options: PickImageOptions = {}
): Promise<ImagePicker.ImagePickerAsset | null> {
  const allowsEditing = Boolean(options.allowsEditing);
  const presetCfg = getCompressionPresetConfig(options.preset);
  const quality = options.quality ?? presetCfg.quality;
  const base64 = Boolean(options.base64);

  const finalizeAsset = async (
    asset: ImagePicker.ImagePickerAsset
  ): Promise<ImagePicker.ImagePickerAsset> => {
    const compressed = await compressImageIfPossible({
      uri: asset.uri,
      base64: asset.base64,
      preset: options.preset,
    });
    return {
      ...asset,
      uri: compressed.uri,
      ...(compressed.base64 !== undefined ? { base64: compressed.base64 } : {}),
    };
  };

  if (source === 'camera' && Platform.OS !== 'web') {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      showAlert('ต้องอนุญาตใช้กล้อง', 'กรุณาเปิดสิทธิ์เข้าถึงกล้องถ่ายรูปในการตั้งค่าเครื่อง');
      return null;
    }

    try {
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing,
        ...(allowsEditing && options.aspect ? { aspect: options.aspect } : {}),
        quality,
        base64,
      });
      if (result.canceled || !result.assets || result.assets.length === 0) {
        return null;
      }
      return finalizeAsset(result.assets[0]);
    } catch {
      showAlert('ไม่สามารถเปิดกล้องได้', 'กรุณาลองใหม่อีกครั้ง หรือเลือกจากคลังภาพแทน');
      return null;
    }
  }

  if (Platform.OS !== 'web') {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      showAlert('ต้องอนุญาตคลังรูปภาพ', 'กรุณาเปิดสิทธิ์เข้าถึงรูปภาพในการตั้งค่าเครื่อง');
      return null;
    }
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing,
    ...(allowsEditing && options.aspect ? { aspect: options.aspect } : {}),
    quality,
    base64,
  });

  if (result.canceled || !result.assets || result.assets.length === 0) {
    return null;
  }
  return finalizeAsset(result.assets[0]);
}

/**
 * Prompts mobile users to choose between live camera capture and gallery library,
 * falling back cleanly to library file picker on Web.
 */
export async function pickImageWithSourceChoice(
  options: PickImageOptions = {}
): Promise<ImagePicker.ImagePickerAsset | null> {
  if (Platform.OS === 'web') {
    return pickImageFromSource('library', options);
  }

  const source = await new Promise<'camera' | 'library' | null>((resolve) => {
    let settled = false;
    const finish = (choice: 'camera' | 'library' | null) => {
      if (settled) return;
      settled = true;
      resolve(choice);
    };

    Alert.alert(
      options.title || 'เลือกรูปภาพ',
      options.message || 'ต้องการถ่ายรูปใหม่ด้วยกล้อง หรือเลือกจากคลังภาพ',
      [
        {
          text: options.cameraLabel || '📷 ถ่ายรูปด้วยกล้อง',
          onPress: () => finish('camera'),
        },
        {
          text: options.libraryLabel || '🖼️ เลือกจากคลังภาพ',
          onPress: () => finish('library'),
        },
        {
          text: 'ยกเลิก',
          style: 'cancel',
          onPress: () => finish(null),
        },
      ],
      {
        cancelable: true,
        onDismiss: () => finish(null),
      }
    );
  });

  if (!source) {
    return null;
  }

  // On iOS (UIKit), wait briefly after Alert dismissal before presenting UIImagePickerController
  if (Platform.OS === 'ios') {
    await new Promise((resolve) => setTimeout(resolve, 380));
  }

  return pickImageFromSource(source, options);
}
