/**
 * Unit test — src/utils/fleetMapHtml.ts (APK-LOW-01 round 2 + SEC-04 round 1).
 * HTML peta tidak boleh memuat kode dari CDN; data kendaraan tetap ter-escape.
 */
import { buildMapHtml, type FleetVehicleLike } from '../fleetMapHtml';

function makeVehicle(overrides: Partial<FleetVehicleLike> = {}): FleetVehicleLike {
  return {
    id: 'veh-1',
    plateNumber: 'DD 1234 AB',
    vehicleType: 'TRUCK',
    brand: 'Hino',
    driverName: 'Budi Santoso',
    driverPhone: '081234567890',
    status: 'ACTIVE',
    lastLocation: {
      latitude: -5.14,
      longitude: 119.42,
      address: 'Jl. Poros Maros',
      updatedAt: '2026-12-07T10:00:00.000Z',
    },
    registeredAt: '2026-01-01',
    ...overrides,
  };
}

describe('buildMapHtml — tanpa CDN (APK-LOW-01)', () => {
  it('tidak mengandung URL unpkg atau tag script/link remote apa pun', () => {
    const html = buildMapHtml([makeVehicle()]);
    expect(html).not.toContain('unpkg.com');
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href="https?:/i);
    // Tidak ada pemuatan remote lain: satu-satunya URL luar adalah tile
    // OSM via HTTPS (data peta). 'http://' polos hanya muncul sebagai
    // namespace XML di dalam kode Leaflet yang di-inline (w3.org) — itu
    // string, bukan fetch — jadi tidak dicek mentah di sini.
  });

  it('tetap memuat kode Leaflet (di-inline, bukan dari CDN)', () => {
    const html = buildMapHtml([makeVehicle()]);
    expect(html).toContain('L.map(');
    expect(html).toContain('leaflet');
    expect(html).toContain('tile.openstreetmap.org');
  });

  it('data kendaraan tetap ada di JSON yang disisipkan', () => {
    const html = buildMapHtml([makeVehicle()]);
    expect(html).toContain('DD 1234 AB');
    expect(html).toContain('Budi Santoso');
    expect(html).toContain('-5.14');
  });
});

describe('buildMapHtml — escaping (APK-SEC-04)', () => {
  it('nilai berisi </script> tidak bisa memutus blok script', () => {
    const html = buildMapHtml([
      makeVehicle({ driverName: '</script><script>alert(1)</script>' }),
    ]);
    // Payload mentah tidak muncul harfiah di mana pun.
    expect(html).not.toContain('</script><script>alert(1)');
    expect(html).not.toContain('<script>alert(1)');
    // Yang muncul hanya bentuk ter-escape (lapis 1: escapeHtml). Lapis 2
    // (JSON '<' -> \u003c) adalah defense-in-depth untuk field yang
    // kelak tidak lewat escapeHtml.
    expect(html).toContain('&lt;/script&gt;');
    // Jumlah penutup </script> tetap sama dengan template tanpa data
    // jahat: leaflet inline + blok logika = 2.
    expect((html.match(/<\/script>/g) ?? []).length).toBe(2);
  });

  it('field teks di-escape ke entitas HTML di popup', () => {
    const html = buildMapHtml([
      makeVehicle({ plateNumber: '<b>DD</b>', brand: 'A & B' }),
    ]);
    expect(html).toContain('&lt;b&gt;DD&lt;/b&gt;');
    expect(html).toContain('A &amp; B');
  });

  it('kendaraan tanpa lastLocation tidak membuat marker tapi tetap valid', () => {
    const html = buildMapHtml([makeVehicle({ lastLocation: undefined })]);
    expect(html).toContain('L.map(');
    expect(html).toContain('DD 1234 AB');
  });
});
