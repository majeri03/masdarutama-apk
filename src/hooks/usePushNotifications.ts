import { useState, useEffect, useRef } from 'react';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { AppState, Platform } from 'react-native';
import api from '../services/api';
import { useNotificationCenterStore } from '../stores/notificationCenter.store';
import { useAuthStore } from '../stores/auth.store';
import { navigationRef } from '../utils/navigation';
import {
  normalizeNotificationData,
  deriveDedupKey,
  humanizeNotificationBody,
} from '../utils/notificationText';
import {
  getPushToken,
  savePushToken,
  clearPushToken,
  readPushTokenSync,
  writePushTokenSync,
  clearPushTokenSync,
} from '../utils/pushTokenStore';


// ── Pastikan channel Android sudah dibuat sebelum menjadwalkan ────────────
// FIX (Nov 2026): channel sebelumnya dibuat dengan promise mengambang tanpa
// await di level modul, jadi notifikasi pertama bisa dijadwalkan sebelum
// channel-nya selesai dibuat. Sekarang setiap penjadwalan menunggu channel.
// SATU channel suara khas (Nov 2026): dulu ada 5 channel, hanya
// masdar_channel_v2 yang bersuara khas — dan itu pun hanya dipakai tombol Tes.
// Semua notifikasi nyata (orders/deliveries/finance) memakai channel lain
// dengan suara 'default'. Sekarang semua lewat masdar_channel_v3.
// Channel Android TIDAK BISA diubah suaranya setelah dibuat, makanya ID-nya
// dinaikkan v2 -> v3 (channel lama dihapus saat startup, lihat bawah).
export const NOTIF_CHANNEL_ID = 'masdar_channel_v3';
const LEGACY_CHANNEL_IDS = ['masdar_channel_v2', 'default', 'orders', 'deliveries', 'finance'];
const CHANNEL_CONFIGS: Record<string, { name: string; description: string; sound: string }> = {
  masdar_channel_v3: { name: 'TB Masdar Utama (Suara Khas)', description: 'Notifikasi utama sistem dengan suara khas Masdar Utama', sound: 'masdar_utama.mp3' },
};

async function ensureNotificationChannel(channelId: string): Promise<void> {
  if (Platform.OS !== 'android') return;
  // Paksa ke channel suara khas — ID lama (orders/deliveries/...) diarahkan ke v3.
  channelId = NOTIF_CHANNEL_ID;
  const cfg = CHANNEL_CONFIGS[channelId] ?? { name: 'TB Masdar Utama (Suara Khas)', description: 'Notifikasi utama sistem dengan suara khas Masdar Utama', sound: 'masdar_utama.mp3' };
  try {
    await Notifications.setNotificationChannelAsync(channelId, {
      name: cfg.name,
      description: cfg.description,
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#7F1D1D',  // WS-9: merah merek, dulu biru
      enableVibrate: true,
      showBadge: true,
      sound: cfg.sound,
    });
  } catch (e) {
    console.warn('[PushNotif] Gagal membuat channel:', channelId, e);
  }
}

// ── Kirim notifikasi lokal native (muncul di system tray saat app foreground/background) ─
export async function scheduleLocalNotification(
  title: string,
  body: string,
  data?: Record<string, unknown>,
  channelId = NOTIF_CHANNEL_ID,
) {
  if (!title || !body || title.trim() === '' || body.trim() === '') return;
  try {
    // Semua notifikasi lokal lewat channel suara khas v3.
    channelId = NOTIF_CHANNEL_ID;
    await ensureNotificationChannel(channelId);
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        data: data ?? {},
        sound: 'masdar_utama.mp3',
        ...(Platform.OS === 'android' ? { channelId } : {}),
      },
      trigger: null, // tampil langsung
    });
  } catch (e) {
    console.warn('[PushNotif] Gagal jadwalkan notif lokal:', e);
  }
}

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const { title, body } = notification.request.content;
    // Jangan tampilkan notifikasi kosong
    if (!title || !body || title.trim() === '' || body.trim() === '') {
      return {
        shouldShowAlert: false,
        shouldPlaySound: false,
        shouldSetBadge: false,
        shouldShowBanner: false,
        shouldShowList: false,
      };
    }
    return {
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
      shouldShowBanner: true,
      shouldShowList: true,
    };
  },
});



if (Platform.OS === 'android') {
  // Hapus channel lama (suaranya sudah terlanjur 'default' dan tidak bisa
  // diubah) lalu buat SATU channel suara khas v3.
  for (const legacyId of LEGACY_CHANNEL_IDS) {
    Notifications.deleteNotificationChannelAsync(legacyId).catch(() => {});
  }
  Notifications.setNotificationChannelAsync(NOTIF_CHANNEL_ID, {
    name: 'TB Masdar Utama (Suara Khas)',
    description: 'Notifikasi utama sistem dengan suara khas Masdar Utama',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#7F1D1D',  // WS-9: merah merek, dulu biru
    enableVibrate: true,
    showBadge: true,
    sound: 'masdar_utama.mp3',
  }).catch(() => {});
}

/**
 * Peta nama screen di notifikasi → rute navigasi yang BENAR.
 *
 * ATURAN:
 * - Screen di dalam Tab (Main) butuh navigate('Main', { screen: 'NamaTab' })
 * - Screen di Stack langsung butuh navigate('NamaStack')
 *
 * Jika salah di sini → notifikasi tap membuka layar kosong atau tidak jalan.
 */
const SCREEN_ROUTES: Record<
  string,
  | { type: 'tab'; tabName: string }
  | { type: 'stack'; stackName: string }
> = {
  Debt: { type: 'stack', stackName: 'Debt' },
  Purchase: { type: 'stack', stackName: 'Purchase' },
  Delivery: { type: 'stack', stackName: 'Delivery' },
  Customers: { type: 'stack', stackName: 'Customers' },
  NotificationCenter: { type: 'stack', stackName: 'NotificationCenter' },
  StockOpname: { type: 'stack', stackName: 'StockOpname' },
  DeviceSettings: { type: 'stack', stackName: 'DeviceSettings' },
  FleetTracking: { type: 'stack', stackName: 'FleetTracking' },
  AppUpdate: { type: 'stack', stackName: 'AppUpdate' },
  StorageManager: { type: 'stack', stackName: 'StorageManager' },
  EditTransaction: { type: 'stack', stackName: 'EditTransaction' },
  InvoiceLayout: { type: 'stack', stackName: 'InvoiceLayout' },

  Dashboard: { type: 'tab', tabName: 'Dashboard' },
  POS: { type: 'tab', tabName: 'POS' },
  Products: { type: 'tab', tabName: 'Products' },
  History: { type: 'tab', tabName: 'History' },
  Reports: { type: 'tab', tabName: 'Reports' },
  Settings: { type: 'tab', tabName: 'Settings' },

  orders: { type: 'tab', tabName: 'History' },
  deliveries: { type: 'stack', stackName: 'Delivery' },
  delivery: { type: 'stack', stackName: 'Delivery' },
  finance: { type: 'stack', stackName: 'Debt' },
  stock: { type: 'tab', tabName: 'Products' },
  purchase: { type: 'stack', stackName: 'Purchase' },
  customers: { type: 'stack', stackName: 'Customers' },
};

/**
 * Navigasi cerdas berdasarkan nama screen yang dikirim di payload notifikasi.
 * Menangani perbedaan antara Tab screen dan Stack screen secara otomatis.
 */
export const navigateToScreen = (screen: string, params?: any): boolean => {
  if (!screen || !navigationRef.isReady()) return false;

  const route = SCREEN_ROUTES[screen];

  try {
    if (!route) {
      // Ronde 3 (D-18): rute tak dikenal JANGAN diklaim berhasil —
      // navigate() untuk rute tak dikenal tidak melempar (hanya warning),
      // jadi pemanggil mengira berhasil padahal tidak ke mana-mana.
      // Kembalikan false supaya pemanggil jatuh ke NotificationCenter.
      console.warn('[PushNotif] Screen notifikasi tidak dikenal:', screen);
      return false;
    }

    if (route.type === 'tab') {
      // Tab screen: harus navigate ke Main dulu, lalu ke tab
      // params diforward agar screen bisa langsung apply filter (misal: tab aktif)
      (navigationRef as any).navigate('Main', {
        screen: route.tabName,
        ...(params ? { params } : {}),
      });
      return true;
    }

    if (route.type === 'stack') {
      // Stack screen: navigate langsung
      if (params) {
        (navigationRef as any).navigate(route.stackName, params);
      } else {
        (navigationRef as any).navigate(route.stackName);
      }
      return true;
    }
  } catch (e) {
    console.warn('[PushNotif] Navigasi gagal ke screen:', screen, e);
  }

  return false;
};

export async function registerForPushNotificationsAsync(): Promise<string | undefined> {
  if (!Device.isDevice) {
    console.log('[PushNotif] Harus menggunakan perangkat fisik.');
    return undefined;
  }

  // Pastikan channel dibuat sebelum meminta izin (Android)
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(NOTIF_CHANNEL_ID, {
      name: 'TB Masdar Utama (Suara Khas)',
      description: 'Notifikasi utama sistem dengan suara khas Masdar Utama',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#7F1D1D',  // WS-9: merah merek, dulu biru
      enableVibrate: true,
      showBadge: true,
      sound: 'masdar_utama.mp3',
    });
  }

  // Minta izin notifikasi (Android 13+ POST_NOTIFICATIONS)
  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;
  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== 'granted') {
    console.warn('[PushNotif] Izin notifikasi DITOLAK oleh pengguna.');
    return undefined;
  }

  // SELALU gunakan Expo Push Token — kompatibel dengan expo-server-sdk di backend.
  // expo-server-sdk hanya menerima token format ExponentPushToken[...],
  // bukan raw FCM token dari getDevicePushTokenAsync().
  const projectId =
    Constants?.expoConfig?.extra?.eas?.projectId ??
    Constants?.easConfig?.projectId ??
    '6e4aad91-e3dc-44f4-97f3-0f332f02dd6e';

  try {
    const tokenData = await Notifications.getExpoPushTokenAsync({ projectId });
    if (tokenData?.data) {
      // Token (termasuk prefix-nya) TIDAK PERNAH di-log — APK-LOW-02.
      console.log('[PushNotif] Expo Push Token berhasil didapat.');
      return tokenData.data;
    }
  } catch (e: any) {
    console.warn('[PushNotif] Gagal ambil Expo Push Token (dengan projectId):', e?.message);
    try {
      const tokenData = await Notifications.getExpoPushTokenAsync();
      if (tokenData?.data) {
        console.log('[PushNotif] Expo Push Token (fallback) berhasil didapat.');
        return tokenData.data;
      }
    } catch (e2: any) {
      console.error('[PushNotif] Semua metode token gagal:', e2?.message);
    }
  }

  return undefined;
}

// APK-LOW-02 (round 2): token push disimpan di SecureStore, bukan
// AsyncStorage — baca/tulis lewat pushTokenStore (termasuk migrasi satu
// kali dari kunci AsyncStorage lama). Metadata sync (tanpa token) tetap
// di AsyncStorage via helper yang sama.
// Penanda apakah token sudah berhasil terdaftar di server (bukan cuma
// tersimpan lokal). Tanpa ini, token yang gagal terkirim saat login tidak
// pernah dicoba lagi dan diagnostik menampilkan token seolah sudah terdaftar.
let lastTokenSyncAttemptAt = 0;

/** Tes cepat: kirim satu notifikasi lokal langsung. Dipakai tombol "Tes Notifikasi". */
export async function sendTestNotification(): Promise<{ ok: boolean; permission: string; reason?: string }> {
  const { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') {
    const req = await Notifications.requestPermissionsAsync();
    if (req.status !== 'granted') {
      return { ok: false, permission: req.status, reason: 'Izin notifikasi belum diberikan. Aktifkan di Pengaturan HP > Aplikasi > TB Masdar Utama > Notifikasi.' };
    }
    return sendTestNotification();
  }
  await scheduleLocalNotification(
    '🔔 Tes Notifikasi Masdar Utama',
    'Kalau banner ini muncul, notifikasi lokal HP kamu sudah jalan. Kalau pesanan tetap tidak muncul, masalahnya di server/token push.',
    // Ronde 3 (D-12): banner tes bukan baris notifikasi — jangan masuk
    // pusat notifikasi.
    { screen: 'NotificationCenter', kind: 'system' },
    NOTIF_CHANNEL_ID,
  );
  return { ok: true, permission: status };
}

export async function getPushTokenStatus(): Promise<{ permission: string; tokenPreview: string; isDevice: boolean; synced: boolean }> {
  const { status } = await Notifications.getPermissionsAsync();
  const stored = (await getPushToken()) ?? '';
  const sync = await readPushTokenSync();
  return {
    permission: status,
    // Preview hanya untuk diagnostik layar pengaturan — potongan 30 char
    // pertama tidak cukup untuk memakai token, tapi tetap jangan di-log.
    tokenPreview: stored ? stored.slice(0, 30) + '...' : '(belum ada token tersimpan)',
    isDevice: Device.isDevice,
    synced: sync.ok === true && !!stored,
  };
}

export async function syncPushTokenToServer(customToken?: string): Promise<string | undefined> {
  try {
    const token = customToken || (await registerForPushNotificationsAsync());
    if (!token) return undefined;

    // Kirim token ke backend multi-device registration. Token HANYA
    // disimpan lokal SETELAH server berhasil menerimanya — sebelumnya
    // token disimpan dulu lalu POST bisa gagal diam-diam, sehingga
    // diagnostik menampilkan token seolah sudah terdaftar di server.
    try {
      await api.post('/api/notifications/register-token', {
        token,
        platform: Platform.OS,
        deviceName: Device.modelName ?? undefined,
      });
    } catch {
      // Fallback ke endpoint legacy; kalau ini juga gagal, lempar supaya
      // dicatat sebagai gagal sinkronisasi, bukan dianggap berhasil.
      await api.post('/api/users/push-token', { token });
    }

    // Simpan token secara lokal supaya unregister tidak perlu minta token lagi
    await savePushToken(token).catch(() => {});
    await writePushTokenSync({ syncedAt: Date.now(), lastAttemptAt: Date.now(), ok: true });

    // Token (termasuk prefix-nya) TIDAK PERNAH di-log — APK-LOW-02.
    console.log('[PushNotif] Token terdaftar dan disinkronkan.');
    return token;
  } catch (err) {
    await writePushTokenSync({ lastAttemptAt: Date.now(), ok: false });
    console.warn('[PushNotif] Gagal sinkronisasi token:', err);
    return undefined;
  }
}

export async function unregisterPushTokenFromServer(): Promise<boolean> {
  try {
    // FIX (Nov 2026): sebelumnya fungsi ini memanggil register lagi untuk
    // mendapatkan token — itu meminta izin ulang dan bisa gagal saat logout.
    // Sekarang pakai token yang sudah tersimpan saat sync.
    const token = await getPushToken();
    if (!token) {
      await clearPushTokenSync().catch(() => {});
      return true;
    }

    let ok = false;
    try {
      await api.delete('/api/notifications/register-token', {
        data: { token },
      });
      ok = true;
    } catch {
      // Fallback ke endpoint legacy (cerminan syncPushTokenToServer).
      try {
        await api.delete('/api/users/push-token', { data: { token } });
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      // Ronde 3 (S-N02/LOG-A): JANGAN hapus token lokal bila server
      // belum mengonfirmasi — token yang terhapus lokal tapi masih
      // terdaftar di server membuat push pemilik lama terus masuk ke
      // HP ini. Token dipertahankan supaya percobaan berikutnya (login
      // ulang / sync foreground) bisa membatalkannya.
      console.warn('[PushNotif] Gagal menghapus token dari server — token lokal dipertahankan.');
      return false;
    }
    await clearPushToken();
    await clearPushTokenSync().catch(() => {});
    console.log('[PushNotif] Token berhasil dihapus dari server');
    return true;
  } catch (err) {
    console.warn('[PushNotif] Gagal menghapus token:', err);
    return false;
  }
}

export function usePushNotifications() {
  const [expoPushToken, setExpoPushToken] = useState('');
  const notificationListener = useRef<Notifications.EventSubscription | null>(null);
  const responseListener = useRef<Notifications.EventSubscription | null>(null);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const userId = useAuthStore((s) => s.user?.id);

  // Daftarkan dan sinkronkan token saat mount dan saat status login berubah
  useEffect(() => {
    // Jangan minta izin notifikasi / kirim token sebelum login (dulu dialog
    // izin muncul di layar Login dan token dikirim tanpa autentikasi).
    if (!isAuthenticated) return;
    syncPushTokenToServer().then((token) => {
      if (token) setExpoPushToken(token);
    });
  }, [isAuthenticated, userId]);

  // Retry sinkronisasi token saat app kembali foreground: kalau sync saat
  // login gagal sekali (offline / 429 / 401), sebelumnya tidak pernah
  // dicoba lagi sampai login berikutnya — padahal tanpa token terdaftar
  // di server, push tidak dikirim saat APK ditutup. Di sini TIDAK minta
  // izin ulang (supaya tidak muncul prompt berulang), hanya retry bila
  // izin sudah granted dan token belum terdaftar / sudah basi > 24 jam.
  // Throttle 60 detik supaya foreground berulang tidak spam percobaan.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active' || !isAuthenticated) return;
      (async () => {
        const { status } = await Notifications.getPermissionsAsync();
        if (status !== 'granted') return;
        const sync = await readPushTokenSync();
        const stored = (await getPushToken()) ?? '';
        const stale = !sync.syncedAt || Date.now() - sync.syncedAt > 24 * 60 * 60 * 1000;
        if (stored && sync.ok === true && !stale) return;
        if (Date.now() - lastTokenSyncAttemptAt < 60_000) return;
        lastTokenSyncAttemptAt = Date.now();
        const token = await syncPushTokenToServer();
        if (token) setExpoPushToken(token);
      })().catch(() => {});
    });
    return () => sub.remove();
  }, [isAuthenticated]);

  useEffect(() => {
    // 2. Listener: notifikasi diterima saat app FOREGROUND
    //    → Simpan ke in-app center & trigger real-time refresh ke screen aktif
    notificationListener.current = Notifications.addNotificationReceivedListener((notification) => {
      // Ronde 3 (S-N01): push yang masuk sesudah logout JANGAN masuk
      // pusat notifikasi — itu milik pemilik sebelumnya di HP yang sama.
      if (!useAuthStore.getState().isAuthenticated) return;
      const { title, body, data } = notification.request.content;

      // Skip notifikasi dengan konten kosong (mencegah entri blank di notification center)
      if (!title || !body || title.trim() === '' || body.trim() === '') return;

      // WS-2: normalisasi data push (lewat FCM, `params` bisa sampai sebagai
      // string JSON) + sanitasi body JSON mentah + dedupKey turunan dari
      // params.saleId/doId. Tanpa ini, salinan push dari 1 penjualan bisa
      // tampil berdua dengan salinan server-nya, dan body JSON mentah bisa
      // lolos ke pusat notifikasi.
      const typedData = normalizeNotificationData(data);
      // Ronde 3 (D-12): banner ringkasan/tes/pengingat sistem bukan baris
      // notifikasi — jangan masuk pusat notifikasi (dan jangan trigger
      // refresh sia-sia).
      if ((typedData as any)?.kind === 'system') return;

      const state = useNotificationCenterStore.getState();

      // Trigger automatic UI refresh across screens
      state.triggerRefresh();

      state.addNotification({
        id: typeof typedData.id === 'string' ? typedData.id : undefined,
        dedupKey: deriveDedupKey(typedData, typeof typedData.dedupKey === 'string' ? typedData.dedupKey : undefined),
        title: title || 'Notifikasi Baru',
        body: humanizeNotificationBody(body, typedData),
        data: typedData,
      });
    });

    // 3. Listener: user mengetuk notifikasi (dari BACKGROUND atau KILLED state)
    //    → Simpan ke center (jika belum ada) + navigasi ke screen tujuan.
    responseListener.current = Notifications.addNotificationResponseReceivedListener((response) => {
      const notif = response.notification;
      const { title, body, data } = notif.request.content;
      // WS-2: normalisasi data push — lewat FCM, `params` (dan kadang seluruh
      // `data`) bisa sampai sebagai string JSON, bukan objek. Normalisasi di
      // sini menggantikan JSON.parse(params) manual di bawah.
      const typedData = normalizeNotificationData(data);

      // screen bisa dari 'screen' field atau 'type' field (mapping ke screen)
      let screen = typedData?.screen;
      const notifType = typedData?.type;
      let params = typedData?.params;

      // Jika tidak ada 'screen' field, coba resolve dari 'type'
      if (!screen && notifType && SCREEN_ROUTES[notifType]) {
        const route = SCREEN_ROUTES[notifType];
        screen = route.type === 'tab' ? route.tabName : route.stackName;
      }

      // Ronde 3 (S-N01): ketukan sesudah logout JANGAN memasukkan
      // notifikasi ke pusat notifikasi pemilik sebelumnya. Saat sesi
      // masih dicek (isLoading) tetap lanjut — navigasi di bawah
      // menunggu hasil cek sesi.
      const authNow = useAuthStore.getState();
      if (!authNow.isAuthenticated && !authNow.isLoading) return;

      // Simpan ke notification center jika ada konten valid
      // Ronde 3 (D-12): banner sistem (ringkasan/tes) bukan baris.
      if (title && body && title.trim() !== '' && body.trim() !== '' && (typedData as any)?.kind !== 'system') {
        const state = useNotificationCenterStore.getState();
        // Ronde 3 (D-15): addNotification mengembalikan ID (dibuat bila
        // push tanpa ID server) — tandai dibaca pakai ID itu, bukan
        // hanya bila ada ID server.
        const addedId = state.addNotification({
          id: typeof typedData?.id === 'string' ? typedData.id : undefined,
          dedupKey: deriveDedupKey(typedData, typeof typedData?.dedupKey === 'string' ? typedData.dedupKey : undefined),
          title: title || 'Notifikasi Baru',
          body: humanizeNotificationBody(body, typedData),
          data: typedData || {},
        });
        // Ketuk = dibaca (dulu tidak pernah ditandai, badge tidak turun).
        if (addedId) state.markAsRead(addedId);
      }

      // Fungsi navigasi dengan retry saat cold start
      const doNavigate = (targetScreen: string | undefined, attemptsLeft: number) => {
        if (!navigationRef.isReady()) {
          if (attemptsLeft > 0) {
            setTimeout(() => doNavigate(targetScreen, attemptsLeft - 1), 300);
          }
          return;
        }

        // FIX (Nov 2026): jangan hitung mundur selagi sesi login belum dicek.
        // Dulu retry 6 detik bisa habis sebelum checkSession selesai, sehingga
        // navigate('Delivery') dipanggil saat stack hanya berisi Login —
        // route tidak ada, navigasi gagal diam-diam, layar tertutup splash abu-abu.
        const { isAuthenticated, isLoading } = useAuthStore.getState();
        if (isLoading) {
          setTimeout(() => doNavigate(targetScreen, attemptsLeft), 300);
          return;
        }
        if (!isAuthenticated) {
          // Belum login (atau baru logout): beri kesempatan login dulu.
          if (attemptsLeft > 0) {
            setTimeout(() => doNavigate(targetScreen, attemptsLeft - 1), 300);
          }
          return;
        }

        if (targetScreen) {
          const ok = navigateToScreen(targetScreen, params);
          if (!ok) {
            // Fallback ke NotificationCenter
            try { (navigationRef as any).navigate('NotificationCenter'); } catch {}
          }
        } else {
          // Tidak ada target → buka Pusat Notifikasi
          try { (navigationRef as any).navigate('NotificationCenter'); } catch {}
        }
      };

      // Max 20 percobaan × 300ms = 6 detik (cukup untuk cold start)
      doNavigate(screen, 20);
    });

    return () => {
      notificationListener.current?.remove();
      responseListener.current?.remove();
    };
  }, []);

  return { expoPushToken };
}
