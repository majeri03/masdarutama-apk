/**
 * Unit test — src/utils/moneyInput.ts (Ronde 3, LOG-C, M-02, M-13, M-15).
 * Regresi: "100.000" harus jadi Rp 100.000 (bukan Rp 100), "abc" ditolak,
 * pecahan Rupiah ditolak, qty "1,5" tetap 1.5 (bukan 15).
 */
import { parseIdNumber, parseRupiah, parseQuantity, roundRupiah } from '../moneyInput';

describe('parseRupiah', () => {
  it('"100.000" -> 100000 (titik = pemisah ribuan, bukan desimal)', () => {
    expect(parseRupiah('100.000')).toBe(100000);
  });
  it('"100,000" -> 100000 (koma = pemisah ribuan)', () => {
    expect(parseRupiah('100,000')).toBe(100000);
  });
  it('"1.500" -> 1500', () => {
    expect(parseRupiah('1.500')).toBe(1500);
  });
  it('spasi di sekitar angka dibuang', () => {
    expect(parseRupiah(' 50.000 ')).toBe(50000);
  });
  it('"abc" / "" / "10abc" / "1.2.3" -> null (ditolak, bukan ditebak)', () => {
    expect(parseRupiah('abc')).toBeNull();
    expect(parseRupiah('')).toBeNull();
    expect(parseRupiah('10abc')).toBeNull();
    expect(parseRupiah('1.2.3')).toBeNull();
    expect(parseRupiah(null)).toBeNull();
  });
  it('negatif ditolak', () => {
    expect(parseRupiah('-5000')).toBeNull();
  });
  it('pecahan Rupiah ditolak', () => {
    expect(parseRupiah('12,5')).toBeNull();
  });
  it('"0" -> 0', () => {
    expect(parseRupiah('0')).toBe(0);
  });
});

describe('parseQuantity', () => {
  it('"1,5" dan "1.5" -> 1.5 (bukan 15)', () => {
    expect(parseQuantity('1,5')).toBe(1.5);
    expect(parseQuantity('1.5')).toBe(1.5);
  });
  it('"1.500" -> 1500 (pemilah ribuan)', () => {
    expect(parseQuantity('1.500')).toBe(1500);
  });
  it('"abc" / "-2" / "" -> null', () => {
    expect(parseQuantity('abc')).toBeNull();
    expect(parseQuantity('-2')).toBeNull();
    expect(parseQuantity('')).toBeNull();
  });
});

describe('parseIdNumber', () => {
  it('"2,5" -> 2.5', () => {
    expect(parseIdNumber('2,5')).toBe(2.5);
  });
});

describe('roundRupiah', () => {
  it('membulatkan ke Rupiah bulat seperti server', () => {
    expect(roundRupiah(12345.5)).toBe(12346);
    expect(roundRupiah(100)).toBe(100);
  });
  it('non-finite -> 0', () => {
    expect(roundRupiah(NaN)).toBe(0);
    expect(roundRupiah(Infinity)).toBe(0);
  });
});
