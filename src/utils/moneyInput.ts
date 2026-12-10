/**
 * Parser input uang & kuantitas — Ronde 3 (LOG-C, M-02, M-13, M-15, F-01, F-13).
 *
 * Masalah yang diperbaiki: `Number("100.000")` = 100 (titik dianggap
 * desimal, bukan pemisah ribuan) dan `Number("100,000")` = NaN — kasir
 * mengetik "100.000" untuk Rp 100 ribu, aplikasi mencatat Rp 100.
 * `parseInt` juga memotong diam-diam ("2.9" -> 2, "10abc" -> 10) dan
 * membuang titik ("1.5" -> 15 di qty POS).
 *
 * Aturan id-ID yang dipakai di sini:
 * - Titik/koma sebagai pemisah ribuan (kelompok 3 digit) dibuang:
 *   "100.000" -> 100000, "100,000" -> 100000, "1.500" -> 1500.
 * - Koma/titik desimal (bukan kelompok 3 digit) dibaca sebagai desimal:
 *   "2,5" -> 2.5, "1.5" -> 1.5.
 * - Huruf/simbol lain -> null (ditolak, bukan ditebak).
 * - Rupiah harus bilangan bulat >= 0; pecahan ditolak (null).
 * - Kuantitas boleh pecahan (penolakan pecahan untuk satuan diskrit
 *   tetap urusan `isFractionalForDiscreteUnit` di units.ts).
 */

/** Parse angka gaya id-ID; null bila bukan angka. */
export function parseIdNumber(text: string | null | undefined): number | null {
  if (text == null) return null;
  const s = String(text).trim().replace(/\s/g, '');
  if (s === '') return null;
  if (!/^[+-]?[\d.,]+$/.test(s)) return null;
  const unsigned = s.replace(/^[+-]/, '');
  // Pemisah ribuan: 1-3 digit diikuti kelompok tepat 3 digit.
  const thousand = /^\d{1,3}([.,]\d{3})+$/;
  let normalized: string;
  if (thousand.test(unsigned)) {
    normalized = s.replace(/[.,]/g, '');
  } else {
    normalized = s.replace(/,/g, '.');
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parse teks input uang (Rupiah) jadi bilangan bulat >= 0, atau null
 * bila tidak valid. "100.000" -> 100000; "abc" -> null; "-5000" -> null;
 * "12,5" -> null (pecahan Rupiah ditolak).
 */
export function parseRupiah(text: string | null | undefined): number | null {
  const n = parseIdNumber(text);
  if (n === null || n < 0 || !Number.isInteger(n)) return null;
  return n;
}

/**
 * Parse teks input kuantitas jadi bilangan >= 0, atau null bila tidak
 * valid. "1,5" -> 1.5; "1.500" -> 1500; "abc" -> null; "-2" -> null.
 */
export function parseQuantity(text: string | null | undefined): number | null {
  const n = parseIdNumber(text);
  if (n === null || n < 0) return null;
  return n;
}

/**
 * Bulatkan ke Rupiah bulat. Server membulatkan diskon/pajak/grand total
 * (M-13); klien harus menampilkan angka yang sama dengan yang tersimpan.
 */
export function roundRupiah(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n);
}
