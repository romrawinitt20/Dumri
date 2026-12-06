import React, { useEffect, useState } from 'react';
import {
  Image,
  Text,
  View,
  type ImageResizeMode,
  type ImageStyle,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { sanitizeRemoteImageUrl } from '../utils/safeImageUrl';

export interface SafeRemoteImageProps {
  uri?: string | null;
  style?: StyleProp<ImageStyle>;
  fallbackStyle?: StyleProp<ViewStyle>;
  resizeMode?: ImageResizeMode;
  fallbackEmoji?: string;
  fallbackEmojiSize?: number;
  fallbackBg?: string;
  fallbackNode?: React.ReactNode;
  allowLocalPreview?: boolean;
}

/**
 * Renders a remote image with dead-URL (`blob:`/`file:`) filtering and runtime
 * `onError` fallback so broken/expired images never render blank gray boxes.
 */
export function SafeRemoteImage({
  uri,
  style,
  fallbackStyle,
  resizeMode = 'cover',
  fallbackEmoji = '🍽️',
  fallbackEmojiSize = 32,
  fallbackBg = '#FEF9C3',
  fallbackNode,
  allowLocalPreview = false,
}: SafeRemoteImageProps) {
  const resolvedUri = allowLocalPreview
    ? typeof uri === 'string' && uri.trim()
      ? uri.trim()
      : null
    : sanitizeRemoteImageUrl(uri);

  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [resolvedUri]);

  if (!resolvedUri || failed) {
    return (
      <View
        style={[
          style as StyleProp<ViewStyle>,
          { backgroundColor: fallbackBg, alignItems: 'center', justifyContent: 'center' },
          fallbackStyle,
        ]}
      >
        {fallbackNode ?? <Text style={{ fontSize: fallbackEmojiSize }}>{fallbackEmoji}</Text>}
      </View>
    );
  }

  return (
    <Image
      source={{ uri: resolvedUri }}
      style={style}
      resizeMode={resizeMode}
      onError={() => setFailed(true)}
    />
  );
}
