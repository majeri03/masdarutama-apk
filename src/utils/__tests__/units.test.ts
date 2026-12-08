/**
 * Unit test — src/utils/units.ts (APK-LOW-07, round 1).
 * Satuan diskrit (sak, pcs, ...) tidak boleh pecahan; satuan kontinu
 * (kg, liter, ...) boleh; satuan tak dikenal fail-open (lolos).
 */
import { isDiscreteUnit, isFractionalForDiscreteUnit } from '../units';

describe('isDiscreteUnit', () => {
  it.each(['sak', 'Sak', 'SAK', ' pcs ', 'pc', 'biji', 'batang', 'lembar', 'dus', 'karton', 'box', 'buah', 'pack', 'unit', 'lusin', 'rim'])(
    'mengenal %p sebagai satuan diskrit',
    (name) => {
      expect(isDiscreteUnit(name)).toBe(true);
    },
  );

  it.each(['kg', 'liter', 'meter', 'm3', 'ton', 'gram', 'ml', 'cm', '', 'sak-kg'])(
    'tidak menganggap %p sebagai satuan diskrit',
    (name) => {
      expect(isDiscreteUnit(name)).toBe(false);
    },
  );

  it('mengembalikan false untuk null/undefined', () => {
    expect(isDiscreteUnit(null)).toBe(false);
    expect(isDiscreteUnit(undefined)).toBe(false);
  });
});

describe('isFractionalForDiscreteUnit', () => {
  it('menolak 1.5 sak', () => {
    expect(isFractionalForDiscreteUnit(1.5, 'sak')).toBe(true);
    expect(isFractionalForDiscreteUnit(0.5, 'pcs')).toBe(true);
  });

  it('menerima bilangan bulat untuk satuan diskrit', () => {
    expect(isFractionalForDiscreteUnit(2, 'sak')).toBe(false);
    expect(isFractionalForDiscreteUnit(0, 'pcs')).toBe(false);
  });

  it('menerima pecahan untuk satuan kontinu', () => {
    expect(isFractionalForDiscreteUnit(1.5, 'kg')).toBe(false);
    expect(isFractionalForDiscreteUnit(2.75, 'liter')).toBe(false);
  });

  it('fail-open: satuan tak dikenal / kosong selalu lolos', () => {
    expect(isFractionalForDiscreteUnit(1.5, 'karung-aneh')).toBe(false);
    expect(isFractionalForDiscreteUnit(1.5, undefined)).toBe(false);
    expect(isFractionalForDiscreteUnit(1.5, null)).toBe(false);
  });
});
