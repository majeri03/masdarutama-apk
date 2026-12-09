/**
 * Penjaga tampilan (display guards) — audit UI 9 Des 2026.
 *
 * Turunan nilai yang tampil di layar dipusatkan di sini supaya bisa diuji
 * tanpa me-render layar (tanpa emulator): persen progres yang dijepit dan
 * status kuota. Layar hanya memanggil helper ini, tidak menghitung sendiri.
 */
import { Colors } from '../constants/theme';

/**
 * UI-136 (AppUpdate): persen progres download dijepit 0–100.
 * fraction dari service bisa NaN (total 0) atau >1 — lebar bar "%NaN"
 * tidak valid di React Native.
 */
export function clampProgressPercent(fraction: number): number {
  if (!Number.isFinite(fraction)) return 0;
  return Math.min(100, Math.max(0, Math.round(fraction * 100)));
}

export type QuotaStatusLevel = 'safe' | 'warning' | 'full';

/**
 * UI-140 (StorageManager): status kuota mengikuti persen terpakai.
 * Dulu selalu "Aman" meski kuota hampir penuh.
 */
export function quotaStatusFor(usedPercent: number): {
  label: string;
  color: string;
  level: QuotaStatusLevel;
} {
  const pct = Number.isFinite(usedPercent) ? usedPercent : 0;
  if (pct >= 100) {
    return { label: 'Status: Penuh', color: Colors.error, level: 'full' };
  }
  if (pct >= 90) {
    return { label: 'Status: Hampir Penuh', color: Colors.warning, level: 'warning' };
  }
  return { label: 'Status: Aman (Free Tier 10GB)', color: Colors.success, level: 'safe' };
}
