import { calculateDistanceKm } from './pricing';

export type PlaceCandidateSource =
  | 'google'
  | 'dumri_shop'
  | 'ordered'
  | 'arcgis'
  | 'nominatim'
  | 'photon';

export interface PlaceSearchCandidate {
  name: string;
  address: string;
  lat: number;
  lng: number;
  source: PlaceCandidateSource;
  icon?: string;
}

export interface RankedPlaceResult extends PlaceSearchCandidate {
  distanceKm: number;
  similarityScore: number;
  matchKind: 'exact' | 'similar' | 'nearby';
}

export interface SearchBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

const SOURCE_PRIORITY: Record<PlaceCandidateSource, number> = {
  google: 0,
  dumri_shop: 1,
  ordered: 2,
  arcgis: 3,
  nominatim: 4,
  photon: 5,
};

const THAI_SYNONYM_GROUPS: Array<{ triggers: string[]; expansions: string[] }> = [
  { triggers: ['ตลาดสด', 'ตลาด'], expansions: ['ตลาด', 'ตลาดสด', 'ตลาดเทศบาล', 'ตลาดนัด'] },
  { triggers: ['เซเว่น', '7-11', '7 eleven', '7eleven'], expansions: ['7-Eleven', '7-11', 'เซเว่น'] },
  { triggers: ['ซีเจ', 'cj'], expansions: ['CJ', 'ซีเจ มอร์', 'CJ MORE'] },
  { triggers: ['โลตัส', 'lotus'], expansions: ["Lotus's", 'โลตัส', 'โลตัส โก เฟรช'] },
  { triggers: ['บิ๊กซี', 'big c', 'bigc'], expansions: ['Big C', 'บิ๊กซี', 'บิ๊กซี มินิ'] },
  { triggers: ['ปตท', 'ptt'], expansions: ['PTT', 'ปตท.', 'ปั๊ม ปตท.'] },
  { triggers: ['ขายยา', 'ร้านยา'], expansions: ['ร้านขายยา', 'ร้านยา', 'เภสัช'] },
  { triggers: ['รพ', 'โรงพยาบาล'], expansions: ['โรงพยาบาล', 'รพ.สต.'] },
  { triggers: ['โรงเรียน', 'ร.ร.'], expansions: ['โรงเรียน'] },
  { triggers: ['อนามัย'], expansions: ['รพ.สต.', 'โรงพยาบาลส่งเสริมสุขภาพตำบล'] },
  { triggers: ['ปั๊ม'], expansions: ['ปั๊มน้ำมัน', 'PTT', 'PT', 'บางจาก'] },
];

const FAR_PROVINCE_PATTERN =
  /(กรุงเทพ|กทม|เชียงใหม่|เชียงราย|ภูเก็ต|พัทยา|ชลบุรี|ระยอง|ขอนแก่น|โคราช|นครราชสีมา|อุบลราชธานี|อุบล|ยโสธร|มุกดาหาร|ร้อยเอ็ด|สกลนคร|หนองคาย|นครพนม|บึงกาฬ|เลย|หนองบัวลำภู|อำนาจเจริญ|ศรีสะเกษ|สุรินทร์|บุรีรัมย์|ชัยภูมิ|นครสวรรค์|พิษณุโลก|สงขลา|หาดใหญ่|สุราษฎร์|กระบี่|อยุธยา|นนทบุรี|ปทุมธานี|สมุทรปราการ|อุดรธานี|กาฬสินธุ์|มหาสารคาม)/;

/**
 * Computes a geographic bounding box (in decimal degrees) centered around `(refLat, refLng)`
 * with an approximate radius in kilometers.
 */
export function computeSearchBounds(
  refLat: number,
  refLng: number,
  radiusKm = 25
): SearchBounds {
  const safeRadius = Math.max(1, Number.isFinite(radiusKm) ? radiusKm : 25);
  const deltaLat = safeRadius / 111;
  const cosLat = Math.max(0.15, Math.cos((refLat * Math.PI) / 180));
  const deltaLng = safeRadius / (111 * cosLat);

  return {
    minLat: Number((refLat - deltaLat).toFixed(5)),
    maxLat: Number((refLat + deltaLat).toFixed(5)),
    minLng: Number((refLng - deltaLng).toFixed(5)),
    maxLng: Number((refLng + deltaLng).toFixed(5)),
  };
}

/**
 * Normalizes Thai & English place text for fair fuzzy matching across sources.
 */
export function normalizeThaiPlaceText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[()[\]{}.,'"!?/\\\-_:;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Generates ordered Thai/English stem & retail synonym variants so searches like
 * `"ตลาดสด"` or `"เซเว่น"` also catch `"ตลาดเทศบาล..."`, `"ตลาดนัด..."`, or `"7-Eleven"`.
 */
export function extractThaiSearchVariants(query: string): string[] {
  const trimmed = String(query || '').trim();
  if (!trimmed) return [];

  const qLower = trimmed.toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];

  const pushVariant = (v: string) => {
    const clean = v.trim();
    if (!clean || clean.length < 2) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  };

  pushVariant(trimmed);

  for (const group of THAI_SYNONYM_GROUPS) {
    if (group.triggers.some((t) => qLower.includes(t.toLowerCase()))) {
      for (const exp of group.expansions) {
        pushVariant(exp);
      }
    }
  }

  // Strip generic leading Thai prefixes when user types "ร้านแม่สมศรี" -> "แม่สมศรี"
  const strippedShop = trimmed.replace(/^(ร้านค้า|ร้าน)\s*/, '').trim();
  if (strippedShop && strippedShop !== trimmed && strippedShop.length >= 3) {
    pushVariant(strippedShop);
  }

  // Add individual query tokens for multi-word queries
  const tokens = normalizeThaiPlaceText(trimmed).split(' ');
  for (const tok of tokens) {
    if (tok.length >= 2) {
      pushVariant(tok);
    }
  }

  return out.slice(0, 6);
}

function diceBigramSimilarity(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return 0;
  const aBigrams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    aBigrams.set(bg, (aBigrams.get(bg) || 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = aBigrams.get(bg) || 0;
    if (count > 0) {
      intersection++;
      aBigrams.set(bg, count - 1);
    }
  }

  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

/**
 * Scores how closely `candidateName` (and fallback `candidateAddress`) matches `query` in Thai/English.
 */
export function computeThaiSimilarity(
  query: string,
  candidateName: string,
  candidateAddress = ''
): number {
  const qNorm = normalizeThaiPlaceText(query).replace(/\s+/g, '');
  const nNorm = normalizeThaiPlaceText(candidateName).replace(/\s+/g, '');
  if (!qNorm || !nNorm) return 0;

  if (nNorm === qNorm) return 1.0;
  if (nNorm.startsWith(qNorm)) return 0.92;
  if (nNorm.includes(qNorm) || qNorm.includes(nNorm)) return 0.82;

  let best = diceBigramSimilarity(qNorm, nNorm);

  const variants = extractThaiSearchVariants(query);
  for (let i = 1; i < variants.length; i++) {
    const vNorm = normalizeThaiPlaceText(variants[i]).replace(/\s+/g, '');
    if (!vNorm) continue;
    if (nNorm.includes(vNorm) || vNorm.includes(nNorm)) {
      best = Math.max(best, 0.68);
    } else {
      best = Math.max(best, diceBigramSimilarity(vNorm, nNorm) * 0.9);
    }
  }

  const aNorm = normalizeThaiPlaceText(candidateAddress).replace(/\s+/g, '');
  if (aNorm && aNorm.includes(qNorm)) {
    best = Math.max(best, 0.35);
  }

  return Number(Math.min(1, best).toFixed(3));
}

/**
 * Allows province-wide results ONLY when the user explicitly types a province/city name.
 */
export function hasExplicitFarProvinceMention(query: string): boolean {
  return FAR_PROVINCE_PATTERN.test(String(query || ''));
}

/**
 * Deduplicates multi-source place results, filters out faraway non-local noise (> maxRadiusKm),
 * enforces name-similarity threshold, and ranks by combined name match + pin proximity.
 */
export function rankAndFilterNearbyPlaces(
  candidates: PlaceSearchCandidate[],
  query: string,
  refLat: number,
  refLng: number,
  opts?: { maxRadiusKm?: number; limit?: number }
): RankedPlaceResult[] {
  const maxRadiusKm = opts?.maxRadiusKm ?? 35;
  const limit = opts?.limit ?? 10;
  const allowFar = hasExplicitFarProvinceMention(query);
  const trimmedQuery = String(query || '').trim();

  const deduped: Array<RankedPlaceResult> = [];

  // Process higher-trust sources first so dedupe keeps the best record
  const sortedBySource = [...candidates].sort(
    (a, b) => (SOURCE_PRIORITY[a.source] ?? 9) - (SOURCE_PRIORITY[b.source] ?? 9)
  );

  for (const item of sortedBySource) {
    const cleanName = String(item?.name || '').trim();
    if (!cleanName || !Number.isFinite(item.lat) || !Number.isFinite(item.lng)) continue;

    const distKm = Number(calculateDistanceKm(refLat, refLng, item.lat, item.lng).toFixed(2));
    if (!allowFar && distKm > maxRadiusKm) continue;

    const sim = trimmedQuery
      ? computeThaiSimilarity(trimmedQuery, cleanName, item.address)
      : 0.5;
    if (trimmedQuery && sim < 0.25) continue;

    const norm = normalizeThaiPlaceText(cleanName).replace(/\s+/g, '');
    const isDup = deduped.some((existing) => {
      const exNorm = normalizeThaiPlaceText(existing.name).replace(/\s+/g, '');
      const distBetween = calculateDistanceKm(item.lat, item.lng, existing.lat, existing.lng);
      return (
        (exNorm === norm && distBetween < 0.15) ||
        (exNorm === norm && existing.address === item.address)
      );
    });

    if (isDup) continue;

    const matchKind: RankedPlaceResult['matchKind'] = !trimmedQuery
      ? 'nearby'
      : sim >= 0.8
      ? 'exact'
      : 'similar';

    deduped.push({
      ...item,
      name: cleanName,
      address: String(item.address || 'พื้นที่ใกล้จุดปักหมุด').trim(),
      distanceKm: distKm,
      similarityScore: sim,
      matchKind,
    });
  }

  deduped.sort((a, b) => {
    const scoreA =
      a.similarityScore * 10 -
      Math.min(a.distanceKm, maxRadiusKm) * 0.25 -
      (SOURCE_PRIORITY[a.source] ?? 5) * 0.05;
    const scoreB =
      b.similarityScore * 10 -
      Math.min(b.distanceKm, maxRadiusKm) * 0.25 -
      (SOURCE_PRIORITY[b.source] ?? 5) * 0.05;

    if (Math.abs(scoreB - scoreA) > 0.01) {
      return scoreB - scoreA;
    }
    return a.distanceKm - b.distanceKm;
  });

  return deduped.slice(0, limit);
}

/**
 * Formats distance cleanly for dropdown badges (`350 ม.`, `1.8 กม.`, `14 กม.`).
 */
export function formatPlaceDistance(distanceKm: number): string {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return '';
  if (distanceKm < 1) {
    return `${Math.max(10, Math.round(distanceKm * 1000))} ม.`;
  }
  if (distanceKm < 10) {
    return `${Number(distanceKm.toFixed(1))} กม.`;
  }
  return `${Math.round(distanceKm)} กม.`;
}

/**
 * Picks the most accurate search origin pin on Mart screen:
 * 1) Active pinned shop location -> 2) Customer home delivery pin -> 3) Real GPS coords -> 4) Launch hub default.
 */
export function resolveMartSearchAnchor(input: {
  selectedMarket?: { lat: number; lng: number; name?: string } | null;
  deliveryPin?: { lat: number; lng: number; addressText?: string } | null;
  userCoords?: { lat: number; lng: number } | null;
  defaultCoords: { lat: number; lng: number; addressText?: string };
}): { lat: number; lng: number; source: 'shop_pin' | 'delivery_pin' | 'gps' | 'default'; anchorLabel: string } {
  const { selectedMarket, deliveryPin, userCoords, defaultCoords } = input;

  if (
    selectedMarket &&
    Number.isFinite(selectedMarket.lat) &&
    Number.isFinite(selectedMarket.lng)
  ) {
    return {
      lat: selectedMarket.lat,
      lng: selectedMarket.lng,
      source: 'shop_pin',
      anchorLabel: 'หมุดร้านที่ปัก',
    };
  }

  if (deliveryPin && Number.isFinite(deliveryPin.lat) && Number.isFinite(deliveryPin.lng)) {
    return {
      lat: deliveryPin.lat,
      lng: deliveryPin.lng,
      source: 'delivery_pin',
      anchorLabel: 'หมุดส่งของ',
    };
  }

  if (userCoords && Number.isFinite(userCoords.lat) && Number.isFinite(userCoords.lng)) {
    return {
      lat: userCoords.lat,
      lng: userCoords.lng,
      source: 'gps',
      anchorLabel: 'พิกัดปัจจุบัน',
    };
  }

  return {
    lat: defaultCoords.lat,
    lng: defaultCoords.lng,
    source: 'default',
    anchorLabel: 'อ.ศรีธาตุ',
  };
}

/**
 * Builds a Places API (New) Text Search POST descriptor biased to the pinned circle.
 */
export function buildGooglePlacesTextSearchRequest(
  query: string,
  refLat: number,
  refLng: number,
  radiusMeters = 25000
): {
  url: string;
  fieldMask: string;
  body: {
    textQuery: string;
    languageCode: string;
    regionCode: string;
    maxResultCount: number;
    locationBias: {
      circle: {
        center: { latitude: number; longitude: number };
        radius: number;
      };
    };
  };
} {
  const safeRadius = Math.min(50000, Math.max(1000, Math.round(radiusMeters)));
  return {
    url: 'https://places.googleapis.com/v1/places:searchText',
    fieldMask: 'places.displayName,places.formattedAddress,places.shortFormattedAddress,places.location',
    body: {
      textQuery: String(query || '').trim(),
      languageCode: 'th',
      regionCode: 'TH',
      maxResultCount: 10,
      locationBias: {
        circle: {
          center: {
            latitude: refLat,
            longitude: refLng,
          },
          radius: safeRadius,
        },
      },
    },
  };
}

/**
 * Builds bounded fallback URLs (ArcGIS + Nominatim + Photon) tightly constrained around `(refLat, refLng)`.
 */
export function buildBoundedFallbackUrls(
  query: string,
  refLat: number,
  refLng: number,
  radiusKm = 25
): {
  arcgisSuggestUrl: string;
  arcgisFindUrl: string;
  arcgisNearbyPoiUrl: string;
  nominatimBoundedUrl: string;
  photonBoundedUrl: string;
} {
  const qEnc = encodeURIComponent(String(query || '').trim());
  const bounds = computeSearchBounds(refLat, refLng, radiusKm);
  const searchExtent = `${bounds.minLng},${bounds.minLat},${bounds.maxLng},${bounds.maxLat}`;
  const viewbox = `${bounds.minLng},${bounds.maxLat},${bounds.maxLng},${bounds.minLat}`;
  const distMeters = Math.max(1000, Math.round(radiusKm * 1000));

  const poiBounds = computeSearchBounds(refLat, refLng, Math.min(10, radiusKm));
  const poiExtent = `${poiBounds.minLng},${poiBounds.minLat},${poiBounds.maxLng},${poiBounds.maxLat}`;

  return {
    arcgisSuggestUrl: `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/suggest?text=${qEnc}&location=${refLng},${refLat}&searchExtent=${searchExtent}&distance=${distMeters}&countryCode=THA&maxSuggestions=6&f=json`,
    arcgisFindUrl: `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?SingleLine=${qEnc}&location=${refLng},${refLat}&searchExtent=${searchExtent}&distance=${distMeters}&countryCode=THA&outFields=PlaceName,Place_addr,Type&maxLocations=8&f=json&langCode=th`,
    arcgisNearbyPoiUrl: `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?category=POI&location=${refLng},${refLat}&searchExtent=${poiExtent}&outFields=PlaceName,Place_addr,Type&maxLocations=25&f=json&langCode=th`,
    nominatimBoundedUrl: `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${qEnc}&countrycodes=th&viewbox=${viewbox}&bounded=1&limit=8&namedetails=1&accept-language=th`,
    photonBoundedUrl: `https://photon.komoot.io/api/?q=${qEnc}&lat=${refLat}&lon=${refLng}&bbox=${searchExtent}&limit=8`,
  };
}
