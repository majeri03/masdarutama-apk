/**
 * Idempotency — APK-LOG-01 (audit 7 Des 2026).
 *
 * Masalah: checkout POS / bayar utang / opname stok tidak punya kunci
 * idempotency; duplikasi hanya dicegah tombol loading. Retry setelah
 * timeout (atau ketuk ulang) bisa mencatat transaksi kedua.
 *
 * Yang dilakukan di sisi klien:
 * 1. Setiap "niat" transaksi mendapat satu kunci (uuid) yang dipakai
 *    ulang selama retry atas niat yang sama — kunci baru hanya dibuat
 *    untuk transaksi baru (pemanggil membersihkannya setelah sukses).
 * 2. Kunci dikirim sebagai header `Idempotency-Key` (konvensi yang
 *    dipakai lib bot-idempotency di backend) DAN di badan payload.
 * 3. Respons sukses diingat per kunci di memori: bila pemanggil yang
 *    sama mengirim ulang kunci yang sudah sukses (mis. respons pertama
 *    hilang di jaringan), kembalikan hasil tersimpan tanpa request
 *    jaringan kedua.
 *
 * BATASAN (dicatat di fix-log): server web SAAT INI mengabaikan kunci
 * ini untuk route /api/sales, /api/debts/payments, /api/stocks —
 * createSaleSchema (zod non-strict) membuang field tak dikenal, dan
 * lib idempotency backend hanya dipakai route /api/bot/*. Dedupe
 * server tetap Open sampai backend membaca header ini di ketiga route
 * tersebut. Pengiriman header/body ini tidak merusak apa pun (field
 * tak dikenal dibuang server, bukan ditolak — diverifikasi dari kode
 * web 7 Des 2026).
 */

const completed = new Map<string, unknown>();
const MAX_COMPLETED = 50;

export function generateIdempotencyKey(): string {
  // expo-crypto tidak dipakai supaya tidak menambah dependensi hanya
  // untuk satu kunci; randomUUID tersedia di Hermes modern, fallback
  // ke gabungan waktu + random yang cukup untuk dedupe klien.
  const c = (globalThis as any).crypto;
  if (c && typeof c.randomUUID === 'function') {
    return c.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getCompletedResponse<T>(key: string): T | undefined {
  return completed.get(key) as T | undefined;
}

export function rememberCompletedResponse<T>(key: string, response: T): void {
  if (completed.size >= MAX_COMPLETED) {
    const first = completed.keys().next().value;
    if (first) completed.delete(first);
  }
  completed.set(key, response);
}
