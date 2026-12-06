import React, { useRef, useImperativeHandle, forwardRef } from 'react';
import { View, StyleSheet, StyleProp, ViewStyle, Platform } from 'react-native';
import { WebView } from 'react-native-webview';

const NativeWebView = WebView as any;

export interface DumriMapWebViewProps {
  html?: string;
  uri?: string;
  style?: StyleProp<ViewStyle>;
  onMessage?: (data: any) => void;
  iframeRef?: React.RefObject<any>;
  title?: string;
}

export const DumriMapWebView = forwardRef<any, DumriMapWebViewProps>(function DumriMapWebView(
  { html, uri, style, onMessage, iframeRef },
  ref
) {
  const webViewRef = useRef<any>(null);

  const handlePostMessage = (msg: any) => {
    try {
      const payload = typeof msg === 'string' ? msg : JSON.stringify(msg);
      // Inject to window.postMessage and document.dispatchEvent inside WebView
      const js = `
        (function() {
          try {
            var data = ${typeof msg === 'string' ? JSON.stringify(msg) : JSON.stringify(msg)};
            window.dispatchEvent(new MessageEvent('message', { data: data }));
            var evt = document.createEvent('Event');
            evt.initEvent('message', true, true);
            evt.data = data;
            document.dispatchEvent(evt);
          } catch(e) {}
        })();
        true;
      `;
      webViewRef.current?.injectJavaScript(js);
    } catch {}
  };

  useImperativeHandle(ref, () => ({
    contentWindow: {
      postMessage: handlePostMessage,
    },
    postMessage: handlePostMessage,
  }));

  if (iframeRef && typeof (iframeRef as any) === 'object') {
    (iframeRef as any).current = {
      contentWindow: {
        postMessage: handlePostMessage,
      },
      postMessage: handlePostMessage,
    };
  }

  const source = html
    ? { html, baseUrl: 'https://localhost' }
    : uri
    ? { uri }
    : undefined;

  return (
    <View style={[styles.container, style]}>
      {source ? (
        <NativeWebView
          ref={webViewRef}
          originWhitelist={['https://*', 'about:blank']}
          source={source}
          style={styles.webView}
          javaScriptEnabled={true}
          domStorageEnabled={true}
          geolocationEnabled={true}
          mixedContentMode="never"
          allowsInlineMediaPlayback={true}
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          scrollEnabled={false}
          androidLayerType="hardware"
          onMessage={(event: any) => {
            const raw = event?.nativeEvent?.data;
            if (!raw) return;
            try {
              const parsed = JSON.parse(raw);
              onMessage?.(parsed);
            } catch {
              onMessage?.(raw);
            }
          }}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    width: '100%',
    height: '100%',
    overflow: 'hidden',
  },
  webView: {
    width: '100%',
    height: '100%',
    backgroundColor: '#E5E7EB',
  },
});
