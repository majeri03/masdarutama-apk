/**
 * Unit test — src/utils/sha256.ts (dipakai update.service.ts untuk
 * verifikasi integritas APK sebelum dipasang).
 *
 * Vektor dari NIST (FIPS 180-4). `expo-file-system/legacy` di-mock karena
 * Sha256 / base64ToBytes murni, hanya sha256FileAsync yang butuh FS.
 */
jest.mock('expo-file-system/legacy', () => ({
  getInfoAsync: jest.fn(),
  readAsStringAsync: jest.fn(),
  EncodingType: { Base64: 'base64' },
}));

import { Sha256, base64ToBytes, sha256FileAsync } from '../sha256';
import * as FileSystem from 'expo-file-system/legacy';

const enc = new TextEncoder();

function hashString(input: string): string {
  const h = new Sha256();
  h.update(enc.encode(input));
  return h.digest();
}

describe('Sha256 — vektor NIST', () => {
  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    [
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    ],
  ])('sha256(%p)', (input, expected) => {
    expect(hashString(input)).toBe(expected);
  });

  it('input 1 juta karakter "a"', () => {
    expect(hashString('a'.repeat(1_000_000))).toBe(
      'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
    );
  });

  it('update bertahap hasilnya sama dengan sekali jalan', () => {
    const h = new Sha256();
    h.update(enc.encode('a'));
    h.update(enc.encode('b'));
    h.update(enc.encode('c'));
    expect(h.digest()).toBe(hashString('abc'));
  });

  it('update melewati batas blok 64 byte tetap benar', () => {
    const input = 'x'.repeat(200);
    const h = new Sha256();
    h.update(enc.encode(input.slice(0, 63)));
    h.update(enc.encode(input.slice(63)));
    expect(h.digest()).toBe(hashString(input));
  });
});

describe('base64ToBytes', () => {
  it('decode round-trip', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 72, 101, 108, 108, 111]);
    const b64 = Buffer.from(bytes).toString('base64');
    expect(base64ToBytes(b64)).toEqual(bytes);
  });

  it('mengabaikan karakter di luar alfabet base64', () => {
    // "aGVsbG8=" = "hello"
    expect(base64ToBytes('aGVs\nbG8=')).toEqual(enc.encode('hello'));
  });
});

describe('sha256FileAsync', () => {
  const mocked = FileSystem as unknown as {
    getInfoAsync: jest.Mock;
    readAsStringAsync: jest.Mock;
  };

  beforeEach(() => jest.clearAllMocks());

  it('menghitung hash file dari chunk base64', async () => {
    const content = enc.encode('abc');
    mocked.getInfoAsync.mockResolvedValue({ exists: true, size: content.length });
    mocked.readAsStringAsync.mockResolvedValue(Buffer.from(content).toString('base64'));
    await expect(sha256FileAsync('file:///fake.apk')).resolves.toBe(hashString('abc'));
  });

  it('throw bila file tidak ada', async () => {
    mocked.getInfoAsync.mockResolvedValue({ exists: false });
    await expect(sha256FileAsync('file:///hilang.apk')).rejects.toThrow('tidak ditemukan');
  });

  it('throw bila byte terbaca tidak cocok dengan ukuran', async () => {
    mocked.getInfoAsync.mockResolvedValue({ exists: true, size: 10 });
    // Runtime mengembalikan 3 byte lalu 0 byte (EOF) — loop berhenti
    // lewat pengaman bytes.length === 0, lalu total tidak cocok.
    mocked.readAsStringAsync
      .mockResolvedValueOnce(Buffer.from(enc.encode('abc')).toString('base64'))
      .mockResolvedValue('');
    await expect(sha256FileAsync('file:///pendek.apk')).rejects.toThrow('hanya terbaca 3 dari 10');
  });
});
