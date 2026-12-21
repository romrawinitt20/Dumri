import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../lib/supabase';

export interface GoogleRouteStep {
  maneuver: string;
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
  lat: number | null;
  lng: number | null;
}

export interface GoogleRouteResult {
  provider: 'google_routes_v2' | 'arrived_shortcircuit';
  distanceMeters: number;
  durationSeconds: number;
  coords: Array<[number, number]>;
  steps: GoogleRouteStep[];
}

export const ARRIVAL_SHORTCIRCUIT_METERS = 40;
const CLIENT_COOLDOWN_MS = 15_000;
const CLIENT_SAME_ORIGIN_METERS = 35;

interface ClientCacheEntry {
  timestamp: number;
  originLat: number;
  originLng: number;
  destLat: number;
  destLng: number;
  vehicleType: 'bike' | 'car';
  result: GoogleRouteResult;
}

let lastClientRoute: ClientCacheEntry | null = null;

export function haversineMeters(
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

/**
 * Standard Google Encoded Polyline Algorithm (precision 1e5).
 * Returns array of [lat, lng] pairs.
 */
export function decodeGooglePolyline(encoded: string): Array<[number, number]> {
  if (!encoded || typeof encoded !== 'string') return [];
  const points: Array<[number, number]> = [];
  let index = 0;
  const len = encoded.length;
  let lat = 0;
  let lng = 0;

  while (index < len) {
    let result = 0;
    let shift = 0;
    let b: number;
    do {
      if (index >= len) return points;
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    result = 0;
    shift = 0;
    do {
      if (index >= len) return points;
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dLng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    points.push([lat / 1e5, lng / 1e5]);
  }
  return points;
}

export class GoogleRouteService {
  static clearCache(): void {
    lastClientRoute = null;
  }

  static async fetchRiderRoute(params: {
    originLat: number;
    originLng: number;
    destLat: number;
    destLng: number;
    vehicleType?: 'bike' | 'car';
    forceReroute?: boolean;
  }): Promise<GoogleRouteResult | null> {
    const { originLat, originLng, destLat, destLng, forceReroute = false } = params;
    const vehicleType: 'bike' | 'car' = params.vehicleType === 'car' ? 'car' : 'bike';

    if (
      !Number.isFinite(originLat) ||
      !Number.isFinite(originLng) ||
      !Number.isFinite(destLat) ||
      !Number.isFinite(destLng) ||
      (originLat === 0 && originLng === 0) ||
      (destLat === 0 && destLng === 0)
    ) {
      return null;
    }

    // Client-side <= 40m arrival guard — zero network or Google API calls!
    const straightDist = haversineMeters(originLat, originLng, destLat, destLng);
    if (straightDist <= ARRIVAL_SHORTCIRCUIT_METERS) {
      return {
        provider: 'arrived_shortcircuit',
        distanceMeters: Math.round(straightDist),
        durationSeconds: 0,
        coords: [
          [originLat, originLng],
          [destLat, destLng],
        ],
        steps: [],
      };
    }

    const now = Date.now();
    if (lastClientRoute) {
      const age = now - lastClientRoute.timestamp;
      const sameDest =
        haversineMeters(lastClientRoute.destLat, lastClientRoute.destLng, destLat, destLng) < 15;
      const originMoved = haversineMeters(
        lastClientRoute.originLat,
        lastClientRoute.originLng,
        originLat,
        originLng
      );
      if (
        sameDest &&
        lastClientRoute.vehicleType === vehicleType &&
        age < CLIENT_COOLDOWN_MS &&
        (!forceReroute || originMoved < CLIENT_SAME_ORIGIN_METERS)
      ) {
        return lastClientRoute.result;
      }
    }

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      if (!accessToken) {
        return null;
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      let resp: Response;
      try {
        resp = await fetch(`${SUPABASE_URL}/functions/v1/dumri-google-route`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
            apikey: SUPABASE_ANON_KEY,
          },
          body: JSON.stringify({
            originLat,
            originLng,
            destLat,
            destLng,
            vehicleType,
            forceReroute,
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeoutId);
      }

      if (!resp.ok) {
        return null;
      }

      const data = (await resp.json().catch(() => null)) as {
        ok?: boolean;
        provider?: 'google_routes_v2' | 'arrived_shortcircuit';
        distanceMeters?: number;
        durationSeconds?: number;
        encodedPolyline?: string;
        steps?: GoogleRouteStep[];
      } | null;

      if (!data?.ok) return null;

      if (data.provider === 'arrived_shortcircuit') {
        const res: GoogleRouteResult = {
          provider: 'arrived_shortcircuit',
          distanceMeters: Number(data.distanceMeters || Math.round(straightDist)),
          durationSeconds: 0,
          coords: [
            [originLat, originLng],
            [destLat, destLng],
          ],
          steps: [],
        };
        return res;
      }

      const coords = decodeGooglePolyline(String(data.encodedPolyline || ''));
      if (coords.length < 2) {
        return null;
      }

      const result: GoogleRouteResult = {
        provider: 'google_routes_v2',
        distanceMeters: Number(data.distanceMeters || Math.round(straightDist)),
        durationSeconds: Number(data.durationSeconds || 0),
        coords,
        steps: Array.isArray(data.steps) ? data.steps : [],
      };

      lastClientRoute = {
        timestamp: now,
        originLat,
        originLng,
        destLat,
        destLng,
        vehicleType,
        result,
      };

      return result;
    } catch {
      return null;
    }
  }
}
