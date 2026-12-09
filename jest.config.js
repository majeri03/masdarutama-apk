// Jest — APK round 2 (P1).
//
// Preset 'jest-expo' (SDK 54) sudah membawa transform untuk modul Expo /
// React Native. Test diletakkan di folder __tests__ di samping kode yang
// diuji. Mock AsyncStorage / SecureStore / expo-file-system dilakukan per
// file test (jest.mock di-hoist sebelum import modul yang diuji), supaya
// tiap test hermetic.
module.exports = {
  preset: 'jest-expo',
  testMatch: ['**/__tests__/**/*.test.[jt]s?(x)'],
  // Ambang batas: test tidak boleh jadi lambat tanpa alasan.
  testTimeout: 10000,
};
