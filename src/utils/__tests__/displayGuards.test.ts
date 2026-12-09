/**
 * Test penjaga tampilan — audit UI 9 Des 2026 (Fase 5).
 *
 * UI-136 (AppUpdate): persen progres download harus selalu 0–100, tidak
 * pernah NaN. UI-140 (StorageManager): status kuota mengikuti persen
 * terpakai (Aman / Hampir Penuh / Penuh).
 */
import { clampProgressPercent, quotaStatusFor } from '../displayGuards';
import { Colors } from '../../constants/theme';

describe('clampProgressPercent — UI-136', () => {
  it('nilai normal 0–1 jadi persen bulat', () => {
    expect(clampProgressPercent(0)).toBe(0);
    expect(clampProgressPercent(0.5)).toBe(50);
    expect(clampProgressPercent(0.999)).toBe(100);
    expect(clampProgressPercent(1)).toBe(100);
  });

  it('NaN / Infinity / bukan-angka jadi 0 (bar tidak rusak)', () => {
    expect(clampProgressPercent(NaN)).toBe(0);
    expect(clampProgressPercent(Infinity)).toBe(0);
    expect(clampProgressPercent(-Infinity)).toBe(0);
  });

  it('di luar rentang dijepit 0–100', () => {
    expect(clampProgressPercent(-0.2)).toBe(0);
    expect(clampProgressPercent(1.5)).toBe(100);
  });
});

describe('quotaStatusFor — UI-140', () => {
  it('di bawah 90% = Aman', () => {
    const s = quotaStatusFor(45);
    expect(s.level).toBe('safe');
    expect(s.label).toContain('Aman');
    expect(s.color).toBe(Colors.success);
  });

  it('90–99% = Hampir Penuh', () => {
    expect(quotaStatusFor(90).level).toBe('warning');
    expect(quotaStatusFor(90).label).toContain('Hampir Penuh');
    expect(quotaStatusFor(99.9).level).toBe('warning');
  });

  it('100% ke atas = Penuh', () => {
    expect(quotaStatusFor(100).level).toBe('full');
    expect(quotaStatusFor(100).label).toContain('Penuh');
    expect(quotaStatusFor(120).level).toBe('full');
  });

  it('persen bukan-angka dianggap 0 (Aman)', () => {
    expect(quotaStatusFor(NaN).level).toBe('safe');
  });
});
