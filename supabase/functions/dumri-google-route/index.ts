import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const ROUTES_V2_URL = "https://routes.googleapis.com/directions/v2:computeRoutes";
const FIELD_MASK =
  "routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.legs.steps.navigationInstruction,routes.legs.steps.distanceMeters,routes.legs.steps.staticDuration,routes.legs.steps.startLocation,routes.legs.steps.endLocation";

const ARRIVAL_SHORTCIRCUIT_METERS = 40;
const CACHE_TTL_MS = 90_000;
const REROUTE_MIN_INTERVAL_MS = 12_000;
const MAX_CACHE_ENTRIES = 300;
const RATE_LIMIT_WINDOW_MS = 5 * 60_000;
const RATE_LIMIT_MAX_CALLS = 25;
const userRateBuckets = new Map<number, number[]>();

function checkUserRateLimit(userId: number, now: number): boolean {
  if (userRateBuckets.size > 500) {
    for (const [uid, tsList] of userRateBuckets.entries()) {
      const kept = tsList.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
      if (kept.length === 0) userRateBuckets.delete(uid);
      else userRateBuckets.set(uid, kept);
    }
  }
  const recent = (userRateBuckets.get(userId) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX_CALLS) {
    userRateBuckets.set(userId, recent);
    return false;
  }
  recent.push(now);
  userRateBuckets.set(userId, recent);
  return true;
}

interface NormalizedStep {
  maneuver: string;
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
  lat: number | null;
  lng: number | null;
}

interface RouteResponseBody {
  ok: true;
  provider: "google_routes_v2" | "arrived_shortcircuit";
  distanceMeters: number;
  durationSeconds: number;
  encodedPolyline: string;
  steps: NormalizedStep[];
  cached?: boolean;
}

interface CacheEntry {
  createdAt: number;
  data: RouteResponseBody;
}

const routeCache = new Map<string, CacheEntry>();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });

function haversineMeters(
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

function parseGoogleDurationSeconds(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
  if (typeof raw === "string") {
    const m = raw.trim().match(/^(\d+(?:\.\d+)?)s$/i);
    if (m) return Math.max(0, Math.round(Number(m[1])));
    const n = Number(raw);
    if (Number.isFinite(n)) return Math.max(0, Math.round(n));
  }
  return 0;
}

function isValidCoord(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function isCoordWithinServiceBounds(lat: number, lng: number): boolean {
  // Thailand & border operating bounding box (protects Google Routes v2 billing quota)
  return isValidCoord(lat, lng) && lat >= 5.0 && lat <= 21.0 && lng >= 97.0 && lng <= 106.0;
}

function pruneCacheIfNeeded(now: number): void {
  for (const [k, v] of routeCache.entries()) {
    if (now - v.createdAt > CACHE_TTL_MS) {
      routeCache.delete(k);
    }
  }
  while (routeCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = routeCache.keys().next().value;
    if (!oldestKey) break;
    routeCache.delete(oldestKey);
  }
}

async function verifyActiveRiderOrAdmin(
  req: Request,
  db: ReturnType<typeof createClient>
): Promise<{ ok: true; userId: number; role: string } | { ok: false; status: number; error: string }> {
  const authHeader =
    req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }
  const token = match[1].trim();
  if (!token || token.startsWith("token-")) {
    return { ok: false, status: 401, error: "Invalid token" };
  }

  try {
    const { data: authData, error: authErr } = await db.auth.getUser(token);
    if (authErr || !authData?.user?.id) {
      return { ok: false, status: 401, error: "Unauthorized" };
    }
    const { data: uRow, error: uErr } = await db
      .from("users")
      .select("id, role, status")
      .eq("auth_uid", authData.user.id)
      .maybeSingle();

    if (uErr || !uRow) {
      return { ok: false, status: 401, error: "Account not found" };
    }
    if (String(uRow.status || "").toLowerCase() !== "active") {
      return { ok: false, status: 403, error: "Account inactive" };
    }
    const role = String(uRow.role || "").toLowerCase();
    if (role !== "rider" && role !== "admin") {
      return { ok: false, status: 403, error: "Forbidden role" };
    }
    if (role === "rider") {
      const { data: rp } = await db
        .from("rider_profiles")
        .select("is_verified")
        .eq("user_id", uRow.id)
        .maybeSingle();
      if (!rp || rp.is_verified !== true) {
        return { ok: false, status: 403, error: "Rider not verified" };
      }
    } else if (role === "admin") {
      const { data: ap } = await db
        .from("admin_profiles")
        .select("is_active, sub_role")
        .eq("user_id", uRow.id)
        .maybeSingle();
      if (!ap || ap.is_active !== true) {
        return { ok: false, status: 403, error: "Admin inactive" };
      }
      if (String(ap.sub_role || "").toLowerCase() === "investor") {
        return { ok: false, status: 403, error: "Investor accounts cannot invoke rider routing" };
      }
    }
    return { ok: true, userId: Number(uRow.id), role };
  } catch {
    return { ok: false, status: 401, error: "Auth check failed" };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);

  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").trim();
  const serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  const googleApiKey = (Deno.env.get("GOOGLE_MAPS_API_KEY") || "").trim();

  if (!supabaseUrl || !serviceKey) {
    return json({ ok: false, error: "Server configuration missing" }, 500);
  }

  const db = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const authCheck = await verifyActiveRiderOrAdmin(req, db);
  if (!authCheck.ok) {
    return json({ ok: false, error: authCheck.error }, authCheck.status);
  }

  if (!googleApiKey) {
    return json({ ok: false, error: "Routing service not configured" }, 503);
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON body" }, 400);
  }

  const originLat = Number(payload.originLat);
  const originLng = Number(payload.originLng);
  const destLat = Number(payload.destLat);
  const destLng = Number(payload.destLng);
  const vehicleType = payload.vehicleType === "car" ? "car" : "bike";
  const forceReroute = payload.forceReroute === true;

  if (!isCoordWithinServiceBounds(originLat, originLng) || !isCoordWithinServiceBounds(destLat, destLng)) {
    return json({ ok: false, error: "Coordinates outside Thailand service area" }, 400);
  }

  const straightDist = haversineMeters(originLat, originLng, destLat, destLng);
  if (straightDist > 200_000) {
    return json({ ok: false, error: "Route distance exceeds 200 km service limit" }, 400);
  }
  if (straightDist <= ARRIVAL_SHORTCIRCUIT_METERS) {
    const arrivedRes: RouteResponseBody = {
      ok: true,
      provider: "arrived_shortcircuit",
      distanceMeters: Math.round(straightDist),
      durationSeconds: 0,
      encodedPolyline: "",
      steps: [],
    };
    return json(arrivedRes, 200);
  }

  const now = Date.now();
  const cacheKey = `${originLat.toFixed(3)},${originLng.toFixed(3)}:${destLat.toFixed(3)},${destLng.toFixed(3)}:${vehicleType}`;
  const cached = routeCache.get(cacheKey);
  if (cached) {
    const age = now - cached.createdAt;
    if (age < CACHE_TTL_MS && (!forceReroute || age < REROUTE_MIN_INTERVAL_MS)) {
      return json({ ...cached.data, cached: true }, 200);
    }
  }

  if (!checkUserRateLimit(authCheck.userId, now)) {
    return json({ ok: false, error: "Rate limit exceeded, please retry shortly" }, 429);
  }
  const { data: routeDbRate } = await db.rpc("fn_check_and_record_slip_rate_limit", {
    p_user_id: authCheck.userId,
    p_context: "google_route_v2",
    p_max_10m: 60,
    p_max_1h: 240,
  });
  if (routeDbRate && routeDbRate.allowed === false) {
    return json({ ok: false, error: "Rate limit exceeded, please retry shortly" }, 429);
  }

  const travelMode = vehicleType === "car" ? "DRIVE" : "TWO_WHEELER";
  const routeModifiers =
    vehicleType === "car" ? {} : { avoidTolls: true, avoidHighways: true };

  const googleBody = {
    origin: {
      location: { latLng: { latitude: originLat, longitude: originLng } },
    },
    destination: {
      location: { latLng: { latitude: destLat, longitude: destLng } },
    },
    travelMode,
    routingPreference: "TRAFFIC_UNAWARE",
    routeModifiers,
    languageCode: "th",
    units: "METRIC",
  };

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 7500);
    let resp: Response;
    try {
      resp = await fetch(ROUTES_V2_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": googleApiKey,
          "X-Goog-FieldMask": FIELD_MASK,
        },
        body: JSON.stringify(googleBody),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!resp.ok) {
      return json(
        { ok: false, error: `Upstream routing error (${resp.status})` },
        502
      );
    }

    const raw = (await resp.json().catch(() => null)) as {
      routes?: Array<{
        distanceMeters?: number;
        duration?: string;
        polyline?: { encodedPolyline?: string };
        legs?: Array<{
          steps?: Array<{
            distanceMeters?: number;
            staticDuration?: string;
            navigationInstruction?: {
              maneuver?: string;
              instructions?: string;
            };
            startLocation?: { latLng?: { latitude?: number; longitude?: number } };
            endLocation?: { latLng?: { latitude?: number; longitude?: number } };
          }>;
        }>;
      }>;
    } | null;

    const route = raw?.routes?.[0];
    if (!route || !route.polyline?.encodedPolyline) {
      return json({ ok: false, error: "No route returned" }, 404);
    }

    const rawSteps = route.legs?.[0]?.steps || [];
    const steps: NormalizedStep[] = rawSteps.map((s) => {
      const start = s.startLocation?.latLng;
      const end = s.endLocation?.latLng;
      const lat =
        typeof start?.latitude === "number"
          ? start.latitude
          : typeof end?.latitude === "number"
            ? end.latitude
            : null;
      const lng =
        typeof start?.longitude === "number"
          ? start.longitude
          : typeof end?.longitude === "number"
            ? end.longitude
            : null;
      return {
        maneuver: String(s.navigationInstruction?.maneuver || "STRAIGHT"),
        instruction: String(s.navigationInstruction?.instructions || "").trim(),
        distanceMeters: Math.max(0, Math.round(Number(s.distanceMeters || 0))),
        durationSeconds: parseGoogleDurationSeconds(s.staticDuration),
        lat,
        lng,
      };
    });

    const result: RouteResponseBody = {
      ok: true,
      provider: "google_routes_v2",
      distanceMeters: Math.max(0, Math.round(Number(route.distanceMeters || straightDist))),
      durationSeconds: parseGoogleDurationSeconds(route.duration),
      encodedPolyline: route.polyline.encodedPolyline,
      steps,
    };

    pruneCacheIfNeeded(now);
    routeCache.set(cacheKey, { createdAt: now, data: result });
    return json(result, 200);
  } catch {
    return json({ ok: false, error: "Routing request failed" }, 502);
  }
});
