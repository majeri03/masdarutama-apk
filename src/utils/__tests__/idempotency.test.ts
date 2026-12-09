/**
 * Unit test — src/utils/idempotency.ts (APK-LOG-01, round 1).
 * Satu kunci per niat transaksi; respons sukses diingat per kunci supaya
 * retry tidak mengirim request jaringan kedua.
 */
import {
  generateIdempotencyKey,
  getCompletedResponse,
  rememberCompletedResponse,
} from '../idempotency';

describe('generateIdempotencyKey', () => {
  it('menghasilkan string tak kosong', () => {
    expect(typeof generateIdempotencyKey()).toBe('string');
    expect(generateIdempotencyKey().length).toBeGreaterThan(0);
  });

  it('menghasilkan kunci unik di tiap panggilan', () => {
    const keys = new Set(Array.from({ length: 100 }, () => generateIdempotencyKey()));
    expect(keys.size).toBe(100);
  });

  it('berbentuk UUID bila crypto.randomUUID tersedia', () => {
    const uuidV4 =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    expect(generateIdempotencyKey()).toMatch(uuidV4);
  });
});

describe('completed-response cache', () => {
  it('mengingat dan mengembalikan respons per kunci', () => {
    const key = generateIdempotencyKey();
    expect(getCompletedResponse(key)).toBeUndefined();
    rememberCompletedResponse(key, { invoice: 'INV-1' });
    expect(getCompletedResponse<{ invoice: string }>(key)).toEqual({ invoice: 'INV-1' });
  });

  it('kunci berbeda tidak saling menimpa', () => {
    const a = generateIdempotencyKey();
    const b = generateIdempotencyKey();
    rememberCompletedResponse(a, 'A');
    rememberCompletedResponse(b, 'B');
    expect(getCompletedResponse(a)).toBe('A');
    expect(getCompletedResponse(b)).toBe('B');
  });

  it('membatasi cache 50 entri (entri tertua dibuang)', () => {
    const keys = Array.from({ length: 51 }, () => generateIdempotencyKey());
    keys.forEach((k, i) => rememberCompletedResponse(k, i));
    expect(getCompletedResponse(keys[0])).toBeUndefined();
    expect(getCompletedResponse(keys[50])).toBe(50);
  });
});
