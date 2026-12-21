/**
 * ShopeeFood-style proximity-triggered customer live map evaluator.
 *
 * Keeps WebView, map tiles, routing APIs, and Realtime broadcasts completely OFF
 * during order preparation and distant transit, then auto-reveals the live map
 * and rider vehicle icon once the rider is within <= 300m OR <= 2 minutes ETA.
 */

export const CUSTOMER_MAP_REVEAL_DISTANCE_M = 300;
export const CUSTOMER_MAP_REVEAL_ETA_MIN = 2;
export const CUSTOMER_ROAD_FACTOR = 1.25;
export const DEFAULT_BIKE_SPEED_KMH = 22;
export const DEFAULT_CAR_SPEED_KMH = 26;

const TERMINAL_STATUSES = new Set(['delivered', 'cancelled', 'merchant_rejected']);

export type CustomerMapRevealReason =
  | 'terminal'
  | 'awaiting_delivery'
  | 'latched'
  | 'approaching_flag'
  | 'within_300m'
  | 'within_2min'
  | 'waiting_gps'
  | 'far_away';

export interface CustomerMapRevealState {
  shouldTrack: boolean;
  showLiveMap: boolean;
  shouldLatchUnlock: boolean;
  straightDistM: number | null;
  etaMin: number | null;
  reason: CustomerMapRevealReason;
}

function isValidFiniteCoord(lat: unknown, lng: unknown): boolean {
  const nLat = typeof lat === 'number' ? lat : Number(lat);
  const nLng = typeof lng === 'number' ? lng : Number(lng);
  return (
    Number.isFinite(nLat) &&
    Number.isFinite(nLng) &&
    nLat >= -90 &&
    nLat <= 90 &&
    nLng >= -180 &&
    nLng <= 180 &&
    !(nLat === 0 && nLng === 0)
  );
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function estimateRiderEtaMinutes(
  straightDistM: number,
  speedKmh?: number | null,
  vehicleType: 'bike' | 'car' = 'bike'
): number {
  if (!Number.isFinite(straightDistM) || straightDistM <= 40) {
    return 0;
  }
  const roadM = straightDistM * CUSTOMER_ROAD_FACTOR;
  const defaultSpeed =
    vehicleType === 'car' ? DEFAULT_CAR_SPEED_KMH : DEFAULT_BIKE_SPEED_KMH;
  const effSpeedKmh =
    typeof speedKmh === 'number' &&
    Number.isFinite(speedKmh) &&
    speedKmh >= 8 &&
    speedKmh <= 65
      ? speedKmh * 0.6 + defaultSpeed * 0.4
      : defaultSpeed;
  const metersPerMin = (effSpeedKmh * 1000) / 60;
  return Math.round((roadM / metersPerMin) * 10) / 10;
}

export function shouldTrackRiderProximity(params: {
  status: string;
  riderId?: number | null;
  isPassengerRide?: boolean;
}): boolean {
  const st = String(params.status || '').trim().toLowerCase();
  if (TERMINAL_STATUSES.has(st)) return false;
  const hasRider = Number(params.riderId || 0) > 0;
  if (!hasRider) return false;
  if (st === 'picked_up' || st === 'delivering') return true;
  if (st === 'rider_assigned' && params.isPassengerRide === true) return true;
  return false;
}

export function evaluateCustomerMapReveal(params: {
  status: string;
  riderId?: number | null;
  isPassengerRide?: boolean;
  hasRealRiderGps: boolean;
  riderLat?: number | null;
  riderLng?: number | null;
  riderSpeedKmh?: number | null;
  targetLat?: number | null;
  targetLng?: number | null;
  vehicleType?: 'bike' | 'car';
  alreadyUnlocked?: boolean;
  isApproachingFlag?: boolean;
}): CustomerMapRevealState {
  const st = String(params.status || '').trim().toLowerCase();
  if (TERMINAL_STATUSES.has(st)) {
    return {
      shouldTrack: false,
      showLiveMap: false,
      shouldLatchUnlock: false,
      straightDistM: null,
      etaMin: null,
      reason: 'terminal',
    };
  }

  const shouldTrack = shouldTrackRiderProximity({
    status: st,
    riderId: params.riderId,
    isPassengerRide: params.isPassengerRide,
  });

  if (!shouldTrack) {
    return {
      shouldTrack: false,
      showLiveMap: false,
      shouldLatchUnlock: false,
      straightDistM: null,
      etaMin: null,
      reason: 'awaiting_delivery',
    };
  }

  let straightDistM: number | null = null;
  let etaMin: number | null = null;
  if (
    params.hasRealRiderGps &&
    isValidFiniteCoord(params.riderLat, params.riderLng) &&
    isValidFiniteCoord(params.targetLat, params.targetLng)
  ) {
    straightDistM = Math.round(
      haversineDistanceMeters(
        Number(params.riderLat),
        Number(params.riderLng),
        Number(params.targetLat),
        Number(params.targetLng)
      )
    );
    etaMin = estimateRiderEtaMinutes(
      straightDistM,
      params.riderSpeedKmh,
      params.vehicleType || 'bike'
    );
  }

  if (params.alreadyUnlocked) {
    return {
      shouldTrack: true,
      showLiveMap: true,
      shouldLatchUnlock: true,
      straightDistM,
      etaMin,
      reason: 'latched',
    };
  }

  if (params.isApproachingFlag) {
    return {
      shouldTrack: true,
      showLiveMap: true,
      shouldLatchUnlock: true,
      straightDistM,
      etaMin,
      reason: 'approaching_flag',
    };
  }

  if (straightDistM !== null && straightDistM <= CUSTOMER_MAP_REVEAL_DISTANCE_M) {
    return {
      shouldTrack: true,
      showLiveMap: true,
      shouldLatchUnlock: true,
      straightDistM,
      etaMin,
      reason: 'within_300m',
    };
  }

  if (etaMin !== null && etaMin <= CUSTOMER_MAP_REVEAL_ETA_MIN) {
    return {
      shouldTrack: true,
      showLiveMap: true,
      shouldLatchUnlock: true,
      straightDistM,
      etaMin,
      reason: 'within_2min',
    };
  }

  return {
    shouldTrack: true,
    showLiveMap: false,
    shouldLatchUnlock: false,
    straightDistM,
    etaMin,
    reason: straightDistM === null ? 'waiting_gps' : 'far_away',
  };
}
