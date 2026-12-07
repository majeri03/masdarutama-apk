/**
 * Satuan diskrit vs kontinu — APK-LOW-07 (audit 7 Des 2026).
 *
 * Barang satuan diskrit (sak, pcs, ...) tidak masuk akal dalam pecahan
 * (1,5 sak). Satuan kontinu (kg, liter, meter, ...) BOLEH pecahan.
 * Daftar ini sengaja sempit: satuan yang tidak dikenal / tidak ada
 * namanya dianggap AMBIGU dan DIBIARKAN lolos (fail-open) supaya tidak
 * ada barang sah yang tiba-tiba ditolak — server tetap penegak akhir.
 */

/** Nama satuan yang jelas-jelas diskrit (perbandingan case-insensitive). */
const DISCRETE_UNIT_NAMES = new Set([
  'sak',
  'pcs',
  'pc',
  'biji',
  'batang',
  'lembar',
  'dus',
  'karton',
  'box',
  'buah',
  'pack',
  'unit',
  'lusin',
  'rim',
]);

export function isDiscreteUnit(unitName?: string | null): boolean {
  if (!unitName) return false;
  return DISCRETE_UNIT_NAMES.has(unitName.trim().toLowerCase());
}

/** True bila qty pecahan untuk satuan diskrit — harus ditolak. */
export function isFractionalForDiscreteUnit(qty: number, unitName?: string | null): boolean {
  return isDiscreteUnit(unitName) && !Number.isInteger(qty);
}
