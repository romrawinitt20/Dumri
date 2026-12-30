/**
 * Central Screen Cache Registry (v7.91)
 * Avoids circular imports between AuthContext and Expo Router screens while
 * guaranteeing every module-level screen cache is wiped on signOut / SIGNED_OUT.
 */

type CacheClearer = () => void;

const clearers = new Map<string, CacheClearer>();

export function registerScreenCacheClearer(key: string, fn: CacheClearer): void {
  clearers.set(key, fn);
}

export function clearAllRegisteredScreenCaches(): void {
  for (const fn of clearers.values()) {
    try {
      fn();
    } catch {}
  }
}

export function getRegisteredScreenCacheKeys(): string[] {
  return Array.from(clearers.keys());
}
