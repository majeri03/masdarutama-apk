/**
 * Gabung daftar halaman (pagination) tanpa duplikat — ronde 3 (F-21).
 *
 * Masalah: semua layar yang memuat halaman berikut memakai
 * `setX((prev) => [...prev, ...fresh])` tanpa dedupe. Bila halaman yang
 * sama termuat dua kali (mis. `onEndReached` terpicu ganda, atau refresh
 * berkejaran dengan load-more), baris yang sama muncul dua kali di
 * daftar — pengguna bisa mengira ada dua transaksi/produk yang sama.
 *
 * `mergeUniqueById` menjaga urutan halaman (item lama dulu, lalu item
 * baru yang belum ada) dan membuang item yang `id`-nya sudah ada.
 * Item tanpa `id` tetap ditambahkan (tidak bisa didedupe).
 */

export function mergeUniqueById<T extends { id?: string | number }>(
  prev: T[],
  fresh: T[],
): T[] {
  if (fresh.length === 0) return prev;
  if (prev.length === 0) return [...fresh];
  const seen = new Set(prev.map((item) => item.id));
  const merged = [...prev];
  for (const item of fresh) {
    if (item.id === undefined || item.id === null || !seen.has(item.id)) {
      merged.push(item);
      if (item.id !== undefined && item.id !== null) seen.add(item.id);
    }
  }
  return merged;
}
