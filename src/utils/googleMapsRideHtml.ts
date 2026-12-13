/**
 * Genuine Google Maps JavaScript API + Places Library HTML generator for Dumri Ride / Express.
 * Activated automatically when EXPO_PUBLIC_GOOGLE_MAPS_API_KEY is configured in .env.
 * - Clicking ANY shop/place icon on Google Maps captures Google's native e.placeId
 *   and displays the 100% exact Google Maps name and exact coordinates.
 * - Clicking an area without a POI icon queries Google Places nearbySearch with
 *   Market/Mall/Venue priority (<= 45m), strict standalone shop (<= 12m), or clean coordinates.
 * - Searching uses Google Places AutocompleteService + PlacesService.getDetails (Thai, TH)
 *   so every searched pin lands pixel-exact on the Google Maps label.
 * - If Google Maps JS fails auth (gm_authFailure) or fails to load, notifies host to fall back cleanly.
 */
export function buildNativeGoogleRideMapHtml(params: {
  initialLat: number;
  initialLng: number;
  apiKey: string;
}): string {
  const initLat = Number.isFinite(params.initialLat) ? params.initialLat : 16.1914;
  const initLng = Number.isFinite(params.initialLng) ? params.initialLng : 103.2893;
  const safeKey = encodeURIComponent(params.apiKey);

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body, #map {
      width: 100%; height: 100%;
      background: #E5E7EB;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }

    /* Floating On-Map Mode Selector & Search Bar */
    .pin-mode-switcher-container {
      position: absolute;
      top: 10px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 1000;
      display: flex;
      flex-direction: column;
      align-items: center;
      width: calc(100% - 20px);
      max-width: 480px;
      pointer-events: none;
    }
    .pin-mode-switcher {
      display: flex;
      background: rgba(255, 255, 255, 0.98);
      padding: 4px;
      border-radius: 24px;
      box-shadow: 0 4px 16px rgba(0,0,0,0.18);
      border: 1.5px solid #FACC15;
      gap: 3px;
      pointer-events: auto;
    }
    .mode-pill-btn {
      border: none;
      background: transparent;
      padding: 6px 11px;
      border-radius: 20px;
      font-size: 11px;
      font-weight: 800;
      color: #4B5563;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 4px;
      white-space: nowrap;
      transition: all 0.2s;
    }
    .mode-pill-btn.active {
      background: #FACC15;
      color: #111827;
      box-shadow: 0 2px 6px rgba(245, 158, 11, 0.35);
    }
    .mode-pill-btn.search-btn {
      background: #111827;
      color: #FFFFFF;
      font-weight: 800;
      box-shadow: 0 2px 6px rgba(0,0,0,0.25);
    }
    .map-search-panel {
      width: 100%;
      margin-top: 8px;
      background: #FFFFFF;
      border-radius: 16px;
      box-shadow: 0 8px 26px rgba(0,0,0,0.25);
      border: 2px solid #FACC15;
      overflow: hidden;
      pointer-events: auto;
    }
    .map-search-panel.hidden { display: none; }
    .search-panel-top-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 12px 6px 14px;
      background: #FFFBEB;
      border-bottom: 1px solid #FEF3C7;
    }
    .search-panel-title {
      font-size: 11.5px;
      font-weight: 900;
      color: #92400E;
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .search-panel-close-btn {
      background: transparent;
      border: none;
      font-size: 14px;
      font-weight: 900;
      color: #6B7280;
      cursor: pointer;
      padding: 2px 6px;
      border-radius: 6px;
    }
    .search-input-box {
      display: flex;
      align-items: center;
      background: #F3F4F6;
      border: 1.5px solid #E5E7EB;
      border-radius: 12px;
      margin: 8px 12px 6px 12px;
      padding: 6px 10px;
      gap: 6px;
    }
    .search-input-box:focus-within {
      border-color: #2563EB;
      background: #FFFFFF;
      box-shadow: 0 0 0 3px rgba(37,99,235,0.15);
    }
    .search-input-element {
      flex: 1;
      border: none;
      background: transparent;
      font-size: 13px;
      font-weight: 700;
      color: #111827;
      outline: none;
    }
    .search-input-clear {
      background: #E5E7EB;
      border: none;
      color: #4B5563;
      border-radius: 50%;
      width: 18px;
      height: 18px;
      font-size: 10px;
      font-weight: 900;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .search-target-chips-row {
      display: flex;
      align-items: center;
      padding: 0 12px 8px 12px;
      gap: 6px;
    }
    .search-target-label { font-size: 10.5px; font-weight: 800; color: #6B7280; }
    .target-pill {
      border: 1px solid #D1D5DB;
      background: #F9FAFB;
      color: #374151;
      font-size: 10.5px;
      font-weight: 800;
      padding: 3px 10px;
      border-radius: 14px;
      cursor: pointer;
    }
    .target-pill.active {
      background: #111827;
      color: #FACC15;
      border-color: #111827;
    }
    .search-results-container {
      max-height: 220px;
      overflow-y: auto;
      border-top: 1px solid #F3F4F6;
      padding: 4px 6px;
    }
    .search-item {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 8px 10px;
      border-radius: 10px;
      cursor: pointer;
      border-bottom: 1px solid #F9FAFB;
    }
    .search-item:hover { background: #FEF9C3; }
    .search-item-icon { font-size: 16px; line-height: 1.2; margin-top: 1px; }
    .search-item-info { flex: 1; min-width: 0; }
    .search-item-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .search-item-title {
      font-size: 12px; font-weight: 800; color: #111827;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .search-item-dist {
      font-size: 10px; font-weight: 800; color: #2563EB; background: #EFF6FF;
      padding: 1px 6px; border-radius: 8px; white-space: nowrap;
    }
    .search-item-sub {
      font-size: 10.5px; color: #6B7280; margin-top: 1px;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .google-maps-external-btn {
      display: flex; align-items: center; justify-content: center; gap: 6px;
      padding: 8px; background: #F0FDF4; border-top: 1px solid #BBF7D0;
      color: #15803D; font-size: 11px; font-weight: 800; text-decoration: none;
    }

    /* Pickup & Destination Callouts */
    .pickup-wrapper {
      position: relative;
      display: inline-flex;
      flex-direction: column;
      align-items: center;
      width: max-content;
      transform: translate(-50%, -78%);
      cursor: grab;
      user-select: none;
    }
    .callout-card {
      background: #FFFFFF;
      border-radius: 22px;
      padding: 5px 12px 5px 7px;
      box-shadow: 0 5px 16px rgba(0,0,0,0.18);
      white-space: nowrap;
      display: flex;
      align-items: center;
      gap: 7px;
      margin-bottom: 6px;
      border: 2px solid #2563EB;
      pointer-events: auto;
    }
    .callout-thumb {
      width: 28px; height: 28px; border-radius: 50%;
      background: #DBEAFE; border: 1.5px solid #2563EB;
      display: flex; align-items: center; justify-content: center; font-size: 13px;
    }
    .callout-title {
      font-size: 11.5px; font-weight: 800; color: #111827;
      max-width: 245px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .callout-sub { font-size: 9.5px; font-weight: 700; color: #2563EB; }
    .blue-halo {
      width: 36px; height: 36px; border-radius: 50%;
      background: rgba(37, 99, 235, 0.22);
      display: flex; align-items: center; justify-content: center;
    }
    .blue-dot {
      width: 16px; height: 16px; border-radius: 50%;
      background: #2563EB; border: 3px solid #FFFFFF;
      box-shadow: 0 2px 6px rgba(37,99,235,0.5);
    }
    .dest-wrapper {
      position: relative;
      display: inline-flex;
      align-items: center;
      width: max-content;
      transform: translate(-17px, -50%);
      cursor: grab;
      user-select: none;
    }
    .red-pin-circle {
      width: 34px; height: 34px; border-radius: 50%;
      background: #EF4444; border: 3px solid #FFFFFF;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 4px 12px rgba(239,68,68,0.45);
      z-index: 2;
    }
    .red-pin-inner { width: 10px; height: 10px; border-radius: 50%; background: #FFFFFF; }
    .dest-card {
      background: #FFFFFF; border-radius: 14px;
      padding: 6px 12px 6px 14px; margin-left: -6px;
      box-shadow: 0 4px 14px rgba(0,0,0,0.16);
      white-space: nowrap; display: flex; align-items: center; gap: 8px;
      border: 2px solid #FACC15; pointer-events: auto;
    }
    .dest-sub { font-size: 10px; font-weight: 700; color: #B45309; }

    /* Google Maps Style Shortest Route Callout Bubble */
    .gmap-route-callout {
      position: relative;
      display: inline-flex;
      flex-direction: column;
      width: max-content;
      background: #FFFFFF;
      color: #111827;
      padding: 6px 11px 6px 9px;
      border-radius: 10px;
      box-shadow: 0 2px 10px rgba(0,0,0,0.26), 0 1px 3px rgba(0,0,0,0.14);
      border: 1px solid rgba(60, 64, 67, 0.14);
      white-space: nowrap;
      transform: translate(-50%, calc(-100% - 10px));
      pointer-events: none;
    }
    .gmap-route-callout::before {
      content: ''; position: absolute; left: 50%; bottom: -7px; transform: translateX(-50%);
      border-left: 7px solid transparent; border-right: 7px solid transparent;
      border-top: 7px solid rgba(60, 64, 67, 0.18);
    }
    .gmap-route-callout::after {
      content: ''; position: absolute; left: 50%; bottom: -6px; transform: translateX(-50%);
      border-left: 6px solid transparent; border-right: 6px solid transparent;
      border-top: 6px solid #FFFFFF;
    }
    .gmap-route-top { display: flex; align-items: center; gap: 5px; }
    .gmap-route-time { font-size: 13.5px; font-weight: 800; color: #188038; line-height: 1.15; }
    .gmap-route-meta { font-size: 11px; font-weight: 600; color: #3C4043; margin-top: 2px; line-height: 1.15; }

    .real-rider-root { position: relative; display: flex; flex-direction: column; align-items: center; transform: translate(-50%, -50%); }
    .gps-pulse-ring {
      position: absolute; top: -6px; width: 56px; height: 56px; border-radius: 50%;
      border: 2.5px solid #10B981; animation: gpsPulse 1.8s infinite ease-out; pointer-events: none;
    }
    @keyframes gpsPulse { 0% { transform: scale(0.65); opacity: 1; } 100% { transform: scale(1.65); opacity: 0; } }
    .topdown-vehicle-rotator { width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; filter: drop-shadow(0 4px 10px rgba(0,0,0,0.38)); }
    .search-focus-ring {
      width: 66px; height: 66px; border-radius: 50%;
      border: 3.5px solid #F59E0B; background: rgba(250, 204, 21, 0.22);
      transform: translate(-50%, -50%); animation: searchFocusPulse 1.15s ease-out infinite; pointer-events: none;
    }
    @keyframes searchFocusPulse {
      0% { transform: translate(-50%, -50%) scale(0.5); opacity: 0.95; }
      100% { transform: translate(-50%, -50%) scale(1.85); opacity: 0; }
    }
  </style>
</head>
<body>
  <div id="map"></div>

  <div class="pin-mode-switcher-container">
    <div class="pin-mode-switcher">
      <button id="btn-mode-pickup" class="mode-pill-btn" onclick="setPinMode('pickup')">🔵 จิ้มจุดรับต้นทาง</button>
      <button id="btn-mode-dest" class="mode-pill-btn active" onclick="setPinMode('destination')">🔴 แตะเลือกจุดส่งปลายทาง</button>
      <button id="btn-mode-search" class="mode-pill-btn search-btn" onclick="toggleSearchBox()">
        <span style="font-size: 13px;">🔍</span><span>พิมพ์ค้นหา</span>
      </button>
    </div>

    <div id="map-search-panel" class="map-search-panel hidden">
      <div class="search-panel-top-bar">
        <span class="search-panel-title">🔍 ค้นหาร้านและสถานที่ (Google Maps จริง)</span>
        <button class="search-panel-close-btn" onclick="closeSearchBox()">✕</button>
      </div>
      <div class="search-input-box">
        <span style="font-size: 14px;">🔍</span>
        <input id="search-input-field" class="search-input-element" type="text"
          placeholder="พิมพ์ชื่อร้าน, ตลาด, ห้าง, คาเฟ่ หรือพิกัด..."
          autocomplete="off" oninput="handleSearchType(this.value)" onkeydown="handleSearchKey(event)" />
        <button id="search-clear-btn" class="search-input-clear" style="display:none;" onclick="clearSearchText()">✕</button>
      </div>
      <div class="search-target-chips-row">
        <span class="search-target-label">ตั้งหมุดนี้เป็น:</span>
        <button id="target-btn-pickup" class="target-pill" onclick="setSearchTarget('pickup')">🔵 จุดรับต้นทาง</button>
        <button id="target-btn-dest" class="target-pill active" onclick="setSearchTarget('destination')">🔴 จุดส่งปลายทาง</button>
      </div>
      <div id="search-results-box" class="search-results-container" style="display:none;"></div>
    </div>
  </div>

  <script>
    function escapeHtml(val) {
      return String(val == null ? '' : val)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function sendRideMsg(payload) {
      try { if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) window.ReactNativeWebView.postMessage(JSON.stringify(payload)); } catch(e) {}
      try { if (window.parent && window.parent.postMessage) window.parent.postMessage(payload, '*'); } catch(e) {}
    }

    var authFailed = false;
    window.gm_authFailure = function() {
      authFailed = true;
      sendRideMsg({ type: 'DUMRI_GMAPS_AUTH_FAILED' });
    };
    var loadWatchdog = setTimeout(function() {
      if (!window.google || !window.google.maps) {
        authFailed = true;
        sendRideMsg({ type: 'DUMRI_GMAPS_AUTH_FAILED' });
      }
    }, 6000);

    var pickup = [${initLat}, ${initLng}];
    var realDeviceRider = [${initLat}, ${initLng}];
    var dest = null;
    var pickupLabel = 'พิกัดของคุณ';
    var destLabel = '';
    var pickupLabelMode = 'named';
    var destLabelMode = 'named';
    var isCarMode = false;
    var activePinMode = 'destination';
    var activeSearchTarget = 'destination';
    var nearbyRiders = [];
    var partnerShops = [];
    var hasUserPannedMap = false;
    var hasEverCentered = false;
    var customPickupSet = false;
    var pickupResolveSeq = 0;
    var destResolveSeq = 0;
    var isResolvingPickup = false;
    var isResolvingDest = false;
    var searchDebounceTimer = null;
    var searchReqSeq = 0;
    var lastRouteMetrics = null;

    var gmap = null;
    var placesService = null;
    var autocompleteService = null;
    var pickupOverlay = null;
    var pickupDragMarker = null;
    var destOverlay = null;
    var destDragMarker = null;
    var routePolylines = [];
    var routeCalloutOverlay = null;
    var riderOverlays = [];
    var focusRingOverlay = null;
    var focusRingTimer = null;

    function isCoordOnlyText(str) { return /^\\s*-?\\d+\\.\\d+\\s*,\\s*-?\\d+\\.\\d+\\s*$/.test(String(str || '')); }
    function formatCleanCoords(lat, lng) { return Number(lat).toFixed(5) + ', ' + Number(lng).toFixed(5); }
    function haversineMeters(lat1, lng1, lat2, lng2) {
      var R = 6371000;
      var dLat = ((lat2 - lat1) * Math.PI) / 180;
      var dLng = ((lng2 - lng1) * Math.PI) / 180;
      var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
      return R * 2 * Math.atan2(Math.sqrt(Math.min(1, Math.max(0, a))), Math.sqrt(Math.max(0, 1 - Math.min(1, a))));
    }

    function setPinMode(mode) {
      activePinMode = mode === 'pickup' ? 'pickup' : 'destination';
      var btnP = document.getElementById('btn-mode-pickup');
      var btnD = document.getElementById('btn-mode-dest');
      if (btnP && btnD) {
        btnP.classList.toggle('active', activePinMode === 'pickup');
        btnD.classList.toggle('active', activePinMode !== 'pickup');
      }
      sendRideMsg({ type: 'DUMRI_MAP_MODE_CHANGED', mode: activePinMode });
    }

    function buildPickupIconHtml(titleText, mode) {
      var raw = String(titleText || pickupLabel || 'จุดรับของคุณ');
      var eff = mode || (raw.indexOf('กำลังค้นหา') === 0 ? 'loading' : (isCoordOnlyText(raw) ? 'coords' : 'named'));
      var disp = raw.length > 36 ? raw.substring(0, 34) + '...' : raw;
      var sub = eff === 'loading' ? 'จุดรับต้นทาง • กำลังตรวจสอบบน Google Maps'
        : eff === 'coords' ? 'พิกัดจุดรับ (ไม่มีชื่อสถานที่ • ลากปรับได้)'
        : ('จุดรับต้นทาง • ' + pickup[0].toFixed(5) + ', ' + pickup[1].toFixed(5));
      return '<div class="pickup-wrapper" onclick="setPinMode(&quot;pickup&quot;)">' +
        '<div class="callout-card"><div class="callout-thumb">' + (eff === 'coords' ? '🧭' : '📍') + '</div>' +
        '<div><div class="callout-title">' + escapeHtml(disp) + '</div><div class="callout-sub">' + escapeHtml(sub) + '</div></div></div>' +
        '<div class="blue-halo"><div class="blue-dot"></div></div></div>';
    }

    function buildDestIconHtml(titleText, mode) {
      var raw = String(titleText || destLabel || 'จุดส่งปลายทาง');
      var eff = mode || (raw.indexOf('กำลังค้นหา') === 0 ? 'loading' : (isCoordOnlyText(raw) ? 'coords' : 'named'));
      var disp = raw.length > 36 ? raw.substring(0, 34) + '...' : raw;
      var sub = eff === 'loading' ? 'จุดส่งปลายทาง • กำลังตรวจสอบบน Google Maps'
        : eff === 'coords' ? 'พิกัดจุดส่ง (ไม่มีชื่อสถานที่ • แตะเปลี่ยนได้)'
        : ('จุดส่งปลายทาง • ' + (dest ? (dest[0].toFixed(5) + ', ' + dest[1].toFixed(5)) : ''));
      return '<div class="dest-wrapper" onclick="setPinMode(&quot;destination&quot;)">' +
        '<div class="red-pin-circle"><div class="red-pin-inner"></div></div>' +
        '<div class="dest-card"><div><div class="callout-title" style="color:#991B1B;">' + escapeHtml(disp) + '</div>' +
        '<div class="dest-sub">' + escapeHtml(sub) + '</div></div></div></div>';
    }

    function buildGoogleRouteCalloutHtml(durMin, distKm) {
      var durText = durMin >= 60 ? Math.floor(durMin / 60) + ' ชม.' + (durMin % 60 > 0 ? ' ' + (durMin % 60) + ' นาที' : '') : durMin + ' นาที';
      var veh = isCarMode
        ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="#188038"><path d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z"/></svg>'
        : '<svg width="15" height="15" viewBox="0 0 24 24" fill="#188038"><path d="M19.44 9.03L15.41 5H11v2h3.59l2 2H5c-2.8 0-5 2.2-5 5s2.2 5 5 5c2.46 0 4.45-1.69 4.9-4h1.65l2.77-2.77c-.21.54-.32 1.14-.32 1.77 0 2.8 2.2 5 5 5s5-2.2 5-5c0-2.65-1.97-4.77-4.56-4.97zM7.82 15C7.4 16.15 6.28 17 5 17c-1.63 0-3-1.37-3-3s1.37-3 3-3c1.28 0 2.4.85 2.82 2H5v2h2.82zM19 17c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3z"/></svg>';
      return '<div class="gmap-route-callout"><div class="gmap-route-top">' + veh + '<span class="gmap-route-time">' + durText + '</span></div>' +
        '<div class="gmap-route-meta">' + distKm + ' กม. • เส้นทางสั้นที่สุด</div></div>';
    }

    function createHtmlOverlayClass() {
      function HtmlOverlay(latLng, html, zIndex) {
        this.latLng = latLng;
        this.html = html;
        this.zIndex = zIndex || 900;
        this.div = null;
      }
      HtmlOverlay.prototype = new google.maps.OverlayView();
      HtmlOverlay.prototype.onAdd = function() {
        var d = document.createElement('div');
        d.style.position = 'absolute';
        d.style.zIndex = String(this.zIndex);
        d.style.pointerEvents = 'none';
        d.innerHTML = this.html;
        this.div = d;
        var panes = this.getPanes();
        if (panes && panes.overlayMouseTarget) panes.overlayMouseTarget.appendChild(d);
      };
      HtmlOverlay.prototype.draw = function() {
        if (!this.div) return;
        var proj = this.getProjection();
        if (!proj) return;
        var pt = proj.fromLatLngToDivPixel(this.latLng);
        if (pt) {
          this.div.style.left = pt.x + 'px';
          this.div.style.top = pt.y + 'px';
        }
      };
      HtmlOverlay.prototype.onRemove = function() {
        if (this.div && this.div.parentNode) this.div.parentNode.removeChild(this.div);
        this.div = null;
      };
      HtmlOverlay.prototype.update = function(latLng, html) {
        this.latLng = latLng;
        if (typeof html === 'string') {
          this.html = html;
          if (this.div) this.div.innerHTML = html;
        }
        this.draw();
      };
      return HtmlOverlay;
    }

    var HtmlOverlayCtor = null;

    function showSearchFocusPulse(lat, lng) {
      if (!gmap || !HtmlOverlayCtor) return;
      if (focusRingOverlay) { focusRingOverlay.setMap(null); focusRingOverlay = null; }
      if (focusRingTimer) { clearTimeout(focusRingTimer); focusRingTimer = null; }
      focusRingOverlay = new HtmlOverlayCtor(new google.maps.LatLng(lat, lng), '<div class="search-focus-ring"></div>', 880);
      focusRingOverlay.setMap(gmap);
      focusRingTimer = setTimeout(function() {
        if (focusRingOverlay) { focusRingOverlay.setMap(null); focusRingOverlay = null; }
      }, 2800);
    }

    function updatePickupVisual() {
      if (!gmap || !HtmlOverlayCtor) return;
      var pos = new google.maps.LatLng(pickup[0], pickup[1]);
      var html = buildPickupIconHtml(pickupLabel, pickupLabelMode);
      if (!pickupOverlay) {
        pickupOverlay = new HtmlOverlayCtor(pos, html, 900);
        pickupOverlay.setMap(gmap);
      } else {
        pickupOverlay.update(pos, html);
      }
      if (!pickupDragMarker) {
        pickupDragMarker = new google.maps.Marker({
          position: pos, map: gmap, draggable: true, zIndex: 910,
          icon: { path: google.maps.SymbolPath.CIRCLE, scale: 16, fillOpacity: 0, strokeOpacity: 0 }
        });
        pickupDragMarker.addListener('drag', function(ev) {
          if (ev && ev.latLng) pickupOverlay.update(ev.latLng);
        });
        pickupDragMarker.addListener('dragend', function(ev) {
          if (ev && ev.latLng) pinPickupAt(ev.latLng.lat(), ev.latLng.lng(), null, null);
        });
      } else {
        pickupDragMarker.setPosition(pos);
      }
    }

    function updateDestVisual() {
      if (!gmap || !HtmlOverlayCtor || !dest) return;
      var pos = new google.maps.LatLng(dest[0], dest[1]);
      var html = buildDestIconHtml(destLabel, destLabelMode);
      if (!destOverlay) {
        destOverlay = new HtmlOverlayCtor(pos, html, 950);
        destOverlay.setMap(gmap);
      } else {
        destOverlay.update(pos, html);
      }
      if (!destDragMarker) {
        destDragMarker = new google.maps.Marker({
          position: pos, map: gmap, draggable: true, zIndex: 960,
          icon: { path: google.maps.SymbolPath.CIRCLE, scale: 16, fillOpacity: 0, strokeOpacity: 0 }
        });
        destDragMarker.addListener('drag', function(ev) {
          if (ev && ev.latLng) destOverlay.update(ev.latLng);
        });
        destDragMarker.addListener('dragend', function(ev) {
          if (ev && ev.latLng) pinDestinationAt(ev.latLng.lat(), ev.latLng.lng(), null, null);
        });
      } else {
        destDragMarker.setPosition(pos);
      }
    }

    function renderNearbyAvailableRiders() {
      riderOverlays.forEach(function(o) { o.setMap(null); });
      riderOverlays = [];
      if (!gmap || !HtmlOverlayCtor) return;
      (nearbyRiders || []).forEach(function(r) {
        if (r.status !== 'available') return;
        var svg = isCarMode
          ? '<div class="topdown-vehicle-rotator"><svg width="38" height="38" viewBox="0 0 40 40"><rect x="11" y="4" width="18" height="32" rx="7" fill="#FFF" stroke="#111827" stroke-width="2.2"/><rect x="13" y="10" width="14" height="16" rx="3" fill="#18181B"/></svg></div>'
          : '<div class="topdown-vehicle-rotator"><svg width="38" height="38" viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" fill="#FFF" stroke="#FACC15" stroke-width="2.5"/><rect x="17" y="6" width="6" height="26" rx="3" fill="#111827"/><circle cx="20" cy="18" r="5" fill="#FACC15" stroke="#111827" stroke-width="1.8"/></svg></div>';
        var ov = new HtmlOverlayCtor(new google.maps.LatLng(r.lat, r.lng), '<div class="real-rider-root"><div class="gps-pulse-ring"></div>' + svg + '</div>', 700);
        ov.setMap(gmap);
        riderOverlays.push(ov);
      });
    }

    function updateShortestRoadRoute() {
      routePolylines.forEach(function(p) { p.setMap(null); });
      routePolylines = [];
      if (routeCalloutOverlay) { routeCalloutOverlay.setMap(null); routeCalloutOverlay = null; }
      if (!gmap || !dest) { lastRouteMetrics = null; return; }

      var osrmUrl = 'https://router.project-osrm.org/route/v1/driving/' +
        pickup[1] + ',' + pickup[0] + ';' + dest[1] + ',' + dest[0] +
        '?overview=full&geometries=geojson&alternatives=true';
      fetch(osrmUrl).then(function(r) { return r.json(); }).then(function(data) {
        if (!data || !data.routes || !data.routes.length) return;
        var shortest = data.routes[0];
        for (var i = 1; i < data.routes.length; i++) {
          if (data.routes[i].distance < shortest.distance) shortest = data.routes[i];
        }
        var path = shortest.geometry.coordinates.map(function(c) { return { lat: c[1], lng: c[0] }; });
        var distKm = Number((shortest.distance / 1000).toFixed(1));
        var durMin = Math.max(1, Math.ceil(shortest.duration / 60));
        lastRouteMetrics = { durMin: durMin, distKm: distKm };

        routePolylines.push(new google.maps.Polyline({ path: path, map: gmap, strokeColor: '#B45309', strokeOpacity: 0.85, strokeWeight: 9, zIndex: 10 }));
        routePolylines.push(new google.maps.Polyline({ path: path, map: gmap, strokeColor: '#FACC15', strokeOpacity: 1, strokeWeight: 5.5, zIndex: 11 }));

        var mid = path[Math.floor(path.length / 2)] || { lat: pickup[0], lng: pickup[1] };
        routeCalloutOverlay = new HtmlOverlayCtor(new google.maps.LatLng(mid.lat, mid.lng), buildGoogleRouteCalloutHtml(durMin, distKm), 850);
        routeCalloutOverlay.setMap(gmap);

        sendRideMsg({ type: 'DUMRI_OSRM_SHORTEST_ROUTE', distanceKm: distKm, durationMin: durMin });
      }).catch(function() {});
    }

    // Resolve exact Google Maps Place using native placeId (100% exact!) or Places nearbySearch
    function resolveGooglePlaceAt(lat, lng, placeId, callback) {
      var fallbackCoords = formatCleanCoords(lat, lng);

      // 1) Native Google Maps icon clicked -> 100% exact Google Maps Place Details!
      if (placeId && placesService) {
        placesService.getDetails(
          { placeId: placeId, fields: ['name', 'geometry', 'types'] },
          function(place, status) {
            if (status === google.maps.places.PlacesServiceStatus.OK && place && place.name) {
              var exactLat = (place.geometry && place.geometry.location) ? place.geometry.location.lat() : lat;
              var exactLng = (place.geometry && place.geometry.location) ? place.geometry.location.lng() : lng;
              callback({ label: place.name, lat: exactLat, lng: exactLng, isNamed: true });
              return;
            }
            callback({ label: fallbackCoords, lat: lat, lng: lng, isNamed: false });
          }
        );
        return;
      }

      // 2) Not clicked directly on an icon -> check partnerShops (<= 14m) or Google Places nearbySearch (<= 45m)
      var bestShop = null;
      var bestShopDist = 999999;
      (partnerShops || []).forEach(function(s) {
        var d = haversineMeters(lat, lng, s.lat, s.lng);
        if (d <= 14 && d < bestShopDist) { bestShopDist = d; bestShop = s.name; }
      });
      if (bestShop) {
        callback({ label: bestShop, lat: lat, lng: lng, isNamed: true });
        return;
      }

      if (!placesService) {
        callback({ label: fallbackCoords, lat: lat, lng: lng, isNamed: false });
        return;
      }

      placesService.nearbySearch(
        { location: new google.maps.LatLng(lat, lng), radius: 45 },
        function(results, status) {
          if (status !== google.maps.places.PlacesServiceStatus.OK || !Array.isArray(results) || results.length === 0) {
            callback({ label: fallbackCoords, lat: lat, lng: lng, isNamed: false });
            return;
          }
          var marketMall = [];
          var majorVenue = [];
          var building = [];
          var shops = [];

          results.forEach(function(p) {
            if (!p || !p.name || !p.geometry || !p.geometry.location) return;
            var types = p.types || [];
            if (types.indexOf('political') !== -1 || types.indexOf('locality') !== -1 || types.indexOf('sublocality') !== -1 || types.indexOf('route') !== -1 || types.indexOf('atm') !== -1) {
              return;
            }
            var d = haversineMeters(lat, lng, p.geometry.location.lat(), p.geometry.location.lng());
            var tStr = types.join(' ');
            var n = String(p.name).trim();
            if (/shopping_mall|department_store|supermarket/.test(tStr) || /^(ตลาด|ห้าง|ศูนย์การค้า|เสริมไทย|บิ๊กซี|โลตัส|แม็คโคร)/.test(n)) {
              if (d <= 45) marketMall.push({ name: n, dist: d });
            } else if (/hospital|university|school|place_of_worship|park|bus_station|train_station|local_government_office|stadium|library/.test(tStr) || /^(โรงพยาบาล|มหาวิทยาลัย|วิทยาลัย|โรงเรียน|วัด|คณะ|สถานีขนส่ง|ที่ว่าการ|สวนสาธารณะ)/.test(n)) {
              if (d <= 40) majorVenue.push({ name: n, dist: d });
            } else if (/lodging|real_estate_agency|premise/.test(tStr) || /^(คอนโด|หอพัก|โรงแรม|รีสอร์ท|อาคาร)/.test(n)) {
              if (d <= 28) building.push({ name: n, dist: d });
            } else if (d <= 12) {
              shops.push({ name: n, dist: d });
            }
          });

          var sortClosest = function(arr) { arr.sort(function(a, b) { return a.dist - b.dist; }); return arr[0] || null; };
          var win = sortClosest(marketMall) || sortClosest(majorVenue) || sortClosest(shops) || sortClosest(building);
          if (win && win.name) {
            callback({ label: win.name, lat: lat, lng: lng, isNamed: true });
          } else {
            callback({ label: fallbackCoords, lat: lat, lng: lng, isNamed: false });
          }
        }
      );
    }

    function pinPickupAt(lat, lng, explicitName, placeId) {
      customPickupSet = true;
      hasUserPannedMap = true;
      pickup = [lat, lng];
      var mySeq = ++pickupResolveSeq;
      if (explicitName) {
        isResolvingPickup = false;
        pickupLabel = explicitName;
        pickupLabelMode = isCoordOnlyText(explicitName) ? 'coords' : 'named';
        updatePickupVisual();
        sendRideMsg({ type: 'DUMRI_MAP_SET_PICKUP', lat: lat, lng: lng, label: pickupLabel });
        updateShortestRoadRoute();
        return;
      }
      isResolvingPickup = true;
      pickupLabel = 'กำลังค้นหาชื่อสถานที่...';
      pickupLabelMode = 'loading';
      updatePickupVisual();
      updateShortestRoadRoute();
      resolveGooglePlaceAt(lat, lng, placeId, function(res) {
        if (mySeq !== pickupResolveSeq) return;
        isResolvingPickup = false;
        pickup = [res.lat, res.lng];
        pickupLabel = res.label;
        pickupLabelMode = res.isNamed ? 'named' : 'coords';
        updatePickupVisual();
        updateShortestRoadRoute();
        sendRideMsg({ type: 'DUMRI_MAP_SET_PICKUP', lat: res.lat, lng: res.lng, label: res.label });
      });
    }

    function pinDestinationAt(lat, lng, explicitName, placeId) {
      hasUserPannedMap = true;
      dest = [lat, lng];
      var mySeq = ++destResolveSeq;
      if (explicitName) {
        isResolvingDest = false;
        destLabel = explicitName;
        destLabelMode = isCoordOnlyText(explicitName) ? 'coords' : 'named';
        updateDestVisual();
        sendRideMsg({ type: 'DUMRI_MAP_SET_DEST', lat: lat, lng: lng, label: destLabel });
        updateShortestRoadRoute();
        return;
      }
      isResolvingDest = true;
      destLabel = 'กำลังค้นหาชื่อสถานที่...';
      destLabelMode = 'loading';
      updateDestVisual();
      updateShortestRoadRoute();
      resolveGooglePlaceAt(lat, lng, placeId, function(res) {
        if (mySeq !== destResolveSeq) return;
        isResolvingDest = false;
        dest = [res.lat, res.lng];
        destLabel = res.label;
        destLabelMode = res.isNamed ? 'named' : 'coords';
        updateDestVisual();
        updateShortestRoadRoute();
        sendRideMsg({ type: 'DUMRI_MAP_SET_DEST', lat: res.lat, lng: res.lng, label: res.label });
      });
    }

    // Search UI powered by Google Maps Places AutocompleteService
    function resetSearchResultsBox() {
      var box = document.getElementById('search-results-box');
      if (!box) return;
      box.innerHTML = '';
      box.style.display = 'none';
    }
    function toggleSearchBox(forceOpen) {
      var panel = document.getElementById('map-search-panel');
      if (!panel) return;
      var shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : panel.classList.contains('hidden');
      panel.classList.toggle('hidden', !shouldOpen);
      if (shouldOpen) {
        setSearchTarget(activePinMode === 'pickup' ? 'pickup' : 'destination');
        var input = document.getElementById('search-input-field');
        if (input) {
          if (!input.value.trim()) resetSearchResultsBox();
          setTimeout(function() { input.focus(); }, 120);
        }
      }
    }
    function closeSearchBox() { var p = document.getElementById('map-search-panel'); if (p) p.classList.add('hidden'); }
    function setSearchTarget(t) {
      activeSearchTarget = t === 'pickup' ? 'pickup' : 'destination';
      var bP = document.getElementById('target-btn-pickup'), bD = document.getElementById('target-btn-dest');
      if (bP && bD) { bP.classList.toggle('active', activeSearchTarget === 'pickup'); bD.classList.toggle('active', activeSearchTarget !== 'pickup'); }
    }
    function clearSearchText() {
      var i = document.getElementById('search-input-field'), c = document.getElementById('search-clear-btn');
      if (i) { i.value = ''; i.focus(); }
      if (c) c.style.display = 'none';
      searchReqSeq++;
      resetSearchResultsBox();
    }
    function handleSearchKey(ev) {
      if (ev.key === 'Enter') { var f = document.querySelector('.search-item'); if (f) f.click(); }
      else if (ev.key === 'Escape') closeSearchBox();
    }

    function handleSearchType(query) {
      var clearBtn = document.getElementById('search-clear-btn');
      if (clearBtn) clearBtn.style.display = (query && query.length > 0) ? 'flex' : 'none';
      var trimmed = (query || '').trim();
      if (!trimmed) { searchReqSeq++; resetSearchResultsBox(); return; }

      var coordMatch = trimmed.match(/^(-?\\d+(?:\\.\\d+)?)\\s*[,\\s]+\\s*(-?\\d+(?:\\.\\d+)?)$/);
      if (coordMatch) {
        var pLat = parseFloat(coordMatch[1]), pLng = parseFloat(coordMatch[2]);
        if (Number.isFinite(pLat) && Number.isFinite(pLng) && Math.abs(pLat) <= 90 && Math.abs(pLng) <= 180) {
          searchReqSeq++;
          renderSearchResults([{ name: formatCleanCoords(pLat, pLng), sub: 'ไปยังพิกัดที่พิมพ์ตรง', lat: pLat, lng: pLng, icon: '🧭', isDirectCoord: true }], 'พิกัดตรงตามที่พิมพ์', trimmed);
          return;
        }
      }

      var qLower = trimmed.toLowerCase();
      var localHits = (partnerShops || []).filter(function(l) {
        return String(l.name || '').toLowerCase().indexOf(qLower) !== -1 || String(l.sub || '').toLowerCase().indexOf(qLower) !== -1;
      });
      renderSearchResults(localHits, 'กำลังค้นหาจาก Google Maps...', trimmed);

      clearTimeout(searchDebounceTimer);
      var myReq = ++searchReqSeq;
      var ref = (activeSearchTarget === 'pickup' && pickup) ? pickup : (dest || pickup || realDeviceRider);
      if ((!ref || !Number.isFinite(ref[0])) && gmap && gmap.getCenter) {
        var c = gmap.getCenter();
        if (c) ref = [c.lat(), c.lng()];
      }
      if (!ref || !Number.isFinite(ref[0])) ref = [16.9688, 103.2185];
      var allowFar = /(กรุงเทพ|กทม|เชียงใหม่|เชียงราย|ภูเก็ต|พัทยา|ชลบุรี|ระยอง|ขอนแก่น|โคราช|นครราชสีมา|อุบลราชธานี|อุบล|ยโสธร|มุกดาหาร|ร้อยเอ็ด|สกลนคร|หนองคาย|นครพนม|บึงกาฬ|เลย|หนองบัวลำภู|อำนาจเจริญ|ศรีสะเกษ|สุรินทร์|บุรีรัมย์|ชัยภูมิ|นครสวรรค์|พิษณุโลก|สงขลา|หาดใหญ่|สุราษฎร์|กระบี่|อยุธยา|นนทบุรี|ปทุมธานี|สมุทรปราการ|อุดรธานี|กาฬสินธุ์|มหาสารคาม)/.test(trimmed);

      searchDebounceTimer = setTimeout(function() {
        if (!autocompleteService) { renderSearchResults(localHits, 'ผลการค้นหา: "' + trimmed + '"', trimmed); return; }
        var refLatLng = new google.maps.LatLng(ref[0], ref[1]);
        autocompleteService.getPlacePredictions(
          {
            input: trimmed,
            componentRestrictions: { country: 'th' },
            location: refLatLng,
            origin: new google.maps.LatLng(ref[0], ref[1]),
            radius: 25000
          },
          function(preds, status) {
            if (myReq !== searchReqSeq) return;
            var gItems = (status === google.maps.places.PlacesServiceStatus.OK && Array.isArray(preds))
              ? preds
                  .filter(function(pr) {
                    return allowFar || typeof pr.distance_meters !== 'number' || pr.distance_meters <= 35000;
                  })
                  .map(function(pr) {
                    return {
                      name: (pr.structured_formatting && pr.structured_formatting.main_text) ? pr.structured_formatting.main_text : pr.description,
                      sub: (pr.structured_formatting && pr.structured_formatting.secondary_text) ? pr.structured_formatting.secondary_text : 'Google Maps',
                      placeId: pr.place_id,
                      distanceMeters: typeof pr.distance_meters === 'number' ? pr.distance_meters : null,
                      icon: '📍'
                    };
                  })
              : [];
            var combined = localHits.map(function(lh) {
              var lm = (Number.isFinite(Number(lh.lat)) && Number.isFinite(Number(lh.lng)))
                ? haversineMeters(ref[0], ref[1], Number(lh.lat), Number(lh.lng))
                : null;
              return Object.assign({}, lh, { distanceMeters: lm });
            }).concat(gItems);
            combined.sort(function(a, b) {
              var da = typeof a.distanceMeters === 'number' ? a.distanceMeters : 999999;
              var db = typeof b.distanceMeters === 'number' ? b.distanceMeters : 999999;
              return da - db;
            });
            renderSearchResults(combined.slice(0, 10), 'ใกล้จุดปักหมุด (Google Maps): "' + trimmed + '"', trimmed);
          }
        );
      }, 220);
    }

    function renderSearchResults(items, headerText, currentQuery) {
      var box = document.getElementById('search-results-box');
      if (!box) return;
      box.style.display = 'block';
      var html = '<div style="font-size:10.5px;font-weight:800;color:#6B7280;padding:4px 8px 6px 8px;">' + escapeHtml(headerText) + '</div>';
      if (!items || !items.length) {
        html += '<div style="padding:12px;text-align:center;color:#9CA3AF;font-size:12px;">ไม่พบสถานที่ใกล้เคียงใน 35 กม.</div>';
      } else {
        var refPt = (activeSearchTarget === 'pickup' && pickup) ? pickup : (dest || pickup || realDeviceRider);
        items.forEach(function(it) {
          var distText = '';
          var m = typeof it.distanceMeters === 'number' ? it.distanceMeters : (
            (Number.isFinite(Number(it.lat)) && Number.isFinite(Number(it.lng)) && refPt)
              ? haversineMeters(refPt[0], refPt[1], Number(it.lat), Number(it.lng))
              : null
          );
          if (typeof m === 'number' && Number.isFinite(m)) {
            var km = m / 1000;
            distText = km < 1 ? Math.round(m) + ' ม.' : km.toFixed(1) + ' กม.';
          }
          html += '<div class="search-item" data-name="' + escapeHtml(encodeURIComponent(it.name || '')) + '" data-pid="' + escapeHtml(it.placeId || '') + '" data-lat="' + (Number.isFinite(Number(it.lat)) ? Number(it.lat) : '') + '" data-lng="' + (Number.isFinite(Number(it.lng)) ? Number(it.lng) : '') + '" data-coord="' + (it.isDirectCoord ? '1' : '0') + '" onclick="selectSearchItemEl(this)">' +
            '<span class="search-item-icon">' + escapeHtml(it.icon || '📍') + '</span>' +
            '<div class="search-item-info"><div class="search-item-top"><span class="search-item-title">' + escapeHtml(it.name || '') + '</span>' +
            (distText ? '<span class="search-item-dist">' + escapeHtml(distText) + '</span>' : '') +
            '</div><div class="search-item-sub">' + escapeHtml(it.sub || '') + '</div></div></div>';
        });
      }
      if (currentQuery) {
        html += '<a class="google-maps-external-btn" href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(currentQuery) + '" target="_blank" rel="noopener noreferrer">🌐 เปิดค้นหา "' + escapeHtml(currentQuery) + '" บน Google Maps</a>';
      }
      box.innerHTML = html;
    }

    function selectSearchItemEl(el) {
      if (!el) return;
      var name = decodeURIComponent(el.getAttribute('data-name') || '');
      var pid = el.getAttribute('data-pid') || '';
      var isDirectCoord = el.getAttribute('data-coord') === '1';
      var latV = parseFloat(el.getAttribute('data-lat') || '');
      var lngV = parseFloat(el.getAttribute('data-lng') || '');

      if (pid && placesService) {
        placesService.getDetails({ placeId: pid, fields: ['name', 'geometry'] }, function(place, status) {
          if (status === google.maps.places.PlacesServiceStatus.OK && place && place.geometry && place.geometry.location) {
            var pLat = place.geometry.location.lat();
            var pLng = place.geometry.location.lng();
            var exactName = place.name || name;
            applySelectedSearchPoint(exactName, pLat, pLng, false);
          }
        });
        closeSearchBox();
        return;
      }
      if (Number.isFinite(latV) && Number.isFinite(lngV)) {
        applySelectedSearchPoint(name, latV, lngV, isDirectCoord);
        closeSearchBox();
      }
    }

    function applySelectedSearchPoint(placeName, latVal, lngVal, isDirectCoord) {
      hasUserPannedMap = true;
      showSearchFocusPulse(latVal, lngVal);
      if (activeSearchTarget === 'pickup') {
        pinPickupAt(latVal, lngVal, isDirectCoord ? null : placeName, null);
      } else {
        pinDestinationAt(latVal, lngVal, isDirectCoord ? null : placeName, null);
      }
      if (gmap) {
        gmap.panTo({ lat: latVal, lng: lngVal });
        gmap.setZoom(17);
      }
    }

    function handleHostMessageData(d) {
      if (!d) return;
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch(e) { return; } }
      if (typeof d !== 'object') return;
      if (d.type === 'DUMRI_HOST_UPDATE_DEST' && typeof d.lat === 'number') {
        var isEcho = dest && Math.abs(dest[0] - d.lat) < 0.00005 && Math.abs(dest[1] - d.lng) < 0.00005;
        if (isEcho && !d.forcePan) return;
        dest = [d.lat, d.lng];
        if (d.label && !isResolvingDest) { destLabel = d.label; destLabelMode = isCoordOnlyText(destLabel) ? 'coords' : 'named'; }
        updateDestVisual();
        updateShortestRoadRoute();
        if (gmap && d.forcePan) { gmap.panTo({ lat: d.lat, lng: d.lng }); }
      } else if (d.type === 'DUMRI_HOST_UPDATE_PICKUP' && typeof d.lat === 'number') {
        var isEchoP = pickup && Math.abs(pickup[0] - d.lat) < 0.00005 && Math.abs(pickup[1] - d.lng) < 0.00005;
        if (isEchoP && !d.forcePan) {
          if (!isResolvingPickup && d.label && d.label !== pickupLabel && !customPickupSet) {
            pickupLabel = d.label; pickupLabelMode = isCoordOnlyText(pickupLabel) ? 'coords' : 'named'; updatePickupVisual();
          }
          return;
        }
        pickup = [d.lat, d.lng];
        if (d.label && !isResolvingPickup) { pickupLabel = d.label; pickupLabelMode = isCoordOnlyText(pickupLabel) ? 'coords' : 'named'; }
        updatePickupVisual();
        updateShortestRoadRoute();
        if (gmap && (d.forcePan || !hasEverCentered || (!hasUserPannedMap && !dest))) {
          hasEverCentered = true;
          if (d.forcePan) { hasUserPannedMap = false; customPickupSet = false; }
          gmap.setCenter({ lat: pickup[0], lng: pickup[1] });
          gmap.setZoom(16);
        }
      } else if (d.type === 'DUMRI_HOST_SET_MODE') {
        setPinMode(d.mode);
      } else if (d.type === 'DUMRI_HOST_SET_VEHICLE') {
        isCarMode = d.vehicle === 'car';
        renderNearbyAvailableRiders();
        if (routeCalloutOverlay && lastRouteMetrics) {
          routeCalloutOverlay.update(routeCalloutOverlay.latLng, buildGoogleRouteCalloutHtml(lastRouteMetrics.durMin, lastRouteMetrics.distKm));
        }
      } else if (d.type === 'DUMRI_HOST_UPDATE_RIDERS' && Array.isArray(d.riders)) {
        nearbyRiders = d.riders; renderNearbyAvailableRiders();
      } else if (d.type === 'DUMRI_HOST_UPDATE_SHOPS' && Array.isArray(d.shops)) {
        partnerShops = d.shops;
      } else if (d.type === 'DUMRI_HOST_TRIGGER_SEARCH') {
        toggleSearchBox(true);
      }
    }

    window.addEventListener('message', function(e) { handleHostMessageData(e.data); });
    document.addEventListener('message', function(e) { handleHostMessageData(e.data); });

    window.initDumriGoogleMap = function() {
      clearTimeout(loadWatchdog);
      if (authFailed) return;
      HtmlOverlayCtor = createHtmlOverlayClass();
      gmap = new google.maps.Map(document.getElementById('map'), {
        center: { lat: pickup[0], lng: pickup[1] },
        zoom: 16,
        clickableIcons: true,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
        zoomControl: true,
        gestureHandling: 'greedy'
      });
      placesService = new google.maps.places.PlacesService(gmap);
      autocompleteService = new google.maps.places.AutocompleteService();

      gmap.addListener('dragstart', function() { hasUserPannedMap = true; });
      gmap.addListener('click', function(ev) {
        if (!ev || !ev.latLng) return;
        var lat = ev.latLng.lat();
        var lng = ev.latLng.lng();
        var pid = ev.placeId || null;
        if (pid && typeof ev.stop === 'function') ev.stop();
        if (activePinMode === 'pickup') {
          pinPickupAt(lat, lng, null, pid);
        } else {
          pinDestinationAt(lat, lng, null, pid);
        }
      });

      updatePickupVisual();
      renderNearbyAvailableRiders();

      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(function(pos) {
          var lat = pos.coords.latitude, lng = pos.coords.longitude;
          realDeviceRider = [lat, lng];
          if (!customPickupSet) {
            pickup = [lat, lng];
            updatePickupVisual();
            if (!hasEverCentered || (!hasUserPannedMap && !dest)) {
              hasEverCentered = true;
              gmap.setCenter({ lat: lat, lng: lng });
              gmap.setZoom(16);
            }
          }
          sendRideMsg({ type: 'DUMRI_IFRAME_REAL_GPS', lat: lat, lng: lng, heading: pos.coords.heading || 0, accuracy: pos.coords.accuracy || null });
        }, function() {}, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
      }

      sendRideMsg({ type: 'DUMRI_MAP_READY' });
    };
  </script>
  <script async defer src="https://maps.googleapis.com/maps/api/js?key=${safeKey}&libraries=places&language=th&region=TH&callback=initDumriGoogleMap"></script>
</body>
</html>`;
}
