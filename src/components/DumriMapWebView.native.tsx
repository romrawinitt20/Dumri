import React, { useRef, useImperativeHandle, forwardRef } from 'react';
import { View, StyleSheet, StyleProp, ViewStyle, Linking } from 'react-native';
import { WebView } from 'react-native-webview';
import { callPhoneNumber } from '../utils/phoneCall';

const LOCALHOST_ORIGIN_RE = /^https:\/\/localhost(?:[:/?#]|$)/i;

const NativeWebView = WebView as any;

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

export const DumriMapWebView = forwardRef<any, DumriMapWebViewProps>(function DumriMapWebView(
  { html, uri, style, onMessage, iframeRef, onTouchStart, onTouchEnd, onTouchCancel },
  ref
) {
  const webViewRef = useRef<any>(null);

  const handlePostMessage = (msg: any) => {
    try {
      // Inject to window.postMessage and document.dispatchEvent strictly on trusted inline origin
      const js = `
        (function() {
          try {
            if (location.origin !== 'https://localhost' && location.href !== 'about:blank') return;
            var data = ${JSON.stringify(msg)};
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

  const isTrustedGoogleEmbedUri = Boolean(
    !html && uri && /^https:\/\/maps\.google\.com\/maps\?/i.test(uri)
  );
  const safeEmbedHtml =
    isTrustedGoogleEmbedUri && uri
      ? `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"/><style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;overflow:hidden;touch-action:none;}</style></head><body><iframe src="${uri.replace(/"/g, '&quot;')}" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe></body></html>`
      : null;
  const source = html
    ? { html, baseUrl: 'https://localhost' }
    : safeEmbedHtml
    ? { html: safeEmbedHtml, baseUrl: 'https://localhost' }
    : undefined;

  return (
    <View
      style={[styles.container, style]}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchCancel}
    >
      {source ? (
        <NativeWebView
          ref={webViewRef}
          originWhitelist={['https://localhost*', 'about:blank']}
          source={source}
          style={styles.webView}
          javaScriptEnabled={true}
          domStorageEnabled={false}
          allowFileAccess={false}
          allowUniversalAccessFromFileURLs={false}
          setSupportMultipleWindows={false}
          geolocationEnabled={true}
          mixedContentMode="never"
          allowsInlineMediaPlayback={true}
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          scrollEnabled={false}
          nestedScrollEnabled={true}
          bounces={false}
          overScrollMode="never"
          scalesPageToFit={false}
          androidLayerType="hardware"
          onShouldStartLoadWithRequest={(request: any) => {
            const reqUrl = String(request?.url || '').trim();
            if (!reqUrl || reqUrl === 'about:blank' || LOCALHOST_ORIGIN_RE.test(reqUrl)) {
              return true;
            }
            if (/^tel:[+\d-]+$/i.test(reqUrl)) {
              void callPhoneNumber(reqUrl.slice(4), 'ปลายทาง');
              return false;
            }
            if (
              isTrustedGoogleEmbedUri &&
              (/^https:\/\/maps\.google\.com\//i.test(reqUrl) ||
                /^https:\/\/www\.google\.com\/maps/i.test(reqUrl))
            ) {
              return true;
            }
            if (/^https:\/\//i.test(reqUrl)) {
              Linking.openURL(reqUrl).catch(() => {});
            }
            return false;
          }}
          onMessage={(event: any) => {
            const senderUrl = String(event?.nativeEvent?.url || '');
            if (
              senderUrl &&
              !LOCALHOST_ORIGIN_RE.test(senderUrl) &&
              senderUrl !== 'about:blank'
            ) {
              return;
            }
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
