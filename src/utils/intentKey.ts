/**
 * Kunci niat transaksi yang PERSISTEN — Ronde 3 (LOG-B, M-03, M-04, F-12).
 *
 * Masalah yang diperbaiki:
 * 1. Kunci idempotency sebelumnya hanya hidup di `useRef` + Map memori.
 *    App ditutup/crash sesudah server mencatat transaksi tapi sebelum
 *    respons sampai -> retry memakai kunci BARU -> server mencatat
 *    transaksi kedua (stok terpotong 2x). Sekarang kunci disimpan di
 *    AsyncStorage per "scope" (satu niat aktif per alur) dan hanya
 *    dihapus sesudah sukses terkonfirmasi — retry sesudah restart
 *    memakai kunci yang sama dan server me-replay respons aslinya.
 * 2. Kunci dipakai ulang walau isi berubah -> server menolak 409 dan
 *    kasir macet tanpa jalan keluar. Sekarang tiap niat membawa
 *    fingerprint isi: bila isi berubah, dibuat kunci baru.
 * 3. `paymentDate: new Date().toISOString()` yang dibuat tiap percobaan
 *    membuat hash payload selalu beda -> retry bayar utang SELALU 409.
 *    Sekarang nilai sekali-pakai seperti tanggal bayar disimpan di
 *    `extra` niat dan dipakai ulang selama fingerprint sama.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { generateIdempotencyKey } from './idempotency';

const PREFIX = 'intent-key-v1:';

export interface IntentRecord {
  key: string;
  fingerprint: string;
  extra?: Record<string, string>;
}

function storageKey(scope: string): string {
  return `${PREFIX}${scope}`;
}

/** JSON stabil: kunci objek diurutkan supaya isi yang sama -> string sama. */
export function stableFingerprint(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const s = JSON.stringify(value);
    return s === undefined ? 'null' : s;
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableFingerprint).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableFingerprint(obj[k])}`)
    .join(',')}}`;
}

export async function getIntent(scope: string): Promise<IntentRecord | null> {
  try {
    const raw = await AsyncStorage.getItem(storageKey(scope));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as IntentRecord;
    if (!parsed || typeof parsed.key !== 'string' || typeof parsed.fingerprint !== 'string') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Ambil niat tersimpan bila fingerprint sama (retry niat yang sama);
 * bila isi berubah atau belum ada, buat kunci baru dan simpan.
 * `extra` (mis. paymentDate) hanya dipakai saat membuat niat baru —
 * niat lama yang dipakai ulang membawa `extra`-nya sendiri.
 */
export async function getOrCreateIntent(
  scope: string,
  fingerprint: string,
  extra?: Record<string, string>,
): Promise<IntentRecord> {
  const prev = await getIntent(scope);
  if (prev && prev.fingerprint === fingerprint) return prev;
  const record: IntentRecord = {
    key: generateIdempotencyKey(),
    fingerprint,
    ...(extra ? { extra } : {}),
  };
  try {
    await AsyncStorage.setItem(storageKey(scope), JSON.stringify(record));
  } catch {
    // Storage gagal: kunci tetap dipakai untuk percobaan ini (dedupe
    // server tetap jalan selama app hidup); kegagalan dicatat diam-diam
    // supaya tidak memblokir transaksi.
  }
  return record;
}

/** Hapus niat — hanya dipanggil sesudah sukses terkonfirmasi. */
export async function clearIntent(scope: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(storageKey(scope));
  } catch {
    // Abaikan — niat basi akan ditimpa oleh niat berikutnya.
  }
}

// Ronde 3 (Phase 4f): semua scope niat yang dipakai aplikasi — hapus
// SEMUA saat logout. Niat berisi fingerprint transaksi pemilik lama;
// bila tertinggal, pengguna berikutnya yang mengirim isi sama persis
// akan memakai kunci idempotency yang sama dan server me-replay
// transaksi pemilik lama sebagai miliknya.
export const INTENT_SCOPES = ['checkout', 'debt-pay', 'opname', 'purchase'] as const;

export async function clearAllIntents(): Promise<void> {
  await Promise.all(INTENT_SCOPES.map((scope) => clearIntent(scope)));
}
