# TB Masdar Utama Mobile (masdarutama-apk)

Aplikasi kasir & inventaris Android untuk toko bangunan TB Masdar Utama
(Maros). Expo (managed, EAS Build) + React Native + Zustand + axios.
Backend: `https://tbmasdarutama.vercel.app` (repo web `tbmasdarutama`).

## Menjalankan di development

```bash
npm ci
npx expo start
```

Perintah lain:

| Perintah | Kegunaan |
|---|---|
| `npm test` | Unit test (Jest + jest-expo) |
| `npm run lint` | ESLint (0 error; warning lama masih ada — lihat `eslint.config.js`) |
| `npx tsc --noEmit` | Type-check (harus 0 error) |
| `npx expo-doctor` | Cek kesehatan proyek Expo (harus 18/18) |
| `npm run android` / `npm run ios` | Jalankan di perangkat/emulator |

Build APK release hanya lewat EAS (lihat bawah) — bukan OTA saja:
perubahan kode native-adjacent (store, auth) butuh build baru, bukan
`expo-updates`.

## google-services.json (WAJIB sebelum EAS build)

File `google-services.json` **tidak ada di repo ini** — dan memang tidak
boleh ada. File itu berisi kredensial Firebase proyek ini (dipakai push
notification FCM) dan sudah masuk `.gitignore`.

`app.json` merujuknya di `expo.android.googleServicesFile`:
`./google-services.json` (root repo, sejajar `app.json`). Tanpa file ini,
EAS build Android akan gagal — fresh clone tidak bisa build sampai file
ini diletakkan manual.

Cara mendapatkan file aslinya:

1. Buka [Firebase Console](https://console.firebase.google.com/) →
   proyek TB Masdar Utama → Project Settings → Your apps → aplikasi
   Android dengan package `com.tbmasdarutama.mobile`.
2. Unduh `google-services.json` dari sana.
3. Letakkan di root repo ini (`./google-services.json`).
4. Jangan pernah commit: cek `git status` — file itu harus tetap
   tidak terlacak (sudah di-`.gitignore`). Kalau tidak sengaja
   ter-commit, cabut dari riwayat git dan rotasi kredensial Firebase.

Untuk melihat bentuk filenya tanpa kredensial asli, tersedia
`google-services.json.example` — isinya nilai palsu, hanya contoh
struktur. Jangan pakai file `.example` itu untuk build (Firebase akan
menolaknya); file itu hanya dokumentasi bentuk.

## Struktur singkat

- `App.tsx` — entry: splash → Login / tab utama → stack screens.
- `src/screens/` — 19+ layar (Login, POS, Products, History, Reports,
  Debt, Delivery, Purchase, StockOpname, FleetTracking, Settings, ...).
- `src/services/` — klien API (axios + interceptor auth 401), sales,
  debt, stock, update (cek APK dari Google Drive + verifikasi SHA-256),
  printer Bluetooth, upload.
- `src/stores/` — state Zustand (auth, cart — di-persist ke AsyncStorage,
  notifikasi, invoice-layout).
- `src/utils/` — helper murni (SHA-256, idempotency key, satuan diskrit,
  escape HTML, peta armada, token push).
- `src/utils/__tests__/`, `src/stores/__tests__/` — unit test Jest.
- `.github/workflows/ci.yml` — CI: `npm ci`, `tsc`, `lint`,
  `expo-doctor`, `npm test` di setiap push/PR ke `Main` / `audit/**`.

## Catatan keamanan (dari audit 7 Des 2026)

- Sesi & token disimpan di SecureStore; password tidak pernah disimpan.
- Update APK sideload dari Google Drive wajib manifest ber-hash SHA-256
  (`REQUIRE_MANIFEST_HASH`) dan hash file diverifikasi sebelum install.
- `console.*` dihapus dari build produksi oleh
  `babel-plugin-transform-remove-console` — jangan log token/kredensial.
- Audit & laporan: `AUDIT_REPORT.md` (repo induk audit, bukan repo ini).
