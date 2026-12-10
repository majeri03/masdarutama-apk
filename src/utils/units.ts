/**
 * Satuan diskrit vs kontinu — APK-LOW-07 (audit 7 Des 2026).
 *
 * KOREKSI ronde 3: server menolak SEMUA qty pecahan (zod int), jadi
 * "kg/liter boleh pecahan" di sini SUDAH TIDAK BERLAKU untuk pengiriman
 * ke server — pemanggil (POS, opname, PO) sekarang menolak semua qty
 * pecahan dengan pesan jelas, bukan mengandalkan fail-open di sini.
 * Fungsi di bawah tetap benar untuk kontraktnya sendiri (mendeteksi
 * pecahan pada satuan diskrit) dan dipakai test; jangan dipakai lagi
 * sebagai satu-satunya penjaga qty.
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
