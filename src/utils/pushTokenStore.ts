/**
 * pushTokenStore — APK-LOW-02 (round 2).
 *
 * Token push Expo adalah kredensial perangkat: siapa pun yang memegangnya
 * bisa mendaftarkan perangkat ini untuk menerima push atas nama akun.
 * Sebelumnya token disimpan plaintext di AsyncStorage (tidak terenkripsi)
 * — sekarang di SecureStore (Keychain iOS / Keystore Android).
 *
 * Migrasi satu kali: bila SecureStore kosong tapi AsyncStorage lama masih
 * menyimpan token, token dipindah lalu kunci lama dihapus. Sesudah itu
 * kunci lama tidak pernah ditulis lagi.
 *
 * Metadata sinkronisasi (kapan terakhir sync, berhasil/tidak) TETAP di
 * AsyncStorage — itu bukan kredensial — tapi TANPA field token (dulu
 * sync record ikut menyimpan token lengkap). Perbandingan "sudah sync"
 * dilakukan terhadap token dari SecureStore.
 *
 * Token TIDAK PERNAH di-log (bahkan prefix-nya) — lihat pemakaian di
 * usePushNotifications.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

export const PUSH_TOKEN_KEY = 'masdar_expo_push_token';
const LEGACY_PUSH_TOKEN_KEY = 'masdar_expo_push_token'; // kunci AsyncStorage lama (nama sama, store beda)
const PUSH_TOKEN_SYNC_KEY = 'masdar_push_token_sync';

export interface PushTokenSyncState {
  syncedAt?: number;
  lastAttemptAt?: number;
  ok?: boolean;
}

export async function getPushToken(): Promise<string | undefined> {
  try {
    const fromSecure = await SecureStore.getItemAsync(PUSH_TOKEN_KEY);
    if (fromSecure) return fromSecure;
  } catch {
    // SecureStore gagal dibaca (mis. perangkat tanpa kunci) — lanjut ke migrasi.
  }
  // Migrasi satu kali dari penyimpanan lama.
  try {
    const legacy = await AsyncStorage.getItem(LEGACY_PUSH_TOKEN_KEY);
    if (!legacy) return undefined;
    await savePushToken(legacy);
    await AsyncStorage.removeItem(LEGACY_PUSH_TOKEN_KEY).catch(() => {});
    return legacy;
  } catch {
    return undefined;
  }
}

export async function savePushToken(token: string): Promise<void> {
  await SecureStore.setItemAsync(PUSH_TOKEN_KEY, token);
}

export async function clearPushToken(): Promise<void> {
  await SecureStore.deleteItemAsync(PUSH_TOKEN_KEY).catch(() => {});
  // Bersihkan sisa lama bila migrasi belum sempat jalan.
  await AsyncStorage.removeItem(LEGACY_PUSH_TOKEN_KEY).catch(() => {});
}

export async function readPushTokenSync(): Promise<PushTokenSyncState> {
  try {
    const raw = await AsyncStorage.getItem(PUSH_TOKEN_SYNC_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PushTokenSyncState & { token?: string };
    // Bentuk lama menyimpan token di sini — jangan kembalikan / pakai.
    delete parsed.token;
    return parsed;
  } catch {
    return {};
  }
}

export async function writePushTokenSync(patch: PushTokenSyncState): Promise<void> {
  try {
    const prev = await readPushTokenSync();
    await AsyncStorage.setItem(PUSH_TOKEN_SYNC_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {
    // Metadata diagnostik — gagal tulis tidak boleh menggagalkan sync.
  }
}

/** Ronde 3 (S-L03): hapus metadata sync token saat logout — metadata
    pemilik lama tidak boleh tertinggal untuk pengguna berikutnya. */
export async function clearPushTokenSync(): Promise<void> {
  try {
    await AsyncStorage.removeItem(PUSH_TOKEN_SYNC_KEY);
  } catch {
    // Metadata diagnostik — gagal hapus tidak boleh menggagalkan logout.
  }
}
