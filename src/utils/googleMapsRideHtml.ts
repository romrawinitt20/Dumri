/**
 * Genuine Google Maps JavaScript API + Places Library HTML generator for Dumri Ride / Express.
 * Activated automatically when EXPO_PUBLIC_GOOGLE_MAPS_API_KEY is configured in .env.
 *
 * Supports 2 clean, Grab-style view modes with DUMRI Yellow (#FACC15) branding:
 * 1. viewMode === 'picker': Fixed center teardrop pin + live blue GPS dot + clickable mini nearby POI pins.
 *    Panning/tapping resolves center place + up to 4 nearby POIs and emits DUMRI_PICKER_RESOLVED.
 * 2. viewMode === 'route': Blue pickup teardrop + clickable pill, Red destination teardrop + clickable pill,
 *    and DUMRI Yellow shortest road route polyline (#B45309 border + #FACC15 core).
 *    Tapping either pill emits DUMRI_MAP_PILL_TAP.
 */
export function buildNativeGoogleRideMapHtml(params: {
  initialLat: number;
  initialLng: number;
  apiKey: string;
}): string {
  const initLat = Number.isFinite(params.initialLat) ? params.initialLat : 16.9688;
  const initLng = Number.isFinite(params.initialLng) ? params.initialLng : 103.2185;
  const safeKey = encodeURIComponent(params.apiKey);

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body, #map {
      width: 100%; height: 100%;
      background: #F1F5F9;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      touch-action: none;
      -webkit-user-select: none;
      user-select: none;
    }

    /* Fixed Center Teardrop Pin for Map Picker Mode */
    .center-picker-pin {
      position: fixed;
      left: 50%;
      top: 50%;
      z-index: 900;
      pointer-events: none;
      transform: translate(-50%, -100%);
      display: flex;
      flex-direction: column;
      align-items: center;
      transition: transform 0.14s ease-out;
    }
    .center-picker-pin.hidden {
      display: none;
    }
    .center-picker-pin.dragging {
      transform: translate(-50%, calc(-100% - 10px));
    }
    .center-pin-shadow {
      width: 14px;
      height: 5px;
      border-radius: 50%;
      background: rgba(15, 23, 42, 0.28);
      margin-top: -3px;
      transition: transform 0.14s ease-out, opacity 0.14s ease-out;
    }
    .center-picker-pin.dragging .center-pin-shadow {
      transform: scale(0.65);
      opacity: 0.45;
    }

    /* Live Blue GPS Dot in Picker Mode */
    .live-blue-gps-dot {
      position: relative;
      width: 28px;
      height: 28px;
      transform: translate(-50%, -50%);
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
    }
    .live-blue-gps-halo {
      position: absolute;
      width: 28px;
      height: 28px;
      border-radius: 50%;
      background: rgba(37, 99, 235, 0.22);
    }
    .live-blue-gps-core {
      width: 13px;
      height: 13px;
      border-radius: 50%;
      background: #2563EB;
      border: 2.5px solid #FFFFFF;
      box-shadow: 0 2px 6px rgba(37, 99, 235, 0.45);
      z-index: 2;
    }

    /* Mini Nearby POI Markers in Picker Mode */
    .picker-poi-chip {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      transform: translate(-11px, -50%);
      cursor: pointer;
      pointer-events: auto;
      user-select: none;
    }
    .picker-poi-dot {
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background: #1E293B;
      border: 2px solid #FACC15;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.28);
      flex-shrink: 0;
    }
    .picker-poi-inner {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #FACC15;
    }
    .picker-poi-label {
      background: rgba(255, 255, 255, 0.96);
      color: #0F172A;
      font-size: 10.5px;
      font-weight: 800;
      padding: 2px 7px;
      border-radius: 10px;
      box-shadow: 0 1px 5px rgba(15, 23, 42, 0.16);
      border: 1px solid rgba(15, 23, 42, 0.08);
      max-width: 120px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* Route Mode Teardrop Markers & Clickable White Pills */
    .route-pin-wrap {
      position: relative;
      display: inline-flex;
      align-items: center;
      transform: translate(-15px, -100%);
      width: max-content;
      pointer-events: auto;
      cursor: pointer;
      user-select: none;
    }
    .route-pin-svg {
      flex-shrink: 0;
      filter: drop-shadow(0 3px 6px rgba(15, 23, 42, 0.28));
    }
    .callout-card {
      background: #FFFFFF;
      border-radius: 14px;
      padding: 4px 9px;
      margin-left: 4px;
      margin-bottom: 10px;
      box-shadow: 0 3px 12px rgba(15, 23, 42, 0.16);
      border: 1px solid #E2E8F0;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      max-width: min(172px, 46vw);
      pointer-events: auto;
    }
    .callout-title {
      font-size: 11px;
      font-weight: 800;
      color: #0F172A;
      max-width: 132px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .callout-chev {
      font-size: 12px;
      font-weight: 900;
      color: #64748B;
      flex-shrink: 0;
    }
  </style>
</head>
<body>
  <div id="map"></div>

  <div id="center-picker-pin" class="center-picker-pin hidden">
    <svg id="center-pin-svg" width="38" height="48" viewBox="0 0 38 48" fill="none">
      <path d="M19 2C9.61 2 2 9.61 2 19C2 31.25 19 46 19 46C19 46 36 31.25 36 19C36 9.61 28.39 2 19 2Z" fill="#EF4444" stroke="#FFFFFF" stroke-width="2.5"/>
      <circle cx="19" cy="19" r="6.5" fill="#FFFFFF"/>
    </svg>
    <div class="center-pin-shadow"></div>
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

    var viewMode = 'route';
    var pickerTarget = 'destination';
    var pickup = [${initLat}, ${initLng}];
    var realDeviceRider = [${initLat}, ${initLng}];
    var dest = null;
    var pickupLabel = 'ตำแหน่งปัจจุบัน';
    var destLabel = '';
    var partnerShops = [];
    var pickerResolveTimer = null;
    var pickerResolveSeq = 0;

    var gmap = null;
    var placesService = null;
    var HtmlOverlayCtor = null;
    var pickupOverlay = null;
    var destOverlay = null;
    var liveGpsOverlay = null;
    var pickerPoiOverlays = [];
    var routePolylines = [];

    function haversineMeters(lat1, lng1, lat2, lng2) {
      var R = 6371000;
      var dLat = ((lat2 - lat1) * Math.PI) / 180;
      var dLng = ((lng2 - lng1) * Math.PI) / 180;
      var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
      return R * 2 * Math.atan2(Math.sqrt(Math.min(1, Math.max(0, a))), Math.sqrt(Math.max(0, 1 - Math.min(1, a))));
    }

    function formatCoords(lat, lng) {
      return Number(lat).toFixed(5) + ', ' + Number(lng).toFixed(5);
    }

    function updateCenterPinVisual() {
      var pinEl = document.getElementById('center-picker-pin');
      var svgEl = document.getElementById('center-pin-svg');
      if (!pinEl || !svgEl) return;
      pinEl.classList.toggle('hidden', viewMode !== 'picker');
      var fillColor = pickerTarget === 'pickup' ? '#2563EB' : '#EF4444';
      var path = svgEl.querySelector('path');
      if (path) path.setAttribute('fill', fillColor);
    }

    function createHtmlOverlayClass() {
      function HtmlOverlay(latLng, html, zIndex, onTap) {
        this.latLng = latLng;
        this.html = html;
        this.zIndex = zIndex || 900;
        this.onTap = onTap || null;
        this.div = null;
      }
      HtmlOverlay.prototype = new google.maps.OverlayView();
      HtmlOverlay.prototype.onAdd = function() {
        var self = this;
        var d = document.createElement('div');
        d.style.position = 'absolute';
        d.style.zIndex = String(this.zIndex);
        d.style.pointerEvents = this.onTap ? 'auto' : 'none';
        d.innerHTML = this.html;
        if (this.onTap) {
          d.addEventListener('click', function(ev) {
            if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
            self.onTap();
          });
        }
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

    function buildRoutePinHtml(labelText, color) {
      var disp = String(labelText || '').trim() || (color === '#2563EB' ? 'จุดรับ' : 'จุดส่ง');
      if (disp.length > 26) disp = disp.substring(0, 24) + '...';
      return '<div class="route-pin-wrap">' +
        '<svg class="route-pin-svg" width="30" height="38" viewBox="0 0 38 48" fill="none">' +
          '<path d="M19 2C9.61 2 2 9.61 2 19C2 31.25 19 46 19 46C19 46 36 31.25 36 19C36 9.61 28.39 2 19 2Z" fill="' + color + '" stroke="#FFFFFF" stroke-width="2.5"/>' +
          '<circle cx="19" cy="19" r="6" fill="#FFFFFF"/>' +
        '</svg>' +
        '<div class="callout-card">' +
          '<span class="callout-title">' + escapeHtml(disp) + '</span>' +
          '<span class="callout-chev">›</span>' +
        '</div>' +
      '</div>';
    }

    function clearPickerPois() {
      pickerPoiOverlays.forEach(function(o) { o.setMap(null); });
      pickerPoiOverlays = [];
    }

    function clearRouteVisuals() {
      routePolylines.forEach(function(p) { p.setMap(null); });
      routePolylines = [];
      if (pickupOverlay) { pickupOverlay.setMap(null); pickupOverlay = null; }
      if (destOverlay) { destOverlay.setMap(null); destOverlay = null; }
    }

    function renderLiveGpsDot() {
      if (!gmap || !HtmlOverlayCtor) return;
      if (viewMode !== 'picker') {
        if (liveGpsOverlay) { liveGpsOverlay.setMap(null); liveGpsOverlay = null; }
        return;
      }
      var pos = new google.maps.LatLng(realDeviceRider[0], realDeviceRider[1]);
      var html = '<div class="live-blue-gps-dot"><div class="live-blue-gps-halo"></div><div class="live-blue-gps-core"></div></div>';
      if (!liveGpsOverlay) {
        liveGpsOverlay = new HtmlOverlayCtor(pos, html, 700);
        liveGpsOverlay.setMap(gmap);
      } else {
        liveGpsOverlay.update(pos, html);
      }
    }

    function renderPickerPois(list) {
      clearPickerPois();
      if (!gmap || !HtmlOverlayCtor || viewMode !== 'picker') return;
      (list || []).slice(0, 4).forEach(function(item) {
        if (!item || !Number.isFinite(item.lat) || !Number.isFinite(item.lng)) return;
        var html = '<div class="picker-poi-chip">' +
          '<div class="picker-poi-dot"><div class="picker-poi-inner"></div></div>' +
          '<span class="picker-poi-label">' + escapeHtml(item.name) + '</span>' +
        '</div>';
        var ov = new HtmlOverlayCtor(
          new google.maps.LatLng(item.lat, item.lng),
          html,
          750,
          function() {
            if (gmap) gmap.panTo({ lat: item.lat, lng: item.lng });
          }
        );
        ov.setMap(gmap);
        pickerPoiOverlays.push(ov);
      });
    }

    function fitRouteBounds() {
      if (!gmap || !pickup || !dest || !window.google || !google.maps) return;
      try {
        var b = new google.maps.LatLngBounds();
        b.extend({ lat: pickup[0], lng: pickup[1] });
        b.extend({ lat: dest[0], lng: dest[1] });
        gmap.fitBounds(b, { top: 58, right: 44, bottom: 44, left: 44 });
      } catch(err) {}
    }

    function renderRouteVisuals(shouldFit) {
      clearRouteVisuals();
      if (!gmap || !HtmlOverlayCtor || viewMode !== 'route') return;

      var pPos = new google.maps.LatLng(pickup[0], pickup[1]);
      pickupOverlay = new HtmlOverlayCtor(
        pPos,
        buildRoutePinHtml(pickupLabel, '#2563EB'),
        820,
        function() { sendRideMsg({ type: 'DUMRI_MAP_PILL_TAP', target: 'pickup' }); }
      );
      pickupOverlay.setMap(gmap);

      if (dest) {
        var dPos = new google.maps.LatLng(dest[0], dest[1]);
        destOverlay = new HtmlOverlayCtor(
          dPos,
          buildRoutePinHtml(destLabel, '#EF4444'),
          860,
          function() { sendRideMsg({ type: 'DUMRI_MAP_PILL_TAP', target: 'destination' }); }
        );
        destOverlay.setMap(gmap);

        var osrmUrl = 'https://router.project-osrm.org/route/v1/driving/' +
          pickup[1] + ',' + pickup[0] + ';' + dest[1] + ',' + dest[0] +
          '?overview=full&geometries=geojson&alternatives=true';
        fetch(osrmUrl).then(function(r) { return r.json(); }).then(function(data) {
          if (viewMode !== 'route') return;
          routePolylines.forEach(function(p) { p.setMap(null); });
          routePolylines = [];
          if (!data || !data.routes || !data.routes.length) return;
          var shortest = data.routes[0];
          for (var i = 1; i < data.routes.length; i++) {
            if (data.routes[i].distance < shortest.distance) shortest = data.routes[i];
          }
          var path = shortest.geometry.coordinates.map(function(c) { return { lat: c[1], lng: c[0] }; });
          var distKm = Number((shortest.distance / 1000).toFixed(1));
          var durMin = Math.max(1, Math.ceil(shortest.duration / 60));

          routePolylines.push(new google.maps.Polyline({
            path: path, map: gmap, strokeColor: '#B45309', strokeOpacity: 0.88, strokeWeight: 8.5, zIndex: 10
          }));
          routePolylines.push(new google.maps.Polyline({
            path: path, map: gmap, strokeColor: '#FACC15', strokeOpacity: 1, strokeWeight: 5, zIndex: 11
          }));
          sendRideMsg({ type: 'DUMRI_OSRM_SHORTEST_ROUTE', distanceKm: distKm, durationMin: durMin });
          if (shouldFit) fitRouteBounds();
        }).catch(function() {
          if (shouldFit) fitRouteBounds();
        });
      }
    }

    function resolveCenterForPicker() {
      if (!gmap || viewMode !== 'picker') return;
      var c = gmap.getCenter();
      if (!c) return;
      var cLat = c.lat();
      var cLng = c.lng();
      var mySeq = ++pickerResolveSeq;

      var emitResult = function(name, sub, nearbyList) {
        if (mySeq !== pickerResolveSeq || viewMode !== 'picker') return;
        var distKm = Number((haversineMeters(realDeviceRider[0], realDeviceRider[1], cLat, cLng) / 1000).toFixed(1));
        var cleanNearby = (nearbyList || []).slice(0, 4).map(function(it) {
          return {
            name: it.name,
            sub: it.sub || '',
            lat: it.lat,
            lng: it.lng,
            distKm: Number((haversineMeters(realDeviceRider[0], realDeviceRider[1], it.lat, it.lng) / 1000).toFixed(1))
          };
        });
        renderPickerPois(cleanNearby);
        sendRideMsg({
          type: 'DUMRI_PICKER_RESOLVED',
          target: pickerTarget,
          lat: cLat,
          lng: cLng,
          name: name || formatCoords(cLat, cLng),
          sub: sub || 'แตะปุ่มด้านล่างเพื่อยืนยันหมุดนี้',
          distKm: distKm,
          nearby: cleanNearby
        });
      };

      var localNearby = [];
      (partnerShops || []).forEach(function(s) {
        if (!s || !Number.isFinite(s.lat) || !Number.isFinite(s.lng)) return;
        var d = haversineMeters(cLat, cLng, s.lat, s.lng);
        if (d <= 250) {
          localNearby.push({ name: s.name, sub: s.sub || 'ร้านค้า DUMRI', lat: s.lat, lng: s.lng, dist: d });
        }
      });
      localNearby.sort(function(a, b) { return a.dist - b.dist; });

      if (!placesService) {
        var topLocal = localNearby[0];
        emitResult(topLocal ? topLocal.name : formatCoords(cLat, cLng), topLocal ? topLocal.sub : formatCoords(cLat, cLng), localNearby);
        return;
      }

      placesService.nearbySearch(
        { location: new google.maps.LatLng(cLat, cLng), radius: 160 },
        function(results, status) {
          if (mySeq !== pickerResolveSeq || viewMode !== 'picker') return;
          var merged = localNearby.slice();
          if (status === google.maps.places.PlacesServiceStatus.OK && Array.isArray(results)) {
            results.forEach(function(p) {
              if (!p || !p.name || !p.geometry || !p.geometry.location) return;
              var types = p.types || [];
              if (types.indexOf('political') !== -1 || types.indexOf('locality') !== -1 || types.indexOf('sublocality') !== -1 || types.indexOf('route') !== -1 || types.indexOf('atm') !== -1) {
                return;
              }
              var pLat = p.geometry.location.lat();
              var pLng = p.geometry.location.lng();
              var pName = String(p.name).trim();
              var d = haversineMeters(cLat, cLng, pLat, pLng);
              if (d <= 220 && !merged.some(function(ex) { return ex.name === pName; })) {
                merged.push({ name: pName, sub: String(p.vicinity || ''), lat: pLat, lng: pLng, dist: d });
              }
            });
          }
          merged.sort(function(a, b) { return a.dist - b.dist; });
          var primary = merged[0];
          emitResult(
            primary ? primary.name : formatCoords(cLat, cLng),
            primary && primary.sub ? primary.sub : formatCoords(cLat, cLng),
            merged
          );
        }
      );
    }

    function applyViewMode(nextMode, nextTarget, centerLat, centerLng) {
      viewMode = nextMode === 'picker' ? 'picker' : 'route';
      if (nextTarget === 'pickup' || nextTarget === 'destination') {
        pickerTarget = nextTarget;
      }
      updateCenterPinVisual();
      if (viewMode === 'picker') {
        clearRouteVisuals();
        renderLiveGpsDot();
        if (gmap && Number.isFinite(centerLat) && Number.isFinite(centerLng)) {
          gmap.setCenter({ lat: centerLat, lng: centerLng });
          gmap.setZoom(17);
        }
        clearTimeout(pickerResolveTimer);
        pickerResolveTimer = setTimeout(resolveCenterForPicker, 180);
      } else {
        clearPickerPois();
        renderLiveGpsDot();
        renderRouteVisuals(true);
      }
    }

    function handleHostMessageData(d) {
      if (!d) return;
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch(e) { return; } }
      if (typeof d !== 'object') return;
      if (d.type === 'DUMRI_HOST_SET_VIEW_MODE') {
        applyViewMode(d.viewMode, d.target, Number(d.centerLat), Number(d.centerLng));
      } else if (d.type === 'DUMRI_HOST_PAN_PICKER' && gmap && Number.isFinite(Number(d.lat)) && Number.isFinite(Number(d.lng))) {
        gmap.panTo({ lat: Number(d.lat), lng: Number(d.lng) });
        if (gmap.getZoom() < 16) gmap.setZoom(17);
      } else if (d.type === 'DUMRI_HOST_FIT_ROUTE') {
        fitRouteBounds();
      } else if (d.type === 'DUMRI_HOST_RESIZE_MAP') {
        if (gmap && window.google && google.maps && google.maps.event) {
          google.maps.event.trigger(gmap, 'resize');
          if (viewMode === 'route' && pickup && dest) fitRouteBounds();
        }
      } else if (d.type === 'DUMRI_HOST_UPDATE_PICKUP' && typeof d.lat === 'number') {
        pickup = [d.lat, d.lng];
        if (d.label) pickupLabel = d.label;
        if (viewMode === 'route') renderRouteVisuals(Boolean(d.fitRoute));
      } else if (d.type === 'DUMRI_HOST_UPDATE_DEST' && typeof d.lat === 'number') {
        dest = [d.lat, d.lng];
        if (d.label) destLabel = d.label;
        if (viewMode === 'route') renderRouteVisuals(Boolean(d.fitRoute));
      } else if (d.type === 'DUMRI_HOST_UPDATE_SHOPS' && Array.isArray(d.shops)) {
        partnerShops = d.shops;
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
        clickableIcons: false,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
        zoomControl: false,
        gestureHandling: 'greedy'
      });
      placesService = new google.maps.places.PlacesService(gmap);

      var pinEl = document.getElementById('center-picker-pin');
      gmap.addListener('dragstart', function() {
        if (pinEl && viewMode === 'picker') pinEl.classList.add('dragging');
      });
      gmap.addListener('idle', function() {
        if (pinEl) pinEl.classList.remove('dragging');
        if (viewMode === 'picker') {
          clearTimeout(pickerResolveTimer);
          pickerResolveTimer = setTimeout(resolveCenterForPicker, 220);
        }
      });
      gmap.addListener('click', function(ev) {
        if (viewMode === 'picker' && ev && ev.latLng && gmap) {
          gmap.panTo(ev.latLng);
        }
      });

      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(function(pos) {
          var lat = pos.coords.latitude, lng = pos.coords.longitude;
          realDeviceRider = [lat, lng];
          renderLiveGpsDot();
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
