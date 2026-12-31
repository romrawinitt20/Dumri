import React, { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { WebView } from 'react-native-webview';
import {
  handleNativeAudioHostMessage,
  markNativeAudioHostReady,
  registerNativeAudioHost,
} from '../services/nativeAudioBridge';

const NativeWebView = WebView as any;

const AUDIO_HOST_HTML = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body>
<script>
(function () {
  var audioCtx = null;
  var activeSource = null;
  var activeHtmlAudio = null;
  var activeOscillators = [];
  var handledIds = {};
  var playGeneration = 0;

  function postBack(obj) {
    try {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(obj));
      }
    } catch (e) {}
  }

  function getCtx() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx || audioCtx.state === 'closed') {
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended' && audioCtx.resume) {
      audioCtx.resume().catch(function () {});
    }
    return audioCtx;
  }

  function stopCurrent() {
    playGeneration += 1;
    if (activeSource) {
      try { activeSource.stop(0); } catch (e) {}
      try { activeSource.disconnect(); } catch (e) {}
      activeSource = null;
    }
    if (activeHtmlAudio) {
      try { activeHtmlAudio.pause(); activeHtmlAudio.currentTime = 0; } catch (e) {}
      activeHtmlAudio = null;
    }
    while (activeOscillators.length > 0) {
      var osc = activeOscillators.pop();
      try { osc.stop(0); } catch (e) {}
    }
  }

  function playChime(ctx) {
    if (!ctx) return;
    try {
      var now = ctx.currentTime;
      var notes = [
        { freq: 523.25, time: now + 0.0, dur: 0.28 },
        { freq: 659.25, time: now + 0.1, dur: 0.28 },
        { freq: 783.99, time: now + 0.2, dur: 0.32 },
        { freq: 1046.5, time: now + 0.32, dur: 0.55 }
      ];
      notes.forEach(function (n) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(n.freq, n.time);
        gain.gain.setValueAtTime(0.001, n.time);
        gain.gain.exponentialRampToValueAtTime(0.65, n.time + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, n.time + n.dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        activeOscillators.push(osc);
        osc.start(n.time);
        osc.stop(n.time + n.dur);
      });
    } catch (e) {}
  }

  function playChatDing(ctx) {
    if (!ctx) return false;
    try {
      var now = ctx.currentTime;
      var notes = [
        { freq: 783.99, time: now + 0.0, dur: 0.14, peak: 0.65 },
        { freq: 1174.66, time: now + 0.11, dur: 0.28, peak: 0.7 }
      ];
      notes.forEach(function (n) {
        var osc = ctx.createOscillator();
        var overtone = ctx.createOscillator();
        var gain = ctx.createGain();
        var overGain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(n.freq, n.time);
        overtone.type = 'triangle';
        overtone.frequency.setValueAtTime(n.freq * 2, n.time);
        gain.gain.setValueAtTime(0.001, n.time);
        gain.gain.exponentialRampToValueAtTime(n.peak, n.time + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, n.time + n.dur);
        overGain.gain.setValueAtTime(0.001, n.time);
        overGain.gain.exponentialRampToValueAtTime(n.peak * 0.18, n.time + 0.01);
        overGain.gain.exponentialRampToValueAtTime(0.001, n.time + n.dur * 0.65);
        osc.connect(gain);
        overtone.connect(overGain);
        overGain.connect(ctx.destination);
        gain.connect(ctx.destination);
        osc.start(n.time);
        overtone.start(n.time);
        osc.stop(n.time + n.dur);
        overtone.stop(n.time + n.dur * 0.7);
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  function base64DataUriToArrayBuffer(uri) {
    var idx = uri.indexOf('base64,');
    var b64 = idx >= 0 ? uri.slice(idx + 7) : uri;
    var bin = window.atob(b64);
    var len = bin.length;
    var bytes = new Uint8Array(len);
    for (var i = 0; i < len; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes.buffer;
  }

  function decodeBuffer(ctx, ab) {
    return new Promise(function (resolve, reject) {
      try {
        var maybePromise = ctx.decodeAudioData(
          ab.slice(0),
          function (decoded) { resolve(decoded); },
          function (err) { reject(err || new Error('decodeAudioData_failed')); }
        );
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(resolve, reject);
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  function playHtmlAudioFallback(uri, gen) {
    return new Promise(function (resolve) {
      if (!uri || gen !== playGeneration) { resolve(false); return; }
      try {
        var AudioCtor = window.Audio;
        if (!AudioCtor) { resolve(false); return; }
        var el = new AudioCtor(uri);
        activeHtmlAudio = el;
        el.volume = 1.0;
        var done = false;
        var finish = function (ok) {
          if (done) return;
          done = true;
          if (activeHtmlAudio === el) activeHtmlAudio = null;
          resolve(ok);
        };
        el.onended = function () { finish(true); };
        el.onerror = function () { finish(false); };
        var p = el.play();
        if (p && typeof p.then === 'function') {
          p.catch(function () { finish(false); });
        }
        setTimeout(function () { finish(false); }, 5000);
      } catch (e) {
        resolve(false);
      }
    });
  }

  function playWavViaWebAudio(ctx, uri, gen) {
    if (!uri) return Promise.resolve(true);
    if (!ctx) return playHtmlAudioFallback(uri, gen);

    var ab;
    try {
      ab = base64DataUriToArrayBuffer(uri);
    } catch (e) {
      return playHtmlAudioFallback(uri, gen);
    }

    return decodeBuffer(ctx, ab)
      .then(function (audioBuffer) {
        if (gen !== playGeneration) return false;
        return new Promise(function (resolve) {
          try {
            var source = ctx.createBufferSource();
            var gain = ctx.createGain();
            source.buffer = audioBuffer;
            gain.gain.value = 1.0;
            source.connect(gain);
            gain.connect(ctx.destination);
            activeSource = source;
            var settled = false;
            var finish = function (ok) {
              if (settled) return;
              settled = true;
              if (activeSource === source) activeSource = null;
              resolve(ok);
            };
            source.onended = function () { finish(true); };
            source.start(0);
            var maxMs = Math.max(1500, Math.ceil((audioBuffer.duration || 2.5) * 1000) + 600);
            setTimeout(function () { finish(true); }, maxMs);
          } catch (err) {
            playHtmlAudioFallback(uri, gen).then(resolve);
          }
        });
      })
      .catch(function () {
        return playHtmlAudioFallback(uri, gen);
      });
  }

  function handleMessage(event) {
    var raw = event && event.data;
    if (!raw || typeof raw !== 'string') return;
    var msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'stop') {
      stopCurrent();
      return;
    }

    if (msg.type === 'play') {
      var reqId = String(msg.reqId || '');
      if (reqId && handledIds[reqId]) return;
      if (reqId) handledIds[reqId] = true;

      var mode = typeof msg.mode === 'string' ? msg.mode : 'order';
      var shouldInterrupt = msg.interruptCurrent !== false;
      var ctx = getCtx();

      if (mode === 'chat_ding' || mode === 'status_ding') {
        try {
          if (ctx && ctx.resume) {
            ctx.resume().catch(function () {});
          }
          var dingOk = playChatDing(ctx);
          setTimeout(function () {
            postBack({ type: 'done', reqId: reqId, ok: Boolean(dingOk) });
          }, 320);
        } catch (dingErr) {
          postBack({
            type: 'done',
            reqId: reqId,
            ok: false,
            error: (dingErr && dingErr.message) || 'chat_ding_error'
          });
        }
        return;
      }

      if (shouldInterrupt || (!activeSource && !activeHtmlAudio)) {
        stopCurrent();
      }
      var gen = playGeneration;
      var uri = typeof msg.uri === 'string' ? msg.uri : '';
      var shouldChime = msg.playChime !== false;

      try {
        if (ctx && ctx.resume) {
          ctx.resume().catch(function () {});
        }
        if (shouldChime) {
          playChime(ctx);
        }
        var leadMs = shouldChime ? 220 : 0;
        setTimeout(function () {
          if (gen !== playGeneration) return;
          if (!uri) {
            postBack({ type: 'done', reqId: reqId, ok: Boolean(ctx && shouldChime) });
            return;
          }
          playWavViaWebAudio(ctx, uri, gen).then(function (ok) {
            postBack({ type: 'done', reqId: reqId, ok: Boolean(ok || (ctx && shouldChime)) });
          });
        }, leadMs);
      } catch (err) {
        postBack({
          type: 'done',
          reqId: reqId,
          ok: false,
          error: (err && err.message) || 'audio_host_error'
        });
      }
    }
  }

  document.addEventListener('message', handleMessage);
  window.addEventListener('message', handleMessage);
  postBack({ type: 'ready' });
})();
</script>
</body>
</html>`;

/**
 * Hidden zero-interaction root WebView audio engine enabling offline marimba chime +
 * founder-recorded WAV voice playback on Android & iOS without requiring a native rebuild.
 */
export function DumriNativeAudioHost() {
  const webViewRef = useRef<any>(null);
  const [readyToMountWebView, setReadyToMountWebView] = useState(false);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const timer = setTimeout(() => setReadyToMountWebView(true), 350);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web' || !readyToMountWebView) return;
    const unregister = registerNativeAudioHost((payload: string) => {
      webViewRef.current?.postMessage(payload);
    });
    return unregister;
  }, [readyToMountWebView]);

  if (Platform.OS === 'web' || !readyToMountWebView) return null;

  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: 1,
        height: 1,
        opacity: 0.01,
        top: 0,
        left: 0,
        overflow: 'hidden',
      }}
    >
      <NativeWebView
        ref={webViewRef}
        originWhitelist={['https://localhost']}
        source={{ html: AUDIO_HOST_HTML, baseUrl: 'https://localhost' }}
        javaScriptEnabled={true}
        mediaPlaybackRequiresUserAction={false}
        allowsInlineMediaPlayback={true}
        scrollEnabled={false}
        bounces={false}
        onMessage={(e: any) => handleNativeAudioHostMessage(e?.nativeEvent?.data)}
        onLoadEnd={() => markNativeAudioHostReady()}
      />
    </View>
  );
}
