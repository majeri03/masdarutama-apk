/**
 * index.js — Entry point utama aplikasi.
 *
 * PENTING: TaskManager.defineTask HARUS dipanggil di sini (di luar React tree),
 * agar handler berjalan saat app di-killed dan ada push notification masuk.
 * React context / Zustand store TIDAK tersedia di headless mode ini,
 * jadi data disimpan sementara ke AsyncStorage dan dibaca ulang saat app dibuka.
 */
import { registerRootComponent } from 'expo';
import * as TaskManager from 'expo-task-manager';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';

const BACKGROUND_NOTIFICATION_TASK = 'background-notification-handler';
const PENDING_NOTIF_KEY = 'masdar_pending_notifications';

// ─── Background Notification Handler ─────────────────────────────────────────
// Dipanggil oleh sistem saat app KILLED dan ada notifikasi push masuk.
// Simpan ke AsyncStorage; App.tsx akan membacanya saat app dibuka kembali.
TaskManager.defineTask(BACKGROUND_NOTIFICATION_TASK, async ({ data, error }) => {
  if (error) {
    console.warn('[BG-Notif] Error:', error);
    return;
  }
  if (!data) return;

  try {
    const rawContent =
      data?.notification?.request?.content ||
      data?.data ||
      data;

    const title = rawContent?.title || rawContent?.name || '';
    const body  = rawContent?.body  || rawContent?.message || '';
    const notifData = rawContent?.data || {};

    // Abaikan notifikasi kosong
    if (!title.trim() && !body.trim()) return;

    // Simpan ke AsyncStorage — aman diakses di headless mode
    const raw = await AsyncStorage.getItem(PENDING_NOTIF_KEY);
    const existing = raw ? JSON.parse(raw) : [];
    // APK-SEC-06 (audit 7 Des 2026): tandai pemilik entri supaya drain
    // di App.tsx hanya menampilkan notifikasi milik user yang sedang
    // login. Dibaca dari SecureStore (user tersimpan); gagal baca =
    // userId null dan entri dibuang saat drain (fail-closed).
    let ownerId = null;
    try {
      const SecureStore = require('expo-secure-store');
      const stored = await SecureStore.getItemAsync('user_data');
      if (stored) {
        const parsed = JSON.parse(stored);
        ownerId = parsed?.id || null;
      }
    } catch {}
    const entry = {
      // Pakai ID server kalau ada (dari payload backend) supaya drain nanti
      // bisa dedup dengan baris server — dulu selalu ID acak baru.
      id: (notifData && typeof notifData.id === 'string' ? notifData.id : Date.now().toString() + Math.random().toString(36).slice(2, 7)),
      title,
      body,
      data: notifData,
      date: new Date().toISOString(),
      userId: ownerId,
    };
    // Dedup antrean: lewati push yang sama yang terkirim ulang (redelivery FCM).
    // ID acak (tanpa ID server) tidak bisa diandalkan sebagai kunci, jadi
    // bandingkan juga title + body yang persis sama.
    const isDuplicate = existing.some((e) => {
      if (e?.id && entry.id && e.id === entry.id) return true;
      if (e?.title === entry.title && e?.body === entry.body) return true;
      return false;
    });
    if (!isDuplicate) {
      existing.unshift(entry);
    }
    // Simpan max 50 notifikasi pending
    await AsyncStorage.setItem(PENDING_NOTIF_KEY, JSON.stringify(existing.slice(0, 50)));
    console.log('[BG-Notif] Notifikasi disimpan ke pending queue:', title);
  } catch (e) {
    console.warn('[BG-Notif] Gagal simpan notifikasi background:', e);
  }
});

// ─── Daftarkan task ke sistem notifikasi ─────────────────────────────────────
Notifications.registerTaskAsync(BACKGROUND_NOTIFICATION_TASK).catch((e) => {
  if (!e?.message?.includes('already')) {
    console.warn('[BG-Notif] Gagal registrasi background task:', e?.message);
  }
});

// ─── Mount React App ──────────────────────────────────────────────────────────
import App from './App';
registerRootComponent(App);
