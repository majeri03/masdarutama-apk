/**
 * fleetMapHtml — HTML peta armada untuk WebView (FleetTrackingScreen).
 *
 * APK-LOW-01 (round 2): Leaflet JS/CSS di-inline dari leafletBundle.ts
 * (hasil generate scripts/bundle-leaflet.js) — tidak ada lagi muatan dari
 * CDN unpkg saat runtime. Tile peta tetap dari OpenStreetMap via HTTPS
 * (itu data peta, bukan kode).
 * APK-SEC-04 (round 1): field teks kendaraan di-escape + JSON di-escape
 * `<` menjadi `\u003c` supaya nilai berisi `</script>` tidak memutus blok.
 */
import { escapeHtml } from './escapeHtml';
import { LEAFLET_CSS, LEAFLET_JS } from './leafletBundle';

export interface FleetVehicleLike {
  id: string;
  plateNumber: string;
  vehicleType: string;
  brand?: string;
  year?: number;
  driverName: string;
  driverPhone?: string;
  driverUserId?: string | null;
  coDriverUserId?: string | null;
  status: 'ACTIVE' | 'IDLE' | 'MAINTENANCE' | 'OFF';
  lastLocation?: {
    latitude: number;
    longitude: number;
    address?: string;
    updatedAt: string;
  };
  registeredAt: string;
}

export const buildMapHtml = (vehicles: FleetVehicleLike[], centerLat = -5.134, centerLng = 119.412) => {
  // APK-SEC-04 (audit 7 Des 2026): JANGAN sisipkan data kendaraan mentah
  // ke <script>. (1) Semua field teks di-escape dulu (nama sopir / plat /
  // merek / alamat datang dari input manusia dan dirangkai ke innerHTML
  // popup Leaflet). (2) JSON hasil stringify di-escape `<` menjadi
  // `\u003c` supaya nilai berisi `</script>` tidak bisa memutus blok
  // script. Angka (lat/lng) tidak perlu di-escape.
  const safeVehicles = vehicles.map((v) => ({
    ...v,
    plateNumber: escapeHtml(v.plateNumber),
    vehicleType: escapeHtml(v.vehicleType),
    brand: v.brand ? escapeHtml(v.brand) : v.brand,
    driverName: escapeHtml(v.driverName),
    driverPhone: v.driverPhone ? escapeHtml(v.driverPhone) : v.driverPhone,
    lastLocation: v.lastLocation
      ? { ...v.lastLocation, address: v.lastLocation.address ? escapeHtml(v.lastLocation.address) : v.lastLocation.address }
      : v.lastLocation,
  }));
  const vehiclesJson = JSON.stringify(safeVehicles).replace(/</g, '\\u003c');
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no" />
  <style>${LEAFLET_CSS}</style>
  <script>${LEAFLET_JS}</script>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, sans-serif; }
    #map { width: 100vw; height: 100vh; background: #E8F4FD; }
    .custom-marker {
      background: #2563EB;
      border: 3px solid white;
      border-radius: 50%;
      box-shadow: 0 2px 8px rgba(0,0,0,0.3);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      color: white;
      font-weight: bold;
    }
    .marker-active { background: #059669; }
    .marker-idle { background: #D97706; }
    .marker-maintenance { background: #2563EB; }
    .marker-off { background: #6B7280; }
    .leaflet-popup-content-wrapper {
      border-radius: 12px;
      box-shadow: 0 4px 20px rgba(0,0,0,0.15);
    }
    .popup-title { font-weight: 700; font-size: 14px; color: #111827; margin-bottom: 4px; }
    .popup-driver { font-size: 12px; color: #374151; margin-bottom: 2px; }
    .popup-status { font-size: 11px; color: #6B7280; }
    .popup-time { font-size: 10px; color: #9CA3AF; margin-top: 4px; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    var map = L.map('map', {
      center: [${centerLat}, ${centerLng}],
      zoom: 12,
      zoomControl: true,
    });

    var tileErrors = 0;
    var tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
      maxZoom: 19,
    });
    tileLayer.addTo(map);
    // Ronde 3 (D-25): tile gagal (offline / server tile mati) dulu
    // diam — peta abu-abu tanpa penjelasan. Setelah 3 tile gagal,
    // tampilkan pesan di dalam peta.
    tileLayer.on('tileerror', function() {
      tileErrors++;
      if (tileErrors === 3) {
        var el = document.createElement('div');
        el.style.cssText = 'position:absolute;top:12px;left:50%;transform:translateX(-50%);z-index:1000;background:#FEF2F2;color:#991B1B;border:1px solid #FECACA;padding:8px 12px;border-radius:8px;font:12px system-ui;box-shadow:0 2px 8px rgba(0,0,0,.15);';
        el.textContent = 'Tile peta gagal dimuat — periksa koneksi internet.';
        document.body.appendChild(el);
      }
    });

    var vehicles = ${vehiclesJson};
    var markers = {};

    function getStatusColor(status) {
      var colors = { ACTIVE: '#059669', IDLE: '#D97706', MAINTENANCE: '#2563EB', OFF: '#6B7280' };
      return colors[status] || '#6B7280';
    }

    vehicles.forEach(function(v) {
      if (!v.lastLocation) return;
      var lat = v.lastLocation.latitude;
      var lng = v.lastLocation.longitude;
      var color = getStatusColor(v.status);

      var icon = L.divIcon({
        className: '',
        html: '<div style="width:36px;height:36px;background:' + color + ';border:3px solid white;border-radius:50%;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,0.3);"><span style="color:white;font-size:9px;font-weight:bold;text-align:center;line-height:1.1;">' + (v.plateNumber || 'N/A') + '</span></div>',
        iconSize: [36, 36],
        iconAnchor: [18, 18],
        popupAnchor: [0, -20],
      });

      var popupTime = '';
      if (v.lastLocation.updatedAt) {
        var d = new Date(v.lastLocation.updatedAt);
        popupTime = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      }

      var popup = '<div style="min-width:160px;padding:4px;">' +
        '<div class="popup-title">🚗 ' + v.plateNumber + '</div>' +
        '<div class="popup-driver">👤 ' + v.driverName + '</div>' +
        '<div class="popup-status">🏷️ ' + v.vehicleType + (v.brand ? ' • ' + v.brand : '') + '</div>' +
        (v.lastLocation.address ? '<div class="popup-status">📍 ' + v.lastLocation.address + '</div>' : '') +
        (popupTime ? '<div class="popup-time">⏱️ Update: ' + popupTime + '</div>' : '') +
        '</div>';

      var marker = L.marker([lat, lng], { icon: icon })
        .addTo(map)
        .bindPopup(popup, { maxWidth: 220 });

      markers[v.id] = marker;
    });

    // Fit map to markers if any
    var validVehicles = vehicles.filter(function(v) { return v.lastLocation; });
    if (validVehicles.length > 0) {
      var bounds = validVehicles.map(function(v) {
        return [v.lastLocation.latitude, v.lastLocation.longitude];
      });
      if (bounds.length === 1) {
        map.setView(bounds[0], 14);
      } else {
        map.fitBounds(bounds, { padding: [30, 30] });
      }
    }

    // Listen for updates from React Native
    window.updateVehicleLocation = function(vehicleId, lat, lng) {
      if (markers[vehicleId]) {
        markers[vehicleId].setLatLng([lat, lng]);
      }
    };
  </script>
</body>
</html>
`;
};
