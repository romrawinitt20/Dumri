import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Alert,
  Platform,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../src/lib/supabase';
import { useAuth } from '../src/context/AuthContext';
import { useUserLocation } from '../src/utils/userLocation';
import { calculateDistanceKm, LAUNCH_HUB_COORDINATES } from '../src/utils/pricing';
import { calculateRideFare, getRideVehicleOptions } from '../src/utils/ridePricing';
import { PlatformSettingsService } from '../src/services/platformSettingsService';
import { uploadPaymentSlip } from '../src/services/orderService';
import { SlipAutoVerifyService } from '../src/services/slipAutoVerifyService';
import { PlatformSecurityGuard } from '../src/services/platformSecurityGuard';
import { CleanLineIcon, ServiceTileSvgIcon } from '../src/components/CustomerGrabIcons';
import { CustomerGoogleMapPinPicker } from '../src/components/CustomerGoogleMapPinPicker';
import { PromptPayQRCodeCard } from '../src/components/PromptPayQRCodeCard';
import { PromptPaySlipUploader, SlipStatusBanner } from '../src/components/PromptPaySlipUploader';
import { pickSlipImageAsset, prepareSlipPayload } from '../src/utils/slipImageHelper';
import {
  buildTypedShopMarket,
  parseMartPickupLabel,
  type MartOrderedPlace,
} from '../src/utils/martPlacesHelper';
import { makeFontStyle } from '../src/theme/typography';
import { showAlert } from '../src/utils/alert';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';

interface MarketOption {
  id: string;
  name: string;
  category: string;
  address: string;
  lat: number;
  lng: number;
}

const MART_SAVED_DELIVERY_PIN_KEY = 'dumri_mart_saved_delivery_pin_v1';

const PRESET_CHIPS = [
  { name: 'ผักสดหอม', quantity: '1 กิโล' },
  { name: 'มะนาวแป้นสด', quantity: '1 กิโล' },
  { name: 'พริกขี้หนูสด', quantity: '5 ขีด' },
  { name: 'ไข่ไก่เบอร์ 2', quantity: '1 แผง' },
  { name: 'เนื้อหมูสันใน', quantity: '1 กิโล' },
  { name: 'น้ำมันพืช', quantity: '1 ขวด' },
];

export default function CustomerMartScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { coords: userCoords, locationName: userLocName } = useUserLocation();
  const sheetBottomPad = useSafeSheetPadding(16);

  const [selectedMarket, setSelectedMarket] = useState<MarketOption | null>(null);
  const [orderedMarkets, setOrderedMarkets] = useState<MartOrderedPlace[]>([]);
  const [customMarketName, setCustomMarketName] = useState('');
  const [storeLandmark, setStoreLandmark] = useState('');
  const [activePinTarget, setActivePinTarget] = useState<'shop' | 'customer'>('shop');
  const [searchShopQuery, setSearchShopQuery] = useState('');
  const [shopSearchResults, setShopSearchResults] = useState<
    Array<{ name: string; address: string; lat: number; lng: number }>
  >([]);
  const [isSearchingShop, setIsSearchingShop] = useState(false);
  const [showShopSearchDropdown, setShowShopSearchDropdown] = useState(false);

  const [shoppingItems, setShoppingItems] = useState<Array<{ id: number; name: string; quantity: string }>>([]);
  const [newItemName, setNewItemName] = useState('');
  const [newItemQty, setNewItemQty] = useState('1 กิโล');
  const [orderNote, setOrderNote] = useState('');
  const [parcelWeightKg, setParcelWeightKg] = useState<number>(5);
  const [customWeightInput, setCustomWeightInput] = useState<string>('5');
  const [selectedVehicle, setSelectedVehicle] = useState<'bike' | 'car'>('bike');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'promptpay'>('cash');
  const [isCashRestricted, setIsCashRestricted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingMartOrder, setPendingMartOrder] = useState<{
    orderId: number;
    orderNo: string;
    totalAmount: number;
    placedAt: string;
  } | null>(null);
  const [showMartPromptPayModal, setShowMartPromptPayModal] = useState(false);
  const [martSlipUri, setMartSlipUri] = useState<string | null>(null);
  const [martSlipBase64, setMartSlipBase64] = useState<string | null>(null);
  const [martSlipExt, setMartSlipExt] = useState<'png' | 'jpg' | 'webp'>('jpg');
  const [verifyingMartSlip, setVerifyingMartSlip] = useState(false);
  const [martSlipStatus, setMartSlipStatus] = useState<SlipStatusBanner | null>(null);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const isSubmittingRef = useRef(false);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchReqIdRef = useRef(0);

  useEffect(() => {
    const unsub = PlatformSettingsService.subscribe(() => setSettingsVersion((v) => v + 1));
    return () => {
      unsub();
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, []);

  useEffect(() => {
    if (profile?.phone) {
      PlatformSecurityGuard.isPhoneCashRestricted(profile.phone)
        .then((restricted) => setIsCashRestricted(Boolean(restricted)))
        .catch(() => {});
    }
  }, [profile?.phone]);

  const vehicleOptions = useMemo(() => getRideVehicleOptions(), [settingsVersion]);
  const bikeRateOpt = vehicleOptions.find((v) => v.id === 'bike') || vehicleOptions[0];
  const carRateOpt = vehicleOptions.find((v) => v.id === 'car') || vehicleOptions[1];

  // Customer delivery destination pin & address
  const [deliveryPin, setDeliveryPin] = useState<{
    lat: number;
    lng: number;
    addressText: string;
  } | null>(null);
  const [isShopPinned, setIsShopPinned] = useState<boolean>(false);
  const [roadDistanceKm, setRoadDistanceKm] = useState<number | null>(null);
  const [showMap, setShowMap] = useState<boolean>(true);

  // Restore remembered Home Delivery Pin & load organic ordered Mart places from Supabase
  const loadOrderedMarkets = async () => {
    try {
      const { data, error } = await supabase.rpc('fn_get_popular_mart_places', {
        p_limit: 12,
      });
      if (!error && Array.isArray(data)) {
        const mapped: MartOrderedPlace[] = data
          .filter((row: any) => row?.name && Number.isFinite(Number(row.lat)) && Number.isFinite(Number(row.lng)))
          .map((row: any, idx: number) => {
            const parsed = parseMartPickupLabel(String(row.name || ''));
            return {
              id: String(row.place_key || `ordered-${idx}`),
              name: parsed.name || String(row.name).trim(),
              address: String(row.address || parsed.address || 'พื้นที่ให้บริการ DUMRI').trim(),
              lat: Number(row.lat),
              lng: Number(row.lng),
              orderCount: Math.max(1, Number(row.order_count || 1)),
            };
          });
        setOrderedMarkets(mapped);
        return;
      }
      setOrderedMarkets([]);
    } catch {
      setOrderedMarkets([]);
    }
  };

  useEffect(() => {
    let active = true;
    loadOrderedMarkets();
    (async () => {
      try {
        const savedDeliveryRaw = await AsyncStorage.getItem(MART_SAVED_DELIVERY_PIN_KEY);
        if (!active) return;
        if (savedDeliveryRaw) {
          const parsedDel = JSON.parse(savedDeliveryRaw);
          if (parsedDel && typeof parsedDel.lat === 'number' && typeof parsedDel.lng === 'number') {
            setDeliveryPin({
              lat: parsedDel.lat,
              lng: parsedDel.lng,
              addressText: parsedDel.addressText || `${parsedDel.lat.toFixed(5)}, ${parsedDel.lng.toFixed(5)}`,
            });
          }
        }
      } catch {}
    })();
    return () => {
      active = false;
    };
  }, []);

  const persistShopPin = (_market: MarketOption, _customName: string) => {
    setIsShopPinned(true);
  };

  const persistDeliveryPin = (pin: { lat: number; lng: number; addressText: string }) => {
    AsyncStorage.setItem(MART_SAVED_DELIVERY_PIN_KEY, JSON.stringify(pin)).catch(() => {});
  };

  // Default district coordinates (Launch hub: Si That, Udon Thani)
  const defaultDistrictCoords = useMemo(
    () => ({
      lat: LAUNCH_HUB_COORDINATES.siThat.lat,
      lng: LAUNCH_HUB_COORDINATES.siThat.lng,
      addressText: 'อ.ศรีธาตุ จ.อุดรธานี',
    }),
    []
  );

  const refOriginForCustomer = selectedMarket ?? defaultDistrictCoords;
  const customerLat = deliveryPin?.lat ?? (
    userCoords && calculateDistanceKm(refOriginForCustomer.lat, refOriginForCustomer.lng, userCoords.lat, userCoords.lng) <= 45
      ? userCoords.lat
      : defaultDistrictCoords.lat
  );

  const customerLng = deliveryPin?.lng ?? (
    userCoords && calculateDistanceKm(refOriginForCustomer.lat, refOriginForCustomer.lng, userCoords.lat, userCoords.lng) <= 45
      ? userCoords.lng
      : defaultDistrictCoords.lng
  );

  const customerAddress = deliveryPin?.addressText ?? (
    userCoords && calculateDistanceKm(refOriginForCustomer.lat, refOriginForCustomer.lng, userCoords.lat, userCoords.lng) <= 45
      ? (userLocName || 'บ้านของคุณ (พิกัด GPS)')
      : defaultDistrictCoords.addressText
  );

  // Proactive real road route calculation between Selected Market and Customer Home (only after shop selected)
  useEffect(() => {
    if (!selectedMarket) {
      setRoadDistanceKm(null);
      return;
    }
    let isCancelled = false;
    const fetchRealRoadRoute = async () => {
      try {
        const url = `https://router.project-osrm.org/route/v1/driving/${selectedMarket.lng},${selectedMarket.lat};${customerLng},${customerLat}?overview=false&alternatives=true`;
        const res = await fetch(url);
        const data = await res.json();
        if (!isCancelled && data?.routes && data.routes.length > 0) {
          let shortest = data.routes[0];
          for (let i = 1; i < data.routes.length; i++) {
            if (data.routes[i].distance < shortest.distance) {
              shortest = data.routes[i];
            }
          }
          const dMeters = shortest.distance;
          const dKm = Number((dMeters / 1000).toFixed(1));
          setRoadDistanceKm(Math.max(0.5, dKm));
        } else {
          const straight = calculateDistanceKm(selectedMarket.lat, selectedMarket.lng, customerLat, customerLng);
          setRoadDistanceKm(Number((straight * 1.25).toFixed(1)));
        }
      } catch {
        const straight = calculateDistanceKm(selectedMarket.lat, selectedMarket.lng, customerLat, customerLng);
        setRoadDistanceKm(Number((straight * 1.25).toFixed(1)));
      }
    };
    fetchRealRoadRoute();
    return () => {
      isCancelled = true;
    };
  }, [selectedMarket?.lat, selectedMarket?.lng, customerLat, customerLng]);

  // Actual Distance (km) — null until customer chooses/pins a store
  const distanceKm = useMemo(() => {
    if (!selectedMarket) return null;
    if (typeof roadDistanceKm === 'number' && roadDistanceKm > 0) {
      return roadDistanceKm;
    }
    const straight = calculateDistanceKm(selectedMarket.lat, selectedMarket.lng, customerLat, customerLng);
    return Number((straight * 1.25).toFixed(1));
  }, [roadDistanceKm, selectedMarket, customerLat, customerLng]);

  // Delivery fee strictly follows unified ride model including parcel/groceries weight
  const deliveryFare = useMemo(() => {
    if (distanceKm === null) return null;
    return calculateRideFare(distanceKm, selectedVehicle, parcelWeightKg);
  }, [distanceKm, selectedVehicle, parcelWeightKg]);

  const isOverCashLimit = Boolean(deliveryFare && deliveryFare.totalAmountToPay > 500);
  const isCashDisabled = isOverCashLimit || isCashRestricted;
  const effectivePaymentMethod: 'cash' | 'promptpay' = isCashDisabled ? 'promptpay' : paymentMethod;

  const handleSearchShopPlace = (queryText: string) => {
    setSearchShopQuery(queryText);
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }
    const trimmed = queryText.trim();
    if (!trimmed || trimmed.length < 2) {
      searchReqIdRef.current++;
      setShopSearchResults([]);
      setShowShopSearchDropdown(false);
      setIsSearchingShop(false);
      return;
    }

    // Direct coordinate entry (e.g. "16.9688, 103.2185")
    const coordMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*[,\s]+\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      const pLat = parseFloat(coordMatch[1]);
      const pLng = parseFloat(coordMatch[2]);
      if (Number.isFinite(pLat) && Number.isFinite(pLng) && Math.abs(pLat) <= 90 && Math.abs(pLng) <= 180) {
        searchReqIdRef.current++;
        setShopSearchResults([
          {
            name: `${pLat.toFixed(5)}, ${pLng.toFixed(5)}`,
            address: 'พิกัดที่พิมพ์ตรง (แตะเพื่อปักหมุดร้านที่จุดนี้)',
            lat: pLat,
            lng: pLng,
          },
        ]);
        setShowShopSearchDropdown(true);
        setIsSearchingShop(false);
        return;
      }
    }

    setIsSearchingShop(true);
    setShowShopSearchDropdown(true);
    const reqId = ++searchReqIdRef.current;
    const refLat = Number.isFinite(customerLat) ? customerLat : LAUNCH_HUB_COORDINATES.siThat.lat;
    const refLng = Number.isFinite(customerLng) ? customerLng : LAUNCH_HUB_COORDINATES.siThat.lng;

    const fetchJsonSafe = async (url: string, timeoutMs = 3200): Promise<any> => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = setTimeout(() => {
        try {
          controller?.abort();
        } catch {}
      }, timeoutMs);
      try {
        const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
        return res.ok ? await res.json() : null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    searchDebounceRef.current = setTimeout(async () => {
      try {
        const qEnc = encodeURIComponent(trimmed);
        const qLower = trimmed.toLowerCase();

        const orderedHits = orderedMarkets
          .filter(
            (m) =>
              m.name.toLowerCase().includes(qLower) ||
              m.address.toLowerCase().includes(qLower)
          )
          .map((m) => ({
            name: m.name,
            address: m.address,
            lat: m.lat,
            lng: m.lng,
          }));

        // 1) ArcGIS Suggest -> resolve top 4 suggestions via magicKey for local Thai shops/cafes
        const arcSuggestPromise = fetchJsonSafe(
          `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/suggest?text=${qEnc}&location=${refLng},${refLat}&countryCode=THA&maxSuggestions=5&f=json`
        ).then(async (sData) => {
          const sugs = Array.isArray(sData?.suggestions) ? sData.suggestions.slice(0, 4) : [];
          const resolved = await Promise.all(
            sugs.map(async (s: any) => {
              if (!s?.magicKey || !s?.text) return null;
              const cData = await fetchJsonSafe(
                `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?SingleLine=${encodeURIComponent(
                  s.text
                )}&magicKey=${encodeURIComponent(
                  s.magicKey
                )}&outFields=PlaceName,Place_addr,Type&f=json&langCode=th`,
                2800
              );
              const cand = cData?.candidates?.[0];
              if (!cand?.location) return null;
              const name = String(cand.attributes?.PlaceName || s.text.split(',')[0] || '').trim();
              const address = String(cand.attributes?.Place_addr || cand.address || s.text || 'ประเทศไทย').trim();
              if (!name) return null;
              return { name, address, lat: cand.location.y, lng: cand.location.x };
            })
          );
          return resolved.filter(Boolean) as Array<{ name: string; address: string; lat: number; lng: number }>;
        });

        // 2) ArcGIS FindAddressCandidates
        const arcFindPromise = fetchJsonSafe(
          `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?SingleLine=${qEnc}&location=${refLng},${refLat}&countryCode=THA&outFields=PlaceName,Place_addr,Type&maxLocations=5&f=json&langCode=th`
        ).then((data) => {
          const cands = Array.isArray(data?.candidates) ? data.candidates : [];
          return cands
            .map((c: any) => {
              if (!c?.location) return null;
              const name = String(c.attributes?.PlaceName || (c.address || '').split(',')[0] || '').trim();
              const address = String(c.attributes?.Place_addr || c.address || 'ประเทศไทย').trim();
              if (!name) return null;
              return { name, address, lat: c.location.y, lng: c.location.x };
            })
            .filter(Boolean) as Array<{ name: string; address: string; lat: number; lng: number }>;
        });

        // 3) Nominatim jsonv2
        const nomPromise = fetchJsonSafe(
          `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${qEnc}&countrycodes=th&limit=5&namedetails=1&accept-language=th`
        ).then((data) => {
          if (!Array.isArray(data)) return [];
          return data
            .map((item: any) => {
              const parts = (item.display_name || '').split(',');
              const mainTitle = String(item.namedetails?.['name:th'] || item.name || parts[0] || trimmed).trim();
              const subAddr = parts.slice(1, 4).join(',').trim() || item.display_name || 'ประเทศไทย';
              const latV = parseFloat(item.lat);
              const lngV = parseFloat(item.lon);
              if (!Number.isFinite(latV) || !Number.isFinite(lngV)) return null;
              return { name: mainTitle, address: subAddr, lat: latV, lng: lngV };
            })
            .filter(Boolean) as Array<{ name: string; address: string; lat: number; lng: number }>;
        });

        // 4) Photon
        const phoPromise = fetchJsonSafe(
          `https://photon.komoot.io/api/?q=${qEnc}&lat=${refLat}&lon=${refLng}&limit=5`
        ).then((data) => {
          const feats = Array.isArray(data?.features) ? data.features : [];
          return feats
            .map((f: any) => {
              const p = f?.properties || {};
              const g = f?.geometry?.coordinates;
              if (!Array.isArray(g) || !p.name) return null;
              if (p.countrycode && String(p.countrycode).toUpperCase() !== 'TH') return null;
              const sub = [p.street, p.district, p.city, p.state].filter(Boolean).join(', ') || 'ประเทศไทย';
              return { name: String(p.name).trim(), address: sub, lat: Number(g[1]), lng: Number(g[0]) };
            })
            .filter(Boolean) as Array<{ name: string; address: string; lat: number; lng: number }>;
        });

        const [arcSugs, arcFinds, nomHits, phoHits] = await Promise.all([
          arcSuggestPromise,
          arcFindPromise,
          nomPromise,
          phoPromise,
        ]);

        if (reqId !== searchReqIdRef.current) return;

        const merged = [...orderedHits, ...arcSugs, ...arcFinds, ...nomHits, ...phoHits];
        const unique: Array<{ name: string; address: string; lat: number; lng: number; distKm: number }> = [];
        for (const item of merged) {
          if (!item.name || !Number.isFinite(item.lat) || !Number.isFinite(item.lng)) continue;
          const norm = item.name.toLowerCase().replace(/\s+/g, '');
          const isDup = unique.some((ex) => {
            const exNorm = ex.name.toLowerCase().replace(/\s+/g, '');
            const distBetween = calculateDistanceKm(item.lat, item.lng, ex.lat, ex.lng);
            return (exNorm === norm && distBetween < 0.15) || (exNorm === norm && ex.address === item.address);
          });
          if (!isDup) {
            unique.push({
              ...item,
              distKm: calculateDistanceKm(refLat, refLng, item.lat, item.lng),
            });
          }
        }

        unique.sort((a, b) => {
          const aNear = a.distKm <= 35 ? 0 : 1;
          const bNear = b.distKm <= 35 ? 0 : 1;
          if (aNear !== bNear) return aNear - bNear;
          return a.distKm - b.distKm;
        });

        setShopSearchResults(
          unique.slice(0, 10).map(({ name, address, lat, lng }) => ({ name, address, lat, lng }))
        );
      } catch {
        if (reqId === searchReqIdRef.current) {
          setShopSearchResults([]);
        }
      } finally {
        if (reqId === searchReqIdRef.current) {
          setIsSearchingShop(false);
        }
      }
    }, 260);
  };

  const handleSelectSearchedShop = (place: { name: string; address: string; lat: number; lng: number }) => {
    const nextMarket: MarketOption = {
      id: `place-${Date.now()}`,
      name: place.name,
      category: 'ร้านค้าจากการค้นหาแผนที่',
      address: place.address,
      lat: place.lat,
      lng: place.lng,
    };
    setSelectedMarket(nextMarket);
    setCustomMarketName(place.name);
    persistShopPin(nextMarket, place.name);
    setShowShopSearchDropdown(false);
  };

  const handleUseTypedShopName = () => {
    const typed = searchShopQuery.trim();
    if (!typed) return;
    const targetCoords = selectedMarket
      ? { lat: selectedMarket.lat, lng: selectedMarket.lng }
      : { lat: customerLat, lng: customerLng };
    const built = buildTypedShopMarket(
      typed,
      targetCoords,
      selectedMarket?.address
    );
    setSelectedMarket(built);
    setCustomMarketName(built.name);
    setIsShopPinned(true);
    setActivePinTarget('shop');
    setShowShopSearchDropdown(false);
  };

  const handleAddItem = () => {
    if (!newItemName.trim()) {
      showAlert('กรุณาระบุชื่อสินค้า', 'พิมพ์ชื่อสินค้าที่ต้องการให้ไรเดอร์ซื้อ');
      return;
    }
    const newId = Date.now() + Math.random();
    setShoppingItems((prev) => [
      ...prev,
      { id: newId, name: newItemName.trim(), quantity: newItemQty.trim() || '1 หน่วย' },
    ]);
    setNewItemName('');
    setNewItemQty('1 กิโล');
  };

  const handleAddPreset = (preset: { name: string; quantity: string }) => {
    const exists = shoppingItems.some((it) => it.name === preset.name);
    if (exists) {
      showAlert('มีรายการนี้แล้ว', `"${preset.name}" อยู่ในรายการซื้อแล้ว`);
      return;
    }
    setShoppingItems((prev) => [...prev, { id: Date.now() + Math.random(), name: preset.name, quantity: preset.quantity }]);
  };

  const handleRemoveItem = (id: number) => {
    setShoppingItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handlePickMartSlip = async () => {
    const picked = await pickSlipImageAsset();
    if (!picked) return;
    setMartSlipUri(picked.uri);
    setMartSlipBase64(picked.base64);
    setMartSlipExt(picked.ext);
    setMartSlipStatus(null);
  };

  const handleVerifyMartSlip = async () => {
    if (!pendingMartOrder || verifyingMartSlip) return;
    if (!profile?.id) {
      showAlert('กรุณาเข้าสู่ระบบ', 'กรุณาเข้าสู่ระบบก่อนตรวจสอบสลิปการโอนเงิน');
      return;
    }
    if (!martSlipUri) {
      showAlert('กรุณาแนบสลิปโอนเงิน', 'กรุณาแนบภาพสลิปโอนเงินจริงก่อนกดยืนยัน');
      return;
    }

    try {
      setVerifyingMartSlip(true);
      setMartSlipStatus(null);
      const prepared = await prepareSlipPayload(martSlipUri, martSlipBase64);
      const ext = martSlipExt === 'png' || prepared.ext === 'png' ? 'png' : 'jpg';
      const uploadedSlipPath = await uploadPaymentSlip(
        profile.id,
        pendingMartOrder.orderId,
        martSlipUri,
        ext
      );

      // Server Edge Function `auto-verify-slip` verifies & marks orders.payment_status='paid' atomically!
      const verifyResult = await SlipAutoVerifyService.verifyAndSubmitSlip({
        orderId: pendingMartOrder.orderId,
        paymentMethod: 'promptpay',
        uploadedSlipPath,
        slipContentHash: prepared.slipContentHash,
        slipBase64: prepared.base64,
        expectedAmount: pendingMartOrder.totalAmount,
        placedAt: pendingMartOrder.placedAt,
      });

      const isAutoApproved = verifyResult.mode === 'auto_approved';
      setMartSlipStatus({
        tone: isAutoApproved ? 'success' : 'warning',
        title: isAutoApproved
          ? '✅ ยืนยันสลิปอัตโนมัติสำเร็จ!'
          : '⏳ ส่งสลิปเรียบร้อยแล้ว (รอแอดมินตรวจสอบ)',
        detail: verifyResult.message,
      });

      const targetOrderId = pendingMartOrder.orderId;
      setShowMartPromptPayModal(false);
      setPendingMartOrder(null);
      setMartSlipUri(null);
      setMartSlipBase64(null);

      showAlert(
        isAutoApproved ? '✅ ยืนยันสลิปอัตโนมัติสำเร็จ!' : '⏳ ส่งสลิปเรียบร้อยแล้ว',
        verifyResult.message
      );
      router.replace(`/order?id=${targetOrderId}`);
    } catch (err: any) {
      const errMsg = err?.message || 'สลิปไม่ผ่านการตรวจสอบ กรุณาแนบสลิปฉบับจริง';
      setMartSlipStatus({
        tone: 'error',
        title: '❌ สลิปไม่ผ่านการตรวจสอบ',
        detail: errMsg,
      });
      showAlert('ไม่สามารถยืนยันสลิปได้', errMsg);
    } finally {
      setVerifyingMartSlip(false);
    }
  };

  const handleConfirmMartOrder = async () => {
    if (isSubmittingRef.current) return;
    if (!profile?.id) {
      showAlert('กรุณาเข้าสู่ระบบ', 'กรุณาเข้าสู่ระบบก่อนใช้บริการฝากซื้อของ');
      return;
    }
    if (!selectedMarket || !deliveryFare || distanceKm === null) {
      showAlert(
        'กรุณาเลือกร้านค้าหรือตลาด',
        'พิมพ์ค้นหาชื่อร้าน พิมพ์ชื่อร้านเอง หรือแตะปักหมุดตำแหน่งร้านบนแผนที่ก่อนสั่งซื้อ'
      );
      return;
    }
    if (shoppingItems.length === 0) {
      showAlert('ไม่มีรายการสินค้า', 'กรุณาระบุสินค้าที่ต้องการให้ไรเดอร์ไปซื้ออย่างน้อย 1 รายการ');
      return;
    }

    try {
      // Security Check #1 (Anti-Ghost-Ban): Permanently block banned no-show phones (Rule #26)
      if (profile.phone) {
        await PlatformSecurityGuard.assertCustomerNotBanned(profile.phone);
      }

      isSubmittingRef.current = true;
      setIsSubmitting(true);
      const activeShopName = customMarketName.trim()
        ? `บริการฝากซื้อของ (${customMarketName.trim()})`
        : `บริการฝากซื้อของ (${selectedMarket.name})`;

      const finalShopAddress = storeLandmark.trim()
        ? `${selectedMarket.address} (จุดสังเกต/แผง: ${storeLandmark.trim()})`
        : selectedMarket.address;

      const resolvedDropAddress =
        customerAddress || userLocName || 'พิกัด GPS ปัจจุบัน';

      // Always create service order FIRST via server-authoritative RPC `fn_place_service_order`
      // (For PromptPay, order starts in `pending_payment` / unpaid; server Edge Function `auto-verify-slip` marks paid atomically)
      const { data: rpcData, error: rpcError } = await supabase.rpc('fn_place_service_order', {
        p_service_type: 'mart',
        p_vehicle_type: selectedVehicle === 'car' ? 'car' : 'motorcycle',
        p_pickup_lat: selectedMarket.lat,
        p_pickup_lng: selectedMarket.lng,
        p_pickup_address: `${activeShopName} — ${finalShopAddress}`,
        p_drop_lat: customerLat,
        p_drop_lng: customerLng,
        p_drop_address: resolvedDropAddress,
        p_drop_detail: storeLandmark.trim() || null,
        p_contact_phone: profile.phone || null,
        p_payment_method: effectivePaymentMethod,
        p_distance_km: distanceKm,
        p_parcel_weight_kg: parcelWeightKg,
        p_shopping_items: shoppingItems.map((item) => ({
          name: item.name,
          quantity: item.quantity,
        })),
        p_note: orderNote.trim() || null,
      });

      if (rpcError) {
        throw new Error(rpcError.message || 'ไม่สามารถสร้างรายการฝากซื้อของบนฐานข้อมูลกลางได้');
      }

      const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
      const serverOrderId = Number(row?.order_id || 0);
      if (!Number.isFinite(serverOrderId) || serverOrderId <= 0) {
        throw new Error('ระบบไม่ได้ส่งคืนหมายเลขคำสั่งซื้อจากฐานข้อมูลกลาง');
      }
      const serverOrderNo = String(row?.order_no || `DMR-${serverOrderId}`);
      const serverTotalAmount = Number(row?.total_amount ?? deliveryFare.totalAmountToPay);

      void loadOrderedMarkets();

      if (effectivePaymentMethod === 'promptpay') {
        setPendingMartOrder({
          orderId: serverOrderId,
          orderNo: serverOrderNo,
          totalAmount: serverTotalAmount,
          placedAt: new Date().toISOString(),
        });
        setMartSlipUri(null);
        setMartSlipBase64(null);
        setMartSlipStatus(null);
        setShowMartPromptPayModal(true);
        return;
      }

      // Cash order is placed cleanly on server (rider_id starts null until a real rider accepts)
      router.replace(`/order?id=${serverOrderId}`);
    } catch (err: any) {
      showAlert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถสร้างรายการฝากซื้อของได้');
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <SafeAreaView edges={['top']} style={styles.safeContainer}>
      {/* Top Header */}
      <View style={styles.topHeader}>
        <TouchableOpacity
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace('/(customer)');
          }}
          style={styles.headerBackBtn}
          activeOpacity={0.8}
        >
          <CleanLineIcon name="arrow-left" size={20} color="#111827" />
        </TouchableOpacity>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle}>มาร์ท • ฝากซื้อของสด</Text>
          <Text style={styles.headerSubtitle}>ไรเดอร์ไปซื้อให้ • วิดีโอคอลเช็คของสด • จ่ายตามจริง</Text>
        </View>
        <View style={styles.headerBackBtn} />
      </View>

      <ScrollView style={styles.scrollArea} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Banner: How Dumri Mart Works */}
        <View style={styles.infoBannerCard}>
          <View style={styles.infoBannerIconCircle}>
            <Text style={{ fontSize: 22 }}>📹</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.infoBannerTitle}>วิดีโอคอลเช็คของสด & แจ้งยอดกับไรเดอร์</Text>
            <Text style={styles.infoBannerText}>
              เมื่อไรเดอร์ไปถึงตลาดสดจะโทรวิดีโอคอลหาคุณ เพื่อพาเลือกดูผักสด/มะนาว และแจ้งยอดราคาจริงให้คุณโอนจ่ายตรงให้แม่ค้า
              ส่วนค่าจัดส่งจ่ายกับไรเดอร์เมื่อของถึงบ้าน
            </Text>
          </View>
        </View>

        {/* 1. Step 1: Select Market / Store */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionHeading}>1. ค้นหาหรือเลือกตลาด/ร้านค้าที่ต้องการให้ไปซื้อ</Text>
          <Text style={styles.counterText}>ค้นหาในแมพได้</Text>
        </View>

        {/* Google Maps Place Search Bar */}
        <View style={styles.shopSearchContainer}>
          <View style={styles.shopSearchInputWrapper}>
            <CleanLineIcon name="search" size={18} color="#D97706" />
            <TextInput
              style={styles.shopSearchInput}
              placeholder="พิมพ์ชื่อร้านค้า, ตลาด, หรือค้นหาในแผนที่..."
              placeholderTextColor="#9CA3AF"
              value={searchShopQuery}
              onChangeText={handleSearchShopPlace}
              onSubmitEditing={() => {
                if (shopSearchResults.length > 0) {
                  handleSelectSearchedShop(shopSearchResults[0]);
                } else {
                  handleUseTypedShopName();
                }
              }}
              onFocus={() => {
                if (searchShopQuery.trim().length > 0 || shopSearchResults.length > 0) {
                  setShowShopSearchDropdown(true);
                }
              }}
            />
            {isSearchingShop && (
              <Text style={{ fontSize: 12, color: '#D97706', marginRight: 4 }}>กำลังค้นหา...</Text>
            )}
            {searchShopQuery.length > 0 && (
              <TouchableOpacity
                onPress={() => {
                  setSearchShopQuery('');
                  setShopSearchResults([]);
                  setShowShopSearchDropdown(false);
                }}
                style={styles.clearSearchBtn}
              >
                <Text style={{ color: '#6B7280', fontSize: 13, fontWeight: '700' }}>✕</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Autocomplete Results + Free-Typed Shop Dropdown */}
          {showShopSearchDropdown && (shopSearchResults.length > 0 || searchShopQuery.trim().length > 0) && (
            <View style={styles.shopSearchResultsDropdown}>
              <TouchableOpacity
                style={[styles.shopSearchResultItem, { backgroundColor: '#FEFCE8' }]}
                onPress={handleUseTypedShopName}
                activeOpacity={0.8}
              >
                <Text style={{ fontSize: 18, marginRight: 8 }}>✏️</Text>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.shopResultName, { color: '#854D0E' }]} numberOfLines={1}>
                    ใช้ชื่อร้านที่พิมพ์: "{searchShopQuery.trim()}"
                  </Text>
                  <Text style={styles.shopResultAddr} numberOfLines={1}>
                    💡 ใช้ได้แม้ร้านไม่มีในแผนที่ (ปักหมุดจุดซื้อบนแผนที่ต่อได้)
                  </Text>
                </View>
              </TouchableOpacity>
              {shopSearchResults.map((place, pIdx) => (
                <TouchableOpacity
                  key={pIdx}
                  style={styles.shopSearchResultItem}
                  onPress={() => handleSelectSearchedShop(place)}
                  activeOpacity={0.8}
                >
                  <Text style={{ fontSize: 18, marginRight: 8 }}>🏪</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.shopResultName} numberOfLines={1}>
                      {place.name}
                    </Text>
                    <Text style={styles.shopResultAddr} numberOfLines={1}>
                      📍 {place.address}
                    </Text>
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>

        {/* Selected Store Indicator Card (Starts Empty Until Customer Picks/Types/Pins One) */}
        {selectedMarket ? (
          <View style={styles.activeStoreInfoCard}>
            <View style={styles.activeStoreIconWrap}>
              <Text style={{ fontSize: 22 }}>🏪</Text>
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={styles.activeStoreBadgeText}>ร้านที่เลือก:</Text>
                <Text style={styles.activeStoreName} numberOfLines={1}>
                  {customMarketName || selectedMarket.name}
                </Text>
              </View>
              <Text style={styles.activeStoreAddress} numberOfLines={1}>
                📍 {selectedMarket.address}
              </Text>
              <Text style={styles.activeStoreHint}>
                💡 สามารถกดเปลี่ยนจุดบนแผนที่ด้านล่างได้อิสระ
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => {
                setSelectedMarket(null);
                setCustomMarketName('');
                setIsShopPinned(false);
                setRoadDistanceKm(null);
                setActivePinTarget('shop');
              }}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 6,
                borderRadius: 8,
                backgroundColor: '#FEE2E2',
              }}
            >
              <Text style={{ fontSize: 11, color: '#B91C1C', ...makeFontStyle('800') }}>ล้าง</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={[styles.activeStoreInfoCard, { backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' }]}>
            <View style={[styles.activeStoreIconWrap, { backgroundColor: '#E2E8F0' }]}>
              <Text style={{ fontSize: 22 }}>🛍️</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.activeStoreName, { color: '#334155' }]}>
                ยังไม่ได้เลือกร้านค้า / ตลาด
              </Text>
              <Text style={styles.activeStoreHint}>
                พิมพ์ค้นหาชื่อร้านด้านบน พิมพ์ชื่อร้านเอง หรือสลับเป็น "ปักหมุดร้านค้า" แล้วแตะบนแผนที่ได้เลย
              </Text>
            </View>
          </View>
        )}

        {/* Organic Ordered Mart Places Strip (Populated Automatically From Real Orders 1, 2, 3...) */}
        <Text style={styles.subSectionTitle}>ร้านค้า / ตลาดที่เคยมีลูกค้าสั่งในพื้นที่:</Text>
        {orderedMarkets.length === 0 ? (
          <View
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: 12,
              borderWidth: 1,
              borderColor: '#E5E7EB',
              padding: 14,
              marginBottom: 12,
            }}
          >
            <Text style={{ fontSize: 12.5, color: '#6B7280', lineHeight: 19 }}>
              ยังไม่มีร้านค้าที่สั่งในพื้นที่ — เมื่อลูกค้าเริ่มสั่งครั้งแรก ร้านที่ 1, 2, 3 จะเริ่มแสดงตรงนี้โดยอัตโนมัติ (ตอนนี้สามารถค้นหาหรือพิมพ์ชื่อร้านด้านบนได้ทันที)
            </Text>
          </View>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.marketScrollRow}>
            {orderedMarkets.map((market) => {
              const isSelected = selectedMarket?.id === market.id;
              return (
                <TouchableOpacity
                  key={market.id}
                  style={[styles.marketCard, isSelected && styles.marketCardActive, { padding: 12 }]}
                  onPress={() => {
                    const nextOpt: MarketOption = {
                      id: market.id,
                      name: market.name,
                      category: 'ร้านที่เคยมีคำสั่งซื้อจริงในพื้นที่',
                      address: market.address,
                      lat: market.lat,
                      lng: market.lng,
                    };
                    setSelectedMarket(nextOpt);
                    setCustomMarketName(market.name);
                    persistShopPin(nextOpt, market.name);
                    setSearchShopQuery('');
                    setShowShopSearchDropdown(false);
                  }}
                  activeOpacity={0.85}
                >
                  {isSelected && (
                    <View style={styles.marketCheckBadge}>
                      <Text style={{ color: '#FFFFFF', fontSize: 10, fontWeight: '900' }}>✓</Text>
                    </View>
                  )}
                  <Text style={{ fontSize: 22, marginBottom: 6 }}>🏪</Text>
                  <Text style={styles.marketCardTitle} numberOfLines={1}>
                    {market.name}
                  </Text>
                  <Text style={styles.marketCardSub} numberOfLines={2}>
                    📍 {market.address}
                  </Text>
                  <Text style={styles.marketCardDist}>
                    สั่งแล้ว {market.orderCount} ครั้ง
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}

        {/* Dedicated Store Landmark / Stall Details Card */}
        <View style={styles.storeLandmarkCard}>
          <View style={styles.storeLandmarkHeader}>
            <View style={styles.storeLandmarkIconCircle}>
              <Text style={{ fontSize: 18 }}>🏷️</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.storeLandmarkTitle}>
                รายละเอียดร้านค้า / แผงค้าเพิ่มเติม (กรณีในแมพหาไม่เจอ)
              </Text>
              <Text style={styles.storeLandmarkSub}>
                ระบุเลขที่แผง, ชื่อป้า/ลุง, หรือจุดสังเกตในตลาด เพื่อให้ไรเดอร์เดินหาได้ถูกต้องแม่นยำ
              </Text>
            </View>
          </View>

          <TextInput
            style={styles.storeLandmarkInput}
            placeholder="เช่น แผงผักสดป้าแดง ท้ายตลาดศรีธาตุ ตรงข้ามเขียงหมูนายฮ้อย, แผงส้มตำป้าเพ็ญ ซอย 2, ซุ้มน้ำเต้าหู้หน้าเซเว่น..."
            placeholderTextColor="#9CA3AF"
            value={storeLandmark}
            onChangeText={setStoreLandmark}
            multiline
            numberOfLines={2}
          />

          {/* Quick Landmark Tag Helpers */}
          <View style={styles.landmarkTagsRow}>
            {[
              'แผงผักสดในตลาด',
              'แผงเนื้อหมู/ไก่',
              'โซนของสดท้ายตลาด',
              'หน้าทางเข้าตลาด',
              'ตรงข้ามที่จอดรถ',
            ].map((tag, tIdx) => (
              <TouchableOpacity
                key={tIdx}
                style={styles.landmarkTagPill}
                onPress={() => {
                  setStoreLandmark((prev) => (prev ? `${prev}, ${tag}` : tag));
                }}
                activeOpacity={0.7}
              >
                <Text style={styles.landmarkTagPillText}>+ {tag}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* 2. Step 2: Shopping List (Items to Buy) */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionHeading}>2. รายการของสดที่ต้องซื้อ ({shoppingItems.length} รายการ)</Text>
          <Text style={styles.counterText}>เช็คของผ่านวิดีโอคอลได้</Text>
        </View>

        {/* Quick Add Preset Chips */}
        <View style={styles.presetChipsWrap}>
          {PRESET_CHIPS.map((chip, idx) => (
            <TouchableOpacity
              key={idx}
              style={styles.presetChipBtn}
              onPress={() => handleAddPreset(chip)}
              activeOpacity={0.8}
            >
              <Text style={styles.presetChipText}>+ {chip.name} ({chip.quantity})</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Existing Shopping Items List */}
        <View style={styles.itemsListCard}>
          {shoppingItems.length === 0 ? (
            <View style={styles.emptyShoppingBox}>
              <Text style={styles.emptyShoppingIcon}>🛒</Text>
              <Text style={styles.emptyShoppingTitle}>ยังไม่มีรายการสินค้า</Text>
              <Text style={styles.emptyShoppingSub}>
                กดเลือกจากรายการแนะนำด้านบน หรือพิมพ์สินค้าด้านล่างเพื่อเพิ่มรายการ
              </Text>
            </View>
          ) : (
            shoppingItems.map((item, index) => (
              <View key={item.id} style={styles.itemRow}>
                <View style={styles.itemIndexCircle}>
                  <Text style={styles.itemIndexText}>{index + 1}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.itemTitleText}>{item.name}</Text>
                  <Text style={styles.itemSubText}>จำนวน: {item.quantity}</Text>
                </View>
                <TouchableOpacity
                  style={styles.itemDeleteBtn}
                  onPress={() => handleRemoveItem(item.id)}
                  activeOpacity={0.6}
                  hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                  accessibilityLabel={`ลบรายการ ${item.name}`}
                >
                  <Text style={styles.itemDeleteText}>✕</Text>
                </TouchableOpacity>
              </View>
            ))
          )}

          {/* Add New Item Input Row */}
          <View style={styles.addItemInputRow}>
            <TextInput
              style={styles.addItemNameInput}
              placeholder="ระบุสินค้า เช่น มะนาวแป้น, เนื้อหมู..."
              placeholderTextColor="#9CA3AF"
              value={newItemName}
              onChangeText={setNewItemName}
            />
            <TextInput
              style={styles.addItemQtyInput}
              placeholder="1 กิโล"
              placeholderTextColor="#9CA3AF"
              value={newItemQty}
              onChangeText={setNewItemQty}
            />
            <TouchableOpacity style={styles.addItemBtn} onPress={handleAddItem} activeOpacity={0.85}>
              <Text style={styles.addItemBtnText}>＋ เพิ่ม</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Note / Instruction to Rider */}
        <View style={styles.noteBox}>
          <Text style={styles.noteBoxLabel}>📝 รายละเอียดเพิ่มเติมถึงไรเดอร์:</Text>
          <TextInput
            style={styles.noteTextInput}
            placeholder="เช่น เลือกผักสดใบเขียว, มะนาวน้ำเยอะ, ซื้อแผงป้าสมศรีในตลาด..."
            placeholderTextColor="#9CA3AF"
            value={orderNote}
            onChangeText={setOrderNote}
          />
        </View>

        {/* Parcel / Grocery Weight Card */}
        <View style={styles.parcelWeightCard}>
          <View style={styles.parcelWeightHeader}>
            <View style={styles.parcelWeightTitleRow}>
              <Text style={styles.parcelWeightIcon}>📦</Text>
              <Text style={styles.parcelWeightTitle}>น้ำหนักพัสดุ (ส่งของ)</Text>
            </View>
            <View
              style={[
                styles.parcelWeightBadge,
                parcelWeightKg > 20 && { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5' },
              ]}
            >
              <Text
                style={[
                  styles.parcelWeightBadgeText,
                  parcelWeightKg > 20 && { color: '#DC2626' },
                ]}
              >
                {parcelWeightKg > 20
                  ? `เกิน 20 กก. (+${Math.ceil(parcelWeightKg - 20) * 5}฿)`
                  : 'ฟรีค่าน้ำหนัก (≤20 กก.)'}
              </Text>
            </View>
          </View>

          <Text style={styles.parcelWeightSub}>
            พัสดุไม่เกิน 20 กก. ฟรีค่าน้ำหนัก • ถ้าเกิน 20 กก. คิดเพิ่มกิโลละ 5 บาท
          </Text>

          {/* Quick Weight Chips */}
          <View style={styles.weightChipsRow}>
            {[5, 10, 15, 20, 25, 30].map((w) => {
              const isSelected = parcelWeightKg === w;
              return (
                <TouchableOpacity
                  key={w}
                  style={[
                    styles.weightChipBtn,
                    isSelected && styles.weightChipBtnActive,
                    w > 20 && styles.weightChipBtnOverweight,
                    isSelected && w > 20 && styles.weightChipBtnOverweightActive,
                  ]}
                  onPress={() => {
                    setParcelWeightKg(w);
                    setCustomWeightInput(String(w));
                    if (w > 20) {
                      setSelectedVehicle('car'); // Auto-recommend & select car for heavy parcels
                    }
                  }}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      styles.weightChipText,
                      isSelected && styles.weightChipTextActive,
                      w > 20 && styles.weightChipTextOverweight,
                    ]}
                  >
                    {w} กก.{w > 20 ? ` (+${(w - 20) * 5}฿)` : ''}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Custom Weight Input */}
          <View style={styles.customWeightInputRow}>
            <Text style={styles.customWeightLabel}>หรือระบุน้ำหนักพัสดุเอง:</Text>
            <View style={styles.customWeightInputBox}>
              <TextInput
                style={styles.customWeightInput}
                keyboardType="numeric"
                value={customWeightInput}
                onChangeText={(txt) => {
                  setCustomWeightInput(txt);
                  if (!txt.trim()) {
                    setParcelWeightKg(0);
                    return;
                  }
                  const parsed = parseFloat(txt);
                  if (Number.isFinite(parsed) && parsed >= 0) {
                    const clamped = Math.min(500, parsed);
                    setParcelWeightKg(clamped);
                    if (clamped > 20) {
                      setSelectedVehicle('car');
                    }
                  }
                }}
                placeholder="5"
                placeholderTextColor="#9CA3AF"
              />
              <Text style={styles.customWeightUnit}>กก.</Text>
            </View>
          </View>
        </View>

        {/* 3. Step 3: Vehicle Selection */}
        <Text style={styles.sectionHeading}>3. เลือกประเภทรถสำหรับขนส่ง</Text>

        {/* Recommend Car Banner if heavy */}
        {parcelWeightKg > 20 && (
          <View style={styles.recommendCarBanner}>
            <View style={styles.recommendCarHeaderRow}>
              <View style={styles.recommendCarIconCircle}>
                <Text style={{ fontSize: 22 }}>🚗</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.recommendCarTitle}>
                  ของมีน้ำหนักมาก ({parcelWeightKg} กก.) แนะนำรถยนต์
                </Text>
                <Text style={styles.recommendCarText}>
                  สินค้าหนักเกิน 20 กก. (คิดเพิ่มกิโลละ 5 บาท{deliveryFare?.weightFare ? ` = +${deliveryFare.weightFare}฿` : ''}) แนะนำเลือกรถยนต์เพื่อความปลอดภัยในการขับขี่และมีพื้นที่บรรทุกพัสดุ/ของสดได้เต็มที่
                </Text>
              </View>
            </View>
          </View>
        )}

        <View style={styles.vehicleRow}>
          <TouchableOpacity
            style={[styles.vehicleOptionCard, selectedVehicle === 'bike' && styles.vehicleOptionCardActive]}
            onPress={() => setSelectedVehicle('bike')}
            activeOpacity={0.85}
          >
            <ServiceTileSvgIcon type="bike" size={32} />
            <Text style={styles.vehicleOptionTitle}>มอเตอร์ไซค์</Text>
            <Text style={styles.vehicleOptionSub}>
              {parcelWeightKg > 20 ? '⚠️ แนะนำรถยนต์ (น้ำหนักเกิน 20 กก.)' : 'เหมาะกับของสด 1-2 ตะกร้า'}
            </Text>
            <Text style={styles.vehicleOptionPrice}>
              {distanceKm !== null
                ? `฿${calculateRideFare(distanceKm, 'bike', parcelWeightKg).totalAmountToPay}`
                : `เริ่ม ฿${bikeRateOpt.baseFare}`}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.vehicleOptionCard, selectedVehicle === 'car' && styles.vehicleOptionCardActive]}
            onPress={() => setSelectedVehicle('car')}
            activeOpacity={0.85}
          >
            <ServiceTileSvgIcon type="car" size={32} />
            <Text style={styles.vehicleOptionTitle}>รถยนต์ 4 ที่นั่ง</Text>
            <Text style={styles.vehicleOptionSub}>
              {parcelWeightKg > 20 ? '✅ แนะนำสำหรับของหนักเกิน 20 กก.' : 'ของเยอะ กระสอบ กล่องใหญ่'}
            </Text>
            <Text style={styles.vehicleOptionPrice}>
              {distanceKm !== null
                ? `฿${calculateRideFare(distanceKm, 'car', parcelWeightKg).totalAmountToPay}`
                : `เริ่ม ฿${carRateOpt.baseFare}`}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Step: Real-Time Google Maps Pin & Road Routing */}
        <View style={styles.mapSectionCard}>
          <View style={styles.mapHeaderRow}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                <Text style={{ fontSize: 16 }}>🗺️</Text>
                <Text style={styles.mapHeaderTitle}>แผนที่คำนวณระยะทางจริง (Google Maps)</Text>
              </View>
              <Text style={styles.mapHeaderSub} numberOfLines={1}>
                {activePinTarget === 'shop'
                  ? selectedMarket
                    ? `🏪 ร้านค้า: ${customMarketName || selectedMarket.name}`
                    : '🏪 แตะบนแผนที่เพื่อปักหมุดร้านค้า/ตลาด'
                  : `📍 จุดส่ง: ${customerAddress}`}
              </Text>
            </View>

            <View style={styles.mapDistPill}>
              <Text style={styles.mapDistPillText}>
                {distanceKm !== null ? `🚗 ${distanceKm} กม.` : '📍 รอเลือกร้าน'}
              </Text>
            </View>
          </View>

          {/* Toggle Target: Shop Pin vs Customer Pin */}
          <View style={styles.pinTargetToggleRow}>
            <TouchableOpacity
              style={[
                styles.pinTargetToggleBtn,
                activePinTarget === 'shop' && styles.pinTargetToggleBtnActiveShop,
              ]}
              onPress={() => setActivePinTarget('shop')}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.pinTargetToggleText,
                  activePinTarget === 'shop' && styles.pinTargetToggleTextActive,
                ]}
              >
                🏪 ปักหมุดร้านค้า{isShopPinned ? ' ✓' : ''}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.pinTargetToggleBtn,
                activePinTarget === 'customer' && styles.pinTargetToggleBtnActiveCustomer,
              ]}
              onPress={() => setActivePinTarget('customer')}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.pinTargetToggleText,
                  activePinTarget === 'customer' && styles.pinTargetToggleTextActive,
                ]}
              >
                📍 ปักหมุดจุดส่งถึงบ้าน{deliveryPin ? ' ✓' : ''}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Dual Saved Pin Summary so both Shop & Home pins remain clearly visible & remembered */}
          <View style={styles.savedPinsSummaryBox}>
            <TouchableOpacity
              style={[
                styles.savedPinRow,
                activePinTarget === 'shop' && styles.savedPinRowActive,
              ]}
              onPress={() => setActivePinTarget('shop')}
              activeOpacity={0.8}
            >
              <Text style={styles.savedPinLabel}>🏪 หมุดร้านค้า:</Text>
              <Text style={styles.savedPinValue} numberOfLines={1}>
                {selectedMarket
                  ? `${customMarketName || selectedMarket.name} (${selectedMarket.lat.toFixed(4)}, ${selectedMarket.lng.toFixed(4)})`
                  : 'ยังไม่ได้ปักหมุดร้าน (พิมพ์ค้นหาหรือแตะบนแผนที่)'}
              </Text>
              {isShopPinned && selectedMarket && <Text style={styles.savedPinLockedBadge}>ปักหมุดแล้ว</Text>}
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.savedPinRow,
                activePinTarget === 'customer' && styles.savedPinRowActive,
              ]}
              onPress={() => setActivePinTarget('customer')}
              activeOpacity={0.8}
            >
              <Text style={styles.savedPinLabel}>📍 หมุดบ้าน:</Text>
              <Text style={styles.savedPinValue} numberOfLines={1}>
                {customerAddress} ({customerLat.toFixed(4)}, {customerLng.toFixed(4)})
              </Text>
              {deliveryPin && <Text style={styles.savedPinLockedBadge}>จำหมุดแล้ว</Text>}
            </TouchableOpacity>
          </View>

          <View style={styles.mapContainerWrap}>
            <CustomerGoogleMapPinPicker
              lat={customerLat}
              lng={customerLng}
              addressLabel={customerAddress}
              shopLat={selectedMarket?.lat}
              shopLng={selectedMarket?.lng}
              shopName={selectedMarket ? customMarketName || selectedMarket.name : undefined}
              height={220}
              activePinTarget={activePinTarget}
              onShopPinChange={(pin) => {
                const shortTitle = pin.addressText.split(',')[0].trim();
                setSelectedMarket((prev) => {
                  const nextMarket: MarketOption = {
                    id: prev?.id?.startsWith('custom-') ? prev.id : `custom-${Date.now()}`,
                    name: prev?.name || shortTitle || 'ร้านที่ปักหมุดบนแผนที่',
                    category: prev?.category || 'ร้านค้าที่ลูกค้าปักหมุดบนแผนที่',
                    address: pin.addressText,
                    lat: pin.lat,
                    lng: pin.lng,
                  };
                  persistShopPin(nextMarket, prev ? customMarketName || shortTitle || nextMarket.name : nextMarket.name);
                  return nextMarket;
                });
                if (!customMarketName && shortTitle) {
                  setCustomMarketName(shortTitle);
                }
                if (typeof pin.roadDistanceKm === 'number' && !isNaN(pin.roadDistanceKm)) {
                  setRoadDistanceKm(pin.roadDistanceKm);
                }
              }}
              onPinChange={(pin) => {
                const nextDelivery = {
                  lat: pin.lat,
                  lng: pin.lng,
                  addressText: pin.addressText,
                };
                setDeliveryPin(nextDelivery);
                persistDeliveryPin(nextDelivery);
                if (typeof pin.roadDistanceKm === 'number' && !isNaN(pin.roadDistanceKm)) {
                  setRoadDistanceKm(pin.roadDistanceKm);
                }
              }}
            />
          </View>

          <View style={styles.mapNoticeHintRow}>
            <Text style={styles.mapNoticeHintText}>
              {activePinTarget === 'shop'
                ? '🏪 โหมดเลือกตำแหน่งร้านค้า: แตะหรือลากหมุดร้านบน Google Maps เพื่อตั้งจุดซื้อของ • คำนวณระยะและค่าส่งใหม่ทันที'
                : '📍 โหมดเลือกจุดส่ง: แตะหรือลากหมุดสีแดงบน Google Maps เพื่อเปลี่ยนจุดส่งถึงบ้านคุณ • คำนวณระยะและค่าส่งใหม่ทันที'}
            </Text>
          </View>
        </View>

        {/* 4. Step 4: Distance & Fare Summary Card */}
        <View style={styles.fareSummaryCard}>
          <Text style={styles.fareSummaryTitle}>สรุปค่าจัดส่ง (คิดตามระยะทางจริงจากร้านค้าถึงบ้านคุณ)</Text>

          <View style={styles.routeTraceRow}>
            <Text style={styles.routePointText}>
              🏪 {selectedMarket ? customMarketName || selectedMarket.name : 'รอเลือกร้านค้า/ตลาด'}
            </Text>
            <Text style={styles.routeArrowText}>➔</Text>
            <Text style={styles.routePointText}>
              📍 {customerAddress.split('(')[0].trim()}{distanceKm !== null ? ` (${distanceKm} กม.)` : ''}
            </Text>
          </View>

          <View style={styles.fareRow}>
            <Text style={styles.fareLabel}>
              {distanceKm !== null
                ? `ค่าจัดส่งตามระยะทางจริง (${distanceKm} กม.):`
                : 'ค่าจัดส่งตามระยะทางจริง:'}
            </Text>
            <Text style={styles.fareVal}>
              {deliveryFare ? `฿${deliveryFare.rideFare - (deliveryFare.weightFare ?? 0)}` : 'รอเลือกร้าน'}
            </Text>
          </View>
          {Boolean(deliveryFare?.weightFare && deliveryFare.weightFare > 0) && (
            <View style={styles.fareRow}>
              <Text style={[styles.fareLabel, { color: '#B45309' }]}>
                ค่าน้ำหนักส่วนเกิน ({parcelWeightKg} กก.):
              </Text>
              <Text style={[styles.fareVal, { color: '#B45309', ...makeFontStyle('700') }]}>
                +฿{deliveryFare?.weightFare ?? 0}
              </Text>
            </View>
          )}
          <View style={styles.fareRow}>
            <Text style={styles.fareLabel}>ค่าบริการระบบ (2฿/ออเดอร์):</Text>
            <Text style={styles.fareVal}>
              ฿{deliveryFare ? deliveryFare.customerPlatformFee : 2}
            </Text>
          </View>

          <View style={styles.fareDivider} />

          <View style={styles.fareTotalRow}>
            <View>
              <Text style={styles.fareTotalLabel}>รวมค่าจัดส่งทั้งหมด</Text>
              <Text style={styles.fareTotalNote}>* จ่ายตรงกับไรเดอร์เมื่อของส่งถึงบ้าน</Text>
            </View>
            <Text style={styles.fareTotalVal}>
              {deliveryFare ? `฿${deliveryFare.totalAmountToPay}` : '--'}
            </Text>
          </View>

          <View style={styles.marketNoticePill}>
            <Text style={styles.marketNoticeText}>
              🛍️ ค่าสินค้า (ผักสด/มะนาว ฯลฯ): ไรเดอร์จะถ่ายรูป "สินค้าจริงคู่กับป้าย QR พร้อมเพย์หน้าร้าน" ส่งในแชทแจ้งยอดจริงจากแม่ค้า ให้ลูกค้าสแกนโอนตรงเข้าร้านค้า
            </Text>
          </View>

          {/* Payment Method Selector for Delivery Fee */}
          <View
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: 16,
              padding: 16,
              marginTop: 14,
              borderWidth: 1,
              borderColor: '#E5E7EB',
            }}
          >
            <Text style={{ fontSize: 15, color: '#111827', marginBottom: 10, ...makeFontStyle('800') }}>
              💳 วิธีชำระค่าบริการจัดส่ง{deliveryFare ? ` (฿${deliveryFare.totalAmountToPay})` : ''}
            </Text>

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={{
                  flex: 1,
                  padding: 12,
                  borderRadius: 12,
                  borderWidth: 1.5,
                  borderColor: effectivePaymentMethod === 'cash' ? '#EAB308' : '#E5E7EB',
                  backgroundColor: isCashDisabled ? '#F3F4F6' : effectivePaymentMethod === 'cash' ? '#FEFCE8' : '#FAFAFA',
                  opacity: isCashDisabled ? 0.5 : 1,
                }}
                disabled={isCashDisabled}
                onPress={() => setPaymentMethod('cash')}
              >
                <Text style={{ fontSize: 14, fontWeight: '700', color: isCashDisabled ? '#9CA3AF' : '#111827' }}>
                  💵 เงินสด
                </Text>
                <Text style={{ fontSize: 11, color: '#6B7280', marginTop: 2 }}>
                  จ่ายไรเดอร์เมื่อได้รับสินค้า
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={{
                  flex: 1,
                  padding: 12,
                  borderRadius: 12,
                  borderWidth: 1.5,
                  borderColor: effectivePaymentMethod === 'promptpay' ? '#EAB308' : '#E5E7EB',
                  backgroundColor: effectivePaymentMethod === 'promptpay' ? '#FEFCE8' : '#FAFAFA',
                }}
                onPress={() => setPaymentMethod('promptpay')}
              >
                <Text style={{ fontSize: 14, fontWeight: '700', color: '#111827' }}>
                  📱 พร้อมเพย์ QR
                </Text>
                <Text style={{ fontSize: 11, color: '#6B7280', marginTop: 2 }}>
                  สแกนจ่ายค่าจัดส่งเข้าระบบ
                </Text>
              </TouchableOpacity>
            </View>

            {isCashDisabled && (
              <Text style={{ fontSize: 12, color: '#DC2626', marginTop: 8, ...makeFontStyle('700') }}>
                {isOverCashLimit
                  ? '⚠️ ค่าบริการจัดส่งเกิน ฿500 บังคับชำระผ่าน PromptPay QR ตามนโยบายความปลอดภัย'
                  : '🔒 บัญชีนี้อยู่ในเกณฑ์บังคับชำระผ่าน PromptPay QR เท่านั้น'}
              </Text>
            )}

            {effectivePaymentMethod === 'promptpay' && (
              <View
                style={{
                  marginTop: 10,
                  backgroundColor: '#FFFBEB',
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: '#FDE68A',
                  padding: 10,
                }}
              >
                <Text style={{ fontSize: 12, color: '#92400E', lineHeight: 18, ...makeFontStyle('700') }}>
                  📱 กดปุ่ม "ยืนยัน" ด้านล่างเพื่อสร้างคำสั่งซื้อและรับ QR Code พร้อมเพย์พร้อมแนบสลิปตรวจอัตโนมัติ (ระบบจะยืนยันยอดชำระหลังตรวจสลิปกับธนาคารสำเร็จ)
                </Text>
              </View>
            )}
          </View>

          <View
            style={{
              marginTop: 10,
              backgroundColor: '#FEF2F2',
              borderWidth: 2,
              borderColor: '#DC2626',
              borderRadius: 12,
              padding: 12,
            }}
          >
            <Text
              style={{
                fontSize: 13.5,
                color: '#B91C1C',
                marginBottom: 4,
                ...makeFontStyle('900'),
              }}
            >
              ⚠️ คำเตือนสำคัญก่อนโอนค่าสินค้า!
            </Text>
            <Text
              style={{
                fontSize: 13,
                color: '#991B1B',
                lineHeight: 19,
                ...makeFontStyle('800'),
              }}
            >
              กรุณาเช็กจากรูปถ่ายในแชทว่า "ชื่อบัญชีพร้อมเพย์ต้องตรงกับชื่อร้าน/แม่ค้า ห้ามโอนเข้าชื่อบัญชีไรเดอร์เด็ดขาด" (ส่วนค่าส่งจ่ายไรเดอร์เมื่อของถึงมือ)
            </Text>
          </View>
        </View>
      </ScrollView>

      {/* Sticky Bottom Order Button */}
      <View style={[styles.bottomBar, { paddingBottom: sheetBottomPad }]}>
        <TouchableOpacity
          style={[
            styles.confirmOrderYellowBtn,
            isSubmitting && { opacity: 0.7 },
            Platform.OS === 'web' &&
              ({
                backgroundImage: 'linear-gradient(180deg, #FDE047 0%, #FACC15 55%, #F59E0B 100%)',
              } as any),
          ]}
          onPress={handleConfirmMartOrder}
          disabled={isSubmitting}
          activeOpacity={0.9}
        >
          <Text style={styles.confirmOrderText}>
            {isSubmitting
              ? 'กำลังส่งงานให้ไรเดอร์...'
              : !selectedMarket || !deliveryFare || distanceKm === null
              ? '📍 กรุณาค้นหาหรือปักหมุดร้านค้าก่อนสั่งซื้อ'
              : effectivePaymentMethod === 'promptpay'
              ? `📱 สร้างออเดอร์ & ชำระพร้อมเพย์ (${distanceKm} กม.) • ฿${deliveryFare.totalAmountToPay}`
              : `🛒 ยืนยันให้ไรเดอร์ไปซื้อของ (${distanceKm} กม.) • ค่าส่ง ฿${deliveryFare.totalAmountToPay}`}
          </Text>
        </TouchableOpacity>
      </View>

      {/* PromptPay QR & Slip Verification Modal bound to real server order_id */}
      <Modal
        visible={showMartPromptPayModal && Boolean(pendingMartOrder)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          const targetId = pendingMartOrder?.orderId;
          setShowMartPromptPayModal(false);
          if (targetId) {
            router.replace(`/order?id=${targetId}`);
          }
        }}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15,23,42,0.55)',
            justifyContent: 'flex-end',
          }}
        >
          <View
            style={{
              backgroundColor: '#FFFFFF',
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 18,
              paddingBottom: sheetBottomPad,
              maxHeight: '90%',
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 12,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 16, color: '#111827', ...makeFontStyle('900') }}>
                  📱 ชำระค่าจัดส่งพร้อมเพย์ ({pendingMartOrder?.orderNo})
                </Text>
                <Text style={{ fontSize: 12, color: '#6B7280', marginTop: 2 }}>
                  สแกนโอนและแนบสลิปเพื่อให้ระบบตรวจอัตโนมัติและยืนยันออเดอร์
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => {
                  const targetId = pendingMartOrder?.orderId;
                  setShowMartPromptPayModal(false);
                  if (targetId) {
                    router.replace(`/order?id=${targetId}`);
                  }
                }}
                style={{ padding: 6 }}
              >
                <Text style={{ fontSize: 18, color: '#6B7280', fontWeight: '800' }}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              {pendingMartOrder && (
                <>
                  <PromptPayQRCodeCard
                    amount={pendingMartOrder.totalAmount}
                    orderNo={pendingMartOrder.orderNo}
                    showSaveButton={true}
                  />

                  <PromptPaySlipUploader
                    selectedSlipUri={martSlipUri}
                    onPickSlip={handlePickMartSlip}
                    onSubmitSlip={handleVerifyMartSlip}
                    submitting={verifyingMartSlip}
                    submitLabel={`⚡ ตรวจสลิปอัตโนมัติ & ยืนยันงานฝากซื้อ (฿${pendingMartOrder.totalAmount})`}
                    disabledLabel={`🔒 กรุณาแนบสลิปโอนเงิน ฿${pendingMartOrder.totalAmount} ก่อนยืนยัน`}
                    statusBanner={martSlipStatus}
                    theme="light"
                  />

                  <TouchableOpacity
                    style={{
                      marginTop: 12,
                      paddingVertical: 10,
                      alignItems: 'center',
                      borderRadius: 10,
                      backgroundColor: '#F3F4F6',
                    }}
                    onPress={() => {
                      const targetId = pendingMartOrder.orderId;
                      setShowMartPromptPayModal(false);
                      router.replace(`/order?id=${targetId}`);
                    }}
                  >
                    <Text style={{ fontSize: 13, color: '#4B5563', ...makeFontStyle('700') }}>
                      ไปหน้าติดตามคำสั่งซื้อ (แนบสลิปภายหลัง) ›
                    </Text>
                  </TouchableOpacity>
                </>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  headerBackBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleWrap: {
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 16,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  headerSubtitle: {
    fontSize: 11,
    color: '#D97706',
    marginTop: 2,
    ...makeFontStyle('700'),
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  infoBannerCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FEFCE8',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 16,
    padding: 14,
    gap: 12,
    marginBottom: 16,
    shadowColor: '#CA8A04',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 2,
  },
  infoBannerIconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FEF08A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoBannerTitle: {
    fontSize: 14,
    color: '#854D0E',
    marginBottom: 3,
    ...makeFontStyle('900'),
  },
  infoBannerText: {
    fontSize: 12,
    color: '#713F12',
    lineHeight: 18,
  },
  sectionHeading: {
    fontSize: 14.5,
    color: '#111827',
    marginBottom: 10,
    ...makeFontStyle('800'),
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    marginBottom: 8,
  },
  counterText: {
    fontSize: 12,
    color: '#16A34A',
    ...makeFontStyle('700'),
  },
  marketScrollRow: {
    gap: 12,
    paddingBottom: 6,
    marginBottom: 10,
  },
  marketCard: {
    width: 175,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  marketCardActive: {
    borderColor: '#FACC15',
    backgroundColor: '#FEFCE8',
  },
  marketCardImg: {
    width: '100%',
    height: 90,
  },
  marketCheckBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    backgroundColor: '#16A34A',
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  marketCardBody: {
    padding: 10,
  },
  marketCardTitle: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('800'),
    marginBottom: 2,
  },
  marketCardSub: {
    fontSize: 10.5,
    color: '#6B7280',
    marginBottom: 4,
  },
  marketCardDist: {
    fontSize: 11,
    color: '#B45309',
    ...makeFontStyle('700'),
  },
  customStoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
    marginBottom: 16,
  },
  customStoreInput: {
    flex: 1,
    fontSize: 13,
    color: '#111827',
  },
  presetChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  presetChipBtn: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#FDE047',
  },
  presetChipText: {
    fontSize: 12,
    color: '#854D0E',
    ...makeFontStyle('700'),
  },
  itemsListCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    marginBottom: 12,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
    gap: 10,
  },
  itemIndexCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FEF08A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemIndexText: {
    fontSize: 11,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  itemTitleText: {
    fontSize: 14,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  itemSubText: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  itemDeleteBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FECACA',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
    ...(Platform.OS === 'web' && ({ cursor: 'pointer' } as any)),
  },
  itemDeleteText: {
    fontSize: 14,
    color: '#EF4444',
    ...makeFontStyle('900'),
    lineHeight: 16,
  },
  emptyShoppingBox: {
    paddingVertical: 18,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F9FAFB',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    borderStyle: 'dashed',
    marginBottom: 10,
  },
  emptyShoppingIcon: {
    fontSize: 26,
    marginBottom: 4,
  },
  emptyShoppingTitle: {
    fontSize: 13,
    color: '#374151',
    ...makeFontStyle('800'),
  },
  emptyShoppingSub: {
    fontSize: 11.5,
    color: '#6B7280',
    marginTop: 3,
    textAlign: 'center',
  },
  addItemInputRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  addItemNameInput: {
    flex: 2,
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: '#111827',
  },
  addItemQtyInput: {
    flex: 1,
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: '#111827',
    textAlign: 'center',
  },
  addItemBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addItemBtnText: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  noteBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    marginBottom: 16,
  },
  noteBoxLabel: {
    fontSize: 12.5,
    color: '#374151',
    marginBottom: 6,
    ...makeFontStyle('700'),
  },
  noteTextInput: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    color: '#111827',
  },
  vehicleRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 16,
  },
  vehicleOptionCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    alignItems: 'center',
  },
  vehicleOptionCardActive: {
    borderColor: '#FACC15',
    backgroundColor: '#FEFCE8',
  },
  vehicleOptionTitle: {
    fontSize: 13.5,
    color: '#111827',
    ...makeFontStyle('800'),
    marginTop: 6,
  },
  vehicleOptionSub: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 2,
    textAlign: 'center',
  },
  vehicleOptionPrice: {
    fontSize: 12,
    color: '#B45309',
    ...makeFontStyle('800'),
    marginTop: 6,
  },
  fareSummaryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    marginBottom: 16,
  },
  fareSummaryTitle: {
    fontSize: 13.5,
    color: '#111827',
    marginBottom: 10,
    ...makeFontStyle('800'),
  },
  routeTraceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    padding: 10,
    borderRadius: 10,
    marginBottom: 12,
  },
  routePointText: {
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('700'),
  },
  routeArrowText: {
    fontSize: 14,
    color: '#F59E0B',
    fontWeight: '900',
  },
  fareRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  fareLabel: {
    fontSize: 13,
    color: '#4B5563',
  },
  fareVal: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('700'),
  },
  fareDivider: {
    height: 1,
    backgroundColor: '#F3F4F6',
    marginVertical: 10,
  },
  fareTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  fareTotalLabel: {
    fontSize: 14,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  fareTotalNote: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 2,
  },
  fareTotalVal: {
    fontSize: 18,
    color: '#D97706',
    ...makeFontStyle('900'),
  },
  marketNoticePill: {
    backgroundColor: '#FEF9C3',
    padding: 10,
    borderRadius: 10,
    marginTop: 12,
  },
  marketNoticeText: {
    fontSize: 11.5,
    color: '#854D0E',
    lineHeight: 16,
    ...makeFontStyle('600'),
  },
  bottomBar: {
    padding: 16,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  confirmOrderYellowBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#F59E0B',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  confirmOrderText: {
    fontSize: 15,
    color: '#111827',
    ...makeFontStyle('900'),
  },
  /* Google Maps Pin & Distance Section */
  mapSectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  mapHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  mapHeaderTitle: {
    fontSize: 13.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  mapHeaderSub: {
    fontSize: 11.5,
    color: '#6B7280',
    marginTop: 1,
  },
  mapDistPill: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  mapDistPillText: {
    fontSize: 12,
    color: '#854D0E',
    ...makeFontStyle('900'),
  },
  mapContainerWrap: {
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  mapNoticeHintRow: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    marginTop: 8,
  },
  mapNoticeHintText: {
    fontSize: 11,
    color: '#64748B',
    lineHeight: 15,
  },

  /* Google Maps Search & Place Autocomplete */
  shopSearchContainer: {
    marginBottom: 12,
    position: 'relative',
    zIndex: 20,
  },
  shopSearchInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
    shadowColor: '#CA8A04',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  shopSearchInput: {
    flex: 1,
    fontSize: 13.5,
    color: '#111827',
    padding: 0,
  },
  clearSearchBtn: {
    padding: 4,
  },
  shopSearchResultsDropdown: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#FACC15',
    marginTop: 6,
    maxHeight: 220,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 4,
  },
  shopSearchResultItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  shopResultName: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('800'),
    marginBottom: 2,
  },
  shopResultAddr: {
    fontSize: 11,
    color: '#6B7280',
  },

  /* Active Selected Store Card */
  activeStoreInfoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEFCE8',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 14,
    padding: 12,
    gap: 12,
    marginBottom: 14,
  },
  activeStoreIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FEF08A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeStoreBadgeText: {
    fontSize: 11,
    color: '#854D0E',
    ...makeFontStyle('700'),
  },
  activeStoreName: {
    fontSize: 13.5,
    color: '#111827',
    ...makeFontStyle('900'),
    flex: 1,
  },
  activeStoreAddress: {
    fontSize: 11.5,
    color: '#6B7280',
    marginTop: 2,
  },
  activeStoreHint: {
    fontSize: 10.5,
    color: '#B45309',
    marginTop: 3,
    ...makeFontStyle('600'),
  },
  subSectionTitle: {
    fontSize: 12.5,
    color: '#4B5563',
    marginBottom: 8,
    ...makeFontStyle('700'),
  },

  /* Store Landmark & Stall Details Card */
  storeLandmarkCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#FACC15',
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  storeLandmarkHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 10,
  },
  storeLandmarkIconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  storeLandmarkTitle: {
    fontSize: 13,
    color: '#111827',
    ...makeFontStyle('800'),
    marginBottom: 2,
  },
  storeLandmarkSub: {
    fontSize: 11,
    color: '#6B7280',
    lineHeight: 15,
  },
  storeLandmarkInput: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: '#111827',
    minHeight: 52,
    textAlignVertical: 'top',
  },
  landmarkTagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
  },
  landmarkTagPill: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  landmarkTagPillText: {
    fontSize: 11,
    color: '#4B5563',
    ...makeFontStyle('600'),
  },

  /* Target Pin Selector Buttons */
  pinTargetToggleRow: {
    flexDirection: 'row',
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    padding: 3,
    gap: 4,
    marginBottom: 10,
  },
  pinTargetToggleBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinTargetToggleBtnActiveShop: {
    backgroundColor: '#FEF08A',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  pinTargetToggleBtnActiveCustomer: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#F87171',
  },
  pinTargetToggleText: {
    fontSize: 12,
    color: '#6B7280',
    ...makeFontStyle('700'),
  },
  pinTargetToggleTextActive: {
    color: '#111827',
    ...makeFontStyle('800'),
  },
  savedPinsSummaryBox: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    padding: 8,
    gap: 6,
    marginBottom: 10,
  },
  savedPinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#F3F4F6',
  },
  savedPinRowActive: {
    borderColor: '#FACC15',
    backgroundColor: '#FEFCE8',
  },
  savedPinLabel: {
    fontSize: 11.5,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  savedPinValue: {
    flex: 1,
    fontSize: 11.5,
    color: '#374151',
    ...makeFontStyle('500'),
  },
  savedPinLockedBadge: {
    fontSize: 10,
    color: '#15803D',
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
    ...makeFontStyle('800'),
  },

  /* Parcel / Grocery Weight Card Styles */
  parcelWeightCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1.5,
    borderColor: '#FEF08A',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  parcelWeightHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  parcelWeightTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  parcelWeightIcon: {
    fontSize: 18,
  },
  parcelWeightTitle: {
    fontSize: 15,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  parcelWeightBadge: {
    backgroundColor: '#FEF9C3',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FDE047',
  },
  parcelWeightBadgeText: {
    fontSize: 11.5,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  parcelWeightSub: {
    fontSize: 12,
    color: '#6B7280',
    marginBottom: 10,
    lineHeight: 17,
  },
  weightChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  weightChipBtn: {
    backgroundColor: '#F3F4F6',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  weightChipBtnActive: {
    backgroundColor: '#FEF08A',
    borderColor: '#FACC15',
  },
  weightChipBtnOverweight: {
    borderColor: '#FCD34D',
  },
  weightChipBtnOverweightActive: {
    backgroundColor: '#FEF08A',
    borderColor: '#EAB308',
  },
  weightChipText: {
    fontSize: 12.5,
    color: '#374151',
    ...makeFontStyle('700'),
  },
  weightChipTextActive: {
    color: '#111827',
    ...makeFontStyle('900'),
  },
  weightChipTextOverweight: {
    color: '#B45309',
  },
  customWeightInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  customWeightLabel: {
    fontSize: 12.5,
    color: '#4B5563',
    ...makeFontStyle('700'),
  },
  customWeightInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9FAFB',
    borderWidth: 1.5,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
    gap: 6,
  },
  customWeightInput: {
    width: 50,
    fontSize: 14,
    color: '#111827',
    textAlign: 'center',
    ...makeFontStyle('800'),
  },
  customWeightUnit: {
    fontSize: 12.5,
    color: '#6B7280',
    ...makeFontStyle('700'),
  },
  recommendCarBanner: {
    backgroundColor: '#FEFCE8',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    shadowColor: '#CA8A04',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
    elevation: 3,
  },
  recommendCarHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  recommendCarIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FEF08A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recommendCarTitle: {
    fontSize: 14.5,
    color: '#854D0E',
    marginBottom: 4,
    ...makeFontStyle('900'),
  },
  recommendCarText: {
    fontSize: 12,
    color: '#713F12',
    lineHeight: 18,
  },
});
