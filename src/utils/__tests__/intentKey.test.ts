/**
 * Unit test — src/utils/intentKey.ts (Ronde 3, LOG-B, M-03, M-04, F-12).
 * Regresi: kunci niat harus persist di AsyncStorage (retry sesudah
 * restart memakai kunci yang sama) dan berganti bila isi berubah.
 */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  stableFingerprint,
  getIntent,
  getOrCreateIntent,
  clearIntent,
  clearAllIntents,
} from '../intentKey';

describe('stableFingerprint', () => {
  it('isi sama dengan urutan kunci berbeda -> string sama', () => {
    expect(stableFingerprint({ a: 1, b: 2 })).toBe(stableFingerprint({ b: 2, a: 1 }));
  });
  it('isi beda -> string beda', () => {
    expect(stableFingerprint({ a: 1 })).not.toBe(stableFingerprint({ a: 2 }));
    expect(stableFingerprint([1, 2])).not.toBe(stableFingerprint([2, 1]));
  });
});

describe('intentKey', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
  });

  it('membuat kunci baru dan menyimpannya', async () => {
    const rec = await getOrCreateIntent('checkout', '{"total":100}');
    expect(rec.key.length).toBeGreaterThan(0);
    expect(rec.fingerprint).toBe('{"total":100}');
    const stored = await getIntent('checkout');
    expect(stored).toEqual(rec);
  });

  it('fingerprint sama -> kunci yang sama dipakai ulang (retry)', async () => {
    const a = await getOrCreateIntent('checkout', '{"total":100}');
    const b = await getOrCreateIntent('checkout', '{"total":100}');
    expect(b.key).toBe(a.key);
  });

  it('fingerprint beda (isi berubah) -> kunci baru', async () => {
    const a = await getOrCreateIntent('checkout', '{"total":100}');
    const b = await getOrCreateIntent('checkout', '{"total":200}');
    expect(b.key).not.toBe(a.key);
    expect((await getIntent('checkout'))?.key).toBe(b.key);
  });

  it('extra (mis. paymentDate) dipakai ulang selama fingerprint sama', async () => {
    const a = await getOrCreateIntent('debt-pay', '{"amount":50000}', {
      paymentDate: '2026-12-09T00:00:00.000Z',
    });
    const b = await getOrCreateIntent('debt-pay', '{"amount":50000}', {
      paymentDate: '2026-12-10T00:00:00.000Z',
    });
    expect(b.key).toBe(a.key);
    expect(b.extra?.paymentDate).toBe('2026-12-09T00:00:00.000Z');
  });

  it('clearIntent menghapus niat sehingga niat berikut memakai kunci baru', async () => {
    const a = await getOrCreateIntent('checkout', '{"total":100}');
    await clearIntent('checkout');
    expect(await getIntent('checkout')).toBeNull();
    const b = await getOrCreateIntent('checkout', '{"total":100}');
    expect(b.key).not.toBe(a.key);
  });

  it('scope berbeda tidak saling mengganggu', async () => {
    const a = await getOrCreateIntent('checkout', '{"total":100}');
    const b = await getOrCreateIntent('debt-pay', '{"total":100}');
    expect(b.key).not.toBe(a.key);
    expect((await getIntent('checkout'))?.key).toBe(a.key);
  });

  it('clearAllIntents menghapus SEMUA niat (dipakai saat logout)', async () => {
    await getOrCreateIntent('checkout', '{"total":100}');
    await getOrCreateIntent('debt-pay', '{"amount":50000}');
    await getOrCreateIntent('opname', '{"count":1}');
    await getOrCreateIntent('purchase', '{"total":200}');
    await clearAllIntents();
    expect(await getIntent('checkout')).toBeNull();
    expect(await getIntent('debt-pay')).toBeNull();
    expect(await getIntent('opname')).toBeNull();
    expect(await getIntent('purchase')).toBeNull();
  });
});
