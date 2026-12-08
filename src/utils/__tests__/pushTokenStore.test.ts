/**
 * Unit test — src/utils/pushTokenStore.ts (APK-LOW-02, round 2).
 * Token push harus tinggal di SecureStore; AsyncStorage lama hanya dibaca
 * sekali untuk migrasi, lalu dihapus. Metadata sync tidak boleh berisi token.
 */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import {
  PUSH_TOKEN_KEY,
  getPushToken,
  savePushToken,
  clearPushToken,
  readPushTokenSync,
  writePushTokenSync,
} from '../pushTokenStore';

const secure = SecureStore as unknown as {
  getItemAsync: jest.Mock;
  setItemAsync: jest.Mock;
  deleteItemAsync: jest.Mock;
};

describe('pushTokenStore', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
    secure.getItemAsync.mockResolvedValue(null);
    secure.setItemAsync.mockResolvedValue(undefined);
    secure.deleteItemAsync.mockResolvedValue(undefined);
  });

  it('savePushToken menulis ke SecureStore (bukan AsyncStorage)', async () => {
    await savePushToken('ExponentPushToken[abc123]');
    expect(secure.setItemAsync).toHaveBeenCalledWith(
      PUSH_TOKEN_KEY,
      'ExponentPushToken[abc123]',
    );
    expect(await AsyncStorage.getItem(PUSH_TOKEN_KEY)).toBeNull();
  });

  it('getPushToken mengembalikan token dari SecureStore', async () => {
    secure.getItemAsync.mockResolvedValue('ExponentPushToken[abc123]');
    await expect(getPushToken()).resolves.toBe('ExponentPushToken[abc123]');
    expect(secure.getItemAsync).toHaveBeenCalledWith(PUSH_TOKEN_KEY);
  });

  it('migrasi satu kali: token lama di AsyncStorage dipindah lalu dihapus', async () => {
    await AsyncStorage.setItem(PUSH_TOKEN_KEY, 'ExponentPushToken[legacy]');
    await expect(getPushToken()).resolves.toBe('ExponentPushToken[legacy]');
    expect(secure.setItemAsync).toHaveBeenCalledWith(
      PUSH_TOKEN_KEY,
      'ExponentPushToken[legacy]',
    );
    expect(await AsyncStorage.getItem(PUSH_TOKEN_KEY)).toBeNull();
    // Panggilan kedua tidak lagi menyentuh AsyncStorage.
    secure.getItemAsync.mockResolvedValue('ExponentPushToken[legacy]');
    jest.clearAllMocks();
    await expect(getPushToken()).resolves.toBe('ExponentPushToken[legacy]');
    expect(secure.setItemAsync).not.toHaveBeenCalled();
  });

  it('getPushToken undefined bila tidak ada di mana pun', async () => {
    await expect(getPushToken()).resolves.toBeUndefined();
  });

  it('clearPushToken menghapus dari SecureStore DAN sisa AsyncStorage', async () => {
    await AsyncStorage.setItem(PUSH_TOKEN_KEY, 'ExponentPushToken[legacy]');
    await clearPushToken();
    expect(secure.deleteItemAsync).toHaveBeenCalledWith(PUSH_TOKEN_KEY);
    expect(await AsyncStorage.getItem(PUSH_TOKEN_KEY)).toBeNull();
  });

  it('metadata sync round-trip tanpa field token', async () => {
    await writePushTokenSync({ syncedAt: 1000, lastAttemptAt: 2000, ok: true });
    await expect(readPushTokenSync()).resolves.toEqual({
      syncedAt: 1000,
      lastAttemptAt: 2000,
      ok: true,
    });
    const raw = (await AsyncStorage.getItem('masdar_push_token_sync')) ?? '';
    expect(raw).not.toContain('ExponentPushToken');
  });

  it('readPushTokenSync membuang field token bentuk lama', async () => {
    await AsyncStorage.setItem(
      'masdar_push_token_sync',
      JSON.stringify({ token: 'ExponentPushToken[lama]', ok: true }),
    );
    await expect(readPushTokenSync()).resolves.toEqual({ ok: true });
  });
});
