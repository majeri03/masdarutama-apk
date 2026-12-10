/**
 * Axios Instance with automatic cookie injection from SecureStore.
 * Handles auth cookies for NextAuth v5 session management.
 */
import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import * as SecureStore from 'expo-secure-store';
import { API_BASE_URL, SECURE_STORE_KEYS } from '../constants/api';
import { navigationRef } from '../utils/navigation';
import { AppToast } from '../utils/toast';
import type { ApiResponse } from '../types';

// Penjaga re-entry: penanganan 401 memanggil logout(), dan logout() sendiri
// memanggil API (unregister push token) yang bisa 401 lagi. Tanpa penjaga
// ini bisa berputar tanpa henti.
let isHandling401 = false;
// Create axios instance
const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
  // Important: allow cookies to be sent cross-origin
  withCredentials: true,
});

// Inject stored session cookie into every request
api.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    try {
      const cookie = await SecureStore.getItemAsync(SECURE_STORE_KEYS.AUTH_COOKIE);
      if (cookie) {
        // Inject cookie sebagai header
        config.headers.set('Cookie', cookie);

        // Ekstrak session token dan sisipkan sebagai Bearer token di Authorization header
        const match = cookie.match(/(?:__Secure-)?authjs\.session-token=([^;]+)/);
        if (match && match[1]) {
          config.headers.set('Authorization', `Bearer ${match[1]}`);
        } else if (!cookie.includes('=')) {
          // Jika isinya raw token tanpa format key=value
          config.headers.set('Authorization', `Bearer ${cookie}`);
          config.headers.set('Cookie', `authjs.session-token=${cookie}`);
        }
      }
    } catch (error) {
      console.warn('[API] Failed to read cookie from SecureStore:', error);
    }
    return config;
  },
  (error: AxiosError) => {
    return Promise.reject(error);
  }
);

// Capture Set-Cookie header from responses and store them
api.interceptors.response.use(
  async (response) => {
    try {
      // Extract Set-Cookie from response headers
      const setCookie = response.headers['set-cookie'] as string | string[] | undefined;
      if (setCookie) {
        // Ambil semua cookies dan gabungkan (termasuk authjs.session-token)
        let cookieString = '';
        if (Array.isArray(setCookie)) {
          // Filter dan ambil setiap cookie (hanya nilai sebelum ';')
          cookieString = setCookie
            .map((c) => c.split(';')[0])
            .join('; ');
        } else {
          cookieString = setCookie.split(';')[0];
        }

        if (cookieString) {
          // Gabung per nama cookie: respons yang hanya membawa satu cookie
          // (mis. csrf-token) tidak boleh menghapus authjs.session-token.
          const prev = (await SecureStore.getItemAsync(SECURE_STORE_KEYS.AUTH_COOKIE)) || '';
          const merged = new Map<string, string>();
          for (const part of `${prev}; ${cookieString}`.split(';')) {
            const eq = part.indexOf('=');
            if (eq > 0) {
              const name = part.slice(0, eq).trim();
              const value = part.slice(eq + 1).trim();
              // FIX (23 Nov 2026, loop login): jangan biarkan server menghapus
              // token mobile yang tersimpan. NextAuth tidak bisa membaca JWT
              // mobile (bukan JWE) sehingga SETIAP respons API membawa
              // Set-Cookie penghapus `__Secure-authjs.session-token=; Max-Age=0`.
              // Kalau nilai kosong itu ikut disimpan, request berikutnya tidak
              // membawa token -> 401 -> logout -> login lagi -> looping tanpa
              // henti. Nilai kosong untuk session-token selalu berarti perintah
              // hapus, bukan token baru (token asli tidak pernah kosong).
              if (value === '' && /(?:__Secure-)?authjs\.session-token$/.test(name)) continue;
              merged.set(name, part.trim());
            }
          }
          await SecureStore.setItemAsync(
            SECURE_STORE_KEYS.AUTH_COOKIE,
            [...merged.values()].join('; ')
          );
          console.log('[API] Session cookie updated.');
        }
      }
    } catch (error) {
      console.warn('[API] Failed to store cookie:', error);
    }
    return response;
  },
  async (error: AxiosError<ApiResponse>) => {
    // Handle 401 - session expired — hapus cookie dan paksa re-login
    // QA fix M-35: sebelumnya cookie memang dihapus, tapi UI tidak
    // diberitahu — aplikasi tetap di layar dalam sampai di-restart.
    // Sekarang: bersihkan state auth dan arahkan ke layar Login.
    if (error.response?.status === 401 && !isHandling401) {
      isHandling401 = true;
      console.warn('[API] 401 Unauthorized — clearing session and going to Login.');
      try {
        // Ronde 3 (LOG-A): logout() DULU selagi cookie masih ada —
        // logout() memanggil unregister push token yang BUTUH cookie
        // untuk DELETE /api/notifications/register-token. Sebelumnya
        // cookie dihapus dulu, jadi unregister selalu gagal diam-diam
        // dan token push pemilik lama tetap terdaftar di server.
        // Dynamic import supaya tidak ada circular import statis
        // (auth.store mengimpor api ini).
        const { useAuthStore } = await import('../stores/auth.store');
        await useAuthStore.getState().logout();
      } catch (e) {
        console.warn('[API] Failed to logout on 401:', e);
      } finally {
        isHandling401 = false;
      }
      // Backstop: hapus sisa cookie sesudah logout (bila logout tidak
      // sempat menghapusnya).
      try {
        await SecureStore.deleteItemAsync(SECURE_STORE_KEYS.AUTH_COOKIE);
        await SecureStore.deleteItemAsync(SECURE_STORE_KEYS.USER_DATA);
      } catch (e) {
        console.warn('[API] Failed to clear stored session:', e);
      }
      // Ronde 3 (S-A02): beri tahu kenapa tiba-tiba di layar Login —
      // sebelumnya aksi hilang tanpa penjelasan.
      AppToast.info('Sesi Berakhir', 'Sesi login berakhir, silakan login kembali.');
      try {
        if (navigationRef.isReady() && navigationRef.getCurrentRoute()?.name !== 'Login') {
          navigationRef.reset({ index: 0, routes: [{ name: 'Login' }] });
        }
      } catch (e) {
        console.warn('[API] Failed to navigate to Login on 401:', e);
      }
    }

    // Ronde 3 (S-A03): 403 ditangani global — sebelumnya hanya
    // EditTransactionScreen yang menanganinya; layar lain diam.
    if (error.response?.status === 403) {
      AppToast.info('Akses Ditolak', 'Akun ini tidak punya akses untuk aksi tersebut. Hubungi admin bila seharusnya bisa.');
    }

    // Handle HTML/String error response (Gagal JSON fix)
    const responseData = error.response?.data;
    if (responseData && typeof responseData === 'string') {
      const isHtml = (responseData as string).includes('<html') || (responseData as string).includes('<!DOCTYPE html>');
      if (error.response) {
        error.response.data = {
          success: false,
          error: isHtml ? 'Terjadi kesalahan server (500).' : responseData,
        } as ApiResponse;
      }
    }

    return Promise.reject(error);
  }
);

export default api;
