/**
 * Test formatters tampilan — audit UI 9 Des 2026 (UI-007, UI-130, UI-145).
 *
 * Rupiah tidak boleh "Rp NaN"; tanggal rusak tidak boleh "Invalid Date"
 * atau crash; tanggal selalu zona WITA (Asia/Makassar) supaya tampil sama
 * di HP berzona apa pun.
 */
import { formatCurrency, formatDate, formatDateTime, formatNumber } from '../formatters';

describe('formatCurrency — tidak pernah "Rp NaN"', () => {
  it('angka normal diformat Indonesia', () => {
    expect(formatCurrency(1250000)).toBe('Rp 1.250.000');
    expect(formatCurrency(0)).toBe('Rp 0');
  });

  it('nilai bukan-angka jadi "Rp 0"', () => {
    expect(formatCurrency(NaN)).toBe('Rp 0');
    expect(formatCurrency(Infinity)).toBe('Rp 0');
  });
});

describe('formatNumber', () => {
  it('nilai bukan-angka jadi "0"', () => {
    expect(formatNumber(NaN)).toBe('0');
  });
});

describe('formatDate / formatDateTime — guard + zona WITA', () => {
  it('tanggal rusak mengembalikan "-" (bukan "Invalid Date", bukan crash)', () => {
    expect(formatDate('bukan-tanggal')).toBe('-');
    expect(formatDate('')).toBe('-');
    expect(formatDateTime('2026-13-45T99:99:99Z')).toBe('-');
  });

  it('tanggal UTC ditampilkan dalam zona WITA (UTC+8)', () => {
    // 10:00 UTC = 18:00 WITA di hari yang sama.
    const out = formatDateTime('2026-12-07T10:00:00.000Z');
    expect(out).toContain('07 Des 2026');
    expect(out).toContain('18.00');
  });

  it('formatDate hanya tanggal, tetap zona WITA', () => {
    // 20:00 UTC = 04:00 WITA keesokan hari.
    expect(formatDate('2026-12-07T20:00:00.000Z')).toContain('08 Des 2026');
  });
});
