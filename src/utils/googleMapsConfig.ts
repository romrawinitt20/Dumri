/**
 * Google Maps JavaScript & Places API configuration helper.
 * Set EXPO_PUBLIC_GOOGLE_MAPS_API_KEY in .env to enable 100% native Google Maps POI clicking
 * (click any shop/place icon on Google Maps -> exact Place ID name & coordinates)
 * and native Google Places Autocomplete search.
 */
export function getGoogleMapsApiKey(): string {
  const raw = String(process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY || '').trim();
  if (!raw || raw === 'YOUR_GOOGLE_MAPS_API_KEY' || raw.length < 20) {
    return '';
  }
  // Keep strictly valid Google API key characters so it is safe to embed in script URLs
  if (!/^[A-Za-z0-9_-]{20,120}$/.test(raw)) {
    return '';
  }
  return raw;
}
