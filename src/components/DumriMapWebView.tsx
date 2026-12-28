import React, { useRef, useEffect, forwardRef, useImperativeHandle, memo } from 'react';
import { View, StyleSheet, StyleProp, ViewStyle } from 'react-native';

export interface DumriMapWebViewProps {
  html?: string;
  uri?: string;
  style?: StyleProp<ViewStyle>;
  onMessage?: (data: any) => void;
  iframeRef?: React.RefObject<any>;
  title?: string;
  onTouchStart?: () => void;
  onTouchEnd?: () => void;
  onTouchCancel?: () => void;
}

const IFRAME_STYLE: React.CSSProperties = {
  width: '100%',
  height: '100%',
  border: 'none',
};

const DumriMapWebViewInner = forwardRef<any, DumriMapWebViewProps>(function DumriMapWebView(
  { html, uri, style, onMessage, iframeRef, title = 'Dumri Interactive Map', onTouchStart, onTouchEnd, onTouchCancel },
  ref
) {
  const localIframeRef = useRef<HTMLIFrameElement | null>(null);
  const effectiveRef = (iframeRef || localIframeRef) as React.MutableRefObject<HTMLIFrameElement | null>;
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;

  useImperativeHandle(ref, () => ({
    contentWindow: effectiveRef.current?.contentWindow,
    postMessage: (msg: any) => {
      try {
        effectiveRef.current?.contentWindow?.postMessage(msg, '*');
      } catch {}
    },
  }));

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleWindowMessage = (event: MessageEvent) => {
      if (!event?.data || !onMessageRef.current) return;
      // Only accept messages originating from this component's own iframe
      if (effectiveRef.current?.contentWindow && event.source !== effectiveRef.current.contentWindow) {
        return;
      }
      onMessageRef.current(event.data);
    };

    window.addEventListener('message', handleWindowMessage);
    return () => window.removeEventListener('message', handleWindowMessage);
  }, []);

  return (
    <View
      style={[styles.container, style]}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchCancel}
    >
      {uri ? (
        <iframe
          ref={effectiveRef}
          title={title}
          src={uri}
          sandbox="allow-scripts allow-forms allow-popups"
          allow="geolocation"
          style={IFRAME_STYLE}
        />
      ) : (
        <iframe
          ref={effectiveRef}
          title={title}
          srcDoc={html}
          sandbox="allow-scripts"
          allow="geolocation"
          style={IFRAME_STYLE}
        />
      )}
    </View>
  );
});

export const DumriMapWebView = memo(
  DumriMapWebViewInner,
  (prev, next) =>
    prev.html === next.html &&
    prev.uri === next.uri &&
    prev.title === next.title &&
    prev.style === next.style &&
    prev.onMessage === next.onMessage
);

const styles = StyleSheet.create({
  container: {
    width: '100%',
    height: '100%',
    overflow: 'hidden',
  },
});
