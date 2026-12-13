import { useState, useEffect, useRef } from 'react';
import { AppState, type AppStateStatus, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { approximateDistrict, type LocationCoords } from './userLocation';
import { FleetService } from '../services/fleetService';
import { evaluateGpsIntegrity } from '../services/platformSecurityGuard';
import {
  RIDER_GPS_INTERVAL_MINUTES,
  RIDER_GPS_INTERVAL_MS,
  mergeRiderJobPhases,
  resolveRiderGpsSchedule,
  shouldTriggerBackgroundImmediateSync,
  shouldTriggerForegroundResumeSync,
  shouldTriggerNotificationWakeupSync,
  type RiderAppState,
  type RiderGpsPhase,
  type RiderGpsSchedule,
  type RiderJobPhase,
} from './gpsTrackingPolicy';

export {
  RIDER_GPS_INTERVAL_MINUTES,
  RIDER_GPS_INTERVAL_MS,
  type RiderGpsPhase,
  type RiderGpsSchedule,
  type RiderJobPhase,
};

export const STORAGE_KEY_RIDER_LOCATION = 'dumri_rider_location_name';
export const STORAGE_KEY_RIDER_COORDS = 'dumri_rider_location_coords';
export const STORAGE_KEY_RIDER_IS_ONLINE = 'dumri_rider_is_online';
export const STORAGE_KEY_RIDER_TRACKING_ACTIVE = 'dumri_rider_tracking_active';
export const STORAGE_KEY_LAST_GPS_SYNC = 'dumri_rider_last_gps_sync';
export const STORAGE_KEY_NEXT_GPS_SYNC = 'dumri_rider_next_gps_sync';

// Option 1 default idle interval while waiting for jobs: 60 minutes
export const GPS_SYNC_INTERVAL_MS = RIDER_GPS_INTERVAL_MS.ONLINE_IDLE;

export interface RiderLocationState {
  locationName: string;
  coords: LocationCoords;
  accuracy: number | null;
  isGpsActive: boolean;
  hasLiveGpsFix: boolean;
  isMockLocation?: boolean;
  isGpsSuspicious?: boolean;
  gpsSuspicionReason?: string | null;
  speedKmh?: number | null;
  heading?: number | null;
}

export const RIDER_DEFAULT_LOCATION: RiderLocationState = {
  locationName: 'อ.ศรีธาตุ, จ.อุดรธานี',
  coords: { lat: 16.9688, lng: 103.2185 },
  accuracy: null,
  isGpsActive: false,
  hasLiveGpsFix: false,
  isMockLocation: false,
  isGpsSuspicious: false,
  gpsSuspicionReason: null,
};

function normalizeAppState(raw: AppStateStatus | string | null | undefined): RiderAppState {
  if (raw === 'active') return 'active';
  if (raw === 'background') return 'background';
  if (raw === 'inactive') return 'inactive';
  return 'unknown';
}

function normalizeJobPhaseInput(input: RiderJobPhase | boolean): RiderJobPhase {
  if (input === true) return 'delivering';
  if (input === false) return 'idle';
  return input;
}

/**
 * 1-shot GPS position capture for Rider (foreground-only permissions, Play Store compliant).
 */
export async function detectRiderLocation(): Promise<RiderLocationState> {
  try {
    // 1. Web Geolocation API (1-shot only)
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.geolocation) {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          timeout: 10000,
          enableHighAccuracy: true,
          maximumAge: 2000,
        });
      });

      const { latitude, longitude, accuracy, speed, heading } = position.coords;
      let detectedName = approximateDistrict(latitude, longitude);

      try {
        const rev = await Location.reverseGeocodeAsync({ latitude, longitude });
        if (rev && rev[0]) {
          const item = rev[0];
          const parts = [item.district || item.subregion || item.city, item.region || item.country].filter(Boolean);
          if (parts.length > 0) {
            detectedName = parts.join(', ');
          }
        }
      } catch {}

      const coords: LocationCoords = {
        lat: Number(latitude.toFixed(6)),
        lng: Number(longitude.toFixed(6)),
      };

      const result: RiderLocationState = {
        locationName: detectedName,
        coords,
        accuracy: Math.round(accuracy || 10),
        isGpsActive: true,
        hasLiveGpsFix: true,
        isMockLocation: false,
        isGpsSuspicious: false,
        gpsSuspicionReason: null,
        speedKmh: typeof speed === 'number' && speed >= 0 ? Math.round(speed * 3.6) : null,
        heading: typeof heading === 'number' && !isNaN(heading) ? heading : null,
      };

      await AsyncStorage.setItem(STORAGE_KEY_RIDER_LOCATION, detectedName);
      await AsyncStorage.setItem(STORAGE_KEY_RIDER_COORDS, JSON.stringify(coords));
      return result;
    }

    // 2. Native Expo Location (Foreground-only 1-shot GPS; never requests background location permission)
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status === 'granted') {
      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.BestForNavigation,
      });
      const { latitude, longitude, accuracy, speed, heading } = loc.coords;
      let detectedName = approximateDistrict(latitude, longitude);

      try {
        const rev = await Location.reverseGeocodeAsync({ latitude, longitude });
        if (rev && rev[0]) {
          const item = rev[0];
          const parts = [item.district || item.subregion || item.city, item.region || item.country].filter(Boolean);
          if (parts.length > 0) {
            detectedName = parts.join(', ');
          }
        }
      } catch {}

      const coords: LocationCoords = {
        lat: Number(latitude.toFixed(6)),
        lng: Number(longitude.toFixed(6)),
      };

      const isMocked = Boolean((loc as any)?.mocked);
      const result: RiderLocationState = {
        locationName: detectedName,
        coords,
        accuracy: Math.round(accuracy || 10),
        isGpsActive: true,
        hasLiveGpsFix: !isMocked,
        isMockLocation: isMocked,
        isGpsSuspicious: isMocked,
        gpsSuspicionReason: isMocked
          ? 'ตรวจพบการใช้แอปจำลองตำแหน่ง (Mock / Fake GPS) กรุณาปิดโปรแกรมปลอมพิกัด'
          : null,
        speedKmh: typeof speed === 'number' && speed >= 0 ? Math.round(speed * 3.6) : null,
        heading: typeof heading === 'number' && !isNaN(heading) ? heading : null,
      };

      // NEVER persist spoofed / mock GPS coordinates into local storage!
      if (!isMocked) {
        await AsyncStorage.setItem(STORAGE_KEY_RIDER_LOCATION, detectedName);
        await AsyncStorage.setItem(STORAGE_KEY_RIDER_COORDS, JSON.stringify(coords));
      }
      return result;
    }
  } catch (err) {
    console.warn('Auto GPS detection fallback:', err);
  }

  // Fallback to stored location or default (NOT a live GPS fix — prevents GPS-off bypass)
  try {
    const savedName = await AsyncStorage.getItem(STORAGE_KEY_RIDER_LOCATION);
    const savedCoordsRaw = await AsyncStorage.getItem(STORAGE_KEY_RIDER_COORDS);
    if (savedName && savedCoordsRaw) {
      return {
        locationName: savedName,
        coords: JSON.parse(savedCoordsRaw),
        accuracy: 20,
        isGpsActive: false,
        hasLiveGpsFix: false,
        isMockLocation: false,
        isGpsSuspicious: false,
        gpsSuspicionReason: null,
      };
    }
  } catch {}

  return RIDER_DEFAULT_LOCATION;
}

interface ConsumerEntry {
  isOnline: boolean;
  jobPhase: RiderJobPhase;
}

interface ControllerSnapshot {
  locationState: RiderLocationState;
  detecting: boolean;
  lastUpdated: Date;
  lastSyncAtMs: number | null;
  nextSyncAt: Date | null;
  countdownMinutes: number;
  schedule: RiderGpsSchedule;
  effectiveOnline: boolean;
  effectiveJobPhase: RiderJobPhase;
}

class RiderGpsController {
  private consumers = new Map<string, ConsumerEntry>();
  private listeners = new Set<(snap: ControllerSnapshot) => void>();

  private locationState: RiderLocationState = RIDER_DEFAULT_LOCATION;
  private detecting = false;
  private lastUpdated: Date = new Date();
  private lastSyncAtMs: number | null = null;
  private nextSyncAt: Date | null = null;
  private appState: RiderAppState = normalizeAppState(AppState.currentState);
  private effectiveOnline = false;
  private offlineEpoch = 0;
  private effectiveJobPhase: RiderJobPhase = 'idle';
  private schedule: RiderGpsSchedule = resolveRiderGpsSchedule({
    isOnline: false,
    jobPhase: 'idle',
    appState: 'active',
  });

  private syncTimeout: ReturnType<typeof setTimeout> | null = null;
  private syncInterval: ReturnType<typeof setInterval> | null = null;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private inFlightSync: Promise<RiderLocationState | null> | null = null;
  private lastVerifiedFix: { coords: LocationCoords; timestampMs: number } | null = null;
  private lastPersistAtMs = 0;

  private appStateSub: { remove: () => void } | null = null;
  private webVisibilityHandler: (() => void) | null = null;
  private hydrated = false;

  constructor() {
    this.hydrateFromStorage();
  }

  private hydrateFromStorage() {
    if (this.hydrated) return;
    this.hydrated = true;

    AsyncStorage.multiGet([
      STORAGE_KEY_RIDER_LOCATION,
      STORAGE_KEY_RIDER_COORDS,
      STORAGE_KEY_LAST_GPS_SYNC,
      STORAGE_KEY_NEXT_GPS_SYNC,
    ])
      .then(([namePair, coordsPair, lastSyncPair, nextSyncPair]) => {
        if (namePair[1] && coordsPair[1]) {
          try {
            this.locationState = {
              locationName: namePair[1],
              coords: JSON.parse(coordsPair[1]),
              accuracy: 15,
              isGpsActive: false,
              hasLiveGpsFix: false,
              isMockLocation: false,
              isGpsSuspicious: false,
              gpsSuspicionReason: null,
            };
          } catch {}
        }
        if (lastSyncPair[1]) {
          try {
            const parsedLast = new Date(lastSyncPair[1]);
            if (!isNaN(parsedLast.getTime())) {
              this.lastUpdated = parsedLast;
              this.lastSyncAtMs = parsedLast.getTime();
            }
          } catch {}
        }
        if (nextSyncPair[1] && this.effectiveOnline) {
          try {
            const parsedNext = new Date(nextSyncPair[1]);
            if (!isNaN(parsedNext.getTime()) && parsedNext.getTime() > Date.now()) {
              this.nextSyncAt = parsedNext;
            }
          } catch {}
        }
        this.emit();
      })
      .catch(() => {});
  }

  private computeCountdownMinutes(): number {
    if (!this.effectiveOnline) return 0;
    if (this.nextSyncAt) {
      const diffMs = this.nextSyncAt.getTime() - Date.now();
      if (diffMs > 0) {
        return Math.max(1, Math.round(diffMs / 60000));
      }
    }
    return this.schedule.intervalMinutes;
  }

  getSnapshot(): ControllerSnapshot {
    return {
      locationState: this.locationState,
      detecting: this.detecting,
      lastUpdated: this.lastUpdated,
      lastSyncAtMs: this.lastSyncAtMs,
      nextSyncAt: this.nextSyncAt,
      countdownMinutes: this.computeCountdownMinutes(),
      schedule: this.schedule,
      effectiveOnline: this.effectiveOnline,
      effectiveJobPhase: this.effectiveJobPhase,
    };
  }

  private emit() {
    const snap = this.getSnapshot();
    this.listeners.forEach((listener) => listener(snap));
  }

  subscribe(listener: (snap: ControllerSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setConsumer(id: string, entry: ConsumerEntry) {
    this.consumers.set(id, entry);
    this.reconcile();
  }

  removeConsumer(id: string) {
    this.consumers.delete(id);
    this.reconcile();
  }

  isEffectiveOnline(): boolean {
    return this.effectiveOnline;
  }

  getLastSyncAtMs(): number | null {
    return this.lastSyncAtMs;
  }

  getEffectiveJobPhase(): RiderJobPhase {
    return this.effectiveJobPhase;
  }

  private clearTimers() {
    if (this.syncTimeout) {
      clearTimeout(this.syncTimeout);
      this.syncTimeout = null;
    }
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;
    }
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  private scheduleRecurringSync(intervalMs: number, initialDelayMs?: number) {
    if (this.syncTimeout) {
      clearTimeout(this.syncTimeout);
      this.syncTimeout = null;
    }
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;
    }

    if (typeof initialDelayMs === 'number' && initialDelayMs > 0 && initialDelayMs < intervalMs) {
      this.nextSyncAt = new Date(Date.now() + initialDelayMs);
      this.syncTimeout = setTimeout(() => {
        this.syncTimeout = null;
        if (!this.effectiveOnline) return;
        void this.syncNow('interval');
        this.syncInterval = setInterval(() => {
          if (!this.effectiveOnline) return;
          void this.syncNow('interval');
        }, intervalMs);
      }, initialDelayMs);
      return;
    }

    this.nextSyncAt = new Date(Date.now() + intervalMs);
    this.syncInterval = setInterval(() => {
      if (!this.effectiveOnline) return;
      void this.syncNow('interval');
    }, intervalMs);
  }

  private ensureCountdownTimer() {
    if (this.appState === 'active' && this.effectiveOnline) {
      if (!this.countdownTimer) {
        this.countdownTimer = setInterval(() => {
          this.emit();
        }, 30_000);
      }
    } else if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  private attachAppStateListeners() {
    if (!this.appStateSub) {
      this.appStateSub = AppState.addEventListener('change', (nextRaw) => {
        this.handleAppStateChange(nextRaw);
      });
    }
    if (
      Platform.OS === 'web' &&
      typeof document !== 'undefined' &&
      typeof document.addEventListener === 'function' &&
      !this.webVisibilityHandler
    ) {
      this.webVisibilityHandler = () => {
        this.handleAppStateChange(document.visibilityState === 'visible' ? 'active' : 'background');
      };
      document.addEventListener('visibilitychange', this.webVisibilityHandler);
    }
  }

  private detachAppStateListeners() {
    if (this.appStateSub) {
      this.appStateSub.remove();
      this.appStateSub = null;
    }
    if (
      Platform.OS === 'web' &&
      typeof document !== 'undefined' &&
      typeof document.removeEventListener === 'function' &&
      this.webVisibilityHandler
    ) {
      document.removeEventListener('visibilitychange', this.webVisibilityHandler);
      this.webVisibilityHandler = null;
    }
  }

  private handleAppStateChange(rawNextState: AppStateStatus | string) {
    const prevAppState = this.appState;
    const nextAppState = normalizeAppState(rawNextState);
    if (prevAppState === nextAppState) return;
    this.appState = nextAppState;

    if (!this.effectiveOnline) return;

    const nextSchedule = resolveRiderGpsSchedule({
      isOnline: true,
      jobPhase: this.effectiveJobPhase,
      appState: nextAppState,
    });
    this.schedule = nextSchedule;
    this.ensureCountdownTimer();

    if (
      shouldTriggerBackgroundImmediateSync({
        isOnline: true,
        prevAppState,
        nextAppState,
      })
    ) {
      if (nextSchedule.intervalMs) {
        this.scheduleRecurringSync(nextSchedule.intervalMs);
      }
      void this.syncNow('background_enter', nextSchedule);
      this.emit();
      return;
    }

    if (prevAppState !== 'active' && nextAppState === 'active') {
      const nowMs = Date.now();
      const needsImmediate = shouldTriggerForegroundResumeSync({
        isOnline: true,
        jobPhase: this.effectiveJobPhase,
        lastSyncAtMs: this.lastSyncAtMs,
        nowMs,
      });

      if (needsImmediate) {
        if (nextSchedule.intervalMs) {
          this.scheduleRecurringSync(nextSchedule.intervalMs);
        }
        void this.syncNow('foreground_resume', nextSchedule);
      } else if (nextSchedule.intervalMs && this.lastSyncAtMs) {
        const remainingMs = Math.max(5_000, this.lastSyncAtMs + nextSchedule.intervalMs - nowMs);
        this.scheduleRecurringSync(nextSchedule.intervalMs, remainingMs);
      } else if (nextSchedule.intervalMs) {
        this.scheduleRecurringSync(nextSchedule.intervalMs);
      }
      this.emit();
    }
  }

  private reconcile() {
    const activeEntries = Array.from(this.consumers.values()).filter((c) => c.isOnline);
    const nextOnline = activeEntries.length > 0;
    const nextJobPhase = nextOnline
      ? mergeRiderJobPhases(activeEntries.map((c) => c.jobPhase))
      : 'idle';

    if (!nextOnline) {
      this.offlineEpoch += 1;
      this.effectiveOnline = false;
      this.effectiveJobPhase = 'idle';
      this.schedule = resolveRiderGpsSchedule({
        isOnline: false,
        jobPhase: 'idle',
        appState: 'active',
      });
      this.nextSyncAt = null;
      this.clearTimers();
      this.detachAppStateListeners();
      AsyncStorage.setItem(STORAGE_KEY_RIDER_TRACKING_ACTIVE, 'false').catch(() => {});
      this.emit();
      return;
    }

    const wasOffline = !this.effectiveOnline;
    const prevPhase = this.schedule.phase;

    this.effectiveOnline = true;
    this.effectiveJobPhase = nextJobPhase;
    this.attachAppStateListeners();
    AsyncStorage.setItem(STORAGE_KEY_RIDER_TRACKING_ACTIVE, 'true').catch(() => {});

    const nextSchedule = resolveRiderGpsSchedule({
      isOnline: true,
      jobPhase: nextJobPhase,
      appState: this.appState,
    });
    const schedulePhaseChanged = wasOffline || prevPhase !== nextSchedule.phase;
    this.schedule = nextSchedule;
    this.ensureCountdownTimer();

    if (schedulePhaseChanged && nextSchedule.intervalMs) {
      this.scheduleRecurringSync(nextSchedule.intervalMs);
      if (nextSchedule.shouldSyncImmediatelyOnEnter) {
        void this.syncNow('phase_enter', nextSchedule);
      }
    }

    this.emit();
  }

  private async applyNewCoords(
    lat: number,
    lng: number,
    acc: number | null,
    speedMps?: number | null,
    headingDeg?: number | null,
    isLiveSensor: boolean = true,
    mockedFlag: boolean = false
  ) {
    const name = approximateDistrict(lat, lng);
    const coords: LocationCoords = {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
    };
    const nowMs = Date.now();

    // Anti-Fake-GPS Lock: ALWAYS surface mocked GPS immediately and NEVER persist spoofed coordinates!
    if (mockedFlag) {
      this.locationState = {
        ...this.locationState,
        isGpsActive: true,
        hasLiveGpsFix: false,
        isMockLocation: true,
        isGpsSuspicious: true,
        gpsSuspicionReason: 'ตรวจพบการใช้แอปจำลองตำแหน่ง (Mock / Fake GPS) กรุณาปิดโปรแกรมปลอมพิกัด',
      };
      this.emit();
      return;
    }

    // Never overwrite live GPS integrity state with unverified cached/fallback coordinates
    if (!isLiveSensor) return;

    const integrity = evaluateGpsIntegrity({
      prevCoords: this.lastVerifiedFix?.coords || null,
      prevTimestampMs: this.lastVerifiedFix?.timestampMs || null,
      nextCoords: coords,
      nextTimestampMs: nowMs,
      mockedFlag: false,
      accuracyMeters: acc,
    });

    if (!integrity.isSuspicious && integrity.hasAccurateFix) {
      this.lastVerifiedFix = { coords, timestampMs: nowMs };
    }

    const speedKmh =
      typeof speedMps === 'number' && !isNaN(speedMps) && speedMps >= 0
        ? Math.round(speedMps * 3.6)
        : null;
    const heading =
      typeof headingDeg === 'number' && !isNaN(headingDeg) && headingDeg >= 0
        ? Math.round(headingDeg)
        : null;

    const nextHasLive = !integrity.isSuspicious && integrity.hasAccurateFix;
    const prev = this.locationState;
    const coordsChanged =
      prev.coords.lat !== coords.lat ||
      prev.coords.lng !== coords.lng ||
      prev.locationName !== name ||
      prev.speedKmh !== speedKmh ||
      prev.heading !== heading ||
      prev.hasLiveGpsFix !== nextHasLive ||
      prev.isGpsSuspicious !== integrity.isSuspicious;

    this.locationState = {
      locationName: name,
      coords: integrity.isSuspicious ? prev.coords : coords,
      accuracy: acc ? Math.round(acc) : 10,
      isGpsActive: true,
      hasLiveGpsFix: nextHasLive,
      isMockLocation: integrity.isMocked,
      isGpsSuspicious: integrity.isSuspicious,
      gpsSuspicionReason: integrity.reason,
      speedKmh,
      heading,
    };

    if (coordsChanged) {
      this.lastUpdated = new Date(nowMs);
    }

    if (!integrity.isSuspicious && integrity.hasAccurateFix && nowMs - this.lastPersistAtMs >= 3000) {
      this.lastPersistAtMs = nowMs;
      try {
        await AsyncStorage.setItem(STORAGE_KEY_RIDER_LOCATION, name);
        await AsyncStorage.setItem(STORAGE_KEY_RIDER_COORDS, JSON.stringify(coords));
      } catch {}
    }

    this.emit();
  }

  async syncNow(
    reason: 'phase_enter' | 'interval' | 'background_enter' | 'foreground_resume' | 'notification_wakeup' | 'manual',
    overrideSchedule?: RiderGpsSchedule
  ): Promise<RiderLocationState | null> {
    if (!this.effectiveOnline && reason !== 'manual') {
      return null;
    }

    if (this.inFlightSync) {
      return this.inFlightSync;
    }

    const syncEpoch = this.offlineEpoch;

    this.inFlightSync = (async () => {
      this.detecting = true;
      this.emit();
      try {
        const loc = await detectRiderLocation();
        if (syncEpoch !== this.offlineEpoch || (!this.effectiveOnline && reason !== 'manual')) {
          return null;
        }
        await this.applyNewCoords(
          loc.coords.lat,
          loc.coords.lng,
          loc.accuracy,
          loc.speedKmh ? loc.speedKmh / 3.6 : null,
          loc.heading ?? null,
          Boolean(loc.isGpsActive),
          Boolean(loc.isMockLocation)
        );
        if (syncEpoch !== this.offlineEpoch || (!this.effectiveOnline && reason !== 'manual')) {
          return null;
        }

        const nowMs = Date.now();
        const activeSched = overrideSchedule || this.schedule;
        const nextDate = activeSched.intervalMs ? new Date(nowMs + activeSched.intervalMs) : null;

        this.lastUpdated = new Date(nowMs);
        this.lastSyncAtMs = nowMs;
        this.nextSyncAt = nextDate;

        await AsyncStorage.setItem(STORAGE_KEY_LAST_GPS_SYNC, new Date(nowMs).toISOString()).catch(() => {});
        if (nextDate) {
          await AsyncStorage.setItem(STORAGE_KEY_NEXT_GPS_SYNC, nextDate.toISOString()).catch(() => {});
        }

        // Manual / wakeup / interval sync resets recurring interval cleanly if online
        if (
          syncEpoch === this.offlineEpoch &&
          this.effectiveOnline &&
          activeSched.intervalMs &&
          (reason === 'manual' || reason === 'notification_wakeup')
        ) {
          this.scheduleRecurringSync(activeSched.intervalMs);
        }

        if (
          syncEpoch === this.offlineEpoch &&
          (this.effectiveOnline || reason === 'manual') &&
          loc.hasLiveGpsFix &&
          !loc.isMockLocation &&
          !loc.isGpsSuspicious
        ) {
          try {
            const activeProfileRaw = await AsyncStorage.getItem('dumri_active_profile');
            const activeProfile = activeProfileRaw ? JSON.parse(activeProfileRaw) : null;
            if (activeProfile?.role === 'rider' && Number(activeProfile?.id) > 0) {
              await FleetService.updateRiderLocation(
                Number(activeProfile.id),
                loc.coords.lat,
                loc.coords.lng,
                loc.locationName
              );
            }
          } catch {}
        }

        return loc;
      } finally {
        this.detecting = false;
        this.emit();
        this.inFlightSync = null;
      }
    })();

    return this.inFlightSync;
  }
}

const riderGpsController = new RiderGpsController();
let consumerCounter = 0;

/**
 * Triggers a 1-shot GPS capture on incoming realtime job alert when Online
 * and the Option 1 wakeup threshold (30m idle / 10m pickup / 2m delivering) has elapsed.
 */
export async function syncRiderLocationOnWakeup(jobPhase?: RiderJobPhase): Promise<boolean> {
  if (!riderGpsController.isEffectiveOnline()) {
    return false;
  }

  const effectivePhase = jobPhase || riderGpsController.getEffectiveJobPhase();
  if (
    !shouldTriggerNotificationWakeupSync({
      isOnline: true,
      jobPhase: effectivePhase,
      lastSyncAtMs: riderGpsController.getLastSyncAtMs(),
      nowMs: Date.now(),
    })
  ) {
    return false;
  }

  await riderGpsController.syncNow('notification_wakeup');
  return true;
}

/**
 * Option 1 Play-Store-Safe GPS Tracking Hook for Rider (no ACCESS_BACKGROUND_LOCATION):
 * - Offline: 0% tracking, all timers stopped immediately
 * - Online Idle: immediate sync + every 60 minutes
 * - App folded / switched while Online: immediate 1-shot capture + 30m wakeup threshold on resume/notification
 * - Active En-route to Pickup: immediate sync + every 10 minutes
 * - Active Delivering to Customer: immediate sync + every 2 minutes
 */
export function useRiderLocation(
  isOnline = true,
  jobPhaseOrLegacy: RiderJobPhase | boolean = 'idle'
) {
  const normalizedJobPhase = normalizeJobPhaseInput(jobPhaseOrLegacy);
  const consumerIdRef = useRef<string | null>(null);
  if (!consumerIdRef.current) {
    consumerCounter += 1;
    consumerIdRef.current = `rider-gps-consumer-${consumerCounter}`;
  }

  const [snapshot, setSnapshot] = useState<ControllerSnapshot>(() => riderGpsController.getSnapshot());
  const isOnlineRef = useRef(isOnline);
  isOnlineRef.current = isOnline;

  useEffect(() => {
    const consumerId = consumerIdRef.current!;
    const unsubscribe = riderGpsController.subscribe((snap) => {
      setSnapshot(snap);
    });
    return () => {
      unsubscribe();
      riderGpsController.removeConsumer(consumerId);
    };
  }, []);

  useEffect(() => {
    const consumerId = consumerIdRef.current!;
    riderGpsController.setConsumer(consumerId, {
      isOnline: Boolean(isOnline),
      jobPhase: normalizedJobPhase,
    });
  }, [isOnline, normalizedJobPhase]);

  const refreshLocation = async (): Promise<RiderLocationState | null> => {
    if (!isOnlineRef.current && !riderGpsController.isEffectiveOnline()) {
      const storedOnline = await AsyncStorage.getItem(STORAGE_KEY_RIDER_IS_ONLINE).catch(() => null);
      if (storedOnline !== 'true') {
        return null;
      }
    }
    return riderGpsController.syncNow('manual');
  };

  const forceSyncLocation = async (): Promise<RiderLocationState | null> => {
    return refreshLocation();
  };

  const activeNow = Boolean(isOnline || snapshot.effectiveOnline);

  return {
    locationName: activeNow ? snapshot.locationState.locationName : 'ปิดรับงาน (ไม่แชร์ตำแหน่ง GPS)',
    coords: snapshot.locationState.coords,
    accuracy: activeNow ? snapshot.locationState.accuracy : null,
    speedKmh: activeNow ? (snapshot.locationState.speedKmh ?? null) : null,
    heading: activeNow ? (snapshot.locationState.heading ?? null) : null,
    isGpsActive: activeNow && snapshot.locationState.isGpsActive,
    hasLiveGpsFix: activeNow && Boolean(snapshot.locationState.hasLiveGpsFix),
    isMockLocation: Boolean(snapshot.locationState.isMockLocation),
    isGpsSuspicious: Boolean(snapshot.locationState.isGpsSuspicious),
    gpsSuspicionReason: snapshot.locationState.gpsSuspicionReason ?? null,
    detecting: snapshot.detecting,
    lastUpdated: snapshot.lastUpdated,
    nextSyncAt: activeNow ? snapshot.nextSyncAt : null,
    countdownMinutes: activeNow ? snapshot.countdownMinutes : 0,
    refreshLocation,
    forceSyncLocation,
    trackingStatus: activeNow ? ('active' as const) : ('stopped' as const),
    gpsPhase: activeNow ? snapshot.schedule.phase : ('offline' as const),
    syncIntervalMinutes: activeNow ? snapshot.schedule.intervalMinutes : 0,
    syncIntervalLabel: activeNow ? snapshot.schedule.label : 'ปิดรับงาน (หยุดส่งพิกัด GPS 100%)',
  };
}
