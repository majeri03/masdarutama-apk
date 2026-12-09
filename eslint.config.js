// ESLint — APK round 2 (P6c, APK-LOW-03).
//
// Flat config berbasis eslint-config-expo (SDK 54) + aturan proyek:
// - console.log/info/debug adalah warning (bukan error): log produksi
//   dihapus oleh babel-plugin-transform-remove-console (lihat
//   babel.config.js), tapi selama development console tetap berguna.
//   console.warn/error dibiarkan — dipakai untuk diagnostik runtime.
// - File hasil generate (leafletBundle.ts) tidak di-lint.
// - File test mendapat globals Jest (describe/it/expect/...).
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  ...expoConfig,
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js'],
    rules: {
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      // Aturan DOM React: `"` di dalam JSX text bermasalah di HTML, tapi
      // di React Native children <Text> adalah string biasa — aturan ini
      // false positive di semua layar (16 error) dan dimatikan.
      'react/no-unescaped-entities': 'off',
    },
  },
  {
    // Script Node (bukan kode aplikasi): beri globals Node; console di
    // sini sah (output CLI), bukan log aplikasi.
    files: ['scripts/*.js'],
    rules: {
      'no-console': 'off',
    },
    languageOptions: {
      globals: {
        __dirname: 'readonly',
        __filename: 'readonly',
        require: 'readonly',
        module: 'readonly',
        process: 'readonly',
        console: 'readonly',
      },
    },
  },
  {
    files: ['**/__tests__/**/*.ts', '**/*.test.ts'],
    languageOptions: {
      globals: {
        describe: 'readonly',
        it: 'readonly',
        expect: 'readonly',
        jest: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
        beforeAll: 'readonly',
        afterAll: 'readonly',
      },
    },
    rules: {
      // Idiom Jest: jest.mock() di-hoist (import sesudahnya) + require()
      // di dalam factory mock AsyncStorage. Bukan pelanggaran di file test.
      '@typescript-eslint/no-require-imports': 'off',
      'import/first': 'off',
    },
  },
  {
    ignores: [
      'node_modules',
      'dist',
      '.expo',
      'src/utils/leafletBundle.ts',
    ],
  },
]);
