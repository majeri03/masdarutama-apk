/**
 * escapeHtml — dipindah dari invoicePdf.ts (round 2, APK-LOW-01).
 *
 * Alasan: invoicePdf menarik rantai import berat (api, store layout,
 * AsyncStorage) sehingga modul ringan seperti fleetMapHtml tidak bisa
 * memakai escape yang sama tanpa ikut menyeret dependensi native.
 * Fungsi ini murni — tidak ada dependensi — jadi tinggal di modul
 * sendiri. invoicePdf tetap me-re-export-nya supaya pemakai lama
 * (FleetTrackingScreen dkk.) tidak berubah.
 *
 * Aturan: teks dari database (nama toko/produk/pelanggan/sopir/plat)
 * tidak boleh ditempel mentah ke HTML — sama seperti web
 * (src/lib/utils/invoice-printer.ts).
 */
export const escapeHtml = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c]);
