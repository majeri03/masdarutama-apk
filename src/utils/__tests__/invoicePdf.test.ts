// Ronde 3 (M-16, D-60): regresi terbilang miliar/triliun + struk thermal
// tanpa entitas HTML, tanggal WITA, dan angka null-aman.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
// invoicePdf menarik printer.service (modul native thermal) — stub saja,
// yang diuji di sini murni fungsi string/angka.
jest.mock('../../services/printer.service', () => ({
  printerService: {
    getActivePrinter: () => null,
    printText: jest.fn(),
    printReceipt: jest.fn(),
  },
}));
jest.mock('expo-print', () => ({ printAsync: jest.fn(), printToFileAsync: jest.fn() }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn() }));

import { numberToTerbilang, getTerbilangRupiah, generateThermalReceiptString } from '../invoicePdf';
import type { Sale } from '../../types';

describe('numberToTerbilang (M-16)', () => {
  it('miliar: 1.500.000.000 dibaca "Satu Miliar Lima Ratus Juta"', () => {
    expect(numberToTerbilang(1500000000)).toBe('Satu Miliar Lima Ratus Juta');
  });
  it('miliar kecil: 2.000.000.000', () => {
    expect(numberToTerbilang(2000000000)).toContain('Dua Miliar');
  });
  it('triliun: 1.250.000.000.000', () => {
    expect(numberToTerbilang(1250000000000)).toBe('Satu Triliun Dua Ratus Lima Puluh Miliar');
  });
  it('juta tetap benar: 2.500.000', () => {
    expect(numberToTerbilang(2500000)).toBe('Dua Juta Lima Ratus Ribu');
  });
  it('nol dan negatif tidak meledak', () => {
    expect(getTerbilangRupiah(0)).toBe('Nol Rupiah');
    expect(getTerbilangRupiah(-5)).toBe('Nol Rupiah');
  });
  it('getTerbilangRupiah 1,5 miliar berakhir "Rupiah"', () => {
    expect(getTerbilangRupiah(1500000000)).toBe('Satu Miliar Lima Ratus Juta Rupiah');
  });
});

describe('generateThermalReceiptString (D-60, M-16)', () => {
  const baseSale = {
    invoiceNumber: 'INV-1',
    saleDate: '2026-12-09T10:00:00.000Z',
    createdAt: '2026-12-09T10:00:00.000Z',
    cashier: { name: 'Kasir & Rekan' },
    customer: { name: 'Budi <Jaya>' },
    paymentMethod: 'CASH',
    totalAmount: 100000,
    discount: 0,
    tax: 0,
    grandTotal: 100000,
    paidAmount: 100000,
    changeAmount: 0,
    saleItems: [
      {
        product: { name: 'Semen & Pasir "Super"' },
        quantity: 2,
        unit: { symbol: 'sak' },
        unitPrice: 50000,
        discount: 0,
        subtotal: 100000,
      },
    ],
  } as unknown as Sale;
  const store = { name: 'TB Masdar Utama', address: 'Jl. Poros', phone: '0811', tagline: '' };

  it('tidak ada entitas HTML (&amp; / &lt;) di struk thermal', () => {
    const out = generateThermalReceiptString(baseSale, store);
    expect(out).not.toContain('&amp;');
    expect(out).not.toContain('&lt;');
    expect(out).not.toContain('&quot;');
    expect(out).toContain('Semen & Pasir "Super"');
    expect(out).toContain('Kasir & Rekan');
  });

  it('angka null/NaN tidak crash dan tidak mencetak NaN/null', () => {
    const broken = {
      ...baseSale,
      totalAmount: null,
      grandTotal: undefined,
      paidAmount: NaN,
      saleItems: [{ product: { name: 'X' }, quantity: null, unit: null, unitPrice: null, discount: null, subtotal: null }],
    } as unknown as Sale;
    const out = generateThermalReceiptString(broken, store);
    expect(out).not.toContain('NaN');
    expect(out).not.toContain('null');
    expect(out).not.toContain('undefined');
    expect(out).toContain('Rp 0');
  });

  it('tanggal memakai WITA (Asia/Makassar): 10:00 UTC = 18:00 WITA, tetap 09 Des', () => {
    const out = generateThermalReceiptString(baseSale, store);
    expect(out).toContain('09/12/2026');
  });
});
