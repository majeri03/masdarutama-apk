/**
 * bundle-leaflet.js — APK-LOW-01 (round 2).
 *
 * Membaca leaflet.js / leaflet.css dari node_modules (versi yang
 * ter-pin di package.json) dan menulisnya sebagai string di
 * src/utils/leafletBundle.ts, supaya peta armada tidak lagi memuat
 * Leaflet dari CDN unpkg saat runtime.
 *
 * Jalankan ulang sesudah `npm install leaflet@<versi-baru>`:
 *   node scripts/bundle-leaflet.js
 *
 * File hasil generate JANGAN diedit manual — edit script ini / upgrade
 * paketnya, lalu jalankan ulang script.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'leaflet', 'package.json'), 'utf8'));
const jsPath = path.join(root, 'node_modules', 'leaflet', 'dist', 'leaflet.js');
const cssPath = path.join(root, 'node_modules', 'leaflet', 'dist', 'leaflet.css');

const js = fs.readFileSync(jsPath, 'utf8');
const css = fs.readFileSync(cssPath, 'utf8');

// Pengaman: kode yang di-inline ke dalam <script> tidak boleh mengandung
// penutup script — kalau ada, generate gagal daripada menghasilkan HTML rusak.
if (js.includes('</script') || css.includes('</script')) {
  throw new Error('leaflet dist mengandung "</script" — tidak aman di-inline ke HTML.');
}

const out = `/**
 * GENERATED — jangan edit manual. Dibuat oleh scripts/bundle-leaflet.js
 * dari leaflet@${pkg.version} (node_modules/leaflet/dist).
 * Jalankan ulang: node scripts/bundle-leaflet.js
 *
 * Dipakai FleetTrackingScreen supaya peta tidak memuat Leaflet dari CDN
 * (APK-LOW-01): JS/CSS di-inline ke HTML WebView, peta tetap jalan
 * offline-first (tile OSM tetap butuh internet, itu data peta — bukan kode).
 * Catatan: leaflet.css merujuk images/layers*.png & marker-icon.png —
 * tidak dipakai di sini (semua marker memakai divIcon, tidak ada layers
 * control), jadi referensi itu sengaja tidak di-bundle.
 */
export const LEAFLET_VERSION = ${JSON.stringify(pkg.version)};
export const LEAFLET_JS = ${JSON.stringify(js)};
export const LEAFLET_CSS = ${JSON.stringify(css)};
`;

fs.writeFileSync(path.join(root, 'src', 'utils', 'leafletBundle.ts'), out);
console.log(`leafletBundle.ts ditulis dari leaflet@${pkg.version} (js ${js.length} byte, css ${css.length} byte).`);
