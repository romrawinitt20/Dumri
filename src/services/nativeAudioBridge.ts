export interface NativeAudioPlayRequest {
  uri?: string;
  playChime?: boolean;
  timeoutMs?: number;
  mode?: 'order' | 'chat_ding' | 'status_ding';
  interruptCurrent?: boolean;
}

export interface NativeAudioPlayResult {
  played: boolean;
  method: 'webview_audio' | 'unavailable' | 'timeout' | 'error';
  error?: string;
}

type PostToHostFn = (payload: string) => void;

let postToHost: PostToHostFn | null = null;
let isHostReady = false;
let reqCounter = 0;
let readyWaiters: Array<() => void> = [];
const pendingMap = new Map<
  string,
  { resolve: (res: NativeAudioPlayResult) => void; timer: ReturnType<typeof setTimeout> | null }
>();

/**
 * Registers the active hidden WebView host's postMessage dispatcher and returns an unregister callback.
 */
export function registerNativeAudioHost(postFn: PostToHostFn): () => void {
  postToHost = postFn;
  return () => {
    if (postToHost === postFn) {
      postToHost = null;
      isHostReady = false;
      readyWaiters = [];
      for (const entry of pendingMap.values()) {
        if (entry.timer) clearTimeout(entry.timer);
        entry.resolve({ played: false, method: 'unavailable', error: 'host_unmounted' });
      }
      pendingMap.clear();
    }
  };
}

/**
 * Marks the native WebView audio host as loaded and flushes any callers waiting on startup readiness.
 */
export function markNativeAudioHostReady(): void {
  isHostReady = true;
  const waiters = readyWaiters;
  readyWaiters = [];
  waiters.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
}

/**
 * Handles JSON events emitted from the native WebView audio host (`ready` and `done`).
 */
export function handleNativeAudioHostMessage(raw: string): void {
  if (!raw || typeof raw !== 'string') return;
  try {
    const msg = JSON.parse(raw);
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ready') {
      markNativeAudioHostReady();
      return;
    }

    if (msg.type === 'done' && typeof msg.reqId === 'string') {
      const entry = pendingMap.get(msg.reqId);
      if (!entry) return;
      pendingMap.delete(msg.reqId);
      if (entry.timer) clearTimeout(entry.timer);
      if (msg.ok) {
        entry.resolve({ played: true, method: 'webview_audio' });
      } else {
        entry.resolve({
          played: false,
          method: 'error',
          error: typeof msg.error === 'string' ? msg.error : 'playback_failed',
        });
      }
    }
  } catch {}
}

function waitForHostReady(maxWaitMs = 900): Promise<boolean> {
  if (isHostReady) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const timer = setTimeout(() => finish(isHostReady), maxWaitMs);
    readyWaiters.push(() => {
      clearTimeout(timer);
      finish(true);
    });
  });
}

/**
 * Plays a marimba chime and/or data-URI WAV voice clip through the mounted native WebView audio host.
 */
export async function playNativeAudio(
  req: NativeAudioPlayRequest
): Promise<NativeAudioPlayResult> {
  if (!postToHost) {
    return { played: false, method: 'unavailable' };
  }

  if (!isHostReady) {
    const ready = await waitForHostReady(900);
    if (!ready || !postToHost) {
      return { played: false, method: 'unavailable' };
    }
  }

  const reqId = `na_${++reqCounter}_${Date.now()}`;
  const timeoutMs = Math.max(800, Number(req.timeoutMs ?? 6000));

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      const entry = pendingMap.get(reqId);
      if (entry) {
        pendingMap.delete(reqId);
        resolve({ played: false, method: 'timeout', error: 'timeout' });
      }
    }, timeoutMs);

    pendingMap.set(reqId, { resolve, timer });

    try {
      postToHost?.(
        JSON.stringify({
          type: 'play',
          reqId,
          uri: req.uri || '',
          playChime: req.playChime !== false,
          mode: req.mode || 'order',
          interruptCurrent: req.interruptCurrent !== false,
        })
      );
    } catch (err: any) {
      pendingMap.delete(reqId);
      clearTimeout(timer);
      resolve({
        played: false,
        method: 'error',
        error: err?.message || 'post_failed',
      });
    }
  });
}

/**
 * Immediately stops any active native WebView audio playback and cancels pending promises.
 */
export function stopNativeAudio(): void {
  for (const entry of pendingMap.values()) {
    if (entry.timer) clearTimeout(entry.timer);
    entry.resolve({ played: false, method: 'error', error: 'stopped' });
  }
  pendingMap.clear();
  try {
    postToHost?.(JSON.stringify({ type: 'stop' }));
  } catch {}
}
