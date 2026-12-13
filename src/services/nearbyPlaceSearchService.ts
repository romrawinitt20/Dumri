import { supabase } from '../lib/supabase';
import { getGoogleMapsApiKey } from '../utils/googleMapsConfig';
import {
  buildBoundedFallbackUrls,
  buildGooglePlacesTextSearchRequest,
  computeThaiSimilarity,
  extractThaiSearchVariants,
  normalizeThaiPlaceText,
  rankAndFilterNearbyPlaces,
  type PlaceSearchCandidate,
  type RankedPlaceResult,
} from '../utils/nearbyPlaceSearch';

export interface SearchNearbyPlacesParams {
  query: string;
  refLat: number;
  refLng: number;
  orderedPlaces?: Array<{
    name: string;
    address: string;
    lat: number;
    lng: number;
  }>;
  maxRadiusKm?: number;
  limit?: number;
}

export interface SearchNearbyPlacesResponse {
  results: RankedPlaceResult[];
  engineUsed: 'google_maps' | 'pin_bounded_map';
}

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 40;
const DUMRI_SHOPS_CACHE_TTL_MS = 3 * 60 * 1000;

const searchResultCache = new Map<
  string,
  { timestamp: number; response: SearchNearbyPlacesResponse }
>();

let cachedDumriShops: PlaceSearchCandidate[] = [];
let cachedDumriShopsAt = 0;

async function fetchJsonSafe(
  url: string,
  init?: RequestInit,
  timeoutMs = 3400
): Promise<any> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => {
    try {
      controller?.abort();
    } catch {}
  }, timeoutMs);

  try {
    const res = await fetch(
      url,
      controller ? { ...init, signal: controller.signal } : init
    );
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Loads approved partner shops from `merchant_profiles` via RLS-safe `fn_list_public_merchants` RPC.
 */
async function loadCachedDumriShops(): Promise<PlaceSearchCandidate[]> {
  const now = Date.now();
  if (cachedDumriShopsAt > 0 && now - cachedDumriShopsAt < DUMRI_SHOPS_CACHE_TTL_MS) {
    return cachedDumriShops;
  }

  try {
    const { data, error } = await supabase.rpc('fn_list_public_merchants', {
      p_limit: 120,
      p_only_open: false,
    });
    if (!error && Array.isArray(data)) {
      cachedDumriShops = (data as any[])
        .map((row): PlaceSearchCandidate | null => {
          const lat = Number(row?.lat);
          const lng = Number(row?.lng);
          const name = String(row?.shop_name || '').trim();
          if (!name || !Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) {
            return null;
          }
          return {
            name,
            address: String(row?.address_text || 'ร้านค้าในพื้นที่บริการ DUMRI').trim(),
            lat,
            lng,
            source: 'dumri_shop',
            icon: '🏪',
          };
        })
        .filter((x): x is PlaceSearchCandidate => Boolean(x));
      cachedDumriShopsAt = now;
      return cachedDumriShops;
    }
  } catch {}

  return cachedDumriShops;
}

async function queryGooglePlaces(
  query: string,
  refLat: number,
  refLng: number,
  maxRadiusKm: number
): Promise<PlaceSearchCandidate[]> {
  const apiKey = getGoogleMapsApiKey();
  if (!apiKey) return [];

  const req = buildGooglePlacesTextSearchRequest(
    query,
    refLat,
    refLng,
    Math.min(50000, Math.round(maxRadiusKm * 1000))
  );

  const data = await fetchJsonSafe(
    req.url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': req.fieldMask,
      },
      body: JSON.stringify(req.body),
    },
    3600
  );

  const places = Array.isArray(data?.places) ? data.places : [];
  return places
    .map((p: any): PlaceSearchCandidate | null => {
      const name = String(p?.displayName?.text || '').trim();
      const lat = Number(p?.location?.latitude);
      const lng = Number(p?.location?.longitude);
      if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      return {
        name,
        address: String(p?.shortFormattedAddress || p?.formattedAddress || 'ใกล้จุดปักหมุด').trim(),
        lat,
        lng,
        source: 'google',
        icon: '📍',
      };
    })
    .filter((x: PlaceSearchCandidate | null): x is PlaceSearchCandidate => Boolean(x));
}

async function queryArcgisTerm(
  term: string,
  refLat: number,
  refLng: number,
  radiusKm: number,
  includeSuggest: boolean
): Promise<PlaceSearchCandidate[]> {
  const urls = buildBoundedFallbackUrls(term, refLat, refLng, radiusKm);

  const arcSuggestPromise = includeSuggest
    ? fetchJsonSafe(urls.arcgisSuggestUrl, undefined, 3200).then(async (sData) => {
        const sugs = Array.isArray(sData?.suggestions) ? sData.suggestions.slice(0, 4) : [];
        const resolved = await Promise.all(
          sugs.map(async (s: any): Promise<PlaceSearchCandidate | null> => {
            if (!s?.magicKey || !s?.text) return null;
            const cData = await fetchJsonSafe(
              `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?SingleLine=${encodeURIComponent(
                s.text
              )}&magicKey=${encodeURIComponent(
                s.magicKey
              )}&outFields=PlaceName,Place_addr,Type&f=json&langCode=th`,
              undefined,
              2800
            );
            const cand = cData?.candidates?.[0];
            if (!cand?.location) return null;
            const name = String(cand.attributes?.PlaceName || s.text.split(',')[0] || '').trim();
            const address = String(cand.attributes?.Place_addr || cand.address || s.text || 'ประเทศไทย').trim();
            if (!name) return null;
            return { name, address, lat: cand.location.y, lng: cand.location.x, source: 'arcgis' };
          })
        );
        return resolved.filter((x): x is PlaceSearchCandidate => Boolean(x));
      })
    : Promise.resolve([] as PlaceSearchCandidate[]);

  const arcFindPromise = fetchJsonSafe(urls.arcgisFindUrl, undefined, 3200).then((data) => {
    const cands = Array.isArray(data?.candidates) ? data.candidates : [];
    return cands
      .map((c: any): PlaceSearchCandidate | null => {
        if (!c?.location) return null;
        const name = String(c.attributes?.PlaceName || (c.address || '').split(',')[0] || '').trim();
        const address = String(c.attributes?.Place_addr || c.address || 'ประเทศไทย').trim();
        if (!name) return null;
        return { name, address, lat: c.location.y, lng: c.location.x, source: 'arcgis' };
      })
      .filter((x: PlaceSearchCandidate | null): x is PlaceSearchCandidate => Boolean(x));
  });

  const [sugs, finds] = await Promise.all([arcSuggestPromise, arcFindPromise]);
  return [...sugs, ...finds];
}

async function queryNominatimBounded(
  term: string,
  refLat: number,
  refLng: number,
  radiusKm: number
): Promise<PlaceSearchCandidate[]> {
  const { nominatimBoundedUrl } = buildBoundedFallbackUrls(term, refLat, refLng, radiusKm);
  const data = await fetchJsonSafe(nominatimBoundedUrl, undefined, 3200);
  if (!Array.isArray(data)) return [];
  return data
    .map((item: any): PlaceSearchCandidate | null => {
      const parts = String(item?.display_name || '').split(',');
      const mainTitle = String(item?.namedetails?.['name:th'] || item?.name || parts[0] || term).trim();
      const subAddr = parts.slice(1, 4).join(',').trim() || item?.display_name || 'ประเทศไทย';
      const latV = parseFloat(item?.lat);
      const lngV = parseFloat(item?.lon);
      if (!mainTitle || !Number.isFinite(latV) || !Number.isFinite(lngV)) return null;
      return { name: mainTitle, address: subAddr, lat: latV, lng: lngV, source: 'nominatim' };
    })
    .filter((x: PlaceSearchCandidate | null): x is PlaceSearchCandidate => Boolean(x));
}

async function queryPhotonBounded(
  term: string,
  refLat: number,
  refLng: number,
  radiusKm: number
): Promise<PlaceSearchCandidate[]> {
  const { photonBoundedUrl } = buildBoundedFallbackUrls(term, refLat, refLng, radiusKm);
  const data = await fetchJsonSafe(photonBoundedUrl, undefined, 3200);
  const feats = Array.isArray(data?.features) ? data.features : [];
  return feats
    .map((f: any): PlaceSearchCandidate | null => {
      const p = f?.properties || {};
      const g = f?.geometry?.coordinates;
      if (!Array.isArray(g) || !p.name) return null;
      if (p.countrycode && String(p.countrycode).toUpperCase() !== 'TH') return null;
      const sub = [p.street, p.district, p.city, p.state].filter(Boolean).join(', ') || 'ประเทศไทย';
      const lat = Number(g[1]);
      const lng = Number(g[0]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      return { name: String(p.name).trim(), address: sub, lat, lng, source: 'photon' };
    })
    .filter((x: PlaceSearchCandidate | null): x is PlaceSearchCandidate => Boolean(x));
}

async function queryNearbyPoiScan(
  primaryQuery: string,
  refLat: number,
  refLng: number,
  radiusKm: number
): Promise<PlaceSearchCandidate[]> {
  const { arcgisNearbyPoiUrl } = buildBoundedFallbackUrls(primaryQuery, refLat, refLng, radiusKm);
  const data = await fetchJsonSafe(arcgisNearbyPoiUrl, undefined, 3200);
  const cands = Array.isArray(data?.candidates) ? data.candidates : [];
  return cands
    .map((c: any): PlaceSearchCandidate | null => {
      if (!c?.location) return null;
      const name = String(c.attributes?.PlaceName || '').trim();
      const address = String(c.attributes?.Place_addr || c.address || 'ใกล้จุดปักหมุด').trim();
      if (!name) return null;
      if (computeThaiSimilarity(primaryQuery, name, address) < 0.3) return null;
      return { name, address, lat: c.location.y, lng: c.location.x, source: 'arcgis' };
    })
    .filter((x: PlaceSearchCandidate | null): x is PlaceSearchCandidate => Boolean(x));
}

function storeSearchCache(key: string, response: SearchNearbyPlacesResponse) {
  if (searchResultCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = searchResultCache.keys().next().value;
    if (oldestKey) searchResultCache.delete(oldestKey);
  }
  searchResultCache.set(key, { timestamp: Date.now(), response });
}

/**
 * Unified nearby & similar-name place search engine:
 * 1) Uses Google Places API (New) `locationBias` circle when `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` is configured.
 * 2) Merges approved DUMRI shops + customer-ordered places + pin-bounded ArcGIS/Nominatim/Photon + Thai stems.
 * 3) Filters faraway (>35 km) noise unless province is explicitly queried, and ranks closest similar-named matches first.
 */
export async function searchNearbyPlaces(
  params: SearchNearbyPlacesParams
): Promise<SearchNearbyPlacesResponse> {
  const trimmed = String(params.query || '').trim();
  const refLat = Number.isFinite(params.refLat) ? params.refLat : 16.9688;
  const refLng = Number.isFinite(params.refLng) ? params.refLng : 103.2185;
  const maxRadiusKm = params.maxRadiusKm ?? 35;
  const limit = params.limit ?? 10;

  if (!trimmed) {
    return { results: [], engineUsed: getGoogleMapsApiKey() ? 'google_maps' : 'pin_bounded_map' };
  }

  const orderedCount = params.orderedPlaces?.length ?? 0;
  const cacheKey = `${normalizeThaiPlaceText(trimmed)}|${refLat.toFixed(2)}|${refLng.toFixed(2)}|${maxRadiusKm}|${orderedCount}`;
  const cached = searchResultCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < SEARCH_CACHE_TTL_MS) {
    return cached.response;
  }

  const orderedCandidates: PlaceSearchCandidate[] = (params.orderedPlaces || []).map((m) => ({
    name: m.name,
    address: m.address,
    lat: m.lat,
    lng: m.lng,
    source: 'ordered',
    icon: '🏪',
  }));

  const dumriShops = await loadCachedDumriShops();
  const localCandidates = [...orderedCandidates, ...dumriShops];

  // Primary Engine: Google Maps Places API (New) when key is configured
  const googleCandidates = await queryGooglePlaces(trimmed, refLat, refLng, Math.min(25, maxRadiusKm));
  if (googleCandidates.length > 0) {
    const rankedGoogle = rankAndFilterNearbyPlaces(
      [...googleCandidates, ...localCandidates],
      trimmed,
      refLat,
      refLng,
      { maxRadiusKm, limit }
    );
    if (rankedGoogle.length > 0) {
      const response: SearchNearbyPlacesResponse = {
        results: rankedGoogle,
        engineUsed: 'google_maps',
      };
      storeSearchCache(cacheKey, response);
      return response;
    }
  }

  // Fallback / Pin-Bounded Map Engine (zero API-key cost, strictly bounded to pinned area)
  const boundedRadiusKm = Math.min(25, maxRadiusKm);
  const variants = extractThaiSearchVariants(trimmed);
  const secondaryStem = variants.length > 1 ? variants[1] : null;

  const fallbackJobs: Array<Promise<PlaceSearchCandidate[]>> = [
    queryArcgisTerm(trimmed, refLat, refLng, boundedRadiusKm, true),
    queryNominatimBounded(trimmed, refLat, refLng, boundedRadiusKm),
    queryPhotonBounded(trimmed, refLat, refLng, boundedRadiusKm),
    queryNearbyPoiScan(trimmed, refLat, refLng, boundedRadiusKm),
  ];

  if (secondaryStem) {
    fallbackJobs.push(queryArcgisTerm(secondaryStem, refLat, refLng, boundedRadiusKm, false));
    fallbackJobs.push(queryNominatimBounded(secondaryStem, refLat, refLng, boundedRadiusKm));
  }

  const fallbackGroups = await Promise.all(fallbackJobs);
  const allCandidates = [...localCandidates, ...fallbackGroups.flat()];

  const rankedFallback = rankAndFilterNearbyPlaces(
    allCandidates,
    trimmed,
    refLat,
    refLng,
    { maxRadiusKm, limit }
  );

  const response: SearchNearbyPlacesResponse = {
    results: rankedFallback,
    engineUsed: 'pin_bounded_map',
  };
  storeSearchCache(cacheKey, response);
  return response;
}
